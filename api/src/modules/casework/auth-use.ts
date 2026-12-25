// Where an authorization stands and what happened outside one. Units come from the charges, never from a typed count. A service
// with no authorization gets a flag that only a person clears. Precedent: the authorization worklists of athenahealth and Waystar
// (state, days left, units left, next action in one row) and the research rules for retroactive approval.
import { publish } from '../developer/events.js';
import { titleFor } from '../scheduling/access.js';
import { isEcmSql } from './program-rules.js';
import { z } from 'zod';
import { query } from '../../db/client.js';
import { inAgency, openTags } from '../../db/scope.js';
import { addDays, agencyToday, dayIn } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { assertCan } from '../../lib/context.js';
import { badRequest, ifMissing, logFailure } from '../../lib/errors.js';
import { count } from '../../lib/words.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { getRecord, listRecords, updateRecord } from '../../platform/engine.js';
import type { RecordRow } from '../../platform/types.js';
import { createTask, closeTask, supervisorOf, sysCreate, sysUpdate } from '../clinical/common.js';
import { takesOverSql } from './standing.js';
import { notify, systemCtx } from '../workflow/store.js';

const day = (v: unknown): string | null => (v ? (v instanceof Date ? v.toISOString() : String(v)).slice(0, 10) : null);
const num = (v: unknown): number | null => (v === null || v === undefined || v === '' ? null : Number(v));
const uniq = <T,>(list: T[]) => [...new Set(list)];
export const FLAG = 'auth_flag';

// ----- Where an authorization stands -----
export type AuthState = 'draft' | 'proposed' | 'waiting' | 'more_info' | 'future' | 'active' | 'low_units' | 'ending' | 'used_up' | 'lapsed' | 'expired' | 'denied' | 'cancelled';
export interface StateFacts { status: string; start: string | null; end: string | null; approved: number | null; used: number; renewalSent: boolean; renewed: boolean }
/** The state people work from. The stored status stays "approved" after the period ends, because services inside the period stay covered. */
export function authState(f: StateFacts, today: string, warn: { percent: number; days: number }): AuthState {
  if (f.status === 'submitted') return 'waiting'; if (f.status === 'pended') return 'more_info'; if (!['approved', 'partial'].includes(f.status)) return f.status as AuthState;
  if (f.end && f.end < today) return f.renewalSent ? 'lapsed' : 'expired';
  if (f.approved !== null && f.used >= f.approved) return 'used_up';
  if (f.start && f.start > today) return 'future';
  if (f.approved !== null && f.approved > 0 && (f.used / f.approved) * 100 >= warn.percent) return 'low_units';
  if (f.end && !f.renewed && f.end <= addDays(today, warn.days)) return 'ending';
  return 'active';
}
/** The day the units run out at the pace so far. Null when nothing was used yet or no units were stated. */
export function runsOut(approved: number | null, used: number, start: string | null, today: string): string | null {
  if (approved === null || used <= 0 || !start || start >= today) return null; if (used >= approved) return today;
  const days = Math.max(1, Math.round((Date.parse(today) - Date.parse(start)) / 86_400_000)); return addDays(today, Math.ceil((approved - used) / (used / days)));
}
/** The plan's number looks wrong for its kind. A warning only: the format comes from the plan's public guide. */
export function numberWarning(payerName: string, type: string, number: string): string | null {
  if (!/cencal/i.test(payerName) || !number.trim()) return null; const letter = type === 'outreach' ? 'A' : 'W';
  return new RegExp(`^${letter}\\d{7}$`, 'i').test(number.trim()) ? null : `CenCal Health numbers for ${type === 'outreach' ? 'outreach' : 'services'} are usually ${letter} and seven digits. Check the number on the plan’s notice. (From the plan’s public guide, not confirmed.)`;
}

