// The clock and every change to a clock entry. The clock writes the server's time. A change keeps the earlier values, who made it
// and why; an entry is voided, never deleted. Following BambooHR: a person clocks in and out, and asks an approver to correct a
// missed entry unless the agency lets staff correct their own. There is one button: time off the clock between two stretches of work is the break.
import { query } from '../../db/client.js';
import { addDays, dayIn } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, conflict, forbidden, notFound, HttpError } from '../../lib/errors.js';
import { closeTask, createTask, notify, sysCreate, sysUpdate } from '../clinical/common.js';
import { zonedTime } from '../clinical/rules.js';
import { mealDueAt, periodOf, type Segment } from './rules.js';
import { approverFor, mayApprove, setupOf, timeSettings } from './settings.js';

export interface Entry { id: string; user_id: string; day: string; kind: 'work' | 'meal'; start_at: string; end_at: string | null; status: 'open' | 'closed' | 'void'; source: string; site_id: string | null; void_reason: string | null }
const FIELDS = `id, user_id, day::text as day, kind, start_at, end_at, status, source, site_id, void_reason`;
const shape = (r: Record<string, unknown>): Entry => ({ ...(r as unknown as Entry), start_at: new Date(r.start_at as string).toISOString(), end_at: r.end_at ? new Date(r.end_at as string).toISOString() : null });
export const segmentOf = (e: Entry): Segment => ({ id: e.id, kind: e.kind, day: e.day, start: Date.parse(e.start_at), end: e.end_at ? Date.parse(e.end_at) : null });
export async function entriesOf(agencyId: string, userIds: string[], from: string, to: string, withVoid = false): Promise<Entry[]> {
  if (!userIds.length) return [];
  return (await query<Record<string, unknown>>(`select ${FIELDS} from o_time_entry where agency_id = $1 and user_id = any($2::text[]) and day between $3::date and $4::date and deleted_at is null ${withVoid ? '' : `and status <> 'void'`} order by start_at`, [agencyId, userIds, from, to])).map(shape);
}
export const openEntry = async (agencyId: string, userId: string): Promise<Entry | null> => { const [r] = await query<Record<string, unknown>>(`select ${FIELDS} from o_time_entry where agency_id = $1 and user_id = $2 and status = 'open' and deleted_at is null`, [agencyId, userId]); return r ? shape(r) : null; };
async function entry(ctx: Ctx, id: string): Promise<Entry> {
  const [r] = await query<Record<string, unknown>>(`select ${FIELDS} from o_time_entry where agency_id = $1 and id = $2 and deleted_at is null`, [ctx.agency.id, id]);
  if (!r) throw notFound('Time entry'); return shape(r);
}

