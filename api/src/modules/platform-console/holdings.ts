// What an agency holds, applied to every person's access in one place. Each record type and each named permission belongs to one
// module of the catalog, or to the floor that every agency always has. A permission of a module the agency does not hold is taken
// out of a person's access when a request starts, so routes, lists, search, exports, menus and the assistant all give the same answer.
// Precedents: Salesforce editions and permission set licenses; Atlassian product access. Research: PL-133, PL-142.
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import { dayIn } from '../../lib/agency-date.js';
import { registerDdl } from '../../platform/ddl.js';
import { getObject } from '../../platform/registry.js';
import { catalogEntry, checkEntitlement, entitlementsOf } from './entitlements.js';

registerDdl(
  // The answer of checkEntitlement in SQL, for jobs that go through all agencies in one query. A test compares the two.
  `create or replace function module_on(p_agency uuid, p_module text, p_at timestamptz) returns boolean language sql stable as $f$
     select coalesce((select a.status = 'active' and (e.ent is null or jsonb_typeof(e.ent->'modules') is distinct from 'object' or (coalesce((e.ent->'modules'->p_module->>'on')::boolean, false)
         and coalesce(e.ent->'modules'->p_module->>'from', '') <= d.today and coalesce(nullif(e.ent->'modules'->p_module->>'to', ''), '9999') >= d.today))
       from agency a cross join lateral (select to_char(agency_day(a.id, p_at), 'YYYY-MM-DD') as today) d
       cross join lateral (select case when a.settings->'entitlements'->'next'->>'from' <= d.today then a.settings->'entitlements'->'next' else a.settings->'entitlements' end as ent) e where a.id = p_agency), false) $f$`,
  `create table if not exists pc_denied (agency_id uuid not null references agency(id) on delete cascade, key text not null, role text not null, day date not null, n integer not null default 1, primary key (agency_id, key, role, day))`,
);

interface AgencyLike { id?: string; settings?: Record<string, unknown> | null; status?: string; timezone?: string | null }
/** The module of a group of record types; "core" and "safety" are never taken away. */
const GROUP: Record<string, string> = { care: 'core', setup: 'core', work: 'core', crm: 'crm', scheduling: 'scheduling', clinical: 'clinical', documents: 'documents', messaging: 'messaging', billing: 'billing', exchange: 'exchange', compliance: 'compliance', workforce: 'workforce', foster: 'foster', reports: 'reports' };
/** Record types that belong somewhere else than their group. */
const OBJECT: Record<string, string> = {
  organization: 'core', contact: 'core', payer: 'core', legacy_record: 'core', legacy_claim: 'core', legacy_open_item: 'core', agency_holiday: 'core', care_team_member: 'core',
  coverage: 'eligibility', coverage_change: 'eligibility', authorization: 'eligibility', auth_flag: 'eligibility', eligibility_check: 'eligibility', eligibility_batch: 'eligibility', plan_form: 'documents',
  consent: 'safety', disclosure: 'safety', records_request: 'safety', legal_hold: 'safety', privacy_incident: 'safety', grievance: 'safety', incident_report: 'safety', access_review: 'safety', retention_rule: 'safety',
};
const PERMISSION: Array<[RegExp, string]> = [[/^scheduling\./, 'scheduling'], [/^(notes|meds|orders)\./, 'clinical'], [/^billing\./, 'billing'], [/^eligibility\./, 'eligibility'], [/^reports\./, 'reports'], [/^(workforce|time|credentialing|training|grants)\./, 'workforce'], [/^foster\./, 'foster']];

export const moduleOfObject = (key: string): string => OBJECT[key] ?? GROUP[getObject(key)?.group ?? ''] ?? 'core';
const known = new Map<string, string>();
export function moduleOfPermission(permission: string): string {
  let m = known.get(permission); if (m) return m; const named = PERMISSION.find(([p]) => p.test(permission)); const object = permission.slice(0, permission.lastIndexOf('.'));
  m = named ? named[1] : getObject(object) ? moduleOfObject(object) : 'core'; if (getObject(object) || named) known.set(permission, m); return m;
}
/** Record types and permissions without a module of their own, for the test that every feature names one. */
export const ungrouped = (groups: string[]): string[] => groups.filter((g) => !(g in GROUP));

export type Holding = 'held' | 'read_only' | 'absent';
/** Held; ended, so that its records can be read and exported but not changed; or never there. Nothing an agency has on file is hidden from the roles that could read it. */
export function holding(agency: AgencyLike, module: string): Holding { const a = checkEntitlement(agency, module); return a.allowed ? 'held' : a.reason === 'ended' ? 'read_only' : 'absent'; }

export interface Why { code: 'read_only' | 'not_in_package' | 'suspended' | 'switched_off'; message: string }
const READS = /\.view$/;
/** What stays possible whatever is off: seeing sensitive records with the right to, consent and records requests, holds, the audit trail and the agency's own export. */
const FLOOR = (p: string) => moduleOfPermission(p) === 'safety' || /^(phi|safety|privacy|compliance|audit)\./.test(p) || p === 'data.export';
const off = (m: string, why: Holding): Why => { const name = catalogEntry(m)?.name ?? 'This feature'; return why === 'read_only' ? { code: 'read_only', message: `${name} ended for your agency. Its records can be read and exported, not changed.` } : { code: 'not_in_package', message: `${name} is not part of your agency’s package. Your agency administrator can ask SupportSync about it.` }; };