export interface AuthSettings { unitPercent: number; alertDays: number[] }
export const authSettings = (agency: { settings: Record<string, unknown> }): AuthSettings => {
  const raw = (agency.settings.casework ?? {}) as { authorizationAlertDays?: unknown; authorizationUnitPercent?: unknown }; const days = Array.isArray(raw.authorizationAlertDays) ? raw.authorizationAlertDays.map(Number).filter((n) => Number.isInteger(n) && n > 0 && n <= 180) : []; const p = Number(raw.authorizationUnitPercent);
  return { unitPercent: Number.isInteger(p) && p >= 50 && p <= 100 ? p : 80, alertDays: (days.length ? days : [30, 14, 7]).sort((a, b) => b - a) };
};

interface Row extends RecordRow { payer_name?: string }
/** Everything one authorization shows: units approved, used, booked and left, days left, and the services and visits behind them. */
export async function authUse(ctx: Ctx, id: string) {
  assertCan(ctx, 'authorization.view'); const a = await getRecord(ctx, 'authorization', id); const today = agencyToday(ctx); const s = authSettings(ctx.agency); const seesCharges = ctx.can('service_line.view');
  const { authorizationRoom } = await import('../scheduling/events.js'); const approved = num(a.units_authorized); const used = Number(a.units_used ?? 0); const start = day(a.start_date); const end = day(a.end_date);
  const room = approved === null ? null : await authorizationRoom(ctx, id, { serviceCode: (a.service_code as string | null) ?? null, minutes: 60, excludeIds: [] }); const booked = room?.units_left === null || room === null || approved === null ? null : Math.max(0, approved - used - room.units_left);
  const [others, services, visits, flags] = await Promise.all([
    query<{ id: string; number: string; status: string; start: string | null; end: string | null; type: string | null; service_code: string | null }>(`select id, number, status, to_char(start_date, 'YYYY-MM-DD') as start, to_char(end_date, 'YYYY-MM-DD') as "end", type, service_code from o_authorization where agency_id = $1 and member_id = $2 and payer_id = $3 and id <> $4 and deleted_at is null`, [ctx.agency.id, a.member_id, a.payer_id, id]),
    seesCharges ? query<{ id: string; number: string; on: string; units: number; status: string }>(`select id, number, to_char(service_date, 'YYYY-MM-DD') as "on", units::float as units, status from o_service_line where agency_id = $1 and authorization_id = $2 and deleted_at is null and coalesce(auth_counted, false) and status <> 'non_billable' order by service_date desc limit 200`, [ctx.agency.id, id]) : [],
    openTags('billing', () => query<{ id: string; at: string; title: string; status: string; kind: string; member_id: string | null; sensitive_tags: string[] | null }>(`select id, start_at as at, title, status, kind, member_id, sensitive_tags from o_calendar_event where agency_id = $1 and authorization_id = $2 and deleted_at is null and start_at >= $3 and coalesce(status, '') not in ('cancelled', 'no_show') order by start_at limit 100`, [ctx.agency.id, id, now()])),
    couldCover(ctx, a),
  ]);
  const sameKind = others.filter((o) => ['approved', 'partial'].includes(o.status) && (o.type === 'outreach') === (a.type === 'outreach')); const isApproved = ['approved', 'partial'].includes(String(a.status));
  const overlaps = isApproved ? sameKind.filter((o) => (o.service_code ?? null) === (a.service_code ?? null) && (o.start ?? '0000') <= (end ?? '9999') && (start ?? '0000') <= (o.end ?? '9999')) : [];
  const [payer] = await query<{ name: string }>(`select name from o_payer where id = $1 and agency_id = $2`, [a.payer_id, ctx.agency.id]);
  const [next] = await query<{ sent: boolean; approved: boolean }>(`select ${takesOverSql('a', ['submitted', 'pended'])} as sent, ${takesOverSql('a')} as approved from o_authorization a where a.id = $1 and a.agency_id = $2`, [id, ctx.agency.id]);
  const state = authState({ status: String(a.status), start, end, approved, used, renewalSent: next?.sent ?? false, renewed: next?.approved ?? false }, today, { percent: s.unitPercent, days: s.alertDays[0]! });
  return {
    id, state, units: { approved, used, booked, left: approved === null ? null : Math.max(0, approved - used - (booked ?? 0)), type: a.unit_type ?? null }, days_left: end ? Math.round((Date.parse(end) - Date.parse(today)) / 86_400_000) : null, runs_out: runsOut(approved, used, start, today),
    overlaps: overlaps.map((o) => ({ id: o.id, number: o.number })), number_warning: a.plan_reference ? numberWarning(payer?.name ?? '', String(a.type ?? ''), String(a.plan_reference)) : null, coverage_ended_on: day(a.coverage_ended_on),
    services, visits: visits.map((v) => ({ id: v.id, at: v.at, title: titleFor(v), status: v.status })), flags: isApproved ? flags : [], ecm: a.episode_id ? (await query(`select 1 from o_episode e join o_program p on p.id = e.program_id where e.id = $1 and ${isEcmSql('p')}`, [a.episode_id])).length > 0 : false, limits: { day: num(a.max_per_day), week: num(a.max_per_week), month: num(a.max_per_month), amount: num(a.amount_authorized) }, may_edit: ctx.can('authorization.edit'), can_link: ctx.can('authorization.link'),
  };
}

