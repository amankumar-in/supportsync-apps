// Public booking pages, the confirm / cancel link members get, and open-slot offers to the
// waitlist. Everything here runs without a signed-in person, so each function gives back only
// what the visitor needs: open times, and their own booking. Nothing else about a calendar leaves.
import { messagingSettings } from '../messaging/settings.js';
import { said, type Said } from '../clinical/common.js';
import { wroteHere } from '../crisis/door.js';
import { calendarTitle, capital, demoOf, withHost, yours } from './demo-words.js';
import { optOutIn } from '../messaging/rules.js';
import { callFacts, memberName } from '../messaging/call-instead.js';
import { memberLink } from '../portal/links.js';
import { takeInquiry } from '../crm/inquiries.js';
import { isRestricted } from '../intake/restricted.js';
import { moduleOn } from '../platform-console/holdings.js';
import { dayIn } from '../../lib/agency-date.js';
import { randomBytes } from 'node:crypto';
import { query, transaction } from '../../db/client.js';
import { enterAgency, enterTagsBy, openTags } from '../../db/scope.js';
import { now } from '../../lib/clock.js';
import type { AgencyRow, Ctx } from '../../lib/context.js';
import { badRequest, conflict, forbidden, notFound, logFailure } from '../../lib/errors.js';
import { createRecord, mayPutMembers, onRecordEvent, updateRecord } from '../../platform/engine.js';
import { logChosen } from '../../platform/lookup-purposes.js';
import { ensurePersonalCalendar, titleOutside, publicBaseUrl, schedulingSettings } from './access.js';
import { blockAllows, bookingSlots, workingBlocks, type HoursBlock, type Interval, type WeeklyHours } from './availability.js';
import { busyFor, holidaysBetween, loadEventRow, loadSchedules, TABLE, workingFor, type EventRow, freshRow, expandRows } from './events.js';
import { requireBookingCode, sendBookingCode } from './booking-verify.js';
import { buildIcs } from './ics.js';
import { formatWhen, eventLink, loadMemberContact, messageLanguage, messageMember, notifyUsers, toIcsEvent } from './notify.js';
import { bookerMail, contactMail, officeAddress, videoLink } from './appointment-mail.js';
import { tidyStops } from './message-language.js';
import { ensureSchedulingTables, queueOutbox } from './tables.js';
import { addDays, fromLocal, isValidTimeZone, localDate, parseDate, startOfDay, weekdayOf } from './tz.js';
import { bookingLanguage, bookingLanguages, bookingWords, type BookingLanguage } from '../../lib/booking-language.js';
import { answerValues, normalizeRouting, routeVisitor, type BookingQuestion } from './booking-routing.js';

/** Who a visitor is, for an agency whose online bookings become more than a new lead (SupportSync's own sales, for one). */
export interface VisitorDetails { firstName: string; lastName: string; email: string; phone: string; organization: string; okText: boolean; answers: Record<string, string | boolean | string[]>; labelled: Array<{ key: string; label: string; value: unknown }>; pageName: string; leadId: string | null; campaign: Record<string, string> }
export interface VisitorHandler { fits: (agency: AgencyRow) => boolean; person: (ctx: Ctx, details: VisitorDetails, booked: boolean) => Promise<string>; after: (ctx: Ctx, leadId: string, eventId: string, what: 'booked' | 'cancelled' | 'moved', start: Date) => Promise<void> }
let visitorHandler: VisitorHandler | null = null;
export const setVisitorHandler = (handler: VisitorHandler) => { visitorHandler = handler; };

/** A page's own hours count only when at least one day is listed; an empty object (from older saves) means each person's working hours. */
const hasHours = (hours: WeeklyHours | null | undefined): boolean => Boolean(hours && typeof hours === 'object' && Object.keys(hours).length > 0);

export interface PageRow {
  id: string; agency_id: string; name: string; slug: string; description: string | null; staff_ids: string[] | null; program_id: string | null; appointment_type_ids: string[] | null;
  ask_date_of_birth?: boolean | null; ask_medi_cal_id?: boolean | null; ask_health_plan?: boolean | null; require_phone?: boolean | null; offer_text_consent?: boolean | null;
  mode: string; assignment: string; client_rule: string | null; window_days: number | null; min_notice_minutes: number | null; max_per_day: number | null; buffer_before: number | null; buffer_after: number | null;
  slot_increment: number | null; custom_hours: WeeklyHours | null; time_zone: string | null; questions: BookingQuestion[] | null; routing: unknown; ask_organization?: boolean | null; privacy_note?: string | null; contact_message?: string | null;
  confirmation_message: string | null; cancel_cutoff_hours: number | null; allow_reschedule: boolean | null; allow_cancel: boolean | null; show_staff_names: boolean | null; languages: string[] | null;
  branding: Record<string, unknown> | null; translations: unknown; location_type: string | null; site_id: string | null; calendar_id: string | null; active: boolean | null;
  access?: string | null; member_rules?: { appointment_type_ids?: string[] | null; staff_ids?: string[] | null; min_notice_minutes?: number | null } | null; staff_weights?: Record<string, number> | null;
  verify_contact?: boolean | null; calendar_title?: string | null; ask_feedback?: boolean | null;
}

/** The page as an existing member gets it: its own types, staff and notice, where the agency set them. */
export function memberPage<T extends PageRow>(page: T): T {
  const rules = page.member_rules ?? {}; const keep = (all: string[] | null, only?: string[] | null) => (only?.length ? (all ?? []).filter((x) => only.includes(x)) : all);
  return { ...page, appointment_type_ids: keep(page.appointment_type_ids, rules.appointment_type_ids), staff_ids: keep(page.staff_ids, rules.staff_ids), min_notice_minutes: rules.min_notice_minutes ?? page.min_notice_minutes };
}
/** A personal link can offer only the days its sender chose (the agency's days, or the page's). */
const inWindow = (link: LinkRow | null, at: number, tz: string): boolean => { const day = localDate(at, tz); return (!link?.preset.from || day >= link.preset.from) && (!link?.preset.to || day <= link.preset.to); };
/** A personal link narrows the page: a member's own rules, and the one person they chose. */
function pageFor(page: PageRow, link: LinkRow | null): PageRow {
  const mine = link?.member_id ? memberPage(page) : page;
  return link?.preset.staff_id ? { ...mine, staff_ids: (mine.staff_ids ?? []).filter((x) => x === link.preset.staff_id), assignment: 'one' } : mine;
}
/** With a member choosing nobody, whoever on the page is free. */
const anyStaff = (page: PageRow, link: LinkRow | null): PageRow => (link?.preset.portal && !link.preset.staff_id && page.assignment === 'one' ? { ...page, assignment: 'round_robin_availability' } : page)
/** The forms an appointment type asks for that the person can send in from this page: those the agency opened to everybody. The others are sent by staff. */
export async function bookingForms(agencyId: string, typeId: string): Promise<Array<{ title: string; url: string | null }>> {
  const rows = await query<{ name: string; token: string | null }>(`select f.name, o.token from o_appointment_type t join o_form_definition f on f.agency_id = t.agency_id and f.deleted_at is null and f.published_version is not null and f.status <> 'retired' and t.required_forms ? f.id::text
      left join form_open o on o.agency_id = f.agency_id and o.form_id = f.id and o.active where t.agency_id = $1 and t.id = $2 order by f.name`, [agencyId, typeId]);
  return rows.map((r) => ({ title: r.name, url: r.token ? `${publicBaseUrl()}/f/${r.token}` : null }));
}

interface TypeRow { allowed_rooms?: string[] | null; id: string; name: string; name_es?: string | null; description: string | null; color: string | null; default_duration: number; modalities: string[] | null; buffer_before: number | null; buffer_after: number | null; min_notice_minutes: number | null; max_advance_days: number | null; slot_increment: number | null; default_location_type: string | null; service_code: string | null; place_of_service: string | null; intake_form: string | null; default_reminders: unknown }

/**
 * A stand-in for "the system" when something happens without a signed-in person (an online booking,
 * a member's click). The history shows `name` as who did it. `responsibleUserId` is the staff member
 * the entry belongs to; the database needs a real person to hang timeline entries on.
 */
export function systemCtx(agency: AgencyRow, name: string, ip = '', responsibleUserId?: string | null): Ctx {
  return { user: { id: responsibleUserId || 'system', name, email: '' }, agency, membership: { id: '', role_id: '', team_id: null, title: null, credentials: null, preferences: {} }, role: { id: '', key: 'system', name, record_access: 'all' }, permissions: new Set(), can: () => false, ip, userAgent: 'public' };
}

async function agencyBySlug(slug: string): Promise<AgencyRow> {
  const [agency] = await query<AgencyRow>(`select * from agency where slug = $1 and ${moduleOn('id', 'scheduling')}`, [slug]);
  if (!agency) throw notFound('Booking page');
  enterAgency(agency.id);
  return agency;
}

async function loadPage(agencySlug: string, pageSlug: string): Promise<{ agency: AgencyRow; page: PageRow; types: TypeRow[] }> {
  const agency = await agencyBySlug(agencySlug);
  const [page] = await query<PageRow>(`select * from o_booking_page where agency_id = $1 and slug = $2 and deleted_at is null`, [agency.id, pageSlug.toLowerCase()]);
  if (!page || page.active === false) throw notFound('Booking page');
  const ids = page.appointment_type_ids ?? [];
  const types = ids.length ? await query<TypeRow>(`select * from o_appointment_type where agency_id = $1 and id = any($2::uuid[]) and deleted_at is null and coalesce(status, 'active') = 'active' order by position nulls last, name`, [agency.id, ids]) : [];
  return { agency, page, types };
}

