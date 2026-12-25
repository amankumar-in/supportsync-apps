// Calendar and scheduling API. The contract for the web app is in docs/api/calendar.md.
// Signed-in routes are under /api/calendar; routes that work without signing in (booking pages,
// a member's own appointment link, waitlist offers, the secret calendar feed) are under /api/public.
import { answerInvitation, guestInvitation } from '../modules/scheduling/guest-rsvp.js';
import { assertExport } from '../platform/record-rights.js';
import { openTags } from '../db/scope.js';
import '../modules/scheduling/named-actions.js';
import { bookedInput, exportBookedTime } from '../modules/scheduling/booked-time.js';
import { CONTENT_TYPES } from '../modules/reports/export.js';
import { providerAllowed } from '../modules/scheduling/outside-rules.js';
import { trashList } from '../modules/scheduling/trash.js';
import { agencyToday } from '../lib/agency-date.js';
import { count } from '../lib/words.js';
import { approveClassPlan, classReminderPreview, classView, publicClassAnswer, publicClassInvite, registerForClass, saveClassPlan, sendClassReminders, setInviteAnswer } from '../modules/scheduling/classes.js';
import { clearMember, placeMember, roomBoard } from '../modules/scheduling/board.js';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { atOnce, query } from '../db/client.js';
import { now } from '../lib/clock.js';
import { assertCan, isUuid, requireMember, type Ctx } from '../lib/context.js';
import { badRequest, conflict, forbidden, HttpError, notFound } from '../lib/errors.js';
import { audit } from '../platform/audit.js';
import { createRecord, deleteRecord, invalidateAgencySetup, openSql, updateRecord } from '../platform/engine.js';
import { atLeast, calendarLevel, calendarsWithLevels, canManageOthers, canOverrideConflicts, ensurePersonalCalendar, isScheduler, requireCalendar, schedulingSettings, STATUS_BASES } from '../modules/scheduling/access.js';
import { visitSettings } from '../modules/visits/settings.js';
import { lockStaffHere } from '../modules/documents/handover.js';
import { checkInHere, checkInPage } from '../modules/scheduling/kiosk.js';
import { feedbackPage, giveFeedback } from '../modules/scheduling/feedback.js';
import { checkedRules, keyedStatuses, renameStatuses } from '../modules/scheduling/status-config.js';
import { stepsFrom } from '../modules/scheduling/actions.js';
import '../modules/scheduling/standing-visits.js';
import { acceptProposal, bulkReassign, cancelEvent, changeRoster, changeStatus, createEvent, decideTimeOff, deleteEvent, duplicateEvent, keptDays, rescheduleEvent, rsvp, ScheduleConflict, scheduleConflictBody, startNote, STATUS_ACTIONS, undoAction, updateEvent, waitlistMatches, type WriteOptions } from '../modules/scheduling/actions.js';
import { validateBlock, validateHours } from '../modules/scheduling/availability.js';
import { bookingAnalytics, bookingPageUrl, createBookingLink, offerSlot, publicAcceptOffer, publicAppointmentAction, publicAppointmentIcs, publicAppointmentView, publicBook, publicBookingCode, publicContactRequest, publicScreen, publicOffer, publicPage, publicRescheduleSlots, publicSlots, requestConfirmation } from '../modules/scheduling/booking.js';
import { normalizeEvent, normalizeReminders } from '../modules/scheduling/event-rules.js';
import { asInstance, conflictsFor, loadEventRow, presentAll, parseInstanceId, partiesOf, TABLE, type Candidate, type EventRow, freshRow } from '../modules/scheduling/events.js';
import { buildIcs } from '../modules/scheduling/ics.js';
import { toIcsEvent } from '../modules/scheduling/notify.js';
import { assertCanImport, eventIcs, feedIcs, feedUrl, importIcs, refreshSubscription, resetFeedToken } from '../modules/scheduling/interop.js';
import { startSchedulingJobs } from '../modules/scheduling/jobs.js';
import { referrerStatusPage } from '../modules/intake/referrer-status.js';
import { agenda, csvList, daySheetCsv, findTime, freeBusy, getEvent, listEvents, memberAppointments, missingNotes, nextAvailable, parseRange, pendingRequests, searchEvents, trash } from '../modules/scheduling/queries.js';
import { answersForSql, mainPayerSql, finishedSql, newestSql } from '../modules/eligibility/latest.js';
import { describeRRule, expand, parseRRule, RecurrenceError } from '../modules/scheduling/rrule.js';
import { configureConnection, disconnect, externalCalendars, finishConnect, listConnections, providers, startConnect, syncNow } from '../modules/scheduling/sync/engine.js';
import { isValidTimeZone, toLocal, localDate, startOfDay } from '../modules/scheduling/tz.js';
import { voiceMode } from '../modules/scheduling/voice.js';

const scope = z.enum(['this', 'following', 'all']).optional();
const occurrence = z.string().regex(/^\d{8}T\d{6}$/, 'This event date couldn’t be read.').nullish();
const writeOptions = { scope, occurrence, version: z.string().nullish(), override_reason: z.string().max(500).nullish(), notify: z.boolean().optional(), notify_note: z.string().max(2000).nullish(), skip_occurrences: z.array(z.string().regex(/^\d{8}T\d{6}$/)).max(400).optional() };
const fields = z.record(z.string(), z.unknown());
const instant = z.string().refine((v) => !Number.isNaN(new Date(v).getTime()), 'Enter a valid date and time.');
const idList = z.array(z.string().min(1).max(64)).max(200);

/** Sends scheduling warnings back as 409 so the screen can show them and ask for a reason. */
async function withWarnings<T>(reply: FastifyReply, run: () => Promise<T>): Promise<T | FastifyReply> {
  try { return await run(); }
  catch (error) {
    if (error instanceof ScheduleConflict) return reply.code(409).send(scheduleConflictBody(error));
    throw error;
  }
}

/** ":id" may be a stored id or an occurrence id ("<id>_<YYYYMMDDTHHMMSS>"). */
function eventRef(request: FastifyRequest, explicit?: string | null): { id: string; occurrence: string | null } {
  const parsed = parseInstanceId((request.params as { id: string }).id);
  return { id: parsed.id, occurrence: explicit ?? parsed.occurrence ?? ((request.query as { occurrence?: string } | undefined)?.occurrence ?? null) };
}

// A small per-address limit for the routes that need no sign-in.
const hits = new Map<string, number[]>();
function limit(request: FastifyRequest, bucket: string, max: number, windowMs: number): void {
  const key = `${bucket}:${request.ip}`;
  const at = Date.now();
  const recent = (hits.get(key) ?? []).filter((t) => at - t < windowMs);
  if (recent.length >= max) throw new HttpError(429, 'too_many_requests', 'Too many requests. Please wait a minute and try again.');
  recent.push(at);
  hits.set(key, recent);
  if (hits.size > 20000) for (const [k, v] of hits) if (!v.some((t) => at - t < windowMs)) hits.delete(k);
}

const USER_DEFAULTS = {
  default_view: 'week', custom_view: { unit: 'days', count: 4 }, week_start: 0, time_format: '12h', default_duration: 60, default_reminders: [{ minutes: 10, channel: 'in_app' }],
  time_zone: null as string | null, secondary_time_zone: null as string | null, show_weekends: true, show_declined: true, show_week_numbers: false, side_by_side_day: true, density: 30,
  selected_calendars: null as string[] | null, site_filter: [] as string[], keyboard_shortcuts: true, daily_agenda_email: false, daily_agenda_time: '07:00', saved_filters: {} as Record<string, unknown>,
};
const timeZone = z.string().refine(isValidTimeZone, 'Choose a valid time zone.');
const reminder = z.object({ minutes: z.number().min(0).max(40320), channel: z.enum(['in_app', 'email', 'sms', 'call']), audience: z.enum(['staff', 'member']).optional() });
const userSettings = z.object({
  default_view: z.enum(['day', 'week', 'work_week', 'month', 'year', 'schedule', 'custom', 'staff', 'rooms']), custom_view: z.object({ unit: z.enum(['days', 'weeks']), count: z.number().int().min(2).max(7) }),
  week_start: z.union([z.literal(0), z.literal(1), z.literal(6)]), time_format: z.enum(['12h', '24h']), default_duration: z.number().int().min(5).max(480), default_reminders: z.array(reminder).max(10),
  time_zone: timeZone.nullable(), secondary_time_zone: timeZone.nullable(), show_weekends: z.boolean(), show_declined: z.boolean(), show_week_numbers: z.boolean(), side_by_side_day: z.boolean(), density: z.union([z.literal(15), z.literal(30), z.literal(60)]),
  selected_calendars: z.array(z.string()).max(500).nullable(), site_filter: z.array(z.string()).max(100), keyboard_shortcuts: z.boolean(), daily_agenda_email: z.boolean(), daily_agenda_time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  saved_filters: z.record(z.string(), z.unknown()),
}).partial();

const userPrefs = (ctx: Ctx) => ({ ...USER_DEFAULTS, week_start: schedulingSettings(ctx.agency).week_start as number, ...((ctx.membership.preferences.calendar ?? {}) as Partial<typeof USER_DEFAULTS>) });

async function availabilityOf(ctx: Ctx, staffId: string) {
  const [schedules, overrides] = await Promise.all([
    query(`select id, name, staff_id, time_zone, effective_from, effective_to, hours, max_per_day, max_per_week, status, notes, updated_at from o_staff_availability where agency_id = $1 and deleted_at is null and coalesce(is_template, false) = false and staff_id = $2 order by effective_from nulls first, created_at`, [ctx.agency.id, staffId]),
    query(`select id, staff_id, date, blocks, reason from o_availability_override where agency_id = $1 and deleted_at is null and staff_id = $2 and date >= ($3::date - 30) order by date`, [ctx.agency.id, staffId, agencyToday(ctx)]),
  ]);
  return { staff_id: staffId, schedules, overrides };
}

