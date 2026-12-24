// “Where is this used?”: every place of an agency's setup that names a field. Each kind of setup is one line here. A place that would stop working, or
// quietly answer something else, without the field blocks its removal; a page or a list only shows one field less.
import { query } from '../../db/client.js';
import type { Ctx } from '../../lib/context.js';
import { count } from '../../lib/words.js';
import { agencyObjects } from '../../platform/engine.js';
import { getPicklist } from '../../platform/registry.js';
import type { PicklistOption } from '../../platform/types.js';

export interface FieldUse { kind: string; name: string; /** Page where it can be changed. */ to: string | null; blocks: boolean }
interface Place { kind: string; blocks: boolean; to: (id: string) => string | null; /** Rows with id, name and the text that may name the field. $1 agency, $2 record type. `path` when fields stand there behind the record type (member.c_x). */ sql: string; path?: true }
const PLACES: Place[] = [
  { kind: 'Report', blocks: true, to: (id) => `/reports/${id}`, sql: `select id::text, name, definition::text as text from report where agency_id = $1 and deleted_at is null and (definition->>'object' = $2 or definition::text like '%.%')` },
  { kind: 'Dashboard', blocks: true, to: () => '/reports', sql: `select id::text, name, definition::text as text from dashboard where agency_id = $1 and deleted_at is null and definition::text like '%"' || $2 || '"%'` },
  { kind: 'Automation rule', blocks: true, to: () => '/setup/automation', sql: `select id::text, name, body::text as text from auto_rule where agency_id = $1 and deleted_at is null and object = $2` },
  { kind: 'Approval', blocks: true, to: () => '/setup/approvals', sql: `select id::text, name, body::text as text from approval_process where agency_id = $1 and object = $2` },
  { kind: 'Workflow', blocks: true, to: () => '/setup/workflows', sql: `select distinct on (d.id) d.id::text, d.name, v.body::text as text from wf_definition d join wf_definition_version v on v.definition_id = d.id where d.agency_id = $1 and d.status <> 'archived' and v.version >= coalesce(d.published_version, 0) and $2::text is not null order by d.id, v.version desc` },
  { kind: 'Member group', blocks: true, to: (id) => `/member-groups/${id}`, sql: `select id::text, name, filters::text as text from o_member_group where agency_id = $1 and deleted_at is null and $2 = 'member'` },
  { kind: 'Import mapping', blocks: false, to: () => null, sql: `select id::text, name, mapping::text as text from import_mapping where agency_id = $1 and object = $2` },
  { kind: 'File layout', blocks: true, to: () => null, sql: `select id::text, name, columns::text as text from o_exchange_mapping where agency_id = $1 and deleted_at is null and object = $2` },
  { kind: 'Web form', blocks: true, to: () => '/admin/crm', sql: `select id::text, name, config::text as text from lead_form where agency_id = $1 and active and $2 = 'lead'` },
  { kind: 'Document template', blocks: true, path: true, to: (id) => `/documents/templates/${id}`, sql: `select id::text, name, concat(body, mapping::text) as text from o_document_template where agency_id = $1 and deleted_at is null and $2::text is not null` },
  { kind: 'Message template', blocks: true, path: true, to: () => '/messages/templates', sql: `select id::text, name, concat(subject, ' ', body) as text from o_message_template where agency_id = $1 and deleted_at is null and $2::text is not null` },
  { kind: 'CRM settings', blocks: true, to: () => '/admin/crm', sql: `select 'crm' as id, 'CRM settings' as name, (settings->'crm')::text as text from agency where id = $1 and $2 in ('lead', 'opportunity', 'contact', 'organization')` },
];
const more: Array<(ctx: Ctx, object: string, key: string) => Promise<FieldUse[]>> = [];
/** A module whose own setup names fields in a way that a search in the text would not find. */
export const registerFieldUses = (find: (typeof more)[number]) => { more.push(find); };

