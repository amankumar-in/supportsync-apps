// One handler per kind of configuration a pack can carry. Each handler knows how to read that configuration out of
// an agency (through an allow-list of keys), check an item against a target agency, apply it and put back what was there.
// Wherever the owning module has functions for a change, those are used instead of writing to its tables.
import { count } from '../../../lib/words.js';
import { query } from '../../../db/client.js';
import { now } from '../../../lib/clock.js';
import type { Ctx } from '../../../lib/context.js';
import { badRequest } from '../../../lib/errors.js';
import { createRecord, deleteRecord, updateRecord } from '../../../platform/engine.js';
import { allPermissionKeys } from '../../../platform/permissions.js';
import { getObject, getPicklist, slug } from '../../../platform/registry.js';
import { createForm, saveFormDraft } from '../../clinical/forms.js';
import { installLibrary } from '../../reports/library.js';
import { createReport, deleteReport, updateReport } from '../../reports/store.js';
import { checkRule, forgetRules, saveRule } from '../../workflow/automation.js';
import { checkBody, createDefinition, getVersion, publishDraft, saveDraft, updateDefinition } from '../../workflow/definitions.js';
import type { Actor } from '../../workflow/runtime.js';
import { ensureWorkflowTables } from '../../workflow/store.js';
import type { Operator } from '../access.js';
import type { AgencyRecord } from '../tenant-info.js';
import type { ItemCheck } from './diff.js';
import { pick, scanValue, SECTION_KEYS, type LeftOut, type PackContent, type PackItem, type PackRef, type SectionKey } from './safety.js';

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
  /** Puts back what was there before (or removes the item when there was nothing). */
  restore(env: Env, key: string, before: PackItem | null): Promise<void>;
}

const ok = (): ItemCheck => ({ problems: [], warnings: [], mapping: [] });
const text = (v: unknown) => (typeof v === 'string' ? v : '');
const norm = (v: unknown) => text(v).trim().toLowerCase();
const CUSTOM_TYPES = ['text', 'textarea', 'number', 'currency', 'percent', 'date', 'datetime', 'boolean', 'picklist', 'multipicklist', 'email', 'phone', 'url', 'lookup', 'user', 'tags'];

