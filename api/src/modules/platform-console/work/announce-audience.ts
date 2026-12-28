// Whom an announcement reaches: agencies by what they are and have, and people by the work they do. Nothing here is kept twice: the kind, the package, the programs, the plans and the
// counties are read where the rest of the console reads them. Precedent: Intercom's audience rules (each rule narrows, the number of people stands beside it before anything is sent).
import { z } from 'zod';
import { query } from '../../../db/client.js';
import { fieldError } from '../../../lib/errors.js';
import { SEAT_OUT } from '../usage.js';
import { entitlementsOf } from '../entitlements.js';
import { platformInfo, TENANT_KINDS, type TenantKind } from '../tenant-info.js';

/** The kinds of staff an announcement can be for, each by the standard roles that do the work; an agency's own copy of a role counts as the role. Nobody named means everyone. */
export const STAFF = { admins: { label: 'Administrators', roles: ['agency_admin'] }, billing: { label: 'Billing', roles: ['billing_specialist'] }, supervisors: { label: 'Supervisors', roles: ['supervisor'] } } as const;
export type Staff = keyof typeof STAFF;
export const rolesOf = (staff: readonly Staff[]): string[] => staff.flatMap((s) => [...STAFF[s].roles]);

const list = z.array(z.string().trim().min(1).max(80)).max(100).default([]);
export const audienceSchema = z.object({ to: z.enum(['all', 'some', 'named']), kinds: z.array(z.enum(Object.keys(TENANT_KINDS) as [TenantKind, ...TenantKind[]])).default([]), programs: list, plans: list, counties: list, packages: list, rings: list, agencies: z.array(z.uuid()).max(2000).default([]) });
export type Audience = z.output<typeof audienceSchema>;

export interface Reached { id: string; name: string; kind: TenantKind; timezone: string | null; people: number }
interface AgencyRow { id: string; name: string; status: string; timezone: string | null; settings: Record<string, unknown> }

/** Which release ring each agency is in, once that part of the console keeps it. Null while there is no such table. */
export async function rings(): Promise<Map<string, string> | null> {
  const has = await query(`select 1 from information_schema.columns where table_schema = current_schema() and table_name = 'pc_agency_ring' and column_name in ('agency_id', 'ring')`); if (has.length < 2) return null;
  return new Map((await query<{ agency_id: string; ring: string }>(`select agency_id, ring::text as ring from pc_agency_ring`)).map((r) => [r.agency_id, r.ring]));
}
export const countiesInUse = async (): Promise<string[]> => (await query<{ county: string }>(`select distinct s.county from o_site s join agency a on a.id = s.agency_id where s.deleted_at is null and s.county is not null and a.status <> 'closed' order by 1`)).map((r) => r.county);

/** Every agency that can be told anything: not a closed one, and not SupportSync's own workspace. */
export const openAgencies = async (): Promise<AgencyRow[]> => (await query<AgencyRow>(`select id, name, status, timezone, settings from agency where status <> 'closed' order by name`)).filter((a) => !platformInfo(a).company);

/** How many people of these agencies do this work. Somebody without a seat cannot sign in and is not counted. */
export async function peopleIn(agencyIds: string[], staff: readonly Staff[]): Promise<Map<string, number>> {
  if (!agencyIds.length) return new Map();
  const rows = await query<{ agency_id: string; n: number }>(`select m.agency_id, count(*)::int as n from membership m join "user" u on u.id = m.user_id where m.agency_id = any($1::uuid[]) and m.status = 'active' and u.email not like '%@system.supportsync.invalid' and not (${SEAT_OUT})
    and (cardinality($2::text[]) = 0 or held_role_keys(m.agency_id, m.user_id) && $2::text[]) group by 1`, [agencyIds, rolesOf(staff)]);
  return new Map(rows.map((r) => [r.agency_id, r.n]));
}

/** The agencies an audience means now. Within one rule any value counts, and every rule narrows: "ECM" and "Kern" are the agencies that do both. */
export async function reachOf(a: Audience, staff: readonly Staff[]): Promise<Reached[]> {
  let rows = await openAgencies();
  if (a.to === 'named') { if (!a.agencies.length) throw fieldError('agencies', 'Choose an agency.'); rows = rows.filter((r) => a.agencies.includes(r.id)); }
  if (a.to === 'some') {
    if (![a.kinds, a.programs, a.plans, a.counties, a.packages, a.rings].some((x) => x.length)) throw fieldError('to', 'Choose which agencies.');
    if (a.kinds.length) rows = rows.filter((r) => a.kinds.includes(platformInfo(r).kind));
    if (a.packages.length) rows = rows.filter((r) => a.packages.includes(entitlementsOf(r)?.packageKey ?? ''));
    const have = async (sql: string, wanted: string[]) => new Set((await query<{ id: string }>(sql, [wanted])).map((r) => r.id)); const keep = (s: Set<string>) => { rows = rows.filter((r) => s.has(r.id)); };
    if (a.programs.length) keep(await have(`select agency_id as id from pc_cell where program = any($1::text[]) union select agency_id from o_program where type = any($1::text[]) and deleted_at is null and coalesce(status, 'active') = 'active'`, a.programs));
    if (a.plans.length) keep(await have(`select distinct agency_id as id from pc_cell where plan_id = any($1::text[])`, a.plans));
    if (a.counties.length) keep(await have(`select distinct agency_id as id from o_site where county = any($1::text[]) and deleted_at is null`, a.counties));
    if (a.rings.length) { const of = await rings(); if (!of) throw fieldError('rings', 'Release rings are not in use.'); rows = rows.filter((r) => a.rings.includes(of.get(r.id) ?? '')); }
  }
  const people = await peopleIn(rows.map((r) => r.id), staff);
  return rows.map((r) => ({ id: r.id, name: r.name, kind: platformInfo(r).kind, timezone: r.timezone, people: people.get(r.id) ?? 0 }));
}
