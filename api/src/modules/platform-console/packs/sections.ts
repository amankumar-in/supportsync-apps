// One handler per kind of configuration a pack can carry. Each handler knows how to read that configuration out of
// an agency (through an allow-list of keys), check an item against a target agency, apply it and put back what was there.
// Wherever the owning module has functions for a change, those are used instead of writing to its tables.
import { lockOf } from '../../../platform/staff-roles.js';
import { randomUUID } from 'node:crypto';
import { checkProcess, forgetProcesses, saveProcess, type Gate } from '../../workflow/approvals.js';
import { count } from '../../../lib/words.js';
import { query } from '../../../db/client.js';
import { now } from '../../../lib/clock.js';
import type { Ctx } from '../../../lib/context.js';
import { badRequest } from '../../../lib/errors.js';
import { createRecord, deleteRecord, updateRecord } from '../../../platform/engine.js';
import { FIELD_SETTINGS } from '../../../platform/fields.js';
import { allPermissionKeys } from '../../../platform/permissions.js';
import { getObject, getPicklist, slug } from '../../../platform/registry.js';
import { createForm, saveFormDraft } from '../../clinical/forms.js';
import { installLibrary, UNTOUCHED } from '../../reports/library.js';
import { createReport, deleteReport, updateReport } from '../../reports/store.js';
import { ruleEntry, ruleProblem } from '../../programs/rule-catalog.js';
import { saveView } from '../../reports/views.js';
import { checkRule, forgetRules, saveRule } from '../../workflow/automation.js';
import { checkBody, createDefinition, getVersion, publishDraft, saveDraft, updateDefinition } from '../../workflow/definitions.js';
import type { Actor } from '../../workflow/runtime.js';
import { ensureWorkflowTables } from '../../workflow/store.js';
import type { Operator } from '../access.js';
import type { AgencyRecord } from '../tenant-info.js';
import type { ItemCheck } from './diff.js';
import { pick, scanValue, SECTION_KEYS, type LeftOut, type PackContent, type PackItem, type PackRef, type SectionKey } from './safety.js';
import { SOURCES } from '../../reports/sources.js';

type Row = Record<string, unknown>;

/** The Operator acting inside one agency for a configuration or import job. Every write is audited under this name. */
export function operatorCtx(agency: AgencyRecord, operator: Pick<Operator, 'user' | 'ip'> & { userAgent?: string }, what = 'SupportSync'): Ctx {
  const permissions = new Set(allPermissionKeys());
  return {
    user: { id: operator.user.id, name: `${operator.user.name} (${what})`, email: operator.user.email }, agency: agency as unknown as Ctx['agency'],
    membership: { id: '', role_id: '', team_id: null, title: null, credentials: null, preferences: {} },
    role: { id: '', key: 'supportsync_operator', name: 'SupportSync', record_access: 'all' }, permissions, can: () => true, ip: operator.ip, userAgent: operator.userAgent ?? 'console',
  };
}

/** What a handler needs to know about the agency it is reading or changing. Loaded once per preview or install. */
export interface Env {
  agencyId: string; ctx: Ctx; actor: Actor;
  programs: Array<{ id: string; name: string; code: string | null; type: string | null }>;
  payers: Array<{ id: string; name: string }>;
  roleKeys: Set<string>; listKeys: Set<string>; customFields: Map<string, Set<string>>;
  forms: Map<string, { id: string; standard: boolean; published: boolean }>;
  /** The published service codes of this agency, noted when its codes are read. */
  standardCodes?: Set<string>;
}

export async function loadEnv(agency: AgencyRecord, operator: Pick<Operator, 'user' | 'ip'>): Promise<Env> {
  await ensureWorkflowTables();
  const ctx = operatorCtx(agency, operator, 'SupportSync configuration');
  const [programs, payers, roles, lists, fields, forms] = await Promise.all([
    query<{ id: string; name: string; code: string | null; type: string | null }>(`select id, name, code, type from o_program where agency_id = $1 and deleted_at is null`, [agency.id]),
    query<{ id: string; name: string }>(`select id, name from o_payer where agency_id = $1 and deleted_at is null`, [agency.id]),
    query<{ key: string }>(`select key from role where agency_id = $1`, [agency.id]),
    query<{ key: string }>(`select key from picklist_override where agency_id = $1`, [agency.id]),
    query<{ object: string; key: string }>(`select object, key from custom_field where agency_id = $1`, [agency.id]),
    query<{ id: string; key: string; standard: boolean | null; published_version: number | null }>(`select id, key, standard, published_version from o_form_definition where agency_id = $1 and deleted_at is null`, [agency.id]),
  ]);
  const customFields = new Map<string, Set<string>>();
  for (const f of fields) customFields.set(f.object, (customFields.get(f.object) ?? new Set()).add(f.key));
  return {
    agencyId: agency.id, ctx, actor: { id: ctx.user.id, name: ctx.user.name }, programs, payers, roleKeys: new Set(roles.map((r) => r.key)), listKeys: new Set(lists.map((l) => l.key)), customFields,
    forms: new Map(forms.map((f) => [f.key, { id: f.id, standard: Boolean(f.standard), published: Boolean(f.published_version) }])),
  };
}

export interface Handler {
  key: SectionKey;
  /** What the section holds, in one plain sentence, for the export and install screens. */
  about: string;
  read(env: Env): Promise<{ items: PackItem[]; leftOut: LeftOut[] }>;
  /** Keys of what every agency gets from SupportSync and nobody changed here. It is not carried in a pack. */
  standard?(env: Env): Promise<Set<string>>;
  check(item: PackItem, existing: PackItem | null, env: Env, pack: PackContent): ItemCheck;
  apply(env: Env, item: PackItem): Promise<void>;
  /** The key of an item by its content, where the key follows the content. */
  keyOf?(data: Row): string;
  /** Puts back what was there before (or removes the item when there was nothing). */
  restore(env: Env, key: string, before: PackItem | null): Promise<void>;
}

const ok = (): ItemCheck => ({ problems: [], warnings: [], mapping: [] });
const text = (v: unknown) => (typeof v === 'string' ? v : '');
const norm = (v: unknown) => text(v).trim().toLowerCase();
const CUSTOM_TYPES = ['text', 'textarea', 'richtext', 'number', 'currency', 'percent', 'date', 'datetime', 'boolean', 'picklist', 'multipicklist', 'email', 'phone', 'url', 'lookup', 'user', 'tags', 'time', 'autonumber'];

/** Keeps the items that are safe to carry and lists the rest with the reason. */
function sift(section: SectionKey, items: PackItem[], extra: LeftOut[] = []): { items: PackItem[]; leftOut: LeftOut[] } {
  const kept: PackItem[] = []; const leftOut = [...extra];
  for (const item of items) {
    const found = scanValue({ data: item.data, refs: item.refs ?? {} });
    if (found.length) leftOut.push({ section, label: item.label, reason: `It refers to ${found[0]!.reason}, which can’t be copied to another agency.` });
    else kept.push(item);
  }
  kept.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  return { items: kept, leftOut };
}

// ---------- Programs and payers are carried by code and name ----------

export function resolveRef(ref: PackRef, env: Pick<Env, 'programs' | 'payers'>): { id: string | null; line: string } {
  if (ref.kind === 'payer') {
    const hit = env.payers.filter((p) => norm(p.name) === norm(ref.name));
    return hit.length === 1 ? { id: hit[0]!.id, line: `Payer “${ref.name}” is matched to this agency’s payer “${hit[0]!.name}”.` } : { id: null, line: hit.length ? `This agency has more than one payer called “${ref.name}”.` : `This agency has no payer called “${ref.name}”. Add the payer first.` };
  }
  const byCode = ref.code ? env.programs.filter((p) => norm(p.code) === norm(ref.code)) : [];
  const byName = env.programs.filter((p) => norm(p.name) === norm(ref.name));
  const byType = ref.type ? env.programs.filter((p) => p.type === ref.type) : [];
  const hit = byCode.length === 1 ? byCode[0]! : byName.length === 1 ? byName[0]! : byType.length === 1 ? byType[0]! : null;
  if (hit) return { id: hit.id, line: `Program “${ref.name}” is matched to this agency’s program “${hit.name}”${byCode.length === 1 ? ' by its short code' : byName.length === 1 ? ' by name' : ' (the only program of that type)'}.` };
  return { id: null, line: byType.length > 1 ? `This agency has ${count(byType.length, 'program')} of that type and none is called “${ref.name}”. Rename one or add the program first.` : `This agency has no program called “${ref.name}”. Add the program first.` };
}

