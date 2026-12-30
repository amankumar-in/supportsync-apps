// What foster care does by itself (tasks and calendar entries after a save, the daily check) and the lists around it.
import { stateNumber } from '../../lib/state-values.js';
import { ageOn } from './rules.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { z } from 'zod';
import { count } from '../../lib/words.js';
import { moduleOpen } from '../platform-console/holdings.js';
import { query } from '../../db/client.js';
import { openTags, inAgency } from '../../db/scope.js';
import { addDays, agencyToday, dayIn } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, forbidden, logFailure } from '../../lib/errors.js';
import { audit } from '../../platform/audit.js';
import { listRecords, onRecordEvent, registerSaveCheck } from '../../platform/engine.js';
import type { RecordRow } from '../../platform/types.js';
import { closeTask, createTask, sysUpdate } from '../clinical/common.js';
import { buildZip, uniqueNames } from '../documents/zip.js';
import { cancelEvent, createEvent, updateEvent } from '../scheduling/actions.js';
import { systemCtx } from '../workflow/store.js';
import { day, manages, onPlan, syncHome, taskKey } from './homes.js';
import { nextBusinessDay, onAbsence, onRequest, PLACEMENT, strings } from './placements.js';
import { LAW, monthOf, updateWindow } from './rules.js';
import { fosterSettings, supervisorFor } from './settings.js';
import './store.js';

let installed = false;
export function installFoster(): void {
  if (installed) return; installed = true;
  // A placement is asked for a child or a young adult in extended foster care, never for somebody older.
  registerSaveCheck('foster_request', async (ctx, input, id) => {
    if (!input.member_id) return;
    const [m] = await query<{ born: string | null; name: string; was: boolean }>(`select date_of_birth::text as born, concat_ws(' ', coalesce(preferred_name, first_name), last_name) as name, exists (select 1 from o_foster_request q where q.agency_id = m.agency_id and q.id = $3 and q.member_id = m.id) as was from o_member m where m.agency_id = $1 and m.id = $2`, [ctx.agency.id, input.member_id, id]);
    const limit = stateNumber('foster_age_limit');
    if (m?.born && !m.was && ageOn(m.born, agencyToday(ctx)) >= limit) throw fieldError('member_id', `${m.name} is ${ageOn(m.born, agencyToday(ctx))} years old. Foster care ends at ${limit}.`);
  });
  onRecordEvent(async ({ type, object, record, ctx, changes }) => {
    const isNew = type === 'created'; if (!object.startsWith('foster_') && object !== 'incident_report') return;
    if (type === 'deleted') {
      if (object === 'foster_person' && record.home_id) await syncHome(ctx, String(record.home_id));
      if (['foster_visit', 'foster_hearing'].includes(object) && record.event_id) await cancelEvent(ctx, String(record.event_id), { reason: 'other', notify: false }).catch(logFailure('Canceling the appointment of a foster record'));
      return;
    }
    if (!isNew && type !== 'updated') return;
    if (object === 'foster_home' && (isNew || changes.status || changes.approved_on || changes.applied_on)) await syncHome(ctx, record.id);
    else if (object === 'foster_home' && ['street', 'unit', 'city', 'zip'].some((k) => changes[k]) && record.approved_on) await moveTasks(ctx, record);
    else if (object === 'foster_person') await syncHome(ctx, String(record.home_id));
    else if (object === 'foster_training') await syncHome(ctx, String(record.home_id));
    else if (object === 'foster_plan' && isNew) await onPlan(ctx, record);
    else if (object === 'foster_request' && isNew) await onRequest(ctx, record);
    else if (object === 'foster_absence' && isNew) await onAbsence(ctx, record);
    else if (object === 'foster_visit' && (isNew || ['start_at', 'end_at', 'status', 'worker_id', 'place'].some((k) => changes[k]))) await calendarEntry(ctx, 'foster_visit', record, record.type === 'home' ? 'Home visit' : record.type === 'child' ? 'Visit with a child' : 'Family visit', record.start_at, record.end_at, record.place);
    else if (object === 'foster_hearing' && (isNew || ['at', 'status', 'worker_id', 'court'].some((k) => changes[k]))) await calendarEntry(ctx, 'foster_hearing', record, 'Court hearing', record.at, null, record.court);
    else if (object === 'incident_report' && isNew) await onIncidentInCare(ctx, record);
  });
}
const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : String(v));