interface LinkRow { token: string; booking_page_id: string; member_id: string | null; preset: { appointment_type_id?: string; from?: string; to?: string; lead_id?: string; contact_id?: string; staff_id?: string; /** Started by the member in the member app. */ portal?: boolean }; expires_at: Date | null; used_at: Date | null }

async function loadLink(agencyId: string, page: PageRow, token: string | undefined): Promise<LinkRow | null> {
  if (!token) { if (page.access === 'portal') throw forbidden('Sign in to the member website to book here.'); if (page.client_rule === 'existing') throw forbidden('This page can only be opened with a personal booking link.'); return null; }
  await ensureSchedulingTables();
  const [link] = await query<LinkRow>(`select * from calendar_booking_link where token = $1 and agency_id = $2 and booking_page_id = $3`, [token, agencyId, page.id]);
  if (!link) throw notFound('Booking link');
  if (link.used_at) throw conflict('This booking link has already been used.');
  if (link.expires_at && link.expires_at < now()) throw conflict('This booking link has expired. Ask the agency for a new one.');
  return link;
}

/** The page's own translations win; where it has none for a type, the type's Spanish name stands in. */
function withSpanishNames(translations: unknown, types: TypeRow[]) {
  const all = (translations ?? {}) as { es?: { types?: Record<string, string> } };
  const names = Object.fromEntries(types.flatMap((t) => (t.name_es?.trim() ? [[t.id, t.name_es.trim()]] : [])));
  return Object.keys(names).length ? { ...all, es: { ...all.es, types: { ...names, ...all.es?.types } } } : translations ?? null;
}

/** What a visitor sees before choosing a time. */
export async function publicPage(agencySlug: string, pageSlug: string, linkToken?: string) {
  const { agency, page: raw, types: all } = await loadPage(agencySlug, pageSlug);
  const link = await loadLink(agency.id, raw, linkToken); const page = pageFor(raw, link); const types = all.filter((t) => page.appointment_type_ids?.includes(t.id));
  const staff = page.show_staff_names && page.staff_ids?.length ? await query<{ name: string }>(`select u.name from "user" u where u.id = any($1::text[]) order by u.name`, [page.staff_ids]) : [];
  return {
    agency: { name: agency.name, branding: agency.branding ?? {}, phone: agency.phone ?? null },
    page: { title: page.name, description: page.description, mode: page.mode, time_zone: page.time_zone || agency.timezone, questions: page.questions ?? [], screening: (page.questions ?? []).some((q) => q.before) && !link, languages: bookingLanguages(page.languages),
      branding: page.branding ?? {}, translations: withSpanishNames(page.translations, types), window_days: page.window_days ?? 60, allow_reschedule: page.allow_reschedule !== false, allow_cancel: page.allow_cancel !== false, cancel_cutoff_hours: page.cancel_cutoff_hours ?? 24,
      location_type: page.location_type, staff: staff.map((s) => s.name), personal_link: Boolean(link),
      ask_date_of_birth: Boolean(page.ask_date_of_birth), ask_medi_cal_id: Boolean(page.ask_medi_cal_id), ask_health_plan: Boolean(page.ask_health_plan), require_phone: Boolean(page.require_phone), verify_contact: page.verify_contact === true && !link, ask_organization: Boolean(page.ask_organization), privacy_note: page.privacy_note ?? null, offer_text_consent: page.offer_text_consent !== false },
    appointment_types: types.filter((t) => !link?.preset.appointment_type_id || t.id === link.preset.appointment_type_id)
      .map((t) => ({ id: t.id, name: t.name, description: t.description, color: t.color, duration_minutes: Number(t.default_duration), modalities: t.modalities ?? [] })),
  };
}

interface SlotPlan { starts: number[]; byStart: Map<number, string[]>; roomAt: Map<number, string>; durationMin: number; type: TypeRow; tz: string }

/** Open start times on a page for one appointment type, and which staff could take each. */
async function planSlots(agency: AgencyRow, page: PageRow, type: TypeRow, from: Date, to: Date, ignoreEventId?: string): Promise<SlotPlan> {
  const tz = page.time_zone || agency.timezone;
  const at = now().getTime();
  const windowEnd = at + Number(page.window_days ?? 60) * 86_400_000;
  const start = new Date(Math.max(from.getTime(), at));
  const end = new Date(Math.min(to.getTime(), windowEnd));
  const durationMin = Number(type.default_duration);
  const plan: SlotPlan = { starts: [], byStart: new Map(), roomAt: new Map(), durationMin, type, tz };
  const staffIds = (page.staff_ids ?? []).filter(Boolean);
  if (!staffIds.length || end <= start) return plan;
  const pad = 6 * 3_600_000;
  // Working blocks are taken whole (from the start of the first day to the end of the last), so the
  // grid of start times is the same whatever window is asked for.
  const dayStart = startOfDay(localDate(start, tz), tz);
  const dayEnd = new Date(startOfDay(localDate(end.getTime() - 1, tz), tz).getTime() + 25 * 3_600_000);
  const working = hasHours(page.custom_hours) ? null : await workingFor(agency.id, staffIds, dayStart, dayEnd, agency.timezone);
  const busy = await busyFor(agency.id, agency.timezone, { staffIds }, new Date(start.getTime() - pad), new Date(end.getTime() + pad), { excludeIds: ignoreEventId ? [ignoreEventId] : [] });
  const holidays = (await holidaysBetween(agency.id, localDate(start, tz), localDate(end, tz))).filter((h) => h.closed && (!h.site_id || h.site_id === page.site_id));
  const closed: Interval[] = holidays.map((h) => ({ start: startOfDay(h.date, tz).getTime(), end: startOfDay(h.date, tz).getTime() + 86_400_000 + 3_600_000 }));
  const booked = page.max_per_day ? await openTags('calendar', () => query<{ staff_id: string; start_at: Date }>(
    `select staff_id, start_at from ${TABLE} where agency_id = $1 and deleted_at is null and booking_page_id = $2 and start_at >= $3 and start_at < $4 and status not in ('cancelled_by_member', 'cancelled_by_agency', 'rescheduled') ${ignoreEventId ? 'and id <> $5' : ''}`,
    ignoreEventId ? [agency.id, page.id, new Date(start.getTime() - 86_400_000), new Date(end.getTime() + 86_400_000), ignoreEventId] : [agency.id, page.id, new Date(start.getTime() - 86_400_000), new Date(end.getTime() + 86_400_000)])) : [];
  const want = { appointment_type_id: type.id, program_id: page.program_id, site_id: page.site_id, modality: null };
  const perStaff = new Map<string, Set<number>>();
  const full = await overOwnLimit(agency, staffIds, start, end, ignoreEventId);
  for (const staff of staffIds) {
    let blocks: Array<Interval & { block: HoursBlock }>;
    if (hasHours(page.custom_hours)) blocks = workingBlocks([{ hours: page.custom_hours!, time_zone: tz }], {}, dayStart.getTime(), dayEnd.getTime(), tz);
    else blocks = working![staff] ?? [];   // No working hours set means nothing can be booked online for that person.
    const bookedPerDay: Record<string, number> = {};
    for (const b of booked) if (b.staff_id === staff) { const d = localDate(b.start_at, tz); bookedPerDay[d] = (bookedPerDay[d] ?? 0) + 1; }
    const mine = busy.filter((b) => b.staff_ids.includes(staff));
    const bufferBefore = Number(page.buffer_before ?? type.buffer_before ?? 0);
    const bufferAfter = Number(page.buffer_after ?? type.buffer_after ?? 0);
    const starts = bookingSlots({
      from: start.getTime(), to: end.getTime(), now: at, tz,
      working: blocks.filter((b) => blockAllows(b.block, want)).map((b) => ({ start: b.start, end: b.end })),
      busy: [...mine.map((b) => ({ start: b.start, end: b.end })), ...closed],
      // Appointments already booked keep the page's buffer (or their own type's, when longer) around them too.
      busyPadded: mine.filter((b) => b.kind === 'appointment').map((b) => ({ start: b.start - Math.max(bufferBefore, b.buffer_before_min ?? 0) * 60000, end: b.end + Math.max(bufferAfter, b.buffer_after_min ?? 0) * 60000 })),
      durationMin, incrementMin: Number(page.slot_increment ?? type.slot_increment ?? durationMin), bufferBeforeMin: bufferBefore, bufferAfterMin: bufferAfter,
      minNoticeMin: Math.max(Number(page.min_notice_minutes ?? 0), Number(type.min_notice_minutes ?? 0)),
      maxAdvanceDays: type.max_advance_days ? Math.min(Number(type.max_advance_days), Number(page.window_days ?? 60)) : Number(page.window_days ?? 60),
      maxPerDay: page.max_per_day, bookedPerDay,
    });
    perStaff.set(staff, new Set(starts.filter((s) => !full(staff, s))));
  }
  const all = new Set<number>();
  if (page.assignment === 'collective') {
    for (const s of perStaff.get(staffIds[0]!) ?? []) if (staffIds.every((id) => perStaff.get(id)!.has(s))) { all.add(s); plan.byStart.set(s, staffIds); }
  } else {
    const pool = page.assignment === 'one' ? staffIds.slice(0, 1) : staffIds;
    for (const staff of pool) for (const s of perStaff.get(staff) ?? []) { all.add(s); plan.byStart.set(s, [...(plan.byStart.get(s) ?? []), staff]); }
  }
  plan.starts = [...all].sort((a, b) => a - b);
  // An in-person visit whose type names its rooms is offered only when one of them is free.
  const rooms = needsRoom(page, type) ? await roomsOf(agency.id, type, page.site_id) : null;
  if (rooms && plan.starts.length) {
    const taken = await busyFor(agency.id, agency.timezone, { resourceIds: rooms.map((r) => r.id) }, new Date(start.getTime() - pad), new Date(end.getTime() + pad), { excludeIds: ignoreEventId ? [ignoreEventId] : [] });
    plan.starts = plan.starts.filter((s) => {
      const room = rooms.find((r) => r.shared || !taken.some((b) => b.resource_ids.includes(r.id) && b.start < s + durationMin * 60000 && s < b.end));
      if (room) plan.roomAt.set(s, room.id); else plan.byStart.delete(s);
      return Boolean(room);
    });
  }
  return plan;
}