// ----- Services outside an authorization -----
/** The billing check found no authorization for a signed service: one open flag per charge, for a person to settle. */
export async function flagOutside(ctx: Ctx, line: Record<string, unknown>, why: 'none' | 'dates' | 'units' | 'pending'): Promise<void> {
  const id = String(line.id); const [had] = await query<{ id: string; state: string; why: string }>(`select id, state, why from o_auth_flag where agency_id = $1 and service_line_id = $2 and deleted_at is null order by created_at desc limit 1`, [ctx.agency.id, id]);
  if (had && had.state === 'open') { if (had.why !== why) await sysUpdate(ctx, FLAG, had.id, { why }); return; }
  if (had?.state === 'cleared') return;
  const [episode] = line.episode_id ? await query<{ care_manager_id: string | null }>(`select care_manager_id from o_episode where id = $1 and agency_id = $2`, [line.episode_id, ctx.agency.id]) : [];
  // The work stays as it is and the charge is held: a person gets the authorization or decides (TASK-202).
  await createTask(ctx, { subject: 'Get an authorization for a service given without one', member_id: String(line.member_id), ...(line.episode_id ? { episode_id: String(line.episode_id) } : {}), ...(episode?.care_manager_id ? { assignee_id: episode.care_manager_id } : {}), source: 'authorization', source_key: `authflag:${id}:open` })
    .catch(logFailure('Task for a service without an authorization'));
  await sysCreate(ctx, FLAG, { service_line_id: id, note_id: line.note_id ?? null, member_id: line.member_id, payer_id: line.payer_id, episode_id: line.episode_id ?? null, service_date: day(line.service_date), state: 'open', why, found_on: agencyToday(ctx) });
}
/** The charge no longer needs an authorization, or was voided: nothing is left to settle. */
export async function dropFlag(ctx: Ctx, lineId: string, reason: string): Promise<void> {
  await closeTask(ctx, `authflag:${lineId}:open`).catch(logFailure('Closing the task of a service without an authorization'));
  for (const f of await query<{ id: string }>(`select id from o_auth_flag where agency_id = $1 and service_line_id = $2 and deleted_at is null and state = 'open'`, [ctx.agency.id, lineId])) await sysUpdate(ctx, FLAG, f.id, { state: 'cleared', cleared_on: agencyToday(ctx), cleared_by: ctx.user.id.startsWith('system') ? null : ctx.user.id, reason }, reason);
}
/** Whether a service flagged earlier still waits for a person to link it. A later approval alone does not clear it. */
export async function openFlagFor(ctx: Ctx, lineId: string): Promise<{ id: string } | null> { const [f] = await query<{ id: string }>(`select id from o_auth_flag where agency_id = $1 and service_line_id = $2 and deleted_at is null and state = 'open' limit 1`, [ctx.agency.id, lineId]); return f ?? null; }

