// The health plans of the registry and the 58 counties of California under one key each, and which agencies work with them. Which agency works with a plan or a
// county is never kept here: it is read from the agency's own payers, programs, sites and plan combinations. Precedent: Salesforce Health Cloud's payer directory.
import { query } from '../../../db/client.js';
import { slug } from '../../../platform/registry.js';
import type { Operator } from '../access.js';
import { planById, planNamed, PLANS, PROGRAMS, programByKey } from '../registry.js';
import { platformInfo, TENANT_KINDS, type AgencyRecord } from '../tenant-info.js';

const COUNTIES = ('Alameda,Alpine,Amador,Butte,Calaveras,Colusa,Contra Costa,Del Norte,El Dorado,Fresno,Glenn,Humboldt,Imperial,Inyo,Kern,Kings,Lake,Lassen,Los Angeles,Madera,Marin,Mariposa,Mendocino,Merced,Modoc,Mono,Monterey,Napa,Nevada,Orange,Placer,Plumas,Riverside,Sacramento,San Benito,San Bernardino,San Diego,'
  + 'San Francisco,San Joaquin,San Luis Obispo,San Mateo,Santa Barbara,Santa Clara,Santa Cruz,Shasta,Sierra,Siskiyou,Solano,Sonoma,Stanislaus,Sutter,Tehama,Trinity,Tulare,Tuolumne,Ventura,Yolo,Yuba').split(',').map((name) => ({ key: slug(name), name: `${name} County`, short: name }));
export const counties = () => COUNTIES;

export interface Place { key: string; kind: 'plan' | 'county'; name: string; short: string }
/** Plans under their number in the registry (P06), counties under the value that the agencies' own county list uses (santa_barbara). */
export const places = (): Place[] => [...PLANS.map((p) => ({ key: p.id, kind: 'plan' as const, name: p.name, short: p.shortName })), ...COUNTIES.map((c) => ({ ...c, kind: 'county' as const }))];
export const placeOf = (key: string): Place | null => places().find((p) => p.key === key) ?? null;

/** A program is named by its key in the console (ECM) or by the type on the agency's record (ecm). */
export const programType = (given: string): string => programByKey(given)?.recordType ?? given;
export const programName = (type: string): string => PROGRAMS.find((p) => p.recordType === type)?.name ?? type;

export interface AgencyFacts {
  id: string; name: string; kind: string; status: string; timezone: string; record: AgencyRecord;
  programs: Array<{ id: string; name: string; type: string }>;
  /** The agency's payers that stand for a plan or a county. */ payers: Array<{ id: string; name: string; place: string }>;
  /** The combinations of plan and program it has in the console, with their readiness. */ cells: Array<{ plan: string; type: string; level: number }>;
  /** Counties on its sites, payers and contracted services. Empty means nobody recorded any. */ counties: string[];
}
/** Every agency that is served, with what decides which plans, counties and rule changes concern it. SupportSync's own workspace and templates are left out. */
export async function agencyFacts(o: Pick<Operator, 'scopeAgencyId'> | null, only?: string[]): Promise<AgencyFacts[]> {
  const agencies = (await query<AgencyRecord>(`select * from agency where status <> 'closed' and settings->'platform'->>'company' is distinct from 'true' and ($1::uuid is null or id = $1) and ($2::uuid[] is null or id = any($2)) order by lower(name)`, [o?.scopeAgencyId ?? null, only ?? null])).filter((a) => { const i = platformInfo(a); return !i.company && i.kind !== 'template'; });
  const ids = agencies.map((a) => a.id); if (!ids.length) return [];
  const [programs, payers, cells, sites, services] = await Promise.all([
    query<{ agency_id: string; id: string; name: string; type: string }>(`select agency_id, id, name, type from o_program where agency_id = any($1) and deleted_at is null and type is not null and coalesce(status, 'active') = 'active' order by created_at`, [ids]),
    query<{ agency_id: string; id: string; name: string; short_name: string | null; type: string | null; counties: string[] | null }>(`select agency_id, id, name, short_name, type, counties from o_payer where agency_id = any($1) and deleted_at is null and coalesce(status, 'active') = 'active' order by created_at`, [ids]),
    query<{ agency_id: string; plan_id: string; program: string; level: number }>(`select agency_id, plan_id, program, level from pc_cell where agency_id = any($1)`, [ids]),
    query<{ agency_id: string; county: string }>(`select distinct agency_id, county from o_site where agency_id = any($1) and deleted_at is null and county is not null`, [ids]),
    query<{ agency_id: string; counties: string[] | null }>(`select agency_id, counties from o_program_service where agency_id = any($1) and deleted_at is null and counties is not null`, [ids]),
  ]);
  return agencies.map((a) => {
    const chosen = platformInfo(a).payerPlans; const own = payers.filter((p) => p.agency_id === a.id);
    const known = own.flatMap((p) => { const place = p.type === 'county' ? COUNTIES.find((c) => new RegExp(`\\b${c.short}\\b`, 'i').test(p.name))?.key : chosen[p.id] ?? (p.type && !p.type.startsWith('medi_cal') ? null : planNamed(p.name, p.short_name)); return place && placeOf(place) ? [{ id: p.id, name: p.name, place }] : []; });
    const named = [...sites.filter((s) => s.agency_id === a.id).map((s) => s.county), ...own.flatMap((p) => p.counties ?? []), ...services.filter((s) => s.agency_id === a.id).flatMap((s) => s.counties ?? []), ...known.map((p) => p.place)].map((c) => slug(c));
    return { id: a.id, name: a.name, kind: TENANT_KINDS[platformInfo(a).kind], status: a.status, timezone: a.timezone, record: a, programs: programs.filter((p) => p.agency_id === a.id), payers: known, cells: cells.filter((c) => c.agency_id === a.id).map((c) => ({ plan: c.plan_id, type: programType(c.program), level: c.level })), counties: COUNTIES.filter((c) => named.includes(c.key)).map((c) => c.key) };
  });
}
export const worksWith = (a: AgencyFacts, key: string): boolean => a.payers.some((p) => p.place === key) || a.cells.some((c) => c.plan === key) || (!planById(key) && a.counties.includes(key));
