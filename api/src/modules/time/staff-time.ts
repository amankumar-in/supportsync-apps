// Staff time: what the hours went to, by activity and funding source. A week is one grid, as in Harvest's timesheet: a row per
// activity and funding source, a column per day. The page shows the clocked hours under the grid. When a time card is approved, hours nobody
// split go in as “Not assigned” under the agency's own funds, so that every approved hour has a funding source; reopening the card takes them out.
import { query } from '../../db/client.js';
import { addDays, agencyToday } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, needs } from '../../lib/errors.js';
import { audit } from '../../platform/audit.js';
import { picklistOptions } from '../../platform/engine.js';
import { sysCreate, sysUpdate } from '../clinical/common.js';
import { entriesOf, segmentOf } from './entries.js';
import { checkCostCode, costCodes, costDefaults } from './cost-codes.js';
import { programs, sources } from './funding.js';
import { daysOf, minutesByDay, periodOf, weekStart } from './rules.js';
import { assertMaySee, setupOf, teamOf, timeSettings } from './settings.js';

export interface GridRow { activity: string; funding_source_id: string; program_id: string | null; cost_code: string | null; note: string | null; minutes: Record<string, number> }
const keyOf = (r: { activity: string; funding_source_id: string; program_id: string | null; cost_code: string | null }) => [r.activity, r.funding_source_id, r.program_id ?? '', r.cost_code ?? ''].join('|');
type Saved = { id: string; date: string; activity: string; minutes: number; funding_source_id: string; program_id: string | null; cost_code: string | null; note: string | null };
const saved = (agencyId: string, userId: string, from: string, to: string) => query<Saved & Record<string, unknown>>(`select id, date::text as date, activity, minutes::int as minutes, funding_source_id, program_id, cost_code, note from o_staff_time where agency_id = $1 and user_id = $2 and date between $3::date and $4::date and deleted_at is null order by created_at`, [agencyId, userId, from, to]);
const grid = (rows: Saved[]): GridRow[] => { const out = new Map<string, GridRow>(); for (const r of rows) { const k = keyOf(r); const g = out.get(k) ?? { activity: r.activity, funding_source_id: r.funding_source_id, program_id: r.program_id, cost_code: r.cost_code, note: r.note, minutes: {} }; g.minutes[r.date] = (g.minutes[r.date] ?? 0) + r.minutes; out.set(k, g); } return [...out.values()]; };
const lockedDays = async (ctx: Ctx, userId: string, days: string[]) => { const s = await timeSettings(ctx.agency.id); if (!s.on) return []; const done = new Set((await query<{ start: string }>(`select period_start::text as start from o_time_card where agency_id = $1 and user_id = $2 and status = 'approved' and deleted_at is null`, [ctx.agency.id, userId])).map((r) => r.start)); return days.filter((d) => done.has(periodOf(s, d).start)); };