// ----- The clock -----
export async function clockState(ctx: Ctx) {
  const s = await timeSettings(ctx.agency.id); const me = (await setupOf(ctx.agency.id, [ctx.user.id])).get(ctx.user.id)!;
  if (!s.on || !me.clock) return { on: false as const };
  const at = now().getTime(); const open = await openEntry(ctx.agency.id, ctx.user.id); const day = open?.day ?? dayIn(ctx.agency.timezone, at);
  const today = await entriesOf(ctx.agency.id, [ctx.user.id], day, day); const segments = today.map(segmentOf);
  const worked = segments.filter((g) => g.kind === 'work' && g.end !== null).reduce((n, g) => n + g.end! - g.start, 0);
  const stale = open !== null && at - Date.parse(open.start_at) > s.max_hours * 3_600_000;
  const due = s.meals === 'california' && !me.exempt && !stale ? mealDueAt(segments, at) : null;
  const waived = due && (due.meal === 1 ? me.waiver_first_on : me.waiver_second_on);
  return {
    on: true as const, state: open ? open.kind : ('out' as const), since: open?.start_at ?? null, day, worked_ms: worked, stale,
    meal_due: due && !waived ? { meal: due.meal, by: new Date(due.by).toISOString() } : null,
  };
}
/** Working after a card was sent or approved puts the card back in the person's or the approver's hands: the hours must be on it. */
export async function unlockCard(ctx: Ctx, userId: string, day: string): Promise<void> {
  const period = periodOf(await timeSettings(ctx.agency.id), day);
  const [card] = await query<{ id: string; status: string; exported_at: Date | null }>(`select id, status, exported_at from o_time_card where agency_id = $1 and user_id = $2 and period_start = $3 and deleted_at is null`, [ctx.agency.id, userId, period.start]);
  if (card?.status === 'submitted') await sysUpdate(ctx, 'time_card', card.id, { status: 'open', submitted_at: null });
  if (card?.status === 'approved') { await sysUpdate(ctx, 'time_card', card.id, { status: 'returned', approved_by: null, approved_at: null, reopened: Boolean(card.exported_at), return_note: 'Time was added after approval.' }); await (await import('./staff-time.js')).dropFromCard(ctx, userId, period); const who = await approverFor(ctx.agency.id, userId); await notify(ctx, who, 'A time card changed after approval', 'Open it to review the new time.', `/workforce/time?tab=team&period=${period.start}`); }
}
type Punch = 'in' | 'out';
export async function punch(ctx: Ctx, action: Punch, input: { comment?: string | null } = {}) {
  const s = await timeSettings(ctx.agency.id); if (!s.on) throw badRequest('The time clock is off for this agency.');
  if (!(await setupOf(ctx.agency.id, [ctx.user.id])).get(ctx.user.id)!.clock) throw forbidden('You do not use the time clock. A time card manager can turn it on for you.');
  const at = now(); const iso = at.toISOString(); const open = await openEntry(ctx.agency.id, ctx.user.id);
  if (open && at.getTime() - Date.parse(open.start_at) > s.max_hours * 3_600_000) throw conflict('You have not clocked out of an earlier shift. Enter when that shift ended first.');
  if (action === 'in' && open) throw conflict('You are already clocked in.');
  if (action !== 'in' && !open) throw conflict('You are not clocked in.');
  const day = open?.day ?? dayIn(ctx.agency.timezone, at); let id = open?.id ?? '';
  if (action === 'in') await unlockCard(ctx, ctx.user.id, day);
  if (open) await sysUpdate(ctx, 'time_entry', open.id, { end_at: iso, status: 'closed' });
  if (action === 'in') {
    try { id = (await sysCreate(ctx, 'time_entry', { user_id: ctx.user.id, day, kind: 'work', start_at: iso, status: 'open', source: 'clock', site_id: await siteOf(ctx, ctx.user.id) })).id; }
    catch (error) { if ((error as { code?: string }).code === '23505') throw conflict('You are already clocked in.'); throw error; }
  }
  if (input.comment?.trim()) await comment(ctx, id, input.comment);
  return clockState(ctx);
}
const siteOf = async (ctx: Ctx, userId: string) => (await query<{ site_id: string | null }>(`select site_id from o_staff_profile where agency_id = $1 and user_id = $2 and deleted_at is null`, [ctx.agency.id, userId]))[0]?.site_id ?? null;

/** Ends a shift the person forgot to clock out of. The time is theirs to state; it is marked as entered by hand for the approver. */
export async function finishShift(ctx: Ctx, input: { end_at: string; reason: string; /** The person confirmed a shift longer than the agency's longest. */ long_ok?: boolean }) {
  const open = await openEntry(ctx.agency.id, ctx.user.id); if (!open) throw conflict('You are not clocked in.');
  const s = await timeSettings(ctx.agency.id); if (now().getTime() - Date.parse(open.start_at) <= s.max_hours * 3_600_000) throw badRequest('Clock out to end this shift.');
  if (!input.long_ok && Date.parse(input.end_at) <= now().getTime() && Date.parse(input.end_at) - Date.parse(open.start_at) > s.max_hours * 3_600_000) throw new HttpError(409, 'long_shift', `That is longer than the longest shift of ${s.max_hours} hours. Check the start and the end.`);
  await write(ctx, { user_id: ctx.user.id, entry: open, day: open.day, kind: open.kind, start_at: open.start_at, end_at: input.end_at }, 'staff', input.reason);
  return clockState(ctx);
}

export async function comment(ctx: Ctx, entryId: string, text: string): Promise<void> {
  const e = await entry(ctx, entryId);
  if (e.user_id !== ctx.user.id && !(await mayApprove(ctx, e.user_id))) throw forbidden('You can comment on your own time and that of staff you supervise.');
  await query(`insert into time_comment (agency_id, entry_id, by_id, by_name, text, at) values ($1,$2,$3,$4,$5,$6)`, [ctx.agency.id, entryId, ctx.user.id, ctx.user.name, text.trim(), now()]);
}

// ----- Changes -----
export interface Change { action: 'add' | 'change' | 'void'; entry_id?: string | null; user_id: string; day: string; kind?: 'work' | 'meal'; start_at?: string | null; end_at?: string | null; reason: string; /** The person confirmed a shift longer than the agency's longest. */ long_ok?: boolean }
interface Values { user_id: string; entry: Entry | null; day: string; kind: 'work' | 'meal'; start_at: string; end_at: string }

