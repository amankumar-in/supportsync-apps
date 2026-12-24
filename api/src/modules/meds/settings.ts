// Medication and order settings, kept with the other agency settings. Giving medications stays off until an administrator
// names the programs and enters the agency's own time limits (CLIN-238). Orders for labs and services do not need it.
import { query } from '../../db/client.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, forbidden } from '../../lib/errors.js';
import { audit } from '../../platform/audit.js';
import { DEFAULTS, settingsProblem, type MedSettings } from './rules.js';

export const resolveMeds = (settings: unknown): MedSettings => ({ ...DEFAULTS, ...(((settings as { meds?: Partial<MedSettings> } | null)?.meds) ?? {}) });
export async function medSettings(agencyId: string): Promise<MedSettings> {
  const [row] = await query<{ settings: unknown }>(`select settings from agency where id = $1`, [agencyId]);
  return resolveMeds(row?.settings);
}
export async function assertMedsOn(ctx: Ctx, programId?: unknown): Promise<MedSettings> {
  const s = await medSettings(ctx.agency.id);
  if (!s.on) throw badRequest('Medication administration is off for this agency. An administrator turns it on in Admin.');
  if (programId && !s.programs.includes(String(programId))) throw badRequest('This program does not give medications. An administrator adds it in Admin.');
  return s;
}
export async function saveMeds(ctx: Ctx, patch: Partial<MedSettings>): Promise<MedSettings> {
  if (!ctx.can('setup.agency')) throw forbidden('Only an administrator can change medication settings.');
  const before = await medSettings(ctx.agency.id); const next = { ...before, ...patch };
  const problem = settingsProblem(next); if (problem) throw badRequest(problem);
  if (next.programs.length) { const found = await query(`select 1 from o_program where agency_id = $1 and id = any($2::uuid[]) and deleted_at is null`, [ctx.agency.id, next.programs]); if (found.length !== new Set(next.programs).size) throw badRequest('Choose programs of this agency.'); }
  const holds = async (id: string | null, permission: string, label: string) => { if (id && !(await query(`select 1 from membership m join role r on r.id = m.role_id where m.agency_id = $1 and m.user_id = $2 and m.status = 'active' and $3 = any(held_permissions(m.agency_id, m.user_id))`, [ctx.agency.id, id, permission])).length) throw badRequest(`${label}: this person’s role does not allow it.`); };
  if (next.manager_id !== before.manager_id) await holds(next.manager_id, 'meds.manage', 'Medication manager');
  if (next.results_reviewer_id !== before.results_reviewer_id) await holds(next.results_reviewer_id, 'orders.sign', 'Results reviewer');
  if (before.on && !next.on) {
    const [open] = await query<{ n: number }>(`select count(*)::int as n from o_med_order where agency_id = $1 and deleted_at is null and status in ('unsigned','unchecked','active','held')`, [ctx.agency.id]);
    if (open!.n) throw badRequest('Stop or complete every open medication order before you turn this off.');
  }
  await query(`update agency set settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{meds}', $2::jsonb) where id = $1`, [ctx.agency.id, JSON.stringify(next)]);
  const changes = Object.fromEntries((Object.keys(next) as Array<keyof MedSettings>).filter((k) => JSON.stringify(next[k]) !== JSON.stringify(before[k])).map((k) => [k, { from: before[k], to: next[k] }]));
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'update', object: 'agency', recordId: ctx.agency.id, summary: next.on !== before.on ? `Medication administration turned ${next.on ? 'on' : 'off'}` : 'Medication settings changed', changes, ip: ctx.ip, userAgent: ctx.userAgent });
  return next;
}
/** Who looks after medications: the person named in settings, else the first person whose role can, never the person excluded. */
export async function medManager(agencyId: string, not?: unknown): Promise<string | null> {
  const s = await medSettings(agencyId);
  const people = await query<{ user_id: string }>(`select m.user_id from membership m join role r on r.id = m.role_id where m.agency_id = $1 and m.status = 'active' and 'meds.manage' = any(held_permissions(m.agency_id, m.user_id)) order by (m.user_id = $2) desc, (coalesce(r.based_on, r.key) = 'nurse') desc, (coalesce(r.based_on, r.key) = 'supervisor') desc, m.created_at`, [agencyId, s.manager_id]);
  return people.find((p) => p.user_id !== not)?.user_id ?? null;
}
export const mayDo = async (agencyId: string, userId: string, permission: string) => (await query(`select 1 from membership m join role r on r.id = m.role_id where m.agency_id = $1 and m.user_id = $2 and m.status = 'active' and $3 = any(held_permissions(m.agency_id, m.user_id))`, [agencyId, userId, permission])).length > 0;