const needsRoom = (page: PageRow, type: TypeRow) => Array.isArray(type.allowed_rooms) && type.allowed_rooms.length > 0 && (page.location_type ?? type.default_location_type ?? 'site') === 'site';
async function roomsOf(agencyId: string, type: TypeRow, siteId: string | null) {
  return query<{ id: string; shared: boolean }>(`select id, coalesce(allow_double_booking, false) as shared from o_schedule_resource where agency_id = $1 and id::text = any($2::text[]) and deleted_at is null and coalesce(status, 'active') = 'active' and ($3::uuid is null or site_id is null or site_id = $3) order by name`, [agencyId, type.allowed_rooms, siteId]);
}

/** Whether a person's own daily or weekly limit is already reached on the day of a start time, counting all their appointments. */
async function overOwnLimit(agency: AgencyRow, staffIds: string[], from: Date, to: Date, ignoreEventId?: string): Promise<(staff: string, start: number) => boolean> {
  const tz = agency.timezone;
  const schedules = await loadSchedules(agency.id, staffIds, tz);
  const capped = staffIds.filter((id) => schedules.get(id)?.schedules.some((s) => s.max_per_day || s.max_per_week));
  if (!capped.length) return () => false;
  const week = 7 * 86_400_000;
  const mine = (await busyFor(agency.id, tz, { staffIds: capped }, new Date(from.getTime() - week), new Date(to.getTime() + week), { excludeIds: ignoreEventId ? [ignoreEventId] : [] })).filter((b) => b.kind === 'appointment');
  return (staff, start) => {
    if (!capped.includes(staff)) return false;
    const day = localDate(start, tz);
    const s = schedules.get(staff)!.schedules.filter((x) => (!x.effective_from || x.effective_from <= day) && (!x.effective_to || x.effective_to >= day)).sort((a, b) => (b.effective_from ?? '').localeCompare(a.effective_from ?? ''))[0];
    if (!s) return false;
    const booked = mine.filter((b) => b.staff_ids.includes(staff));
    if (s.max_per_day && booked.filter((b) => localDate(b.start, tz) === day).length >= s.max_per_day) return true;
    const d = parseDate(day); const weekStart = fromLocal(addDays(d, -weekdayOf(d.y, d.m, d.d)), tz).getTime();
    return Boolean(s.max_per_week) && booked.filter((b) => b.start >= weekStart && b.start < weekStart + week).length >= s.max_per_week!;
  };
}

function range(fromDate: string | undefined, toDate: string | undefined, tz: string): { from: Date; to: Date } {
  const today = localDate(now(), tz);
  const first = fromDate && /^\d{4}-\d{2}-\d{2}$/.test(fromDate) && fromDate > today ? fromDate : today;
  const from = startOfDay(first, tz);
  let to = toDate && /^\d{4}-\d{2}-\d{2}$/.test(toDate) && toDate >= first ? new Date(startOfDay(toDate, tz).getTime() + 26 * 3_600_000) : new Date(from.getTime() + 31 * 86_400_000);
  if (to.getTime() - from.getTime() > 62 * 86_400_000) to = new Date(from.getTime() + 62 * 86_400_000);
  return { from, to };
}

/** Open times between two dates (at most two months at a time). */
export async function publicSlots(agencySlug: string, pageSlug: string, input: { type?: string; from?: string; to?: string; link?: string }) {
  const { agency, page: raw, types: all } = await loadPage(agencySlug, pageSlug);
  const link = await loadLink(agency.id, raw, input.link); const page = anyStaff(pageFor(raw, link), link); const types = all.filter((t) => page.appointment_type_ids?.includes(t.id));
  const type = types.find((t) => t.id === input.type) ?? (types.length === 1 ? types[0] : undefined);
  if (!type) throw badRequest('Choose the kind of appointment.');
  const tz = page.time_zone || agency.timezone;
  const { from, to } = range(input.from, input.to, tz);
  const plan = await planSlots(agency, page, type, from, to);
  plan.starts = plan.starts.filter((s) => inWindow(link, s, tz));
  const slots = plan.starts.map((s) => ({ start: new Date(s).toISOString(), end: new Date(s + plan.durationMin * 60000).toISOString() }));
  return { time_zone: tz, duration_minutes: plan.durationMin, slots, days: [...new Set(plan.starts.map((s) => localDate(s, tz)))] };
}

/** The free times of one page for chosen people, for staff moving or making a booking. The page's own rules hold: notice, days off, buffers. */
export async function pageSlots(agency: AgencyRow, pageId: string, typeId: string, staffIds: string[], from?: string, to?: string, ignoreEventId?: string) {
  const [page] = await query<PageRow>(`select * from o_booking_page where id = $1 and agency_id = $2 and deleted_at is null`, [pageId, agency.id]);
  const [type] = await query<TypeRow>(`select * from o_appointment_type where id = $1 and agency_id = $2 and deleted_at is null`, [typeId, agency.id]);
  if (!page || !type) throw notFound('Booking page');
  const tz = page.time_zone || agency.timezone;
  const span = range(from, to, tz);
  const plan = await planSlots(agency, { ...page, staff_ids: staffIds, assignment: 'round_robin_equal' }, type, span.from, span.to, ignoreEventId);
  return { time_zone: tz, duration_minutes: plan.durationMin, slots: plan.starts.map((t) => ({ start: new Date(t).toISOString(), end: new Date(t + plan.durationMin * 60000).toISOString() })), days: [...new Set(plan.starts.map((t) => localDate(t, tz)))] };
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const clip = (value: unknown, max: number) => (typeof value === 'string' ? value.trim().slice(0, max) : '');

export interface BookingInput {
  appointment_type_id?: string; start: string; first_name?: string; last_name?: string; email?: string; phone?: string; answers?: Record<string, unknown>; time_zone?: string; language?: string; link?: string;
  /** The person agreed to texts about this appointment. */
  ok_text?: boolean;
  date_of_birth?: string; cin?: string; health_plan?: string;
  /** Milliseconds the visitor spent on the page; bots submit instantly. */
  elapsed_ms?: number;
  /** Hidden field real people leave empty. */
  website?: string;
  organization?: string;
  /** The code sent to the visitor, when the page asks for one. */
  code?: string;
  /** Where the visitor came from: utm_source and the like, and the page that linked here. */
  campaign?: Record<string, string>;
}

/** Checks a visitor's answers against the page's questions. With `only: 'before'`, just the ones asked before the times. */
function readAnswers(page: PageRow, given: Record<string, unknown> | undefined, skipBefore = false, only?: 'before'): Record<string, string | boolean | string[]> {
  const answers: Record<string, string | boolean | string[]> = {};
  for (const q of page.questions ?? []) {
    if (only === 'before' && !q.before) continue;
    const raw = given?.[q.key];
    const value = q.type === 'checkbox' ? raw === true : q.type === 'multiselect' ? (Array.isArray(raw) ? raw.map((v) => clip(v, 200)).filter(Boolean).slice(0, 50) : []) : clip(raw, 2000);
    const empty = value === '' || value === false || (Array.isArray(value) && !value.length);
    if (q.required && empty && !(skipBefore && q.before)) throw badRequest(`Please answer: ${q.label}`);
    if (['dropdown', 'multiselect'].includes(q.type) && !empty && q.options?.length && answerValues(value).some((v) => !q.options!.includes(v))) throw badRequest(`Choose one of the options for: ${q.label}`);
    answers[q.key] = value;
  }
  return answers;
}
const labelledAnswers = (page: PageRow, answers: Record<string, unknown>) => (page.questions ?? []).map((q) => ({ key: q.key, label: q.label, value: answers[q.key] ?? null }));
const campaignOf = (raw: Record<string, string> | undefined) => Object.fromEntries(Object.entries(raw ?? {}).filter(([k, v]) => ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'referrer', 'page'].includes(k) && typeof v === 'string' && v).map(([k, v]) => [k, v.slice(0, 200)]));

/** Where the answers before the times lead: one kind of appointment, any of them, or a request that staff answer. */
export async function publicScreen(agencySlug: string, pageSlug: string, input: { answers?: Record<string, unknown> }) {
  const { page, types } = await loadPage(agencySlug, pageSlug);
  const go = routeVisitor(normalizeRouting(page.routing), readAnswers(page, input.answers, false, 'before'));
  return go.to === 'contact' ? { to: 'contact' as const, appointment_type_ids: [] } : { to: 'times' as const, appointment_type_ids: go.to === 'type' ? types.filter((t) => t.id === go.appointment_type_id).map((t) => t.id) : types.map((t) => t.id) };
}

