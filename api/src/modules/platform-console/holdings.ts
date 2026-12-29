// What an agency holds, applied to every person's access in one place. Each record type and each named permission belongs to one
// module of the catalog, or to the floor that every agency always has. A permission of a module the agency does not hold is taken
// out of a person's access when a request starts, so routes, lists, search, exports, menus and the assistant all give the same answer.
// Precedents: Salesforce editions and permission set licenses; Atlassian product access. Research: PL-133, PL-142.
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import { addDays, dayIn } from '../../lib/agency-date.js';
import { platformInfo } from './tenant-info.js';
import { registerDdl } from '../../platform/ddl.js';
import { getObject } from '../../platform/registry.js';
import { notHeldWords, catalogEntry, checkEntitlement, entitlementsOf } from './entitlements.js';

registerDdl(
  // The answer of checkEntitlement in SQL, for jobs that go through all agencies in one query. A test compares the two.
  `create or replace function module_on(p_agency uuid, p_module text, p_at timestamptz) returns boolean language sql stable as $f$
     select coalesce((select a.status = 'active' and (e.ent is null or jsonb_typeof(e.ent->'modules') is distinct from 'object' or (coalesce((e.ent->'modules'->p_module->>'on')::boolean, false)
         and coalesce(e.ent->'modules'->p_module->>'from', '') <= d.today and coalesce(nullif(e.ent->'modules'->p_module->>'to', ''), '9999') >= d.today))
       from agency a cross join lateral (select to_char(agency_day(a.id, p_at), 'YYYY-MM-DD') as today) d
       cross join lateral (select case when a.settings->'entitlements'->'next'->>'from' <= d.today then a.settings->'entitlements'->'next' else a.settings->'entitlements' end as ent) e where a.id = p_agency), false) $f$`,
  // The same for work that goes on until what was open at the end is finished (holding: held or closing).
  `create or replace function module_open(p_agency uuid, p_module text, p_at timestamptz) returns boolean language sql stable as $f$
     select module_on(p_agency, p_module, p_at) or coalesce((select a.status = 'active' and g.grant_ is not null and coalesce(g.grant_->>'closed', '') = '' and coalesce(nullif(g.grant_->>'to', ''), '9999') < case when coalesce((g.grant_->>'on')::boolean, false) then d.today else '9999' end
       from agency a cross join lateral (select to_char(agency_day(a.id, p_at), 'YYYY-MM-DD') as today) d
       cross join lateral (select case when a.settings->'entitlements'->'next'->>'from' <= d.today then a.settings->'entitlements'->'next' else a.settings->'entitlements' end as ent) e
       cross join lateral (select e.ent->'modules'->p_module as grant_) g where a.id = p_agency), false) $f$`,
  `create table if not exists pc_denied (agency_id uuid not null references agency(id) on delete cascade, key text not null, role text not null, day date not null, n integer not null default 1, primary key (agency_id, key, role, day))`,
);

interface AgencyLike { id?: string; settings?: Record<string, unknown> | null; status?: string; timezone?: string | null }
/** The module of a group of record types; "core" and "safety" are never taken away. */
const GROUP: Record<string, string> = { care: 'core', setup: 'core', work: 'core', crm: 'crm', scheduling: 'scheduling', clinical: 'clinical', documents: 'documents', messaging: 'messaging', billing: 'billing', exchange: 'exchange', compliance: 'compliance', workforce: 'workforce', foster: 'foster', reports: 'reports' };
/** Record types that belong somewhere else than their group. */
const OBJECT: Record<string, string> = { destination_contact: 'clinical', assessment_template: 'clinical',
  organization: 'core', contact: 'core', partner_agreement: 'core', partner_route: 'core', partner_user: 'core', need_category: 'core', resource: 'core', resource_list: 'core', resource_suggestion: 'core', resource_share: 'core', payer: 'core', legacy_record: 'core', legacy_claim: 'core', legacy_open_item: 'core', agency_holiday: 'core', care_team_member: 'core', staff_profile: 'core', staff_personal_contact: 'core', staff_emergency_contact: 'core', staff_document: 'core', agency_contract: 'core', contract_duty: 'core',
  coverage: 'eligibility', coverage_change: 'eligibility', authorization: 'eligibility', auth_flag: 'eligibility', eligibility_check: 'eligibility', eligibility_batch: 'eligibility', plan_form: 'documents',
  consent: 'safety', disclosure: 'safety', disclosure_refusal: 'safety', records_request: 'safety', legal_hold: 'safety', privacy_incident: 'safety', grievance: 'safety', incident_report: 'safety', access_review: 'safety', retention_rule: 'safety', corrective_action: 'safety', corrective_plan: 'safety', compliance_duty: 'safety', plan_requirement: 'safety',
};
const PERMISSION: Array<[RegExp, string]> = [[/^scheduling\./, 'scheduling'], [/^(notes|meds|orders|rx|forms|recordings|transcripts)\./, 'clinical'], [/^automation\./, 'workflow'], [/^messaging\./, 'messaging'], [/^billing\./, 'billing'], [/^eligibility\./, 'eligibility'], [/^reports\./, 'reports'], [/^plan_files\./, 'exchange'], [/^(workforce|time|credentialing|training|grants)\./, 'workforce'], [/^foster\./, 'foster']];

