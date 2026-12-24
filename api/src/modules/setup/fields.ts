// The fields of a record type: added, changed, turned into another type, taken away and put back (precedent: Salesforce Setup, Object Manager,
// “Fields & Relationships”, with its “Where is this used?”). Every change is tried on a copy of the setup first, so that a formula that cannot work,
// or one that would stop working elsewhere, is refused before anything is saved.
import { z } from 'zod';
import { query, transaction } from '../../db/client.js';
import { dayIn } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, fieldError, notFound } from '../../lib/errors.js';
import { count } from '../../lib/words.js';
import { defineAction } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { registerDdl, tableOf } from '../../platform/ddl.js';
import { agencyObjects, invalidateAgencySetup, listRecords, resolveObject, triedSetup, visibleNames, type CustomFieldRow, type ObjectConfig } from '../../platform/engine.js';
import { columnExpr, FIELD_SETTINGS, OPEN_ROLE, STANDARD_SETTINGS } from '../../platform/fields.js';
import { FormulaError, FUNCTIONS, toKeys, toLabels, type FormulaObject } from '../../platform/formula.js';
import { getObject, getPicklist, slug } from '../../platform/registry.js';
import { mustBeSeen } from '../../platform/safety-fields.js';
import { guarded } from '../../platform/guardrails.js';
import { SENSITIVE_TAGS } from '../../platform/sensitive.js';
import { latestNumber, recordSetupChange, refuseStale, registerSetupItem, type SetupSource, type SetupState } from '../../platform/setup-history.js';
import type { FieldDef, FieldType, PicklistOption } from '../../platform/types.js';
import { usesOf } from './field-uses.js';

registerDdl(`alter table custom_field add column if not exists deleted_at timestamptz`, `alter table custom_field add column if not exists deleted_by_name text`);

export const CUSTOM_TYPES = ['text', 'textarea', 'richtext', 'number', 'currency', 'percent', 'date', 'datetime', 'time', 'boolean', 'picklist', 'multipicklist', 'email', 'phone', 'url', 'lookup', 'user', 'tags', 'autonumber'] as const;
const NUMBERS: FieldType[] = ['number', 'currency', 'percent']; const DATES: FieldType[] = ['date', 'datetime']; const LISTS: FieldType[] = ['picklist', 'multipicklist']; const WORDS: FieldType[] = ['text', 'textarea'];
export const ownList = (object: string, key: string) => `custom.${object}.${key}`;
type Config = Record<string, unknown>; type How = { source: SetupSource; note?: string | null };
interface CustomState { label: string; type: FieldType; section: string | null; position: number; active: boolean; config: Config }
interface StandardState { label: string | null; help: string | null; required: boolean; shown: boolean | null; settings: Config }
interface Row extends CustomState { id: string; key: string; deleted_at: Date | null; deleted_by_name: string | null }

const itemOf = (object: string, key: string) => `${object}.${key}`;
const customRow = async (agencyId: string, object: string, key: string, deleted = false) => (await query<Row>(`select id, key, label, type, config, section, position, active, deleted_at, deleted_by_name from custom_field where agency_id = $1 and object = $2 and key = $3 ${deleted ? '' : 'and deleted_at is null'}`, [agencyId, object, key]))[0];
const configOf = async (agencyId: string, object: string): Promise<ObjectConfig> => (await query<{ config: ObjectConfig }>(`select config from object_override where agency_id = $1 and object = $2`, [agencyId, object]))[0]?.config ?? {};
const plain = (r: CustomState): CustomState => ({ label: r.label, type: r.type, section: r.section, position: r.position, active: r.active, config: r.config });
const standardState = (config: ObjectConfig, key: string): StandardState => ({
  label: config.fieldLabels?.[key] ?? null, help: config.fieldHelp?.[key] ?? null, required: config.requiredFields?.includes(key) ?? false, shown: config.hiddenFields ? !config.hiddenFields.includes(key) : null, settings: (config.fieldSettings?.[key] ?? {}) as Config,
});
const isStandard = (object: string, key: string) => getObject(object)?.fields.some((f) => f.key === key) ?? false;

/** Formulas are kept by key. The names people type, and the ones a total uses, are read against the agency's own record types. */
async function formulaObjects(ctx: Ctx, object: string): Promise<{ object: FormulaObject; objectOf: (key: string) => FormulaObject | undefined }> {
  const { objects } = await triedSetup(ctx.agency.id); return { object: objects.get(object)!, objectOf: (k) => objects.get(k) };
}