/** The visitor leaves their details instead of taking a time. Staff get a lead and a notification. */
export async function publicContactRequest(agencySlug: string, pageSlug: string, input: BookingInput, ip: string) {
  const { agency, page } = await loadPage(agencySlug, pageSlug);
  if (input.website || (typeof input.elapsed_ms === 'number' && input.elapsed_ms < 2500)) throw badRequest('This could not be sent. Please try again.');
  const firstName = clip(input.first_name, 80); const lastName = clip(input.last_name, 80); const email = clip(input.email, 200).toLowerCase(); const phone = clip(input.phone, 30); const organization = clip(input.organization, 200);
  if (!firstName) throw badRequest('Enter your first name.');
  if (!EMAIL.test(email) && phone.replace(/\D/g, '').length < 10) throw badRequest('Enter an email address or a phone number so we can reach you.');
  // Someone looking for care may write on their own behalf, so the organization is asked for but not required here.
  const answers = readAnswers(page, input.answers, false, 'before');
  const owner = (page.staff_ids ?? [])[0] ?? null;
  const ctx = systemCtx(agency, 'Contact request', ip, owner);
  const labelled = labelledAnswers(page, answers).filter((a) => answerValues(a.value).length);
  let leadId: string;
  if (visitorHandler?.fits(agency)) leadId = await visitorHandler.person(ctx, { firstName, lastName, email, phone, organization, okText: input.ok_text === true, answers, labelled, pageName: page.name, leadId: null, campaign: campaignOf(input.campaign) }, false);
  else {
    const said = labelled.map((a) => `${a.label}: ${answerValues(a.value).join(', ')}`).join('\n');
    ({ leadId } = await takeInquiry(ctx, { ownerId: owner, title: `Contact request: ${page.name}`, text: said, tell: false, facts: { first_name: firstName, last_name: lastName, company: organization, email, phone, sms_ok: input.ok_text === true, consent_to_contact: true, source: 'website_form', source_detail: `Contact request: ${page.name}`.slice(0, 250), need: said, program_id: page.program_id ?? undefined } }));
  }
  wroteHere({ name: [firstName, lastName].filter(Boolean).join(' '), phone, email, where: 'Contact request on your booking page', link: { open: 'Open lead', to: `/o/lead/${leadId}` }, links: { lead_id: leadId }, staffId: owner, closed: await isRestricted(agency.id, 'lead', leadId) });
  // About a program with a tag the approved person hears of it as the lead is saved, without a name (intake/restricted.ts).
  if (!(await isRestricted(agency.id, 'lead', leadId))) await notifyUsers(agency.id, page.staff_ids ?? [], { kind: 'booking', title: `Contact request: ${organization || [firstName, lastName].filter(Boolean).join(' ')}`, body: page.name, link: `/o/lead/${leadId}` });
  const contactWords = bookingWords(page.translations, bookingLanguage(input.language)).contact_message?.trim() || page.contact_message?.trim();
  if (EMAIL.test(email)) {
    const { subject, mail } = contactMail(agency.name, firstName, bookingLanguage(input.language) ?? 'en', contactWords);
    await queueOutbox({ agencyId: agency.id, channel: 'email', to: email, kind: 'booking_contact', at: now(), subject, body: mail });
  }
  return { ok: true, message: contactWords || null };
}

/** Books an open time: creates a lead (unless a personal link names the member) and the appointment, tentative until staff approve when the page works by request. */
/** With `by`, a member of our staff books for someone who asked: no code, no trap for programs and no required questions, and it goes to that person. */
export async function publicBook(agencySlug: string, pageSlug: string, input: BookingInput, ip: string, by?: { staffId?: string | null }) {
  const { agency, page: raw, types: all } = await loadPage(agencySlug, pageSlug);
  const link = await loadLink(agency.id, raw, input.link); const found = anyStaff(pageFor(raw, link), link);
  const page: PageRow = by?.staffId ? { ...found, staff_ids: [by.staffId], assignment: 'one' } : found; const types = all.filter((t) => page.appointment_type_ids?.includes(t.id));
  if (!by && (input.website || (typeof input.elapsed_ms === 'number' && input.elapsed_ms < 2500))) throw badRequest('This booking could not be completed. Please try again.');
  const type = types.find((t) => t.id === input.appointment_type_id) ?? (types.length === 1 ? types[0] : undefined);
  if (!type) throw badRequest('Choose the kind of appointment.');
  if (link?.preset.appointment_type_id && link.preset.appointment_type_id !== type.id) throw badRequest('This link is for a different kind of appointment.');
  const start = new Date(input.start);
  if (Number.isNaN(start.getTime())) throw badRequest('Choose a time.');
  if (!inWindow(link, start.getTime(), page.time_zone || agency.timezone)) throw badRequest('Choose a time.');
  const firstName = clip(input.first_name, 80); const lastName = clip(input.last_name, 80); const email = clip(input.email, 200).toLowerCase(); const phone = clip(input.phone, 30);
  if (!link?.member_id) {
    if (!firstName) throw badRequest('Enter your first name.');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && !phone) throw badRequest('Enter an email address or a phone number so we can reach you.');
    if (page.require_phone && phone.replace(/\D/g, '').length < 10) throw badRequest('Enter a phone number we can call you back on.');
  }
  const dob = clip(input.date_of_birth, 10); const cin = clip(input.cin, 20).toUpperCase(); const healthPlan = clip(input.health_plan, 120);
  if (dob && (!/^\d{4}-\d{2}-\d{2}$/.test(dob) || dob > dayIn(agency.timezone) || dob < '1900-01-01')) throw badRequest('Check the date of birth.');
  // Medi-Cal ID (CIN): eight digits and a letter. Checked for shape only; eligibility is checked by staff.
  if (cin && !/^\d{8}[A-Z]$/.test(cin)) throw badRequest('A Medi-Cal ID is 8 numbers followed by a letter, for example 91234567A.');
  const answers = readAnswers(page, input.answers, Boolean(link || by));
  if (page.ask_organization && !link && !by && !clip(input.organization, 200)) throw badRequest('Enter your organization’s name.');
  if (!link && !by) {
    const go = routeVisitor(normalizeRouting(page.routing), answers);
    if (go.to === 'contact') throw badRequest('Send your details and we will contact you to arrange a time.');
    if (go.to === 'type' && go.appointment_type_id !== type.id) throw badRequest('Choose the kind of appointment.');
  }
  if (page.verify_contact && !link && !by) await requireBookingCode(agency, page.id, { email, phone, code: input.code });
  const tz = page.time_zone || agency.timezone;

  const result = await transaction(async (q) => {
    await lockStaff(q, agency.id, [...(page.staff_ids ?? []), ...(needsRoom(page, type) ? type.allowed_rooms! : [])]);
    const plan = await planSlots(agency, page, type, new Date(start.getTime() - 3_600_000), new Date(start.getTime() + plan0(type) + 3_600_000));
    const free = plan.byStart.get(start.getTime());
    if (!free?.length) throw conflict('That time was just taken. Please choose another.');
    const weight = (id: string) => Number(page.staff_weights?.[id] ?? 1);
    let staffId = page.assignment === 'round_robin_availability' && page.staff_weights ? [...free].sort((x, y) => weight(y) - weight(x))[0]! : free[0]!;
    if (page.assignment === 'round_robin_equal' && free.length > 1) {
      const counts = await openTags('calendar', () => query<{ staff_id: string; n: number }>(`select staff_id, count(*)::int as n from ${TABLE} where agency_id = $1 and deleted_at is null and booking_page_id = $2 and start_at >= $3 and staff_id = any($4::text[]) group by staff_id`, [agency.id, page.id, new Date(now().getTime() - 30 * 86_400_000), free]));
      const n = (id: string) => counts.find((c) => c.staff_id === id)?.n ?? 0;
      staffId = [...free].sort((a, b) => n(a) / weight(a) - n(b) / weight(b))[0]!;
    }
    // Used up first. When the booking fails, this is taken back with it.
    if (link && !(await q(`update calendar_booking_link set used_at = $2 where token = $1 and used_at is null returning token`, [link.token, now()])).length) throw conflict('This link was already used.');
    const ctx = systemCtx(agency, 'Online booking', ip, staffId);
    let leadId: string | null = null;
    // A link made for a contact books a meeting with that contact, and nobody becomes a new inquiry.
    const [contact] = link?.preset.contact_id ? await query<{ id: string; organization_id: string | null }>(`select id, organization_id from o_contact where id = $1 and agency_id = $2 and deleted_at is null`, [link.preset.contact_id, agency.id]) : [];
    if (contact) leadId = null;
    else if (!link?.member_id && visitorHandler?.fits(agency)) {
      leadId = await visitorHandler.person(ctx, { firstName, lastName, email, phone, organization: clip(input.organization, 200), okText: input.ok_text === true, answers, labelled: labelledAnswers(page, answers), pageName: page.name, leadId: link?.preset.lead_id ?? null, campaign: campaignOf(input.campaign) }, true);
    } else if (!link?.member_id && link?.preset.lead_id) leadId = link.preset.lead_id;
    else if (!link?.member_id) {
      ({ leadId } = await takeInquiry(ctx, { ownerId: staffId, title: `Online booking: ${page.name}`, text: type.name, tell: false, facts: { first_name: firstName, last_name: lastName, company: clip(input.organization, 200), email, phone, date_of_birth: dob, cin, health_plan: healthPlan, sms_ok: input.ok_text === true, consent_to_contact: true, source: 'website_form', source_detail: `Booking page: ${page.name}`.slice(0, 250), program_id: page.program_id ?? undefined } }));
    }
    const calendarId = page.calendar_id ?? (await ensurePersonalCalendar(ctx, staffId)).id;
    const others = page.assignment === 'collective' ? free.filter((id) => id !== staffId) : [];
    const event = await createRecord(ctx, 'calendar_event', {
      title: link?.member_id ? type.name : `${type.name}: ${[firstName, lastName].filter(Boolean).join(' ')}`.slice(0, 300), kind: 'appointment', calendar_id: calendarId, appointment_type_id: type.id,
      status: page.mode === 'instant' ? 'scheduled' : 'requested', start_at: start.toISOString(), end_at: new Date(start.getTime() + plan.durationMin * 60000).toISOString(), time_zone: tz,
      staff_id: staffId, organizer_id: staffId, owner_id: staffId, attendees: others.map((id) => ({ type: 'staff', user_id: id })), member_id: link?.member_id ?? null, lead_id: leadId, contact_id: contact?.id ?? null, organization_id: contact?.organization_id ?? null, program_id: page.program_id,
      // A video visit has its room from the start, so that the link is in the booker's first email.
      ...((page.location_type ?? type.default_location_type) === 'telehealth' ? { telehealth_room: randomBytes(12).toString('base64url') } : {}),
      location_type: page.location_type ?? type.default_location_type ?? null, site_id: page.site_id, service_code: type.service_code, place_of_service: type.place_of_service,
      ...(plan.roomAt.has(start.getTime()) ? { room_id: plan.roomAt.get(start.getTime()) } : {}), booking_page_id: page.id, booked_online: true, booking_answers: { answers, labelled: labelledAnswers(page, answers), ok_text: input.ok_text === true, time_zone: isValidTimeZone(input.time_zone) ? input.time_zone : null, language: bookingLanguage(input.language) ?? (clip(input.language, 20) || null), contact: link?.member_id ? null : { organization: clip(input.organization, 200) || null, first_name: firstName, last_name: lastName, email, phone, date_of_birth: dob || null, cin: cin || null, health_plan: healthPlan || null } },
    }, { system: true });
    return { eventId: event.id, staffId, leadId };
  });

  const row = (await freshRow(agency.id, result.eventId))!;
  wroteHere({ memberId: link?.member_id ?? null, name: [firstName, lastName].filter(Boolean).join(' '), phone, email, where: 'Online booking', link: { open: 'Open appointment', to: eventLink(row, agency.timezone) }, staffId: result.staffId, ...(result.leadId ? { links: { lead_id: result.leadId } } : {}) });
  if (result.leadId && visitorHandler?.fits(agency)) await visitorHandler.after(systemCtx(agency, 'Online booking', ip, result.staffId), result.leadId, row.id, 'booked', row.start_at);
  // The booker reads the time in the zone they picked on the page, with the zone named.
  const bookerTz = isValidTimeZone(input.time_zone) ? input.time_zone! : tz;
  const bookerLang = bookingLanguage(input.language) ?? 'en';
  const said = bookingWords(page.translations, bookerLang); const typeName = said.types?.[type.id] || (bookerLang === 'es' && type.name_es) || type.name; const confirmation = said.confirmation_message || page.confirmation_message;
  const when = formatWhen(row.start_at, bookerTz, false, bookerLang, true);
  await notifyUsers(agency.id, [result.staffId, ...(row.attendees ?? []).map((a) => a.user_id)], { kind: 'booking', title: page.mode === 'instant' ? 'New online booking' : 'Booking request to approve', body: formatWhen(row.start_at, agency.timezone).text, link: eventLink(row, agency.timezone) });
  const manage = `${publicBaseUrl()}/appointment/${row.confirm_token}`;
  const forms = await bookingForms(agency.id, type.id);
  const demo = await demoOf(agency, page.slug, row);
  if (email && !link?.member_id) {
    const ics = buildIcs([toIcsEvent(row, agency.timezone, { minimal: true, title: page.calendar_title || (demo ? calendarTitle(demo, bookerLang === 'es') : bookerLang === 'es' ? 'Cita' : 'Appointment') })], { method: 'PUBLISH', now: now() });
    const es = bookerLang === 'es';
    const instant = page.mode === 'instant';
    const { subject, mail } = await bookerMail(agency, row, instant ? 'booked' : 'requested', { name: firstName, lang: bookerLang, zone: bookerTz, note: confirmation, forms });
    await queueOutbox({ agencyId: agency.id, channel: 'email', to: email, eventId: row.id, kind: 'booking_confirmation', at: now(), subject, body: mail, attachments: instant ? [{ filename: 'appointment.ics', content_type: 'text/calendar', content: ics }] : [] });
  } else if (link?.member_id) await messageMember(agency, row, link.member_id, 'created');
  if (phone && input.ok_text === true && !link?.member_id) {
    const es = bookerLang === 'es';
    await queueOutbox({ agencyId: agency.id, channel: 'sms', to: phone, eventId: row.id, kind: 'booking_confirmation', at: now(), language: es ? 'es' : 'en',
      body: tidyStops(demo && page.mode === 'instant' ? `${agency.name}: ${yours(demo, es)}${withHost(demo, es)}, ${when.text}. ${es ? 'Para cambiar o cancelar' : 'Change or cancel'}: ${manage}` : page.mode === 'instant'
        ? (es ? `${agency.name}: su cita quedó programada para el ${when.text}. Para cambiar o cancelar: ${manage}` : `${agency.name}: you're booked for ${when.text}. Change or cancel: ${manage}`)
        : (es ? `${agency.name}: recibimos su solicitud para el ${when.text} y le confirmaremos pronto. ${manage}` : `${agency.name}: we got your request for ${when.text} and will confirm soon. ${manage}`)) });
  }
  return { status: row.status, start: row.start_at.toISOString(), end: row.end_at.toISOString(), time_zone: tz, appointment_type: typeName, confirmation_message: confirmation, manage_token: row.confirm_token, manage_url: manage, ics_url: `/api/public/appointment/${row.confirm_token}/ics`, intake_form: type.intake_form, forms };
}