/** One calendar entry per visit or hearing. Its title says what it is and never who it is about. */
async function calendarEntry(ctx: Ctx, object: string, r: RecordRow, title: string, start: unknown, end: unknown, place: unknown): Promise<void> {
  const live = ['planned', 'scheduled'].includes(String(r.status));
  const times = { start_at: iso(start), end_at: end ? iso(end) : new Date(new Date(iso(start)).getTime() + 3_600_000).toISOString() };
  if (!r.event_id) {
    if (!live || new Date(times.start_at) < now()) return;
    const made = await createEvent(ctx, { kind: 'event', title, ...times, staff_id: r.worker_id, address: place ?? null, location_type: 'address', visibility: 'private' }, { check_conflicts: false, notify: false });
    await sysUpdate(ctx, object, r.id, { event_id: made.event!.id }, 'Added to the calendar'); return;
  }
  if (['cancelled', 'vacated'].includes(String(r.status))) { await cancelEvent(ctx, String(r.event_id), { reason: 'other', notify: true }).catch(logFailure('Canceling the appointment of a foster record')); return; }
  if (live) await updateEvent(ctx, String(r.event_id), { ...times, staff_id: r.worker_id, address: place ?? null }, { check_conflicts: false, notify: false });
}

async function moveTasks(ctx: Ctx, home: RecordRow): Promise<void> {
  const today = agencyToday(ctx);
  await createTask(ctx, { subject: `Report the new address of ${home.number} to the Department and start its approval update`, assignee_id: String(home.worker_id), due_date: addDays(today, 10), source: 'Foster care', source_key: `foster_home:${home.id}:moved:${today}`, priority: 'high' });
}

/** An incident about a child in a placement is also reported to licensing and the placement agency (88361). */
async function onIncidentInCare(ctx: Ctx, r: RecordRow): Promise<void> {
  if (!r.member_id || !(await fosterSettings(ctx.agency.id)).on) return;
  const [p] = await query<{ id: string; number: string; worker_id: string; episode_id: string | null }>(`select id, number, worker_id, episode_id from o_foster_placement where agency_id = $1 and member_id = $2 and deleted_at is null and status = 'placed' limit 1`, [ctx.agency.id, r.member_id]); if (!p) return;
  const at = r.occurred_at ? dayIn(ctx.agency.timezone, new Date(iso(r.occurred_at))) : agencyToday(ctx);
  const base = { assignee_id: p.worker_id, member_id: String(r.member_id), episode_id: p.episode_id, source: 'Foster care' };
  await createTask(ctx, { ...base, subject: `Report ${r.number} to licensing and the placement agency`, due_date: await nextBusinessDay(ctx), source_key: `incident_report:${r.id}:licensing`, priority: 'urgent' });
  await createTask(ctx, { ...base, subject: `Send the written report of ${r.number} to licensing`, due_date: addDays(at, 7), source_key: `incident_report:${r.id}:licensing_written`, priority: 'high' });
}

// ---------- The monthly log of families ----------
const logKey = (month: string) => `foster_log:${month}:send`;
/** The task of one month's log, open or done. A done one says that a person sent the log, and on which day. */
async function logTask(agencyId: string, month: string) {
  return (await query<{ status: string; on: string | null }>(`select status, agency_day(agency_id, completed_at)::text as on from o_task where agency_id = $1 and source_key = $2 and deleted_at is null and status <> 'cancelled' order by (status = 'done') desc limit 1`, [agencyId, logKey(month)]))[0] ?? null;
}
const logSent = async (agencyId: string, month: string) => { const t = await logTask(agencyId, month); return t?.status === 'done' ? t.on : null; };
defineAction({
  name: 'record_family_log_sent', title: 'Record the family log as sent', effect: 'change', permission: ['foster.manage'], description: 'Says that the family log of one month was sent to the Department. A person sends it; this records that they did.',
  input: z.object({ month: z.string().regex(/^\d{4}-\d{2}-01$/).describe('The first day of the month the log is about.') }),
  run: async (ctx, i) => {
    const A = ctx.agency.id; if (!(await fosterSettings(A)).on) throw badRequest('Foster care is off for this agency.'); if (i.month >= monthOf(agencyToday(ctx)).from) throw badRequest('This month has not ended.');
    if ((await logTask(A, i.month))?.status !== 'done') { await createTask(ctx, { subject: `Send the family log for ${i.month.slice(5, 7)}/${i.month.slice(0, 4)} to the Department`, assignee_id: ctx.user.id, source: 'Foster care', source_key: logKey(i.month) }); await closeTask(ctx, logKey(i.month)); }
    return { done: true };
  },
});