const bad = (path: string, message: string): never => { throw fieldError(path, message); };
const number = (config: Config, key: string, label: string, least: number, most: number, whole = true) => { const v = config[key]; if (v === undefined) return; if (typeof v !== 'number' || !Number.isFinite(v) || v < least || v > most || (whole && !Number.isInteger(v))) bad(key, `${label}: enter ${whole ? 'a whole number' : 'a number'} from ${least} to ${most}.`); };
/** The other ways in which a kind of value can be entered and shown. */
const DISPLAYS: Partial<Record<FieldType, string[]>> = { number: ['rating', 'duration'], text: ['masked'], textarea: ['address'], lookup: ['file'] };
const inItsName = (object: string, key: string) => { const base = getObject(object)!; return base.nameField === key || Boolean(base.nameTemplate?.includes(`{${key}`)) || base.stageField === key; };
/** Checks the settings of a field and keeps only those its type can have. */
async function checkSettings(ctx: Ctx, object: string, key: string, type: FieldType, raw: Config, standard: FieldDef | null): Promise<Config> {
  const allowed = (standard ? STANDARD_SETTINGS : FIELD_SETTINGS) as readonly string[]; const c: Config = Object.fromEntries(Object.entries(raw).filter(([k, v]) => allowed.includes(k) && v !== undefined && v !== null && v !== '' && v !== false)); const drop = (...keys: string[]) => { for (const k of keys) delete c[k]; };
  const resolved = await resolveObject(ctx.agency.id, object); const other = (k: unknown) => resolved.fieldMap.get(String(k));
  const computed = Boolean(c.formula || c.rollup); if (c.formula && c.rollup) bad('formula', 'A field is a formula or a total, not both.');
  if (computed) drop('required', 'default', 'placeholder', 'unique', 'maxLength', 'min', 'max', 'pattern', 'dates', 'after', 'dependsOn', 'patternMessage', 'numbering', 'display', 'kind', 'picklist', 'ref'); if (type === 'autonumber') drop('required', 'default', 'placeholder', 'unique', 'dependsOn');
  if (!LISTS.includes(type)) drop('picklist', 'dependsOn'); if (type !== 'lookup') drop('ref'); if (!NUMBERS.includes(type)) drop('min', 'max', 'decimals'); if (type !== 'text' || c.display === 'masked') drop('pattern'); if (!c.pattern) drop('patternMessage'); if (!WORDS.includes(type)) drop('maxLength'); if (!DATES.includes(type)) drop('dates', 'after'); if (type !== 'autonumber') drop('numbering');
  if (!['text', 'number', 'email', 'phone', 'url', 'date'].includes(type)) drop('unique'); if (['boolean', 'date', 'datetime', 'time', 'lookup', 'user', 'tags', 'autonumber'].includes(type)) drop('placeholder');
  if (c.kind !== undefined && !(String(c.kind) in SENSITIVE_TAGS)) bad('kind', 'Choose a kind of protected information.');
  if (c.display === 'file') { if (type !== 'lookup') drop('display'); else c.ref = 'document'; }
  // What is covered on the page cannot be filled in for everybody, compared between records or offered as a filter.
  if (c.kind || c.display === 'masked') { drop('default', 'placeholder', 'unique', 'dependsOn'); if (!standard) { c.sensitive = true; c.offFilters = true; } } if (type === 'richtext' || c.display === 'address') drop('default', 'placeholder', 'unique', 'maxLength');
  if (type === 'lookup' && !standard && !(c.ref && getObject(String(c.ref)))) bad('ref', 'Choose which record type this field links to.');
  if (LISTS.includes(type) && !standard && c.picklist !== ownList(object, key) && !getPicklist(String(c.picklist ?? ''))) bad('picklist', 'Choose a picklist or enter the values.');
  number(c, 'maxLength', 'Most characters', 1, type === 'text' ? 255 : 100_000); number(c, 'decimals', 'Decimals', 0, 6); number(c, 'min', 'Lowest', -1e12, 1e12, false); number(c, 'max', 'Highest', -1e12, 1e12, false);
  if (typeof c.min === 'number' && typeof c.max === 'number' && c.min > c.max) bad('max', 'Highest must not be below Lowest.');
  if (c.display !== undefined && !(DISPLAYS[type] ?? []).includes(String(c.display))) bad('display', 'Choose another way to show this kind of value.'); if (c.patternMessage !== undefined && String(c.patternMessage).trim().length > 200) bad('patternMessage', 'Message: use 200 characters or fewer.'); if (c.display === 'rating') { c.max ??= 5; number(c, 'max', 'Stars', 2, 10); drop('min', 'decimals'); } if (c.display === 'duration') { c.min ??= 0; drop('decimals'); }
  if (c.pattern !== undefined && (String(c.pattern).length > 40 || !/[9A*]/.test(String(c.pattern)))) bad('pattern', 'Format: use 9 for a digit, A for a letter, and * for either (up to 40 characters).');
  if (c.dates !== undefined && !['not_future', 'not_past'].includes(String(c.dates))) bad('dates', 'Choose which dates are allowed.');
  if (c.after !== undefined && (c.after === key || !DATES.includes(other(c.after)?.type as FieldType))) bad('after', 'Choose another date of this record.');
  if (c.numbering !== undefined) { const n = c.numbering as { prefix?: unknown; digits?: unknown }; const prefix = String(n.prefix ?? '').trim(); const digits = Number(n.digits ?? 4); if (prefix.length > 12 || !Number.isInteger(digits) || digits < 1 || digits > 10) bad('numbering', 'Use a prefix of up to 12 characters and 1 to 10 digits.'); c.numbering = { prefix, digits }; }
  if (c.access !== undefined) {
    const roles = new Set((await query<{ key: string }>(`select key from role where agency_id = $1`, [ctx.agency.id])).map((r) => r.key)); const access = Object.fromEntries(Object.entries(c.access as Record<string, unknown>).filter(([, v]) => v === 'hidden' || v === 'read'));
    if (standard && Object.values(access).includes('hidden')) { const must = mustBeSeen(object, key); if (must) throw guarded('safety_fields', `${standard.label} cannot be hidden. ${must}`, 'access'); if (inItsName(object, key)) bad('access', `${standard.label} is part of the name of the record, so it cannot be hidden.`); if (standard.required) bad('access', `${standard.label} is needed by the product and cannot be hidden.`); }
    if (access[OPEN_ROLE]) bad('access', 'The administrator role always sees and changes every field.'); const gone = Object.keys(access).find((k) => !roles.has(k)); if (gone) bad('access', 'A role in this list no longer exists.'); if (Object.keys(access).length) c.access = access; else drop('access');
  }
  if (c.dependsOn !== undefined) {
    const d = c.dependsOn as { field?: unknown; map?: Record<string, unknown> }; const parent = other(d.field); if (!parent || parent.key === key || !['picklist', 'boolean'].includes(parent.type)) return bad('dependsOn', 'Choose another list or yes/no field of this record.');
    for (let at: FieldDef | undefined = parent, n = 0; at && n < 20; at = at.dependsOn && other(at.dependsOn.field), n++) if (at.key === key) bad('dependsOn', `“${parent.label}” already depends on this field.`);
    const list = await listOptions(ctx, String(standard?.picklist ?? c.picklist)); const map = Object.fromEntries(Object.entries(d.map ?? {}).filter((x): x is [string, string[]] => Array.isArray(x[1])).map(([k, v]) => [k, v.map(String).filter((x) => list.some((o) => o.value === x))]));
    if (!Object.keys(map).length) bad('dependsOn', `Choose at least one answer of ${parent.label} and the values that go with it.`); c.dependsOn = { field: parent.key, map };
  }
  if (c.visibleWhen !== undefined) {
    const w = c.visibleWhen as { field?: unknown; in?: unknown[] }; const parent = other(w.field); if (!parent || parent.key === key || !(['picklist', 'boolean'].includes(parent.type) || (parent.type === 'lookup' && parent.ref === 'program')) || parent.formula || parent.rollup) return bad('visibleWhen', 'Choose a list, a yes/no field or the program of this record.');
    for (let at: FieldDef | undefined = parent, n = 0; at && n < 20; at = at.visibleWhen && other(at.visibleWhen.field), n++) if (at.key === key) bad('visibleWhen', `“${parent.label}” itself shows only with this field.`);
    const known: unknown[] = parent.type === 'boolean' ? [true, false] : parent.type === 'lookup' ? (await query<{ id: string }>(`select id from o_program where agency_id = $1 and deleted_at is null`, [ctx.agency.id])).map((p) => p.id) : (await listOptions(ctx, String(parent.picklist))).map((o) => o.value);
    const values = [...new Set((Array.isArray(w.in) ? w.in : []).filter((v) => known.includes(v)))]; if (!values.length) bad('visibleWhen', `Choose at least one answer of ${parent.label}.`); c.visibleWhen = { field: parent.key, in: values };
  }
  if (c.default !== undefined) {
    const v = c.default; const wrong = () => bad('default', 'Enter a default value that’s valid for this field.');
    if (DATES.includes(type) ? !(v === '$today' && type === 'date') && !(v === '$now' && type === 'datetime') && !/^\d{4}-\d{2}-\d{2}/.test(String(v)) : type === 'user' ? v !== '$me' : NUMBERS.includes(type) ? typeof v !== 'number' : type === 'boolean' ? typeof v !== 'boolean' : ['lookup', 'json', 'tags'].includes(type) ? true : false) wrong();
    if (LISTS.includes(type)) { const list = await listOptions(ctx, String(standard?.picklist ?? c.picklist)); const values = [v].flat().map(String); if ((type === 'picklist') === Array.isArray(v) || values.some((x) => !list.some((o) => o.value === x))) wrong(); }
  }
  if (raw.default === false && type === 'boolean') c.default = false;
  if (!standard) { c.required = Boolean(c.required); c.sensitive = Boolean(c.sensitive); }
  if (c.formula || c.rollup) {
    const env = await formulaObjects(ctx, object);
    if (c.formula) try { c.formula = toKeys(String(c.formula), env); } catch (error) { if (error instanceof FormulaError) bad('formula', error.message); throw error; }
    if (c.rollup) { const r = c.rollup as NonNullable<FieldDef['rollup']>; if (r.filters?.some((f) => f.value === 'me' || (Array.isArray(f.value) && f.value.includes('me')) || f.field === 'member_group')) bad('rollup', 'A total’s conditions can’t refer to the current user or a member group.'); }
  }
  return c;
}
const listOptions = async (ctx: Ctx, key: string): Promise<PicklistOption[]> => (await query<{ options: PicklistOption[] }>(`select options from picklist_override where agency_id = $1 and key = $2`, [ctx.agency.id, key]))[0]?.options ?? getPicklist(key)?.options ?? [];