async function check(ctx: Ctx, v: Values): Promise<void> {
  const start = Date.parse(v.start_at); const end = Date.parse(v.end_at); const zone = ctx.agency.timezone;
  if (end <= start) throw badRequest('End time must be after start time.');
  if (end > now().getTime()) throw badRequest('End time cannot be in the future.');
  if (end - start > 24 * 3_600_000) throw badRequest('One entry cannot be longer than 24 hours.');
  if (start < zonedTime(v.day, '00:00', zone).getTime() || start >= zonedTime(addDays(v.day, 2), '00:00', zone).getTime()) throw badRequest('Start time is not on this date.');
  const [clash] = await query<{ start_at: Date; end_at: Date | null }>(
    `select start_at, end_at from o_time_entry where agency_id = $1 and user_id = $2 and deleted_at is null and status <> 'void' and id is distinct from $3::uuid and start_at < $5 and coalesce(end_at, $6) > $4 order by start_at limit 1`,
    [ctx.agency.id, v.user_id, v.entry?.id ?? null, v.start_at, v.end_at, now()]);
  if (clash) throw badRequest('This time overlaps another entry.');
}
const kept = (e: Entry) => ({ day: e.day, kind: e.kind, start_at: e.start_at, end_at: e.end_at, status: e.status });
async function write(ctx: Ctx, v: Values, source: 'staff' | 'manager', reason: string): Promise<string> {
  await check(ctx, v); if (!reason.trim()) throw badRequest('Reason is required.');
  const values = { day: v.day, kind: v.kind, start_at: v.start_at, end_at: v.end_at, status: 'closed', source };
  await unlockCard(ctx, v.user_id, v.day);
  const saved = v.entry ? await sysUpdate(ctx, 'time_entry', v.entry.id, values, reason) : await sysCreate(ctx, 'time_entry', { ...values, user_id: v.user_id, site_id: await siteOf(ctx, v.user_id) });
  await log(ctx, saved.id, v.user_id, v.entry ? 'change' : 'add', v.entry ? kept(v.entry) : null, { day: v.day, kind: v.kind, start_at: v.start_at, end_at: v.end_at, status: 'closed' }, reason);
  return saved.id;
}
const log = (ctx: Ctx, entryId: string, userId: string, action: string, before: unknown, after: unknown, reason: string) =>
  query(`insert into time_change (agency_id, entry_id, user_id, action, before, after, reason, by_id, by_name, at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`, [ctx.agency.id, entryId, userId, action, before ? JSON.stringify(before) : null, after ? JSON.stringify(after) : null, reason.trim(), ctx.user.id, ctx.user.name, now()]);

/** Applies a change now. The caller has decided that this person may. */
async function apply(ctx: Ctx, c: Change, source: 'staff' | 'manager'): Promise<string> {
  const old = c.entry_id ? await entry(ctx, c.entry_id) : null;
  if (c.action !== 'add' && !old) throw notFound('Time entry');
  if (old && old.user_id !== c.user_id) throw badRequest('This entry belongs to someone else.');
  if (old?.status === 'void') throw badRequest('This entry is voided.');
  if (c.action === 'void') {
    if (!c.reason.trim()) throw badRequest('Reason is required.');
    await unlockCard(ctx, old!.user_id, old!.day);
    await sysUpdate(ctx, 'time_entry', old!.id, { status: 'void', void_reason: c.reason.trim(), end_at: old!.end_at ?? now().toISOString() }, c.reason);
    await log(ctx, old!.id, old!.user_id, 'void', kept(old!), null, c.reason); return old!.id;
  }
  const start = c.start_at ?? old?.start_at; const end = c.end_at ?? old?.end_at;
  if (!start) throw badRequest('Start time is required.'); if (!end) throw badRequest('End time is required.');
  return write(ctx, { user_id: c.user_id, entry: old, day: c.day, kind: c.kind ?? old?.kind ?? 'work', start_at: start, end_at: end }, source, c.reason);
}

