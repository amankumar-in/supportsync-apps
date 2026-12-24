// Time card settings, kept with the other agency settings, and the facts about each person on the clock: whether they use it,
// whether they are exempt from overtime, their number in the payroll system, and written meal waivers on file.
import { query } from '../../db/client.js';
import { agencyToday } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, forbidden } from '../../lib/errors.js';
import { audit } from '../../platform/audit.js';
import { DEFAULTS, settingsProblem, type TimeSettings } from './rules.js';

/** What the agency confirms against its own source or counsel before relying on it. */
export const CONFIRMABLE: Record<string, string> = { overtime: 'Overtime rule', meals: 'Meal period rule', mileage: 'Mileage rate' };
export const resolveTime = (settings: unknown): TimeSettings => ({ ...DEFAULTS, ...(((settings as { time?: Partial<TimeSettings> } | null)?.time) ?? {}) });
export async function timeSettings(agencyId: string): Promise<TimeSettings> {
  const [row] = await query<{ settings: unknown }>(`select settings from agency where id = $1`, [agencyId]);
  return resolveTime(row?.settings);
}
export interface PersonSetup { user_id: string; clock: boolean; exempt: boolean; payroll_id: string | null; waiver_first_on: string | null; waiver_second_on: string | null }
const admin = (ctx: Ctx) => { if (!ctx.can('time.manage')) throw forbidden('Your role does not allow you to change time card settings.'); };

export async function saveTimeSettings(ctx: Ctx, patch: Partial<TimeSettings> & { confirm?: { key: string; source: string } }): Promise<TimeSettings> {
  admin(ctx);
  const { confirm, ...values } = patch; const before = await timeSettings(ctx.agency.id); const next = { ...before, ...values, confirmed: { ...before.confirmed } };
  // A changed value has not been checked against a source, so its confirmation goes.
  for (const key of Object.keys(values) as Array<keyof TimeSettings>) if (JSON.stringify(before[key]) !== JSON.stringify(next[key])) delete next.confirmed[key];
  if (confirm) { if (!(confirm.key in CONFIRMABLE)) throw badRequest('That setting cannot be confirmed.'); next.confirmed[confirm.key] = { by: ctx.user.id, by_name: ctx.user.name, at: now().toISOString(), source: confirm.source.trim() }; }
  next.mileage = [...next.mileage].sort((a, b) => b.from.localeCompare(a.from));
  const problem = settingsProblem(next); if (problem) throw badRequest(problem);
  if (before.on && !next.on) { const [open] = await query<{ n: number }>(`select count(*)::int as n from o_time_entry where agency_id = $1 and status = 'open' and deleted_at is null`, [ctx.agency.id]); if (open!.n) throw badRequest('Staff are clocked in. Turn the time clock off after everyone clocks out.'); }
  await query(`update agency set settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{time}', $2::jsonb) where id = $1`, [ctx.agency.id, JSON.stringify(next)]);
  const changes = Object.fromEntries((Object.keys(next) as Array<keyof TimeSettings>).filter((k) => JSON.stringify(next[k]) !== JSON.stringify(before[k])).map((k) => [k, { from: before[k], to: next[k] }]));
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'update', object: 'agency', recordId: ctx.agency.id, summary: next.on !== before.on ? `Time clock turned ${next.on ? 'on' : 'off'}` : 'Time card settings changed', changes, ip: ctx.ip, userAgent: ctx.userAgent });
  return next;
}

const COLUMNS = `user_id, clock, exempt, payroll_id, waiver_first_on::text as waiver_first_on, waiver_second_on::text as waiver_second_on`;
export async function setupOf(agencyId: string, userIds: string[]): Promise<Map<string, PersonSetup>> {
  const rows = userIds.length ? await query<PersonSetup & Record<string, unknown>>(`select ${COLUMNS} from time_person where agency_id = $1 and user_id = any($2::text[])`, [agencyId, userIds]) : [];
  const found = new Map(rows.map((r) => [r.user_id, r as PersonSetup]));
  return new Map(userIds.map((id) => [id, found.get(id) ?? { user_id: id, clock: false, exempt: false, payroll_id: null, waiver_first_on: null, waiver_second_on: null }]));
}
export interface StaffRow { user_id: string; name: string; status: string; supervisor_id: string | null; site_id: string | null; title: string | null }
export const staffRows = (agencyId: string) => query<StaffRow & Record<string, unknown>>(
  `select m.user_id, u.name, m.status, p.supervisor_id, p.site_id, p.job_title as title from membership m join "user" u on u.id = m.user_id left join o_staff_profile p on p.agency_id = m.agency_id and p.user_id = m.user_id and p.deleted_at is null
    where m.agency_id = $1 and u.email not like '%@system.supportsync.invalid' order by u.name`, [agencyId]);