/** Builds the setup with this change and refuses it when the field, or one that worked before, would not work. */
async function tryIt(ctx: Ctx, object: string, key: string, row: CustomFieldRow | null): Promise<FieldDef | undefined> {
  const [before, after] = await Promise.all([triedSetup(ctx.agency.id), triedSetup(ctx.agency.id, (rows) => [...rows.filter((r) => !(r.object === object && r.key === key)), ...(row ? [row] : [])])]);
  const field = after.objects.get(object)?.fieldMap.get(key); if (field?.problem) bad(field.rollup ? 'rollup' : 'formula', field.problem);
  for (const [k, o] of after.objects) for (const f of o.fieldMap.values()) if (f.problem && !(k === object && f.key === key) && !before.objects.get(k)?.fieldMap.get(f.key)?.problem) throw badRequest(`“${f.label}” on ${o.plural} would stop working. ${f.problem}`);
  // A worked-out field is asked for once, so that a mistake no rule foresaw is not found on the list page.
  if (field?.sql) try { await query(`select ${field.sql('t')} from ${tableOf(object)} t where t.agency_id = $1 limit 1`, [ctx.agency.id]); } catch (error) { if (/^(22|42)/.test((error as { code?: string }).code ?? '')) bad(field.rollup ? 'rollup' : 'formula', 'This formula can’t be calculated for existing records. Check numbers, dates, and text.'); throw error; }
  return field;
}