function checkRefs(item: PackItem, env: Env, out: ItemCheck, pack?: PackContent): void {
  for (const ref of Object.values(item.refs ?? {})) {
    // A program that comes with the same pack is there by the time it is needed.
    if (ref.kind === 'program' && !resolveRef(ref, env).id && (pack?.sections.programs ?? []).some((p) => norm(p.data.name) === norm(ref.name))) { out.mapping.push(`Program “${ref.name}” comes with this pack.`); continue; }
    const { id, line } = resolveRef(ref, env);
    if (id) out.mapping.push(line); else out.problems.push(line);
  }
}

// ---------- Dropdown lists ----------

/** Who may move a record to a stage is not carried: an agency's own roles do not exist in another one, and a stage nobody may enter would stop its work. */
const picklists: Handler = {
  key: 'picklists', about: 'The agency’s own values, names, colors and order for dropdown lists.',
  async read(env) {
    const rows = await query<{ key: string; options: Row[] }>(`select key, options from picklist_override where agency_id = $1 order by key`, [env.agencyId]);
    return sift('picklists', rows.map((r) => ({ key: r.key, label: getPicklist(r.key)?.label ?? r.key.replace(/^custom\./, 'Custom list: '), data: { options: (r.options ?? []).map((o) => pick(o, ['value', 'label', 'color', 'active', 'closed', 'outcome', 'pipelines', 'probability', 'forecast', 'stale_days', 'guidance', 'required', 'moves_to', 'in_stage', 'start_date', 'end_date', 'counts_as', 'reverse', 'forward_only'])) } })));
  },
  check(item) {
    const out = ok(); const base = getPicklist(item.key);
    if (!base && !item.key.startsWith('custom.')) out.problems.push('This version of SupportSync has no dropdown list with this key.');
    if (base?.locked) out.problems.push('This list follows an outside standard or controls how the software works, so its values are fixed.');
    const options = Array.isArray(item.data.options) ? (item.data.options as Row[]) : [];
    if (!options.length || options.some((o) => !text(o.value) || !text(o.label))) out.problems.push('Every value needs a stored value and a name.');
    if (new Set(options.map((o) => o.value)).size !== options.length) out.problems.push('The same value is listed twice.');
    return out;
  },
  async apply(env, item) {
    await query(`insert into picklist_override (agency_id, key, options, updated_at) values ($1,$2,$3,$4) on conflict (agency_id, key) do update set options = excluded.options, updated_at = excluded.updated_at`, [env.agencyId, item.key, JSON.stringify(item.data.options), now()]);
  },
  async restore(env, key, before) {
    if (before) await picklists.apply(env, before);
    else await query(`delete from picklist_override where agency_id = $1 and key = $2`, [env.agencyId, key]);
  },
};

// ---------- Custom fields ----------

const customFields: Handler = {
  key: 'custom_fields', about: 'Custom fields on record types. Only field definitions are copied, never saved values.',
  async read(env) {
    const rows = await query<Row>(`select object, key, label, type, config, section, position, active from custom_field where agency_id = $1 and deleted_at is null order by object, key`, [env.agencyId]);
    return sift('custom_fields', rows.map((r) => ({
      key: `${r.object}.${r.key}`, label: `${getObject(String(r.object))?.label ?? r.object}: ${r.label}`,
      data: { ...pick(r, ['object', 'key', 'label', 'type', 'section', 'position', 'active']), config: pick((r.config ?? {}) as Row, FIELD_SETTINGS) },
    })));
  },
  check(item, existing, env, pack) {
    const out = ok(); const d = item.data; const def = getObject(text(d.object));
    if (!def) { out.problems.push(`This version of SupportSync has no record type “${text(d.object)}”.`); return out; }
    if (!/^[a-z][a-z0-9_]*$/.test(text(d.key)) || item.key !== `${d.object}.${d.key}`) out.problems.push('The field key is not valid.');
    if (!CUSTOM_TYPES.includes(text(d.type))) out.problems.push(`“${text(d.type)}” is not a field type an agency can add.`);
    if (def.fields.some((f) => f.key === d.key)) out.problems.push(`${def.label} already has a built-in field with the key “${text(d.key)}”.`);
    if (existing && existing.data.type !== d.type) out.problems.push(`This agency already has this field as a different type (${text(existing.data.type)}). Values already saved would not fit.`);
    const config = (d.config ?? {}) as Row;
    if (config.ref && !getObject(text(config.ref))) out.problems.push(`It links to a record type that does not exist here (${text(config.ref)}).`);
    if (d.type === 'lookup' && !config.ref) out.problems.push('A link field must say which record type it links to.');
    if ((d.type === 'picklist' || d.type === 'multipicklist')) {
      const list = text(config.picklist);
      if (!list) out.problems.push('A dropdown field must name its list.');
      else if (!getPicklist(list) && !env.listKeys.has(list) && !(pack.sections.picklists ?? []).some((p) => p.key === list)) out.problems.push(`Its dropdown list (${list}) is not in this agency and not in this pack. Include “Dropdown list values” in the pack.`);
    }
    return out;
  },
  async apply(env, item) {
    const d = item.data;
    await query(
      `insert into custom_field (agency_id, object, key, label, type, config, section, position, active, created_at, updated_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$10)
       on conflict (agency_id, object, key) do update set label = excluded.label, config = excluded.config, section = excluded.section, position = excluded.position, active = excluded.active, updated_at = excluded.updated_at`,
      [env.agencyId, d.object, d.key, d.label, d.type, JSON.stringify(d.config ?? {}), d.section ?? null, d.position ?? 100, d.active ?? true, now()],
    );
  },
  async restore(env, key, before) {
    if (before) return customFields.apply(env, before);
    const [object, ...rest] = key.split('.');
    await query(`delete from custom_field where agency_id = $1 and object = $2 and key = $3`, [env.agencyId, object, rest.join('.')]);
  },
};

// ---------- Record type names and page layouts ----------

const OVERRIDE_KEYS = ['label', 'plural', 'fieldLabels', 'fieldHelp', 'hiddenFields', 'requiredFields', 'sections', 'listColumns', 'fieldSettings'] as const;
const SYSTEM_FIELDS = ['owner_id', 'created_at', 'updated_at', 'created_by', 'updated_by'];

const recordTypes: Handler = {
  key: 'record_types', about: 'Your names for record types and fields, hidden and required fields, page layouts, and default list columns.',
  async read(env) {
    const rows = await query<{ object: string; config: Row }>(`select object, config from object_override where agency_id = $1 order by object`, [env.agencyId]);
    return sift('record_types', rows.filter((r) => Object.keys(pick(r.config ?? {}, OVERRIDE_KEYS)).length).map((r) => ({ key: r.object, label: getObject(r.object)?.plural ?? r.object, data: pick(r.config ?? {}, OVERRIDE_KEYS) })));
  },
  check(item, _existing, env, pack) {
    const out = ok(); const def = getObject(item.key);
    if (!def) { out.problems.push(`This version of SupportSync has no record type “${item.key}”.`); return out; }
    const d = item.data;
    const known = new Set([...def.fields.map((f) => f.key), ...SYSTEM_FIELDS, ...(env.customFields.get(def.key) ?? []), ...(pack.sections.custom_fields ?? []).filter((f) => f.data.object === def.key).map((f) => text(f.data.key))]);
    const required = new Set(def.fields.filter((f) => f.required).map((f) => f.key));
    if (Array.isArray(d.hiddenFields) && d.hiddenFields.some((k) => required.has(String(k)))) out.problems.push('It hides a field that is always required.');
    const used = [...(Array.isArray(d.sections) ? (d.sections as Array<{ fields?: unknown[] }>).flatMap((s) => s.fields ?? []) : []), ...(Array.isArray(d.listColumns) ? d.listColumns : []), ...(Array.isArray(d.hiddenFields) ? d.hiddenFields : []), ...(Array.isArray(d.requiredFields) ? d.requiredFields : []), ...Object.keys((d.fieldLabels ?? {}) as Row)].map(String);
    const missing = [...new Set(used.filter((k) => !known.has(k)))];
    if (missing.length) out.warnings.push(`It mentions ${missing.length === 1 ? 'a field' : 'fields'} this agency does not have (${missing.slice(0, 6).join(', ')}). Those will not appear until the field exists; include “Custom fields” in the pack if they are custom fields.`);
    return out;
  },
  async apply(env, item) {
    await query(`insert into object_override (agency_id, object, config, updated_at) values ($1,$2,$3,$4) on conflict (agency_id, object) do update set config = excluded.config, updated_at = excluded.updated_at`, [env.agencyId, item.key, JSON.stringify(pick(item.data, OVERRIDE_KEYS)), now()]);
  },
  async restore(env, key, before) {
    if (before) await recordTypes.apply(env, before);
    else await query(`delete from object_override where agency_id = $1 and object = $2`, [env.agencyId, key]);
  },
};