const plan0 = (type: TypeRow) => Number(type.default_duration) * 60000;

// ---------- The member's own link: see, confirm, cancel, reschedule ----------

/** The language of the person the link was sent to: the one they booked in, or the one they read. */
async function readerLanguage(agencyId: string, booked: unknown, memberId: string | null | undefined): Promise<BookingLanguage> {
  const chosen = bookingLanguage((booked as { language?: string } | null)?.language);
  if (chosen || !memberId) return chosen ?? 'en';
  const [m] = await query<{ written_language: string | null }>(`select written_language from o_member where id = $1 and agency_id = $2`, [memberId, agencyId]);
  return bookingLanguage(m?.written_language) ?? 'en';
}

/** One booking at a time for a person or room, whichever page, link or offer it comes from, so neither is booked twice for the same time. */
async function lockStaff(q: typeof query, agencyId: string, staffIds: string[]): Promise<void> {
  for (const id of [...new Set(staffIds)].sort()) await q(`select pg_advisory_xact_lock(hashtext($1))`, [`staff:${agencyId}:${id}`]);
}

async function byToken(token: string): Promise<{ agency: AgencyRow; row: EventRow; page: PageRow | null; language: BookingLanguage }> {
  if (!/^[A-Za-z0-9_-]{20,100}$/.test(token)) throw notFound('Appointment');
  enterTagsBy('own link');
  const [row] = await query<EventRow>(`select * from ${TABLE} where confirm_token = $1 and deleted_at is null`, [token]);
  if (!row || row.kind !== 'appointment') throw notFound('Appointment');
  enterAgency(row.agency_id);
  const [agency] = await query<AgencyRow>(`select * from agency where id = $1`, [row.agency_id]);
  const [page] = row.booking_page_id ? await query<PageRow>(`select * from o_booking_page where id = $1 and agency_id = $2`, [row.booking_page_id, row.agency_id]) : [];
  if (row.rrule) {
    const from = now(); const { instances } = await expandRows(row.agency_id, [row], from, new Date(from.getTime() + 370 * 86_400_000), agency!.timezone, { perSeriesLimit: 1 });
    if (instances[0]) Object.assign(row, { start_at: instances[0].start, end_at: instances[0].end });
  }
  return { agency: agency!, row, page: page ?? null, language: await readerLanguage(row.agency_id, (row as { booking_answers?: unknown }).booking_answers, row.member_id) };
}

async function publicAppointment(agency: AgencyRow, row: EventRow, page: PageRow | null, language: BookingLanguage, place: string | null = null) {
  const at = now().getTime();
  // A repeating entry's link is for no one day, so nothing is changed from it: it shows the next date and the office's number.
  const open = !row.rrule && ['requested', 'scheduled', 'confirmed'].includes(row.status) && row.start_at.getTime() > at;
  const cutoff = page ? Number(page.cancel_cutoff_hours ?? 24) * 3_600_000 : 0;
  const beforeCutoff = row.start_at.getTime() - at >= cutoff;
  // Minimum necessary: when, how, and who to call. No program, staff surname, notes or reason for the visit.
  return {
    agency: { name: agency.name, phone: agency.phone, branding: agency.branding ?? {} }, language, status: row.status, start: row.start_at.toISOString(), end: row.end_at.toISOString(), time_zone: row.time_zone || agency.timezone,
    video_url: ['scheduled', 'confirmed', 'checked_in', 'in_session'].includes(row.status) && row.end_at.getTime() > at ? videoLink(row) : null,
    demo: await demoOf(agency, page?.slug, row),
    location_type: row.location_type, place, confirmed: row.confirmation_status === 'confirmed' || row.status === 'confirmed',
    // A time staff offered for a request: the person accepts or declines it here.
    proposed: open && row.status === 'requested' && Boolean(row.proposed_at),
    can_confirm: open && row.status === 'scheduled', can_cancel: open && (page ? page.allow_cancel !== false && beforeCutoff : true), can_reschedule: open && Boolean(page) && page!.allow_reschedule !== false && beforeCutoff,
    late_cancel_hours: schedulingSettings(agency).late_cancel_hours,
  };
}