/** Open flags whose service falls inside an approved authorization. */
async function couldCover(ctx: Ctx, a: RecordRow) {
  return query<{ id: string; on: string; charge: string; code: string | null; units: number; outreach: boolean }>(
    `select f.id, to_char(f.service_date, 'YYYY-MM-DD') as "on", l.number as charge, l.service_code as code, l.units::float as units, coalesce(l.is_outreach, false) as outreach from o_auth_flag f join o_service_line l on l.id = f.service_line_id
      where f.agency_id = $1 and f.member_id = $2 and f.payer_id = $3 and f.deleted_at is null and f.state = 'open' and ($4::date is null or f.service_date >= $4::date) and ($5::date is null or f.service_date <= $5::date) and ($6::text is null or l.service_code = $6) and coalesce(l.is_outreach, false) = $7 order by f.service_date`,
    [ctx.agency.id, a.member_id, a.payer_id, day(a.start_date), day(a.end_date), (a.service_code as string | null) ?? null, a.type === 'outreach']);
}

defineAction({
  name: 'link_services_to_authorization', title: 'Link services to an authorization', effect: 'change', permission: ['authorization.link'], description: 'Links services that were given without an authorization to an approved one that covers them. Their charges are checked again.',
  input: z.object({ authorization_id: z.uuid().describe('The approved authorization.'), flag_ids: z.array(z.uuid()).min(1, 'Choose at least one service.').max(200).describe('The open flags of the services to link.') }),
  run: (ctx, i) => linkServices(ctx, i.authorization_id, i.flag_ids),
});
async function linkServices(ctx: Ctx, authorizationId: string, flagIds: string[]): Promise<{ linked: number }> {
  const a = await getRecord(ctx, 'authorization', authorizationId); if (!['approved', 'partial'].includes(String(a.status))) throw fieldError('authorization_id', 'Choose an approved authorization.');
  const fits = new Map((await couldCover(ctx, a)).map((f) => [f.id, f])); const wrong = flagIds.filter((f) => !fits.has(f)); if (wrong.length) throw fieldError('flag_ids', `${count(wrong.length, 'service')} ${wrong.length === 1 ? 'is' : 'are'} not covered by this authorization. Reload the list.`);
  const left = num(a.units_authorized) === null ? Infinity : Number(a.units_authorized) - Number(a.units_used ?? 0); const need = flagIds.reduce((n, f) => n + fits.get(f)!.units, 0); if (need > left) throw fieldError('flag_ids', `These services need ${count(need, 'unit')} and the authorization has ${Math.max(0, left)} left.`);
  const { recheckLine } = await import('../billing/lines.js'); const linked: string[] = [];
  for (const id of flagIds) {
    const f = await getRecord(ctx, FLAG, id, { system: true }); await sysUpdate(ctx, FLAG, id, { state: 'linked', authorization_id: a.id, cleared_on: agencyToday(ctx), cleared_by: ctx.user.id, reason: `Covered by ${String(a.number)}` }, `Linked to ${String(a.number)}`);
    await sysUpdate(ctx, 'service_line', String(f.service_line_id), { authorization_id: a.id }, `Linked to authorization ${String(a.number)}`); await recheckLine(ctx, String(f.service_line_id)); linked.push(id);
  }
  return { linked: linked.length };
}
defineAction({
  name: 'link_charge_authorizations', title: 'Link charges to their authorizations', effect: 'change', permission: ['authorization.link'], description: 'For charges held because an approved authorization still has to be linked: links each to the authorization of its member that covers its date and code, and checks it again.',
  input: z.object({ charge_ids: z.array(z.uuid()).min(1, 'Choose at least one charge.').max(200).describe('The held charges.') }),
  run: async (ctx, i) => {
    const flags = await query<{ id: string; member_id: string; payer_id: string }>(`select f.id, f.member_id, l.payer_id from o_auth_flag f join o_service_line l on l.id = f.service_line_id where f.agency_id = $1 and f.deleted_at is null and f.state = 'open' and f.service_line_id = any($2::uuid[])`, [ctx.agency.id, i.charge_ids]);
    const approved = flags.length ? await query<{ id: string }>(`select id from o_authorization where agency_id = $1 and deleted_at is null and status in ('approved', 'partial') and member_id = any($2::uuid[]) order by end_date`, [ctx.agency.id, [...new Set(flags.map((f) => f.member_id))]]) : [];
    let linked = 0; const open = new Set(flags.map((f) => f.id)); const why: string[] = [];
    for (const { id } of approved) {
      const a = await getRecord(ctx, 'authorization', id).catch(ifMissing(null)); if (!a) continue;
      const fit = (await couldCover(ctx, a)).filter((f) => open.has(f.id)); if (!fit.length) continue;
      // As many of them as the authorization still has units for, earliest first.
      let left = num(a.units_authorized) === null ? Infinity : Number(a.units_authorized) - Number(a.units_used ?? 0); const take: string[] = [];
      for (const f of fit) if (f.units <= left) { left -= f.units; take.push(f.id); } else why.push(`${String(a.number)} has no units left for some of them.`);
      if (take.length) { linked += (await linkServices(ctx, id, take)).linked; for (const f of take) open.delete(f); }
    }
    return { linked, left: i.charge_ids.length - linked, why: why[0] ?? (i.charge_ids.length > linked ? 'No approved authorization covers the date and code of the others.' : null) };
  },
});
defineAction({
  name: 'clear_outside_authorization', title: 'Clear an outside authorization flag', effect: 'change', permission: ['authorization.link', 'billing.release_held'], description: 'Clears the flag of a service that needs no authorization, with the plan’s rule or answer that says so. The charge is released from that hold.',
  input: z.object({ flag_id: z.uuid().describe('The open flag.'), basis: z.enum(['plan_rule', 'plan_answer', 'not_billed']).describe('Why no authorization is needed.'), reference: z.string().trim().min(3, 'Reference is required.').max(500).describe('The rule, or who at the plan said so and when.') }),
  run: async (ctx, i) => {
    const f = await getRecord(ctx, FLAG, i.flag_id); if (f.state !== 'open') throw badRequest('This flag is already settled.');
    await sysUpdate(ctx, FLAG, f.id, { state: 'cleared', basis: i.basis, reason: i.reference, cleared_on: agencyToday(ctx), cleared_by: ctx.user.id }, i.reference); const { recheckLine } = await import('../billing/lines.js'); await recheckLine(ctx, String(f.service_line_id)); return { cleared: true };
  },
});