/** Puts the state of one field in place, records the change, and forgets the old setup. The one way in: the screen, the assistant and a restore. */
export async function applyField(ctx: Ctx, object: string, key: string, state: SetupState, how: How, id?: string): Promise<void> {
  const base = getObject(object); if (!base) throw notFound('Record type');
  const known = base.fields.find((f) => f.key === key);
  if (known) {
    const s = (state ?? { label: null, help: null, required: false, shown: null, settings: {} }) as unknown as StandardState; const settings = await checkSettings(ctx, object, key, known.type, s.settings ?? {}, known);
    if (known.required && s.shown === false) throw badRequest(`${known.label} is needed by the product and cannot be hidden.`); if (s.required && s.shown === false) throw badRequest('A required field cannot be hidden.'); const must = s.shown === false ? mustBeSeen(object, key) : null; if (must) throw guarded('safety_fields', `${known.label} cannot be turned off. ${must}`);
    if (known.readOnly && (s.required || Object.keys(settings).some((k) => k !== 'access'))) throw badRequest(`${known.label} is filled by the product. Only its name, help text and access can change.`);
    const uses = s.shown === false ? (await usesOf(ctx, object, key)).filter((u) => u.blocks) : []; const was = standardState(await configOf(ctx.agency.id, object), key); if (uses.length && was.shown !== false) throw badRequest(`“${known.label}” is used in ${count(uses.length, 'other place')}. Take it out there first.`);
    await transaction(async (q) => {
      const [row] = await q<{ config: ObjectConfig }>(`select config from object_override where agency_id = $1 and object = $2 for update`, [ctx.agency.id, object]); const config: ObjectConfig = { ...(row?.config ?? {}) }; const before = standardState(config, key);
      const put = <T>(from: Record<string, T> | undefined, value: T | null) => { const next = { ...(from ?? {}) }; if (value === null) delete next[key]; else next[key] = value; return Object.keys(next).length ? next : undefined; };
      config.fieldLabels = put(config.fieldLabels, s.label?.trim() && s.label.trim() !== known.label ? s.label.trim() : null); config.fieldHelp = put(config.fieldHelp, s.help !== null && s.help !== undefined && s.help.trim() !== (known.help ?? '') ? s.help.trim() : null); config.fieldSettings = put(config.fieldSettings, Object.keys(settings).length ? settings : null);
      const required = new Set(config.requiredFields ?? []); if (s.required && !known.required) required.add(key); else required.delete(key); config.requiredFields = required.size ? [...required] : undefined;
      const standardShown = !known.offByDefault; const shown = s.shown ?? standardShown; const hidden = new Set(config.hiddenFields ?? base.fields.filter((f) => f.offByDefault).map((f) => f.key)); if (shown !== !hidden.has(key)) { if (shown) hidden.delete(key); else hidden.add(key); config.hiddenFields = [...hidden]; }
      await q(`insert into object_override (agency_id, object, config, updated_at) values ($1,$2,$3,$4) on conflict (agency_id, object) do update set config = excluded.config, updated_at = excluded.updated_at`, [ctx.agency.id, object, JSON.stringify(config), now()]);
      await recordSetupChange(ctx, { kind: 'field', item: itemOf(object, key), label: `${base.label}: ${s.label?.trim() || known.label}`, before: before as unknown as SetupState, after: standardState(config, key) as unknown as SetupState, ...how }, q);
    });
  } else {
    const row = await customRow(ctx.agency.id, object, key, true); const live = row && !row.deleted_at ? row : undefined; const s = state as unknown as CustomState | null;
    if (!s) {
      if (!live) return; const uses = (await usesOf(ctx, object, key)).filter((u) => u.blocks); if (uses.length) throw badRequest(`“${live.label}” is used in ${count(uses.length, 'other place')}. Take it out there first.`); await tryIt(ctx, object, key, null);
      await transaction(async (q) => { await q(`update custom_field set active = false, deleted_at = $2, deleted_by_name = $3, updated_at = $2 where id = $1`, [live.id, now(), ctx.user.name]); await recordSetupChange(ctx, { kind: 'field', item: itemOf(object, key), label: `${base.label}: ${live.label}`, before: plain(live) as unknown as SetupState, after: null, ...how }, q); });
    } else {
      if (!CUSTOM_TYPES.includes(s.type as never)) bad('type', 'Choose a type.'); if (row && row.type !== s.type) throw badRequest(`This field was a different type then. Change its type on the field first.`);
      const label = s.label.trim(); if (!label) bad('label', 'Name is required.'); const twin = [...(await resolveObject(ctx.agency.id, object)).fieldMap.values()].find((f) => f.key !== key && f.label.toLowerCase() === label.toLowerCase()); if (twin && label !== live?.label) bad('label', `${base.label} already has a field called “${twin.label}”.`);
      const config = await checkSettings(ctx, object, key, s.type, s.config ?? {}, null); const active = s.active !== false; const next: CustomState = { label, type: s.type, section: s.section ?? null, position: s.position ?? 100, active, config };
      if (live?.active && !active) { const uses = (await usesOf(ctx, object, key)).filter((u) => u.blocks); if (uses.length) throw badRequest(`“${live.label}” is used in ${count(uses.length, 'other place')}. Take it out there first.`); }
      await tryIt(ctx, object, key, active ? { object, key, ...next } : null);
      if (config.unique && !live?.config.unique) { const [twins] = await query<{ n: number }>(`select count(*)::int as n from (select 1 from ${tableOf(object)} where agency_id = $1 and deleted_at is null and coalesce(custom->>$2, '') <> '' group by custom->>$2 having count(*) > 1) x`, [ctx.agency.id, key]); if (twins!.n) bad('unique', `${count(twins!.n, 'value')} ${twins!.n === 1 ? 'is' : 'are'} already on more than one record. Correct those first.`); }
      const settled = { ...next, config }; const params = [label, s.type, JSON.stringify(config), settled.section, settled.position, active, now()];
      await transaction(async (q) => {
        if (row) await q(`update custom_field set label = $2, type = $3, config = $4, section = $5, position = $6, active = $7, updated_at = $8, deleted_at = null, deleted_by_name = null where id = $1`, [row.id, ...params]);
        else await q(`insert into custom_field (id, agency_id, object, key, label, type, config, section, position, active, created_at, updated_at) values (coalesce($1::uuid, gen_random_uuid()), $9, $10, $11, $2, $3, $4, $5, $6, $7, $8, $8)`, [id ?? null, ...params, ctx.agency.id, object, key]);
        await recordSetupChange(ctx, { kind: 'field', item: itemOf(object, key), label: `${base.label}: ${label}`, before: live ? (plain(live) as unknown as SetupState) : null, after: settled as unknown as SetupState, ...how }, q);
      });
    }
  }
  invalidateAgencySetup(ctx.agency.id);
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'setup', object: 'setup_change', summary: `${state ? 'Changed' : 'Removed'} field “${known?.label ?? (state as { label?: string } | null)?.label ?? key}” on ${base.plural}`, ip: ctx.ip });
}
registerSetupItem({
  kind: 'field', label: 'Field', permission: 'setup.customize',
  read: async (ctx, item) => { const [object, key] = split(item); if (isStandard(object, key)) return standardState(await configOf(ctx.agency.id, object), key) as unknown as SetupState; const row = await customRow(ctx.agency.id, object, key); return row ? (plain(row) as unknown as SetupState) : null; },
  apply: async (ctx, item, state, how) => { const [object, key] = split(item); await applyField(ctx, object, key, state, how); },
});
const split = (item: string): [string, string] => { const at = item.indexOf('.'); return [item.slice(0, at), item.slice(at + 1)]; };

// ---------- What the screens and the assistant call ----------

const OBJECT = z.string().max(60).describe('Record type key, such as member or referral.'); const KEY = z.string().max(80).describe('Field key, from get_record_fields.');
const settings = z.record(z.string(), z.unknown()).default({}).describe('Settings: required, sensitive, help, default ($today, $now and $me mean the day, moment and person), placeholder, unique, maxLength, min, max, decimals, pattern (9 digit, A letter, * either), patternMessage (what is said when it does not fit), dates (not_future or not_past), after (a date field), picklist (list key), ref (record type), dependsOn {field, map}, access {role key: hidden or read}, formula, rollup {object, field, op, of, filters, match}, numbering {prefix, digits}, display (number: rating or duration; text: masked; text area: address; lookup: file), kind (protected information: sensitive_service, abortion, part2, minor_consent, hiv or mental_health). A setting left out is cleared.');

