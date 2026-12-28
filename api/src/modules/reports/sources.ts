// What a report can read besides record types: the audit trail (precedent: Salesforce "Setup Audit Trail" and "Record Access" reports). It is read through a view with
// the columns that every record type has, so filters, groups, exports, schedules and sealed figures work on it like on anything else. Nobody can write to it here.
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { authInEffectSql, caseOfAuthSql, contactsSql, lastSignedContactSql, memberContactSql, takesOverSql, unitsLeftSql } from '../casework/standing.js';
import { coverageGoesOnSql, coverageInUseSql, verifiedSinceSql } from '../eligibility/in-use.js';
import { attemptCountsSql } from '../programs/outreach.js';
import { BILLING_SOURCES, CLAIM_FACTS } from '../billing/report-sources.js';
import { CARE_SOURCES } from './care-sources.js';
import { CRM_SOURCES } from '../crm/report-sources.js';
import { registerDdl } from '../../platform/ddl.js';
import { agencyObjects, agencyPicklists, objectsFor, type ResolvedObject } from '../../platform/engine.js';
import type { FieldDef, ObjectDef, PicklistOption } from '../../platform/types.js';

registerDdl(
  `create or replace view o_audit_entry with (security_invoker = true) as select ('00000000-0000-4000-8000-' || lpad(to_hex(id), 12, '0'))::uuid as id, agency_id, null::timestamptz as deleted_at, at as created_at, at as updated_at, user_id as created_by, user_id as owner_id, '{}'::jsonb as custom,
     at, user_id, user_name, action, object as record_type, record_label, coalesce(member_id, case when object = 'member' and record_id ~ '^[0-9a-f-]{36}$' then record_id::uuid end) as member_id, summary, reason, (reason is not null) as reason_given, ip, coalesce(outcome, 'allowed') = 'refused' as refused, role_name, record_id from audit_log`,
);

const field = (key: string, label: string, type: FieldDef['type'], more: Partial<FieldDef> = {}): FieldDef => ({ key, label, type, readOnly: true, ...more });
const AUDIT: ObjectDef = {
  key: 'audit_entry', label: 'Audit entry', plural: 'Audit trail', items: 'Audit entries', group: 'compliance', nameField: 'summary', ownAccessRule: true, hidden: true, listColumns: ['at', 'user_id', 'action', 'record_type', 'record_label', 'summary'], defaultSort: { field: 'at', dir: 'desc' },
  fields: [
    field('at', 'Date and time', 'datetime'), field('user_id', 'User', 'user'), field('user_name', 'User name at the time', 'text'), field('action', 'Action', 'picklist', { picklist: 'audit_action' }), field('record_type', 'Record type', 'picklist', { picklist: 'audit_object' }),
    field('record_label', 'Record', 'text'), field('member_id', 'Member', 'lookup', { ref: 'member' }), field('summary', 'Summary', 'text'), field('reason', 'Reason', 'text'), field('reason_given', 'Reason given', 'boolean'), field('ip', 'IP address', 'text'), field('refused', 'Refused', 'boolean'), field('role_name', 'Role at the time', 'text'),
  ],
  sections: [],
} as ObjectDef;

/** The sources, with the permission that opens each. */
export const SOURCES = new Map<string, { def: ObjectDef; permission: string }>([['audit_entry', { def: AUDIT, permission: 'audit.view' }], ...BILLING_SOURCES, ...CARE_SOURCES, ...CRM_SOURCES]);
/** Whether this person may read a record type, or a source, in a report. */
export const mayRead = (ctx: Ctx, key: string): boolean => ctx.can(SOURCES.get(key)?.permission ?? `${key}.view`);
const resolved = (def: ObjectDef): ResolvedObject => ({ ...def, base: def, fieldMap: new Map(def.fields.map((f) => [f.key, f])), locked: true } as ResolvedObject);
const READY = [...SOURCES.values()].map((s) => resolved(s.def));

/**
 * What a report can read of a record that is worked out and not stored. Each is the definition that the rest of the app uses (casework/standing.ts), so a report and the supervisor's figures agree.
 * They count every record of the case, also a note that this person may not open: a number or a day, never its content.
 */