// ---------- Daily ----------
/** Tasks for what comes due, one per item. Safe to run again. */
export async function runFosterDay(agencyId: string): Promise<number> {
  const s = await fosterSettings(agencyId); if (!s.on) return 0;
  const ctx = await systemCtx(agencyId); const today = agencyToday(ctx); let made = 0; const boss = await supervisorFor(agencyId);
  const give = async (key: string, subject: string, who: string | null, due: string | null, extra: Record<string, unknown> = {}, priority = 'normal') => { if (!who) return; await createTask(ctx, { subject, assignee_id: who, due_date: due, source: 'Foster care', source_key: key, priority, ...extra }); made += 1; };
  const homes = await query<{ id: string; number: string; worker_id: string; status: string; update_due: string | null; inactive_until: string | null }>(`select id, number, worker_id, status, update_due::text as update_due, inactive_until::text as inactive_until from o_foster_home where agency_id = $1 and deleted_at is null and status in ('applicant','submitted','approved','inactive')`, [agencyId]);
  for (const h of homes) await syncHome(ctx, h.id);
  const due = await query<{ id: string; name: string; due_on: string; home: string | null; placement: string | null; worker_id: string; member_id: string | null; episode_id: string | null }>(
    `select r.id, r.name, r.due_on::text as due_on, h.number as home, p.number as placement, coalesce(p.worker_id, h.worker_id) as worker_id, p.member_id, p.episode_id from o_foster_requirement r left join o_foster_home h on h.id = r.home_id left join o_foster_placement p on p.id = r.placement_id
      where r.agency_id = $1 and r.deleted_at is null and r.status = 'needed' and r.due_on <= $2::date and (p.id is null or p.status = 'placed') and (h.id is null or h.status in ('applicant','submitted','approved','inactive'))`, [agencyId, addDays(today, 30)]);
  for (const r of due) await give(taskKey(r.id), `Complete “${r.name}” for ${r.placement ?? r.home}`, r.worker_id, r.due_on, { member_id: r.member_id, episode_id: r.episode_id }, r.due_on < today ? 'high' : 'normal');
  for (const h of homes) {
    if (h.update_due && updateWindow(h.update_due).opens <= today) await give(`foster_home:${h.id}:update:${h.update_due}`, `Complete the approval update of ${h.number}`, h.worker_id, h.update_due, {}, h.update_due < today ? 'high' : 'normal');
    if (h.status === 'inactive' && h.inactive_until && h.inactive_until <= addDays(today, 30)) await give(`foster_home:${h.id}:inactive:${h.inactive_until}`, `Decide on the inactive status of ${h.number}`, boss ?? h.worker_id, h.inactive_until);
  }
  // Alternative care running past 72 hours needs the social worker's approval.
  const long = await query<{ id: string; number: string; worker_id: string; member_id: string; episode_id: string | null }>(`select a.id, p.number, p.worker_id, p.member_id, p.episode_id from o_foster_absence a join o_foster_placement p on p.id = a.placement_id where a.agency_id = $1 and a.deleted_at is null and a.type = 'alternative_care' and a.to_at is null and a.approved_by is null and a.from_at < $2::timestamptz - make_interval(hours => $3)`, [agencyId, now(), LAW.alternative_care_hours]);
  for (const a of long) await give(`foster_absence:${a.id}:approve`, `Approve or end the alternative care in placement ${a.number}`, a.worker_id, today, { member_id: a.member_id, episode_id: a.episode_id }, 'urgent');
  // Visits, only when the agency has set how often.
  if (s.child_visit_days) for (const p of await query<{ id: string; number: string; worker_id: string; member_id: string; episode_id: string | null; last: string }>(`select p.id, p.number, p.worker_id, p.member_id, p.episode_id, coalesce(max(agency_day(p.agency_id, v.start_at)) filter (where v.status = 'held'), p.start_on)::text as last from o_foster_placement p left join o_foster_visit v on v.placement_id = p.id and v.type = 'child' and v.deleted_at is null where p.agency_id = $1 and p.deleted_at is null and p.status = 'placed' group by p.id`, [agencyId])) {
    const next = addDays(p.last, s.child_visit_days); if (next <= addDays(today, 7)) await give(`${PLACEMENT}:${p.id}:visit:${next}`, `Visit the child in placement ${p.number}`, p.worker_id, next, { member_id: p.member_id, episode_id: p.episode_id });
  }
  if (s.home_visit_days) for (const h of await query<{ id: string; number: string; worker_id: string; last: string }>(`select h.id, h.number, h.worker_id, coalesce(max(agency_day(h.agency_id, v.start_at)) filter (where v.status = 'held'), h.approved_on)::text as last from o_foster_home h left join o_foster_visit v on v.home_id = h.id and v.type = 'home' and v.deleted_at is null where h.agency_id = $1 and h.deleted_at is null and h.status = 'approved' group by h.id`, [agencyId])) {
    const next = addDays(h.last, s.home_visit_days); if (next <= addDays(today, 7)) await give(`foster_home:${h.id}:visit:${next}`, `Visit home ${h.number}`, h.worker_id, next);
  }
  // The monthly log of families is due by the 10th.
  const last = monthOf(addDays(`${today.slice(0, 7)}-01`, -1)); if (Number(today.slice(8)) <= 20 && !(await logTask(agencyId, last.from))) {
    // The regulation says nothing about a month without changes, so the task of such a month says so in what there is to do.
    const changed = (await query(`select 1 from o_foster_home h, jsonb_array_elements(coalesce(h.status_log, '[]'::jsonb)) e where h.agency_id = $1 and h.deleted_at is null and e->>'on' between $2 and $3 and e->>'to' = any($4) limit 1`, [agencyId, last.from, last.to, ['approved', 'inactive', 'rescinded', 'surrendered']])).length > 0;
    const by = `${today.slice(0, 7)}-${LAW.monthly_log_day}`;
    await give(`foster_log:${last.from}:send`, `Send the family log for ${last.from.slice(5, 7)}/${last.from.slice(0, 4)} to the Department`, boss, by, changed ? {} : { lines: [['No changes', `No homes were approved or ended. If your licensing office wants an empty log, send it by ${by.slice(5, 7)}/${by.slice(8)}/${by.slice(0, 4)}.`]] });
  }
  await query(`insert into foster_run (agency_id, ran_on) values ($1, $2::date) on conflict (agency_id) do update set ran_on = excluded.ran_on`, [agencyId, today]);
  return made;
}
export async function runFosterJobs(): Promise<void> {
  for (const a of await query<{ id: string; timezone: string; ran_on: string | null }>(`select a.id, a.timezone, r.ran_on::text as ran_on from agency a left join foster_run r on r.agency_id = a.id where a.settings->'foster'->>'on' = 'true' and ${moduleOpen('a.id', 'foster')}`)) await inAgency(a.id, async () => {
    if (a.ran_on === dayIn(a.timezone, now())) return;
    await runFosterDay(a.id).catch((e: Error) => console.error('Foster care checks failed', a.id, e));
  });
}