defineAction({
  name: 'get_record_fields', title: 'View the fields of a record type', effect: 'read', permission: ['setup.customize'], description: 'Every field of a record type with its settings: those of the product and those the agency added, also the ones turned off or deleted. Formulas are written with the names of the fields.',
  input: z.object({ object: OBJECT }),
  run: async (ctx, { object }) => {
    const base = getObject(object); if (!base) throw notFound('Record type');
    const [resolved, config, rows, env] = await Promise.all([resolveObject(ctx.agency.id, object), configOf(ctx.agency.id, object), query<Row>(`select id, key, label, type, config, section, position, active, deleted_at, deleted_by_name from custom_field where agency_id = $1 and object = $2 order by position, created_at`, [ctx.agency.id, object]), formulaObjects(ctx, object)]);
    const numbers = new Map((await query<{ item: string; n: number }>(`select item, max(number)::int as n from setup_change where agency_id = $1 and kind = 'field' and item like $2 group by item`, [ctx.agency.id, `${object}.%`])).map((r) => [split(r.item)[1], r.n]));
    return {
      object: { key: object, label: resolved.label, plural: resolved.plural }, sections: resolved.sections.map((x) => ({ key: x.key, label: x.label })),
      // The most a role can do with the field: what it can do with the record.
      kinds: Object.entries(SENSITIVE_TAGS).map(([value, label]) => ({ value, label })),
      roles: (await query<{ key: string; name: string; permissions: string[] }>(`select key, name, permissions from role where agency_id = $1 and key <> $2 order by system desc, name`, [ctx.agency.id, OPEN_ROLE])).map((r) => ({ key: r.key, name: r.name, most: r.permissions.includes(`${object}.edit`) || r.permissions.includes(`${object}.create`) ? 'edit' as const : base.everyoneViews || r.permissions.includes(`${object}.view`) ? 'read' as const : 'none' as const })),
      // What a total can count: the record types that link here and are open to the same people.
      linked: (await agencyObjects(ctx.agency.id)).flatMap((o) => o.fields.filter((f) => f.type === 'lookup' && f.ref === object && !f.listOf).map((f) => ({ object: o.key, field: f.key, label: o.plural, by: f.label, numbers: o.fields.filter((x) => [...NUMBERS, ...DATES].includes(x.type) && !x.sensitive).map((x) => ({ key: x.key, label: x.label, type: x.type })) }))),
      fields: [
        ...base.fields.filter((f) => f.type !== 'json').map((f) => { const s = standardState(config, f.key); return { key: f.key, custom: false, label: s.label ?? f.label, standard_label: f.label, type: f.type, help: s.help ?? f.help ?? null, required: Boolean(f.required) || s.required, always_required: Boolean(f.required), set_by_product: Boolean(f.readOnly) || f.type === 'autonumber', sensitive: Boolean(f.sensitive), must_show: mustBeSeen(object, f.key), in_name: inItsName(object, f.key) || Boolean(f.required), shown: s.shown ?? !f.offByDefault, standard_shown: !f.offByDefault, changed: s.label !== null || s.help !== null || s.required || (s.shown !== null && s.shown === Boolean(f.offByDefault)) || Object.keys(s.settings).length > 0, picklist: f.picklist ?? null, ref: f.ref ?? null, settings: s.settings, version: numbers.get(f.key) ?? 0, state: 'on' as const, problem: null }; }),
        ...rows.map((r) => ({ key: r.key, custom: true, label: r.label, standard_label: r.label, type: r.type, help: (r.config.help as string | undefined) ?? null, required: Boolean(r.config.required), always_required: false, set_by_product: Boolean(r.config.formula || r.config.rollup) || r.type === 'autonumber', sensitive: Boolean(r.config.sensitive || resolved.fieldMap.get(r.key)?.sensitive), shown: r.active, standard_shown: true, changed: false, picklist: (r.config.picklist as string | undefined) ?? null, ref: (r.config.ref as string | undefined) ?? null, section: r.section, position: r.position,
          settings: { ...r.config, ...(r.config.formula ? { formula: toLabels(String(r.config.formula), env) } : {}) }, version: numbers.get(r.key) ?? 0, state: r.deleted_at ? ('deleted' as const) : r.active ? ('on' as const) : ('off' as const), deleted_at: r.deleted_at, deleted_by: r.deleted_by_name, problem: resolved.fieldMap.get(r.key)?.problem ?? null })),
      ],
    };
  },
});