export async function usesOf(ctx: Ctx, object: string, key: string): Promise<FieldUse[]> {
  const custom = key.startsWith('c_'); const word = `(^|[^a-z0-9_])${key}([^a-z0-9_]|$)`; const behind = `(^|[^a-z0-9_])${object}[.]${key}([^a-z0-9_]|$)`; const objects = await agencyObjects(ctx.agency.id); const out: FieldUse[] = [];
  // Other fields name it exactly, so they are read and not searched.
  for (const o of objects) for (const f of o.fieldMap.values()) {
    if (o.key === object && f.key === key) continue; const own = f.sql ? (f.needs?.().fields ?? []) : []; const me = objects.find((x) => x.key === object)?.fieldMap.get(key); const to = `/setup/objects/${o.key}?field=${f.key}`;
    const reads = (custom && me && own.includes(me)) || Boolean(!custom && f.formula && new RegExp(o.key === object ? `\\[${key}\\]` : `\\.${key}\\]`).test(f.formula)) || Boolean(f.rollup?.object === object && [f.rollup.field, f.rollup.of, ...(f.rollup.filters ?? []).map((x) => x.field)].includes(key));
    if (reads) out.push({ kind: f.rollup ? 'Total' : 'Formula', name: `${o.label}: ${f.label}`, to, blocks: true }); else if (o.key === object && (f.dependsOn?.field === key || f.after === key || f.visibleWhen?.field === key)) out.push({ kind: 'Field', name: `${o.label}: ${f.label}`, to, blocks: true });
  }
  const stage = objects.find((o) => o.key === object); const list = stage?.stageField ? stage.fieldMap.get(stage.stageField)?.picklist : undefined;
  if (list) { const [mine] = await query<{ options: PicklistOption[] }>(`select options from picklist_override where agency_id = $1 and key = $2`, [ctx.agency.id, list]); for (const o of mine?.options ?? getPicklist(list)?.options ?? []) if (o.required?.includes(key)) out.push({ kind: 'Stage', name: o.label, to: '/admin/crm/pipelines', blocks: true }); }
  const found = await Promise.all(PLACES.map(async (p) => (await query<{ id: string; name: string | null }>(`select id, name from (${p.sql}) x where text ~ $3 order by name limit 50`, [ctx.agency.id, object, p.path && !custom ? behind : word])).map((r) => ({ kind: p.kind, name: r.name ?? 'Untitled', to: p.to(r.id), blocks: p.blocks }))));
  out.push(...found.flat());
  const views = await query<{ name: string; mine: boolean; shared: boolean }>(`select name, coalesce(user_id = $3, false) as mine, user_id is null as shared from saved_view where agency_id = $1 and object = $2 and config::text ~ $4 order by name`, [ctx.agency.id, object, ctx.user.id, word]);
  out.push(...views.filter((v) => v.shared || v.mine).map((v) => ({ kind: 'Saved view', name: v.name, to: `/o/${object}`, blocks: v.shared }))); const others = views.filter((v) => !v.shared && !v.mine).length; if (others) out.push({ kind: 'Saved view', name: `${count(others, 'view')} of other people`, to: null, blocks: false });
  for (const find of more) out.push(...(await find(ctx, object, key))); return out;
}

/** Places of the setup that name one value of a picklist. Other fields are read; the rest is searched for the stored value in quotes. */
export async function usesOfValue(ctx: Ctx, list: string, value: string): Promise<FieldUse[]> {
  const objects = await agencyObjects(ctx.agency.id); const holders = objects.filter((o) => [...o.fieldMap.values()].some((f) => f.picklist === list)); const out = new Map<string, FieldUse>(); const add = (u: FieldUse) => out.set(`${u.kind}|${u.name}`, u);
  for (const o of holders) for (const f of o.fieldMap.values()) {
    const parent = f.dependsOn && o.fieldMap.get(f.dependsOn.field)?.picklist === list && f.dependsOn.map[value]?.length; const child = f.picklist === list && f.dependsOn && Object.values(f.dependsOn.map).some((x) => x.includes(value));
    if ((f.picklist === list && [f.default].flat().includes(value)) || parent || child || (f.visibleWhen && o.fieldMap.get(f.visibleWhen.field)?.picklist === list && f.visibleWhen.in.includes(value))) add({ kind: 'Field', name: `${o.label}: ${f.label}`, to: `/setup/objects/${o.key}?field=${f.key}`, blocks: true });
  }
  const fields = holders.flatMap((o) => [...o.fieldMap.values()].filter((f) => f.picklist === list) .map((f) => ({ object: o.key, key: f.key === o.stageField ? `(${f.key}|stage_changed)` : f.key }))); const text = `"${value}"`;
  // The value counts only where the same text also names a field with this list: “other” stands in many lists.
  await Promise.all(fields.flatMap(({ object, key }) => PLACES.filter((p) => !p.path).map(async (p) => { for (const r of await query<{ id: string; name: string | null }>(`select id, name from (${p.sql}) x where position($3 in text) > 0 and text ~ $4 order by name limit 50`, [ctx.agency.id, object, text, `(^|[^a-z0-9_])${key}([^a-z0-9_]|$)`])) add({ kind: p.kind, name: r.name ?? 'Untitled', to: p.to(r.id), blocks: p.blocks }); })));
  return [...out.values()].sort((a, b) => a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name));
}