// ---------- Lists ----------
const canHomes = (ctx: Ctx) => { if (!ctx.can('foster_home.view')) throw forbidden('Your role does not allow you to see homes.'); };
/** The homes this person may see, with their open beds and what is missing. */
export async function homeList(ctx: Ctx) {
  canHomes(ctx); const rows: RecordRow[] = [];
  for (let page = 1; ; page++) { const got = await listRecords(ctx, 'foster_home', { page, pageSize: 200, sort: [{ field: 'name', dir: 'asc' }] }); rows.push(...got.records); if (got.records.length < 200) break; }
  const placed = await openTags('capacity', () => query<{ home_id: string; placed: number; planned: number }>(`select home_id, count(*) filter (where status = 'placed')::int as placed, count(*) filter (where status = 'planned')::int as planned from o_foster_placement where agency_id = $1 and deleted_at is null and status in ('planned','placed') group by 1`, [ctx.agency.id]));
  const open = await query<{ home_id: string; needed: number; blocking: number; overdue: number }>(`select home_id, count(*)::int as needed, count(*) filter (where blocks or status = 'failed')::int as blocking, count(*) filter (where due_on < $2::date)::int as overdue from o_foster_requirement where agency_id = $1 and deleted_at is null and placement_id is null and home_id is not null and status in ('needed','failed') group by 1`, [ctx.agency.id, agencyToday(ctx)]);
  const names = new Map((await query<{ id: string; name: string }>(`select u.id, u.name from "user" u join membership m on m.user_id = u.id where m.agency_id = $1`, [ctx.agency.id])).map((u) => [u.id, u.name]));
  return rows.map((h) => { const p = placed.find((x) => x.home_id === h.id); const o = open.find((x) => x.home_id === h.id); const used = (p?.placed ?? 0) + (p?.planned ?? 0);
    return { id: h.id, number: h.number, name: h.name, status: h.status, home_type: h.home_type, county: h.county, city: h.city, capacity: h.capacity === null ? null : Number(h.capacity), placed: p?.placed ?? 0, planned: p?.planned ?? 0, open_beds: h.status === 'approved' && !h.specific_child ? Math.max(0, Number(h.capacity ?? 0) - used) : 0, needed: o?.needed ?? 0, blocking: o?.blocking ?? 0, overdue: o?.overdue ?? 0, update_due: day(h.update_due), on_hold_until: day(h.on_hold_until), worker_id: h.worker_id, worker: names.get(String(h.worker_id)) ?? null, emergency: h.emergency === true, languages: h.languages ?? [] }; });
}