function facts(at: Date): Record<string, FieldDef[]> {
  const today = (a: string) => `agency_day(${a}.agency_id, '${at.toISOString()}'::timestamptz)`; const month = (a: string, back: number) => `(date_trunc('month', ${today(a)}) - interval '${back} months')::date`;
  const fact = (key: string, label: string, type: FieldDef['type'], sql: (a: string) => string) => field(key, label, type, { sql: (a: string) => `(${sql(a)})` });
  // The coverage and the case that count today, as links: a list of members can show and filter any of their fields. The reader sees them only where they may open them.
  const newest = (key: string, label: string, ref: string, sql: (a: string) => string) => field(key, label, 'lookup', { ref, sql: (a: string) => `(${sql(a)})` });
  const coverageOf = (a: string, member: string) => `select cv.id from o_coverage cv where cv.agency_id = ${a}.agency_id and cv.member_id = ${member} and cv.deleted_at is null and cv.status = 'active' and (cv.effective_date is null or cv.effective_date <= ${today(a)}) and (cv.end_date is null or cv.end_date >= ${today(a)}) order by cv.rank nulls last, cv.effective_date desc nulls last, cv.created_at limit 1`;
  const stepOf = (a: string, what: string) => `(select ${what} from wf_instance wi join wf_step ws on ws.instance_id = wi.id join wf_definition_version wv on wv.id = wi.version_id
    where wi.agency_id = ${a}.agency_id and wi.subject_object = 'episode' and wi.subject_id = ${a}.id and wi.status = 'active' and ws.status in ('available', 'in_progress', 'blocked') order by ws.available_at nulls last, ws.due_date nulls last, ws.step_key limit 1)`;
  return {
    member: [
      newest('current_coverage', 'Current coverage', 'coverage', (a) => coverageOf(a, `${a}.id`)),
      newest('current_episode', 'Current episode', 'episode', (a) => `select ce.id from o_episode ce where ce.agency_id = ${a}.agency_id and ce.member_id = ${a}.id and ce.deleted_at is null order by (ce.stage in ('closed', 'not_enrolled')), ce.enrolled_on desc nulls last, ce.created_at desc limit 1`),
      fact('wording_ready', 'Consent wording in the written language', 'boolean', (a) => `(${a}.written_language = 'english' or exists (select 1 from consent_text ct where ct.agency_id = ${a}.agency_id and ct.language = ${a}.written_language and ct.approved_on is not null))`),
    ],
    signature_request: [fact('with_help', 'Signed with staff help', 'boolean', (a) => `exists (select 1 from sig_signer sg where sg.agency_id = ${a}.agency_id and sg.request_id = ${a}.id and sg.kind <> 'staff' and sg.signed_at is not null and (sg.role = 'in_person' or sg.in_person_host is not null or sg.staff_explained_by is not null or sg.verbal is not null))`)],
    episode: [
      newest('current_coverage', 'Current coverage', 'coverage', (a) => coverageOf(a, `${a}.member_id`)),
      // Where the case stands in the agency's own workflow: the phase of its first open step, and that step. The stage of the case stays the standard one that plan files use.
      fact('workflow_phase', 'Workflow phase', 'text', (a) => stepOf(a, `coalesce((select ph->>'title' from jsonb_array_elements(wv.body->'phases') ph where ph->>'key' = ws.phase_key limit 1), ws.phase_key)`)), fact('workflow_step', 'Workflow step', 'text', (a) => stepOf(a, 'ws.title')),
      fact('last_signed_contact', 'Last signed contact', 'date', lastSignedContactSql), fact('contacts_this_month', 'Signed contacts this month', 'number', (a) => contactsSql(a, month(a, 0), today(a))),
      fact('contacts_last_month', 'Contacts last month', 'number', (a) => contactsSql(a, month(a, 1), `(${month(a, 0)} - 1)`)),
    ],
    training_assignment: [fact('first_member_contact', 'First member contact', 'date', (a) => `(select min(fn.service_date) from o_note fn where fn.agency_id = ${a}.agency_id and fn.author_id = ${a}.user_id and ${memberContactSql('fn')})`)],
    note: [fact('member_contact', 'Signed contact with the member', 'boolean', memberContactSql)],
    authorization: [fact('renewed', 'Renewed', 'boolean', (a) => takesOverSql(a)), fact('case_open', 'Case is open', 'boolean', (a) => `exists (select 1 from o_episode oc where ${caseOfAuthSql(a, 'oc')})`),
      fact('in_effect', 'In effect today', 'boolean', (a) => authInEffectSql(a, today(a))), fact('units_left', 'Units left', 'number', unitsLeftSql),
    ],
    claim: CLAIM_FACTS.map(([key, label, type, sql]) => fact(key, label, type, sql)),
    // Which try it was when the claim was turned back. Test files and simulated sends never reached anybody.
    work_item: [fact('attempt', 'Attempt number', 'number', (a) => `(select count(*)::numeric from o_claim_submission cs where cs.agency_id = ${a}.agency_id and cs.claim_id = ${a}.claim_id and cs.deleted_at is null and cs.sent_at is not null and cs.status not in ('drafted', 'test', 'simulated', 'withdrawn')
      and cs.sent_at <= coalesce((select ls.sent_at from o_claim_submission ls where ls.id = ${a}.submission_id), ${a}.created_at))`)],
    outreach_attempt: [fact('counts', 'Counts as an attempt', 'boolean', attemptCountsSql)],
    coverage: [
      fact('in_use', 'Coverage to keep verified', 'boolean', (a) => coverageInUseSql(a, today(a))), fact('verified_in_time', 'Verification up to date', 'boolean', (a) => `coalesce(${a}.last_verified_on >= ${verifiedSinceSql(`${a}.agency_id`, today(a))}, false)`),
      fact('goes_on', 'Continues with the same payer', 'boolean', coverageGoesOnSql),
    ],
  };
}
const withFacts = (o: ResolvedObject, more: FieldDef[] | undefined): ResolvedObject => {
  if (!more) return o; const own = more.filter((f) => !o.fieldMap.has(f.key)); const fields = [...o.fields, ...own]; return { ...o, fields, fieldMap: new Map([...o.fieldMap, ...own.map((f) => [f.key, f] as const)]) };
};

