// What an agency sets on a record type as a whole: its names, the columns of its list, and the page with its sections. The page has its own versions and a draft,
// so that it can be arranged over some days and seen by everybody at once. The fields are in fields.ts.
// Precedent: Salesforce Object Manager, “Details” and “Page layouts”, and the draft and activation of its app builder.
import { z } from 'zod';
import { query, transaction } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, fieldError, notFound } from '../../lib/errors.js';
import { defineAction } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { agencyObjects, invalidateAgencySetup, placeRest, resolveObject, type ObjectConfig } from '../../platform/engine.js';
import { SAFETY_FIELDS } from '../../platform/safety-fields.js';
import { guarded } from '../../platform/guardrails.js';
import { getObject } from '../../platform/registry.js';
import { discardDraftOf, draftOf, latestNumber, publishDraftOf, recordSetupChange, refuseStale, registerSetupItem, saveDraftOf, type SetupSource, type SetupState } from '../../platform/setup-history.js';

const PARTS = { record_type: ['label', 'plural', 'listColumns'], record_layout: ['sections', 'offPage'] } as const; type Kind = keyof typeof PARTS;
type Look = Pick<ObjectConfig, 'label' | 'plural' | 'sections' | 'offPage' | 'listColumns'>;
export const configOf = async (agencyId: string, object: string): Promise<ObjectConfig> => (await query<{ config: ObjectConfig }>(`select config from object_override where agency_id = $1 and object = $2`, [agencyId, object]))[0]?.config ?? {};
export const lookOf = (c: ObjectConfig, kind: Kind): Look => Object.fromEntries((PARTS[kind] as readonly (keyof Look)[]).filter((k) => c[k] !== undefined).map((k) => [k, c[k]]));
const SYSTEM_COLUMNS = ['owner_id', 'created_at', 'updated_at'];

/** One word for one thing: two record types with the same name could not be told apart in a menu. */
export async function freeName(ctx: Ctx, self: string, label: string, plural: string): Promise<void> {
  const taken = new Set([label, plural].map((x) => x.toLowerCase())); const other = (await agencyObjects(ctx.agency.id)).find((o) => o.key !== self && (taken.has(o.label.toLowerCase()) || taken.has(o.plural.toLowerCase()))); if (other) throw fieldError(taken.has(other.label.toLowerCase()) && label.toLowerCase() === other.label.toLowerCase() ? 'label' : 'plural', `“${other.plural}” is already the name of another record type.`);
}