/** A placement by the child's name. One with a tag keeps to its number. */
const childOf = (p: RecordRow) => { const name = (p._labels as Record<string, string> | undefined)?.member_id; return name && !strings(p.sensitive_tags).length ? `${name}, ${p.number}` : String(p.number); };
/** Everything with a date in the next 60 days or past it, soonest first, then what a placement needs without a date. Homes and children this person may not see are left out. */
export async function dueList(ctx: Ctx) {
  const homes = new Map((await homeList(ctx)).map((h) => [h.id, h])); const today = agencyToday(ctx); const until = addDays(today, 60);
  const mine = ctx.can('foster_placement.view') ? await visiblePlacements(ctx) : new Map<string, RecordRow>();
  const names = new Map((await query<{ id: string; name: string }>(`select u.id, u.name from membership m join "user" u on u.id = m.user_id where m.agency_id = $1`, [ctx.agency.id])).map((u) => [u.id, u.name]));
  const rows = await query<{ id: string; name: string; due_on: string | null; status: string; home_id: string | null; placement_id: string | null; person: string | null }>(`select r.id, r.name, r.due_on::text as due_on, r.status, r.home_id, r.placement_id, concat_ws(' ', p.first_name, p.last_name) as person from o_foster_requirement r left join o_foster_person p on p.id = r.person_id where r.agency_id = $1 and r.deleted_at is null and r.status in ('needed','failed') and (r.due_on <= $2::date or (r.due_on is null and r.placement_id is not null))`, [ctx.agency.id, until]);
  const item = (kind: string, id: string, what: string, about: string, due_on: string | null, worker: string | null, path: string) => ({ key: `${kind}:${id}`, kind, what, about, due_on, overdue: due_on !== null && due_on < today, worker, path });
  const out = rows.flatMap((r) => {
    if (r.placement_id) { const p = mine.get(r.placement_id); return p && p.status === 'placed' ? [item('Placement', r.id, r.name, childOf(p), r.due_on, names.get(String(p.worker_id)) ?? null, `/foster-care/placements/${p.id}`)] : []; }
    const h = homes.get(String(r.home_id)); return h ? [item('Home', r.id, r.person ? `${r.name}, ${r.person}` : r.name, String(h.name), r.due_on, h.worker, `/foster-care/homes/${h.id}`)] : [];
  });
  for (const h of homes.values()) if (h.update_due && ['approved', 'inactive'].includes(String(h.status)) && h.update_due <= until) out.push(item('Home', `update-${h.id}`, 'Approval update', String(h.name), h.update_due, h.worker, `/foster-care/homes/${h.id}`));
  for (const p of await query<{ id: string; number: string; home_id: string; correct_by: string }>(`select id, number, home_id, correct_by::text as correct_by from o_foster_plan where agency_id = $1 and deleted_at is null and status in ('open','review') and correct_by <= $2::date`, [ctx.agency.id, until])) { const h = homes.get(p.home_id); if (h) out.push(item('Home', p.id, `Corrective action plan ${p.number}`, String(h.name), p.correct_by, h.worker, `/foster-care/homes/${h.id}?tab=plans`)); }
  return out.sort((a, b) => (a.due_on ?? '9999').localeCompare(b.due_on ?? '9999'));
}
async function visiblePlacements(ctx: Ctx): Promise<Map<string, RecordRow>> {
  const all = new Map<string, RecordRow>();
  for (let page = 1; ; page++) { const got = await listRecords(ctx, PLACEMENT, { page, pageSize: 200, sort: [{ field: 'start_on', dir: 'desc' }] }); for (const r of got.records) all.set(r.id, r); if (got.records.length < 200) break; }
  return all;
}

