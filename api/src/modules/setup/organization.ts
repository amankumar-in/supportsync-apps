// The agency's own facts, roles and teams in the setup history, and an earlier state put back. The pages and their routes are in routes/setup.ts.
import { query, transaction } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, fieldError, notFound } from '../../lib/errors.js';
import { audit } from '../../platform/audit.js';
import { NEVER_TRAINEE } from '../../platform/default-roles.js';
import { allPermissionKeys } from '../../platform/permissions.js';
import { type Branding, checkColor } from './brand.js';
import { recordSetupChange, registerSetupItem, type SetupSource, type SetupState } from '../../platform/setup-history.js';

type How = { source: SetupSource; note?: string | null };
const AGENCY = ['name', 'legal_name', 'npi', 'tax_id', 'timezone', 'phone', 'address', 'branding'] as const;
const profile = async (agencyId: string) => (await query<Record<string, unknown>>(`select ${AGENCY.join(', ')}, settings from agency where id = $1`, [agencyId]))[0]!;
/** Saves the parts that are given. `settings` holds only the settings that change. */
export async function applyAgency(ctx: Ctx, _item: string, state: SetupState, how: How): Promise<void> {
  if (!state) throw badRequest('The agency profile cannot be empty.'); const id = ctx.agency.id; const live = await profile(id); const parts = AGENCY.filter((k) => state[k] !== undefined); const settings = (state.settings ?? {}) as Record<string, unknown>; const all = live.settings as Record<string, unknown>;
  const color = (state.branding as Branding | undefined)?.primaryColor; if (color && color.toLowerCase() !== ((live.branding as Branding | null)?.primaryColor ?? '').toLowerCase()) { const c = checkColor(color); if (!c.passes) throw fieldError('color', `White text on ${color} is hard to read. The nearest color that works is ${c.nearest}.`); }
  const pick = (from: Record<string, unknown>, own: Record<string, unknown>) => ({ ...Object.fromEntries(parts.map((k) => [k, from[k] ?? null])), ...(Object.keys(settings).length ? { settings: Object.fromEntries(Object.keys(settings).map((k) => [k, own[k] ?? null])) } : {}) });
  await transaction(async (q) => {
    const value = (k: (typeof AGENCY)[number]) => (k === 'address' || k === 'branding' ? JSON.stringify(state[k] ?? (k === 'branding' ? {} : null)) : state[k]);
    await q(`update agency set ${parts.map((k, i) => `${k} = $${i + 4}, `).join('')}settings = settings || $2::jsonb, updated_at = $3 where id = $1`, [id, JSON.stringify(settings), now(), ...parts.map(value)]);
    await recordSetupChange(ctx, { kind: 'agency', item: 'profile', label: 'Agency profile', before: pick(live, all), after: pick(state, settings), ...how }, q);
  });
  await audit({ agencyId: id, userId: ctx.user.id, userName: ctx.user.name, action: 'setup', object: 'setup_change', summary: 'Changed the agency profile', ip: ctx.ip });
}
registerSetupItem({ kind: 'agency', label: 'Agency profile', permission: 'setup.agency', read: async (ctx) => { const { settings: _s, ...rest } = await profile(ctx.agency.id); return { ...rest, settings: { contact: ((_s ?? {}) as Record<string, unknown>).contact ?? null } }; }, apply: applyAgency });