// ---------- Shared list views ----------

const savedViews: Handler = {
  key: 'saved_views', about: 'List views shared with the whole agency (filters, columns, sort and layout). A person’s private views are never copied.',
  async read(env) {
    const rows = await query<Row>(`select object, name, config, position from saved_view where agency_id = $1 and user_id is null order by object, position, name`, [env.agencyId]);
    return sift('saved_views', rows.map((r) => ({ key: `${r.object}:${slug(String(r.name))}`, label: `${getObject(String(r.object))?.plural ?? r.object}: ${r.name}`, data: { object: r.object, name: r.name, config: r.config ?? {}, position: r.position ?? 0 } })));
  },
  check(item) {
    const out = ok();
    if (!getObject(text(item.data.object))) out.problems.push(`This version of SupportSync has no record type “${text(item.data.object)}”.`);
    if (!text(item.data.name)) out.problems.push('The view has no name.');
    return out;
  },
  async apply(env, item) {
    const d = item.data;
    const [existing] = await query<{ id: string }>(`select id from saved_view where agency_id = $1 and object = $2 and user_id is null and regexp_replace(regexp_replace(lower(name), '[^a-z0-9]+', '_', 'g'), '^_+|_+$', '', 'g') = $3 limit 1`, [env.agencyId, d.object, item.key.split(':').slice(1).join(':')]);
    if (existing) await query(`update saved_view set name = $2, config = $3, position = $4, updated_at = $5 where id = $1`, [existing.id, d.name, JSON.stringify(d.config ?? {}), d.position ?? 0, now()]);
    else await query(`insert into saved_view (agency_id, user_id, object, name, config, position, created_at, updated_at) values ($1,null,$2,$3,$4,$5,$6,$6)`, [env.agencyId, d.object, d.name, JSON.stringify(d.config ?? {}), d.position ?? 0, now()]);
  },
  async restore(env, key, before) {
    if (before) return savedViews.apply(env, before);
    const [object, ...rest] = key.split(':');
    await query(`delete from saved_view where agency_id = $1 and object = $2 and user_id is null and regexp_replace(regexp_replace(lower(name), '[^a-z0-9]+', '_', 'g'), '^_+|_+$', '', 'g') = $3`, [env.agencyId, object, rest.join(':')]);
  },
};

// ---------- Role templates (never the people who hold them) ----------

const roles: Handler = {
  key: 'roles', about: 'Roles with their permissions and record access. The people who hold each role are never copied.',
  async read(env) {
    const rows = await query<Row>(`select key, name, description, permissions, record_access, based_on from role where agency_id = $1 and retired_at is null order by key`, [env.agencyId]);
    return sift('roles', rows.map((r) => ({ key: String(r.key), label: String(r.name), data: { name: r.name, ...(r.description ? { description: r.description } : {}), permissions: [...((r.permissions ?? []) as string[])].sort(), recordAccess: r.record_access, ...(r.based_on ? { basedOn: r.based_on } : {}) } })));
  },
  check(item, existing) {
    const out = ok(); const d = item.data;
    if (!/^[a-z][a-z0-9_]{1,79}$/.test(item.key)) out.problems.push('The role key is not valid.');
    if (!['own', 'team', 'all'].includes(text(d.recordAccess))) out.problems.push('Record access must be own, team or all.');
    const wanted = Array.isArray(d.permissions) ? d.permissions.map(String) : [];
    const valid = new Set(allPermissionKeys());
    const unknown = wanted.filter((p) => !valid.has(p));
    if (unknown.length) out.problems.push(`It grants ${unknown.length === 1 ? 'a permission' : 'permissions'} this version of SupportSync does not have (${unknown.slice(0, 5).join(', ')}).`);
    const had = existing && Array.isArray(existing.data.permissions) ? existing.data.permissions.map(String) : [];
    for (const key of ['setup.roles', 'setup.users']) if (had.includes(key) && !wanted.includes(key)) out.problems.push(`It would take “${key === 'setup.roles' ? 'Manage roles and permissions' : 'Manage users, teams and invitations'}” away from a role that has it today. The agency could lock itself out; change this in the agency’s Setup instead.`);
    const removed = had.filter((p) => !wanted.includes(p)).length;
    if (removed) out.warnings.push(`People who hold this role lose ${removed} permission${removed === 1 ? '' : 's'}.`);
    return out;
  },
  async apply(env, item) {
    const d = item.data;
    await query(
      `insert into role (agency_id, key, name, description, permissions, record_access, system, based_on, created_at, updated_at) values ($1,$2,$3,$4,$5,$6,false,$8,$7,$7)
       on conflict (agency_id, key) do update set name = excluded.name, description = excluded.description, permissions = excluded.permissions, record_access = excluded.record_access, retired_at = null, updated_at = excluded.updated_at`,
      [env.agencyId, item.key, d.name, d.description ?? null, ((d.permissions ?? []) as string[]).filter((p) => !lockOf({ key: item.key, based_on: (d.basedOn as string | undefined) ?? null }, p)), d.recordAccess ?? 'own', now(), d.basedOn ?? null],
    );
  },
  async restore(env, key, before) {
    if (before) return roles.apply(env, before);
    const [used] = await query<{ n: number }>(`select count(*)::int as n from (select role_id from membership where agency_id = $1 union all select role_id from staff_role where agency_id = $1) m join role r on r.id = m.role_id where r.key = $2`, [env.agencyId, key]);
    if (used && used.n > 0) throw badRequest(`${used.n} ${used.n === 1 ? 'person holds' : 'people hold'} this role now. Move them to another role first.`);
    await query(`update role set retired_at = $3 where agency_id = $1 and key = $2 and system = false and assigned_at is not null`, [env.agencyId, key, now()]); await query(`delete from role where agency_id = $1 and key = $2 and system = false and assigned_at is null`, [env.agencyId, key]);
  },
};

// ---------- Workflows ----------

interface DefRow { id: string; key: string; name: string; description: string | null; subject_object: string; program_id: string | null; payer_id: string | null; auto_start: boolean; status: string; published_version: number | null }

function refsOf(env: Env, programId: string | null, payerId: string | null): Record<string, PackRef> | undefined {
  const refs: Record<string, PackRef> = {};
  const program = env.programs.find((p) => p.id === programId); const payer = env.payers.find((p) => p.id === payerId);
  if (program) refs.program = { kind: 'program', name: program.name, code: program.code, type: program.type };
  if (payer) refs.payer = { kind: 'payer', name: payer.name };
  return Object.keys(refs).length ? refs : undefined;
}
const refId = (item: PackItem, name: string, env: Env): string | null => (item.refs?.[name] ? resolveRef(item.refs[name]!, env).id : null);