/** Addresses of whole areas, for the routes that ask for no permission of a module. The first match decides. */
const ROUTES: Array<[RegExp, string]> = ([
  ['messaging/(notifications|notification-preferences|push|me|counts|unsubscribe|webhooks|verify|dev)', 'core'], ['(messaging|chat)', 'messaging'], ['clinical/(consents|disclosures|settings|icd10|reference)', 'safety'], ['(clinical|orders|meds|assessment-source)', 'clinical'], ['compliance/(policies|duties)', 'compliance'],
  ['(billing|edi)', 'billing'], ['(eligibility|authorizations|casework)', 'eligibility'], ['(calendar|visits)', 'scheduling'], ['(documents|esign|plan-forms)', 'documents'], ['exchange', 'exchange'], ['foster', 'foster'], ['(reports|dashboards)', 'reports'], ['(workflow|automation|approvals)', 'workflow'], ['(workforce|time|funding)', 'workforce'], ['crm/lead', 'crm'], ['assistant', 'assistant'],
] as Array<[string, string]>).map(([p, m]) => [new RegExp(`^/api/${p}(/|\\?|$)`), m]);
export const moduleOfRoute = (url: string): string => { const object = /^\/api\/o\/([a-z0-9_]+)/.exec(url)?.[1]; return object ? moduleOfObject(object) : ROUTES.find(([p]) => p.test(url))?.[1] ?? 'core'; };
const ASKS = /\/(query|search|lookup|aggregate|preview|export|run|check|parse)(\/|\?|$)/;
/** Why this address does not answer for the agency, or null. An area that ended still answers questions; it takes no changes. */
export function routeRefusal(agency: AgencyLike, method: string, url: string): Why | null { const m = moduleOfRoute(url); if (['core', 'safety'].includes(m) || !entitlementsOf(agency)) return null; const h = holding(agency, m); return h === 'held' || (h === 'read_only' && (method === 'GET' || ASKS.test(url))) ? null : off(m, h); }

/** Statuses of an agency. Suspended keeps the floor working; read-only keeps everything readable; closed lets nobody in. */
export const STATUSES = { active: 'Active', read_only: 'Read-only', suspended: 'Suspended', closed: 'Closed' } as const; export type Status = keyof typeof STATUSES;
/** A person's permissions after the off switch, the agency's status and its package, in that order, and why each missing one is gone. */
export function heldPermissions(agency: AgencyLike, permissions: Iterable<string>, readOnly: string | null = null): { permissions: Set<string>; withheld: Map<string, Why> } {
  const all = new Set(permissions); const withheld = new Map<string, Why>(); const take = (p: string, why: Why) => { withheld.set(p, why); all.delete(p); }; const reason = (agency.settings?.platform as { suspendedReason?: string } | undefined)?.suspendedReason; const seen = new Map<string, Holding>(); const packed = Boolean(entitlementsOf(agency));
  for (const p of [...all]) {
    const m = moduleOfPermission(p); if (FLOOR(p)) continue;
    if (readOnly && !READS.test(p)) { take(p, { code: 'switched_off', message: readOnly }); continue; }
    if (agency.status === 'read_only' && !READS.test(p)) { take(p, { code: 'suspended', message: `Your agency’s access is read-only.${reason ? ` ${reason}` : ''}` }); continue; }
    if (agency.status === 'suspended' && m !== 'core' && !READS.test(p)) { take(p, { code: 'suspended', message: `Your agency’s access is suspended.${reason ? ` ${reason}` : ''}` }); continue; }
    if (!packed) continue; let h = seen.get(m); if (!h) { h = holding(agency, m); seen.set(m, h); } if (h === 'held' || (h === 'read_only' && READS.test(p))) continue; take(p, off(m, h));
  }
  return { permissions: all, withheld };
}
/** Counts what is asked for and not held, by module and role. No person and no record is noted. */
export function noteDenied(agencyId: string, permission: string, role: string, module = moduleOfPermission(permission)): void { void query(`insert into pc_denied (agency_id, key, role, day) values ($1,$2,$3,$4) on conflict (agency_id, key, role, day) do update set n = pc_denied.n + 1`, [agencyId, module, role, dayIn(null, now())]).catch(() => undefined); }
/** For work without a person: whether a job of this module may do anything for the agency now. */
export const jobMayRun = (agency: AgencyLike, module: string): boolean => (agency.status ?? 'active') === 'active' && holding(agency, module) === 'held';
/** jobMayRun inside a query, for jobs that go through all agencies: `${moduleOn('a.id', 'billing')}`. The moment is the app's own clock. */
export const moduleOn = (idColumn: string, module: string): string => `module_on(${idColumn}, '${module}', '${now().toISOString()}'::timestamptz)`;