/** Changes an entry, or asks an approver to. Returns which of the two happened. */
export async function changeTime(ctx: Ctx, c: Change): Promise<{ applied: boolean }> {
  const s = await timeSettings(ctx.agency.id); if (!s.on) throw badRequest('The time clock is off for this agency.');
  if (c.action !== 'void' && !c.long_ok && c.start_at && c.end_at && Date.parse(c.end_at) - Date.parse(c.start_at) > s.max_hours * 3_600_000) throw badRequest(`That is longer than the longest shift of ${s.max_hours} hours. Check the start and the end.`);
  if (await mayApprove(ctx, c.user_id)) { await apply(ctx, c, 'manager'); await notify(ctx, c.user_id, 'Your time card was changed', c.reason.trim(), `/workforce/time?period=${periodOf(s, c.day).start}`); return { applied: true }; }
  if (c.user_id !== ctx.user.id) throw forbidden('You can change your own time and that of staff you supervise.');
  if (s.staff_edit) { await apply(ctx, c, 'staff'); return { applied: true }; }
  const old = c.entry_id ? await entry(ctx, c.entry_id) : null;
  if (c.action !== 'add' && (!old || old.user_id !== ctx.user.id)) throw notFound('Time entry');
  if (!c.reason.trim()) throw badRequest('Reason is required.');
  if (c.action !== 'void') await check(ctx, { user_id: c.user_id, entry: old, day: c.day, kind: c.kind ?? 'work', start_at: c.start_at ?? old?.start_at ?? '', end_at: c.end_at ?? old?.end_at ?? '' });
  if (c.entry_id && (await query(`select 1 from time_request where agency_id = $1 and entry_id = $2 and status = 'pending'`, [ctx.agency.id, c.entry_id])).length) throw conflict('A change to these hours is already waiting for an approver.');
  if (c.action === 'add' && (await query(`select 1 from time_request where agency_id = $1 and user_id = $2 and status = 'pending' and action = 'add' and start_at < $4 and end_at > $3`, [ctx.agency.id, c.user_id, c.start_at, c.end_at])).length) throw conflict('These hours are already waiting for an approver.');
  const [r] = await query<{ id: string }>(`insert into time_request (agency_id, user_id, entry_id, action, day, kind, start_at, end_at, reason, created_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) returning id`,
    [ctx.agency.id, c.user_id, c.entry_id ?? null, c.action, c.day, c.kind ?? old?.kind ?? 'work', c.start_at ?? old?.start_at ?? null, c.end_at ?? old?.end_at ?? null, c.reason.trim(), now()]);
  const who = await approverFor(ctx.agency.id, c.user_id);
  if (who) await createTask(ctx, { subject: 'Approve hours on a time card', short: 'Approve hours on a time card', assignee_id: who, due_date: dayIn(ctx.agency.timezone), source: 'Time cards', source_key: `time_request:${r!.id}:decide` });
  return { applied: false };
}
export async function decideRequest(ctx: Ctx, id: string, input: { approve: boolean; note?: string | null }): Promise<void> {
  const [r] = await query<Record<string, unknown>>(`select *, day::text as day from time_request where agency_id = $1 and id = $2`, [ctx.agency.id, id]);
  if (!r) throw notFound('Request'); if (r.status !== 'pending') throw conflict('This was already decided.');
  if (!(await mayApprove(ctx, String(r.user_id)))) throw forbidden('Only the supervisor or a time card manager can decide this.');
  if (!input.approve && !input.note?.trim()) throw badRequest('Comments is required.');
  if (input.approve) await apply(ctx, { action: r.action as Change['action'], entry_id: r.entry_id as string | null, user_id: String(r.user_id), day: String(r.day), kind: r.kind as 'work' | 'meal', start_at: r.start_at ? new Date(r.start_at as string).toISOString() : null, end_at: r.end_at ? new Date(r.end_at as string).toISOString() : null, reason: `${String(r.reason)} (requested by the staff member)` }, 'staff');
  await query(`update time_request set status = $3, decided_by = $4, decided_by_name = $5, decided_at = $6, note = $7 where agency_id = $1 and id = $2`, [ctx.agency.id, id, input.approve ? 'approved' : 'declined', ctx.user.id, ctx.user.name, now(), input.note?.trim() || null]);
  await closeTask(ctx, `time_request:${id}:decide`);
  await notify(ctx, String(r.user_id), input.approve ? 'Your hours were approved' : 'Your hours were denied', input.note?.trim() || 'Open your time card to see it.', `/workforce/time?period=${periodOf(await timeSettings(ctx.agency.id), String(r.day)).start}`);
}
export async function withdrawRequest(ctx: Ctx, id: string): Promise<void> {
  const rows = await query(`update time_request set status = 'withdrawn', decided_at = $4 where agency_id = $1 and id = $2 and user_id = $3 and status = 'pending' returning id`, [ctx.agency.id, id, ctx.user.id, now()]);
  if (!rows.length) throw notFound('Request'); await closeTask(ctx, `time_request:${id}:decide`);
}
/** An entry's earlier values and comments, newest last. */
export async function historyOf(ctx: Ctx, entryIds: string[]) {
  const [changes, comments] = await Promise.all([
    query<Record<string, unknown>>(`select id, entry_id, action, before, after, reason, by_name, at from time_change where agency_id = $1 and entry_id = any($2::uuid[]) order by at`, [ctx.agency.id, entryIds]),
    query<Record<string, unknown>>(`select id, entry_id, by_name, text, at from time_comment where agency_id = $1 and entry_id = any($2::uuid[]) order by at`, [ctx.agency.id, entryIds]),
  ]);
  return { changes, comments };
}