const workflows: Handler = {
  key: 'workflows', about: 'Published workflows: phases, steps, responsibilities, deadlines and branches. Running workflows on members are never copied.',
  async read(env) {
    const defs = await query<DefRow>(`select id, key, name, description, subject_object, program_id, payer_id, auto_start, status, published_version from wf_definition where agency_id = $1 and status = 'active' order by key`, [env.agencyId]);
    const items: PackItem[] = []; const leftOut: LeftOut[] = [];
    for (const def of defs) {
      if (!def.published_version) { leftOut.push({ section: 'workflows', label: def.name, reason: 'It has never been published. Only published workflows are copied.' }); continue; }
      const version = await getVersion(def.id, 'published');
      items.push({ key: def.key, label: def.name, data: { name: def.name, ...(def.description ? { description: def.description } : {}), subjectObject: def.subject_object, autoStart: def.auto_start, body: version.body as unknown as Row }, refs: refsOf(env, def.program_id, def.payer_id) });
    }
    return sift('workflows', items, leftOut);
  },
  check(item, _existing, env, pack) {
    const out = ok(); const d = item.data;
    if (!getObject(text(d.subjectObject))) out.problems.push(`It runs on a record type that does not exist here (${text(d.subjectObject)}).`);
    try { const { problems } = checkBody(d.body); if (problems.length) out.problems.push(`The workflow has problems that stop it being published: ${problems.slice(0, 4).join(' ')}`); } catch { out.problems.push('The workflow definition is not in a shape this version of SupportSync can read.'); }
    checkRefs(item, env, out, pack);
    out.warnings.push('Members already on an earlier version stay on it until the agency moves them.');
    return out;
  },
  async apply(env, item) {
    const d = item.data;
    const programId = refId(item, 'program', env); const payerId = refId(item, 'payer', env);
    let [def] = await query<DefRow>(`select * from wf_definition where agency_id = $1 and key = $2`, [env.agencyId, item.key]);
    if (!def) {
      const made = await createDefinition(env.agencyId, env.actor, { name: text(d.name), description: (d.description as string | undefined) ?? null, subjectObject: text(d.subjectObject), programId, payerId, autoStart: d.autoStart !== false });
      def = made.definition as unknown as DefRow;
      // The module names the workflow from its title; a pack keeps its own key so later versions of the pack find it again.
      if (def.key !== item.key) await query(`update wf_definition set key = $3 where agency_id = $1 and id = $2`, [env.agencyId, def.id, item.key]);
    } else {
      await updateDefinition(env.agencyId, def.id, env.actor, { name: text(d.name), description: (d.description as string | undefined) ?? null, programId, payerId, autoStart: d.autoStart !== false, status: 'active' });
    }
    await saveDraft(env.agencyId, def.id, env.actor, d.body, 'Installed from a SupportSync configuration pack.');
    await publishDraft(env.agencyId, def.id, env.actor, 'Installed from a SupportSync configuration pack.');
  },
  async restore(env, key, before) {
    const [def] = await query<DefRow>(`select * from wf_definition where agency_id = $1 and key = $2`, [env.agencyId, key]);
    if (!def) return;
    if (!before) { await updateDefinition(env.agencyId, def.id, env.actor, { status: 'archived' }); return; }
    await updateDefinition(env.agencyId, def.id, env.actor, { name: text(before.data.name), description: (before.data.description as string | undefined) ?? null, programId: refId(before, 'program', env), payerId: refId(before, 'payer', env), autoStart: before.data.autoStart !== false });
    await saveDraft(env.agencyId, def.id, env.actor, before.data.body, 'Restored by rolling back a configuration pack.');
    await publishDraft(env.agencyId, def.id, env.actor, 'Restored by rolling back a configuration pack.');
  },
};

// ---------- Automation rules ----------

interface RuleLite { id: string; name: string; description: string | null; object: string; category: string; enabled: boolean; body: Row; seed_key: string | null }
const ruleKey = (r: Pick<RuleLite, 'seed_key' | 'name'>) => r.seed_key ?? slug(r.name).slice(0, 80);
const liveRules = (agencyId: string) => query<RuleLite>(`select id, name, description, object, category, enabled, body, seed_key from auto_rule where agency_id = $1 and deleted_at is null order by created_at`, [agencyId]);

const automationRules: Handler = {
  key: 'automation_rules', about: 'Automation rules: triggers, conditions, and actions. Each agency chooses whether a rule is on.',
  async read(env) {
    const rows = await liveRules(env.agencyId);
    return sift('automation_rules', rows.map((r) => ({ key: ruleKey(r), label: r.name, data: { name: r.name, ...(r.description ? { description: r.description } : {}), object: r.object, category: r.category, body: r.body } })));
  },
  check(item, existing, env, pack) {
    const out = ok(); const d = item.data;
    if (!getObject(text(d.object))) { out.problems.push(`It works on a record type that does not exist here (${text(d.object)}).`); return out; }
    try { checkRule(text(d.object), d.body); } catch (error) { out.problems.push(`The rule would be refused: ${error instanceof Error ? error.message.slice(0, 200) : 'it is not in a shape this version can read'}`); }
    if (existing && existing.data.object !== d.object) out.problems.push('This agency has a rule with the same key on a different record type.');
    const packRoles = new Set((pack.sections.roles ?? []).map((r) => r.key));
    const wanted = [...JSON.stringify(d.body).matchAll(/"roleKey":"([^"]+)"/g)].map((m) => m[1]!).filter((k) => !env.roleKeys.has(k) && !packRoles.has(k));
    if (wanted.length) out.warnings.push(`It assigns work to ${wanted.length === 1 ? 'a role' : 'roles'} this agency doesn’t have (${[...new Set(wanted)].join(', ')}). The rule has no assignee until the role exists.`);
    if (!existing) out.warnings.push('A new rule arrives switched off. The agency switches it on in Setup when it is ready.');
    return out;
  },
  async apply(env, item) {
    const d = item.data;
    const existing = (await liveRules(env.agencyId)).find((r) => ruleKey(r) === item.key);
    await saveRule(env.ctx, existing?.id ?? null, { name: text(d.name), description: (d.description as string | undefined) ?? null, object: text(d.object), category: text(d.category) || 'automation', enabled: existing ? existing.enabled : false, body: d.body, seedKey: item.key });
  },
  async restore(env, key, before) {
    const existing = (await liveRules(env.agencyId)).find((r) => ruleKey(r) === key);
    if (!existing) return;
    if (before) { await saveRule(env.ctx, existing.id, { name: text(before.data.name), description: (before.data.description as string | undefined) ?? null, object: text(before.data.object), category: text(before.data.category) || 'automation', enabled: existing.enabled, body: before.data.body }); return; }
    await query(`update auto_rule set deleted_at = $3, enabled = false, updated_at = $3 where agency_id = $1 and id = $2`, [env.agencyId, existing.id, now()]);
    forgetRules(env.agencyId);
  },
};

// ---------- Forms ----------

const forms: Handler = {
  key: 'forms', about: 'The agency’s own forms (note templates, assessments, intake forms). Built-in SupportSync forms and completed forms are never copied.',
  async read(env) {
    const rows = await query<Row>(`select key, name, category, description, note_types, draft, license_status, program_id from o_form_definition where agency_id = $1 and deleted_at is null and standard is not true order by key`, [env.agencyId]);
    const items: PackItem[] = []; const leftOut: LeftOut[] = [];
    for (const r of rows) {
      if (r.license_status === 'permission_needed') { leftOut.push({ section: 'forms', label: String(r.name), reason: 'Its owner requires permission for each use, so it cannot be copied to another agency.' }); continue; }
      if (!r.draft) { leftOut.push({ section: 'forms', label: String(r.name), reason: 'It has no content yet.' }); continue; }
      if (r.program_id) leftOut.push({ section: 'forms', label: String(r.name), reason: 'The form is copied without its “only for this program” limit. Set it again in the target agency.' });
      items.push({ key: String(r.key), label: String(r.name), data: { name: r.name, category: r.category ?? 'other', ...(r.description ? { description: r.description } : {}), note_types: (r.note_types ?? []) as string[], definition: r.draft as Row } });
    }
    return sift('forms', items, leftOut);
  },
  check(item, _existing, env) {
    const out = ok();
    if (!/^[a-z][a-z0-9_]*$/.test(item.key)) out.problems.push('The form’s short key is not valid.');
    if (env.forms.get(item.key)?.standard) out.problems.push('This agency has a standard SupportSync form with the same short key. Standard forms are not replaced by a pack.');
    if (!item.data.definition || typeof item.data.definition !== 'object') out.problems.push('The form has no content.');
    out.warnings.push(env.forms.get(item.key)?.published ? 'The change arrives as a draft. The published version stays in use until the agency publishes the draft.' : 'The form arrives as a draft. The agency publishes it when it is ready.');
    return out;
  },
  async apply(env, item) {
    const d = item.data; const existing = env.forms.get(item.key) ?? (await currentForm(env, item.key));
    if (!existing) { const made = await createForm(env.ctx, { key: item.key, name: text(d.name), category: text(d.category) || 'other', description: (d.description as string | undefined) ?? null, definition: d.definition as never, note_types: (d.note_types ?? []) as string[] }); env.forms.set(item.key, { id: made.form.id, standard: false, published: false }); return; }
    await updateRecord(env.ctx, 'form_definition', existing.id, { name: d.name, category: d.category ?? 'other', description: d.description ?? null, note_types: d.note_types ?? [] }, { system: true });
    await saveFormDraft(env.ctx, existing.id, d.definition as never);
    // The form module names the form from the definition's own title; the pack's name is what the agency should see.
    await updateRecord(env.ctx, 'form_definition', existing.id, { name: d.name }, { system: true });
  },
  async restore(env, key, before) {
    const existing = await currentForm(env, key);
    if (!existing) return;
    if (!before) {
      if (existing.published) throw badRequest('The agency published this form after the install, so it’s kept. Retire it on the agency’s Forms page instead.');
      await deleteRecord(env.ctx, 'form_definition', existing.id, { system: true });
      env.forms.delete(key);
      return;
    }
    await forms.apply(env, before);
  },
};
async function currentForm(env: Env, key: string) {
  const [row] = await query<{ id: string; standard: boolean | null; published_version: number | null }>(`select id, standard, published_version from o_form_definition where agency_id = $1 and key = $2 and deleted_at is null`, [env.agencyId, key]);
  return row ? { id: row.id, standard: Boolean(row.standard), published: Boolean(row.published_version) } : null;
}