/** Keeps the items that are safe to carry and lists the rest with the reason. */
function sift(section: SectionKey, items: PackItem[], extra: LeftOut[] = []): { items: PackItem[]; leftOut: LeftOut[] } {
  const kept: PackItem[] = []; const leftOut = [...extra];
  for (const item of items) {
    const found = scanValue({ data: item.data, refs: item.refs ?? {} });
    if (found.length) leftOut.push({ section, label: item.label, reason: `It refers to ${found[0]!.reason}, which cannot travel to another agency.` });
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

function checkRefs(item: PackItem, env: Env, out: ItemCheck): void {
  for (const ref of Object.values(item.refs ?? {})) {
    const { id, line } = resolveRef(ref, env);
    if (id) out.mapping.push(line); else out.problems.push(line);
  }
}

// ---------- Dropdown lists ----------

const picklists: Handler = {
  key: 'picklists', about: 'The agency’s own values, names, colors and order for dropdown lists.',
  async read(env) {
    const rows = await query<{ key: string; options: Row[] }>(`select key, options from picklist_override where agency_id = $1 order by key`, [env.agencyId]);
    return sift('picklists', rows.map((r) => ({ key: r.key, label: getPicklist(r.key)?.label ?? r.key.replace(/^custom\./, 'Custom list: '), data: { options: (r.options ?? []).map((o) => pick(o, ['value', 'label', 'color', 'active', 'closed'])) } })));
  },
  check(item) {
    const out = ok(); const base = getPicklist(item.key);
    if (!base && !item.key.startsWith('custom.')) out.problems.push('This version of SupportSync has no dropdown list with this key.');
    if (base?.locked) out.problems.push('This list follows an outside standard or drives the software’s own steps, so its values are fixed.');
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
  key: 'custom_fields', about: 'Fields the agency added to record types. Only the field definitions travel, never the values saved in them.',
  async read(env) {
    const rows = await query<Row>(`select object, key, label, type, config, section, position, active from custom_field where agency_id = $1 order by object, key`, [env.agencyId]);
    return sift('custom_fields', rows.map((r) => ({
      key: `${r.object}.${r.key}`, label: `${getObject(String(r.object))?.label ?? r.object}: ${r.label}`,
      data: { ...pick(r, ['object', 'key', 'label', 'type', 'section', 'position', 'active']), config: pick((r.config ?? {}) as Row, ['required', 'help', 'sensitive', 'picklist', 'ref']) },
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

const OVERRIDE_KEYS = ['label', 'plural', 'fieldLabels', 'fieldHelp', 'hiddenFields', 'requiredFields', 'sections', 'listColumns'] as const;
const SYSTEM_FIELDS = ['owner_id', 'created_at', 'updated_at', 'created_by', 'updated_by'];

const recordTypes: Handler = {
  key: 'record_types', about: 'What the agency calls each record type and its fields, which fields are hidden or required, the page layout and the default list columns.',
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
    const rows = await query<Row>(`select key, name, description, permissions, record_access from role where agency_id = $1 order by key`, [env.agencyId]);
    return sift('roles', rows.map((r) => ({ key: String(r.key), label: String(r.name), data: { name: r.name, ...(r.description ? { description: r.description } : {}), permissions: [...((r.permissions ?? []) as string[])].sort(), recordAccess: r.record_access } })));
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
      `insert into role (agency_id, key, name, description, permissions, record_access, system, created_at, updated_at) values ($1,$2,$3,$4,$5,$6,false,$7,$7)
       on conflict (agency_id, key) do update set name = excluded.name, description = excluded.description, permissions = excluded.permissions, record_access = excluded.record_access, updated_at = excluded.updated_at`,
      [env.agencyId, item.key, d.name, d.description ?? null, d.permissions ?? [], d.recordAccess ?? 'own', now()],
    );
  },
  async restore(env, key, before) {
    if (before) return roles.apply(env, before);
    const [used] = await query<{ n: number }>(`select count(*)::int as n from membership m join role r on r.id = m.role_id where r.agency_id = $1 and r.key = $2`, [env.agencyId, key]);
    if (used && used.n > 0) throw badRequest(`${used.n} ${used.n === 1 ? 'person holds' : 'people hold'} this role now. Move them to another role first.`);
    await query(`delete from role where agency_id = $1 and key = $2 and system = false`, [env.agencyId, key]);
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
  check(item, _existing, env) {
    const out = ok(); const d = item.data;
    if (!getObject(text(d.subjectObject))) out.problems.push(`It runs on a record type that does not exist here (${text(d.subjectObject)}).`);
    try { const { problems } = checkBody(d.body); if (problems.length) out.problems.push(`The workflow has problems that stop it being published: ${problems.slice(0, 4).join(' ')}`); } catch { out.problems.push('The workflow definition is not in a shape this version of SupportSync can read.'); }
    checkRefs(item, env, out);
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
  key: 'automation_rules', about: 'Automation rules: what sets each one off, its conditions and its actions. Whether a rule is switched on stays each agency’s own choice.',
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
    if (wanted.length) out.warnings.push(`It gives work to ${wanted.length === 1 ? 'a role' : 'roles'} this agency does not have (${[...new Set(wanted)].join(', ')}). Until the role exists the rule has nobody to give it to.`);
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
  key: 'forms', about: 'The agency’s own forms (note templates, assessments, intake forms). Standard forms that ship with SupportSync and completed forms are never copied.',
  async read(env) {
    const rows = await query<Row>(`select key, name, category, description, note_types, draft, license_status, program_id from o_form_definition where agency_id = $1 and deleted_at is null and standard is not true order by key`, [env.agencyId]);
    const items: PackItem[] = []; const leftOut: LeftOut[] = [];
    for (const r of rows) {
      if (r.license_status === 'permission_needed') { leftOut.push({ section: 'forms', label: String(r.name), reason: 'Its owner requires permission for each use, so it cannot be copied to another agency.' }); continue; }
      if (!r.draft) { leftOut.push({ section: 'forms', label: String(r.name), reason: 'It has no content yet.' }); continue; }
      if (r.program_id) leftOut.push({ section: 'forms', label: String(r.name), reason: 'The form is copied, but its “only for this program” limit is not. Set it again in the target agency.' });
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
      if (existing.published) throw badRequest('The agency has published this form since the install. A published form is kept; retire it in the agency’s Forms screen instead.');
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

interface ReportLite { id: string; kind: string; name: string; description: string | null; definition: Row; shared_roles: string[]; library_key: string | null }
const reportKey = (r: Pick<ReportLite, 'library_key' | 'kind' | 'name'>) => r.library_key ?? `${r.kind}:${slug(r.name)}`;
const sharedReports = (agencyId: string) => query<ReportLite>(`select id, kind, name, description, definition, shared_roles, library_key from report where agency_id = $1 and deleted_at is null and visibility = 'shared' order by name`, [agencyId]);

const reports: Handler = {
  key: 'reports', about: 'Reports shared with the agency (the definition only: what to count and how to group it). Private reports, results, schedules and folders are never copied.',
  async standard(env) { return new Set((await query<{ library_key: string }>(`select library_key from report where agency_id = $1 and deleted_at is null and library_key is not null and version = 1`, [env.agencyId])).map((r) => r.library_key)); },
  async read(env) {
    // The standard reports come first, so that a pack never adds a second one beside them.
    await installLibrary(env.agencyId, null); const rows = await sharedReports(env.agencyId);
    return sift('reports', rows.map((r) => ({ key: reportKey(r), label: r.name, data: { kind: r.kind, name: r.name, ...(r.description ? { description: r.description } : {}), definition: r.definition ?? {}, sharedRoles: [...(r.shared_roles ?? [])].sort() } })));
  },
  check(item, _existing, env, pack) {
    const out = ok(); const d = item.data;
    if (!['report', 'pack'].includes(text(d.kind))) out.problems.push('It is neither a report nor a report pack.');
    const object = text((d.definition as Row | undefined)?.object);
    if (object && !getObject(object)) out.problems.push(`It reports on a record type that does not exist here (${object}).`);
    const packRoles = new Set((pack.sections.roles ?? []).map((r) => r.key));
    const missing = (Array.isArray(d.sharedRoles) ? d.sharedRoles.map(String) : []).filter((k) => !env.roleKeys.has(k) && !packRoles.has(k));
    if (missing.length) out.warnings.push(`It is shared with ${missing.length === 1 ? 'a role' : 'roles'} this agency does not have (${missing.join(', ')}).`);
    return out;
  },
  async apply(env, item) {
    const d = item.data;
    const existing = (await sharedReports(env.agencyId)).find((r) => reportKey(r) === item.key);
    const input = { name: text(d.name), description: (d.description as string | undefined) ?? null, definition: d.definition ?? {}, visibility: 'shared', sharedRoles: (d.sharedRoles ?? []) as string[], note: 'Installed from a SupportSync configuration pack.' };
    if (existing) await updateReport(env.ctx, existing.id, input);
    else await createReport(env.ctx, { ...input, kind: d.kind === 'pack' ? 'pack' : 'report', ownerId: null });
  },
  async restore(env, key, before) {
    if (before) return reports.apply(env, before);
    const existing = (await sharedReports(env.agencyId)).find((r) => reportKey(r) === key);
    if (existing) await deleteReport(env.ctx, existing.id);
  },
};

// ---------- Templates stored as records (documents, messages) ----------

function recordSection(options: { key: SectionKey; about: string; object: string; fields: string[]; keyOf: (row: Row) => string; skip?: (row: Row) => string | null; note?: string }): Handler {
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
  const rows = (agencyId: string) => query<Row>(`select * from o_${options.object} where agency_id = $1 and deleted_at is null order by created_at`, [agencyId]);
  const handler: Handler = {
    key: options.key, about: options.about,
    async read(env) {
      if (!def()) return { items: [], leftOut: [] };
      const items: PackItem[] = []; const leftOut: LeftOut[] = [];
      for (const row of await rows(env.agencyId)) {
        const reason = options.skip?.(row);
        if (reason) { leftOut.push({ section: options.key, label: String(row.name), reason }); continue; }
        items.push({ key: options.keyOf(row), label: String(row.name), data: clean(row) });
      }
      return sift(options.key, items, leftOut);
    },
    check(item) {
      const out = ok();
      if (!def()) { out.problems.push('This version of SupportSync does not have this kind of template.'); return out; }
      const known = new Set(options.fields);
      const extra = Object.keys(item.data).filter((k) => !known.has(k));
      if (extra.length) out.problems.push(`It carries ${extra.length === 1 ? 'a part' : 'parts'} a template pack may not carry (${extra.slice(0, 5).join(', ')}).`);
      if (!text(item.data.name)) out.problems.push('The template has no name.');
      if (options.note) out.warnings.push(options.note);
      return out;
    },
    async apply(env, item) {
      const existing = (await rows(env.agencyId)).find((r) => options.keyOf(r) === item.key);
      const blank = Object.fromEntries(options.fields.filter((k) => item.data[k] === undefined && existing && existing[k] !== null && existing[k] !== undefined).map((k) => [k, null]));
      if (existing) await updateRecord(env.ctx, options.object, String(existing.id), { ...blank, ...pick(item.data, options.fields) }, { system: true });
      else await createRecord(env.ctx, options.object, { ...pick(item.data, options.fields), owner_id: null }, { system: true });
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
  skip: (r) => (r.blank_document_id ? 'It fills in a PDF form stored in the agency’s documents. The PDF file and its mapping do not travel in a pack.' : null),
  note: 'A new template arrives as a draft. The agency publishes it in Documents.',
});

const messageTemplates = recordSection({
  key: 'message_templates', object: 'message_template',
  about: 'Saved message wording with merge fields. Conversations and sent messages are never copied.',
  fields: ['name', 'channel', 'purpose', 'language', 'folder', 'scope', 'subject', 'body', 'shortcut', 'active'],
  keyOf: (r) => `${r.language ?? 'english'}:${r.channel ?? 'any'}:${slug(String(r.name))}`,
  note: 'Approval for sending outside the secure inbox is not copied. The agency approves the wording itself. Links between language versions are not copied.',
});

export const HANDLERS: Record<SectionKey, Handler> = {
  picklists, custom_fields: customFields, record_types: recordTypes, saved_views: savedViews, roles, workflows, automation_rules: automationRules, forms, reports,
  document_templates: documentTemplates, message_templates: messageTemplates,
};

/** Applying in this order means a later section can rely on an earlier one (a field needs its list, a layout needs its fields). */
export const APPLY_ORDER: SectionKey[] = [...SECTION_KEYS];