/** A key made from the name that no field of the record type has, or ever had. */
async function newKey(ctx: Ctx, object: string, label: string): Promise<string> {
  const stem = `c_${slug(label).slice(0, 40)}`; if (stem === 'c_') bad('label', 'Use letters or numbers in the name.'); const used = new Set((await query<{ key: string }>(`select key from custom_field where agency_id = $1 and object = $2`, [ctx.agency.id, object])).map((r) => r.key)); let key = stem; for (let n = 2; used.has(key); n++) key = `${stem}_${n}`; return key;
}
defineAction({
  name: 'add_record_field', title: 'Add a field', effect: 'final', permission: ['setup.customize'], description: 'Adds a field of the agency to a record type. For a picklist, give the values, or the key of a list in the settings.',
  input: z.object({ object: OBJECT, label: z.string().trim().min(1, 'Label is required.').max(80).describe('Name of the field.'), type: z.enum(CUSTOM_TYPES).describe('Kind of value. For a formula or a total: number, currency, percent, text, date, datetime or boolean.'), section: z.string().max(60).nullish().describe('Section of the page, by key.'), values: z.array(z.string().trim().min(1).max(120)).max(300).nullish().describe('Values of a new dropdown list.'), number_existing: z.boolean().default(false).describe('For an auto number: also number the records that exist, oldest first.'), settings }),
  run: async (ctx, i) => {
    if (!getObject(i.object)) throw notFound('Record type'); const key = await newKey(ctx, i.object, i.label); const config: Config = { ...i.settings }; const list = ownList(i.object, key); const own = LISTS.includes(i.type) && !config.picklist;
    if (own) {
      const seen = new Set<string>(); const options = (i.values ?? []).map((label) => { const value = slug(label) || label; if (seen.has(value)) bad('values', `“${label}” is listed twice.`); seen.add(value); return { value, label }; }); if (!options.length) bad('values', 'Values are required.');
      await query(`insert into picklist_override (agency_id, key, options, updated_at) values ($1,$2,$3,$4) on conflict (agency_id, key) do update set options = excluded.options, updated_at = excluded.updated_at`, [ctx.agency.id, list, JSON.stringify(options), now()]); config.picklist = list;
      // Answers of the new list are named by their label while the field is new; from here on they are kept by value.
      const valueOf = (v: unknown) => options.find((o) => o.label === v || o.value === v)?.value ?? v; if (config.default !== undefined) config.default = Array.isArray(config.default) ? config.default.map(valueOf) : valueOf(config.default); const d = config.dependsOn as FieldDef['dependsOn']; if (d?.map) config.dependsOn = { ...d, map: Object.fromEntries(Object.entries(d.map).map(([k, v]) => [k, v.map((x) => String(valueOf(x)))])) };
    }
    try { await applyField(ctx, i.object, key, { label: i.label, type: i.type, section: i.section ?? null, position: 100, active: true, config }, { source: 'change' }); } catch (error) { if (own) await query(`delete from picklist_override where agency_id = $1 and key = $2 and not exists (select 1 from custom_field where agency_id = $1 and object = $3 and key = $4)`, [ctx.agency.id, list, i.object, key]); throw error; }
    return { key, numbered: i.type === 'autonumber' && i.number_existing ? await numberExisting(ctx, i.object, key) : 0 };
  },
});
/** Gives every record without a number the next one, oldest first, and moves the counter behind them. */
async function numberExisting(ctx: Ctx, object: string, key: string): Promise<number> {
  const row = (await customRow(ctx.agency.id, object, key))!; const n = (row.config.numbering ?? {}) as { prefix?: string; digits?: number }; const counter = `${object}.${key}`;
  return transaction(async (q) => {
    await q(`insert into counter (agency_id, key, value) values ($1, $2, 0) on conflict (agency_id, key) do nothing`, [ctx.agency.id, counter]); const [at] = await q<{ value: number }>(`select value from counter where agency_id = $1 and key = $2 for update`, [ctx.agency.id, counter]);
    const done = await q(`with x as (select id, row_number() over (order by created_at, id) + $3::bigint as n from ${tableOf(object)} where agency_id = $1 and coalesce(custom->>$2, '') = '') update ${tableOf(object)} t set custom = t.custom || jsonb_build_object($2::text, $4::text || lpad(x.n::text, greatest($5::int, length(x.n::text)), '0')) from x where x.id = t.id returning t.id`, [ctx.agency.id, key, Number(at!.value), n.prefix ?? '', n.digits ?? 4]);
    await q(`update counter set value = value + $3 where agency_id = $1 and key = $2`, [ctx.agency.id, counter, done.length]); return done.length;
  });
}
defineAction({
  name: 'change_record_field', title: 'Change a field', effect: 'final', permission: ['setup.customize'], description: 'Changes the name, section, state or settings of a field. For a field of the product: its name, help text, whether it is required or shown, default, example and which choices go with another answer.',
  input: z.object({ object: OBJECT, key: KEY, label: z.string().trim().min(1, 'Label is required.').max(80).describe('Name of the field.'), section: z.string().max(60).nullish().describe('Section of the page, by key (own fields).'), shown: z.boolean().default(true).describe('Whether the field is in use.'), settings, version: z.number().int().nullish().describe('Version from get_record_fields, so that nobody else’s change is overwritten.') }),
  run: async (ctx, i) => {
    await refuseStale(ctx.agency.id, 'field', itemOf(i.object, i.key), i.version);
    if (isStandard(i.object, i.key)) { const { help, required, ...rest } = i.settings; await applyField(ctx, i.object, i.key, { label: i.label, help: typeof help === 'string' ? help : help === null ? '' : null, required: Boolean(required), shown: i.shown, settings: rest }, { source: 'change' }); }
    else { const row = await customRow(ctx.agency.id, i.object, i.key); if (!row) throw notFound('Field'); await applyField(ctx, i.object, i.key, { ...plain(row), label: i.label, section: i.section === undefined ? row.section : i.section, active: i.shown, config: i.settings }, { source: 'change' }); }
    return { version: (await latestNumber(ctx.agency.id, 'field', itemOf(i.object, i.key))).number };
  },
});
defineAction({
  name: 'find_field_uses', title: 'See where a field is used', effect: 'read', permission: ['setup.customize'], description: 'Where a field is used: formulas, lists, reports, rules, workflows, templates and imports, and how many records have a value.',
  input: z.object({ object: OBJECT, key: KEY }),
  run: async (ctx, i) => {
    const custom = !isStandard(i.object, i.key); if (custom ? !(await customRow(ctx.agency.id, i.object, i.key, true)) : !getObject(i.object)) throw notFound('Field'); const f = (await resolveObject(ctx.agency.id, i.object)).fieldMap.get(i.key); const col = custom ? `custom->$2` : `to_jsonb("${i.key}")`;
    const [filled] = f?.sql ? [{ n: null, all: null }] : await query<{ n: number; all: number }>(`select count(*) filter (where v is not null and v not in ('null'::jsonb, '""'::jsonb, '[]'::jsonb))::int as n, count(*)::int as all from (select ${col} as v from ${tableOf(i.object)} where agency_id = $1 and deleted_at is null) x`, custom ? [ctx.agency.id, i.key] : [ctx.agency.id]);
    return { uses: await usesOf(ctx, i.object, i.key), records: filled!.n, all: filled!.all };
  },
});
defineAction({
  name: 'delete_record_field', title: 'Delete a field', effect: 'final', permission: ['setup.customize'], description: 'Takes a field the agency added off every page. Its values stay on the records and come back when the field is restored. Refused while something else uses the field.',
  input: z.object({ object: OBJECT, key: KEY }), run: async (ctx, i) => { if (!(await customRow(ctx.agency.id, i.object, i.key))) throw notFound('Field'); await applyField(ctx, i.object, i.key, null, { source: 'change' }); return { ok: true }; },
});
defineAction({
  name: 'restore_record_field', title: 'Restore a deleted field', effect: 'final', permission: ['setup.customize'], description: 'Puts a deleted field back, with the values the records had.',
  input: z.object({ object: OBJECT, key: KEY }), run: async (ctx, i) => { const row = await customRow(ctx.agency.id, i.object, i.key, true); if (!row?.deleted_at) throw notFound('Deleted field'); await applyField(ctx, i.object, i.key, { ...plain(row), active: true }, { source: 'restore' }); return { ok: true }; },
});
defineAction({
  name: 'try_formula', title: 'Try a formula', effect: 'read', permission: ['setup.customize'], description: 'Checks a formula or a total and shows what it gives for up to five recent records. Saves nothing.',
  input: z.object({ object: OBJECT, key: z.string().max(80).nullish().describe('The field it belongs to, when it exists already.'), type: z.enum(CUSTOM_TYPES).describe('Kind of value the field shows.'), settings }),
  run: async (ctx, i) => {
    if (!getObject(i.object)) throw notFound('Record type'); const key = i.key ?? 'c_tried'; const config = await checkSettings(ctx, i.object, key, i.type, i.settings, null); if (!config.formula && !config.rollup) bad('formula', 'Formula is required.');
    const field = (await tryIt(ctx, i.object, key, { object: i.object, key, label: 'Result', type: i.type, config, section: null, position: 1 }))!; if (!ctx.can(`${i.object}.view`)) return { rows: [] };
    const recent = await listRecords(ctx, i.object, { pageSize: 5, sort: [{ field: 'updated_at', dir: 'desc' }] }); const hidden = field.sensitive && !ctx.can('phi.sensitive');
    const values = new Map((await query<{ id: string; v: unknown }>(`select t.id, ${field.sql!('t')} as v from ${tableOf(i.object)} t where t.agency_id = $1 and t.id = any($2::uuid[])`, [ctx.agency.id, recent.records.map((r) => r.id)])).map((r) => [r.id, r.v]));
    // Without a result: which of its fields have no value. A wrong formula and missing data must not look alike.
    const own = (await resolveObject(ctx.agency.id, i.object)).fieldMap; const inputs = [...new Set([...String(config.formula ?? '').matchAll(/\[([^\].]+)[^\]]*\]/g)].map((m) => own.get(m[1]!)))].filter((f): f is FieldDef => Boolean(f)); const blank = new Map<string, string[]>();
    if (inputs.length && !hidden) for (const f of inputs) for (const row of await query<{ id: string }>(`select t.id from ${tableOf(i.object)} t where t.agency_id = $1 and t.id = any($2::uuid[]) and coalesce((${columnExpr(f)})::text, '') in ('', '{}', '[]')`, [ctx.agency.id, recent.records.map((r) => r.id)])) blank.set(row.id, [...(blank.get(row.id) ?? []), f.label]);
    return { rows: recent.records.map((r) => { const value = hidden ? '•••••' : values.get(r.id) ?? null; return { id: r.id, name: String(r._name ?? 'Untitled'), value, empty: value === null ? blank.get(r.id) ?? [] : [] }; }) };
  },
});
defineAction({ name: 'list_formula_functions', title: 'View formula functions', effect: 'read', permission: ['setup.customize'], description: 'The functions a formula can use, with how each is written.', input: z.object({}), run: async () => ({ functions: Object.entries(FUNCTIONS).map(([name, f]) => ({ name, help: f.help })) }) });