/** Hours from the person's own notes of the week, by program and plan: a start for the grid that they check and save. */
async function fromNotes(ctx: Ctx, userId: string, from: string, to: string): Promise<GridRow[]> {
  const rows = await query<{ day: string; program_id: string | null; payer_id: string | null; minutes: number }>(
    `select n.service_date::text as day, e.program_id, e.payer_id, sum(n.duration_minutes)::int as minutes from o_note n left join o_episode e on e.id = n.episode_id where n.agency_id = $1 and n.author_id = $2 and n.deleted_at is null and n.status not in ('superseded', 'entered_in_error', 'closed_unsigned') and n.duration_minutes > 0 and n.service_date between $3::date and $4::date group by 1, 2, 3`, [ctx.agency.id, userId, from, to]);
  const all = (await sources(ctx)).filter((s) => s.active); const usual = await costDefaults(ctx.agency.id); const out = new Map<string, GridRow>();
  for (const r of rows) {
    const source = all.find((s) => s.type === 'medi_cal_plan' && s.payer_id === r.payer_id); if (!source) continue;
    const row = { activity: 'member_services', funding_source_id: source.id, program_id: r.program_id, cost_code: usual.find((d) => d.payer_id === r.payer_id && d.program_id === r.program_id)?.cost_code ?? source.cost_code, note: null }; const k = keyOf(row); const g = out.get(k) ?? { ...row, minutes: {} }; g.minutes[r.day] = (g.minutes[r.day] ?? 0) + r.minutes; out.set(k, g);
  }
  return [...out.values()];
}
export async function week(ctx: Ctx, userId: string, day?: string | null) {
  await assertMaySee(ctx, userId);
  const s = await timeSettings(ctx.agency.id); const from = weekStart(day ?? agencyToday(ctx), s.week_start); const days = daysOf(from, addDays(from, 6)); const to = days[6]!;
  const [rows, before, setup, entries, funding, programList, locked, suggested, codes] = await Promise.all([
    saved(ctx.agency.id, userId, from, to), saved(ctx.agency.id, userId, addDays(from, -7), addDays(from, -1)), setupOf(ctx.agency.id, [userId]), entriesOf(ctx.agency.id, [userId], addDays(from, -1), to), sources(ctx), programs(ctx), lockedDays(ctx, userId, days), fromNotes(ctx, userId, from, to), costCodes(ctx.agency.id),
  ]);
  const approver = (await teamOf(ctx)).some((t) => t.user_id !== ctx.user.id);
  const clocked = minutesByDay(entries.map(segmentOf), ctx.agency.timezone);
  return { days, today: agencyToday(ctx), mine: userId === ctx.user.id, approver, clock: s.on && setup.get(userId)!.clock, clocked: Object.fromEntries(days.map((d) => [d, clocked.get(d) ?? 0])), rows: grid(rows), last_week: grid(before).map((r) => ({ ...r, note: null, minutes: {} })), from_notes: suggested, sources: funding, programs: programList, locked, cost_codes: codes, cost_defaults: await costDefaults(ctx.agency.id, codes) };
}
export async function saveWeek(ctx: Ctx, day: string, rows: GridRow[]) {
  const s = await timeSettings(ctx.agency.id); const from = weekStart(day, s.week_start); const days = daysOf(from, addDays(from, 6)); const today = agencyToday(ctx);
  const [current, funding, programList, locked, activities, codes] = await Promise.all([saved(ctx.agency.id, ctx.user.id, from, days[6]!), sources(ctx), programs(ctx), lockedDays(ctx, ctx.user.id, days), picklistOptions(ctx.agency.id, 'staff_activity'), costCodes(ctx.agency.id)]);
  if (new Set(rows.map(keyOf)).size !== rows.length) throw badRequest('Two rows have the same activity, funding source, program and cost code.');
  const old = new Map(current.map((r) => [`${keyOf(r)}|${r.date}`, r])); const want = new Map<string, Omit<Saved, 'id'>>();
  for (const r of rows) {
    r.cost_code = checkCostCode(codes, r.cost_code, current.find((c) => c.cost_code === r.cost_code)?.cost_code);
    const source = funding.find((f) => f.id === r.funding_source_id); if (!source) throw badRequest('Funding source is required.');
    if (!activities.some((a) => a.value === r.activity)) throw badRequest('Activity is required.');
    if (r.program_id && !programList.some((p) => p.id === r.program_id)) throw badRequest('Choose an active program.');
    for (const [date, minutes] of Object.entries(r.minutes)) {
      if (!minutes) continue; if (!days.includes(date)) throw badRequest('A date is outside this week.');
      if (date > today) throw badRequest('Staff time cannot be entered for a future date.');
      if (!source.active && !old.has(`${keyOf(r)}|${date}`)) throw badRequest(`${source.name} is no longer active. Choose another funding source.`);
      want.set(`${keyOf(r)}|${date}`, { date, activity: r.activity, minutes, funding_source_id: r.funding_source_id, program_id: r.program_id, cost_code: r.cost_code || null, note: r.note?.trim() || null });
    }
  }
  for (const date of days) if ([...want.values()].filter((w) => w.date === date).reduce((n, w) => n + w.minutes, 0) > 1440) throw badRequest('One day has more than 24 hours.');
  const changed = new Set([...want].filter(([k, w]) => { const o = old.get(k); return !o || o.minutes !== w.minutes || (o.note ?? null) !== w.note; }).map(([, w]) => w.date)); for (const [k, o] of old) if (!want.has(k)) changed.add(o.date);
  if (locked.some((d) => changed.has(d))) throw badRequest('The time card for one of these days is approved. Ask an approver to reopen it first.');
  for (const [k, w] of want) { const o = old.get(k); if (!o) await sysCreate(ctx, 'staff_time', { ...w, user_id: ctx.user.id }); else if (o.minutes !== w.minutes || (o.note ?? null) !== w.note) await sysUpdate(ctx, 'staff_time', o.id, { minutes: w.minutes, note: w.note }); }
  const gone = [...old].filter(([k]) => !want.has(k)).map(([, o]) => o.id); if (gone.length) await query(`update o_staff_time set deleted_at = $3 where agency_id = $1 and id = any($2::uuid[])`, [ctx.agency.id, gone, now()]);
  if (changed.size) await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'update', object: 'staff_time', recordId: null, recordLabel: `Week of ${from}`, summary: 'Saved staff time' });
  return week(ctx, ctx.user.id, day);
}

// ----- Approved hours -----
const splitByDay = async (agencyId: string, userId: string, days: string[]) => new Map((await query<{ day: string; n: number }>(`select date::text as day, sum(minutes)::int as n from o_staff_time where agency_id = $1 and user_id = $2 and date = any($3::date[]) and deleted_at is null group by 1`, [agencyId, userId, days])).map((r) => [r.day, r.n]));
/** Minutes worked that nobody split by funding source yet. */
export async function unsplit(ctx: Ctx, userId: string, days: Array<{ day: string; minutes: number }>): Promise<number> { const have = await splitByDay(ctx.agency.id, userId, days.map((d) => d.day)); return days.reduce((n, d) => n + Math.max(0, d.minutes - (have.get(d.day) ?? 0)), 0); }
export async function putFromCard(ctx: Ctx, userId: string, days: Array<{ day: string; minutes: number }>): Promise<void> {
  const have = await splitByDay(ctx.agency.id, userId, days.map((d) => d.day)); const left = days.map((d) => ({ date: d.day, minutes: d.minutes - (have.get(d.day) ?? 0) })).filter((d) => d.minutes > 0); if (!left.length) return;
  const own = (await sources(ctx)).find((s) => s.type === 'agency_unfunded' && s.active); if (!own) throw needs('Turn on the agency’s own funds under Funding sources first. Unallocated hours go there.', { to: '/funding/sources', label: 'Open Funding sources', may: 'funding.manage' });
  for (const d of left) await sysCreate(ctx, 'staff_time', { ...d, user_id: userId, activity: 'unassigned', funding_source_id: own.id, cost_code: own.cost_code, from_card: true });
}
export const dropFromCard = (ctx: Ctx, userId: string, period: { start: string; end: string }) => query(`update o_staff_time set deleted_at = $5 where agency_id = $1 and user_id = $2 and date between $3::date and $4::date and from_card and deleted_at is null`, [ctx.agency.id, userId, period.start, period.end, now()]);