// ---------- Reports ----------
export async function reports(ctx: Ctx, from: string, to: string) {
  if (!manages(ctx) && !ctx.can('foster.pay') && ctx.role.record_access !== 'all') throw forbidden('Your role cannot see foster care reports.');
  const A = ctx.agency.id; const today = agencyToday(ctx); const s = await fosterSettings(A);
  const homes = await query<{ id: string; number: string; name: string; status: string; street: string | null; city: string | null; zip: string | null; capacity: number | null; status_log: Array<{ on: string; from: string; to: string }> | null }>(`select id, number, name, status, street, city, zip, capacity::int as capacity, status_log from o_foster_home where agency_id = $1 and deleted_at is null order by name`, [A]);
  const EVENTS: Record<string, string> = { approved: 'Approved', inactive: 'Placed on inactive status', rescinded: 'Approval rescinded', surrendered: 'Approval surrendered' };
  const log = homes.flatMap((h) => (h.status_log ?? []).filter((e) => e.on >= from && e.on <= to && EVENTS[e.to]).map((e) => ({ key: `${h.id}:${e.on}:${e.to}`, number: h.number, name: h.name, address: [h.street, h.city, h.zip].filter(Boolean).join(', '), event: e.to === 'approved' && e.from === 'inactive' ? 'Reactivated' : EVENTS[e.to]!, on: e.on }))).sort((a, b) => a.on.localeCompare(b.on));
  const workers = await openTags('capacity', () => query<{ user_id: string; name: string; child_count: number; homes: number }>(`select u.id as user_id, u.name, (select count(distinct p.member_id)::int from o_foster_placement p where p.agency_id = $1 and p.deleted_at is null and p.status in ('planned','placed') and p.worker_id = u.id) as child_count, (select count(*)::int from o_foster_home h where h.agency_id = $1 and h.deleted_at is null and h.status in ('applicant','submitted','approved','inactive') and h.worker_id = u.id) as homes from "user" u join membership m on m.user_id = u.id and m.agency_id = $1 order by u.name`, [A]));
  const [p] = await query<{ started: number; ended: number; moved: number; now: number; children: number }>(`select count(*) filter (where start_on between $2::date and $3::date)::int as started, count(*) filter (where end_on between $2::date and $3::date)::int as ended, count(*) filter (where end_on between $2::date and $3::date and end_reason = 'moved')::int as moved, count(*) filter (where status = 'placed')::int as now, count(distinct member_id) filter (where start_on <= $3::date and (end_on is null or end_on >= $2::date))::int as children from o_foster_placement where agency_id = $1 and deleted_at is null and status in ('placed','ended')`, [A, from, to]);
  const ends = await query<{ reason: string; n: number }>(`select end_reason as reason, count(*)::int as n from o_foster_placement where agency_id = $1 and deleted_at is null and status = 'ended' and end_on between $2::date and $3::date group by 1 order by 2 desc`, [A, from, to]);
  const requests = await query<{ urgency: string; received: number; placed: number; not_placed: number; days: number | null }>(`select q.urgency, count(*)::int as received, count(*) filter (where q.status = 'placed')::int as placed, count(*) filter (where q.status = 'not_placed')::int as not_placed, round(avg(p.start_on - agency_day(q.agency_id, q.received_at)) filter (where q.status = 'placed'), 1)::float8 as days from o_foster_request q left join o_foster_placement p on p.request_id = q.id and p.deleted_at is null and p.status <> 'cancelled' where q.agency_id = $1 and q.deleted_at is null and agency_day(q.agency_id, q.received_at) between $2::date and $3::date group by 1`, [A, from, to]);
  const siblings = (await query<{ yes: number; no: number }>(`select count(*) filter (where s.together = 'yes')::int as yes, count(*) filter (where s.together = 'no')::int as no from o_foster_sibling s where s.agency_id = $1 and s.deleted_at is null and exists (select 1 from o_foster_placement p where p.member_id = s.member_id and p.deleted_at is null and p.status = 'placed')`, [A]))[0]!;
  const list = await homeList(ctx); const approved = list.filter((h) => h.status === 'approved');
  return { from, to, today, limit: s.children_per_worker, log, log_due: `${addDays(monthOf(to).to, 1).slice(0, 7)}-${LAW.monthly_log_day}`, log_month: monthOf(to).from, log_sent: await logSent(A, monthOf(to).from), may_record: manages(ctx) && monthOf(to).to < today, workers: workers.filter((w) => w.child_count || w.homes), placements: p, ends, requests, siblings, capacity: { homes: approved.length, capacity: approved.reduce((n, h) => n + (h.capacity ?? 0), 0), placed: approved.reduce((n, h) => n + h.placed + h.planned, 0), open: approved.filter((h) => !h.on_hold_until || h.on_hold_until < today).reduce((n, h) => n + h.open_beds, 0) } };
}