// ---------- Another type ----------

const TO: Partial<Record<FieldType, FieldType[]>> = {
  text: ['textarea', 'picklist', 'email', 'phone', 'url', 'number', 'date'], textarea: ['text'], number: ['currency', 'percent', 'text'], currency: ['number', 'text'], percent: ['number', 'text'], date: ['datetime', 'text'], datetime: ['date', 'text'], time: ['text'], boolean: ['text', 'picklist'],
  picklist: ['multipicklist', 'text'], multipicklist: ['tags', 'text'], tags: ['text'], email: ['text'], phone: ['text'], url: ['text'], autonumber: ['text'],
};
const EMPTY = Symbol('cannot');
/** One value in its new type, or EMPTY when it cannot be read as one. */
function converted(v: unknown, from: FieldType, to: FieldType, c: { options: PicklistOption[]; zone: string }): unknown {
  const label = (x: unknown) => c.options.find((o) => o.value === x)?.label ?? String(x); const words = from === 'picklist' ? label(v) : from === 'multipicklist' ? (v as unknown[]).map(label).join('; ') : from === 'tags' ? (v as unknown[]).join('; ') : from === 'boolean' ? (v ? 'Yes' : 'No') : from === 'date' || from === 'datetime' ? new Date(from === 'date' ? `${String(v)}T12:00:00Z` : String(v)).toLocaleString('en-US', { timeZone: from === 'date' ? 'UTC' : c.zone, dateStyle: 'medium', ...(from === 'datetime' ? { timeStyle: 'short' as const } : {}) }) : String(v);
  switch (to) {
    case 'text': return words.length > 255 || /\n/.test(words) ? EMPTY : words; case 'textarea': return words; case 'picklist': return slug(words) || words; case 'multipicklist': return [v]; case 'tags': return (v as unknown[]).map(label);
    case 'currency': case 'percent': return to === 'currency' ? Math.round(Number(v) * 100) / 100 : Number(v); case 'number': { const n = Number(words.replace(/[$,%\s]/g, '')); return words.trim() && Number.isFinite(n) ? n : EMPTY; }
    case 'date': { if (from === 'datetime') return dayIn(c.zone, new Date(String(v))); const m = /^(?:(\d{4})-(\d{2})-(\d{2})|(\d{1,2})\/(\d{1,2})\/(\d{4}))$/.exec(words.trim()); if (!m) return EMPTY; const day = m[1] ? words.trim() : `${m[6]}-${m[4]!.padStart(2, '0')}-${m[5]!.padStart(2, '0')}`; const at = new Date(`${day}T00:00:00Z`); return Number.isNaN(at.getTime()) || at.toISOString().slice(0, 10) !== day ? EMPTY : day; }
    case 'email': return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(words.trim()) ? words.trim().toLowerCase() : EMPTY; case 'phone': { const d = words.replace(/\D/g, '').replace(/^1(?=\d{10}$)/, ''); return /^[2-9]\d{2}[2-9]\d{6}$/.test(d) ? `+1${d}` : EMPTY; } case 'url': { const u = /^https?:\/\//i.test(words) ? words.trim() : `https://${words.trim()}`; return /^https?:\/\/[^\s]+\.[^\s]+$/i.test(u) ? u : EMPTY; }
    default: return EMPTY;
  }
}
async function typeChange(ctx: Ctx, object: string, key: string, to: FieldType) {
  const row = await customRow(ctx.agency.id, object, key); if (!row) throw notFound('Field'); if (row.config.formula || row.config.rollup) throw badRequest('To change the result type of a formula or total, edit its settings.'); if (!TO[row.type]?.includes(to)) throw badRequest('This field cannot become that type.');
  const options = row.config.picklist ? await listOptions(ctx, String(row.config.picklist)) : []; const zone = ctx.agency.timezone;
  const rows = await query<{ id: string; v: unknown }>(`select id, custom->$2 as v from ${tableOf(object)} where agency_id = $1 and custom ? $2 and custom->$2 not in ('null'::jsonb, '""'::jsonb, '[]'::jsonb)`, [ctx.agency.id, key]);
  // A date kept as a moment starts at the agency's midnight of that day, which the database knows how to find.
  const moved = rows.map((r) => ({ id: r.id, v: row.type === 'date' && to === 'datetime' ? r.v : converted(r.v, row.type, to, { options, zone }), was: r.v })); const failed = moved.filter((m) => m.v === EMPTY); const values = to === 'picklist' ? new Set(moved.map((m) => m.v)) : new Set();
  return { row, moved, failed, tooMany: values.size > 200 };
}
const TYPE = z.enum(CUSTOM_TYPES).describe('The new type.');
defineAction({
  name: 'check_field_type', title: 'Check a new field type', effect: 'read', permission: ['setup.customize'], description: 'Whether the values of a field can become another type: how many can, and records where the value cannot.',
  input: z.object({ object: OBJECT, key: KEY, type: TYPE.nullish().describe('The new type. Leave out to see which types are possible.') }),
  run: async (ctx, i) => {
    const row = await customRow(ctx.agency.id, i.object, i.key); if (!row) throw notFound('Field'); const types = row.config.formula || row.config.rollup ? [] : TO[row.type] ?? []; if (!i.type) return { types, values: 0, failed: 0, records: [], too_many: false };
    const t = await typeChange(ctx, i.object, i.key, i.type); const names = await visibleNames(ctx, i.object, t.failed.slice(0, 200).map((f) => f.id)); return { types, values: t.moved.length, failed: t.failed.length, records: [...names].slice(0, 10).map(([id, name]) => ({ id, name })), too_many: t.tooMany };
  },
});
defineAction({
  name: 'change_field_type', title: 'Change the type of a field', effect: 'final', permission: ['setup.customize'], description: 'Changes a field the agency added into another type and converts every value. Refused when a value cannot be converted. Going back to the old type may not bring back details such as the time of a date.',
  input: z.object({ object: OBJECT, key: KEY, type: TYPE }),
  run: async (ctx, i) => {
    const t = await typeChange(ctx, i.object, i.key, i.type); if (t.tooMany) throw badRequest('This field has more than 200 different values. A picklist is for values that repeat.'); if (t.failed.length) throw badRequest(`${count(t.failed.length, 'value')} cannot become the new type. Correct ${t.failed.length === 1 ? 'it' : 'them'} first.`);
    const uses = (await usesOf(ctx, i.object, i.key)).filter((u) => u.blocks); if (uses.length) throw badRequest(`“${t.row.label}” is used in ${count(uses.length, 'other place')}. Take it out there first.`);
    const raw: Config = { ...t.row.config }; for (const k of ['default', 'dependsOn', 'display', 'picklist'] as const) if (!((k === 'picklist' || k === 'dependsOn') && LISTS.includes(i.type) && LISTS.includes(t.row.type))) delete raw[k];
    const list = ownList(i.object, i.key); const base = getObject(i.object)!;
    if (i.type === 'picklist') {
      const options = new Map<string, string>(); for (const m of t.moved) if (!options.has(m.v as string)) options.set(m.v as string, t.row.type === 'boolean' ? (m.was ? 'Yes' : 'No') : String(m.was).trim()); if (t.row.type === 'boolean') { options.set('yes', 'Yes'); options.set('no', 'No'); } if (!options.size) throw badRequest('No record has a value yet, so there is nothing to make a list from. Add a picklist field instead.');
      await query(`insert into picklist_override (agency_id, key, options, updated_at) values ($1,$2,$3,$4) on conflict (agency_id, key) do update set options = excluded.options, updated_at = excluded.updated_at`, [ctx.agency.id, list, JSON.stringify([...options].map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label))), now()]); raw.picklist = list;
    }
    const config = await checkSettings(ctx, i.object, i.key, i.type, raw, null); await tryIt(ctx, i.object, i.key, { object: i.object, key: i.key, label: t.row.label, type: i.type, config, section: t.row.section, position: t.row.position });
    await transaction(async (q) => {
      const midnight = t.row.type === 'date' && i.type === 'datetime';
      for (let at = 0; at < t.moved.length; at += 1000) { const part = t.moved.slice(at, at + 1000); await q(`update ${tableOf(i.object)} t set custom = jsonb_set(t.custom, array[$2::text], ${midnight ? `to_jsonb(to_char(((x.v #>> '{}')::timestamp at time zone $5) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS".000Z"'))` : 'x.v'}) from unnest($3::uuid[], $4::jsonb[]) as x(id, v) where t.id = x.id and t.agency_id = $1`, [ctx.agency.id, i.key, part.map((m) => m.id), part.map((m) => JSON.stringify(m.v)), ...(midnight ? [ctx.agency.timezone] : [])]); }
      await q(`update custom_field set type = $2, config = $3, updated_at = $4 where id = $1`, [t.row.id, i.type, JSON.stringify(config), now()]);
      await recordSetupChange(ctx, { kind: 'field', item: itemOf(i.object, i.key), label: `${base.label}: ${t.row.label}`, before: plain(t.row) as unknown as SetupState, after: { ...plain(t.row), type: i.type, config } as unknown as SetupState, source: 'change', note: t.moved.length ? `${count(t.moved.length, 'value')} converted` : null }, q);
    });
    invalidateAgencySetup(ctx.agency.id); await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'setup', object: 'setup_change', summary: `Changed the type of field “${t.row.label}” on ${base.plural}`, ip: ctx.ip }); return { converted: t.moved.length };
  },
});