export async function publicAppointmentView(token: string) {
  const { agency, row, page, language } = await byToken(token);
  return { ...await publicAppointment(agency, row, page, language, await officeAddress(agency.id, row)), language_help: messagingSettings(agency).languageNotice };
}

export async function publicAppointmentIcs(token: string): Promise<string> {
  const { agency, row, page, language } = await byToken(token);
  // Neutral by default: a shared phone or calendar shows only that there is an appointment.
  const demo = await demoOf(agency, page?.slug, row);
  return buildIcs([toIcsEvent(row, agency.timezone, { title: page?.calendar_title || (demo ? calendarTitle(demo, language === 'es') : language === 'es' ? 'Cita' : 'Appointment'), minimal: true })], { now: now() });
}

/** A member answered a reminder by text: 1 confirms, 2 asks for a change. It applies to the appointment the member was last
 *  reminded about, when that is one single, still-open appointment. 1 sets "confirmed"; 2 changes nothing on the calendar
 *  and makes exactly one follow-up task for staff. Anything unclear goes to a person, never to a guess. Returns the words
 *  to text back, or null when there is nothing to act on. */
export async function memberTextReply(agency: AgencyRow, phone: string, kind: 'confirm' | 'change'): Promise<{ text: string; memberId: string } | null> {
  const at = now();
  const reminded = await query<EventRow>(
    `select distinct on (e.id) e.* from outbox_message o join ${TABLE} e on e.id = o.related_event_id and e.agency_id = o.agency_id
      where o.agency_id = $1 and o.channel = 'sms' and o.kind in ('member_reminder', 'member_confirm') and o.status in ('sent', 'delivered') and right(regexp_replace(coalesce(o.to_address, o."to"), '\\D', '', 'g'), 10) = right($2, 10) and coalesce(o.sent_at, o.created_at) > $3
        and e.deleted_at is null and e.member_id = o.member_id and e.kind = 'appointment' and e.status in ('scheduled', 'confirmed', 'requested') and (e.end_at > $4 or e.rrule is not null) order by e.id`,
    [agency.id, phone, new Date(at.getTime() - 7 * 86_400_000), at]);
  // Nothing waits, or two people on one phone have something waiting: nobody can say whose answer it is. The text stands in the inbox and nothing changes.
  if (new Set(reminded.map((e) => e.member_id)).size !== 1) return null;
  const memberId = reminded[0]!.member_id!; const spanish = messageLanguage((await loadMemberContact(agency.id, memberId))?.written_language) === 'es';
  const say = (en: string, es: string) => ({ text: `${spanish ? es : en} ${optOutIn(spanish ? 'es' : 'en')}`, memberId });
  const { createTask } = await import('../clinical/common.js');
  const { systemCtxFor } = await import('../workflow/store.js');
  const ctx = systemCtxFor(agency);
  const one = reminded.length === 1 ? reminded[0]! : null;
  const when = one && !one.rrule ? formatWhen(one.start_at, agency.timezone).text : null;
  const facts = await callFacts(agency.id, memberId); const name = await memberName(agency.id, memberId);
  const task = (words: Said, row: EventRow | null, key: string) => createTask(ctx, {
    ...said(words), lines: [['Appointment', when ?? 'More than one was reminded, or it repeats'], 'Nothing was changed on the calendar.', ...facts],
    assignee_id: row?.staff_id ?? row?.organizer_id ?? reminded[0]!.staff_id ?? null, member_id: memberId, episode_id: row?.episode_id ?? null, due_date: localDate(at, agency.timezone), type: 'call', priority: 'high', source: 'Text reply', source_key: key,
  });
  if (kind === 'confirm' && one && !one.rrule && one.confirm_token) {
    if (one.status === 'confirmed') return say('Thank you. Your appointment is already confirmed.', 'Gracias. Su cita ya está confirmada.');
    if (one.status === 'scheduled') {
      await updateRecord(ctx, 'calendar_event', one.id, { status: 'confirmed', confirmation_status: 'confirmed', confirmed_at: at.toISOString(), confirmed_via: 'sms' }, { system: true, reason: 'Confirmed by the member by text (replied 1)' });
      await notifyUsers(agency.id, [one.staff_id], { title: 'Appointment confirmed by the member', body: `${titleOutside(one)} · ${when}`, link: eventLink(one, agency.timezone) });
      return say('Thank you. Your appointment is confirmed.', 'Gracias. Su cita está confirmada.');
    }
  }
  if (kind === 'confirm') {
    await task([`Confirm the appointment of ${name}, who replied 1`, 'Confirm the appointment'], one, `sms_confirm:${memberId}:${localDate(at, agency.timezone)}`);
    return say('Thank you. Your care team will contact you.', 'Gracias. Su equipo de atención se comunicará con usted.');
  }
  await task([`Call ${name} about changing an appointment`, 'Call about the appointment'], one, `sms_change:${one?.id ?? memberId}`);
  return say('Your care team will contact you to change it.', 'Su equipo de atención se comunicará con usted para cambiarla.');
}

export async function publicAppointmentAction(token: string, action: 'confirm' | 'cancel' | 'reschedule' | 'accept' | 'decline', input: { reason?: string; start?: string }, ip: string) {
  const { agency, row, page, language } = await byToken(token);
  const view = await publicAppointment(agency, row, page, language);
  const who = row.member_id ? 'member' : 'guest';
  const ctx = systemCtx(agency, row.member_id ? 'Member (appointment link)' : 'Guest (appointment link)', ip, row.staff_id ?? row.organizer_id ?? row.created_by);
  const at = now(); wroteHere({ memberId: row.member_id, where: 'Appointment link', link: { open: 'Open appointment', to: eventLink(row, agency.timezone) }, staffId: row.staff_id });
  if (action === 'accept' || action === 'decline') {
    const { answerProposal } = await import('./requests.js');
    await answerProposal(ctx, row, action === 'accept', 'link');
    return publicAppointment(agency, (await freshRow(agency.id, row.id))!, page, language);
  }
  if (action === 'confirm') {
    if (view.confirmed) return view;
    if (!view.can_confirm) throw conflict('This appointment can no longer be confirmed online. Please call us.');
    await updateRecord(ctx, 'calendar_event', row.id, { status: 'confirmed', confirmation_status: 'confirmed', confirmed_at: at.toISOString(), confirmed_via: 'link' }, { system: true });
    await notifyUsers(agency.id, [row.staff_id], { title: `Appointment confirmed by the ${who}`, body: `${titleOutside(row)} · ${formatWhen(row.start_at, agency.timezone).text}`, link: eventLink(row, agency.timezone) });
  } else if (action === 'cancel') {
    if (!view.can_cancel) throw conflict('This appointment can no longer be canceled online. Please call us.');
    const late = row.start_at.getTime() - at.getTime() < schedulingSettings(agency).late_cancel_hours * 3_600_000;
    await updateRecord(ctx, 'calendar_event', row.id, { status: 'cancelled_by_member', cancelled_by_party: 'member', cancel_reason: 'member_request', cancel_note: clip(input.reason, 1000) || null, cancelled_at: at.toISOString(), late_cancel: late, confirmation_status: 'declined' }, { system: true, reason: `Canceled by the ${who} through their link` });
    await notifyUsers(agency.id, [row.staff_id], { kind: 'cancellation', title: `Appointment canceled by the ${who}${late ? ' (late)' : ''}`, body: `${titleOutside(row)} · ${formatWhen(row.start_at, agency.timezone).text}`, link: eventLink(row, agency.timezone) });
  } else {
    if (!view.can_reschedule || !page) throw conflict('This appointment can no longer be changed online. Please call us.');
    const start = new Date(String(input.start));
    if (Number.isNaN(start.getTime())) throw badRequest('Choose a new time.');
    const [type] = await query<TypeRow>(`select * from o_appointment_type where id = $1 and agency_id = $2`, [row.appointment_type_id, agency.id]);
    if (!type) throw conflict('This appointment can no longer be changed online. Please call us.');
    await transaction(async (q) => {
      await lockStaff(q, agency.id, [row.staff_id!, ...(needsRoom(page, type) ? type.allowed_rooms! : [])]);
      // Keep the same staff member: only times they have open count.
      const plan = await planSlots(agency, { ...page, staff_ids: [row.staff_id!], assignment: 'one' }, type, new Date(start.getTime() - 3_600_000), new Date(start.getTime() + plan0(type) + 3_600_000), row.id);
      if (!plan.byStart.has(start.getTime())) throw conflict('That time is not available. Please choose another.');
      await updateRecord(ctx, 'calendar_event', row.id, { ...(plan.roomAt.has(start.getTime()) ? { room_id: plan.roomAt.get(start.getTime()) } : {}), start_at: start.toISOString(), end_at: new Date(start.getTime() + plan.durationMin * 60000).toISOString(), status: page.mode === 'instant' ? 'scheduled' : 'requested', confirmation_status: 'not_requested', rescheduled_by: 'member' }, { system: true, reason: `Moved by the ${who} through their link` });
    });
    await notifyUsers(agency.id, [row.staff_id], { title: `Appointment moved by the ${who}`, body: `${titleOutside(row)} · now ${formatWhen(start, agency.timezone).text}`, link: eventLink({ id: row.id, start_at: start }, agency.timezone) });
  }
  const fresh = (await freshRow(agency.id, row.id))!;
  const lead = row.lead_id as string | null | undefined;
  if (lead && action !== 'confirm' && visitorHandler?.fits(agency)) await visitorHandler.after(ctx, lead, row.id, action === 'cancel' ? 'cancelled' : 'moved', fresh.start_at);
  return publicAppointment(agency, fresh, page, language);
}