function assertAvailabilityAccess(ctx: Ctx, staffId: string, write: boolean): void {
  if (staffId === ctx.user.id) return;
  // Other people's working hours: looking needs the working-hours record permission, changing needs "manage other people's calendars".
  if (write ? !canManageOthers(ctx) : !(ctx.can('staff_availability.view') || canManageOthers(ctx))) throw forbidden(write ? 'You can change your own working hours. You need permission to manage other people’s calendars to change theirs.' : 'You do not have permission to see other people’s working hours.');
}

export async function calendarRoutes(app: FastifyInstance) {
  startSchedulingJobs(app.log);

  // ===== Start-up data =====
  app.get('/api/calendar/bootstrap', async (request) => {
    const ctx = await requireMember(request);
    const mine = await ensurePersonalCalendar(ctx);
    const [types, resources, staff, sites] = await Promise.all([
      query(`select id, name, color, description, default_duration, modalities, default_location_type, service_code, place_of_service, buffer_before, buffer_after, telehealth_allowed, group_allowed, capacity, requires_authorization, intake_form, min_notice_minutes, max_advance_days, slot_increment, allowed_staff, allowed_programs, allowed_sites, allowed_rooms, online_bookable, default_reminders, note_type from o_appointment_type where agency_id = $1 and deleted_at is null and coalesce(status, 'active') = 'active' order by position nulls last, name`, [ctx.agency.id]),
      query(`select id, name, type, site_id, capacity, features, color, allow_double_booking from o_schedule_resource where agency_id = $1 and deleted_at is null and coalesce(status, 'active') = 'active' order by type, name`, [ctx.agency.id]),
      query(`select m.user_id as id, u.name, u.image, m.title, m.credentials, m.team_id, m.languages, p.specialties, p.populations, c.id as calendar_id, c.color from staff_account m join "user" u on u.id = m.user_id left join o_staff_profile p on p.agency_id = m.agency_id and p.user_id = m.user_id and p.deleted_at is null left join o_calendar c on c.agency_id = m.agency_id and c.type = 'personal' and c.staff_id = m.user_id and c.deleted_at is null where m.agency_id = $1 and m.status = 'active' order by u.name`, [ctx.agency.id]),
      query(`select id, name from o_site where agency_id = $1 and deleted_at is null and coalesce(status, 'active') = 'active' order by name`, [ctx.agency.id]),
    ]);
    // Everyone gets a personal calendar the first time the calendar is opened, so teammates can be added to the side panel.
    for (const person of staff as Array<{ id: string; calendar_id: string | null; color: string | null }>) {
      if (person.calendar_id) continue;
      const made = await ensurePersonalCalendar(ctx, person.id).catch(() => null);
      if (made) { person.calendar_id = made.id; person.color = made.color; }
    }
    const calendars = await calendarsWithLevels(ctx);
    return {
      me: { id: ctx.user.id, name: ctx.user.name, calendar_id: mine.id, is_scheduler: isScheduler(ctx), can_override_conflicts: canOverrideConflicts(ctx), can_manage_others: canManageOthers(ctx) },
      time_zone: ctx.agency.timezone, settings: userPrefs(ctx), agency_settings: schedulingSettings(ctx.agency), join_minutes: visitSettings(ctx.agency).joinButtonMinutes,
      calendars: calendars.map((c) => ({ id: c.id, name: c.name, type: c.type, color: c.color, description: c.description, time_zone: c.time_zone, staff_id: c.staff_id, resource_id: c.resource_id, program_id: c.program_id, site_id: c.site_id, team_id: c.team_id,
        level: c.level, is_mine: c.id === mine.id, default_reminders: c.default_reminders ?? [], default_all_day_reminders: c.default_all_day_reminders ?? [], external_url: c.external_url, external_synced_at: c.external_synced_at, external_error: c.external_error,
        ...(atLeast(c.level, 'manage') ? { agency_access: c.agency_access ?? 'details', shares: c.shares ?? [], feed_url: c.feed_token ? feedUrl(c.feed_token) : null, feed_include_details: c.feed_include_details === true } : {}) })),
      appointment_types: types, resources, staff, sites,
      permissions: Object.fromEntries(['calendar_event', 'calendar', 'appointment_type', 'schedule_resource', 'staff_availability', 'agency_holiday', 'waitlist_entry', 'booking_page', 'recall'].map((o) => [o, Object.fromEntries(['view', 'create', 'edit', 'delete'].map((a) => [a, ctx.can(`${o}.${a}`)]))])),
      status_actions: STATUS_ACTIONS, status_from: Object.fromEntries(STATUS_ACTIONS.map((a) => [a, stepsFrom(ctx, a)])), sync_providers: providers(ctx),
    };
  });

  // ===== Per-person and agency settings =====
  app.get('/api/calendar/settings', async (request) => {
    const ctx = await requireMember(request);
    return { settings: userPrefs(ctx), working_hours: await availabilityOf(ctx, ctx.user.id) };
  });
  app.put('/api/calendar/settings', async (request) => {
    const ctx = await requireMember(request);
    const body = userSettings.parse(request.body);
    const next = { ...((ctx.membership.preferences.calendar ?? {}) as Record<string, unknown>), ...body };
    await query(`update membership set preferences = jsonb_set(coalesce(preferences, '{}'::jsonb), '{calendar}', $2::jsonb), updated_at = $3 where id = $1`, [ctx.membership.id, JSON.stringify(next), now()]);
    if (body.default_reminders) {
      // The person's own calendar carries the same defaults, which is where the reminder job reads them.
      const mine = await ensurePersonalCalendar(ctx);
      await updateRecord(ctx, 'calendar', mine.id, { default_reminders: body.default_reminders }, { system: true });
    }
    return { settings: { ...USER_DEFAULTS, week_start: schedulingSettings(ctx.agency).week_start, ...next } };
  });
  app.get('/api/calendar/settings/agency', async (request) => {
    const ctx = await requireMember(request);
    return { settings: schedulingSettings(ctx.agency), voice_calls: voiceMode(ctx.agency) !== 'off', lists: ['appointment_status', 'appointment_cancel_reason', 'appointment_no_show_reason', 'appointment_reschedule_reason', 'schedule_override_reason', 'time_off_type', 'group_attendance', 'appointment_modality', 'schedule_resource_type'] };
  });
  app.put('/api/calendar/settings/agency', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'setup.customize');
    const body = z.object({
      late_cancel_hours: z.number().min(0).max(720), follow_up_task_on_no_show: z.boolean(), follow_up_task_on_late_cancel: z.boolean(), missing_note_days: z.number().int().min(0).max(365),
      notify_member: z.object({ created: z.boolean(), changed: z.boolean(), cancelled: z.boolean() }).partial(), member_reminders: z.array(reminder).max(10),
      outside_detail: z.object({ allowed: z.boolean(), agreement: z.string().max(500).nullable().optional() }),
      locked_statuses: z.array(z.enum(['confirmed', 'checked_in', 'in_session', 'completed', 'no_show'])).max(5), room_double_booking: z.enum(['block', 'warn']), credential_rule: z.enum(['off', 'warn', 'block']), note_without_appointment: z.boolean(), map_links: z.boolean(),
      participation_evidence_required: z.boolean(), missed_alert_count: z.number().int().min(1).max(50).nullable(), missed_alert_days: z.number().int().min(1).max(730).nullable(), no_show_fee: z.number().min(0).max(1000).nullable(), late_cancel_fee: z.number().min(0).max(1000).nullable(),
      agency_statuses: z.array(z.object({ key: z.string().max(60).optional(), label: z.string().trim().min(1, 'Status name is required.').max(60), color: z.string().max(20).nullable().default(null), base: z.enum(STATUS_BASES), active: z.boolean().default(true) })).max(30),
      week_start: z.union([z.literal(0), z.literal(1), z.literal(6)]), type_color_style: z.enum(['fill', 'outline']), offer_expires_hours: z.number().min(1).max(720).nullable(), feed_refresh_minutes: z.number().int().min(15).max(1440), sync_minutes: z.number().int().min(2).max(60), search_scope: z.enum(['own', 'team', 'agency']), feedback_after_visit: z.boolean(), check_in_details: z.boolean(),
      contact_from: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/), contact_to: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
      status_rules: z.record(z.string(), z.array(z.string()).max(10)), status_labels: z.array(z.object({ value: z.string().max(40), label: z.string().trim().min(1, 'Status name is required.').max(60), color: z.string().max(20).nullable().optional() })).max(12),
    }).partial().parse(request.body);
    // More than the neutral default may leave the product only with the agreement that covers it on record, with who recorded it and when.
    let outside: Record<string, unknown> | undefined;
    if (body.outside_detail) {
      const agreement = (body.outside_detail.agreement ?? '').trim();
      if (body.outside_detail.allowed && !agreement) throw badRequest('Record the agreement with the outside calendar provider that covers this (for example its business associate agreement and date) before turning it on.');
      outside = { allowed: body.outside_detail.allowed, agreement: agreement || null, by: ctx.user.name, at: now().toISOString() };
    }
    if (body.member_reminders) body.member_reminders = normalizeReminders(body.member_reminders);
    if (body.member_reminders?.some((r) => r.channel === 'call') && voiceMode(ctx.agency) === 'off') throw badRequest('Voice calls are not connected, so a reminder cannot be sent that way.');
    if ((body.missed_alert_count === undefined) !== (body.missed_alert_days === undefined) || Boolean(body.missed_alert_count) !== Boolean(body.missed_alert_days)) throw badRequest('Enter both the number of missed appointments and the days, or leave both empty.');
    const { status_labels: labels, ...rest } = body;
    if (labels) await renameStatuses(ctx, labels);
    if (rest.agency_statuses) rest.agency_statuses = keyedStatuses(rest.agency_statuses, schedulingSettings(ctx.agency).agency_statuses);
    if (rest.status_rules) rest.status_rules = checkedRules(rest.status_rules);
    const current = ((ctx.agency.settings ?? {}).scheduling ?? {}) as Record<string, unknown>;
    const next = { ...current, ...rest, notify_member: { ...((current.notify_member ?? {}) as object), ...(body.notify_member ?? {}) }, ...(outside ? { outside_detail: outside } : {}) };
    await query(`update agency set settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{scheduling}', $2::jsonb), updated_at = $3 where id = $1`, [ctx.agency.id, JSON.stringify(next), now()]);
    invalidateAgencySetup(ctx.agency.id);
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'setup', summary: outside ? `Outside calendars and invitations: fuller detail turned ${outside.allowed ? `on. Agreement: ${String(outside.agreement)}` : 'off'}` : 'Changed scheduling settings', ip: ctx.ip });
    return { settings: schedulingSettings({ settings: { ...ctx.agency.settings, scheduling: next } }) };
  });

  // ===== Calendars =====
  app.get('/api/calendar/calendars', async (request) => {
    const ctx = await requireMember(request);
    await ensurePersonalCalendar(ctx);
    return { calendars: (await calendarsWithLevels(ctx)).map(({ feed_token, shares, agency_access, ...c }) => ({ ...c, ...(atLeast(c.level, 'manage') ? { shares: shares ?? [], agency_access: agency_access ?? 'details', feed_url: feed_token ? feedUrl(feed_token) : null } : {}) })) };
  });
  app.post('/api/calendar/calendars', async (request, reply) => {
    const ctx = await requireMember(request);
    const body = z.object({ name: z.string().min(1).max(120), type: z.enum(['team', 'resource', 'holiday', 'external']).default('team'), color: z.string().max(20).nullish(), description: z.string().max(2000).nullish(), time_zone: timeZone.nullish(),
      resource_id: z.string().uuid().nullish(), program_id: z.string().uuid().nullish(), site_id: z.string().uuid().nullish(), team_id: z.string().uuid().nullish(), agency_access: z.enum(['none', 'free_busy', 'details', 'edit']).optional(),
      shares: z.array(z.object({ user_id: z.string().optional(), team_id: z.string().optional(), level: z.enum(['free_busy', 'details', 'edit', 'manage']) })).max(500).optional(), default_reminders: z.array(reminder).max(10).optional(), external_url: z.string().max(2000).nullish() }).parse(request.body);
    if (body.type === 'external' && !body.external_url) throw badRequest('Enter the address of the outside calendar.');
    if (body.type === 'external' && !providerAllowed(ctx.agency, ctx.role.key, 'ics')) throw forbidden('Your agency does not allow subscribing to outside calendars.');
    // A subscription is the person's own; any other new calendar needs the permission to create calendars.
    if (body.type !== 'external') assertCan(ctx, 'calendar.create');
    const created = await createRecord(ctx, 'calendar', { ...body, agency_access: body.agency_access ?? (body.type === 'external' ? 'none' : 'details'), time_zone: body.time_zone ?? ctx.agency.timezone }, { system: true });
    if (body.type === 'external') { const cal = await requireCalendar(ctx, created.id, 'manage'); await refreshSubscription(ctx, cal).catch(() => undefined); }
    reply.code(201);
    return { calendar: { ...(await requireCalendar(ctx, created.id, 'manage')) } };
  });
  app.patch<{ Params: { id: string } }>('/api/calendar/calendars/:id', async (request) => {
    const ctx = await requireMember(request);
    const calendar = await requireCalendar(ctx, request.params.id, 'manage');
    const body = z.object({ name: z.string().min(1).max(120), color: z.string().max(20).nullable(), description: z.string().max(2000).nullable(), time_zone: timeZone.nullable(), agency_access: z.enum(['none', 'free_busy', 'details', 'edit']),
      shares: z.array(z.object({ user_id: z.string().optional(), team_id: z.string().optional(), level: z.enum(['free_busy', 'details', 'edit', 'manage']) })).max(500),
      default_reminders: z.array(reminder).max(10), default_all_day_reminders: z.array(reminder).max(10), feed_include_details: z.boolean(), external_url: z.string().max(2000).nullable(), status: z.enum(['active', 'inactive']), position: z.number().nullable(),
      program_id: z.string().uuid().nullable(), site_id: z.string().uuid().nullable(), team_id: z.string().uuid().nullable(), resource_id: z.string().uuid().nullable() }).partial().parse(request.body);
    await updateRecord(ctx, 'calendar', calendar.id, body, { system: true });
    return { calendar: await requireCalendar(ctx, calendar.id, 'manage') };
  });
  app.delete<{ Params: { id: string } }>('/api/calendar/calendars/:id', async (request, reply) => {
    const ctx = await requireMember(request);
    const calendar = await requireCalendar(ctx, request.params.id, 'manage');
    if (calendar.type === 'personal') throw badRequest('A personal calendar cannot be deleted.');
    const [{ count } = { count: 0 }] = await openTags('calendar', () => query<{ count: number }>(`select count(*)::int as count from ${TABLE} where agency_id = $1 and calendar_id = $2 and deleted_at is null and coalesce(external_source, '') <> 'ical'`, [ctx.agency.id, calendar.id]));
    const moveTo = (request.query as { move_to?: string }).move_to;
    if (count && !moveTo && (request.query as { delete_events?: string }).delete_events !== 'true') throw badRequest(`This calendar has ${count} ${count === 1 ? 'entry' : 'entries'}. Move them to another calendar or choose to delete them too.`);
    if (moveTo) { await requireCalendar(ctx, moveTo, 'edit'); await openTags('calendar', () => query(`update ${TABLE} set calendar_id = $3, updated_at = $4, updated_by = $5 where agency_id = $1 and calendar_id = $2 and deleted_at is null`, [ctx.agency.id, calendar.id, moveTo, now(), ctx.user.id])); }
    else await openTags('calendar', () => query(`update ${TABLE} set deleted_at = $3, updated_at = $3, updated_by = $4 where agency_id = $1 and calendar_id = $2 and deleted_at is null`, [ctx.agency.id, calendar.id, now(), ctx.user.id]));
    await deleteRecord(ctx, 'calendar', calendar.id, { system: true });
    return reply.code(204).send();
  });
  app.post<{ Params: { id: string } }>('/api/calendar/calendars/:id/feed', async (request) => {
    const ctx = await requireMember(request);
    const body = z.object({ action: z.enum(['create', 'reset', 'remove']).default('create') }).parse(request.body ?? {});
    const calendar = await requireCalendar(ctx, request.params.id, 'manage');
    if (body.action !== 'remove' && !providerAllowed(ctx.agency, ctx.role.key, 'ics')) throw forbidden('Your agency does not allow publishing calendar links.');
    if (body.action === 'create' && calendar.feed_token) return { feed_url: feedUrl(calendar.feed_token) };
    return resetFeedToken(ctx, calendar.id, body.action === 'remove');
  });
  app.post<{ Params: { id: string } }>('/api/calendar/calendars/:id/import', async (request) => {
    const ctx = await requireMember(request);
    const body = z.object({ ics: z.string().min(10).max(10 * 1024 * 1024), kind: z.enum(['event', 'appointment', 'blocked', 'out_of_office']).optional() }).parse(request.body);
    return importIcs(ctx, await assertCanImport(ctx, request.params.id), body.ics, { kind: body.kind });
  });
  app.post<{ Params: { id: string } }>('/api/calendar/calendars/:id/refresh', async (request) => {
    const ctx = await requireMember(request);
    return refreshSubscription(ctx, await requireCalendar(ctx, request.params.id, 'manage'));
  });
  app.get<{ Params: { id: string } }>('/api/calendar/calendars/:id/export.ics', async (request, reply) => {
    const ctx = await requireMember(request);
    assertExport(ctx, 'calendar_event');
    const calendar = await requireCalendar(ctx, request.params.id, 'details');
    const rows = await openTags('calendar', () => query<EventRow>(`select * from ${TABLE} where agency_id = $1 and calendar_id = $2 and deleted_at is null order by start_at limit 20000`, [ctx.agency.id, calendar.id]));
    const byId = new Map(rows.map((r) => [r.id, r]));
    // An entry about a member outside the caseload is “Busy” in the file, as on the screen.
    const clear = new Set((await presentAll(ctx, rows.map(asInstance))).filter((e) => e.access === 'details').map((e) => String(e.id)));
    const events = rows.filter((r) => !(r.series_id && r.original_start && !byId.has(r.series_id))).map((r) => {
      const master = r.series_id ? byId.get(r.series_id) : undefined;
      const minimal = !clear.has(r.id);
      return { ...toIcsEvent(r, ctx.agency.timezone, { minimal, recurrenceId: master ? r.original_start : null }), ...(master ? { uid: master.ics_uid ?? `${master.id}@supportsync` } : {}) };
    });
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'export', rows: events.length, object: 'calendar_event', summary: `Exported calendar "${calendar.name}" (${count(events.length, 'entry', 'entries')})`, ip: ctx.ip });
    return reply.header('Content-Type', 'text/calendar; charset=utf-8').header('Content-Disposition', `attachment; filename="${calendar.name.replace(/[^\w -]+/g, '').trim() || 'calendar'}.ics"`).send(buildIcs(events, { name: calendar.name, timeZone: calendar.time_zone ?? ctx.agency.timezone, now: now() }));
  });

  // ===== Reading events =====
  app.get('/api/calendar/events', async (request) => {
    const ctx = await requireMember(request);
    const q = request.query as Record<string, string | undefined>;
    const { from, to } = parseRange(q.from, q.to, undefined, ctx.agency.timezone);
    const memberIds = csvList(q.member_ids ?? q.member_id);
    return listEvents(ctx, { from, to, calendarIds: csvList(q.calendar_ids), staffIds: csvList(q.staff_ids), resourceIds: csvList(q.resource_ids), memberIds, siteIds: csvList(q.site_ids), statuses: csvList(q.statuses), kinds: csvList(q.kinds), typeIds: csvList(q.appointment_type_ids),
      include: csvList(q.include) ?? ['holidays'], hideDeclined: q.hide_declined === 'true' });
  });
  app.get('/api/calendar/events/:id', async (request) => {
    const ctx = await requireMember(request);
    const ref = eventRef(request);
    const result = await getEvent(ctx, ref.id, ref.occurrence, { overlaps: true });
    const row = await loadEventRow(ctx.agency.id, ref.id);
    if (row?.member_id) await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'view', object: 'calendar_event', recordId: ref.id, recordLabel: row.title, ip: ctx.ip, userAgent: ctx.userAgent });
    return result;
  });
  app.get('/api/calendar/events/:id/ics', async (request, reply) => {
    const ctx = await requireMember(request);
    const ref = eventRef(request);
    const file = await eventIcs(ctx, ref.id, ref.occurrence);
    return reply.header('Content-Type', 'text/calendar; charset=utf-8').header('Content-Disposition', `attachment; filename="${file.filename}"`).send(file.body);
  });
  app.get('/api/calendar/events/:id/messages', async (request) => {
    const ctx = await requireMember(request);
    const ref = eventRef(request);
    if ((await getEvent(ctx, ref.id, null)).event.access !== 'details') throw notFound('Calendar entry');
    const [messages, reminders] = await Promise.all([
      query(`select id, channel, kind, status, subject, send_after, created_at, sent_at, error, (member_id is not null) as to_member from outbox_message where agency_id = $1 and related_event_id = $2 order by created_at desc limit 200`, [ctx.agency.id, ref.id]),
      query(`select occurrence, reminder, recipient, outcome, created_at from calendar_reminder_log where agency_id = $1 and event_id = $2 and ($3::text is null or occurrence = $3) order by created_at desc limit 200`, [ctx.agency.id, ref.id, ref.occurrence ?? null]),
    ]);
    return { messages, reminders };
  });
  app.get('/api/calendar/agenda', async (request, reply) => {
    const ctx = await requireMember(request);
    const q = request.query as Record<string, string | undefined>;
    const date = q.date ?? agencyToday(ctx); const result = await agenda(ctx, date, Number(q.days ?? 1), csvList(q.staff_ids ?? q.staff_id), csvList(q.calendar_ids));
    if (q.format !== 'csv') return result;
    if (q.site_id) for (const day of result.days) day.events = day.events.filter((e) => (e as { site_id?: string | null }).site_id === q.site_id);
    assertExport(ctx, 'calendar_event');
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'export', object: 'calendar_event', summary: `Exported the day sheet for ${date}`, ip: ctx.ip });
    return reply.header('Content-Type', 'text/csv; charset=utf-8').header('Content-Disposition', `attachment; filename="day-sheet-${date}.csv"`).send(daySheetCsv(result.days, result.time_zone, userPrefs(ctx).time_format === '24h'));
  });
  app.post('/api/calendar/booked-time/export', async (request, reply) => {
    const ctx = await requireMember(request); const body = bookedInput.parse(request.body ?? {}); const { file, name } = await exportBookedTime(ctx, body);
    return reply.header('Content-Type', CONTENT_TYPES[body.format]).header('Content-Disposition', `attachment; filename="${name}"`).send(file);
  });
  // The search text can be a member's name, so it travels in the request body, never in the address (which servers log).
  app.post('/api/calendar/search', async (request) => {
    const ctx = await requireMember(request);
    const q = z.record(z.string().max(40), z.union([z.string().max(500), z.number()]).transform(String).optional()).parse(request.body ?? {}) as Record<string, string | undefined>;
    return searchEvents(ctx, { q: q.q, member_id: q.member_id, staff_id: q.staff_id, appointment_type_id: q.appointment_type_id, status: csvList(q.status), kind: csvList(q.kind), site_id: q.site_id, from: q.from, to: q.to, limit: q.limit ? Number(q.limit) : undefined });
  });
  app.get('/api/calendar/search', async (request) => {
    const ctx = await requireMember(request);
    const q = request.query as Record<string, string | undefined>;
    return searchEvents(ctx, { q: q.q, member_id: q.member_id, staff_id: q.staff_id, appointment_type_id: q.appointment_type_id, status: csvList(q.status), kind: csvList(q.kind), site_id: q.site_id, from: q.from, to: q.to, limit: q.limit ? Number(q.limit) : undefined });
  });
  app.get<{ Params: { id: string } }>('/api/calendar/members/:id/appointments', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'member.view');
    if (!isUuid(request.params.id)) throw notFound('Member');
    return memberAppointments(ctx, request.params.id, Number((request.query as { limit?: string }).limit ?? 25));
  });
  app.get('/api/calendar/trash', async (request) => ({ events: await trashList(await requireMember(request)) }));
  app.post<{ Params: { id: string } }>('/api/calendar/trash/:id/restore', async (request) => {
    const ctx = await requireMember(request);
    const listed = await trash(ctx);
    if (!listed.some((e) => e.id === request.params.id)) throw notFound('Deleted entry');
    await query(`update ${TABLE} set deleted_at = null, updated_at = $3, updated_by = $4 where agency_id = $1 and id = $2`, [ctx.agency.id, request.params.id, now(), ctx.user.id]);
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'restore', object: 'calendar_event', recordId: request.params.id, ip: ctx.ip });
    return getEvent(ctx, request.params.id);
  });
  app.get('/api/calendar/missing-notes', async (request) => {
    const ctx = await requireMember(request);
    const { staff_id: staff, program_id: program, site_id: site } = z.object({ staff_id: z.string().max(80).optional(), program_id: z.string().uuid().optional(), site_id: z.string().uuid().optional() }).parse(request.query);
    return missingNotes(ctx, staff === 'all' && isScheduler(ctx) ? null : staff && staff !== 'me' && isScheduler(ctx) ? staff : ctx.user.id, { program_id: program, site_id: site });
  });
  app.get('/api/calendar/requests', async (request) => pendingRequests(await requireMember(request)));

  // ===== Availability questions =====
  app.post('/api/calendar/conflicts', async (request) => {
    const ctx = await requireMember(request);
    const body = z.object({ event: fields, id: z.string().nullish(), occurrence }).parse(request.body);
    const existing = body.id ? await loadEventRow(ctx.agency.id, parseInstanceId(body.id).id) : null;
    const next = { ...body.event };
    normalizeEvent(next, existing, ctx.agency.timezone);
    const row = { ...(existing ?? {}), ...next } as EventRow;
    row.start_at = new Date(row.start_at); row.end_at = new Date(row.end_at);
    const base = { ...partiesOf(row), kind: row.kind ?? 'appointment', show_as: row.show_as, all_day: row.all_day === true, appointment_type_id: row.appointment_type_id, authorization_id: row.authorization_id, travel_minutes_before: Number(row.travel_minutes_before ?? 0), travel_minutes_after: Number(row.travel_minutes_after ?? 0), id: existing?.id ?? null, seriesId: existing?.rrule ? existing.id : existing?.series_id ?? null };
    let candidates: Candidate[] = [{ ...base, start: row.start_at, end: row.end_at }];
    if (row.rrule && !body.occurrence) {
      const tz = row.time_zone || ctx.agency.timezone;
      const duration = row.end_at.getTime() - row.start_at.getTime();
      candidates = expand({ rrule: row.rrule, dtstart: toLocal(row.start_at, tz), tz, from: row.start_at, to: new Date(row.start_at.getTime() + 370 * 86_400_000), exdates: existing?.rrule ? await keptDays(ctx, existing.id, existing, row) : row.exdates ?? [], limit: 60 }).map((o) => ({ ...base, start: o.start, end: new Date(o.start.getTime() + duration), occurrence: o.key }));
    }
    const warnings = await conflictsFor(ctx, candidates);
    return { warnings, can_override: canOverrideConflicts(ctx), occurrences_checked: candidates.length };
  });
  app.post('/api/calendar/free-busy', async (request) => {
    const ctx = await requireMember(request);
    const body = z.object({ from: instant, to: instant, staff_ids: idList.default([]), resource_ids: idList.default([]) }).parse(request.body);
    const { from, to } = parseRange(body.from, body.to, 62, ctx.agency.timezone);
    return freeBusy(ctx, { from, to, staffIds: body.staff_ids, resourceIds: body.resource_ids });
  });
  app.post('/api/calendar/find-time', async (request) => {
    const ctx = await requireMember(request);
    const body = z.object({
      from: instant, to: instant, duration_minutes: z.number().int().min(5).max(1440), required_staff_ids: idList.default([]), optional_staff_ids: idList.default([]), resource_ids: idList.optional(),
      room: z.object({ site_id: z.string().uuid().nullish(), min_capacity: z.number().nullish(), features: z.array(z.string()).optional() }).nullish(),
      appointment_type_id: z.string().uuid().nullish(), program_id: z.string().uuid().nullish(), site_id: z.string().uuid().nullish(), modality: z.string().nullish(), step_minutes: z.number().int().min(5).max(120).optional(), limit: z.number().int().min(1).max(100).optional(),
      weekdays: z.array(z.enum(['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'])).optional(), time_from: z.string().regex(/^\d{2}:\d{2}$/).nullish(), time_to: z.string().regex(/^\d{2}:\d{2}$/).nullish(), ignore_event_id: z.string().nullish(), ignore_working_hours: z.boolean().optional(), spread: z.boolean().optional(),
    }).parse(request.body);
    const { from, to } = parseRange(body.from, body.to, 124, ctx.agency.timezone);
    return findTime(ctx, { ...body, from, to, ignore_event_id: body.ignore_event_id ? parseInstanceId(body.ignore_event_id).id : null });
  });
  app.get('/api/calendar/next-available', async (request) => {
    const ctx = await requireMember(request);
    const q = request.query as Record<string, string | undefined>;
    return nextAvailable(ctx, { appointment_type_id: q.appointment_type_id, staff_ids: csvList(q.staff_ids), site_id: q.site_id, modality: q.modality, language: q.language, weekdays: csvList(q.weekdays), time_from: q.time_from, time_to: q.time_to, from: q.from, days: q.days ? Number(q.days) : undefined, duration_minutes: q.duration_minutes ? Number(q.duration_minutes) : undefined, per_staff: q.per_staff ? Number(q.per_staff) : undefined, every: q.every === 'true' });
  });
  app.post('/api/calendar/recurrence/preview', async (request) => {
    await requireMember(request);
    const body = z.object({ rrule: z.string().max(1000), start_at: instant, time_zone: timeZone, count: z.number().int().min(1).max(100).default(10) }).parse(request.body);
    try {
      const rule = parseRRule(body.rrule);
      const dtstart = toLocal(new Date(body.start_at), body.time_zone);
      const list = expand({ rrule: rule, dtstart, tz: body.time_zone, limit: body.count });
      return { description: describeRRule(body.rrule, dtstart), occurrences: list.map((o) => ({ occurrence: o.key, start_at: o.start.toISOString() })), ends: rule.count !== undefined || Boolean(rule.until) };
    } catch (error) { if (error instanceof RecurrenceError) throw badRequest(error.message); throw error; }
  });

  // ===== Changing events =====
  app.post('/api/calendar/events', async (request, reply) => {
    const ctx = await requireMember(request);
    const body = z.object({ event: fields, override_reason: writeOptions.override_reason, notify: writeOptions.notify, notify_note: writeOptions.notify_note, skip_occurrences: z.array(z.string().regex(/^\d{8}T\d{6}$/)).max(400).optional(), check_conflicts: z.boolean().optional(), recall_id: z.string().uuid().nullish() }).parse(request.body);
    return withWarnings(reply, async () => { const result = await createEvent(ctx, body.event, body); reply.code(201); return result; });
  });
  app.patch('/api/calendar/events/:id', async (request, reply) => {
    const ctx = await requireMember(request);
    const body = z.object({ changes: fields, ...writeOptions, check_conflicts: z.boolean().optional() }).parse(request.body);
    const ref = eventRef(request, body.occurrence);
    return withWarnings(reply, () => updateEvent(ctx, ref.id, body.changes, { ...body, occurrence: ref.occurrence } as WriteOptions));
  });
  // Drag to move or resize, or drop onto another person, room or calendar.
  app.post('/api/calendar/events/:id/move', async (request, reply) => {
    const ctx = await requireMember(request);
    const body = z.object({ start_at: instant.optional(), end_at: instant.optional(), all_day: z.boolean().optional(), start_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), end_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      staff_id: z.string().nullish(), room_id: z.string().uuid().nullish(), calendar_id: z.string().uuid().optional(), ...writeOptions }).parse(request.body);
    const ref = eventRef(request, body.occurrence);
    const changes: Record<string, unknown> = {};
    for (const key of ['start_at', 'end_at', 'all_day', 'start_date', 'end_date', 'staff_id', 'room_id', 'calendar_id'] as const) if (body[key] !== undefined) changes[key] = body[key];
    if (!Object.keys(changes).length) throw badRequest('Nothing to move.');
    if (body.staff_id && !body.calendar_id) {
      // Dropping an entry on another person moves it to that person's own calendar when it sat on a personal one.
      const row = await loadEventRow(ctx.agency.id, ref.id);
      const [current] = row ? await query<{ type: string; staff_id: string | null }>(`select type, staff_id from o_calendar where id = $1`, [row.calendar_id]) : [];
      if (current?.type === 'personal' && current.staff_id !== body.staff_id) changes.calendar_id = (await ensurePersonalCalendar(ctx, body.staff_id)).id;
    }
    return withWarnings(reply, () => updateEvent(ctx, ref.id, changes, { ...body, occurrence: ref.occurrence } as WriteOptions));
  });
  app.delete('/api/calendar/events/:id', async (request) => {
    const ctx = await requireMember(request);
    const q = z.object({ scope, occurrence: occurrence.optional(), notify: z.enum(['true', 'false']).optional() }).parse(request.query);
    const ref = eventRef(request, q.occurrence);
    return deleteEvent(ctx, ref.id, { scope: q.scope, occurrence: ref.occurrence, notify: q.notify === 'true' });
  });
  app.post('/api/calendar/events/:id/duplicate', async (request, reply) => {
    const ctx = await requireMember(request);
    const body = z.object({ start_at: instant.optional(), end_at: instant.optional(), calendar_id: z.string().uuid().optional(), keep_series: z.boolean().optional(), occurrence, override_reason: writeOptions.override_reason }).parse(request.body ?? {});
    const ref = eventRef(request, body.occurrence);
    return withWarnings(reply, async () => { const result = await duplicateEvent(ctx, ref.id, { ...body, occurrence: ref.occurrence }, { override_reason: body.override_reason }); reply.code(201); return result; });
  });
  app.post('/api/calendar/events/:id/status', async (request, reply) => {
    const ctx = await requireMember(request);
    const body = z.object({ action: z.enum(STATUS_ACTIONS as [string, ...string[]]), occurrence, reason: z.string().max(100).nullish(), note: z.string().max(1000).nullish(), version: z.string().nullish(), location_id: z.string().uuid().nullish(), contact_confirmed: z.boolean().optional(), override_reason: writeOptions.override_reason }).parse(request.body);
    const ref = eventRef(request, body.occurrence);
    return withWarnings(reply, () => changeStatus(ctx, ref.id, body.action, { ...body, occurrence: ref.occurrence }));
  });
  // ----- Coverage for a day's appointments (the day sheet's column; module 05 runs the checks) -----
  app.get('/api/calendar/day-coverage', async (request) => {
    const ctx = await requireMember(request);
    const q = z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }).parse(request.query);
    if (!ctx.can('eligibility_check.view')) return { can_see: false, can_check: false, members: {}, batch: null };
    const tz = ctx.agency.timezone || 'America/Los_Angeles';
    // The latest definite answer for each member booked that day, for that date of service (or the newest one before it). Only checks this person may open: other people's members are booked that day too.
    const params: unknown[] = [ctx.agency.id, q.date, tz]; const open = openSql(ctx, 'eligibility_check', 'c.id', (v) => `$${params.push(v)}`);
    const rows = await query<{ member_id: string; id: string; status: string | null; active: boolean | null; headline: string | null; payer: string | null; service_date: string | null; run_at: Date | null; share_of_cost: number | null }>(
      `select distinct on (c.member_id) c.member_id, c.id, c.status, c.active, c.headline, p.short_name as payer, to_char(c.service_date, 'YYYY-MM-DD') as service_date, c.run_at, c.share_of_cost
         from o_eligibility_check c left join o_payer p on p.id = c.payer_id
        where c.agency_id = $1 and ${finishedSql('c')} and c.status in ('active', 'inactive', 'not_found') and c.service_date <= $2::date
          and c.member_id in (select e.member_id from o_calendar_event e where e.agency_id = $1 and e.deleted_at is null and e.kind = 'appointment' and e.member_id is not null and (e.start_at at time zone $3)::date = $2::date)
          and ${open}
        order by c.member_id, ${answersForSql('c', mainPayerSql('$1', 'c.member_id'))} desc, c.service_date desc, ${newestSql('c')}`, params);
    const [batch] = await query<{ id: string; status: string; total: number; done: number; failed_count: number; skipped_count: number }>(
      `select id, status, total, done, failed_count, skipped_count from o_eligibility_batch where agency_id = $1 and deleted_at is null and criteria->>'day_sheet' = $2 order by created_at desc limit 1`, [ctx.agency.id, q.date]);
    // Who is booked that day and can't be opened by this person: the sheet says so, never that their coverage is unverified.
    const booked = (await query<{ member_id: string }>(`select distinct e.member_id from o_calendar_event e where e.agency_id = $1 and e.deleted_at is null and e.kind = 'appointment' and e.member_id is not null and (e.start_at at time zone $2)::date = $3::date`, [ctx.agency.id, tz, q.date])).map((r) => r.member_id);
    const { visibleIds } = await import('../platform/engine.js'); const seen = ctx.can('member.view') ? await visibleIds(ctx, 'member', booked) : new Set<string>();
    return {
      closed: booked.filter((id) => !seen.has(id)),
      can_see: true, can_check: ctx.can('eligibility.run'), batch: batch ?? null,
      members: Object.fromEntries(rows.map((r) => [r.member_id, { check_id: r.id, status: r.status, active: r.active, headline: r.headline, payer: r.payer, for_date: r.service_date, same_month: (r.service_date ?? '').slice(0, 7) === q.date.slice(0, 7), checked_at: r.run_at?.toISOString() ?? null, share_of_cost: r.share_of_cost }])),
    };
  });
  /** Starts one batch check for every member booked on a day, each for that date of service. */
  app.post('/api/calendar/day-coverage', async (request, reply) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'eligibility.run');
    const body = z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }).parse(request.body);
    const tz = ctx.agency.timezone || 'America/Los_Angeles';
    const members = await query<{ member_id: string }>(
      `select distinct e.member_id from o_calendar_event e where e.agency_id = $1 and e.deleted_at is null and e.kind = 'appointment' and e.member_id is not null
          and e.status not in ('cancelled_by_member', 'cancelled_by_agency', 'rescheduled', 'no_show') and (e.start_at at time zone $3)::date = $2::date`, [ctx.agency.id, body.date, tz]);
    if (!members.length) throw badRequest('No member has an appointment on that day.');
    const { createBatch, processBatch } = await import('../modules/eligibility/service.js');
    // Made first, marked as this day's batch, then started, so the mark is never lost to the work that follows.
    const batch = await createBatch(ctx, { kind: 'members', memberIds: members.map((m) => m.member_id), serviceDate: body.date, title: `Appointments on ${body.date}` }, { start: false });
    await query(`update o_eligibility_batch set criteria = coalesce(criteria, '{}'::jsonb) || jsonb_build_object('day_sheet', $2::text) where id = $1`, [batch.id, body.date]);
    setImmediate(() => { void processBatch(ctx, batch.id); });
    reply.code(202);
    return { batch: { id: batch.id, status: batch.status, total: batch.total, done: batch.done }, members: batch.total };
  });

  // ----- The room board: where members who have arrived are -----
  app.get('/api/calendar/board', async (request) => {
    const ctx = await requireMember(request);
    const q = z.object({ site_id: z.string().uuid().optional() }).parse(request.query);
    return roomBoard(ctx, { siteId: q.site_id ?? null });
  });
  app.post<{ Params: { id: string } }>('/api/calendar/board/:id/place', async (request) => {
    const ctx = await requireMember(request);
    const body = z.object({ location_id: z.string().uuid() }).parse(request.body);
    return placeMember(ctx, z.string().uuid().parse(request.params.id), body.location_id);
  });
  app.post<{ Params: { id: string } }>('/api/calendar/board/:id/clear', async (request) => {
    const ctx = await requireMember(request);
    const body = z.object({ reason: z.string().max(200).nullish() }).parse(request.body ?? {});
    return clearMember(ctx, z.string().uuid().parse(request.params.id), body.reason ?? null);
  });
  app.post('/api/calendar/events/:id/cancel', async (request) => {
    const ctx = await requireMember(request);
    const body = z.object({ reason: z.string().min(1, 'Choose a reason for the cancellation.').max(100), note: z.string().max(1000).nullish(), cancelled_by: z.enum(['member', 'staff', 'agency']).default('agency'), occurrence, scope, notify: z.boolean().optional(), version: z.string().nullish() }).parse(request.body);
    const ref = eventRef(request, body.occurrence);
    return cancelEvent(ctx, ref.id, { ...body, occurrence: ref.occurrence });
  });
  app.post('/api/calendar/events/:id/reschedule', async (request, reply) => {
    const ctx = await requireMember(request);
    const body = z.object({ start_at: instant, end_at: instant.optional(), staff_id: z.string().optional(), room_id: z.string().uuid().nullish(), calendar_id: z.string().uuid().optional(), reason: z.string().max(100).nullish(), rescheduled_by: z.enum(['member', 'staff', 'agency']).nullish(),
      occurrence, notify: z.boolean().optional(), override_reason: writeOptions.override_reason, version: z.string().nullish() }).parse(request.body);
    const ref = eventRef(request, body.occurrence);
    return withWarnings(reply, () => rescheduleEvent(ctx, ref.id, { ...body, room_id: body.room_id, occurrence: ref.occurrence }));
  });
  app.post('/api/calendar/events/:id/note', async (request, reply) => {
    const ctx = await requireMember(request);
    const body = z.object({ occurrence, member_id: z.string().uuid().nullish() }).parse(request.body ?? {});
    const ref = eventRef(request, body.occurrence);
    const result = await startNote(ctx, ref.id, { occurrence: ref.occurrence, member_id: body.member_id });
    if (result.created) reply.code(201);
    return result;
  });
  app.post('/api/calendar/events/:id/rsvp', async (request) => {
    const ctx = await requireMember(request);
    const body = z.object({ response: z.enum(['yes', 'no', 'maybe']), note: z.string().max(500).nullish(), proposed_start: instant.nullish(), proposed_end: instant.nullish(), occurrence, scope: z.enum(['this', 'all']).optional() }).parse(request.body);
    const ref = eventRef(request, body.occurrence);
    return rsvp(ctx, ref.id, { ...body, occurrence: ref.occurrence });
  });
  app.post('/api/calendar/events/:id/accept-proposal', async (request, reply) => {
    const ctx = await requireMember(request);
    const body = z.object({ user_id: z.string(), override_reason: writeOptions.override_reason, notify: z.boolean().optional() }).parse(request.body);
    return withWarnings(reply, () => acceptProposal(ctx, eventRef(request).id, body));
  });
  app.post('/api/calendar/events/:id/time-off-decision', async (request) => {
    const ctx = await requireMember(request);
    const body = z.object({ approve: z.boolean(), note: z.string().max(1000).nullish() }).parse(request.body);
    return decideTimeOff(ctx, eventRef(request).id, body);
  });
  app.post('/api/calendar/events/:id/roster', async (request) => {
    const ctx = await requireMember(request);
    const body = z.object({ occurrence, scope: z.enum(['this', 'all']).optional(), add: z.array(z.string().uuid()).max(200).optional(), remove: z.array(z.string().uuid()).max(200).optional(),
      attendance: z.array(z.object({ member_id: z.string().uuid(), attendance: z.string().max(40).nullable(), note: z.string().max(500).nullish() })).max(300).optional() }).parse(request.body);
    const ref = eventRef(request, body.occurrence);
    return changeRoster(ctx, ref.id, { ...body, occurrence: ref.occurrence });
  });
  // ----- Class series: plan, approval, registration, invitation status, reminders with a preview -----
  app.get('/api/calendar/events/:id/class', async (request) => { const ctx = await requireMember(request); const ref = eventRef(request); return classView(ctx, ref.id, ref.occurrence); });
  app.put('/api/calendar/events/:id/class/plan', async (request) => {
    const ctx = await requireMember(request);
    const body = z.object({ occurrence, topic: z.string().max(200).nullish(), objectives: z.string().max(4000).nullish(), followups: z.string().max(4000).nullish() }).parse(request.body);
    const ref = eventRef(request, body.occurrence);
    return saveClassPlan(ctx, ref.id, ref.occurrence, { topic: body.topic, objectives: body.objectives, followups: body.followups });
  });
  app.post('/api/calendar/events/:id/class/approve', async (request) => { const ctx = await requireMember(request); const body = z.object({ occurrence }).parse(request.body ?? {}); const ref = eventRef(request, body.occurrence); return approveClassPlan(ctx, ref.id, ref.occurrence); });
  app.post('/api/calendar/events/:id/class/register', async (request) => {
    const ctx = await requireMember(request);
    const body = z.object({ occurrence, member_ids: z.array(z.string().uuid()).min(1).max(100) }).parse(request.body);
    const ref = eventRef(request, body.occurrence);
    return registerForClass(ctx, ref.id, ref.occurrence, body.member_ids);
  });
  app.get('/api/calendar/events/:id/class/reminders', async (request) => { const ctx = await requireMember(request); const ref = eventRef(request); return classReminderPreview(ctx, ref.id, ref.occurrence); });
  app.post('/api/calendar/events/:id/class/reminders', async (request) => {
    const ctx = await requireMember(request);
    const body = z.object({ occurrence, member_ids: z.array(z.string().uuid()).max(300).optional() }).parse(request.body ?? {});
    const ref = eventRef(request, body.occurrence);
    return sendClassReminders(ctx, ref.id, ref.occurrence, { member_ids: body.member_ids });
  });
  app.post('/api/calendar/events/:id/class/answer', async (request) => {
    const ctx = await requireMember(request);
    const body = z.object({ occurrence, member_id: z.string().uuid(), answer: z.enum(['accepted', 'declined']) }).parse(request.body);
    const ref = eventRef(request, body.occurrence);
    return setInviteAnswer(ctx, ref.id, ref.occurrence, body.member_id, body.answer);
  });
  // The member's own link. No sign-in: the long random link is the key, and it shows only that person's own class.
  app.get<{ Params: { token: string } }>('/api/public/class/:token', async (request) => { limit(request, 'class-read', 60, 60_000); return publicClassInvite(request.params.token); });
  app.post<{ Params: { token: string } }>('/api/public/class/:token', async (request) => {
    limit(request, 'class-answer', 20, 60_000);
    const body = z.object({ answer: z.enum(['accepted', 'declined']) }).parse(request.body);
    return publicClassAnswer(request.params.token, body.answer);
  });
  app.post('/api/calendar/events/:id/request-confirmation', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'calendar_event.edit');
    const body = z.object({ channel: z.enum(['sms', 'email']).optional() }).parse(request.body ?? {});
    const ref = eventRef(request);
    const { event } = await getEvent(ctx, ref.id, null);
    if (!event.can_edit) throw forbidden('You can see this entry but not change it.');
    const row = (await loadEventRow(ctx.agency.id, ref.id))!;
    if (row.rrule) throw badRequest('Open a single appointment in the series to request confirmation.');
    return requestConfirmation(ctx, row, body.channel);
  });
  app.post('/api/calendar/undo', async (request) => {
    const ctx = await requireMember(request);
    const body = z.object({ undo_id: z.string().uuid() }).parse(request.body);
    const result = await undoAction(ctx, body.undo_id);
    const rows = (await Promise.all(result.event_ids.map((id) => freshRow(ctx.agency.id, id)))).filter((r): r is EventRow => Boolean(r));
    return { ...result, events: await presentAll(ctx, rows.map(asInstance)) };
  });
  app.post('/api/calendar/bulk-reassign', async (request) => {
    const ctx = await requireMember(request);
    const body = z.object({ from_staff_id: z.string(), from: instant, to: instant, to_staff_id: z.string().nullish(), action: z.enum(['preview', 'reassign', 'cancel']), instance_ids: z.array(z.string()).max(1000).optional(), reason: z.string().max(200).nullish(), override_reason: writeOptions.override_reason, notify: z.boolean().optional() }).parse(request.body);
    return bulkReassign(ctx, body);
  });

  // ===== Working hours =====
  app.get('/api/calendar/availability', async (request) => {
    const ctx = await requireMember(request);
    const staffId = (request.query as { staff_id?: string }).staff_id ?? ctx.user.id;
    assertAvailabilityAccess(ctx, staffId, false);
    const templates = await query(`select id, name, time_zone, hours, max_per_day, max_per_week from o_staff_availability where agency_id = $1 and deleted_at is null and is_template is true order by name`, [ctx.agency.id]);
    return { ...(await availabilityOf(ctx, staffId)), templates };
  });
  app.put('/api/calendar/availability', async (request) => {
    const ctx = await requireMember(request);
    const body = z.object({ id: z.string().uuid().optional(), staff_id: z.string().optional(), is_template: z.boolean().optional(), name: z.string().max(120).optional(), time_zone: timeZone.nullish(), effective_from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish(), effective_to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish(),
      hours: z.record(z.string(), z.array(z.record(z.string(), z.unknown()))), max_per_day: z.number().int().min(1).nullish(), max_per_week: z.number().int().min(1).nullish(), notes: z.string().max(2000).nullish() }).parse(request.body);
    let hours;
    try { hours = validateHours(body.hours); } catch (error) { throw badRequest((error as Error).message); }
    if (body.is_template) assertCan(ctx, body.id ? 'staff_availability.edit' : 'staff_availability.create');
    const staffId = body.is_template ? null : body.staff_id ?? ctx.user.id;
    if (staffId) assertAvailabilityAccess(ctx, staffId, true);
    const data = { name: body.name ?? (body.is_template ? 'Template' : 'Working hours'), staff_id: staffId, is_template: body.is_template === true, time_zone: body.time_zone ?? ctx.agency.timezone, effective_from: body.effective_from ?? null, effective_to: body.effective_to ?? null, hours, max_per_day: body.max_per_day ?? null, max_per_week: body.max_per_week ?? null, notes: body.notes ?? null, owner_id: staffId ?? ctx.user.id };
    if (body.id) {
      const [existing] = await query<{ staff_id: string | null }>(`select staff_id from o_staff_availability where id = $1 and agency_id = $2 and deleted_at is null`, [body.id, ctx.agency.id]);
      if (!existing) throw notFound('Working hours');
      if (existing.staff_id) assertAvailabilityAccess(ctx, existing.staff_id, true);
      await updateRecord(ctx, 'staff_availability', body.id, data, { system: true });
    } else await createRecord(ctx, 'staff_availability', data, { system: true });
    return staffId ? availabilityOf(ctx, staffId) : { ok: true };
  });
  app.delete<{ Params: { id: string } }>('/api/calendar/availability/:id', async (request, reply) => {
    const ctx = await requireMember(request);
    const [existing] = await query<{ staff_id: string | null }>(`select staff_id from o_staff_availability where id = $1 and agency_id = $2 and deleted_at is null`, [request.params.id, ctx.agency.id]);
    if (!existing) throw notFound('Working hours');
    if (existing.staff_id) assertAvailabilityAccess(ctx, existing.staff_id, true); else assertCan(ctx, 'staff_availability.delete');
    await deleteRecord(ctx, 'staff_availability', request.params.id, { system: true });
    return reply.code(204).send();
  });
  app.put('/api/calendar/availability/overrides', async (request) => {
    const ctx = await requireMember(request);
    const body = z.object({ staff_id: z.string().optional(), date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), blocks: z.array(z.record(z.string(), z.unknown())).max(12), reason: z.string().max(200).nullish() }).parse(request.body);
    const staffId = body.staff_id ?? ctx.user.id;
    assertAvailabilityAccess(ctx, staffId, true);
    let blocks;
    try { blocks = body.blocks.map((b) => validateBlock(b)); } catch (error) { throw badRequest((error as Error).message); }
    const [existing] = await query<{ id: string }>(`select id from o_availability_override where agency_id = $1 and staff_id = $2 and date = $3::date and deleted_at is null`, [ctx.agency.id, staffId, body.date]);
    if (existing) await updateRecord(ctx, 'availability_override', existing.id, { blocks, reason: body.reason ?? null }, { system: true });
    else await createRecord(ctx, 'availability_override', { staff_id: staffId, date: body.date, blocks, reason: body.reason ?? null, owner_id: staffId }, { system: true });
    return availabilityOf(ctx, staffId);
  });
  app.delete<{ Params: { id: string } }>('/api/calendar/availability/overrides/:id', async (request, reply) => {
    const ctx = await requireMember(request);
    const [existing] = await query<{ staff_id: string }>(`select staff_id from o_availability_override where id = $1 and agency_id = $2 and deleted_at is null`, [request.params.id, ctx.agency.id]);
    if (!existing) throw notFound('Changed hours');
    assertAvailabilityAccess(ctx, existing.staff_id, true);
    await deleteRecord(ctx, 'availability_override', request.params.id, { system: true });
    return reply.code(204).send();
  });
  app.post('/api/calendar/availability/apply-template', async (request) => {
    const ctx = await requireMember(request);
    if (!canManageOthers(ctx)) throw forbidden('Applying a template to other people needs the permission to manage other people’s calendars.');
    const body = z.object({ template_id: z.string().uuid(), staff_ids: idList.min(1), effective_from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish(), effective_to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish(), replace: z.boolean().default(false) }).parse(request.body);
    const [template] = await query<{ name: string; time_zone: string | null; hours: unknown; max_per_day: number | null; max_per_week: number | null }>(`select name, time_zone, hours, max_per_day, max_per_week from o_staff_availability where id = $1 and agency_id = $2 and is_template is true and deleted_at is null`, [body.template_id, ctx.agency.id]);
    if (!template) throw notFound('Template');
    for (const staffId of body.staff_ids) {
      // Hours that start later replace the current ones from that day on; until then the person keeps what they have.
      if (body.replace) for (const old of await query<{ id: string; effective_from: string | null; effective_to: string | null }>(`select id, effective_from::text, effective_to::text from o_staff_availability where agency_id = $1 and staff_id = $2 and deleted_at is null and coalesce(is_template, false) = false`, [ctx.agency.id, staffId])) {
        const from = body.effective_from && body.effective_from > localDate(now(), ctx.agency.timezone) ? body.effective_from : null;
        if (!from || (old.effective_from && old.effective_from >= from)) await deleteRecord(ctx, 'staff_availability', old.id, { system: true });
        else if (!old.effective_to || old.effective_to >= from) await updateRecord(ctx, 'staff_availability', old.id, { effective_to: localDate(startOfDay(from, 'UTC').getTime() - 1, 'UTC') }, { system: true });
      }
      await createRecord(ctx, 'staff_availability', { name: template.name, staff_id: staffId, owner_id: staffId, is_template: false, time_zone: template.time_zone ?? ctx.agency.timezone, hours: template.hours, max_per_day: template.max_per_day, max_per_week: template.max_per_week, effective_from: body.effective_from ?? null, effective_to: body.effective_to ?? null }, { system: true });
    }
    return { applied: body.staff_ids.length };
  });

  // ===== Waitlist =====
  app.get('/api/calendar/waitlist/matches', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'waitlist_entry.view');
    const q = z.object({ start: instant, end: instant, staff_id: z.string().optional(), appointment_type_id: z.string().uuid().optional(), site_id: z.string().uuid().optional(), modality: z.string().optional(), limit: z.coerce.number().int().min(1).max(50).optional() }).parse(request.query);
    return { matches: await waitlistMatches(ctx, { start: new Date(q.start), end: new Date(q.end), staff_id: q.staff_id, appointment_type_id: q.appointment_type_id, site_id: q.site_id, modality: q.modality }, q.limit ?? 10) };
  });
  app.post('/api/calendar/waitlist/offer', async (request) => {
    const ctx = await requireMember(request);
    const body = z.object({ entry_ids: z.array(z.string().uuid()).min(1).max(25), channel: z.enum(['sms', 'email']).optional(),
      slot: z.object({ start_at: instant, end_at: instant, staff_id: z.string(), appointment_type_id: z.string().uuid().nullish(), calendar_id: z.string().uuid().nullish(), site_id: z.string().uuid().nullish(), location_type: z.string().nullish() }) }).parse(request.body);
    return offerSlot(ctx, body.entry_ids, body.slot, body.channel);
  });
  app.post<{ Params: { id: string } }>('/api/calendar/waitlist/:id/book', async (request, reply) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'waitlist_entry.edit');
    const body = z.object({ event: fields, override_reason: writeOptions.override_reason, notify: z.boolean().optional() }).parse(request.body);
    return withWarnings(reply, () => atOnce(async () => {
      // One entry is one visit: a second person waits here and then hears that it is booked.
      const [entry] = await query<{ id: string; member_id: string; appointment_type_id: string | null; program_id: string | null; site_id: string | null; status: string | null }>(`select id, member_id, appointment_type_id, program_id, site_id, status from o_waitlist_entry where id = $1 and agency_id = $2 and deleted_at is null for update`, [request.params.id, ctx.agency.id]);
      if (!entry) throw notFound('Waitlist entry');
      if (entry.status && !['waiting', 'offered'].includes(entry.status)) throw conflict(entry.status === 'booked' ? 'This waitlist entry already has an appointment.' : 'This waitlist entry is closed.');
      const result = await createEvent(ctx, { appointment_type_id: entry.appointment_type_id, program_id: entry.program_id, site_id: entry.site_id, ...body.event, kind: 'appointment', member_id: entry.member_id }, body);
      await updateRecord(ctx, 'waitlist_entry', entry.id, { status: 'booked', booked_event_id: result.event?.id ?? null }, { system: true });
      reply.code(201);
      return result;
    }));
  });

  // ===== Booking pages (staff side) =====
  app.get('/api/calendar/booking-pages', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'booking_page.view');
    const pages = await query<{ id: string; slug: string }>(`select id, name, slug, description, mode, assignment, active, staff_ids, appointment_type_ids, program_id from o_booking_page where agency_id = $1 and deleted_at is null order by name`, [ctx.agency.id]);
    return { pages: pages.map((p) => ({ ...p, url: bookingPageUrl(ctx.agency.slug, p.slug), api_path: `/api/public/booking/${ctx.agency.slug}/${p.slug}` })) };
  });
  app.post<{ Params: { id: string } }>('/api/calendar/booking-pages/:id/link', async (request, reply) => {
    const ctx = await requireMember(request);
    // A link for one person changes nothing on the page: whoever books meetings may hand one out.
    assertCan(ctx, 'booking_page.view'); assertCan(ctx, 'calendar_event.create');
    const body = z.object({ member_id: z.string().uuid().nullish(), lead_id: z.string().uuid().nullish(), contact_id: z.string().uuid().nullish(), appointment_type_id: z.string().uuid().nullish(), expires_in_days: z.number().int().min(1).max(90).optional(), from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish(), to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish() }).parse(request.body ?? {});
    reply.code(201);
    return createBookingLink(ctx, request.params.id, body);
  });
  app.get<{ Params: { id: string } }>('/api/calendar/booking-pages/:id/analytics', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'booking_page.view');
    return bookingAnalytics(ctx, request.params.id, Number((request.query as { days?: string }).days ?? 90));
  });

  // ===== Google Calendar and Microsoft 365: the sign-in round trip. Everything after it is a named action. =====
  app.post('/api/calendar/connections/start', async (request) => {
    const ctx = await requireMember(request);
    const body = z.object({ provider: z.enum(['google', 'microsoft']), redirect_uri: z.string().url() }).parse(request.body);
    const allowed = (process.env.WEB_ORIGINS ?? 'http://localhost:5183').split(',').map((o) => o.trim()).filter(Boolean);
    if (!allowed.some((origin) => body.redirect_uri === origin || body.redirect_uri.startsWith(`${origin}/`))) throw badRequest('The return address is not part of this site.');
    return startConnect(ctx, body.provider, body.redirect_uri);
  });
  app.post('/api/calendar/connections/finish', async (request) => {
    const ctx = await requireMember(request);
    const body = z.object({ state: z.string().min(10).max(200), code: z.string().min(1).max(4000) }).parse(request.body);
    return finishConnect(ctx, body.state, body.code);
  });

  // ===== No sign-in needed =====
  app.get<{ Params: { agency: string; slug: string } }>('/api/public/booking/:agency/:slug', async (request) => {
    limit(request, 'booking-read', 120, 60_000);
    return publicPage(request.params.agency, request.params.slug, (request.query as { link?: string }).link);
  });
  app.get<{ Params: { agency: string; slug: string } }>('/api/public/booking/:agency/:slug/slots', async (request) => {
    limit(request, 'booking-read', 120, 60_000);
    const q = request.query as { type?: string; from?: string; to?: string; link?: string };
    return publicSlots(request.params.agency, request.params.slug, q);
  });
  app.post<{ Params: { agency: string; slug: string } }>('/api/public/booking/:agency/:slug/screen', async (request) => {
    limit(request, 'booking-read', 120, 60_000);
    return publicScreen(request.params.agency, request.params.slug, z.object({ answers: z.record(z.string(), z.unknown()).optional() }).parse(request.body ?? {}));
  });
  app.post<{ Params: { agency: string; slug: string } }>('/api/public/booking/:agency/:slug/contact', async (request, reply) => {
    limit(request, 'booking-write', 8, 10 * 60_000);
    const body = z.object({ first_name: z.string().max(80), last_name: z.string().max(80).optional(), email: z.string().max(200).optional(), phone: z.string().max(30).optional(), organization: z.string().max(200).optional(), answers: z.record(z.string(), z.unknown()).optional(),
      language: z.string().max(20).optional(), website: z.string().max(200).optional(), ok_text: z.boolean().optional(), elapsed_ms: z.number().optional(), campaign: z.record(z.string(), z.string()).optional() }).parse(request.body);
    reply.code(201);
    return publicContactRequest(request.params.agency, request.params.slug, { ...body, start: '' }, request.ip);
  });
  app.post<{ Params: { agency: string; slug: string } }>('/api/public/booking/:agency/:slug/book', async (request, reply) => {
    limit(request, 'booking-write', 8, 10 * 60_000);
    const body = z.object({ organization: z.string().max(200).optional(), campaign: z.record(z.string(), z.string()).optional(), appointment_type_id: z.string().uuid().optional(), start: instant, first_name: z.string().max(80).optional(), last_name: z.string().max(80).optional(), email: z.string().max(200).optional(), phone: z.string().max(30).optional(),
      answers: z.record(z.string(), z.unknown()).optional(), time_zone: z.string().max(60).optional(), language: z.string().max(20).optional(), link: z.string().max(100).optional(), website: z.string().max(200).optional(),
      ok_text: z.boolean().optional(), date_of_birth: z.string().max(10).optional(), cin: z.string().max(20).optional(), health_plan: z.string().max(120).optional(), elapsed_ms: z.number().optional(), code: z.string().max(12).optional() }).parse(request.body);
    reply.code(201);
    return publicBook(request.params.agency, request.params.slug, body, request.ip);
  });
  app.post<{ Params: { agency: string; slug: string } }>('/api/public/booking/:agency/:slug/code', async (request) => {
    limit(request, 'booking-code', 6, 10 * 60_000);
    return publicBookingCode(request.params.agency, request.params.slug, z.object({ email: z.string().max(200).optional(), phone: z.string().max(30).optional(), ok_text: z.boolean().optional(), language: z.string().max(20).optional(), website: z.string().max(200).optional() }).parse(request.body));
  });
  app.get<{ Params: { token: string } }>('/api/public/check-in/:token', async (request) => { limit(request, 'check-in-read', 60, 60_000);
    const { agency_id, ...page } = await checkInPage(request.params.token);
    // A front desk tablet on which staff are signed in: their sign-in does nothing from here on until the password is entered again, as with a handed-over form.
    await lockStaffHere(request, agency_id);
    return page;
  });
  app.post<{ Params: { token: string } }>('/api/public/check-in/:token', async (request) => {
    limit(request, 'check-in', 40, 10 * 60_000);
    return checkInHere(request.params.token, z.object({ last_name: z.string().min(1).max(80), date_of_birth: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }).parse(request.body), request.ip);
  });
  app.get<{ Params: { token: string } }>('/api/public/feedback/:token', async (request) => { limit(request, 'appt-read', 60, 60_000); return feedbackPage(request.params.token); });
  app.post<{ Params: { token: string } }>('/api/public/feedback/:token', async (request) => {
    limit(request, 'appt-write', 12, 10 * 60_000);
    return giveFeedback(request.params.token, z.object({ rating: z.number().int().min(1).max(5), comment: z.string().max(1000).nullable(), language: z.enum(['en', 'es']) }).parse(request.body));
  });
  // Where a referral stands, for the person who referred, from the link in the email.
  app.get<{ Params: { token: string } }>('/api/public/referral-status/:token', async (request) => { limit(request, 'appt-read', 60, 60_000); return referrerStatusPage(request.params.token); });
  // An outside guest's answer, from the link in the invitation.
  app.get<{ Params: { id: string; key: string } }>('/api/public/rsvp/:id/:key', async (request) => { limit(request, 'appt-read', 60, 60_000); return guestInvitation(request.params.id, request.params.key); });
  app.post<{ Params: { id: string; key: string } }>('/api/public/rsvp/:id/:key', async (request) => {
    limit(request, 'appt-write', 12, 10 * 60_000);
    return answerInvitation(request.params.id, request.params.key, z.object({ response: z.enum(['yes', 'no', 'maybe']), note: z.string().max(500).nullish(), proposed_start: instant.nullish() }).parse(request.body));
  });
  app.get<{ Params: { token: string } }>('/api/public/appointment/:token', async (request) => { limit(request, 'appt-read', 60, 60_000); return publicAppointmentView(request.params.token); });
  app.get<{ Params: { token: string } }>('/api/public/appointment/:token/slots', async (request) => { limit(request, 'appt-read', 60, 60_000); return publicRescheduleSlots(request.params.token, request.query as { from?: string; to?: string }); });
  app.get<{ Params: { token: string } }>('/api/public/appointment/:token/ics', async (request, reply) => {
    limit(request, 'appt-read', 60, 60_000);
    return reply.header('Content-Type', 'text/calendar; charset=utf-8').header('Content-Disposition', 'attachment; filename="appointment.ics"').send(await publicAppointmentIcs(request.params.token));
  });
  app.post<{ Params: { token: string; action: string } }>('/api/public/appointment/:token/:action', async (request) => {
    limit(request, 'appt-write', 12, 10 * 60_000);
    const action = z.enum(['confirm', 'cancel', 'reschedule', 'accept', 'decline']).parse(request.params.action);
    const body = z.object({ reason: z.string().max(1000).optional(), start: instant.optional() }).parse(request.body ?? {});
    return publicAppointmentAction(request.params.token, action, body, request.ip);
  });
  app.get<{ Params: { token: string } }>('/api/public/offer/:token', async (request) => { limit(request, 'appt-read', 60, 60_000); return publicOffer(request.params.token); });
  app.post<{ Params: { token: string } }>('/api/public/offer/:token/accept', async (request) => { limit(request, 'appt-write', 12, 10 * 60_000); return publicAcceptOffer(request.params.token, request.ip); });
  app.get<{ Params: { file: string } }>('/api/public/calendar/feed/:file', async (request, reply) => {
    limit(request, 'feed', 120, 60_000);
    const body = await feedIcs(request.params.file.replace(/\.ics$/i, ''), request.ip);
    if (!body) throw notFound('Calendar');
    return reply.header('Content-Type', 'text/calendar; charset=utf-8').header('Cache-Control', 'private, max-age=300').send(body);
  });
}