export const moduleOfObject = (key: string): string => OBJECT[key] ?? GROUP[getObject(key)?.group ?? ''] ?? 'core';
const known = new Map<string, string>();
export function moduleOfPermission(permission: string): string {
  let m = known.get(permission); if (m) return m; const named = PERMISSION.find(([p]) => p.test(permission)); const object = permission.slice(0, permission.lastIndexOf('.'));
  m = named ? named[1] : getObject(object) ? moduleOfObject(object) : 'core'; if (getObject(object) || named) known.set(permission, m); return m;
}
/** Record types and permissions without a module of their own, for the test that every feature names one. */
export const ungrouped = (groups: string[]): string[] => groups.filter((g) => !(g in GROUP));

export type Holding = 'held' | 'closing' | 'read_only' | 'absent';
/** Modules with work that must be finished by law or contract, and the records that finishing it can still add. Nothing else new starts. */
export const CLOSING: Record<string, string[]> = {
  scheduling: ['visit_feedback'], clinical: ['note', 'note_version', 'form_response', 'form_assignment', 'transition_contact', 'lab_result', 'medication_reconciliation', 'med_dose', 'med_count', 'med_movement', 'med_supply', 'med_monitoring', 'review_item'], documents: ['document', 'document_send'], messaging: [], eligibility: ['eligibility_check', 'coverage_change', 'auth_flag'],
  billing: ['service_line', 'claim', 'claim_submission', 'remittance', 'remittance_line', 'work_item', 'billing_batch', 'billing_transaction', 'overpayment_case', 'edi_file', 'billing_change', 'charge_batch', 'claim_status_inquiry', 'authorization_request', 'bank_deposit', 'billing_period', 'member_receipt', 'till_count', 'member_statement', 'member_refund', 'payment_batch', 'payment_batch_item'],
  exchange: ['exchange_file'], workflow: [], workforce: ['time_entry', 'time_card', 'staff_time', 'staff_expense', 'grant_expense', 'grant_measure', 'grant_document_item'], foster: ['foster_person', 'foster_training', 'foster_absence', 'foster_visit', 'foster_hearing', 'foster_statement'],
};
/** Held; ended with work still to finish; ended, so that its records can be read and exported but not changed; or never there. Nothing an agency has on file is hidden from the roles that could read it. */
function standing(agency: AgencyLike, module: string): Holding { const a = checkEntitlement(agency, module); return a.allowed ? 'held' : a.reason !== 'ended' ? 'absent' : module in CLOSING && !entitlementsOf(agency)?.modules[module]?.closed ? 'closing' : 'read_only'; }
/** Read-only for the days the contract gives after the last day, then hidden (CONS-203). No days recorded: it stays readable, because the period is not confirmed.
 *  The agency's own full export holds everything either way. */
export function holding(agency: AgencyLike, module: string): Holding {
  const h = standing(agency, module); if (h !== 'read_only') return h;
  const days = platformInfo(agency).graceDays; const grant = entitlementsOf(agency)?.modules[module]; const last = [grant?.to, grant?.closed].filter((d): d is string => Boolean(d)).sort().at(-1);
  return days != null && last && addDays(last, days) < dayIn(agency.timezone ?? undefined) ? 'absent' : h;
}
/** Whether work of this date still counts for the agency: the module is held, or the date is up to its last day and the work is not finished. */
export const openFor = (agency: AgencyLike, module: string, day: string): boolean => { const h = holding(agency, module); return h === 'held' || (h === 'closing' && day <= String(entitlementsOf(agency)?.modules[module]?.to ?? '')); };

