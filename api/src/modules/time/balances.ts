// Time off balances, as BambooHR shows them: what the agency allows a person for the year, what they have used, what is approved
// ahead, and what is left. The agency enters the allowance; nothing accrues or carries over by itself.
import { query } from '../../db/client.js';
import { agencyToday } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, forbidden } from '../../lib/errors.js';
import { audit } from '../../platform/audit.js';
import { picklistOptions } from '../../platform/engine.js';
import { isBusinessDay } from '../workflow/calendar.js';
import { agencySetup } from '../workflow/store.js';
import { daysOf } from './rules.js';
import { staffRows, teamOf, timeSettings } from './settings.js';

export interface Balance { type: string; allowed: number | null; used: number; scheduled: number; left: number | null }
const editor = (ctx: Ctx) => ctx.can('workforce.manage') || ctx.can('time.manage');

async function balancesFor(ctx: Ctx, userIds: string[], year: number): Promise<Map<string, Balance[]>> {
  const out = new Map<string, Balance[]>(userIds.map((id) => [id, []])); if (!userIds.length) return out;
  const from = `${year}-01-01`; const to = `${year}-12-31`; const today = agencyToday(ctx);
  const [{ calendar }, s, allowances, requests] = await Promise.all([
    agencySetup(ctx.agency.id), timeSettings(ctx.agency.id),
    query<{ user_id: string; type: string; hours: string }>(`select user_id, type, hours from time_off_allowance where agency_id = $1 and user_id = any($2::text[]) and year = $3`, [ctx.agency.id, userIds, year]),
    query<{ user_id: string; type: string; start: string; end: string; hours: string | null }>(`select user_id, type, start_date::text as start, end_date::text as end, hours from o_time_off_request where agency_id = $1 and user_id = any($2::text[]) and deleted_at is null and status = 'approved' and start_date <= $4::date and end_date >= $3::date`, [ctx.agency.id, userIds, from, to]),
  ]);
  const at = (user: string, type: string) => { const list = out.get(user)!; let b = list.find((x) => x.type === type); if (!b) { b = { type, allowed: null, used: 0, scheduled: 0, left: null }; list.push(b); } return b; };
  for (const a of allowances) at(a.user_id, a.type).allowed = Number(a.hours);
  for (const r of requests) {
    const single = r.start === r.end; const b = at(r.user_id, r.type);
    for (const day of daysOf(r.start > from ? r.start : from, r.end < to ? r.end : to)) if (single || isBusinessDay(day, calendar)) { const h = single && r.hours ? Number(r.hours) : s.day_hours; if (day <= today) b.used += h; else b.scheduled += h; }
  }
  for (const list of out.values()) for (const b of list) b.left = b.allowed === null ? null : b.allowed - b.used - b.scheduled;
  return out;
}
export async function balances(ctx: Ctx, year?: number) {
  const y = year ?? Number(agencyToday(ctx).slice(0, 4)); const team = editor(ctx) ? (await staffRows(ctx.agency.id)).filter((p) => p.status === 'active') : (await teamOf(ctx)).filter((t) => t.user_id !== ctx.user.id && t.status === 'active');
  const all = await balancesFor(ctx, [...new Set([ctx.user.id, ...team.map((t) => t.user_id)])], y);
  return { year: y, can_edit: editor(ctx), mine: all.get(ctx.user.id)!, team: team.map((t) => ({ user_id: t.user_id, name: t.name, balances: all.get(t.user_id)! })) };
}
/** Sets one type of time off for one or more people. An empty amount takes the allowance away. */
export async function saveAllowance(ctx: Ctx, input: { user_ids: string[]; type: string; year: number; hours: number | null }): Promise<void> {
  if (!editor(ctx)) throw forbidden('Your role does not allow you to change time off balances.');
  const type = (await picklistOptions(ctx.agency.id, 'time_off_type')).find((o) => o.value === input.type); if (!type) throw badRequest('Type is required.');
  const staff = new Map((await staffRows(ctx.agency.id)).map((p) => [p.user_id, p.name])); if (input.user_ids.some((id) => !staff.has(id))) throw badRequest('Choose staff of this agency.');
  for (const id of input.user_ids) {
    const [old] = await query<{ hours: string }>(`select hours from time_off_allowance where agency_id = $1 and user_id = $2 and type = $3 and year = $4`, [ctx.agency.id, id, input.type, input.year]); const before = old ? Number(old.hours) : null; if (before === input.hours) continue;
    if (input.hours === null) await query(`delete from time_off_allowance where agency_id = $1 and user_id = $2 and type = $3 and year = $4`, [ctx.agency.id, id, input.type, input.year]);
    else await query(`insert into time_off_allowance (agency_id, user_id, type, year, hours, updated_by, updated_at) values ($1,$2,$3,$4,$5,$6,$7) on conflict (agency_id, user_id, type, year) do update set hours = excluded.hours, updated_by = excluded.updated_by, updated_at = excluded.updated_at`, [ctx.agency.id, id, input.type, input.year, input.hours, ctx.user.id, now()]);
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'update', object: 'time_off_request', recordId: null, recordLabel: staff.get(id), summary: `${type.label} allowance for ${input.year} changed`, changes: { hours: { from: before, to: input.hours } }, ip: ctx.ip, userAgent: ctx.userAgent });
  }
}