// ----- Streamlined period -----
/** The recorded arrangement that lets the agency start before the plan decides (ELIG-239, ELIG-240). */
export async function arrangementFor(ctx: Ctx, payerId: string, populations: string[], on: string): Promise<RecordRow | null> {
  const rows = await query<RecordRow>(`select * from o_streamlined_arrangement where agency_id = $1 and payer_id = $2 and deleted_at is null and confirmed_on is not null and effective_from <= $3::date and (effective_to is null or effective_to >= $3::date)`, [ctx.agency.id, payerId, on]);
  return rows.find((r) => { const p = (r.populations as string[] | null) ?? []; return !p.length || p.some((x) => populations.includes(x)); }) ?? null;
}

// ----- The worklist -----
export async function authWorklist(ctx: Ctx, options: { mine?: boolean } = {}) {
  assertCan(ctx, 'authorization.view'); const today = agencyToday(ctx); const s = authSettings(ctx.agency);
  const { records } = await listRecords(ctx, 'authorization', { sort: [{ field: 'end_date', dir: 'asc' }], pageSize: 2000 });
  const extra = new Map((await query<{ id: string; owner: string | null; name: string | null; renewal: boolean; renewed: boolean; closed: boolean }>(
    `select a.id, coalesce(e.care_manager_id, a.owner_id) as owner, u.name, coalesce(e.stage, '') = 'closed' as closed,
            ${takesOverSql('a', ['submitted', 'pended'])} as renewal,
            ${takesOverSql('a')} as renewed
       from o_authorization a left join o_episode e on e.id = a.episode_id left join "user" u on u.id = coalesce(e.care_manager_id, a.owner_id) where a.agency_id = $1 and a.deleted_at is null`, [ctx.agency.id])).map((r) => [r.id, r]));
  const rows = (records as Row[]).map((a) => {
    const x = extra.get(a.id); const approved = num(a.units_authorized); const used = Number(a.units_used ?? 0); const end = day(a.end_date);
    const state = authState({ status: String(a.status), start: day(a.start_date), end, approved, used, renewalSent: x?.renewal ?? false, renewed: x?.renewed ?? false }, today, { percent: s.unitPercent, days: s.alertDays[0]! });
    return { id: a.id, number: a.number, member_id: a.member_id, member: (a._labels as Record<string, string> | undefined)?.member_id ?? '', payer: (a._labels as Record<string, string> | undefined)?.payer_id ?? '', type: a.type, status: a.status, state, reference: a.plan_reference ?? null, start: day(a.start_date), end, approved, used, days_left: end ? Math.round((Date.parse(end) - Date.parse(today)) / 86_400_000) : null, due: day(a.status === 'pended' ? a.info_due : a.decision_due), owner_id: x?.owner ?? null, owner: x?.name ?? null, closed: x?.closed ?? false, renewed: x?.renewed ?? false, coverage_ended_on: day(a.coverage_ended_on), imported: a.imported_unverified === true };
  }).filter((r) => !options.mine || r.owner_id === ctx.user.id);
  // The use of each approved authorization: what is booked for later, what is left, and when the units run out at the pace so far (ELIG-205).
  const { authorizationRoom } = await import('../scheduling/events.js');
  for (const r of rows as Array<typeof rows[number] & { booked?: number | null; left?: number | null; runs_out?: string | null }>) {
    if (r.approved === null || !['approved', 'partial'].includes(String(r.status)) || r.closed || (r.end !== null && r.end < today)) continue;
    const room = await authorizationRoom(ctx, r.id, { serviceCode: null, minutes: 60, excludeIds: [] });
    r.booked = room?.units_left === null || !room ? null : Math.max(0, r.approved - r.used - room.units_left!);
    r.left = Math.max(0, r.approved - r.used - (r.booked ?? 0)); r.runs_out = runsOut(r.approved, r.used, r.start, today);
  }
  const flags = (await listRecords(ctx, FLAG, { filters: [{ field: 'state', op: 'eq', value: 'open' }], sort: [{ field: 'service_date', dir: 'asc' }], pageSize: 1000 })).records; const owners = new Map((await query<{ id: string; owner: string | null; name: string | null; charge: string }>(`select f.id, e.care_manager_id as owner, u.name, l.number as charge from o_auth_flag f join o_service_line l on l.id = f.service_line_id left join o_episode e on e.id = f.episode_id left join "user" u on u.id = e.care_manager_id where f.agency_id = $1 and f.state = 'open'`, [ctx.agency.id])).map((r) => [r.id, r]));
  const outside = flags.map((f) => { const o = owners.get(f.id); return { id: f.id, member_id: f.member_id, member: (f._labels as Record<string, string> | undefined)?.member_id ?? '', payer: (f._labels as Record<string, string> | undefined)?.payer_id ?? '', on: day(f.service_date), age: Math.round((Date.parse(today) - Date.parse(day(f.service_date)!)) / 86_400_000), why: f.why, line_id: f.service_line_id, note_id: f.note_id ?? null, charge: o?.charge ?? '', owner_id: o?.owner ?? null, owner: o?.name ?? null }; }).filter((r) => !options.mine || r.owner_id === ctx.user.id);
  return { rows, outside, today, settings: s, can_clear: ctx.can('authorization.link') && ctx.can('billing.release_held') };
}