/** Puts the names and columns, or the page, in place. What is left out is the standard. */
export async function applyLook(kind: Kind, ctx: Ctx, object: string, state: SetupState, how: { source: SetupSource; note?: string | null }): Promise<void> {
  const base = getObject(object); if (!base) throw notFound('Record type'); const s = lookOf((state ?? {}) as ObjectConfig, kind); const live = await resolveObject(ctx.agency.id, object); const known = new Set(live.fields.map((f) => f.key)); for (const f of base.fields) known.add(f.key);
  for (const k of ['label', 'plural'] as const) { const words = s[k]?.trim(); if (!words || words === base[k]) delete s[k]; else s[k] = words; }
  if (s.sections) {
    const keys = new Set<string>(); const placed = new Set<string>(); const marks = { required: new Set(s.sections.flatMap((x) => x.required ?? [])), locked: new Set(s.sections.flatMap((x) => x.locked ?? [])) };
    s.sections = s.sections.map((x) => { const label = x.label.trim(); if (!label) throw fieldError('sections', 'Section name is required.'); if (keys.has(x.key)) throw badRequest(`Section “${label}” is listed twice.`); keys.add(x.key); return { ...x, label, fields: x.fields.filter((f) => known.has(f) && !placed.has(f) && placed.add(f)) }; });
    // A mark goes with its field, whichever section it was dragged to.
    s.sections = s.sections.map(({ required: _r, locked: _l, ...x }) => { const of = (k: keyof typeof marks) => x.fields.filter((f) => marks[k].has(f) && !live.fieldMap.get(f)?.readOnly); const [required, locked] = [of('required'), of('locked')]; return { ...x, ...(required.length ? { required } : {}), ...(locked.length ? { locked } : {}) }; });
    for (const key of s.sections.flatMap((x) => x.locked ?? [])) {
      const f = live.fieldMap.get(key)!; if (key === base.stageField) throw fieldError('sections', `${f.label} is moved with its own steps. Set who may move it on the stages.`);
      if (SAFETY_FIELDS[object]?.[key]) throw fieldError('sections', `${f.label} must stay open to changes. ${SAFETY_FIELDS[object]![key]}`);
      if ((base.fields.find((x) => x.key === key)?.required || marks.required.has(key) || (await configOf(ctx.agency.id, object)).requiredFields?.includes(key) || (f.custom && f.required)) && f.default === undefined) throw fieldError('sections', `${f.label} is needed to save a record, so it cannot be read-only.`);
    }
    if (!s.sections.length) throw fieldError('sections', 'A page needs at least one section.');
    // A new record must be able to get what must be filled in.
    const lost = live.fields.find((f) => f.required && !f.readOnly && (f.custom || base.sections.some((x) => x.fields.includes(f.key))) && !placed.has(f.key)); if (lost) throw fieldError('sections', `${lost.label} is required to save a record. Add it to a section.`);
    const safe = Object.entries(SAFETY_FIELDS[object] ?? {}).find(([k]) => base.sections.some((x) => x.fields.includes(k)) && live.fieldMap.has(k) && !placed.has(k)); if (safe) throw guarded('safety_fields', `${live.fieldMap.get(safe[0])!.label} must stay on the page. ${safe[1]}`, 'sections');
    s.offPage = (s.offPage ?? live.fields.filter((f) => f.custom).map((f) => f.key)).filter((k) => !placed.has(k));
  } else delete s.offPage;
  if (s.listColumns) { s.listColumns = [...new Set(s.listColumns)].filter((k) => known.has(k) || SYSTEM_COLUMNS.includes(k)); if (!s.listColumns.length) throw fieldError('listColumns', 'A list needs at least one column.'); }
  await transaction(async (q) => {
    const [row] = await q<{ config: ObjectConfig }>(`select config from object_override where agency_id = $1 and object = $2 for update`, [ctx.agency.id, object]); const config: ObjectConfig = { ...(row?.config ?? {}) }; const before = lookOf(config, kind);
    for (const k of PARTS[kind]) delete config[k]; Object.assign(config, s); if (kind === 'record_type' && (s.label !== before.label || s.plural !== before.plural)) await freeName(ctx, object, s.label ?? base.label, s.plural ?? base.plural);
    await q(`insert into object_override (agency_id, object, config, updated_at) values ($1,$2,$3,$4) on conflict (agency_id, object) do update set config = excluded.config, updated_at = excluded.updated_at`, [ctx.agency.id, object, JSON.stringify(config), now()]);
    await recordSetupChange(ctx, { kind, item: object, label: base.plural, before: before as SetupState, after: lookOf(config, kind) as SetupState, ...how }, q);
  });
  invalidateAgencySetup(ctx.agency.id); await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'setup', object: 'setup_change', summary: `Changed the ${kind === 'record_layout' ? 'page layout' : 'names or list columns'} of ${base.plural}`, ip: ctx.ip });
}
for (const [kind, label] of [['record_type', 'Record type'], ['record_layout', 'Page layout']] as const) registerSetupItem({ kind, label, permission: 'setup.customize', read: async (ctx, item) => lookOf(await configOf(ctx.agency.id, item), kind) as SetupState, apply: (ctx, item, state, how) => applyLook(kind, ctx, item, state, how) });

