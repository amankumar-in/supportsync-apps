// Who can see and change what on a calendar. A person always sees their own calendar. Everyone
// else goes through the calendar's sharing, and private events show only as "Busy" unless the
// viewer is part of the event or may make changes on that calendar.
import { query } from '../../db/client.js';
import { DV, isDvService } from '../programs/services-list.js';
import { forbidden, notFound } from '../../lib/errors.js';
import { createRecord } from '../../platform/engine.js';
import { specialPermissions } from '../../platform/permissions.js';
const RANK = { none: 0, free_busy: 1, details: 2, edit: 3, manage: 4 };
export const atLeast = (level, wanted) => RANK[level] >= RANK[wanted];
const higher = (a, b) => (RANK[a] >= RANK[b] ? a : b);
const asLevel = (value) => (typeof value === 'string' && value in RANK ? value : 'none');
export async function loadCalendars(agencyId, ids) {
    return query(`select * from o_calendar where agency_id = $1 and deleted_at is null ${ids ? 'and id = any($2::uuid[])' : ''} order by position nulls last, name`, ids ? [agencyId, ids] : [agencyId]);
}
/** What the signed-in person may do on a calendar. */
export function calendarLevel(ctx, calendar) {
    if (calendar.type === 'personal') {
        if (calendar.staff_id === ctx.user.id)
            return 'manage';
    }
    else if (calendar.owner_id === ctx.user.id || (ctx.role.record_access === 'all' && ctx.can('calendar.delete')))
        return 'manage';
    let level = 'none';
    for (const share of calendar.shares ?? []) {
        if (share.user_id === ctx.user.id || (share.team_id && share.team_id === ctx.membership.team_id))
            level = higher(level, asLevel(share.level));
    }
    // The agency-wide setting applies to people whose role includes the calendar at all.
    if (ctx.can('calendar_event.view'))
        level = higher(level, calendar.type === 'holiday' ? 'details' : asLevel(calendar.agency_access ?? 'details'));
    if (calendar.type === 'team' && calendar.team_id && calendar.team_id === ctx.membership.team_id)
        level = higher(level, 'edit');
    if (isScheduler(ctx) && calendar.type !== 'external')
        level = higher(level, 'details');
    return level;
}
/**
 * People who schedule for others (front desk, supervisors): their role reaches all records and may
 * change calendar entries. They can book and change appointments, time off and blocked time on
 * anyone's calendar. A colleague's private meetings and focus time still show to them only as "Busy".
 */
export const isScheduler = (ctx) => ctx.role.record_access === 'all' && ctx.can('calendar_event.edit');
const SCHEDULER_KINDS = ['appointment', 'out_of_office', 'blocked'];
const permissionRegistered = (key) => specialPermissions.some((p) => p.key === key);
/** May manage other people's calendars, working hours and time off ("scheduling.manage_others"). */
export const canManageOthers = (ctx) => (permissionRegistered('scheduling.manage_others') ? ctx.can('scheduling.manage_others') : isScheduler(ctx));
/**
 * What a scheduler may put on a colleague's calendar: appointments always; time off and blocked
 * time only with the permission to manage other people's calendars.
 */