// ---------- Shared reports ----------

interface ReportLite { view_of: string | null; preset_of: string | null; preset: Row | null; id: string; kind: string; name: string; description: string | null; definition: Row; shared_roles: string[]; library_key: string | null }
/** Items are put in place in the order of their keys: “report:” comes before the saved views, and those before the packs that hold them. */
const ownKey = (r: Pick<ReportLite, 'library_key' | 'kind' | 'name'>) => r.library_key ?? `${r.kind === 'pack' ? 'reports' : 'report'}:${slug(r.name)}`;
const sharedReports = (agencyId: string) => query<ReportLite>(`select id, kind, name, description, definition, shared_roles, library_key, view_of, preset_of, preset from report where agency_id = $1 and deleted_at is null and visibility = 'shared' order by name`, [agencyId]);
/** Every shared report with its key. A view that somebody saved is named with its report, since two reports may each have a view “My team”. */
async function keyedReports(agencyId: string): Promise<Array<ReportLite & { key: string }>> {
  const rows = await sharedReports(agencyId); const byId = new Map(rows.map((r) => [r.id, r]));
  return rows.map((r) => ({ ...r, key: r.preset && r.view_of && byId.has(r.view_of) ? `report_view:${ownKey(byId.get(r.view_of)!)}:${slug(r.name)}` : ownKey(r) }));
}

const packOf = (definition: Row, idOf: (key: unknown) => string | undefined): Row => { const ids = (list: unknown) => (Array.isArray(list) ? list.map(idOf).filter(Boolean) : []); return { ...definition, items: ids(definition.items), ...(definition.yearItems ? { yearItems: ids(definition.yearItems) } : {}) }; };

const reports: Handler = {
  key: 'reports', about: 'Reports shared with the agency (the definition only: what to count and how to group it). Private reports, results, schedules and folders are never copied.',
  async standard(env) { return new Set((await query<{ library_key: string }>(`select r.library_key from report r where r.agency_id = $1 and r.deleted_at is null and r.library_key is not null and ${UNTOUCHED}`, [env.agencyId])).map((r) => r.library_key)); },
  async read(env) {
    // The standard reports come first, so that a pack never adds a second one beside them.
    await installLibrary(env.agencyId, null); const rows = await keyedReports(env.agencyId); const keys = new Map(rows.map((r) => [r.id, r.key])); const named = (ids: unknown) => (Array.isArray(ids) ? ids.map((x) => keys.get(String(x))).filter(Boolean) : []);
    // A pack names its reports, a saved view its report: the other agency has them under IDs of its own. A view of one person's work stays here.
    const people = (r: ReportLite) => ((r.preset?.careManager as string[] | undefined) ?? []).some((x) => x !== 'me'); const stays = rows.filter((r) => r.preset && (people(r) || !keys.has(r.view_of ?? '') || !keys.has(r.preset_of ?? '')));
    return sift('reports', rows.filter((r) => !stays.includes(r)).map((r) => {
      const definition = r.kind === 'pack' ? { ...r.definition, items: named(r.definition?.items), ...(r.definition?.yearItems ? { yearItems: named(r.definition.yearItems) } : {}) } : r.preset ? { object: r.definition?.object } : r.definition ?? {};
      return { key: r.key, label: r.name, data: { kind: r.kind, name: r.name, ...(r.description ? { description: r.description } : {}), definition, sharedRoles: [...(r.shared_roles ?? [])].sort(), ...(r.preset ? { view: { of: keys.get(r.view_of!), like: keys.get(r.preset_of!), filters: r.preset } } : {}) } };
    }), stays.map((r) => ({ section: 'reports', label: r.name, reason: 'This view uses named people or a report that isn’t shared.' })));
  },
  check(item, _existing, env, pack) {
    const out = ok(); const d = item.data;
    if (!['report', 'pack'].includes(text(d.kind))) out.problems.push('It is neither a report nor a report pack.');
    const object = text((d.definition as Row | undefined)?.object);
    if (object && object !== 'pack' && !getObject(object) && !SOURCES.has(object)) out.problems.push(`It reports on a record type that does not exist here (${object}).`);
    const packRoles = new Set((pack.sections.roles ?? []).map((r) => r.key));
    const missing = (Array.isArray(d.sharedRoles) ? d.sharedRoles.map(String) : []).filter((k) => !env.roleKeys.has(k) && !packRoles.has(k));
    if (missing.length) out.warnings.push(`It is shared with ${missing.length === 1 ? 'a role' : 'roles'} this agency does not have (${missing.join(', ')}).`);
    return out;
  },
  async apply(env, item) {
    const d = item.data;
    const rows = await keyedReports(env.agencyId); const existing = rows.find((r) => r.key === item.key); const idOf = (key: unknown) => rows.find((r) => r.key === key)?.id;
    const view = d.view as { of: string; like: string; filters: Row } | undefined;
    if (view) {
      const on = idOf(view.like); if (!on || !idOf(view.of)) throw badRequest(`The report of the view “${text(d.name)}” is not in this agency.`);
      await saveView(env.ctx, on, { name: text(d.name), filters: view.filters, shared: true, viewId: existing?.id ?? null }); return;
    }
    const input = { name: text(d.name), description: (d.description as string | undefined) ?? null, definition: d.kind === 'pack' ? packOf(d.definition as Row, idOf) : d.definition ?? {}, visibility: 'shared', sharedRoles: (d.sharedRoles ?? []) as string[], note: 'Installed from a SupportSync configuration pack.' };
    if (existing) await updateReport(env.ctx, existing.id, input);
    else await createReport(env.ctx, { ...input, kind: d.kind === 'pack' ? 'pack' : 'report', ownerId: null });
  },
  async restore(env, key, before) {
    if (before) return reports.apply(env, before);
    const existing = (await keyedReports(env.agencyId)).find((r) => r.key === key);
    if (existing) await deleteReport(env.ctx, existing.id);
  },
};

// ---------- Templates stored as records (documents, messages) ----------

function recordSection(options: { key: SectionKey; about: string; object: string; fields: string[]; keyOf: (row: Row) => string; skip?: (row: Row) => string | null; note?: string; /** Which rows go in a pack at all. */ only?: string; standard?: string; /** Fields that hold IDs of this agency; named when they are set. */ dropped?: Record<string, string>; before?: (env: Env) => Promise<unknown>; system?: Record<string, unknown> }): Handler {
  const def = () => getObject(options.object);
  const clean = (row: Row): Row => {
    const out: Row = {};
    for (const key of options.fields) {
      const value = row[key]; const field = def()?.fields.find((f) => f.key === key);
      if (value === null || value === undefined || value === '') continue;
      out[key] = field && ['number', 'currency', 'percent'].includes(field.type) ? Number(value) : value;
    }
    return out;
  };
  const rows = (agencyId: string) => query<Row>(`select * from o_${options.object} where agency_id = $1 and deleted_at is null${options.only ? ` and ${options.only}` : ''} order by created_at`, [agencyId]);
  const handler: Handler = {
    key: options.key, about: options.about, keyOf: options.keyOf,
    ...(options.standard ? { async standard(env: Env) { return new Set((await query<Row>(`select * from o_${options.object} where agency_id = $1 and deleted_at is null and ${options.standard}`, [env.agencyId])).map((r) => options.keyOf(r))); } } : {}),
    async read(env) {
      await options.before?.(env); if (!def()) return { items: [], leftOut: [] };
      const items: PackItem[] = []; const leftOut: LeftOut[] = [];
      for (const row of await rows(env.agencyId)) {
        const reason = options.skip?.(row);
        if (reason) { leftOut.push({ section: options.key, label: String(row.name), reason }); continue; }
        const lost = Object.entries(options.dropped ?? {}).filter(([k]) => (Array.isArray(row[k]) ? (row[k] as unknown[]).length : row[k])).map(([, words]) => words); if (lost.length) leftOut.push({ section: options.key, label: String(row.name ?? row.title), reason: `It is copied without: ${lost.join(', ')}. Set them again in the other agency.` });
        items.push({ key: options.keyOf(row), label: String(row.name ?? row.title), data: clean(row) });
      }
      return sift(options.key, items, leftOut);
    },
    check(item) {
      const out = ok();
      if (!def()) { out.problems.push('This version of SupportSync does not have this kind of template.'); return out; }
      const known = new Set(options.fields);
      const extra = Object.keys(item.data).filter((k) => !known.has(k));
      if (extra.length) out.problems.push(`It contains ${extra.length === 1 ? 'a part' : 'parts'} that a template pack can’t include (${extra.slice(0, 5).join(', ')}).`);
      if (!text(item.data.name) && !text(item.data.title)) out.problems.push('It has no name.');
      if (options.note) out.warnings.push(options.note);
      return out;
    },
    async apply(env, item) {
      const existing = (await rows(env.agencyId)).find((r) => options.keyOf(r) === item.key);
      const blank = Object.fromEntries(options.fields.filter((k) => item.data[k] === undefined && existing && existing[k] !== null && existing[k] !== undefined).map((k) => [k, null]));
      if (existing) await updateRecord(env.ctx, options.object, String(existing.id), { ...blank, ...pick(item.data, options.fields), [SYSTEM_WRITE]: true } as Row, { system: true });
      else await createRecord(env.ctx, options.object, { ...pick(item.data, options.fields), ...options.system, owner_id: null, [SYSTEM_WRITE]: true } as Row, { system: true });
    },
    async restore(env, key, before) {
      if (before) return handler.apply(env, before);
      const existing = (await rows(env.agencyId)).find((r) => options.keyOf(r) === key);
      if (existing) await deleteRecord(env.ctx, options.object, String(existing.id), { system: true });
    },
  };
  return handler;
}