const OBJECT = z.string().max(60).describe('Record type key, such as member or referral.');
const SECTIONS = z.array(z.object({ key: z.string().max(60), label: z.string().max(80), columns: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]).optional(), collapsed: z.boolean().optional(), fields: z.array(z.string().max(80)).max(300), required: z.array(z.string().max(80)).max(300).optional().describe('Fields of the section that a person must fill in.'), locked: z.array(z.string().max(80)).max(300).optional().describe('Fields of the section that a person only reads.') })).max(60);
const VERSION = z.number().int().nullish().describe('Version from get_record_type, so that nobody else’s change is overwritten.');
const ownFields = (ctx: Ctx, object: string) => query<{ key: string; section: string | null; config: Record<string, unknown> }>(`select key, section, config from custom_field where agency_id = $1 and object = $2 and active and deleted_at is null order by position, created_at`, [ctx.agency.id, object]);
const leftOut = async (ctx: Ctx, object: string, sections: Array<{ fields: string[] }>) => { const placed = new Set(sections.flatMap((x) => x.fields)); return (await ownFields(ctx, object)).map((f) => f.key).filter((k) => !placed.has(k)); };
const known = (object: string) => { const base = getObject(object); if (!base) throw notFound('Record type'); return base; };
defineAction({
  name: 'get_record_type', title: 'View a record type’s page and list', effect: 'read', permission: ['setup.customize'], description: 'The names, page sections and list columns of a record type as they are now, the standard ones, and the draft of the page.',
  input: z.object({ object: OBJECT }),
  run: async (ctx, { object }) => {
    const base = known(object); const config = await configOf(ctx.agency.id, object); const look = { ...lookOf(config, 'record_type'), ...lookOf(config, 'record_layout') }; const [type, page, draft] = await Promise.all([latestNumber(ctx.agency.id, 'record_type', object), latestNumber(ctx.agency.id, 'record_layout', object), draftOf(ctx, 'record_layout', object)]);
    const own = await ownFields(ctx, object); const standard = { label: base.label, plural: base.plural, sections: placeRest(base.sections, own), listColumns: base.listColumns };
    const roles = await Promise.all(Object.entries(config.roleLayouts ?? {}).map(async ([role_id, l]) => ({ role_id, sections: placeRest(l.sections, own, l.offPage), version: (await latestNumber(ctx.agency.id, 'role_layout', `${object}:${role_id}`)).number })));
    return { key: object, roles, standard, now: { ...standard, ...look, sections: look.sections ? placeRest(look.sections, own, look.offPage) : standard.sections }, changed: Object.keys(look).filter((k) => k !== 'offPage'), version: type.number, changed_by: type.by, page: { version: page.number, changed_by: page.by }, draft: draft ? { sections: placeRest(draft.body.sections as typeof base.sections, own, draft.body.offPage as string[] | undefined), saved_at: new Date(draft.updated_at).toISOString(), saved_by: draft.updated_by_name, outdated: draft.based_on !== page.number } : null };
  },
});
/** The page of one role. It arranges and leaves out; required and read-only are of the record type and stay on everyone's page. */
async function applyRoleLayout(ctx: Ctx, item: string, state: SetupState, how: { source: SetupSource; note?: string | null }): Promise<void> {
  const [object = '', roleId = ''] = item.split(':'); const base = known(object); const live = await resolveObject(ctx.agency.id, object);
  const [role] = await query<{ name: string }>(`select name from role where id::text = $1 and agency_id = $2`, [roleId, ctx.agency.id]); if (!role) throw notFound('Role');
  const wanted = (state as { sections?: ObjectConfig['sections'] } | null)?.sections; const keys = new Set<string>(); const placed = new Set<string>();
  const sections = wanted?.map(({ required: _r, locked: _l, ...x }) => {
    const label = x.label.trim(); if (!label) throw fieldError('sections', 'Section name is required.'); if (keys.has(x.key)) throw badRequest(`Section “${label}” is listed twice.`); keys.add(x.key);
    return { ...x, label, fields: x.fields.filter((f) => (live.fieldMap.has(f) || SYSTEM_COLUMNS.includes(f)) && !placed.has(f) && placed.add(f)) };
  });
  if (sections && !sections.length) throw fieldError('sections', 'A page needs at least one section.');
  // What keeps a member safe stays on every page that had it.
  const safe = sections && Object.entries(SAFETY_FIELDS[object] ?? {}).find(([k]) => base.sections.some((x) => x.fields.includes(k)) && live.fieldMap.has(k) && !placed.has(k));
  if (safe) throw guarded('safety_fields', `${live.fieldMap.get(safe[0])!.label} must stay on the page. ${safe[1]}`);
  const offPage = sections ? await leftOut(ctx, object, sections) : [];
  await transaction(async (q) => {
    const [row] = await q<{ config: ObjectConfig }>(`select config from object_override where agency_id = $1 and object = $2 for update`, [ctx.agency.id, object]); const config: ObjectConfig = { ...(row?.config ?? {}) };
    const before = config.roleLayouts?.[roleId] ?? null; const layouts = { ...(config.roleLayouts ?? {}) }; if (sections) layouts[roleId] = { sections, offPage }; else delete layouts[roleId];
    if (Object.keys(layouts).length) config.roleLayouts = layouts; else delete config.roleLayouts;
    await q(`insert into object_override (agency_id, object, config, updated_at) values ($1,$2,$3,$4) on conflict (agency_id, object) do update set config = excluded.config, updated_at = excluded.updated_at`, [ctx.agency.id, object, JSON.stringify(config), now()]);
    await recordSetupChange(ctx, { kind: 'role_layout', item, label: `${base.plural}: ${role.name}`, before: before as SetupState, after: (layouts[roleId] ?? null) as SetupState, ...how }, q);
  });
  invalidateAgencySetup(ctx.agency.id);
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'setup', object: 'setup_change', summary: `Changed the page layout of ${base.plural} for the role ${role.name}` });
}
registerSetupItem({ kind: 'role_layout', label: 'Page layout of a role', permission: 'setup.customize', apply: applyRoleLayout, read: async (ctx, item) => { const [object = '', roleId = ''] = item.split(':'); return ((await configOf(ctx.agency.id, object)).roleLayouts?.[roleId] ?? null) as SetupState; } });
defineAction({
  name: 'change_role_layout', title: 'Change a record type’s page for one role', effect: 'change', permission: ['setup.customize'], description: 'Arranges the page of a record type for the people of one role. Null gives that role everyone’s page again.',
  input: z.object({ object: OBJECT, role_id: z.uuid().describe('The role.'), sections: SECTIONS.nullable().describe('All sections of that role’s page, in order, each with its fields.'), version: VERSION }),
  run: async (ctx, { object, role_id, sections, version }) => {
    const item = `${object}:${role_id}`; await refuseStale(ctx.agency.id, 'role_layout', item, version);
    await applyRoleLayout(ctx, item, sections ? ({ sections } as SetupState) : null, { source: 'change' }); return { version: (await latestNumber(ctx.agency.id, 'role_layout', item)).number };
  },
});
defineAction({
  name: 'change_record_type', title: 'Change a record type’s names or list columns', effect: 'change', permission: ['setup.customize'], description: 'Changes the names of a record type or the columns of its list. A part left out stays as it is; null puts the standard back.',
  input: z.object({ object: OBJECT, label: z.string().max(60).nullish().describe('Name for one.'), plural: z.string().max(60).nullish().describe('Name for more than one.'), listColumns: z.array(z.string().max(80)).max(60).nullish().describe('Columns of the list, by field key, in order.'), version: VERSION }),
  run: async (ctx, { object, version, ...parts }) => {
    known(object); await refuseStale(ctx.agency.id, 'record_type', object, version); const next: Record<string, unknown> = { ...lookOf(await configOf(ctx.agency.id, object), 'record_type') };
    for (const k of PARTS.record_type) if (parts[k] === null) delete next[k]; else if (parts[k] !== undefined) next[k] = parts[k]; await applyLook('record_type', ctx, object, next, { source: 'change' }); return { version: (await latestNumber(ctx.agency.id, 'record_type', object)).number };
  },
});
defineAction({
  name: 'change_record_layout', title: 'Change a record type’s page', effect: 'change', permission: ['setup.customize'], description: 'Puts the sections and fields of a record type’s page in place for everybody. A draft of the page is dropped. Null puts the standard page back.',
  input: z.object({ object: OBJECT, sections: SECTIONS.nullable().describe('All sections of the page, in order, each with its fields.'), version: VERSION }),
  run: async (ctx, { object, sections, version }) => { known(object); await refuseStale(ctx.agency.id, 'record_layout', object, version); await applyLook('record_layout', ctx, object, sections ? { sections } : {}, { source: 'change' }); await discardDraftOf(ctx, 'record_layout', object); return { version: (await latestNumber(ctx.agency.id, 'record_layout', object)).number }; },
});
defineAction({
  name: 'save_layout_draft', title: 'Save a draft of a record type’s page', effect: 'change', permission: ['setup.customize'], description: 'Keeps the sections and fields of a record type’s page as a draft. Nobody’s page changes until it is published.',
  input: z.object({ object: OBJECT, sections: SECTIONS.min(1).describe('All sections of the page, in order, each with its fields.'), seen: z.string().max(40).nullish().describe('When the draft that the person has open was saved; null when there was none.') }),
  run: async (ctx, { object, sections, seen }) => { known(object); const d = await saveDraftOf(ctx, 'record_layout', object, { sections, offPage: await leftOut(ctx, object, sections) }, seen); return { saved_at: new Date(d.updated_at).toISOString(), saved_by: d.updated_by_name }; },
});
defineAction({
  name: 'publish_layout_draft', title: 'Publish the draft of a record type’s page', effect: 'change', permission: ['setup.customize'], description: 'Puts the draft of a record type’s page in place for everybody, as a new version.',
  input: z.object({ object: OBJECT, anyway: z.boolean().default(false).describe('Publish although the page was changed after the draft was started.') }),
  run: async (ctx, { object, anyway }) => { known(object); await publishDraftOf(ctx, 'record_layout', object, { anyway }); return { version: (await latestNumber(ctx.agency.id, 'record_layout', object)).number }; },
});
defineAction({
  name: 'discard_layout_draft', title: 'Discard the draft of a record type’s page', effect: 'change', permission: ['setup.customize'], description: 'Deletes the draft of a record type’s page. The page in use stays as it is.',
  input: z.object({ object: OBJECT }), run: async (ctx, { object }) => { known(object); await discardDraftOf(ctx, 'record_layout', object); return { ok: true }; },
});