const schedulerMay = (ctx, kind) => isScheduler(ctx) && (kind === 'appointment' || (SCHEDULER_KINDS.includes(kind) && canManageOthers(ctx)));
/** Whether the person may add or change an entry of this kind on a calendar. */
export function canWriteOn(ctx, calendar, level, kind) {
    if (calendar.type === 'external')
        return false;
    return atLeast(level, 'edit') || schedulerMay(ctx, kind);
}
export function eventAccess(ctx, level, event) {
    const access = accessOf(ctx, level, event);
    // A domestic violence group has a roster of its own: without that permission even its own staff see only that the time is taken.
    return isDvService(event.group_service) && !ctx.can('dv.roster') && access.see === 'details' ? { see: 'busy', edit: false, involved: false } : access;
}
function accessOf(ctx, level, event) {
    const me = ctx.user.id;
    const isGuest = (event.attendees ?? []).some((a) => a.user_id === me);
    const runs = event.organizer_id === me || event.staff_id === me || event.created_by === me;
    const involved = runs || isGuest;
    const mayEditRole = ctx.can('calendar_event.edit');
    if (involved)
        return { see: 'details', edit: mayEditRole && (runs || atLeast(level, 'edit') || event.guest_permissions?.modify === true), involved };
    if (atLeast(level, 'edit'))
        return { see: 'details', edit: mayEditRole, involved };
    if (level !== 'none' && isScheduler(ctx) && SCHEDULER_KINDS.includes(event.kind ?? 'appointment') && event.visibility !== 'private')
        return { see: 'details', edit: schedulerMay(ctx, event.kind ?? 'appointment'), involved };
    if (level === 'details')
        return { see: event.visibility === 'private' ? 'busy' : 'details', edit: false, involved };
    if (level === 'free_busy')
        return { see: event.visibility === 'public' ? 'details' : 'busy', edit: false, involved };
    return { see: 'none', edit: false, involved };
}
export async function calendarsWithLevels(ctx) {
    const all = await loadCalendars(ctx.agency.id);
    return all.map((c) => ({ ...c, level: calendarLevel(ctx, c) })).filter((c) => c.level !== 'none');
}
export async function requireCalendar(ctx, id, wanted) {
    const [calendar] = await loadCalendars(ctx.agency.id, [id]);
    if (!calendar)
        throw notFound('Calendar');
    const level = calendarLevel(ctx, calendar);
    if (level === 'none')
        throw notFound('Calendar');
    if (!atLeast(level, wanted)) {
        throw forbidden(wanted === 'manage' ? 'Only people who manage this calendar can change its settings or sharing.' : wanted === 'edit' ? 'This calendar is shared with you to look at, not to change.' : 'This calendar is not shared with you.');
    }
    return { ...calendar, level };
}
// The app theme's muted hues (web/src/theme.ts), so calendars read as one calm palette, not library defaults.
const COLORS = ['#2b5c9a', '#2a8383', '#3c7d52', '#c47426', '#9a4a78', '#6a5a96', '#3e5294', '#76903a', '#c4553b', '#b8861f'];
/** Everyone has one personal calendar; it is made the first time it is needed. */
export async function ensurePersonalCalendar(ctx, userId = ctx.user.id) {
    const find = () => query(`select * from o_calendar where agency_id = $1 and deleted_at is null and type = 'personal' and staff_id = $2 order by created_at limit 1`, [ctx.agency.id, userId]);
    const [existing] = await find();
    if (existing)
        return existing;
    const [person] = await query(`select u.name from membership m join "user" u on u.id = m.user_id where m.agency_id = $1 and m.user_id = $2`, [ctx.agency.id, userId]);
    if (!person)
        throw notFound('Person');
    const [{ count } = { count: 0 }] = await query(`select count(*)::int as count from o_calendar where agency_id = $1 and type = 'personal'`, [ctx.agency.id]);
    await createRecord(ctx, 'calendar', { name: person.name, type: 'personal', staff_id: userId, owner_id: userId, color: COLORS[count % COLORS.length], agency_access: 'details', is_primary: true, time_zone: ctx.agency.timezone, default_reminders: [{ minutes: 10, channel: 'in_app' }] }, { system: true });
    return (await find())[0];
}
/** Personal calendar ids of several people (only those that exist). */
export async function personalCalendarIds(agencyId, userIds) {
    if (!userIds.length)
        return new Map();
    const rows = await query(`select id, staff_id from o_calendar where agency_id = $1 and deleted_at is null and type = 'personal' and staff_id = any($2::text[])`, [agencyId, userIds]);
    return new Map(rows.map((r) => [r.id, r.staff_id]));
}
/**
 * Scheduling over a warning is open to anyone who may edit the calendar until the platform's
 * permission list includes "scheduling.override_conflicts"; from then on that permission decides.
 */
export function canOverrideConflicts(ctx) {
    return permissionRegistered('scheduling.override_conflicts') ? ctx.can('scheduling.override_conflicts') : true;
}
/**
 * The same visibility rules as SQL, for the generic record routes (/api/o/calendar_event, lists,
 * search, totals, exports, direct links): a row is listed only when this person may see its
 * details. Entries they would see as "Busy" are left out there; the calendar screens show those.
 */