/** The record types and sources a report may read: for a person, with the fields that the role sees. The system's own work names the agency. */
export async function loadObjects(of: Ctx | string): Promise<Map<string, ResolvedObject>> {
  const worked = facts(now()); return new Map([...(await (typeof of === 'string' ? agencyObjects(of) : objectsFor(of))), ...READY].map((o) => [o.key, withFacts(o, worked[o.key])]));
}

const LABELS: Record<string, string> = { view: 'Viewed', create: 'Created', update: 'Changed', delete: 'Deleted', restore: 'Restored', export: 'Exported', print: 'Printed', download: 'Downloaded', disclose: 'Disclosed', restricted_opened: 'Restricted records opened', restricted_refused: 'Restricted records refused', restricted_closed: 'Restricted records closed', sensitive_tags: 'Sensitive tags changed', disclosure: 'Disclosed', search: 'Searched', setup: 'Setup changed', emergency_access: 'Emergency access', restricted_match: 'Order matched restricted information', restricted_opening: 'Restricted entry for an order', chosen_outside: 'Chosen from outside the caseload', privacy_signal_reviewed: 'Privacy signal reviewed', after_hours_access: 'Access after hours', import: 'Imported', merge: 'Merged', unmerge: 'Merge undone', approve: 'Approved', refused: 'Refused', message: 'Message sent', assistant: 'Assistant used', read: 'Read', send: 'Sent', share: 'Shared', document_share: 'Document shared', records_released: 'Records released', security: 'Security changed', security_event: 'Security event' };
const words = (key: string) => LABELS[key] ?? key.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
/** The agency's lists, and the words for what stands in the audit trail there: the actions and record types that occur. */
export async function reportPicklists(agencyId: string, objects?: Map<string, ResolvedObject>): Promise<Map<string, PicklistOption[]>> {
  const lists = new Map((await agencyPicklists(agencyId)).map((p) => [p.key, p.options])); const types = objects ?? await loadObjects(agencyId);
  const seen = async (column: 'action' | 'object') => (await query<{ v: string }>(`with recursive x as ((select min(${column}) as v from audit_log where agency_id = $1) union all select (select min(${column}) from audit_log where agency_id = $1 and ${column} > x.v) from x where x.v is not null) select v from x where v is not null`, [agencyId])).map((r) => r.v);
  const [actions, kinds] = await Promise.all([seen('action'), seen('object')]);
  lists.set('audit_action', [...new Set([...Object.keys(LABELS), ...actions])].map((value) => ({ value, label: words(value) }))); lists.set('audit_object', kinds.map((value) => ({ value, label: types.get(value)?.label ?? words(value) })));
  return lists;
}
/** For the report builder: the sources this person may read, with the choices of their lists, and what reports work out for a record type. */
export async function sourcesFor(ctx: Ctx) {
  const mine = [...SOURCES].filter(([key]) => mayRead(ctx, key)); const worked = Object.fromEntries(Object.entries(facts(now())).filter(([key]) => ctx.can(`${key}.view`)).map(([key, list]) => [key, list.map(({ key: k, label, type, readOnly, ref }) => ({ key: k, label, type, readOnly, ...(ref ? { ref } : {}) }))]));
  // The lists of the audit trail say what happened at the agency, so they go only to who may read it.
  if (!mayRead(ctx, 'audit_entry')) return { objects: mine.map(([, x]) => x.def), picklists: {}, facts: worked };
  const lists = await reportPicklists(ctx.agency.id); return { objects: mine.map(([, s]) => s.def), picklists: Object.fromEntries(['audit_action', 'audit_object'].map((k) => [k, lists.get(k) ?? []])), facts: worked };
}