const documentTemplates = recordSection({
  key: 'document_templates', object: 'document_template',
  about: 'Letter, packet and signing templates: the wording, merge fields and signing questions. Filled-in documents are never copied.',
  fields: ['name', 'kind', 'category', 'language', 'description', 'body', 'font_size', 'summary', 'what_it_means', 'check_question', 'check_options', 'check_answer', 'verbal_allowed', 'verbal_script', 'signer_roles', 'flatten_on_finalize'],
  keyOf: (r) => `${r.kind ?? 'letter'}:${slug(String(r.name))}`,
  skip: (r) => (r.blank_document_id ? 'It fills a PDF form stored in the agency’s documents. The PDF and its field mapping aren’t included in a pack.' : null),
  note: 'A new template arrives as a draft. The agency publishes it in Documents.',
});

const messageTemplates = recordSection({
  key: 'message_templates', object: 'message_template',
  about: 'Saved message wording with merge fields. Conversations and sent messages are never copied.',
  fields: ['name', 'channel', 'purpose', 'language', 'folder', 'scope', 'subject', 'body', 'shortcut', 'active'],
  keyOf: (r) => `${r.language ?? 'english'}:${r.channel ?? 'any'}:${slug(String(r.name))}`,
  note: 'Approval for sending outside the secure inbox is not copied. The agency approves the wording itself. Links between language versions are not copied.',
});

const SYSTEM_WRITE = Symbol.for('supportsync.system_write');
const programs = recordSection({ key: 'programs', object: 'program', about: 'Programs with their type, size, words and closing checklist. Their managers and staff are not copied.', fields: ['name', 'code', 'type', 'status', 'capacity', 'caseload_target', 'description', 'aliases', 'delivery_type', 'services_offered', 'eligibility_criteria', 'eligibility_notes', 'closing_steps', 'word_member', 'word_episode', 'word_visit', 'research'], keyOf: (r) => `${r.type ?? 'other'}:${slug(String(r.code || r.name))}` });
const appointmentTypes = recordSection({ key: 'appointment_types', object: 'appointment_type', about: 'Appointment types with their length, codes, reminders and booking rules.', before: async () => { const { ensureStarterAppointmentTypes } = await import('../../scheduling/starter.js'); await ensureStarterAppointmentTypes(); },
  fields: ['name', 'color', 'description', 'default_duration', 'modalities', 'default_location_type', 'place_of_service', 'service_code', 'note_type', 'buffer_before', 'buffer_after', 'interpreter_task', 'ride_task', 'telehealth_allowed', 'group_allowed', 'capacity', 'requires_authorization', 'min_notice_minutes', 'max_advance_days', 'slot_increment', 'online_bookable', 'default_reminders', 'follow_up_on_no_show', 'status', 'position'], keyOf: (r) => slug(String(r.name)),
  dropped: { required_credentials: 'required credentials', note_template_id: 'note template', allowed_staff: 'staff', allowed_programs: 'programs', allowed_sites: 'sites', allowed_rooms: 'rooms', intake_form: 'intake form', required_forms: 'required forms', required_consents: 'required consents', consent_documents: 'consent documents', member_messages: 'messages to the member' } });
const taskTemplates = recordSection({ key: 'task_templates', object: 'task_template', about: 'Task templates with their checklist and due days.', fields: ['name', 'subject', 'type', 'priority', 'due_in_days', 'description', 'subtask_list', 'checklist', 'active'], keyOf: (r) => slug(String(r.name)), dropped: { queue_id: 'team queue', program_ids: 'programs' } });
const holidays = recordSection({ key: 'holidays', object: 'agency_holiday', about: 'Days the agency is closed.', fields: ['name', 'date', 'repeats_yearly', 'closed', 'notes'], keyOf: (r) => `${r.date instanceof Date ? r.date.toISOString().slice(0, 10) : String(r.date).slice(0, 10)}:${slug(String(r.name))}`, dropped: { site_id: 'site' } });
const careGoals = recordSection({ key: 'care_goals', object: 'care_plan_template', about: 'Goals, interventions and actions the agency wrote or changed.', before: async (env) => { const { ensurePlanLibrary } = await import('../../clinical/plan-start.js'); await ensurePlanLibrary(env.agencyId); }, standard: 'library_key is not null and updated_at = created_at',
  fields: ['kind', 'title', 'domain', 'problem', 'text', 'measurable', 'target_days', 'frequency', 'responsible_type', 'objectives', 'interventions', 'core_services', 'status', 'source', 'library_key'], keyOf: (r) => (r.library_key ? String(r.library_key) : `${r.kind ?? 'goal'}:${slug(String(r.title))}`), dropped: { program_id: 'program' } });
/** A published care plan template is never edited: a copy that differs becomes its next version, and the one before is retired. */
const carePlans: Handler = (() => {
  const FIELDS = ['name', 'program_type', 'population', 'condition', 'summary', 'goals', 'consider', 'source', 'library_key']; const live = (agencyId: string) => query<Row>(`select * from o_care_plan_set where agency_id = $1 and deleted_at is null and status = 'active' order by name`, [agencyId]); const keyOf = (r: Row) => (r.library_key ? String(r.library_key) : `own:${slug(String(r.name))}`);
  const publish = async (env: Env, old: Row | undefined, data: Row) => { const at = now().toISOString(); if (old) await updateRecord(env.ctx, 'care_plan_set', String(old.id), { status: 'retired', retired_on: at.slice(0, 10), [SYSTEM_WRITE]: true } as Row, { system: true }); await createRecord(env.ctx, 'care_plan_set', { ...pick(data, FIELDS), version: Number(old?.version ?? 0) + 1, lineage_id: old?.lineage_id ?? randomUUID(), status: 'active', published_on: at.slice(0, 10), change_note: 'Installed from a SupportSync configuration pack.', owner_id: null, [SYSTEM_WRITE]: true } as Row, { system: true }); };
  return {
    key: 'care_plans', about: 'Care plan templates the agency wrote or changed: the published version only.',
    async standard(env) { return new Set((await live(env.agencyId)).filter((r) => r.library_key && Number(r.version) === 1).map(keyOf)); },
    async read(env) { const { ensurePlanLibrary } = await import('../../clinical/plan-start.js'); await ensurePlanLibrary(env.agencyId); return sift('care_plans', (await live(env.agencyId)).map((r) => ({ key: keyOf(r), label: String(r.name), data: Object.fromEntries(FIELDS.filter((f) => r[f] !== null && r[f] !== undefined && r[f] !== '').map((f) => [f, r[f]])) }))); },
    check(item) { const out = ok(); if (!Array.isArray(item.data.goals)) out.problems.push('It has no goals.'); out.warnings.push('Have it reviewed in the other agency before staff use it.'); return out; },
    async apply(env, item) { await publish(env, (await live(env.agencyId)).find((r) => keyOf(r) === item.key), item.data); },
    async restore(env, key, before) { const old = (await live(env.agencyId)).find((r) => keyOf(r) === key); if (before) await publish(env, old, before.data); else if (old) await updateRecord(env.ctx, 'care_plan_set', String(old.id), { status: 'retired', [SYSTEM_WRITE]: true } as Row, { system: true }); },
  };
})();
const approvals: Handler = {
  key: 'approvals', about: 'Approval processes: what needs approval, the steps and who decides. Whether one is switched on stays each agency’s choice.',
  async read(env) { const rows = await query<Row>(`select * from approval_process where agency_id = $1 order by key`, [env.agencyId]); return sift('approvals', rows.map((r) => ({ key: String(r.key), label: String(r.name), data: { name: r.name, ...(r.description ? { description: r.description } : {}), object: r.object, body: r.body } }))); },
  check(item) { const out = ok(); try { checkProcess(text(item.data.object), item.data.body, (item.data.body as { gate?: Gate } | null)?.gate ?? null); } catch (e) { out.problems.push(`It would be refused: ${e instanceof Error ? e.message.slice(0, 200) : 'it cannot be read'}`); } return out; },
  async apply(env, item) { const [old] = await query<{ id: string; enabled: boolean }>(`select id, enabled from approval_process where agency_id = $1 and key = $2`, [env.agencyId, item.key]); await saveProcess(env.ctx, old?.id ?? null, { key: item.key, name: text(item.data.name), description: (item.data.description as string | undefined) ?? null, object: text(item.data.object), enabled: old?.enabled ?? false, body: item.data.body, gate: (item.data.body as { gate?: Gate } | null)?.gate ?? null }); },
  async restore(env, key, before) { if (before) return approvals.apply(env, before); await query(`delete from approval_process where agency_id = $1 and key = $2 and not exists (select 1 from approval_request r where r.process_id = approval_process.id)`, [env.agencyId, key]); forgetProcesses(env.agencyId); },
};