/** Open times for moving a booking made on a booking page (same staff member, same kind of appointment). */
export async function publicRescheduleSlots(token: string, input: { from?: string; to?: string }) {
  const { agency, row, page, language } = await byToken(token);
  if (!page || !(await publicAppointment(agency, row, page, language)).can_reschedule) throw conflict('This appointment can no longer be changed online. Please call us.');
  const [type] = await query<TypeRow>(`select * from o_appointment_type where id = $1 and agency_id = $2`, [row.appointment_type_id, agency.id]);
  if (!type) return { time_zone: agency.timezone, slots: [], days: [] };
  const tz = page.time_zone || agency.timezone;
  const { from, to } = range(input.from, input.to, tz);
  const plan = await planSlots(agency, { ...page, staff_ids: [row.staff_id!], assignment: 'one' }, type, from, to, row.id);
  return { time_zone: tz, duration_minutes: plan.durationMin, slots: plan.starts.map((s) => ({ start: new Date(s).toISOString(), end: new Date(s + plan.durationMin * 60000).toISOString() })), days: [...new Set(plan.starts.map((s) => localDate(s, tz)))] };
}

// ---------- Staff side: single-use links, asking for confirmation, analytics ----------

export async function createBookingLink(ctx: Ctx, pageId: string, input: { member_id?: string | null; lead_id?: string | null; contact_id?: string | null; appointment_type_id?: string | null; expires_in_days?: number; from?: string | null; to?: string | null }) {
  await ensureSchedulingTables();
  const [page] = await query<PageRow>(`select * from o_booking_page where id = $1 and agency_id = $2 and deleted_at is null`, [pageId, ctx.agency.id]);
  if (!page) throw notFound('Booking page');
  if (input.member_id) { const [m] = await query(`select 1 from o_member where id = $1 and agency_id = $2 and deleted_at is null`, [input.member_id, ctx.agency.id]); if (!m) throw badRequest('Choose a member from the list.'); for (const id of await mayPutMembers(ctx, 'calendar_event', [input.member_id])) await logChosen(ctx, id, 'calendar_event', null); }
  if (input.lead_id) { const [l] = await query(`select 1 from o_lead where id = $1 and agency_id = $2 and deleted_at is null`, [input.lead_id, ctx.agency.id]); if (!l) throw badRequest('Choose a lead from the list.'); }
  if (input.contact_id) { const [c] = await query(`select 1 from o_contact where id = $1 and agency_id = $2 and deleted_at is null`, [input.contact_id, ctx.agency.id]); if (!c) throw badRequest('Choose a contact from the list.'); }
  if (input.from && input.to && input.to < input.from) throw badRequest('The last day is before the first day.');
  const token = randomBytes(18).toString('base64url');
  const expires = new Date(now().getTime() + Math.min(Math.max(1, Number(input.expires_in_days ?? 14)), 90) * 86_400_000);
  await query(`insert into calendar_booking_link (token, agency_id, booking_page_id, member_id, preset, expires_at, created_by, created_at) values ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [token, ctx.agency.id, page.id, input.member_id ?? null, JSON.stringify({ ...(input.appointment_type_id ? { appointment_type_id: input.appointment_type_id } : {}), ...(input.lead_id ? { lead_id: input.lead_id } : {}), ...(input.contact_id ? { contact_id: input.contact_id } : {}), ...(input.from ? { from: input.from } : {}), ...(input.to ? { to: input.to } : {}) }), expires, ctx.user.id, now()]);
  return { token, url: `${publicBaseUrl()}/book/${ctx.agency.slug}/${page.slug}?link=${token}`, expires_at: expires.toISOString() };
}

export const bookingPageUrl = (agencySlug: string, pageSlug: string) => `${publicBaseUrl()}/book/${agencySlug}/${pageSlug}`;

export async function bookingAnalytics(ctx: Ctx, pageId: string, days = 90) {
  const since = new Date(now().getTime() - days * 86_400_000);
  const rows = await query<{ status: string; start_at: Date; created_at: Date; rescheduled_by: string | null; type_name: string | null; staff_name: string | null }>(`select e.status, e.start_at, e.created_at, e.rescheduled_by, t.name as type_name, u.name as staff_name from ${TABLE} e left join o_appointment_type t on t.id = e.appointment_type_id left join "user" u on u.id = e.staff_id where e.agency_id = $1 and e.booking_page_id = $2 and e.created_at >= $3 and e.deleted_at is null`, [ctx.agency.id, pageId, since]);
  const byHour: Record<string, number> = {}; const byWeekday: Record<string, number> = {};
  for (const r of rows) {
    const hour = String(Number(new Intl.DateTimeFormat('en-US', { timeZone: ctx.agency.timezone, hour: 'numeric', hourCycle: 'h23' }).format(r.start_at)));
    const day = new Intl.DateTimeFormat('en-US', { timeZone: ctx.agency.timezone, weekday: 'long' }).format(r.start_at);
    byHour[hour] = (byHour[hour] ?? 0) + 1; byWeekday[day] = (byWeekday[day] ?? 0) + 1;
  }
  const split = (key: 'type_name' | 'staff_name') => [...new Set(rows.map((r) => r[key] ?? 'Not set'))].map((name) => { const mine = rows.filter((r) => (r[key] ?? 'Not set') === name); return { name, bookings: mine.length, cancelled: mine.filter((r) => r.status.startsWith('cancelled')).length, no_show: mine.filter((r) => r.status === 'no_show').length }; }).sort((a, b) => b.bookings - a.bookings);
  const count = (...statuses: string[]) => rows.filter((r) => statuses.includes(r.status)).length;
  return { days, by_type: split('type_name'), by_staff: split('staff_name'), bookings: rows.length, waiting_for_approval: count('requested'), cancelled: count('cancelled_by_member', 'cancelled_by_agency'), rescheduled: rows.filter((r) => r.rescheduled_by === 'member').length + count('rescheduled'),
    completed: count('completed'), no_show: count('no_show'), popular_hours: Object.entries(byHour).sort((a, b) => b[1] - a[1]).map(([hour, n]) => ({ hour: Number(hour), count: n })), popular_days: Object.entries(byWeekday).sort((a, b) => b[1] - a[1]).map(([day, n]) => ({ day, count: n })) };
}

// ---------- Waitlist: offer an open slot, first to accept gets it ----------

export interface OfferSlot { start_at: string; end_at: string; staff_id: string; appointment_type_id?: string | null; calendar_id?: string | null; site_id?: string | null; location_type?: string | null }

export async function offerSlot(ctx: Ctx, entryIds: string[], slot: OfferSlot, channel?: 'sms' | 'email') {
  if (!ctx.can('waitlist_entry.edit')) throw forbidden('You don’t have permission to manage the waitlist.');
  await ensureSchedulingTables();
  const start = new Date(slot.start_at); const end = new Date(slot.end_at);
  if (Number.isNaN(start.getTime()) || end <= start || start <= now()) throw badRequest('Choose an open time in the future.');
  const entries = await query<{ id: string; member_id: string }>(`select id, member_id from o_waitlist_entry where agency_id = $1 and id = any($2::uuid[]) and deleted_at is null and status in ('waiting', 'offered')`, [ctx.agency.id, entryIds]);
  const slotKey = `${slot.staff_id}:${start.toISOString()}`;
  const results: Array<Record<string, unknown>> = [];
  for (const entry of entries) {
    const token = randomBytes(18).toString('base64url');
    const pseudo = { id: null, start_at: start, end_at: end, all_day: false, confirm_token: null, location_type: slot.location_type ?? null, address: null } as unknown as EventRow;
    // A member who has an account signs in before the time is shown (PORT-141).
    const [account] = await query(`select 1 from portal_account where agency_id = $1 and member_id = $2 and kind = 'member' and status = 'active'`, [ctx.agency.id, entry.member_id]);
    const sent = await messageMember(ctx.agency, pseudo, entry.member_id, 'slot_offer', { channel, link: account ? memberLink(ctx.agency, '/appointments') : `${publicBaseUrl()}/offer/${token}`, notAfter: start, offer: token });
    if (!sent.queued) { results.push({ waitlist_entry_id: entry.id, offered: false, reason: sent.reason }); continue; }
    await query(`insert into calendar_slot_offer (agency_id, token, waitlist_entry_id, member_id, slot_key, start_at, end_at, staff_id, appointment_type_id, calendar_id, details, created_by, created_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
      [ctx.agency.id, token, entry.id, entry.member_id, slotKey, start, end, slot.staff_id, slot.appointment_type_id ?? null, slot.calendar_id ?? null, JSON.stringify({ site_id: slot.site_id ?? null, location_type: slot.location_type ?? null }), ctx.user.id, now()]);
    await updateRecord(ctx, 'waitlist_entry', entry.id, { status: 'offered', offered_at: now().toISOString(), last_contact_at: now().toISOString(), last_contact_note: `Offered ${formatWhen(start, ctx.agency.timezone).text}` }, { system: true });
    results.push({ waitlist_entry_id: entry.id, offered: true, channel: sent.channel, send_after: sent.send_after });
  }
  return { results };
}

interface OfferRow { id: string; agency_id: string; token: string; waitlist_entry_id: string; member_id: string; slot_key: string; start_at: Date; end_at: Date; staff_id: string; appointment_type_id: string | null; calendar_id: string | null; details: { site_id?: string | null; location_type?: string | null }; status: string; event_id: string | null }

