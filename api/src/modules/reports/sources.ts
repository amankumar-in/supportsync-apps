// What a report can read besides record types: the audit trail (precedent: Salesforce "Setup Audit Trail" and "Record Access" reports). It is read through a view with
// the columns that every record type has, so filters, groups, exports, schedules and sealed figures work on it like on anything else. Nobody can write to it here.
import { query } from '../../db/client.js';
import type { Ctx } from '../../lib/context.js';
import { registerDdl } from '../../platform/ddl.js';
import { agencyObjects, agencyPicklists, objectsFor, type ResolvedObject } from '../../platform/engine.js';
import type { FieldDef, ObjectDef, PicklistOption } from '../../platform/types.js';

registerDdl(
  `create or replace view o_audit_entry with (security_invoker = true) as select ('00000000-0000-4000-8000-' || lpad(to_hex(id), 12, '0'))::uuid as id, agency_id, null::timestamptz as deleted_at, at as created_at, at as updated_at, user_id as created_by, user_id as owner_id, '{}'::jsonb as custom,
     at, user_id, user_name, action, object as record_type, record_label, case when object = 'member' and record_id ~ '^[0-9a-f-]{36}$' then record_id::uuid end as member_id, summary, reason, (reason is not null) as reason_given, ip from audit_log`,
);

const field = (key: string, label: string, type: FieldDef['type'], more: Partial<FieldDef> = {}): FieldDef => ({ key, label, type, readOnly: true, ...more });
const AUDIT: ObjectDef = {
  key: 'audit_entry', label: 'Audit entry', plural: 'Audit trail', group: 'compliance', nameField: 'summary', ownAccessRule: true, hidden: true, listColumns: ['at', 'user_id', 'action', 'record_type', 'record_label', 'summary'], defaultSort: { field: 'at', dir: 'desc' },
  fields: [
    field('at', 'Date and time', 'datetime'), field('user_id', 'User', 'user'), field('user_name', 'User name at the time', 'text'), field('action', 'Action', 'picklist', { picklist: 'audit_action' }), field('record_type', 'Record type', 'picklist', { picklist: 'audit_object' }),
    field('record_label', 'Record', 'text'), field('member_id', 'Member', 'lookup', { ref: 'member' }), field('summary', 'Summary', 'text'), field('reason', 'Reason', 'text'), field('reason_given', 'Reason given', 'boolean'), field('ip', 'IP address', 'text'),
  ],
  sections: [],
} as ObjectDef;

/** The sources, with the permission that opens each. */
export const SOURCES = new Map<string, { def: ObjectDef; permission: string }>([['audit_entry', { def: AUDIT, permission: 'audit.view' }]]);
/** Whether this person may read a record type, or a source, in a report. */
export const mayRead = (ctx: Ctx, key: string): boolean => ctx.can(SOURCES.get(key)?.permission ?? `${key}.view`);
const resolved = (def: ObjectDef): ResolvedObject => ({ ...def, base: def, fieldMap: new Map(def.fields.map((f) => [f.key, f])), locked: true } as ResolvedObject);
const READY = [...SOURCES.values()].map((s) => resolved(s.def));

/** The record types and sources a report may read: for a person, with the fields that the role sees. The system's own work names the agency. */
export async function loadObjects(of: Ctx | string): Promise<Map<string, ResolvedObject>> {
  return new Map([...(await (typeof of === 'string' ? agencyObjects(of) : objectsFor(of))), ...READY].map((o) => [o.key, o]));
}

const LABELS: Record<string, string> = { view: 'Viewed', create: 'Created', update: 'Changed', delete: 'Deleted', restore: 'Restored', export: 'Exported', print: 'Printed', download: 'Downloaded', disclose: 'Disclosed', disclosure: 'Disclosed', search: 'Searched', setup: 'Setup changed', emergency_access: 'Emergency access', after_hours_access: 'Access after hours', import: 'Imported', merge: 'Merged', unmerge: 'Merge undone', approve: 'Approved', refused: 'Refused', message: 'Message sent', assistant: 'Assistant used', read: 'Read', send: 'Sent', share: 'Shared', document_share: 'Document shared', records_released: 'Records released', security: 'Security changed', security_event: 'Security event' };
const words = (key: string) => LABELS[key] ?? key.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
/** The agency's lists, and the words for what stands in the audit trail there: the actions and record types that occur. */
export async function reportPicklists(agencyId: string, objects?: Map<string, ResolvedObject>): Promise<Map<string, PicklistOption[]>> {
  const lists = new Map((await agencyPicklists(agencyId)).map((p) => [p.key, p.options])); const types = objects ?? await loadObjects(agencyId);
  const seen = async (column: 'action' | 'object') => (await query<{ v: string }>(`with recursive x as ((select min(${column}) as v from audit_log where agency_id = $1) union all select (select min(${column}) from audit_log where agency_id = $1 and ${column} > x.v) from x where x.v is not null) select v from x where v is not null`, [agencyId])).map((r) => r.v);
  const [actions, kinds] = await Promise.all([seen('action'), seen('object')]);
  lists.set('audit_action', [...new Set([...Object.keys(LABELS), ...actions])].map((value) => ({ value, label: words(value) }))); lists.set('audit_object', kinds.map((value) => ({ value, label: types.get(value)?.label ?? words(value) })));
  return lists;
}
/** For the report builder: the sources this person may read, with the choices of their lists. */
export async function sourcesFor(ctx: Ctx) {
  const mine = [...SOURCES].filter(([key]) => mayRead(ctx, key)); if (!mine.length) return { objects: [], picklists: {} };
  const lists = await reportPicklists(ctx.agency.id); return { objects: mine.map(([, s]) => s.def), picklists: Object.fromEntries(['audit_action', 'audit_object'].map((k) => [k, lists.get(k) ?? []])) };
}