// ---------- Program rules ----------

const RULE_FIELDS = ['rule_key', 'value', 'source_document', 'source_edition', 'source_page'] as const;
interface RuleRow extends Row { id: string; program_id: string; payer_id: string | null; rule_key: string }
/** The value of each rule in effect. An agency's rules travel as a starting draft: a program and health plan of the other agency take them only when they are the same program and the same plan (PROG-254). */
const programRules: Handler = {
  key: 'program_rules', about: 'The rules of a program, for every plan and for each health plan, with their source. They arrive as not confirmed. Another plan never gets them.',
  async read(env) {
    const list = await query<RuleRow>(`select distinct on (r.program_id, r.payer_id, r.rule_key) r.* from o_program_rule r where r.agency_id = $1 and r.deleted_at is null and (r.effective_to is null or r.effective_to >= agency_day(r.agency_id, $2)) and (r.effective_from is null or r.effective_from <= agency_day(r.agency_id, $2)) order by r.program_id, r.payer_id, r.rule_key, r.effective_from desc nulls last`, [env.agencyId, now()]);
    return sift('program_rules', list.flatMap((r) => {
      const refs = refsOf(env, r.program_id, r.payer_id); if (!refs?.program || (r.payer_id && !refs.payer)) return []; const entry = ruleEntry(r.rule_key); if (!entry) return [];
      return [{ key: ruleItemKey(refs, r.rule_key), label: `${refs.program.name}${refs.payer ? `, ${refs.payer.name}` : ''}: ${entry.label}`, data: pick(r, RULE_FIELDS), refs }];
    }));
  },
  check(item, _existing, env, pack) {
    const out = ok(); const entry = ruleEntry(text(item.data.rule_key)); if (!entry) { out.problems.push('This version of SupportSync does not have this rule.'); return out; }
    const problem = item.data.value ? ruleProblem(entry, text(item.data.value)) : null; if (problem) out.problems.push(problem);
    checkRefs(item, env, out, pack); out.warnings.push('Check it against your contract, and then confirm it on the program.'); return out;
  },
  async apply(env, item) {
    const programId = refId(item, 'program', env); const payerId = refId(item, 'payer', env); if (!programId || (item.refs?.payer && !payerId)) throw badRequest('The program or the health plan of this rule is not at this agency.');
    const values = { ...Object.fromEntries(RULE_FIELDS.map((k) => [k, item.data[k] ?? null])), status: 'not_confirmed' }; const old = await ruleAt(env, programId, payerId, text(item.data.rule_key));
    if (old) await updateRecord(env.ctx, 'program_rule', old.id, values, { system: true, reason: 'Copied from another agency' }); else await createRecord(env.ctx, 'program_rule', { ...values, program_id: programId, payer_id: payerId }, { system: true });
  },
  async restore(env, key, before) {
    if (before) return programRules.apply(env, before);
    const item = (await programRules.read(env)).items.find((i) => i.key === key); if (!item) return; const programId = refId(item, 'program', env); const old = programId ? await ruleAt(env, programId, refId(item, 'payer', env), text(item.data.rule_key)) : null;
    if (old) await deleteRecord(env.ctx, 'program_rule', old.id, { system: true });
  },
};
const ruleItemKey = (refs: Record<string, PackRef>, rule: string) => [refs.program!.type ?? 'other', slug(String(refs.program!.code || refs.program!.name)), refs.payer ? slug(refs.payer.name) : 'every_plan', rule].join(':');
const ruleAt = async (env: Env, programId: string, payerId: string | null, rule: string) => (await query<RuleRow>(`select * from o_program_rule where agency_id = $1 and program_id = $2 and payer_id is not distinct from $3::uuid and rule_key = $4 and deleted_at is null and (effective_to is null or effective_to >= agency_day(agency_id, $5)) order by effective_from desc nulls last limit 1`, [env.agencyId, programId, payerId, rule, now()]))[0];

// ---------- Service codes, note rules, courses, needs and what an expired credential does ----------

/** The codes the agency added itself. The published ones are the same everywhere and are read-only; a rate is part of a contract and is never copied. */
const ownCodes = recordSection({ key: 'service_codes', object: 'service_code', about: 'Procedure codes the agency added, without any rate. Published codes are already in every agency.', standard: 'standard',
  fields: ['code', 'revenue_code', 'modifier_1', 'modifier_2', 'name', 'description', 'member_name', 'member_name_es', 'program_type', 'service_key', 'family_work', 'unit_basis', 'unit_rule', 'staff_classification', 'telehealth', 'outreach', 'amount_required', 'auto_select', 'source', 'effective_from', 'effective_to', 'status', 'notes'],
  keyOf: (r) => ['code', 'modifier_1', 'modifier_2', 'program_type'].map((k) => text(r[k]).trim().toLowerCase()).join(':'), dropped: { variation_payer_id: 'the health plan it applies to' }, note: 'Check the code against the agency’s own contract before it is billed.' });
const serviceCodes: Handler = { ...ownCodes,
  check(item, existing, env, pack) { const out = ownCodes.check(item, existing, env, pack); if (!text(item.data.code)) out.problems.push('It has no procedure code.'); if (existing && env.standardCodes?.has(item.key)) out.problems.push('This agency has it as a published code, which stays as it is.'); return out; },
  async read(env) { env.standardCodes = await ownCodes.standard!(env); return ownCodes.read(env); },
};