async function offerByToken(token: string): Promise<{ offer: OfferRow; agency: AgencyRow }> {
  await ensureSchedulingTables();
  const [offer] = await query<OfferRow>(`select * from calendar_slot_offer where token = $1`, [token]);
  if (!offer) throw notFound('Offer');
  enterAgency(offer.agency_id);
  const [agency] = await query<AgencyRow>(`select * from agency where id = $1`, [offer.agency_id]);
  return { offer, agency: agency! };
}

/** When an offer stops being open: when the time starts, or sooner when the agency set a limit. */
const offerEnds = (agency: AgencyRow, offer: { start_at: Date; created_at?: Date }) => { const hours = schedulingSettings(agency).offer_expires_hours; return hours && offer.created_at ? new Date(Math.min(offer.start_at.getTime(), offer.created_at.getTime() + hours * 3_600_000)) : offer.start_at; };
const offerView = async (offer: OfferRow, agency: AgencyRow) => ({
  language: await readerLanguage(agency.id, null, offer.member_id),
  agency: { name: agency.name, phone: agency.phone, branding: agency.branding ?? {} }, start: offer.start_at.toISOString(), end: offer.end_at.toISOString(), time_zone: agency.timezone,
  status: offer.status === 'offered' && offerEnds(agency, offer) <= now() ? 'expired' : offer.status,
});

export async function publicOffer(token: string) {
  const { offer, agency } = await offerByToken(token);
  return offerView(offer, agency);
}

export async function publicAcceptOffer(token: string, ip: string) {
  const { offer, agency } = await offerByToken(token);
  if (offer.status !== 'offered') return offerView(offer, agency);
  if (offer.start_at <= now()) return offerView(offer, agency);
  const ctx = systemCtx(agency, 'Member (waitlist offer)', ip, offer.staff_id);
  const outcome = await transaction(async (q) => {
    await lockStaff(q, agency.id, [offer.staff_id]);
    await q(`select pg_advisory_xact_lock(hashtext($1))`, [`offer:${offer.slot_key}`]);
    const [taken] = await query(`select 1 from calendar_slot_offer where agency_id = $1 and slot_key = $2 and status = 'accepted'`, [agency.id, offer.slot_key]);
    const busy = taken ? [] : await busyFor(agency.id, agency.timezone, { staffIds: [offer.staff_id], memberIds: [offer.member_id] }, offer.start_at, offer.end_at);
    if (taken || busy.some((b) => b.start < offer.end_at.getTime() && offer.start_at.getTime() < b.end)) {
      await query(`update calendar_slot_offer set status = 'filled', answered_at = $2 where id = $1`, [offer.id, now()]);
      return 'filled' as const;
    }
    const [type] = offer.appointment_type_id ? await query<TypeRow>(`select * from o_appointment_type where id = $1 and agency_id = $2`, [offer.appointment_type_id, agency.id]) : [];
    const calendarId = offer.calendar_id ?? (await ensurePersonalCalendar(ctx, offer.staff_id)).id;
    const event = await createRecord(ctx, 'calendar_event', {
      title: type?.name ?? 'Appointment', kind: 'appointment', calendar_id: calendarId, appointment_type_id: offer.appointment_type_id, status: 'confirmed', confirmation_status: 'confirmed', confirmed_at: now().toISOString(), confirmed_via: 'waitlist offer',
      start_at: offer.start_at.toISOString(), end_at: offer.end_at.toISOString(), staff_id: offer.staff_id, organizer_id: offer.staff_id, owner_id: offer.staff_id, member_id: offer.member_id,
      site_id: offer.details.site_id ?? null, location_type: offer.details.location_type ?? type?.default_location_type ?? null, service_code: type?.service_code ?? null,
    }, { system: true, reason: 'Booked from a waitlist offer' });
    await query(`update calendar_slot_offer set status = 'accepted', answered_at = $2, event_id = $3 where id = $1`, [offer.id, now(), event.id]);
    await updateRecord(ctx, 'waitlist_entry', offer.waitlist_entry_id, { status: 'booked', booked_event_id: event.id }, { system: true });
    return event.id;
  });
  if (outcome !== 'filled') {
    // Everyone else who was offered the same time is told it has gone, and goes back to waiting.
    const others = await query<OfferRow>(`update calendar_slot_offer set status = 'filled', answered_at = $3 where agency_id = $1 and slot_key = $2 and status = 'offered' returning *`, [agency.id, offer.slot_key, now()]);
    const row = (await freshRow(agency.id, outcome))!;
    for (const other of others) {
      await updateRecord(ctx, 'waitlist_entry', other.waitlist_entry_id, { status: 'waiting' }, { system: true }).catch(logFailure('Returning a member to the waitlist'));
      await messageMember(agency, row, other.member_id, 'slot_filled', { start: other.start_at, notAfter: other.start_at });
    }
    await notifyUsers(agency.id, [offer.staff_id], { kind: 'booking', title: 'A waitlist member took the open time', body: formatWhen(offer.start_at, agency.timezone).text, link: eventLink(row, agency.timezone) });
  }
  const [fresh] = await query<OfferRow>(`select * from calendar_slot_offer where id = $1`, [offer.id]);
  return offerView(fresh!, agency);
}

/** Takes back the text or email of an offer that is still waiting to leave. */
const takeBackOffer = async (offer: OfferRow) => (await query(`update outbox_message set status = 'cancelled' where agency_id = $1 and kind = 'member_slot_offer' and meta ->> 'offer' = $2 and status = 'queued' returning id`, [offer.agency_id, offer.token])).length > 0;

// An offer is only good while the time is free. What staff book closes it, and a message still waiting does not leave.
onRecordEvent(async ({ type, ctx, object, record, changes }) => {
  // Staff booked from the list, or took the member off it: nothing is left to accept.
  if (object === 'waitlist_entry' && changes.status && ['booked', 'removed'].includes(String(record.status))) {
    await ensureSchedulingTables();
    const open = await query<OfferRow>(`update calendar_slot_offer set status = 'withdrawn', answered_at = $3 where agency_id = $1 and waitlist_entry_id = $2 and status = 'offered' returning *`, [ctx.agency.id, record.id, now()]);
    for (const offer of open) await takeBackOffer(offer);
    return;
  }
  if (object !== 'calendar_event' || record.kind !== 'appointment' || !record.start_at || !record.end_at) return;
  if (type !== 'created' && !(type === 'updated' && (changes.start_at || changes.end_at || changes.staff_id || changes.member_id))) return;
  // Accepting an offer settles the others itself.
  if (record.confirmed_via === 'waitlist offer' || String(record.status).startsWith('cancelled')) return;
  await ensureSchedulingTables();
  const start = new Date(String(record.start_at)); const end = new Date(String(record.end_at));
  const open = await query<OfferRow>(`select * from calendar_slot_offer where agency_id = $1 and status = 'offered' and start_at < $2 and end_at > $3 and (member_id = $4 or staff_id = $5)`, [ctx.agency.id, end, start, record.member_id ?? null, record.staff_id ?? null]);
  for (const offer of open) {
    const theirs = offer.member_id === record.member_id;
    // Their own appointment at that very time: the offer page tells them they have it.
    const has = theirs && offer.start_at.getTime() === start.getTime();
    await query(`update calendar_slot_offer set status = $2, answered_at = $3, event_id = $4 where id = $1`, [offer.id, has ? 'accepted' : theirs ? 'withdrawn' : 'filled', now(), has ? record.id : null]);
    const waiting = await takeBackOffer(offer);
    await updateRecord(ctx, 'waitlist_entry', offer.waitlist_entry_id, has ? { status: 'booked', booked_event_id: record.id } : { status: 'waiting' }, { system: true }).catch(logFailure('Updating the waitlist after a booking'));
    // Somebody else got the time and this member has already read the offer.
    if (!theirs && !waiting) await messageMember(ctx.agency, (await freshRow(ctx.agency.id, record.id))!, offer.member_id, 'slot_filled', { start: offer.start_at, notAfter: offer.start_at });
  }
});

/** Asks the member to confirm an appointment, by text or email, with their personal link. */
export async function requestConfirmation(ctx: Ctx, row: EventRow, channel?: 'sms' | 'email') {
  if (row.kind !== 'appointment' || !row.member_id) throw badRequest('Only an appointment with a member can be confirmed this way.');
  if (!['scheduled', 'requested'].includes(row.status)) throw conflict('This appointment does not need confirming.');
  if (row.start_at <= now()) throw badRequest('This appointment has already started.');
  const sent = await messageMember(ctx.agency, row, row.member_id, 'confirm', { channel, notAfter: row.start_at });
  if (sent.queued) await updateRecord(ctx, 'calendar_event', row.id, { confirmation_status: 'requested', confirmation_requested_at: now().toISOString() }, { system: true });
  return sent;
}

/** Sends the visitor a code for a page that asks for one. */
export async function publicBookingCode(agencySlug: string, pageSlug: string, input: { email?: string; phone?: string; ok_text?: boolean; language?: string; website?: string }) {
  const { agency, page } = await loadPage(agencySlug, pageSlug);
  if (input.website || !page.verify_contact) throw badRequest('This could not be sent. Please try again.');
  if (input.email && !EMAIL.test(input.email.trim())) throw badRequest('Enter a valid email address.');
  // A text goes only to someone who agreed to texts about this appointment.
  if (!input.email && input.ok_text !== true) throw badRequest('Enter an email address, or agree to texts so we can send the code to your phone.');
  return sendBookingCode(agency, page.id, { email: input.email, phone: input.phone, language: bookingLanguage(input.language) ?? 'en' });
}