export function eventRowFilter(ctx, param) {
    const me = param(ctx.user.id);
    const team = ctx.membership.team_id ? param(ctx.membership.team_id) : null;
    const shareIs = (levels) => `exists (select 1 from jsonb_array_elements(case when jsonb_typeof(c.shares) = 'array' then c.shares else '[]'::jsonb end) s where (s->>'user_id' = ${me}${team ? ` or s->>'team_id' = ${team}` : ''})${levels ? ` and s->>'level' in (${levels.map((l) => `'${l}'`).join(', ')})` : ''})`;
    const view = ctx.can('calendar_event.view');
    const admin = ctx.role.record_access === 'all' && ctx.can('calendar.delete');
    const scheduler = isScheduler(ctx);
    const edit = [
        `(c.type = 'personal' and c.staff_id = ${me})`,
        `(c.type <> 'personal' and (c.owner_id = ${me}${admin ? ' or true' : ''}))`,
        shareIs(['edit', 'manage']),
        ...(view ? [`(c.type <> 'holiday' and coalesce(c.agency_access, 'details') = 'edit')`] : []),
        ...(team ? [`(c.type = 'team' and c.team_id = ${team})`] : []),
    ].join(' or ');
    const details = [shareIs(['details']), ...(view ? [`(c.type = 'holiday' or coalesce(c.agency_access, 'details') = 'details')`] : []), ...(scheduler ? [`c.type <> 'external'`] : [])].join(' or ');
    const any = [shareIs(null), ...(view ? [`coalesce(c.agency_access, 'details') <> 'none'`] : [])].join(' or ');
    const involved = `t.organizer_id = ${me} or t.staff_id = ${me} or t.created_by = ${me} or (jsonb_typeof(t.attendees) = 'array' and t.attendees @> jsonb_build_array(jsonb_build_object('user_id', ${me}::text)))`;
    const open = ctx.can('dv.roster') ? 'true' : `coalesce(t.group_service, '') not in (${DV.map((s) => `'${s}'`).join(', ')})`;
    return `${open} and (${involved} or exists (select 1 from o_calendar c where c.id = t.calendar_id and c.deleted_at is null and ((${edit}) or ((${details}) and coalesce(t.visibility, 'default') <> 'private') or ((${any}) and t.visibility = 'public'))))`;
}
/** Calendars this person can see at all, as SQL, for the generic record routes. */
export function calendarRowFilter(ctx, param) {
    if (ctx.role.record_access === 'all' && (ctx.can('calendar.delete') || ctx.can('calendar_event.edit')))
        return null;
    const me = param(ctx.user.id);
    const team = ctx.membership.team_id ? param(ctx.membership.team_id) : null;
    const parts = [`(t.type = 'personal' and t.staff_id = ${me})`, `t.owner_id = ${me}`,
        `exists (select 1 from jsonb_array_elements(case when jsonb_typeof(t.shares) = 'array' then t.shares else '[]'::jsonb end) s where s->>'user_id' = ${me}${team ? ` or s->>'team_id' = ${team}` : ''})`];
    if (ctx.can('calendar_event.view'))
        parts.push(`(t.type = 'holiday' or coalesce(t.agency_access, 'details') <> 'none')`);
    if (team)
        parts.push(`(t.type = 'team' and t.team_id = ${team})`);
    return parts.join(' or ');
}
// ----- Agency-wide scheduling settings (stored in agency.settings.scheduling) -----
export const STATUS_BASES = ['scheduled', 'confirmed', 'checked_in', 'in_session', 'completed', 'no_show'];
export const DEFAULT_TEMPLATES = {
    sms: '{agency}: reminder of your appointment on {date} at {time}. To confirm or cancel: {link}',
    email_subject: 'Appointment reminder from {agency}',
    email_body: 'Hello {first_name},\n\nThis is a reminder of your appointment with {agency} on {date} at {time}.\n\nTo confirm or cancel, open this link: {link}\n\nThank you.',
    confirm_sms: '{agency}: please confirm your appointment on {date} at {time}: {link}',
};
/** Spanish wording shipped with the product (Spanish is a Medi-Cal threshold language across California). Agencies can change it in Setup. */
export const DEFAULT_TEMPLATES_ES = {
    sms: '{agency}: le recordamos su cita el {date} a las {time}. Para confirmar o cancelar: {link}',
    email_subject: 'Recordatorio de cita de {agency}',
    email_body: 'Hola {first_name}:\n\nLe recordamos su cita con {agency} el {date} a las {time}.\n\nPara confirmar o cancelar, abra este enlace: {link}\n\nGracias.',
    confirm_sms: '{agency}: por favor confirme su cita el {date} a las {time}: {link}',
};
/** Statuses an agency may choose to lock an appointment at. */
export const LOCKABLE = ['confirmed', 'checked_in', 'in_session', 'completed', 'no_show'];
const positive = (v) => (typeof v === 'number' && v > 0 ? v : null);
export function schedulingSettings(agency) {
    const saved = ((agency.settings ?? {}).scheduling ?? {});
    const defaults = { late_cancel_hours: 24, time_off_needs_approval: false, follow_up_task_on_no_show: true, follow_up_task_on_late_cancel: false, missing_note_days: 3, room_double_booking: 'block', credential_rule: 'warn', note_without_appointment: true, class_capacity: 15, class_no_reply_hours: 48, map_links: false };
    const notify = (saved.notify_member ?? {});
    return {
        ...defaults,
        ...Object.fromEntries(Object.entries(saved).filter(([k, v]) => k in defaults && v !== null && v !== undefined)),
        locked_statuses: Array.isArray(saved.locked_statuses) ? saved.locked_statuses.filter((s) => LOCKABLE.includes(s)) : ['checked_in', 'in_session', 'completed', 'no_show'],
        missed_alert_count: positive(saved.missed_alert_count), missed_alert_days: positive(saved.missed_alert_days), no_show_fee: positive(saved.no_show_fee), late_cancel_fee: positive(saved.late_cancel_fee),
        feedback_after_visit: saved.feedback_after_visit === true, check_in_details: saved.check_in_details !== false,
        week_start: saved.week_start === 1 || saved.week_start === 6 ? saved.week_start : 0, type_color_style: saved.type_color_style === 'outline' ? 'outline' : 'fill', offer_expires_hours: positive(saved.offer_expires_hours), feed_refresh_minutes: positive(saved.feed_refresh_minutes) ?? 30,
        search_scope: saved.search_scope === 'team' || saved.search_scope === 'agency' ? saved.search_scope : 'own', contact_from: saved.contact_from ?? '09:00', contact_to: saved.contact_to ?? '19:00',
        participation_evidence_required: saved.participation_evidence_required === true,
        agency_statuses: Array.isArray(saved.agency_statuses) ? saved.agency_statuses : [], status_rules: saved.status_rules && typeof saved.status_rules === 'object' ? saved.status_rules : {},
        notify_member: { created: notify.created === true, changed: notify.changed === true, cancelled: notify.cancelled === true },
        member_reminders: Array.isArray(saved.member_reminders) ? saved.member_reminders : [],
        reminder_templates: { ...(saved.reminder_templates ?? {}), en: { ...DEFAULT_TEMPLATES, ...(saved.reminder_templates?.en ?? {}) }, es: { ...DEFAULT_TEMPLATES_ES, ...(saved.reminder_templates?.es ?? {}) } },
        outside_detail: (() => { const o = (saved.outside_detail ?? {}); const agreement = typeof o.agreement === 'string' && o.agreement.trim() ? o.agreement.trim() : null; return { allowed: o.allowed === true && Boolean(agreement), agreement, by: o.by ?? null, at: o.at ?? null }; })(),
        not_confirmed: ['late_cancel_hours', 'missing_note_days', 'contact_from', 'feed_refresh_minutes'].filter((k) => saved[k] === undefined || saved[k] === null),
    };
}
/** True only when the agency has recorded an agreement that lets titles and details leave the product. */
export const outsideDetailAllowed = (agency) => schedulingSettings(agency).outside_detail.allowed;
/** What an entry is called wherever it leaves the product without that agreement: never a member, program or service name. */
export const neutralTitle = (row) => (row.kind === 'appointment' ? 'Appointment' : row.kind === 'out_of_office' ? 'Out of office' : 'Busy');
/** The title for anything that leaves the calendar: notifications, emails, outside calendars. A domestic violence group is never named there. */
export const titleOutside = (row) => (isDvService(row.group_service) ? neutralTitle(row) : String(row.title ?? ''));
export const publicBaseUrl = () => (process.env.PUBLIC_WEB_URL || process.env.WEB_ORIGINS?.split(',')[0]?.trim() || 'http://localhost:5183').replace(/\/$/, '');