const NOTE_RULE_FIELDS = ['note_type', 'service_code', 'modifiers', 'billable', 'require_times', 'plan_check', 'required', 'active'] as const;
const noteRuleKey = (d: Row, refs: Record<string, PackRef> | undefined) => [text(d.note_type) || 'any', refs?.program ? slug(String(refs.program.code || refs.program.name)) : 'every_program', refs?.payer ? slug(refs.payer.name) : 'every_plan'].join(':');
interface NoteRule { id: string; item: PackItem }
async function noteRuleRows(env: Env): Promise<{ rules: NoteRule[]; leftOut: LeftOut[] }> {
  const rules: NoteRule[] = []; const leftOut: LeftOut[] = []; const forms_ = new Map([...env.forms].map(([key, f]) => [f.id, key]));
  for (const r of await query<Row & { id: string; program_id: string | null; payer_id: string | null; template_form_id: string | null }>(`select * from o_note_type_rule where agency_id = $1 and deleted_at is null order by created_at, id`, [env.agencyId])) {
    const refs = refsOf(env, r.program_id, r.payer_id); const type = getPicklist('note_type')?.options.find((x) => x.value === r.note_type)?.label ?? 'Every note'; const label = [type, refs?.program?.name, refs?.payer?.name].filter(Boolean).join(', '); const key = noteRuleKey(r, refs);
    if ((r.program_id && !refs?.program) || (r.payer_id && !refs?.payer)) { leftOut.push({ section: 'note_rules', label, reason: 'Its program or health plan is no longer in the agency.' }); continue; }
    if (rules.some((x) => x.item.key === key)) { leftOut.push({ section: 'note_rules', label, reason: 'There is another rule for the same note, program and plan. Only the first one is copied.' }); continue; }
    const form = r.template_form_id ? forms_.get(r.template_form_id) : null; const data = Object.fromEntries(NOTE_RULE_FIELDS.filter((k) => r[k] !== null && r[k] !== undefined && r[k] !== '' && !(Array.isArray(r[k]) && !(r[k] as unknown[]).length)).map((k) => [k, r[k]]));
    rules.push({ id: r.id, item: { key, label, data: { ...data, ...(form ? { template_form: form } : {}) }, ...(refs ? { refs } : {}) } });
  }
  return { rules, leftOut };
}
const noteRules: Handler = {
  key: 'note_rules', about: 'What a kind of note needs before it is signed: times, a care plan, other parts, its template and usual code.',
  async read(env) { const r = await noteRuleRows(env); return sift('note_rules', r.rules.map((x) => x.item), r.leftOut); },
  check(item, _existing, env, pack) {
    const out = ok(); const extra = Object.keys(item.data).filter((k) => k !== 'template_form' && !(NOTE_RULE_FIELDS as readonly string[]).includes(k)); if (extra.length) out.problems.push(`It contains ${extra.length === 1 ? 'a part' : 'parts'} that a pack can’t include (${extra.slice(0, 5).join(', ')}).`);
    if (text(item.data.note_type) && !getPicklist('note_type')?.options.some((x) => x.value === item.data.note_type) && !env.listKeys.has('note_type')) out.problems.push('This version of SupportSync does not have this kind of note.');
    const form = text(item.data.template_form); if (form && !env.forms.has(form) && !(pack.sections.forms ?? []).some((f) => f.key === form)) out.problems.push('Its note template is not in this agency and not in this pack. Include “Own forms and note templates”.');
    checkRefs(item, env, out, pack); if (text(item.data.service_code)) out.warnings.push('Check the usual code against the agency’s own contract.'); return out;
  },
  async apply(env, item) {
    const programId = refId(item, 'program', env); const payerId = refId(item, 'payer', env); if ((item.refs?.program && !programId) || (item.refs?.payer && !payerId)) throw badRequest('The program or the health plan of this rule is not at this agency.');
    const key = text(item.data.template_form); const form = key ? env.forms.get(key)?.id ?? (await currentForm(env, key))?.id : null; if (key && !form) throw badRequest('The note template of this rule is not at this agency.');
    const values = { ...Object.fromEntries(NOTE_RULE_FIELDS.map((k) => [k, item.data[k] ?? null])), template_form_id: form ?? null, program_id: programId, payer_id: payerId }; const old = (await noteRuleRows(env)).rules.find((r) => r.item.key === item.key);
    if (old) await updateRecord(env.ctx, 'note_type_rule', old.id, values, { system: true }); else await createRecord(env.ctx, 'note_type_rule', { ...values, owner_id: null }, { system: true });
  },
  async restore(env, key, before) { if (before) return noteRules.apply(env, before); const old = (await noteRuleRows(env)).rules.find((r) => r.item.key === key); if (old) await deleteRecord(env.ctx, 'note_type_rule', old.id, { system: true }); },
};
const courses = recordSection({ key: 'courses', object: 'training_course', about: 'Courses of the training catalog, with their link and length. Files, quizzes, assignments and who completed them are not copied.', only: `coalesce(status, 'active') <> 'retired'`,
  fields: ['title', 'issuer', 'owner_type', 'category', 'counts_for', 'format', 'link', 'language', 'hours', 'credit_hours', 'recurrence_months', 'version', 'status', 'description', 'note', 'attestation_text'], keyOf: (r) => slug(String(r.title)), dropped: { document_id: 'course file', quiz_form_id: 'quiz' }, note: 'Who must take the course is set in the agency.' });
const needs = recordSection({ key: 'need_categories', object: 'need_category', about: 'The needs that the resource directory is sorted by. Listings with their phone numbers and addresses are not copied.', before: async (env) => { const { ensureNeeds } = await import('../../resources/needs.js'); await ensureNeeds(env.agencyId); }, standard: 'code is not null and updated_at = created_at',
  fields: ['name', 'name_es', 'code', 'services', 'position', 'status'], keyOf: (r) => (r.code ? String(r.code) : `own:${slug(String(r.name))}`), dropped: { answers: 'the screening answers that show it', required_fields: 'the fields a referral needs' } });

/** The words of the choices of the staff settings page. */
export const EXPIRED: Record<string, string> = { warn: 'Show a warning', block_schedule: 'No scheduling', block_sign: 'No signing', block_both: 'No scheduling and no signing' };
const saveExpired = async (env: Env, change: (rules: Record<string, string>) => void) => {
  const { loadWorkforceSettings, saveWorkforceSettings } = await import('../../workforce/settings.js'); const s = await loadWorkforceSettings(env.agencyId); const rules: Record<string, string> = { ...s.credentialRules }; change(rules);
  // Who confirmed the rules before did not confirm these.
  const { credentialRules: _gone, ...confirmations } = s.confirmations; await saveWorkforceSettings(env.agencyId, { credentialRules: rules as typeof s.credentialRules, confirmations });
};
const credentialRules: Handler = {
  key: 'credential_rules', about: 'What happens when a license or certificate of a staff member expires. Arrives as not confirmed.',
  async read(env) {
    const { loadWorkforceSettings } = await import('../../workforce/settings.js'); const rules = (await loadWorkforceSettings(env.agencyId)).credentialRules; const types = getPicklist('wf_credential_type')?.options ?? [];
    return sift('credential_rules', Object.entries(rules).map(([type, rule]) => ({ key: type, label: types.find((t) => t.value === type)?.label ?? type, data: { when_expired: rule } })));
  },
  check(item) { const out = ok(); if (!getPicklist('wf_credential_type')?.options.some((t) => t.value === item.key)) out.problems.push('This version of SupportSync does not have this kind of credential.'); if (!EXPIRED[text(item.data.when_expired)]) out.problems.push('It does not say what happens when the credential expires.'); if (item.data.when_expired !== 'warn') out.warnings.push('Staff whose credential has already expired are stopped at once.'); return out; },
  async apply(env, item) { await saveExpired(env, (r) => { r[item.key] = text(item.data.when_expired); }); },
  async restore(env, key, before) { await saveExpired(env, (r) => { if (before) r[key] = text(before.data.when_expired); else delete r[key]; }); },
};

/** The key under which an agency will hold an item, from its content: a new or renamed item of a pack must be found again by the same name. */
export function keyFor(section: SectionKey, data: Row, refs?: Record<string, PackRef>): string | null {
  if (section === 'note_rules') return noteRuleKey(data, refs); if (section === 'program_rules') return refs?.program ? ruleItemKey(refs, text(data.rule_key)) : null;
  if (section === 'saved_views') return `${text(data.object)}:${slug(text(data.name))}`;
  return HANDLERS[section].keyOf?.(data) ?? null;
}

/** The pack as this agency would hold it: its own program of that type and its own name for a health plan, and the keys that follow from them. Without this an agency that calls its program
 *  something else would get every rule a second time. `was` leads from the key here back to the key in the pack. */
export function localize(env: Env, content: PackContent): { content: PackContent; was: Map<string, string> } {
  const was = new Map<string, string>(); const sections: PackContent['sections'] = {};
  for (const [section, items] of Object.entries(content.sections) as Array<[SectionKey, PackItem[]]>) sections[section] = items.map((item) => {
    if (!item.refs) return item;
    const refs = Object.fromEntries(Object.entries(item.refs).map(([k, ref]): [string, PackRef] => { const { id } = resolveRef(ref, env); if (!id) return [k, ref]; if (ref.kind === 'payer') return [k, { kind: 'payer', name: env.payers.find((p) => p.id === id)!.name }]; const p = env.programs.find((x) => x.id === id)!; return [k, { kind: 'program', name: p.name, code: p.code, type: p.type }]; }));
    const key = section === 'program_rules' || section === 'note_rules' ? keyFor(section, item.data, refs) ?? item.key : item.key; if (key !== item.key) was.set(`${section}:${key}`, `${section}:${item.key}`); return { ...item, key, refs };
  });
  return { content: { ...content, sections }, was };
}

export const HANDLERS: Record<SectionKey, Handler> = {
  programs, program_rules: programRules, approvals, care_goals: careGoals, care_plans: carePlans, appointment_types: appointmentTypes, task_templates: taskTemplates, holidays,
  picklists, custom_fields: customFields, record_types: recordTypes, saved_views: savedViews, roles, workflows, automation_rules: automationRules, forms, reports,
  document_templates: documentTemplates, message_templates: messageTemplates,
  service_codes: serviceCodes, note_rules: noteRules, courses, need_categories: needs, credential_rules: credentialRules,
};

/** Applying in this order means a later section can rely on an earlier one (a field needs its list, a layout needs its fields). */
export const APPLY_ORDER: SectionKey[] = [...SECTION_KEYS];