// ----- What the daily job does -----
/** Units reaching the agency's threshold: the care manager, the supervisor and billing hear once, and a renewal task is made. */
export async function flagUnits(): Promise<number> {
  let told = 0;
  const rows = await query<{ id: string; agency_id: string; number: string; member_id: string; episode_id: string | null; approved: number; used: number; alert_percent: number | null; alert_left: number | null; owner: string | null; payer_id: string | null; program_id: string | null; settings: Record<string, unknown>; timezone: string | null }>(
    `select a.id, a.payer_id, e.program_id, a.agency_id, a.number, a.member_id, a.episode_id, a.units_authorized::float as approved, coalesce(a.units_used, 0)::float as used, a.alert_percent::int as alert_percent, a.alert_units_left::float as alert_left, coalesce(e.care_manager_id, a.owner_id) as owner, g.settings, g.timezone from o_authorization a join agency g on g.id = a.agency_id left join o_episode e on e.id = a.episode_id
      where a.deleted_at is null and a.status in ('approved', 'partial') and a.units_authorized > 0 and a.units_alerted_on is null and coalesce(e.stage, '') <> 'closed' and (a.end_date is null or a.end_date >= agency_day(a.agency_id, $1::timestamptz))`, [now()]);
  for (const a of rows) await inAgency(a.agency_id, async () => {
    const s = authSettings({ settings: a.settings ?? {} }); const percent = Math.round((a.used / a.approved) * 100); const own = a.alert_left !== null ? a.approved - a.used <= a.alert_left : a.alert_percent !== null ? percent >= a.alert_percent : percent >= s.unitPercent; if (!own) return;
    const ctx = await systemCtx(a.agency_id); const supervisor = a.owner ? await supervisorOf(ctx, a.owner, a.episode_id) : null; const { billingPeople } = await import('../billing/payer-rules.js'); const billing = await billingPeople(ctx, { payerId: a.payer_id, programId: a.program_id });
    await sysUpdate(ctx, 'authorization', a.id, { units_alerted_on: dayIn(a.timezone, now()) }, `${percent}% of the units are used`); await publish(a.agency_id, 'authorization.alert_sent', { object: 'authorization', id: a.id });
    for (const id of uniq([a.owner, supervisor, ...billing].filter((x): x is string => Boolean(x)))) await notify(a.agency_id, id, { title: `Authorization ${a.number}: ${count(a.approved - a.used, 'unit')} left of ${a.approved}`, body: 'Ask the plan for more units, or start the renewal.', link: `/o/authorization/${a.id}`, kind: 'action' });
    if (a.owner) await createTask(ctx, { subject: `Ask the plan for more units on ${a.number}`, assignee_id: a.owner, member_id: a.member_id, episode_id: a.episode_id, due_date: addDays(dayIn(a.timezone, now()), 3), priority: 'high', source: 'Authorization', source_key: `authorization:${a.id}:units` });
    told += 1;
  });
  return told;
}
/** One renewal task at the first reminder, due by the payer's own lead time before the period ends (ELIG-208, ELIG-209). */
export async function renewalTask(agencyId: string, a: { id: string; number: string; member_id: string; end_date: string; owner: string | null; today: string }): Promise<void> {
  if (!a.owner) return; const ctx = await systemCtx(agencyId); const [r] = await query<{ lead: number | null; episode_id: string | null; backup: string | null }>(`select p.renewal_lead_days::int as lead, a.episode_id, e.backup_care_manager_id as backup from o_authorization a join o_payer p on p.id = a.payer_id left join o_episode e on e.id = a.episode_id where a.id = $1`, [a.id]);
  const due = addDays(a.end_date, -(r?.lead ?? 10)); const task = await createTask(ctx, { subject: `Send the renewal of ${a.number} to the plan`, assignee_id: a.owner, member_id: a.member_id, episode_id: r?.episode_id ?? null, due_date: due, priority: 'high', source: 'Authorization', source_key: `authorization:${a.id}:renew`, description: `It ends on ${a.end_date.slice(5, 7)}/${a.end_date.slice(8, 10)}/${a.end_date.slice(0, 4)}. The plan wants a renewal ${count(r?.lead ?? 10, 'day')} before that.` });
  if (r?.backup) await updateRecord(ctx, 'task', task.id, { watcher_ids: uniq([...((task.watcher_ids as string[] | null) ?? []), r.backup]) }, { system: true }).catch(logFailure('Adding the backup to an authorization task'));
}
export const endRenewalTask = (ctx: Ctx, authorizationId: string) => closeTask(ctx, `authorization:${authorizationId}:renew`);