export async function savePeople(ctx: Ctx, userIds: string[], patch: Partial<Omit<PersonSetup, 'user_id'>>): Promise<void> {
  admin(ctx);
  const staff = new Map((await staffRows(ctx.agency.id)).map((s) => [s.user_id, s])); const before = await setupOf(ctx.agency.id, userIds); const today = agencyToday(ctx);
  if (userIds.some((id) => !staff.has(id))) throw badRequest('Choose staff of this agency.');
  if (patch.payroll_id && userIds.length > 1) throw badRequest('Each payroll ID can belong to only one person.');
  if (patch.payroll_id) { const [taken] = await query(`select 1 from time_person where agency_id = $1 and lower(payroll_id) = lower($2) and user_id <> $3`, [ctx.agency.id, patch.payroll_id, userIds[0]]); if (taken) throw badRequest('Another staff member has this payroll ID.'); }
  for (const date of [patch.waiver_first_on, patch.waiver_second_on]) if (date && date > today) throw badRequest('A waiver date cannot be in the future.');
  if (patch.clock === false) { const [open] = await query(`select 1 from o_time_entry where agency_id = $1 and user_id = any($2::text[]) and status = 'open' and deleted_at is null`, [ctx.agency.id, userIds]); if (open) throw badRequest('This person is clocked in. Turn the time clock off after they clock out.'); }
  for (const id of userIds) {
    const old = before.get(id)!; const next = { ...old, ...patch };
    await query(`insert into time_person (agency_id, user_id, clock, exempt, payroll_id, waiver_first_on, waiver_second_on, updated_by, updated_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)
      on conflict (agency_id, user_id) do update set clock = excluded.clock, exempt = excluded.exempt, payroll_id = excluded.payroll_id, waiver_first_on = excluded.waiver_first_on, waiver_second_on = excluded.waiver_second_on, updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
    [ctx.agency.id, id, next.clock, next.exempt, next.payroll_id || null, next.waiver_first_on, next.waiver_second_on, ctx.user.id, now()]);
    const changes = Object.fromEntries((Object.keys(patch) as Array<keyof typeof patch>).filter((k) => old[k] !== next[k]).map((k) => [k, { from: old[k], to: next[k] }]));
    if (Object.keys(changes).length) await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'update', object: 'staff_profile', recordId: null, recordLabel: staff.get(id)!.name, summary: 'Time clock setup changed', changes, ip: ctx.ip, userAgent: ctx.userAgent });
  }
}

/** Who may work on a person's time: time managers, and the person's supervisor. Never the person. */
export async function mayApprove(ctx: Ctx, userId: string): Promise<boolean> {
  if (userId === ctx.user.id) return false;
  if (ctx.can('time.manage')) return true;
  return (await query(`select 1 from staff_account where agency_id = $1 and user_id = $2 and supervisor_user_id = $3`, [ctx.agency.id, userId, ctx.user.id])).length > 0;
}
/** Who decides about this person's time: their supervisor when active, else the first person with the permission. */
export async function approverFor(agencyId: string, userId: string): Promise<string | null> {
  const [row] = await query<{ id: string }>(
    `select m.user_id as id from membership m join role r on r.id = m.role_id left join staff_account s on s.agency_id = m.agency_id and s.user_id = $2
      where m.agency_id = $1 and m.status = 'active' and m.user_id <> $2 and (m.user_id = s.supervisor_user_id or 'time.manage' = any(held_permissions(m.agency_id, m.user_id))) order by (m.user_id = s.supervisor_user_id) desc nulls last, m.created_at limit 1`, [agencyId, userId]);
  return row?.id ?? null;
}
/** The people whose time this person may open besides their own. */
export async function teamOf(ctx: Ctx): Promise<StaffRow[]> {
  const staff = await staffRows(ctx.agency.id);
  return ctx.can('time.manage') ? staff : staff.filter((s) => s.supervisor_id === ctx.user.id);
}
export async function assertMaySee(ctx: Ctx, userId: string): Promise<void> { if (userId !== ctx.user.id && !(await mayApprove(ctx, userId))) throw forbidden('You can open your own time card and those of staff you supervise.'); }