interface Role { id: string; key: string; name: string; description: string | null; permissions: string[]; record_access: string; system: boolean }
const roleOf = async (agencyId: string, id: string) => (await query<Role>(`select id, key, name, description, permissions, record_access, system from role where id = $1 and agency_id = $2`, [id, agencyId]))[0];
const roleState = (r: Role | undefined): SetupState => (r ? { name: r.name, description: r.description, record_access: r.record_access, permissions: [...r.permissions].sort() } : null);
/** Writes the line for a role after its route has saved it. */
export async function roleChanged(ctx: Ctx, id: string, before: SetupState, how: How = { source: 'change' }): Promise<void> {
  const role = await roleOf(ctx.agency.id, id); const after = roleState(role); await recordSetupChange(ctx, { kind: 'role', item: id, label: String((after ?? before)?.name ?? 'Role'), before, after, ...how });
}
export const roleNow = async (ctx: Ctx, id: string) => roleState(await roleOf(ctx.agency.id, id));
export function checkRole(ctx: Ctx, role: { id: string; key: string }, permissions: string[] | undefined): void {
  if (role.key === 'trainee' && permissions?.some((p) => NEVER_TRAINEE.includes(p))) throw badRequest('A trainee can never download, share or export recordings and transcripts.');
  if (permissions && role.id === ctx.role.id && (!permissions.includes('setup.roles') || !permissions.includes('setup.users'))) throw badRequest('You cannot remove your own access to manage users and roles.');
}
registerSetupItem({
  kind: 'role', label: 'Role', permission: 'setup.roles', read: roleNow,
  apply: async (ctx, id, state, how) => {
    const role = await roleOf(ctx.agency.id, id); if (!role) throw badRequest('This role was deleted. Add it again under Roles and permissions.'); if (!state) throw badRequest('Delete the role under Roles and permissions.');
    const valid = new Set(allPermissionKeys()); const permissions = (state.permissions as string[]).filter((p) => valid.has(p)); checkRole(ctx, role, permissions); const before = roleState(role);
    await query(`update role set name = $2, description = $3, permissions = $4, record_access = $5, updated_at = $6 where id = $1`, [id, state.name, state.description ?? null, permissions, state.record_access, now()]); await roleChanged(ctx, id, before, how);
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'setup', object: 'setup_change', summary: `Changed the role ${String(state.name)}`, ip: ctx.ip });
  },
});

export const teamNow = async (ctx: Ctx, id: string): Promise<SetupState> => (await query<{ name: string; description: string | null; lead_user_id: string | null; people: string[] }>(`select name, description, lead_user_id, coalesce((select jsonb_agg(m.user_id order by m.user_id) from membership m where m.team_id = team.id and m.agency_id = $2 and m.status = 'active'), '[]') as people from team where id = $1 and agency_id = $2`, [id, ctx.agency.id]))[0] as SetupState ?? null;
/** Puts exactly these people on the team. A person is on one team, so whoever was on another one leaves it. */
export async function setTeamPeople(ctx: Ctx, id: string, people: string[]): Promise<void> {
  const known = (await query<{ user_id: string }>(`select user_id from membership where agency_id = $1 and user_id = any($2) and status = 'active'`, [ctx.agency.id, people])).map((m) => m.user_id); if (known.length < new Set(people).size) throw fieldError('people', 'Choose active staff members.');
  await query(`update membership set team_id = case when user_id = any($3) then $2::uuid end, updated_at = $4 where agency_id = $1 and ((team_id = $2 and status = 'active' and not user_id = any($3)) or (user_id = any($3) and team_id is distinct from $2))`, [ctx.agency.id, id, known, now()]);
}
export async function teamChanged(ctx: Ctx, id: string, before: SetupState, how: How = { source: 'change' }): Promise<void> {
  const after = await teamNow(ctx, id); await recordSetupChange(ctx, { kind: 'team', item: id, label: String((after ?? before)?.name ?? 'Team'), before, after, ...how });
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'setup', object: 'setup_change', summary: `${!before ? 'Added' : after ? 'Changed' : 'Deleted'} the team ${String((after ?? before)?.name ?? '')}`, ip: ctx.ip });
}
registerSetupItem({
  kind: 'team', label: 'Team', permission: 'setup.users', read: teamNow,
  apply: async (ctx, id, state, how) => {
    const before = await teamNow(ctx, id); if (!before || !state) throw notFound('Team'); const lead = state.lead_user_id ? (await query(`select 1 from membership where agency_id = $1 and user_id = $2 and status = 'active'`, [ctx.agency.id, state.lead_user_id])).length > 0 : false;
    await query(`update team set name = $2, description = $3, lead_user_id = $4 where id = $1`, [id, state.name, state.description ?? null, lead ? state.lead_user_id : null]);
    if (Array.isArray(state.people)) await setTeamPeople(ctx, id, (await query<{ user_id: string }>(`select user_id from membership where agency_id = $1 and user_id = any($2) and status = 'active'`, [ctx.agency.id, state.people])).map((m) => m.user_id));
    await teamChanged(ctx, id, before, how);
  },
});