export interface Why { code: 'read_only' | 'not_in_package' | 'suspended' | 'switched_off'; message: string }
/** An ended module's records can still be read, exported and printed. */
const READS = /\.(view|export|print)$/;
/** SupportSync's own sales workspace (SCRM-014): it holds business contacts, so it has no record types about members, coverage, referrals or care. */
const COMPANY_CLOSED = new Set(['care', 'clinical', 'billing', 'foster', 'exchange']);
/** Parts of the product that our own sales has no use for. They are not named to its screens, so no menu or button offers one. */
export const NO_SALES_MODULE = new Set(['clinical', 'billing', 'eligibility', 'exchange', 'foster', 'compliance', 'workforce', 'portal', 'health_exchange']);
export const isCompanyAgency = (agency: { settings?: Record<string, unknown> | null }) => (agency.settings?.platform as { company?: boolean } | undefined)?.company === true;
/** The address of a page for the people of an agency, in an email. A page of our own sales stands in the console: at the agency app it would open in whatever agency the person also works at. */
export const staffPath = (ours: boolean, path: string): string => (ours && !/^\/console(\/|$)/.test(path) ? `/console/sales${path}` : path);
export function closedInCompany(key: string): boolean { const def = getObject(key); return Boolean(def && (COMPANY_CLOSED.has(def.group) || def.fields.some((f) => f.key === 'member_id' && f.required))); }
/** Whether a record of this type would be about a member, which the sales workspace never stores. Libraries of those areas hold nobody and may be seeded. */
export const holdsMember = (key: string): boolean => key === 'member' || key === 'referral' || Boolean(getObject(key)?.fields.some((f) => f.key === 'member_id' && f.required));
/** What stays possible whatever is off: seeing sensitive records with the right to, consent and records requests, holds, the audit trail and the agency's own export. */
const FLOOR = (p: string) => moduleOfPermission(p) === 'safety' || /^(phi|safety|privacy|compliance|audit)\./.test(p) || /^data\.(export|export_health|approve_export|approve_disposal)$/.test(p);
const off = (agency: AgencyLike, m: string, why: Holding): Why => { const name = catalogEntry(m)?.name ?? 'This feature'; return why === 'closing' ? { code: 'read_only', message: `${name} ended for your agency. Open work can be finished; nothing new can be started. Your agency administrator can ask SupportSync about it.` } : why === 'read_only' ? { code: 'read_only', message: `${name} ended for your agency. Its records can be read and exported, not changed. Your agency administrator can ask SupportSync about it.` } : { code: 'not_in_package', message: `${notHeldWords(agency, m)}. Your agency administrator can ask SupportSync about it.` }; };

/** Addresses of whole areas, for the routes that ask for no permission of a module. The first match decides. */
const ROUTES: Array<[RegExp, string]> = ([
  ['messaging/(notifications|notification-preferences|push|me|counts|unsubscribe|webhooks|verify|dev)', 'core'], ['(messaging|chat)', 'messaging'], ['clinical/(consents|disclosures|settings|icd10|reference)', 'safety'], ['(clinical|orders|meds|rx|assessment-source)', 'clinical'], ['compliance/policies', 'compliance'],
  ['(billing|edi)', 'billing'], ['(eligibility|authorizations|casework)', 'eligibility'], ['(calendar|visits)', 'scheduling'], ['(documents|esign|plan-forms)', 'documents'], ['exchange', 'exchange'], ['foster', 'foster'], ['(reports|dashboards)', 'reports'], ['(workflow|automation|approvals)', 'workflow'], ['workforce/(directory|org-chart|staff|assignable)', 'core'], ['(workforce|time|funding)', 'workforce'], ['crm/lead', 'crm'], ['assistant', 'assistant'],
] as Array<[string, string]>).map(([p, m]) => [new RegExp(`^/api/${p}(/|\\?|$)`), m]);
export const moduleOfRoute = (url: string): string => { const object = /^\/api\/o\/([a-z0-9_]+)/.exec(url)?.[1]; return object ? moduleOfObject(object) : ROUTES.find(([p]) => p.test(url))?.[1] ?? 'core'; };
const ASKS = /\/(query|search|lookup|aggregate|preview|export|run|check|parse)(\/|\?|$)/;
/** Addresses that start something new or change how an area is set up: refused while an ended module is only being finished. */
const STARTS = /^\/api\/(workflow\/(templates|starter|definitions|instances(\?|$)|calendar)|automation\/|approvals\/(processes|starter|requests(\?|$))|messaging\/(broadcasts|threads(\?|$)|rules)|chat\/(channels|direct)(\?|$)|calendar\/(events(\?|$)|events\/[^/]+\/duplicate|calendars|waitlist|booking-pages))/;
/** Why this address does not answer for the agency, or null. An area that ended still answers questions; it takes no changes. */
export function routeRefusal(agency: AgencyLike, method: string, url: string): Why | null { const m = moduleOfRoute(url); if (['core', 'safety'].includes(m) || !entitlementsOf(agency)) return null; const h = holding(agency, m); return h === 'held' || (h === 'closing' && (method === 'GET' || ASKS.test(url) || !STARTS.test(url))) || (h === 'read_only' && (method === 'GET' || ASKS.test(url))) ? null : off(agency, m, h); }