const csv = (rows: unknown[][]) => Buffer.from(`\ufeff${rows.map((r) => r.map((v) => { const t = v === null || v === undefined ? '' : String(v); const safe = /^[=+\-@\t\r]/.test(t) && !/^-?\d+(\.\d+)?$/.test(t) ? `'${t}` : t; return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe; }).join(',')).join('\r\n')}`, 'utf8');
/** The file a licensing analyst reviews: one home and one period. It holds no child's name and nothing clinical, and making it is written to the audit trail. */
export async function licensingFile(ctx: Ctx, homeId: string, from: string, to: string, reason: string): Promise<{ name: string; data: Buffer }> {
  if (!manages(ctx)) throw forbidden('Only a foster care supervisor can create the licensing file.');
  const A = ctx.agency.id; const s = await fosterSettings(A); const [h] = await query<Record<string, unknown>>(`select *, approved_on::text as approved_on, updated_on::text as updated_on, update_due::text as update_due, applied_on::text as applied_on from o_foster_home where agency_id = $1 and id = $2 and deleted_at is null`, [A, homeId]); if (!h) throw forbidden();
  const inPeriod = `between $3::date and $4::date`; const args = [A, homeId, from, to];
  const people = await query<Record<string, unknown>>(`select first_name, last_name, role, date_of_birth::text as date_of_birth, since::text as since, left_on::text as left_on from o_foster_person where agency_id = $1 and home_id = $2 and deleted_at is null and role <> 'child' order by last_name`, [A, homeId]);
  const [own] = await query<{ n: number }>(`select count(*)::int as n from o_foster_person where agency_id = $1 and home_id = $2 and deleted_at is null and role = 'child'`, [A, homeId]);
  const needs = await query<Record<string, unknown>>(`select r.name, r.basis, concat_ws(' ', p.first_name, p.last_name) as person, r.status, r.due_on::text as due_on, r.done_on::text as done_on, r.expires_on::text as expires_on, r.reference, u.name as verified_by from o_foster_requirement r left join o_foster_person p on p.id = r.person_id left join "user" u on u.id = r.verified_by where r.agency_id = $1 and r.home_id = $2 and r.placement_id is null and r.deleted_at is null and (r.done_on is null or r.done_on <= $3::date) order by r.created_at, r.name`, [A, homeId, to]);
  const training = await query<Record<string, unknown>>(`select concat_ws(' ', p.first_name, p.last_name) as person, t.topic, t.kind, t.hours, t.completed_on::text as completed_on, t.expires_on::text as expires_on from o_foster_training t join o_foster_person p on p.id = t.person_id where t.agency_id = $1 and t.home_id = $2 and t.deleted_at is null and t.completed_on <= $3::date order by t.completed_on`, [A, homeId, to]);
  const plans = await query<Record<string, unknown>>(`select number, standard, deficiency, plan, served_on::text as served_on, correct_by::text as correct_by, status, corrected_on::text as corrected_on from o_foster_plan where agency_id = $1 and home_id = $2 and deleted_at is null and served_on ${inPeriod} order by served_on`, args);
  const visits = await query<Record<string, unknown>>(`select v.number, agency_day(v.agency_id, v.start_at)::text as visited_on, u.name as worker, v.present, v.summary, v.concerns, v.resolution, v.copy_given from o_foster_visit v left join "user" u on u.id = v.worker_id where v.agency_id = $1 and v.home_id = $2 and v.type = 'home' and v.status = 'held' and v.deleted_at is null and agency_day(v.agency_id, v.start_at) ${inPeriod} order by v.start_at`, args);
  const placed = await query<Record<string, unknown>>(`select number, start_on::text as start_on, end_on::text as end_on, status, end_reason from o_foster_placement where agency_id = $1 and home_id = $2 and deleted_at is null and status in ('placed','ended') and start_on <= $4::date and (end_on is null or end_on >= $3::date) order by start_on`, args);
  const sheet = (rows: Record<string, unknown>[], columns: string[]) => csv([columns.map((k) => k.replace(/_/g, ' ')), ...rows.map((r) => columns.map((k) => r[k]))]);
  const entries: Array<{ name: string; data: Buffer }> = [
    { name: 'Home.csv', data: csv([['Agency', s.license_name], ['License number', s.license_number], ['Home', h.name], ['Number', h.number], ['Status', h.status], ['Address', [h.street, h.unit, h.city, h.state, h.zip].filter(Boolean).join(', ')], ['Applied', h.applied_on], ['Approved', h.approved_on], ['Last update', h.updated_on], ['Update due', h.update_due], ['Capacity', h.capacity], ['Conditions', h.conditions], ['Documented Alternative Plan', h.dap_reference], ['Children of the family', own!.n], ['Period', `${from} to ${to}`]]) },
    { name: 'Adults.csv', data: sheet(people, ['first_name', 'last_name', 'role', 'date_of_birth', 'since', 'left_on']) }, { name: 'Requirements.csv', data: sheet(needs, ['name', 'basis', 'person', 'status', 'due_on', 'done_on', 'expires_on', 'reference', 'verified_by']) },
    { name: 'Training.csv', data: sheet(training, ['person', 'topic', 'kind', 'hours', 'completed_on', 'expires_on']) }, { name: 'Corrective action plans.csv', data: sheet(plans, ['number', 'standard', 'deficiency', 'plan', 'served_on', 'correct_by', 'status', 'corrected_on']) },
    { name: 'Home visits.csv', data: sheet(visits, ['number', 'visited_on', 'worker', 'present', 'summary', 'concerns', 'resolution', 'copy_given']) }, { name: 'Placements.csv', data: sheet(placed, ['number', 'start_on', 'end_on', 'status', 'end_reason']) },
  ];
  // Files kept on the home itself (certificates, reports, assessments), never files of a child.
  const files = await query<{ name: string; sha256: string }>(`select d.name, d.sha256 from o_document d where d.agency_id = $1 and d.deleted_at is null and d.member_id is null and coalesce(d.sensitive, false) = false and exists (select 1 from doc_link l where l.document_id = d.id and l.object = 'foster_home' and l.record_id = $2) and not exists (select 1 from doc_link l where l.document_id = d.id and l.object <> 'foster_home') order by d.created_at`, [A, homeId]);
  const { readBlob } = await import('../documents/storage.js');
  const names = uniqueNames(files.map((f) => f.name)); for (const [i, f] of files.entries()) entries.push({ name: `Documents/${names[i]!.replace(/[\\/]/g, '-')}`, data: await readBlob(A, f.sha256) });
  await audit({ agencyId: A, userId: ctx.user.id, userName: ctx.user.name, action: 'export', rows: files.length, object: 'foster_home', recordId: homeId, recordLabel: String(h.number), summary: `Licensing file, ${from} to ${to}, ${count(files.length, 'document')}`, reason, ip: ctx.ip, userAgent: ctx.userAgent });
  return { name: `Licensing file ${h.number} ${from} to ${to}.zip`, data: buildZip(entries, now()) };
}