/** Statuses of an agency. Suspended keeps the floor working; read-only keeps everything readable; closed lets nobody in. */
export const STATUSES = { active: 'Active', read_only: 'Read-only', suspended: 'Suspended', closed: 'Closed' } as const; export type Status = keyof typeof STATUSES;
/** A person's permissions after the off switch, the agency's status and its package, in that order, and why each missing one is gone. */
export function heldPermissions(agency: AgencyLike, permissions: Iterable<string>, readOnly: string | null = null): { permissions: Set<string>; withheld: Map<string, Why> } {
  const all = new Set(permissions); const withheld = new Map<string, Why>(); const take = (p: string, why: Why) => { withheld.set(p, why); all.delete(p); }; const reason = (agency.settings?.platform as { suspendedReason?: string } | undefined)?.suspendedReason; const seen = new Map<string, Holding>(); const packed = Boolean(entitlementsOf(agency));
  for (const p of [...all]) {
    if (isCompanyAgency(agency) && closedInCompany(p.slice(0, p.indexOf('.')))) { take(p, { code: 'not_in_package', message: 'The sales workspace holds no member information.' }); continue; }
    const m = moduleOfPermission(p); if (FLOOR(p)) continue;
    // Every change is refused by itself (read-only.ts); what goes here is only the buttons for one, so that the pages behind other rights still open.
    if (readOnly && /\.(create|edit|delete|approve)$/.test(p)) { take(p, { code: 'switched_off', message: readOnly }); continue; }
    if (agency.status === 'read_only' && !READS.test(p)) { take(p, { code: 'suspended', message: `Your agency’s access is read-only.${reason ? ` ${reason}` : ''} Your agency administrator can ask SupportSync about it.` }); continue; }
    if (agency.status === 'suspended' && m !== 'core' && !READS.test(p)) { take(p, { code: 'suspended', message: `Your agency’s access is suspended.${reason ? ` ${reason}` : ''} Your agency administrator can ask SupportSync about it.` }); continue; }
    if (!packed) continue; let h = seen.get(m); if (!h) { h = holding(agency, m); seen.set(m, h); } if (h === 'held' || (h === 'read_only' && READS.test(p)) || (h === 'closing' && (!p.endsWith('.create') || CLOSING[m]!.includes(p.slice(0, -7))))) continue; take(p, off(agency, m, h));
  }
  return { permissions: all, withheld };
}
/** Counts what is asked for and not held, by module and role. No person and no record is noted. */
export function noteDenied(agencyId: string, permission: string, role: string, module = moduleOfPermission(permission)): void { void query(`insert into pc_denied (agency_id, key, role, day) values ($1,$2,$3,$4) on conflict (agency_id, key, role, day) do update set n = pc_denied.n + 1`, [agencyId, module, role, dayIn(null, now())]).catch(() => undefined); }
/** For work without a person: whether a job of this module may do anything for the agency now. */
export const jobMayRun = (agency: AgencyLike, module: string): boolean => (agency.status ?? 'active') === 'active' && holding(agency, module) === 'held';
/** jobMayRun inside a query, for jobs that go through all agencies: `${moduleOn('a.id', 'billing')}`. The moment is the app's own clock. */
export const moduleOn = (idColumn: string, module: string): string => `module_on(${idColumn}, '${module}', '${now().toISOString()}'::timestamptz)`;
/** Whether a job that watches over open work may go on: also while an ended module is being finished. */
export const jobMayFinish = (agency: AgencyLike, module: string): boolean => (agency.status ?? 'active') === 'active' && ['held', 'closing'].includes(holding(agency, module));
export const moduleOpen = (idColumn: string, module: string): string => { if (!(module in CLOSING)) throw new Error(`${module} has no open work`); return `module_open(${idColumn}, '${module}', '${now().toISOString()}'::timestamptz)`; };
