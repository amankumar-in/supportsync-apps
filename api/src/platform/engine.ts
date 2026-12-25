// The record engine: one implementation of list, search, filter, read, create, change, delete,
// restore, bulk change and totals for every record type, with validation, permissions, record
// access (own / team / all), masking of sensitive fields and a full audit trail.
import { MBI } from '../lib/mbi.js';
import { isOurKind, strangers } from './ours.js';
import { matchKey, tagKeyReady } from '../db/tags.js';
import { withWords } from './audit-words.js';
import { featureProblem } from './features.js';
import { readAddress, writeAddress } from './addresses.js';
import { mayOpenTags } from './sensitive.js';
import { htmlWords, safeHtml } from '../lib/safe-html.js';
import { agencyToday } from '../lib/agency-date.js';
import { reachOf, isTrainee } from './staff-roles.js';
import { alarmSql, CALL_CARE_TEAM, CRISIS, isAlarm, readsAlarms } from './alarm.js';
import { besideProgramSql, keptProgram, mayNameProgram, programIdSql, RESTRICTED, seesCodes, taggedPrograms } from './program-name.js';
import { withOwnWords, type Noun, type OwnWords } from '../lib/nouns.js';
import { addDays, dayIn } from '../lib/agency-date.js';
import { count, usDay } from '../lib/words.js';
import { auditorClause } from './auditor-scope.js';
import { programLimitSql } from './program-limit.js';
import { recordLimitSql } from './record-limits.js';
import { careTeamClause, emergencyClause, programOfReferralSql, traineeHoldClause } from './care-access.js';
import { reasonFor } from './opening-reason.js';
import { endedClause, withinClause, withinSays } from './within.js';
import { forget, query, rehearsing, transaction } from '../db/client.js';
import { myQueuesSql } from './queue-access.js';
import { inAgency, openAlso, openedFor, openTags, openedTags, scopeNow } from '../db/scope.js';
import { now } from '../lib/clock.js';
import { assistantScope } from '../modules/assistant/scope.js';
import type { Ctx } from '../lib/context.js';
import { FROM, isUuid, makerId, personId, refusal } from '../lib/context.js';
import { isText, mayBeNumber, sealedAs, sealedFilter } from './sealed-fields.js';
import { apartRows, apartSql } from './confidential-address.js';
import { fieldError, badRequest, conflict, forbidden, HttpError, notFound } from '../lib/errors.js';
import { FileMissing } from '../db/files.js';
import { holdsMember, isCompanyAgency } from '../modules/platform-console/holdings.js';
import { audit } from './audit.js';
import { tableOf } from './ddl.js';
import { closedFields, columnExpr, computedKey, computedSelect, customField, fieldsFor, hiddenFields, linkComputed, settingProblems, STANDARD_SETTINGS } from './fields.js';
import { sqlText } from './formula.js';
import { AGENCY_WIDE } from './agency-wide.js';
import { logChosen, maySaveBeyond } from './lookup-purposes.js';
import { nicknames } from '../lib/nicknames.js';
import { nameSignatures } from './signatures.js';
import { refuseHeld } from './holds.js';
import { allObjects, allPicklists, getObject, getPicklist } from './registry.js';
import type { FieldDef, Filter, FilterSet, HookContext, ObjectDef, PicklistOption, RecordRow, SectionDef } from './types.js';
import { isRequired } from '../lib/words.js';
import { calledNameSql, listedNameSql, NAMES_MEMBER } from './member-name.js';

// ---------- An agency's version of each record type ----------

export interface ObjectConfig {
  label?: string;
  plural?: string;
  fieldLabels?: Record<string, string>;
  fieldHelp?: Record<string, string>;
  hiddenFields?: string[];
  requiredFields?: string[];
  sections?: SectionDef[];
  /** The agency's own fields that its page layout leaves out on purpose. One that stands in neither was added after the layout. */
  offPage?: string[];
  /** Another arrangement of the page for one role, by the role's ID (modules/setup/role-layouts.ts). What is required or read-only stays as on everyone's page. */
  roleLayouts?: Record<string, { sections: SectionDef[]; offPage: string[] }>;
  listColumns?: string[];
  /** Settings on a field of the product (its default, an example, which choices go with another answer). */
  fieldSettings?: Record<string, Partial<Pick<FieldDef, (typeof STANDARD_SETTINGS)[number]>>>;
}

/** Adds what a layout does not name: an own field that is newer than the layout, and a field that the agency needs filled in. Each goes to its section, or to “Additional information”. */
export function placeRest(sections: SectionDef[], own: Array<{ key: string; section: string | null; config: Record<string, unknown> }>, offPage: string[] = [], needed: Array<{ key: string }> = [], standard: SectionDef[] = []): SectionDef[] {
  const placed = new Set(sections.flatMap((s) => s.fields)); const left = new Set(offPage);
  const add = [...own.filter((c) => !placed.has(c.key) && (!left.has(c.key) || Boolean(c.config.required))).map((c) => ({ key: c.key, section: c.section })), ...needed.filter((f) => !placed.has(f.key)).map((f) => ({ key: f.key, section: standard.find((s) => s.fields.includes(f.key))?.key ?? null }))];
  if (!add.length) return sections;
  const to = (x: { section: string | null }) => (sections.some((s) => s.key === x.section) ? x.section! : 'additional'); const next = sections.map((s) => ({ ...s, fields: [...s.fields, ...add.filter((x) => to(x) === s.key).map((x) => x.key)] }));
  const rest = add.filter((x) => to(x) === 'additional'); return rest.length && !sections.some((s) => s.key === 'additional') ? [...next, { key: 'additional', label: 'Additional information', columns: 2, fields: rest.map((x) => x.key) }] : next;
}

export interface ResolvedObject extends Omit<ObjectDef, 'hooks'> {
  base: ObjectDef;
  fieldMap: Map<string, FieldDef>;
  locked: boolean;
  /** Standard fields that this person's role does not see (platform/fields.ts). */
  concealed?: string[];
  /** The page as arranged for one role, ready to use, by the role's ID. */
  roleSections?: Record<string, SectionDef[]>;
}

const cache = new Map<string, { objects: Map<string, ResolvedObject>; picklists: Map<string, PicklistOption[]>; timezone: string; words: OwnWords | null }>();
export const invalidateAgencySetup = (agencyId: string) => forget(() => cache.delete(agencyId));

export interface CustomFieldRow { object: string; key: string; label: string; type: FieldDef['type']; config: Record<string, unknown>; section: string | null; position: number }
/** The setup as it would be with other custom fields, for a check before a change. It is not kept. */
export const triedSetup = (agencyId: string, change: (rows: CustomFieldRow[]) => CustomFieldRow[] = (rows) => rows) => buildSetup(agencyId, change);
async function loadAgencySetup(agencyId: string) {
  const hit = cache.get(agencyId);
  if (hit) return hit;
  const setup = await buildSetup(agencyId);
  cache.set(agencyId, setup);
  return setup;
}
async function buildSetup(agencyId: string, change?: (rows: CustomFieldRow[]) => CustomFieldRow[]) {
  const [stored, overrides, picklistOverrides, agencies] = await Promise.all([
    query<CustomFieldRow>(
      `select object, key, label, type, config, section, position from custom_field where agency_id = $1 and active order by position, created_at`,
      [agencyId],
    ),
    query<{ object: string; config: ObjectConfig }>(`select object, config from object_override where agency_id = $1`, [agencyId]),
    query<{ key: string; options: PicklistOption[] }>(`select key, options from picklist_override where agency_id = $1`, [agencyId]),
    query<{ timezone: string; care_manager: Noun | null; company: boolean | null; staff_needs: Record<string, string[]> | null }>(`select timezone, settings #> '{words,care_manager}' as care_manager, (settings->'platform'->>'company') = 'true' as company, settings #> '{workforce,requiredByType}' as staff_needs from agency where id = $1`, [agencyId]),
  ]);

  const customFields = change ? change(stored) : stored; const words = wordsFrom(overrides, agencies[0]?.care_manager ?? null); const own = (text: string) => withOwnWords(words, text);
  const picklists = new Map<string, PicklistOption[]>();
  for (const list of allPicklists()) picklists.set(list.key, words ? list.options.map((o) => ({ ...o, label: own(o.label) })) : list.options);
  // An agency's own list keeps what the standard list says about a value (won or lost, its chance) until the agency says something else.
  for (const o of picklistOverrides) { const base = picklists.get(o.key); picklists.set(o.key, base ? o.options.map((v) => { const b = base.find((x) => x.value === v.value); return { ...b, ...v, ...(b && v.label === getPicklist(o.key)?.options.find((x) => x.value === v.value)?.label ? { label: b.label } : {}) }; }) : o.options); }
  // A program added in the console after the agency made the list its own joins the end of its list.
  for (const o of picklistOverrides) { const more = (getPicklist(o.key)?.options ?? []).filter((b) => b.added && !o.options.some((v) => v.value === b.value)); if (more.length) picklists.set(o.key, [...picklists.get(o.key)!, ...more]); }

  const objects = new Map<string, ResolvedObject>();
  for (const def of allObjects()) {
    const config = overrides.find((o) => o.object === def.key)?.config ?? {};
    const hidden = new Set(config.hiddenFields ?? []);
    const off = new Set(config.hiddenFields ? [] : def.fields.filter((f) => f.offByDefault).map((f) => f.key));
    const marked = (k: 'required' | 'locked') => new Set((config.sections ?? []).flatMap((s) => s[k] ?? [])); const locked = marked('locked');
    const required = new Set([...(config.requiredFields ?? []), ...marked('required')]);
    // SupportSync's own sales workspace asks a lead nothing about a member (SCRM-220).
    const without = agencies[0]?.company && def.key === 'lead' ? MEMBER_FACTS : null;
    const fields: FieldDef[] = def.fields.filter((f) => !without?.has(f.key)).map((f) => ({
      ...f,
      label: config.fieldLabels?.[f.key] ?? own(f.label),
      help: config.fieldHelp?.[f.key] ?? (f.help && own(f.help)),
      required: f.required || required.has(f.key),
      // What clinical and non-clinical staff must have on their profile is set under Staff settings.
      ...(def.key === 'staff_profile' && agencies[0]?.staff_needs ? { requiredWhen: [{ field: 'staff_classification', in: Object.entries(agencies[0].staff_needs).filter(([, keys]) => keys.includes(f.key)).map(([type]) => type) }] } : {}),
      // A default the agency chose is for people who enter the record. What the software makes sets its own values.
      ...Object.fromEntries(STANDARD_SETTINGS.filter((k) => config.fieldSettings?.[f.key]?.[k] !== undefined).flatMap((k) => [[k, config.fieldSettings![f.key]![k]], ...(k === 'default' ? [['defaultForPeople', true]] : [])])),
    }));
    const custom = customFields.filter((c) => c.object === def.key);
    for (const c of custom) fields.push(customField(c, required.has(c.key)));
    for (const f of fields) if (locked.has(f.key) && !f.readOnly) f.locked = true;
    const visibleFields = fields.filter((f) => !hidden.has(f.key) || f.required);
    const known = new Set(visibleFields.map((f) => f.key));
    const page = (of: SectionDef[], offPage: string[] | undefined, always = false) => placeRest(of.map((s) => ({ ...s, ...(words && def.sections.some((x) => x.label === s.label) ? { label: own(s.label) } : {}), fields: s.fields.filter((k) => (known.has(k) && !off.has(k)) || ['owner_id', 'created_at', 'updated_at', 'created_by', 'updated_by'].includes(k)) })),
      custom.filter((c) => known.has(c.key)), offPage, visibleFields.filter((f) => !f.readOnly && !off.has(f.key) && (always ? f.required : !f.custom && required.has(f.key))), def.sections);
    const roleSections = Object.fromEntries(Object.entries(config.roleLayouts ?? {}).map(([role, l]) => [role, page(l.sections, l.offPage, true)]));
    let sections = (config.sections ?? def.sections).map((s) => ({ ...s, ...(words && def.sections.some((x) => x.label === s.label) ? { label: own(s.label) } : {}), fields: s.fields.filter((k) => (known.has(k) && !off.has(k)) || ['owner_id', 'created_at', 'updated_at', 'created_by', 'updated_by'].includes(k)) }));
    sections = placeRest(sections, custom.filter((c) => known.has(c.key)), config.offPage, visibleFields.filter((f) => !f.custom && !f.readOnly && required.has(f.key) && !off.has(f.key)), def.sections);
    const { hooks: _hooks, ...plain } = def;
    objects.set(def.key, {
      ...plain,
      label: config.label ?? own(def.label),
      plural: config.plural ?? own(def.plural),
      items: config.plural || !def.items ? undefined : own(def.items),
      ...(def.description ? { description: own(def.description) } : {}),
      fields: visibleFields,
      sections,
      ...(Object.keys(roleSections).length ? { roleSections } : {}),
      listColumns: (config.listColumns ?? def.listColumns).filter((k) => known.has(k) || k === 'owner_id' || k === 'created_at' || k === 'updated_at'),
      base: def,
      fieldMap: new Map(fields.map((f) => [f.key, f])),
      locked: false,
    });
  }
  // Conditions of a total over linked records are written with their values in place: they stand inside other statements.
  const inline = { params: [], p: (v: unknown): string => (Array.isArray(v) ? (v.length ? `array[${v.map((x) => sqlText(String(x))).join(',')}]` : `'{}'`) : v === null || v === undefined ? 'null' : sqlText(v instanceof Date ? v.toISOString() : String(v))) } as Sql;
  const nobody = { agency: { id: agencyId, timezone: agencies[0]?.timezone ?? 'America/Los_Angeles' }, user: { id: '' } } as unknown as Ctx;
  linkComputed(objects, (list) => picklists.get(list) ?? [], (o, f, alias) => filterSql(o, f, inline, nobody, true, alias));
  return { objects, picklists, timezone: nobody.agency.timezone, words };
}

const MEMBER_FACTS = new Set(['date_of_birth', 'cin', 'health_plan', 'plan_member_id', 'other_ecm', 'program_id', 'interests', 'converted_member_id', 'converted_referral_id']);
const NOUN_TYPES = ['member', 'episode', 'site'] as const;
/** The four nouns are a record type's names, but for the care manager, who is a person. Any other renamed type is changed only where its name stands alone. */
function wordsFrom(overrides: Array<{ object: string; config: ObjectConfig }>, careManager: Noun | null): OwnWords | null {
  const nouns: OwnWords['nouns'] = careManager ? { care_manager: careManager } : {}; const labels: Record<string, string> = {};
  for (const { object, config } of overrides) {
    const def = getObject(object); if (!def || (!config.label && !config.plural)) continue; const one = config.label ?? def.label; const many = config.plural ?? def.plural;
    if ((NOUN_TYPES as readonly string[]).includes(object)) nouns[object as (typeof NOUN_TYPES)[number]] = { one, many }; else Object.assign(labels, { [def.label]: one, [def.plural]: many, [`New ${def.label.toLowerCase()}`]: `New ${one.toLowerCase()}` });
  }
  return Object.keys(nouns).length || Object.keys(labels).length ? { nouns, labels } : null;
}
/** The agency's own words for the nouns of the product (lib/nouns.ts). */
export const agencyWords = async (agencyId: string): Promise<OwnWords | null> => (await loadAgencySetup(agencyId)).words;
/** The same for an answer that cannot wait; the standard words while the setup is not read yet. */
export const knownWords = (agencyId: string | undefined): OwnWords | null => (agencyId ? cache.get(agencyId)?.words ?? null : null);
/** A sentence the product wrote for this agency's staff, in the agency's words. */
export const inOwnWords = async (agencyId: string, text: string): Promise<string> => withOwnWords(await agencyWords(agencyId), text, true);

export async function resolveObject(agencyId: string, key: string): Promise<ResolvedObject> {
  const setup = await loadAgencySetup(agencyId);
  const object = setup.objects.get(key);
  if (!object) throw notFound('Record type');
  return object;
}

export async function agencyObjects(agencyId: string) {
  return [...(await loadAgencySetup(agencyId)).objects.values()];
}
/** The record types as this person's role has them (see `fieldsFor`): for screens, exports, reports and the assistant. */
const pageOf = (ctx: Ctx, { roleSections, ...o }: ResolvedObject): ResolvedObject => ({ ...o, sections: roleSections?.[ctx.role.id] ?? o.sections });
export const objectsFor = async (ctx: Ctx) => (await agencyObjects(ctx.agency.id)).map((o) => fieldsFor(ctx, o.roleSections ? pageOf(ctx, o) : o));
export const objectFor = async (ctx: Ctx, key: string) => { const o = await resolveObject(ctx.agency.id, key); return fieldsFor(ctx, o.roleSections ? pageOf(ctx, o) : o); };

/** What a person sends from a form for a field that the agency's page only shows. The steps of the product (`updateRecord` in code) still set such a field. */
export async function refuseLocked(ctx: Ctx, key: string, sent: Record<string, unknown>, id?: string): Promise<void> {
  const locked = (await resolveObject(ctx.agency.id, key)).fields.filter((f) => f.locked && sent[f.key] !== undefined); if (!locked.length) return;
  const was = id ? await getRecord(ctx, key, id) : null; const none = (v: unknown) => v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length);
  for (const f of locked) { const before = was ? was[f.key] : f.default; const now = sent[f.key]; if (!(none(before) && none(now)) && !sameValue(before instanceof Date ? before.toISOString() : before, now)) throw fieldError(f.key, `${f.label} is read-only on this page.`); }
}

/** Whether a value of a list can be chosen for a record of this day. */
export const openOn = (o: PicklistOption, day: string) => (!o.start_date || day >= o.start_date) && (!o.end_date || day <= o.end_date);
/** Outside its dates a value reads as not in use, everywhere. `dated` says that only its dates keep it out: a record of an earlier day may still take it. */
const inDates = (options: PicklistOption[], timezone: string) => {
  if (!options.some((o) => o.start_date || o.end_date)) return options;
  const today = todayIn(timezone); return options.map((o) => (o.active !== false && !openOn(o, today) ? { ...o, active: false, dated: true } : o));
};
export async function agencyPicklists(agencyId: string) {
  const setup = await loadAgencySetup(agencyId);
  const standard = allPicklists().map((list) => ({ key: list.key, label: withOwnWords(setup.words, list.label), locked: Boolean(list.locked), options: inDates(setup.picklists.get(list.key) ?? list.options, setup.timezone) }));
  // A field the agency added with its own choices keeps them in a list of its own, called by the field.
  const own = [...setup.objects.values()].flatMap((o) => [...o.fieldMap.values()].filter((f) => f.custom && f.picklist?.startsWith('custom.')).map((f) => ({ key: f.picklist!, label: `${o.label}: ${f.label}` })));
  return [...standard, ...[...new Map(own.map((x) => [x.key, x])).values()].map((x) => ({ ...x, locked: false, options: inDates(setup.picklists.get(x.key) ?? [], setup.timezone) }))];
}

export async function picklistOptions(agencyId: string, key: string): Promise<PicklistOption[]> {
  const setup = await loadAgencySetup(agencyId); return inDates(setup.picklists.get(key) ?? getPicklist(key)?.options ?? [], setup.timezone);
}

// ---------- SQL helpers ----------

const SYSTEM_FIELDS: Record<string, FieldDef> = {
  id: { key: 'id', label: 'Record ID', type: 'text' },
  owner_id: { key: 'owner_id', label: 'Owner', type: 'user' },
  created_at: { key: 'created_at', label: 'Created', type: 'datetime' },
  updated_at: { key: 'updated_at', label: 'Last changed', type: 'datetime' },
  created_by: { key: 'created_by', label: 'Created by', type: 'user' },
  updated_by: { key: 'updated_by', label: 'Last changed by', type: 'user' },
};

function fieldFor(object: ResolvedObject, key: string): FieldDef {
  const field = object.fieldMap.get(key) ?? SYSTEM_FIELDS[key];
  if (!field) throw badRequest(`Unknown field "${key}" on ${object.label}.`);
  return field;
}

/** A value that nobody sees in passing: the server sends it covered, and one person opens one value at a time (platform/shown-values.ts). */
export const isCovered = (field: Pick<FieldDef, 'kind' | 'display'>): boolean => Boolean(field.kind || field.display === 'masked');
/** May this person read the field? `alone`: on the record's own page, not in a list, report or file. */
export const seesField = (ctx: Pick<Ctx, 'can'>, field: FieldDef, alone = false): boolean => !(isCovered(field) && !alone) && (field.sensitive ? ctx.can(field.seenWith ?? 'phi.sensitive') && (alone || !field.seenWith) : !field.seenWith || ctx.can(field.seenWith));

/** The column with a program, which beside a member is empty for whoever may not read its name (platform/program-name.ts). */
/** The links to a case of a type with words about it (`withCase`). The database gives a restricted case only to whoever opened it, so a link that leads to nothing keeps its words closed. */
const caseLinks = (object: { fields: FieldDef[] }) => (['episode_id', 'referral_id'] as const).filter((k) => object.fields.some((f) => f.key === k && !f.custom)).map((k) => [k, k === 'episode_id' ? 'o_episode' : 'o_referral'] as const);
async function closedCases(agencyId: string, object: { fields: FieldDef[] }, rows: Array<Record<string, unknown>>): Promise<Set<string>> {
  const links = caseLinks(object).map(([k, table]) => ({ table, ids: [...new Set(rows.map((r) => r[k]).filter((v): v is string => typeof v === 'string'))] })).filter((l) => l.ids.length); if (!links.length) return new Set();
  const open = new Set((await Promise.all(links.map((l) => query<{ id: string }>(`select id from ${l.table} where agency_id = $1 and id = any($2::uuid[])`, [agencyId, l.ids])))).flat().map((r) => r.id)); return new Set(links.flatMap((l) => l.ids).filter((x) => !open.has(x)));
}
export const programColumn = (ctx: Pick<Ctx, 'can'>, object: { fields: FieldDef[] }, field: FieldDef, alias = 't'): string => (field.inAlarm && !readsAlarms(ctx) ? (field.inAlarm === 'subject' ? `(case when ${alias}.source = '${CRISIS}' then '${CALL_CARE_TEAM}' else ${columnExpr(field, alias)} end)` : `(case when not ${alarmSql(alias)} then ${plainColumn(ctx, object, field, alias)} end)`) : plainColumn(ctx, object, field, alias));
const plainColumn = (ctx: Pick<Ctx, 'can'>, object: { fields: FieldDef[] }, field: FieldDef, alias: string): string => (field.byAnswers && !(ctx.can('phi.sensitive') && !assistantScope()) ? `(case when ${alias}.score_restricted is not true then ${columnExpr(field, alias)} end)` : field.apart ? `(case when ${apartSql(field, alias)} then null else ${columnExpr(field, alias)} end)` : field.withCase ? `(case when ${caseLinks(object).map(([k, table]) => `(${alias}.${k} is null or exists (select 1 from ${table} wc where wc.id = ${alias}.${k}))`).join(' and ')} then ${columnExpr(field, alias)} end)` : field.withProgram && !seesCodes(ctx) ? besideProgramSql(columnExpr(field, alias), `${alias}.program_id`, `${alias}.member_id`) : field.ref === 'program' && field.type === 'lookup' && !field.custom && object.fields.some((f) => f.key === 'member_id')
  ? programIdSql(columnExpr(field, alias), `${alias}.member_id`, object.fields.some((f) => f.key === 'sensitive_tags') ? alias : undefined) : columnExpr(field, alias));
type Cover = (ctx: Ctx, column: string, alias: string) => string;
const covers = new Map<string, Cover>();
/** For words that a presenter hides from some people: what a filter, a sort order or a search reads in their place, so that they are not found either. */
export const registerWordCover = (object: string, field: string, cover: Cover): void => { covers.set(`${object}.${field}`, cover); };
const covered = (ctx: Ctx, object: string, field: string, column: string, alias: string): string => covers.get(`${object}.${field}`)?.(ctx, column, alias) ?? column;
/** The column as this person may ask about it. A value that is masked on the screen must not come out through a filter, a sort order or a total: a sensitive field is refused, and a restricted code counts as empty. */
function askable(ctx: Ctx, object: ResolvedObject, field: FieldDef, system = false, alias = 't', whole = false): string {
  const col = asked(ctx, object, field, system, alias);
  if ((field.sealed || field.findBy) && !whole) throw badRequest(`“${field.label}” is stored encrypted, so ${object.plural.toLowerCase()} cannot be sorted or counted by it.`);
  return col;
}
function asked(ctx: Ctx, object: ResolvedObject, field: FieldDef, system: boolean, alias: string): string {
  if (field.sealed) throw badRequest(`“${field.label}” is stored encrypted, so ${object.plural.toLowerCase()} cannot be filtered, sorted or counted by it.`);
  if (!system && field.wholeFile && ctx.role.record_access !== 'all') throw badRequest(`Your role cannot filter, sort or count by ${field.label.toLowerCase()}.`);
  if (!system && field.privateOf && !readsStaffPrivate(ctx)) throw badRequest(`Your role cannot filter, sort or count by ${field.label.toLowerCase()}.`);
  if (!system && field.seenWith && !seesField(ctx, field)) throw forbidden(`Your role does not show “${field.label}”, so ${object.plural.toLowerCase()} cannot be filtered, sorted or counted by it.`);
  if (!system && isCovered(field)) throw forbidden(`“${field.label}” is protected, so ${object.plural.toLowerCase()} cannot be filtered, sorted or counted by it.`);
  const col = system ? columnExpr(field, alias) : covered(ctx, object.key, field.key, programColumn(ctx, object, field, alias), alias); if (system || ctx.can('phi.sensitive') || !(field.sensitive || field.restrictedBy)) return col;
  if (field.sensitive) throw forbidden(`Your role does not show “${field.label}”, so ${object.plural.toLowerCase()} cannot be filtered, sorted or counted by it.`);
  return `(case when upper(${col}) = any(coalesce(${alias}."${field.restrictedBy}", '{}')) then null else ${col} end)`;
}

/** One field inside a record's name, as people read it: the label of a list value, a plain date, the name of a linked record. */
function namePart(def: ObjectDef, key: string, alias: string): string {
  const field = def.fields.find((f) => f.key === key); const col = `${alias}."${key}"`; const quote = (v: string) => `'${v.replace(/'/g, "''")}'`;
  if (field?.type === 'picklist') { const options = getPicklist(field.picklist!)?.options ?? []; const plain = `upper(left(${col}, 1)) || replace(substr(${col}, 2), '_', ' ')`; const named = options.filter((o) => o.value !== o.label); return named.length && named.length <= 80 ? `case ${col} ${named.map((o) => `when ${quote(o.value)} then ${quote(o.label)}`).join(' ')} else ${plain} end` : plain; }
  if (field?.type === 'date') return `to_char(${col}, 'Mon FMDD, YYYY')`; if (field?.type === 'datetime') return `to_char(agency_day(${alias}.agency_id, ${col}), 'Mon FMDD, YYYY')`;
  const linked = field?.type === 'lookup' && field.ref ? getObject(field.ref) : undefined; if (linked && alias === 't') return `(select ${nameExpr(linked, 'nm')} from ${tableOf(linked)} nm where nm.id = ${col})`;
  return `${col}::text`;
}
/** SQL for a record's display name. */
export function nameExpr(def: ObjectDef, alias = 't', /** Without its parts that are stored encrypted: for a search, and for a line that is kept elsewhere. */ plain = false): string {
  if (def.nameTemplate) {
    const parts = def.nameTemplate.split(/(\{[a-z0-9_]+\})/).filter(Boolean).map((part) => {
      const match = /^\{([a-z0-9_]+)\}$/.exec(part);
      return match && plain && def.fields.some((f) => f.key === match[1] && f.sealed) ? `''` : match ? `coalesce(${namePart(def, match[1]!, alias)}, '')` : `'${part.replace(/'/g, "''")}'`;
    });
    return `nullif(btrim(concat(${parts.join(', ')}), ' ,-·'), '')`;
  }
  if (def.nameField) return `${alias}."${def.nameField}"::text`;
  return `${alias}.id::text`;
}

const todayIn = (timezone: string): string => dayIn(timezone);

/** Turns "this_week", "last_30_days" and so on into a start and end date (inclusive) in the agency's time zone. */
export function relativeRange(token: string, timezone: string): [string | null, string | null] {
  const today = todayIn(timezone);
  const d = new Date(`${today}T00:00:00Z`);
  const dow = d.getUTCDay();
  const weekStart = addDays(today, -dow);
  const monthStart = `${today.slice(0, 7)}-01`;
  const month = (offset: number): [string, string] => {
    const start = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + offset, 1));
    const end = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + offset + 1, 0));
    return [start.toISOString().slice(0, 10), end.toISOString().slice(0, 10)];
  };
  switch (token) {
    case 'today': return [today, today];
    case 'yesterday': return [addDays(today, -1), addDays(today, -1)];
    case 'tomorrow': return [addDays(today, 1), addDays(today, 1)];
    case 'this_week': return [weekStart, addDays(weekStart, 6)];
    case 'last_week': return [addDays(weekStart, -7), addDays(weekStart, -1)];
    case 'next_week': return [addDays(weekStart, 7), addDays(weekStart, 13)];
    case 'this_month': return month(0);
    case 'last_month': return month(-1);
    case 'next_month': return month(1);
    case 'this_quarter': { const q = Math.floor(d.getUTCMonth() / 3) * 3; return [new Date(Date.UTC(d.getUTCFullYear(), q, 1)).toISOString().slice(0, 10), new Date(Date.UTC(d.getUTCFullYear(), q + 3, 0)).toISOString().slice(0, 10)]; }
    case 'this_year': return [`${today.slice(0, 4)}-01-01`, `${today.slice(0, 4)}-12-31`];
    case 'last_year': return [`${Number(today.slice(0, 4)) - 1}-01-01`, `${Number(today.slice(0, 4)) - 1}-12-31`];
    case 'last_7_days': return [addDays(today, -6), today];
    case 'last_30_days': return [addDays(today, -29), today];
    case 'last_90_days': return [addDays(today, -89), today];
    case 'next_7_days': return [today, addDays(today, 6)];
    case 'next_30_days': return [today, addDays(today, 29)];
    case 'next_90_days': return [today, addDays(today, 89)];
    case 'past': return [null, addDays(today, -1)];
    case 'before_now': return [null, today];
    case 'future': return [addDays(today, 1), null];
    case 'month_to_date': return [monthStart, today];
    default: throw badRequest(`Unknown date range "${token}".`);
  }
}

class Sql {
  params: unknown[] = [];
  p(value: unknown): string {
    this.params.push(value);
    return `$${this.params.length}`;
  }
}

/** A list filter that is no field of the record: a module adds it, such as the campaigns a contact is in. `sql` answers a condition on t.id for the chosen ids, or for the chosen `values` when it has a fixed set of them. */
export interface ListFilter { objects: string[]; values?: string[]; /** The value is a number, such as a count of days. */ numbers?: boolean; /** The ids are people: "user".id and the columns that hold one are text, never uuid, and an id need not look like a uuid. */ people?: boolean; sql: (ids: string, agency: string, object: string) => string }
const isPersonId = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9_-]{8,64}$/.test(v);
const listFilters = new Map<string, ListFilter>();
export const registerListFilter = (key: string, filter: ListFilter) => { listFilters.set(key, filter); };

/** A filter on groups: for the records a group is of, and for every record about a member. Loaded before the SQL is written (withGroups). */
interface GroupRow { id: string; kind: string; filters: ListOptions['filters'] | null; match: 'and' | 'or' | null }
type GroupFilter = Filter & { groups?: GroupRow[]; of?: ResolvedObject };
export const GROUP_FIELD = 'member_group';
/** What a group can be of. A record of another type is found through its member. */
export const GROUP_OBJECTS = ['member', 'contact', 'lead', 'organization'];
export async function withGroups<T extends { filters?: ListOptions['filters']; within?: FilterSet[] }>(ctx: Ctx, options: T, system = false, object = 'member'): Promise<T> {
  if (options.within?.length) options = { ...options, within: await Promise.all(options.within.map((s) => withGroups(ctx, s, system, object))) };
  if (!options.filters?.some((f) => f.field === GROUP_FIELD)) return options;
  const of = await resolveObject(ctx.agency.id, GROUP_OBJECTS.includes(object) ? object : 'member');
  const filters = await Promise.all(options.filters.map(async (f) => {
    if (f.field !== GROUP_FIELD) return f;
    const ids = (Array.isArray(f.value) ? f.value : [f.value]).filter(isUuid);
    const groups = await query<GroupRow & { of_object: string }>(`select id, kind, filters, match, coalesce(of_object, 'member') as of_object from o_member_group where agency_id = $1 and deleted_at is null and id = any($2::uuid[]) and ($3 or shared or created_by = $4)`, [ctx.agency.id, ids, system, ctx.user.id]);
    if (groups.length < new Set(ids).size) throw badRequest('This group was deleted or is not shared with you.');
    if (groups.some((g) => g.of_object !== of.key)) throw badRequest(`This is not a group of ${of.plural.toLowerCase()}.`);
    return { ...f, groups, of };
  }));
  return { ...options, filters };
}
function groupSql(object: ResolvedObject, filter: GroupFilter, sql: Sql, ctx: Ctx): string {
  const column = GROUP_OBJECTS.includes(object.key) ? 't.id' : object.fieldMap.get('member_id')?.ref === 'member' ? 't.member_id' : null;
  if (!column) throw badRequest(`${object.plural} cannot be filtered by group.`);
  if (!filter.groups?.length) return 'true';
  const parts = filter.groups.map((g) => {
    if (g.kind !== 'rules') return `${column} in (select i.member_id from member_group_item i where i.group_id = ${sql.p(g.id)}::uuid)`;
    const rules = (g.filters ?? []).filter((f) => f.field !== GROUP_FIELD).map((f) => filterSql(filter.of!, f, sql, ctx, true)); // Whoever wrote the group's rules was asked then whether they may use the field (members/groups.ts).
    return `${column} in (select t.id from ${tableOf(filter.of!.base)} t where t.agency_id = ${sql.p(ctx.agency.id)}::uuid and t.deleted_at is null and (${rules.join(g.match === 'or' ? ' or ' : ' and ') || 'false'}))`;
  });
  return filter.op === 'not_in' ? `not (${parts.join(' or ')})` : `(${parts.join(' or ')})`;
}

function filterSql(object: ResolvedObject, filter: Filter & { op: Filter['op'] | 'relative' }, sql: Sql, ctx: Ctx, system = false, alias = 't'): string {
  if (filter.field === GROUP_FIELD) return groupSql(object, filter as GroupFilter, sql, ctx);
  const added = listFilters.get(filter.field);
  if (added && !object.fieldMap.has(filter.field)) {
    if (!added.objects.includes(object.key)) throw badRequest(`${object.plural} cannot be filtered this way.`);
    const chosen = [filter.value].flat().filter((v) => v !== undefined && v !== null && v !== '').map((v) => (v === 'me' ? ctx.user.id : v));
    const ids = added.numbers ? chosen.map(Number).filter((n) => Number.isInteger(n) && n >= 0) : chosen.filter(added.values ? (v) => added.values!.includes(String(v)) : added.people ? isPersonId : isUuid);
    // A filter whose values are not understood must not answer “everything”.
    if (!ids.length) return !chosen.length && !added.values ? 'true' : filter.op === 'not_in' ? 'true' : 'false';
    // A filter need not name the agency or its ids, and a value that was handed over and stands nowhere in the question is refused by the database: such a one is named once.
    const idsP = `${sql.p(ids)}::${added.numbers ? 'int' : added.values || added.people ? 'text' : 'uuid'}[]`; const agencyP = `${sql.p(ctx.agency.id)}::uuid`; const said = added.sql(idsP, agencyP, object.key);
    const found = [idsP, agencyP].filter((x) => !said.includes(x)).reduce((all, x) => `(${x} is not null and ${all})`, said); return filter.op === 'not_in' ? `not (${found})` : `(${found})`;
  }
  const field = fieldFor(object, filter.field);
  const col = askable(ctx, object, field, system, alias, true); if (field.findBy) return field.findBy(alias, ctx.agency.id, filter, (v) => sql.p(v)); if (field.sealed) return sealedFilter(field, ctx.agency.id, filter, col, `${alias}."${field.key}__match"`, (v) => sql.p(v));
  const isArray = field.type === 'multipicklist' || field.type === 'tags';
  const isText = ['text', 'textarea', 'richtext', 'email', 'phone', 'url', 'autonumber', 'picklist', 'user'].includes(field.type);
  let value = filter.value;
  // My team is everyone on it today, not who was on it when the view was saved. Somebody without a team is on their own.
  if (field.type === 'user' && ['in', 'not_in'].includes(filter.op) && Array.isArray(value) && value.includes('my_team')) {
    const team = ctx.membership.team_id; const one = { ...filter, op: 'in' as const, value: [...value.filter((v) => v !== 'my_team'), 'me'] }; const mine = filterSql(object, one, sql, ctx, system, alias);
    const all = team ? `(${mine} or ${col} in (select tm.user_id from membership tm where tm.agency_id = ${sql.p(ctx.agency.id)}::uuid and tm.team_id = ${sql.p(team)}::uuid))` : mine;
    return filter.op === 'in' ? all : `(${col} is null or not ${all})`;
  }
  if (field.type === 'user' && value === 'me') value = ctx.user.id;
  if (field.type === 'user' && Array.isArray(value)) value = value.map((v) => (v === 'me' ? ctx.user.id : v));
  const isDate = field.type === 'date' || field.type === 'datetime';
  // Built only when used: an unused query parameter makes Postgres reject the statement.
  const dateColFn = () => (field.type === 'datetime' ? `(${col} at time zone ${sql.p(ctx.agency.timezone)}::text)::date` : col);

  switch (filter.op) {
    case 'is_empty':
      return isArray ? `(${col} is null or cardinality(${col}) = 0)` : isText ? `(${col} is null or ${col} = '')` : `${col} is null`;
    case 'is_not_empty':
      return isArray ? `cardinality(${col}) > 0` : isText ? `(${col} is not null and ${col} <> '')` : `${col} is not null`;
    case 'relative': {
      if (!isDate) throw badRequest(`"${field.label}" is not a date.`);
      // A time of day that has gone by, such as the hour by which a lead should have an answer.
      if (value === 'before_now' && field.type === 'datetime') return `${col} < ${sql.p(now())}`;
      const [from, to] = relativeRange(String(value), ctx.agency.timezone);
      const dateCol = dateColFn();
      const parts = [];
      if (from) parts.push(`${dateCol} >= ${sql.p(from)}::date`);
      if (to) parts.push(`${dateCol} <= ${sql.p(to)}::date`);
      return `(${parts.join(' and ')})`;
    }
    case 'between': {
      const [from, to] = Array.isArray(value) ? value : [];
      const has = (v: unknown) => v !== undefined && v !== null && v !== '';
      if (!has(from) && !has(to)) return 'true';
      const target = isDate ? dateColFn() : col;
      const parts = [];
      if (from !== undefined && from !== null && from !== '') parts.push(`${target} >= ${sql.p(from)}`);
      if (to !== undefined && to !== null && to !== '') parts.push(`${target} <= ${sql.p(to)}`);
      return parts.length ? `(${parts.join(' and ')})` : 'true';
    }
    case 'in':
    case 'not_in': {
      const list = (Array.isArray(value) ? value : [value]).filter((v) => v !== undefined && v !== null && v !== '');
      if (!list.length) return 'true';
      if (isArray) return filter.op === 'in' ? `${col} && ${sql.p(list)}::text[]` : `not (coalesce(${col}, '{}') && ${sql.p(list)}::text[])`;
      const cast = field.type === 'lookup' || field === SYSTEM_FIELDS.id ? '::uuid[]' : field.type === 'boolean' ? '::boolean[]' : ['number', 'currency', 'percent'].includes(field.type) ? '::numeric[]' : '::text[]';
      return filter.op === 'in' ? `${col} = any(${sql.p(list)}${cast})` : `(${col} is null or not (${col} = any(${sql.p(list)}${cast})))`;
    }
    case 'contains': return isArray ? `${sql.p(String(value))} = any(${col})` : `${col}::text ilike ${sql.p(`%${escapeLike(String(value))}%`)}`;
    case 'not_contains': return isArray ? `not (${sql.p(String(value))} = any(coalesce(${col}, '{}')))` : `(${col} is null or ${col}::text not ilike ${sql.p(`%${escapeLike(String(value))}%`)})`;
    case 'starts_with': return `${col}::text ilike ${sql.p(`${escapeLike(String(value))}%`)}`;
    case 'eq':
      if (value === null || value === undefined || value === '') return `${col} is null`;
      if (isArray) return `${sql.p(String(value))} = any(${col})`;
      return `${isDate ? dateColFn() : col} = ${sql.p(value)}`;
    case 'ne':
      if (value === null || value === undefined || value === '') return `${col} is not null`;
      if (isArray) return `not (${sql.p(String(value))} = any(coalesce(${col}, '{}')))`;
      return `(${col} is null or ${isDate ? dateColFn() : col} <> ${sql.p(value)})`;
    case 'gt': return `${isDate ? dateColFn() : col} > ${sql.p(value)}`;
    case 'gte': return `${isDate ? dateColFn() : col} >= ${sql.p(value)}`;
    case 'lt': return `${isDate ? dateColFn() : col} < ${sql.p(value)}`;
    case 'lte': return `${isDate ? dateColFn() : col} <= ${sql.p(value)}`;
    default: throw badRequest(`Unknown filter "${String(filter.op)}".`);
  }
}

const escapeLike = (value: string) => value.replace(/[\\%_]/g, (c) => `\\${c}`);

/** Hides restricted rows (see ObjectDef.restrictedField) from people who may not see sensitive information. */
export function restrictedSql(ctx: Ctx, def: ObjectDef, sql: { p: (value: unknown) => string }, /** The caller deals with the tags itself. */ tagged = false): string | null {
  const parts: string[] = [];
  // A tagged record is shown only to someone who opened its tags for this request. The database keeps it back by itself (db/tags.ts); this keeps it
  // out also where work of the product has the tags open and answers a person.
  const tags = def.fields.some((f) => f.key === 'sensitive_tags'); const opened = tags && !assistantScope() && (tagged || Boolean(openedTags()));
  if (tags && !opened) parts.push('t.sensitive_tags is null');
  if (def.restrictedField && assistantScope()) parts.push(`t."${def.restrictedField}" is not true`);
  else if (def.restrictedField && !ctx.can('phi.sensitive')) parts.push(`(t."${def.restrictedField}" is not true or t.created_by = ${sql.p(ctx.user.id)}${opened ? ' or t.sensitive_tags is not null' : ''})`);
  const custom = def.rowFilter?.(ctx, (value) => sql.p(value));
  if (custom) parts.push(`(${custom})`);
  // A role without members (Community Relations) sees no record of one either, whichever list it is in, unless it is their own work.
  if (!ctx.can('member.view') && def.fields.some((f) => f.key === 'member_id' && f.type === 'lookup' && f.ref === 'member')) { const me = sql.p(ctx.user.id); parts.push(`(t.member_id is null or t.created_by = ${me} or t.owner_id = ${me}${def.key === 'task' ? ` or t.assignee_id = ${me}` : ''})`); }
  // Somebody who asked for help is protected like a member before they are one: the same roles see no record about them that is not their own work.
  if (!ctx.can('member.view') && def.fields.some((f) => f.key === 'lead_id' && f.type === 'lookup' && f.ref === 'lead')) { const me = sql.p(ctx.user.id); parts.push(`(t.lead_id is null or ${ownWork(def.key, me)} or ${partnerLeadSql('t.lead_id')})`); }
  return parts.length ? parts.join(' and ') : null;
}

/** A lead that is an organization's inquiry, not a person asking for care. Anything else, also a lead the database keeps back, counts as a person. */
export const partnerLeadSql = (column: string): string => `exists (select 1 from o_lead pl where pl.id = ${column} and pl.type = 'partner')`;

/** A row this person works on: they made or own it, or it names them. */
const ownWork = (object: string, me: string): string => [`t.created_by = ${me}`, `t.owner_id = ${me}`,
  ...(object === 'task' ? [`t.assignee_id = ${me}`] : []),
  ...(object === 'calendar_event' ? [`t.staff_id = ${me}`, `t.organizer_id = ${me}`, `(jsonb_typeof(t.attendees) = 'array' and t.attendees @> jsonb_build_array(jsonb_build_object('user_id', ${me}::text)))`] : [])].join(' or ');

/** Whose records a person reaches by their roles: their own and those of their caseload, their team's, or all. Lists and reports ask here, so that their totals are the same.
 *  `asIf` narrows it to less than the roles allow (the scope of a report); it is never used to widen it. */
export function accessSql(ctx: Ctx, sql: { p: (value: unknown) => string }, def?: Pick<ObjectDef, 'key' | 'fields' | 'ownAccessRule'> & Partial<Pick<ObjectDef, 'memberFrom'>>, alias = 't', asIf?: 'own' | 'team'): string | null {
  let reach = reachSql(ctx, sql, def, alias, asIf);
  // Programs kept apart, where the agency turned that on: on top of whatever the role reaches.
  if (!asIf && !ctx.support && !ctx.auditor && def && !AGENCY_WIDE.has(def.key)) { const apart = programLimitSql(ctx, def, sql, alias); if (apart) reach = reach ? `(${reach} and ${apart})` : apart; }
  // An administrator's limit on whose leads and referrals a person sees holds whatever the role reaches.
  if (!asIf && !ctx.support && !ctx.auditor && (def?.key === 'lead' || def?.key === 'referral')) { const limit = recordLimitSql(def.key, alias, sql.p(ctx.user.id)); reach = reach ? `(${reach} and ${limit})` : limit; }
  if (!ctx.ownMembers?.length || !def) return reach;
  // Nobody opens their own record, or that of a person they act for, with their staff sign-in, whatever their role.
  const f = def.key === 'member' ? 'id' : def.fields.some((x) => x.key === 'member_id' && x.type === 'lookup' && x.ref === 'member' && !x.custom) ? 'member_id' : null; if (!f) return reach;
  const others = `(${alias}.${f} is null or ${alias}.${f} <> all(${sql.p(ctx.ownMembers)}::uuid[]))`; return reach ? `(${reach} and ${others})` : others;
}
function reachSql(ctx: Ctx, sql: { p: (value: unknown) => string }, def?: Pick<ObjectDef, 'key' | 'fields' | 'ownAccessRule'> & Partial<Pick<ObjectDef, 'memberFrom'>>, alias = 't', asIf?: 'own' | 'team'): string | null {
  const reaches = asIf ?? (def ? reachOf(ctx, def.key) : ctx.role.record_access); const sees = reaches === 'within' && !(def && ctx.within && withinSays(def, ctx.within)) ? 'all' : reaches;
  // An auditor's programs and days hold for every record about a member, also one with a circle of readers of its own.
  if (!asIf && ctx.auditor && def && (def.key === 'member' || def.fields.some((f) => f.key === 'member_id' && f.type === 'lookup' && f.ref === 'member' && !f.custom))) return auditorClause(def, ctx.auditor, (v) => sql.p(v), alias);
  if (!asIf && (def?.ownAccessRule || (def && AGENCY_WIDE.has(def.key)))) return null;
  if (!asIf && ctx.auditor) return auditorClause(def, ctx.auditor, (v) => sql.p(v), alias);
  // Asked first without parameters: one that no part of the statement uses makes the database refuse the question.
  const holdsApply = def ? traineeHoldClause(def, alias, '$0', '$0', '$0') !== null : false;
  // Somebody in training stays away from a member with a safety hold also where the agency lets them open every member.
  if (sees === 'all') return isTrainee(ctx) && def && holdsApply ? traineeHoldClause(def, alias, sql.p(ctx.agency.id), sql.p(ctx.user.id), sql.p(agencyToday(ctx))) : null;
  if (!asIf && ctx.support) { const f = def?.key === 'member' ? 'id' : def?.fields.some((x) => x.key === 'member_id' && x.type === 'lookup' && x.ref === 'member' && !x.custom) ? 'member_id' : null; return f ? `${alias}.${f} = any(${sql.p(ctx.support.members ?? [])}::uuid[])` : 'false'; }
  const me = sql.p(ctx.user.id);
  const team = sees === 'team' && ctx.membership.team_id ? sql.p(ctx.membership.team_id) : null;
  // The agency is a parameter only when the filter names it: a parameter no part of the statement uses makes the
  // database refuse the whole query (record types with no member link, for a person with own or team access).
  const linked = def ? careTeamClause(def, alias, '$0', 'select null') !== null : false;
  const agency = team || linked ? sql.p(ctx.agency.id) : '';
  // Whose caseload counts as mine: me, or everyone on my team.
  const users = team ? `select user_id from membership where agency_id = ${agency} and team_id = ${team}` : `select ${me}::text`;
  const care = def && linked ? careTeamClause(def, alias, agency, users) : null;
  // What somebody wrote while they cared for a member closes for them when that ends (within.ts).
  const ended = def && !asIf && linked ? endedClause(def, alias, agency, me, `agency_day(${agency}, '${now().toISOString()}'::timestamptz)`) : null;
  const mine = `${alias}.owner_id = ${me} or ${alias}.created_by = ${me}`; const named = ended ? `((${mine}) and not coalesce(${ended}, false))` : mine;
  // A record of nobody belongs to every team, but it is not what a person means by "my team's records".
  // A record about a member that is nobody's, or a teammate's, is the team's only when the member is: otherwise it would name (in a list, a search, a count or an
  // export) somebody this person may not open. A referral is left out of this: it is intake's work queue and carries the person's own name before there is a member.
  const aboutMember = team && !asIf && def && def.key !== 'referral' && def.fields.some((f) => f.key === 'member_id' && f.type === 'lookup' && f.ref === 'member' && !f.custom);
  const memberOpen = aboutMember ? accessSql(ctx, sql, getObject('member')!, 'tm') : null;
  const teams = `${asIf ? '' : `${alias}.owner_id is null or `}${alias}.owner_id in (${users}${ended ? ` and user_id <> ${me}` : ''})`;
  const own = team
    ? `${named} or ${memberOpen ? `((${teams}) and (${alias}.member_id is null or ${alias}.member_id in (select tm.id from o_member tm where tm.agency_id = ${agency} and ${memberOpen})))` : teams}`
    : named;
  const emergency = def && linked && !asIf ? emergencyClause(def, alias, agency, me) : null;
  // A CRM record that waits in a queue of mine is mine to see and accept.
  const queue = def && !asIf && def.key !== 'task' && def.fields.some((f) => f.key === 'queue_id' && f.type === 'lookup' && f.ref === 'task_queue') ? `${alias}.queue_id in ${myQueuesSql(agency || sql.p(ctx.agency.id), me)}` : null;
  // Held to some programs and sites: what is theirs by name stays, and of the rest only what belongs there.
  const theirs = team && ctx.within && def && !asIf && withinSays(def, ctx.within) ? [named, careTeamClause(def, alias, agency, `select ${me}::text`), emergency] : null;
  const wide = `(${own}${care ? ` or ${care}` : ''}${emergency ? ` or ${emergency}` : ''}${queue ? ` or (${alias}.owner_id is null and ${queue})` : ''}${sees === 'within' ? ` or (${withinClause(def!, alias, ctx.within!, ctx.agency.id, (v) => sql.p(v))})` : ''})`;
  const reach = theirs ? `(${theirs.filter(Boolean).join(' or ')} or (${wide} and (${withinClause(def!, alias, ctx.within!, ctx.agency.id, (v) => sql.p(v))})))` : wide;
  // A scope (`asIf`) stands beside the person's own access, which already holds the limits.
  if (asIf) return reach;
  const held = isTrainee(ctx) && def && holdsApply ? traineeHoldClause(def, alias, agency || sql.p(ctx.agency.id), me, sql.p(agencyToday(ctx))) : null;
  const limits = [held, def?.key === 'referral' ? programOfReferralSql(alias, me) : null].filter(Boolean); return limits.length ? `(${[reach, ...limits].join(' and ')})` : reach;
}

function assertObjectPermission(ctx: Ctx, object: ResolvedObject, action: 'view' | 'create' | 'edit' | 'delete') {
  if (!ctx.can(`${object.key}.${action}`) || (action !== 'view' && object.base.writePermission && !ctx.can(object.base.writePermission))) throw refusal(ctx, ctx.can(`${object.key}.${action}`) ? object.base.writePermission! : `${object.key}.${action}`, `Your role does not allow you to ${action} ${object.plural.toLowerCase()}.`);
}

// ---------- Reading ----------

/** A list on a screen may carry a filter that is still being filled in. Whatever acts on the list (a send, a group, an audience)
 *  may not: left out, it would reach everybody the filter was meant to narrow. */
export async function assertFilterValues(ctx: Ctx, object: string, filters: Array<{ field: string; op: string; value?: unknown }>): Promise<void> {
  const empty = (v: unknown): boolean => v === undefined || v === null || v === '' || (Array.isArray(v) && v.every(empty));
  const bad = filters.find((f) => f.op !== 'is_empty' && f.op !== 'is_not_empty' && empty(f.value));
  if (bad) throw fieldError('filters', `The filter on ${(await resolveObject(ctx.agency.id, object)).fieldMap.get(bad.field)?.label ?? bad.field} has no value. Enter one or remove the filter.`);
}

export interface ListOptions {
  /** Only records marked as entered in error. */
  inError?: boolean;
  q?: string;
  /** The words may also be the name of the record's member: a picker of records that are named by a number. */
  memberToo?: boolean;
  filters?: Array<Filter & { op: Filter['op'] | 'relative' }>;
  /** "and" (default) or "or" between the filters. */
  match?: 'and' | 'or';
  /** Filters in brackets, each set joined to the rest by `match`. */
  within?: FilterSet[];
  sort?: Array<{ field: string; dir: 'asc' | 'desc' }>;
  page?: number;
  pageSize?: number;
  deleted?: boolean;
  /** The list people start from: records out of use are left out unless there is a search or a filter on their state. */
  current?: boolean;
  /** Skip the permission check (used by internal jobs acting for the system). */
  system?: boolean;
  /** How close the words must be: as typed; `alike` also by nickname and by names that sound the same; `near` also with a spelling mistake. Only for a person who picks from what is shown, never to match a record by itself. */
  how?: 'alike' | 'near';
}

/** One set of filters as a condition; null when it asks for nothing. */
function setSql(object: ResolvedObject, set: Pick<ListOptions, 'filters' | 'match' | 'within'>, sql: Sql, ctx: Ctx, system = false): string | null {
  const parts = [...(set.filters ?? []).map((f) => filterSql(object, f, sql, ctx, system)), ...(set.within ?? []).map((s) => setSql(object, s, sql, ctx, system))].filter((p): p is string => p !== null);
  return parts.length ? `(${parts.join(set.match === 'or' ? ' or ' : ' and ')})` : null;
}
/** Every filter of a list, also those in brackets. */
export const allFilters = (set: Pick<ListOptions, 'filters' | 'within'>): NonNullable<ListOptions['filters']> => [...(set.filters ?? []), ...(set.within ?? []).flatMap(allFilters)];

/** A name of several parts (Maria Elena, Lopez-Ruiz) is known by each of them. */
const partsOf = (col: string) => `string_to_array(translate(${col}, '-', ' '), ' ')`;
const BORN = /^(?:(\d{1,2})[/-](\d{1,2})[/-](\d{4})|(\d{4})-(\d{2})-(\d{2}))$/;
/** Every word must match some searchable field, in any order: "eli brooks", "Brooks, Eli" and "brooks eli" all find ZZTEST Eli Brooks. Commas and extra spaces are ignored.
 *  Words in quotes stand together. A phone number is found however it is written, and a date of birth as it is written on a card (03/14/1961). */
function wordsSql(ctx: Ctx, object: ResolvedObject, q: string, options: Pick<ListOptions, 'memberToo' | 'how'>, sql: Sql): string[] {
  const open = object.fields.filter((f) => !f.sensitive); const searched = open.filter((f) => f.searchable && !f.sealed); const numbers = open.filter((f) => f.searchable && f.sealed === true);
  const fields = searched.map((f) => `${covered(ctx, object.key, f.key, f.apart ? programColumn(ctx, object, f) : columnExpr(f), 't')}::text`); fields.push(covered(ctx, object.key, object.base.nameField ?? '', nameExpr(object.base, 't', true), 't'));
  if (options.memberToo) fields.push(`(select ${nameExpr(getObject('member')!, 'r', true)} from ${tableOf(getObject('member')!)} r where r.id = t.member_id)`);
  const phones = open.filter((f) => f.type === 'phone' && !f.custom && (f.searchable || f.key === 'phone')).map((f) => `regexp_replace(coalesce(${columnExpr(f)}, ''), '\\D', '', 'g')`);
  const people = open.filter((f) => ['first_name', 'last_name', 'preferred_name', 'person_first_name', 'person_last_name'].includes(f.key)).map((f) => ({ first: f.key !== 'last_name' && f.key !== 'person_last_name', col: `lower(coalesce(${columnExpr(f)}, ''))` }));
  const birth = open.find((f) => f.key === 'date_of_birth');
  const phrases: string[] = []; const rest = q.replace(/"([^"]+)"|“([^”]+)”/g, (_, a?: string, b?: string) => { phrases.push((a ?? b)!.trim()); return ' '; }).replace(/["“”]/g, ' ');
  // "(805) 555-0100" is one number, not three words.
  const digits = rest.replace(/\D/g, ''); const whole = /^[\s\d().+-]+$/.test(rest) && digits.length >= 7 && digits.length <= 11 && !BORN.test(rest.trim()) ? digits.replace(/^1(?=\d{10}$)/, '') : null;
  const words = [...phrases.filter(Boolean), ...(whole ? [rest.trim()] : rest.split(/[\s,]+/).filter(Boolean))].slice(0, 8);
  return words.map((word) => {
    const like = sql.p(`%${escapeLike(word)}%`); const any = fields.map((f) => `${f} ilike ${like}`); const born = birth ? BORN.exec(word) : null;
    if (mayBeNumber(word)) any.push(...numbers.map((f) => `t."${f.key}__match" = ${sql.p(matchKey(ctx.agency.id, f.key, word))}`));
    if (born) any.push(`to_char(${columnExpr(birth!)}, 'YYYY-MM-DD') = ${sql.p(born[4] ? word : `${born[3]}-${born[1]!.padStart(2, '0')}-${born[2]!.padStart(2, '0')}`)}`);
    if (whole && word === rest.trim() && phones.length) { const d = sql.p(`%${whole}%`); any.push(...phones.map((f) => `${f} like ${d}`)); }
    if (options.how && /^[\p{L}'’-]{3,}$/u.test(word)) {
      const low = word.toLowerCase(); const called = nicknames(low);
      if (people.length) {
        if (called.length) { const c = sql.p(called); any.push(...people.filter((f) => f.first).map((f) => `${partsOf(f.col)} && ${c}::text[]`)); }
        const one = sql.p(low); any.push(...people.map((f) => `exists (select 1 from unnest(${partsOf(f.col)}) w where w <> '' and dmetaphone(w) = dmetaphone(${one}::text))`));
        if (options.how === 'near') any.push(...people.map((f) => `similarity(${f.col}, ${one}::text) > 0.35`));
      } else if (options.how === 'near') any.push(`word_similarity(${sql.p(low)}::text, lower(${nameExpr(object.base, 't', true)})) > 0.45`);
    }
    return `(${any.join(' or ')})`;
  });
}

function whereSql(ctx: Ctx, object: ResolvedObject, options: ListOptions, sql: Sql): string {
  const where = [`t.agency_id = ${sql.p(ctx.agency.id)}`, options.deleted || options.inError ? 't.deleted_at is not null' : 't.deleted_at is null'];
  // "Entered in error" is a list for everybody who reads the type; the other deleted records are for who may restore.
  if (options.inError) where.push(object.fields.some((f) => f.key === 'error_at') ? 't.error_at is not null' : 'false');
  else if (options.deleted && object.fieldMap.has('error_at')) where.push('t.error_at is null');
  const access = options.system ? null : accessSql(ctx, sql, object.base);
  if (access) where.push(access);
  const restricted = options.system ? null : restrictedSql(ctx, object.base, sql);
  if (restricted) where.push(restricted);
  const asked = setSql(object, options, sql, ctx, options.system);
  // An opening is for one member's record: a list over members stays as it is for everybody.
  if (!options.system && object.fieldMap.has('sensitive_tags') && openedTags() && !(options.filters ?? []).some((f) => f.field === 'member_id' && f.op === 'eq' && options.match !== 'or')) where.push('t.sensitive_tags is null');
  if (asked) where.push(asked);
  const q = options.q?.trim();
  const out = object.base.outOfUse;
  if (options.current && out && !q && !allFilters(options).some((f) => f.field === out.field)) where.push(`not coalesce(t."${out.field}" = any(${sql.p(out.values)}::text[]), false)`);
  if (q) where.push(...wordsSql(ctx, object, q, options, sql));
  return where.join(' and ');
}

/** Where each value of a dropdown stands, so that a list sorts by the order the agency gave it and not by the stored word. */
type ListOrder = Map<string, string[]>;
async function listOrder(ctx: Ctx, object: ResolvedObject, sort: ListOptions['sort']): Promise<ListOrder> {
  if (!sort?.some((s) => object.fieldMap.get(s.field)?.type === 'picklist')) return new Map();
  return new Map((await agencyPicklists(ctx.agency.id)).map((l) => [l.key, l.options.map((o) => o.value)]));
}
function orderSql(ctx: Ctx, object: ResolvedObject, sort: ListOptions['sort'], lists: ListOrder, system = false): string {
  const open = system || readsStaffPrivate(ctx) ? sort : sort?.filter((s) => !object.fields.find((f) => f.key === s.field)?.privateOf);
  const list = open?.length ? open : object.defaultSort ? [object.defaultSort] : [{ field: 'created_at', dir: 'desc' as const }];
  const parts = list.flatMap(({ field: key, dir }) => orderBy(ctx, object, key, lists, system).map((e) => `${e} ${dir === 'asc' ? 'asc' : 'desc'} nulls last`));
  parts.push('t.id asc');
  return parts.join(', ');
}
/** What a list is sorted by for one field: a linked record or a person by name, a dropdown by the agency's order. */
function orderBy(ctx: Ctx, object: ResolvedObject, key: string, lists: ListOrder, system = false): string[] {
  const field = fieldFor(object, key);
  if (field.type === 'lookup' && field.ref) {
    const ref = getObject(field.ref);
    if (ref) return [`(select ${nameExpr(ref, 'r', true)} from ${tableOf(ref)} r where r.id = ${system ? columnExpr(field) : programColumn(ctx, object, field)})`];
  }
  const values = field.type === 'picklist' ? lists.get(field.picklist!) : undefined;
  if (values?.length) { const col = askable(ctx, object, field, system); return [`case when ${col} is null then null else coalesce(array_position(array[${values.map((v) => `'${v.replace(/'/g, "''")}'`).join(',')}]::text[], ${col}::text), ${values.length + 1}) end`, col]; }
  if (field.type === 'user') return [`(select u.name from "user" u where u.id = ${columnExpr(field)})`];
  return [askable(ctx, object, field, system)];
}

/** Fields about a staff member that colleagues don't read (`privateOf`). Whoever manages staff, pay or HR reads them for everyone, and only they filter, sort and report by them. */
export const readsStaffPrivate = (ctx: Pick<Ctx, 'can'>) => ['workforce.manage', 'workforce.hr', 'time.manage'].some((p) => ctx.can(p));
const keptPrivate = (ctx: Ctx, field: FieldDef, row: Record<string, unknown>) => Boolean(field.privateOf) && row[field.privateOf!] !== ctx.user.id && !readsStaffPrivate(ctx);

/** The end of a long number is enough to tell two apart. A short one stays closed. */
const maskEnd = (value: unknown) => (String(value).length >= 8 ? `•••• ${String(value).slice(-4)}` : '•••••');
const maskSsn = (value: unknown) => (typeof value === 'string' && value.length >= 4 ? `•••-••-${value.slice(-4)}` : value ? '•••••' : null);

/** What stands in place of a name this person may not see. */
export { RESTRICTED };
/**
 * Names of linked records, by ID. Setup records (a payer, a program) are named for everyone. A record of a type the role may not view, or that this person may not open, is "Restricted".
 * One exception: work somebody was given names the member it is about, also outside their caseload, as long as their role may view members.
 */
async function linkedNames(ctx: Ctx, refKey: string, ids: string[], system = false, /** For a member beside a task or an appointment: the name they go by, and here the family name first. */ listed?: Map<string, string>): Promise<Map<string, string>> {
  const ref = getObject(refKey); if (!ref || !ids.length) return new Map(); const sql = new Sql(); const agency = sql.p(ctx.agency.id); const list = sql.p(ids); let open = 'true';
  if (!system && !AGENCY_WIDE.has(refKey)) open = !ctx.can(`${refKey}.view`) ? 'false' : [refKey === 'member' ? null : accessSql(ctx, sql, ref), restrictedSql(ctx, ref, sql)].filter(Boolean).join(' and ') || 'true';
  const rows = await query<{ id: string; name: string | null; listed?: string | null; open: boolean }>(`select t.id, (${open}) is true as open, case when (${open}) is true then ${listed ? calledNameSql('t') : nameExpr(ref)} end as name${listed ? `, case when (${open}) is true then ${listedNameSql('t')} end as listed` : ''} from ${tableOf(ref)} t where t.agency_id = ${agency} and t.id = any(${list}::uuid[])`, sql.params);
  if (listed) for (const r of rows) if (r.open && r.listed) listed.set(r.id, r.listed);
  const names = new Map(rows.map((r) => [r.id, r.open ? r.name ?? 'Untitled' : RESTRICTED]));
  // A tagged record is not in the answer at all. Its link reads like any other this person may not open.
  if (ref.fields.some((f) => f.key === 'sensitive_tags')) for (const id of ids) if (!names.has(id)) names.set(id, RESTRICTED);
  return names;
}

/** For a route that answers its own rows of a record type: the names of the records and people they link to, by the same rules as the engine's own answers. */
export async function labelsOf(ctx: Ctx, key: string, rows: object[]): Promise<Array<Record<string, string>>> {
  const object = await resolveObject(ctx.agency.id, key); const people = [...object.fields.filter((f) => f.type === 'user').map((f) => f.key), 'owner_id', 'created_by', 'updated_by']; const links = object.fields.filter((f) => f.type === 'lookup' && f.ref);
  const at = (row: object, k: string) => { const v = (row as Record<string, unknown>)[k]; return typeof v === 'string' ? v : ''; }; const names = new Map<string, string>();
  for (const f of links) for (const [id, name] of await linkedNames(ctx, f.ref!, [...new Set(rows.map((r) => at(r, f.key)).filter(isUuid))])) names.set(id, name);
  const staff = [...new Set(rows.flatMap((r) => people.map((k) => at(r, k))).filter(Boolean))]; if (staff.length) for (const u of await query<{ id: string; name: string }>(`select id, name from "user" where id = any($1::text[])`, [staff])) names.set(u.id, u.name);
  return rows.map((row) => Object.fromEntries([...links.map((f) => f.key), ...people].flatMap((k) => { const name = names.get(at(row, k)); return name ? [[k, name]] : []; })));
}
/** Takes fields that a role does not see out of every answer, list and copy of a record. The product's own steps still read them there, so that a check never goes silent because an administrator hid a field. */
function conceal(record: Record<string, unknown>, keys: string[] | undefined): void {
  for (const k of keys ?? []) if (record[k] !== undefined) Object.defineProperty(record, k, { value: record[k], enumerable: false, configurable: true, writable: true });
}
/** A module's own last word on how records of a type read to this person, for what a field's own rules cannot say. */
type Presenter = (ctx: Ctx, records: RecordRow[]) => Promise<void>;
const presenters = new Map<string, Presenter>();
export const registerPresenter = (key: string, presenter: Presenter): void => { presenters.set(key, presenter); };
/** Shapes rows for the web app: custom fields flattened, sensitive fields masked, names of linked records and people attached. */
async function present(ctx: Ctx, object: ResolvedObject, rows: Array<Record<string, unknown>>, system = false, alone = false, shown?: string): Promise<RecordRow[]> {
  const lookupIds = new Map<string, Set<string>>();
  const userIds = new Set<string>();
  const out: RecordRow[] = [];
  const coded = !system && !seesCodes(ctx) && object.fields.some((f) => f.withProgram) && rows.some((r) => r.program_id) ? await taggedPrograms(ctx.agency.id) : null;
  const kept = !system && object.fields.some((f) => f.withCase) ? await closedCases(ctx.agency.id, object, rows) : null;
  const apart = system ? null : await apartRows(ctx.agency.id, object, rows);
  for (const row of rows) {
    const quietCase = Boolean(kept?.size && caseLinks(object).some(([k]) => kept.has(String(row[k]))));
    const alarm = !system && isAlarm(row) && !readsAlarms(ctx);
    const told = coded ? !mayNameProgram(coded.get(String(row.program_id)), [row.member_id as string | null]) : false;
    const custom = (row.custom ?? {}) as Record<string, unknown>;
    const record: Record<string, unknown> = Object.fromEntries(Object.entries(row).filter(([k]) => k !== 'custom' && !k.startsWith('=') && !k.endsWith('__match')));
    const masked: string[] = [];
    for (const field of object.fields) {
      if (field.sql) record[field.key] = row[computedKey(field)] ?? null;
      else if (field.custom) record[field.key] = custom[field.key] ?? null;
      if ((field.sensitive || field.seenWith) && record[field.key] != null && !(system && field.seenWith) && !(system && isCovered(field)) && field.key !== shown && (isCovered(field) || !seesField(ctx, field, alone))) {
        record[field.key] = !field.sensitive ? null : field.format === 'ssn' ? maskSsn(record[field.key]) : field.display === 'masked' && !field.kind ? maskEnd(record[field.key]) : '•••••';
        masked.push(field.key);
      }
      if (((told && field.withProgram) || (quietCase && field.withCase)) && record[field.key] != null) { record[field.key] = null; masked.push(field.key); }
      if (alarm && field.inAlarm && record[field.key] != null) { if (field.inAlarm !== 'subject') { record[field.key] = null; masked.push(field.key); } else if (row.source === CRISIS) record[field.key] = record._name = CALL_CARE_TEAM; }
      if (field.privateOf && record[field.key] != null && keptPrivate(ctx, field, record)) { record[field.key] = null; masked.push(field.key); }
      if (field.apart && apart?.has(row) && record[field.key] != null) { record[field.key] = null; masked.push(field.key); }
      const value = record[field.key];
      if (field.type === 'lookup' && field.ref && isUuid(value)) {
        if (!lookupIds.has(field.ref)) lookupIds.set(field.ref, new Set());
        lookupIds.get(field.ref)!.add(value);
      }
      if (field.type === 'user' && typeof value === 'string') userIds.add(value);
    }
    for (const key of ['owner_id', 'created_by', 'updated_by']) if (typeof record[key] === 'string') userIds.add(record[key] as string);
    record._masked = masked; conceal(record, object.concealed);
    out.push(record as RecordRow);
  }
  const names = new Map<string, string>(); const listed = NAMES_MEMBER.has(object.key) ? new Map<string, string>() : undefined;
  for (const found of await Promise.all([...lookupIds.entries()].map(([refKey, ids]) => linkedNames(ctx, refKey, [...ids], system, refKey === 'member' ? listed : undefined)))) for (const [id, name] of found) names.set(id, name);
  if (userIds.size) {
    const users = await query<{ id: string; name: string }>(`select id, name from "user" where id = any($1::text[])`, [[...userIds]]);
    for (const u of users) names.set(u.id, u.name);
    for (const id of userIds) if (id.startsWith(FROM)) names.set(id, id.slice(FROM.length));
    // What a system saved through the API carries the name of its key.
    const keys = [...userIds].filter((id) => id.startsWith('api:')).map((id) => id.slice(4)).filter(isUuid);
    if (keys.length) for (const k of await query<{ id: string; name: string }>(`select id, name from api_key where agency_id = $1 and id = any($2::uuid[])`, [ctx.agency.id, keys])) names.set(`api:${k.id}`, `${k.name} (API)`);
  }
  // A program with a sensitive tag is not named beside a member, on an authorization or a charge for example, before that person opened the member's tagged records.
  const programs = lookupIds.get('program'); const quiet = new Map(!system && programs && object.fields.some((f) => f.key === 'member_id') ? (await query<{ id: string; tag: string }>(`select id, record_tag as tag from o_program where agency_id = $1 and id = any($2::uuid[]) and record_tag is not null`, [ctx.agency.id, [...programs]])).map((r) => [r.id, r.tag] as const) : []);
  for (const record of out) {
    const labels: Record<string, string> = {};
    for (const field of object.fields) {
      const value = record[field.key];
      if (field.ref === 'program' && typeof value === 'string' && quiet.has(value) && !record.sensitive_tags && !mayNameProgram(quiet.get(value), [record.member_id as string | null])) { labels[field.key] = RESTRICTED; continue; }
      if ((field.type === 'lookup' || field.type === 'user') && typeof value === 'string' && names.has(value)) labels[field.key] = names.get(value)!;
    }
    for (const key of ['owner_id', 'created_by', 'updated_by']) {
      const value = record[key];
      if (typeof value === 'string' && names.has(value)) labels[key] = names.get(value)!;
    }
    record._labels = labels; if (listed && typeof record.member_id === 'string' && listed.has(record.member_id)) record._listed = { member_id: listed.get(record.member_id)! };
  }
  if (!system) await presenters.get(object.key)?.(ctx, out);
  return out;
}

/** The columns of a table without some of them, as a list for a question. */
async function columnsWithout(table: string, without: string[]): Promise<string> {
  const all = await query<{ name: string }>(`select column_name as name from information_schema.columns where table_schema = current_schema() and table_name = $1 order by ordinal_position`, [table.replace(/"/g, '')]);
  const left = all.filter((c) => !without.includes(c.name)); if (!left.length) throw new Error('A table without columns'); return left.map((c) => `t."${c.name.replace(/"/g, '""')}"`).join(', ');
}

export async function listRecords(ctx: Ctx, key: string, options: ListOptions = {}) {
  const whole = await resolveObject(ctx.agency.id, key); const object = options.system ? whole : fieldsFor(ctx, whole);
  if (!options.system) assertObjectPermission(ctx, object, 'view');
  options = await withGroups(ctx, askedOf(ctx, whole, options), options.system, key);
  if (options.deleted && !options.inError && !options.system && !ctx.can('data.restore')) throw forbidden();
  const page = Math.max(1, Math.floor(options.page ?? 1));
  const pageSize = Math.min(Math.max(1, Math.floor(options.pageSize ?? 25)), 10000);
  const sql = new Sql();
  const where = whereSql(ctx, object, options, sql);
  const table = tableOf(object.base);
  const order = orderSql(ctx, object, options.sort, await listOrder(ctx, object, options.sort), options.system);
  const read = (what: string) => query(`select ${what}, ${nameExpr(object.base)} as _name${computedSelect(object.fields)} from ${table} t where ${where} order by ${order} limit ${pageSize} offset ${(page - 1) * pageSize}`, sql.params);
  const [rows, count] = await Promise.all([
    // One file that is gone from the file store does not take the list away: the list is then read without the files, and the record itself still says that its file is missing.
    read('t.*').catch(async (error: unknown) => { const files = whole.fields.filter((f) => f.sealed === 'file').map((f) => f.key); if (!(error instanceof FileMissing) || !files.length) throw error; return read(await columnsWithout(table, files)); }),
    query<{ count: number }>(`select count(*)::int as count from ${table} t where ${where}`, sql.params),
  ]);
  return { records: await present(ctx, object, rows, options.system), total: count[0]?.count ?? 0, page, pageSize };
}

/** The records of a list in the order in which they last changed, from a place on. Two that changed at the same moment are told apart by their ID, so a reader that comes back later misses none (the API, modules/developer). */
export async function listChanged(ctx: Ctx, key: string, options: Pick<ListOptions, 'q' | 'filters' | 'match'> & { after?: { at: string; id: string } | null; since?: Date | null; limit: number }): Promise<{ records: RecordRow[]; next: { at: string; id: string } | null }> {
  const whole = await resolveObject(ctx.agency.id, key); const object = fieldsFor(ctx, whole); assertObjectPermission(ctx, object, 'view');
  const { after, since, limit, ...asked } = options; const sql = new Sql(); const where = [whereSql(ctx, object, await withGroups(ctx, askedOf(ctx, whole, asked), false, key), sql)];
  if (since) where.push(`t.updated_at >= ${sql.p(since)}`); if (after) where.push(`(t.updated_at, t.id) > (${sql.p(after.at)}::timestamptz, ${sql.p(after.id)}::uuid)`);
  const rows = await query<Record<string, unknown>>(`select t.*, t.updated_at::text as "=at", ${nameExpr(object.base)} as _name${computedSelect(object.fields)} from ${tableOf(object.base)} t where ${where.join(' and ')} order by t.updated_at, t.id limit ${limit + 1}`, sql.params);
  const page = rows.slice(0, limit); const last = page[page.length - 1];
  return { records: await present(ctx, object, page), next: rows.length > limit && last ? { at: String(last['=at']), id: String(last.id) } : null };
}

/** The most records that can be chosen at once. */
export const MOST_CHOSEN = 5000;
/** Every record a list holds, for work on all of them: their ids in the order of the list, how many, and the first names to show before anything runs. */
export async function listIds(ctx: Ctx, key: string, options: ListOptions = {}, most = MOST_CHOSEN): Promise<{ ids: string[]; total: number; names: string[] }> {
  const whole = await resolveObject(ctx.agency.id, key); const object = fieldsFor(ctx, whole); assertObjectPermission(ctx, object, 'view');
  const asked = await withGroups(ctx, askedOf(ctx, whole, { ...options, deleted: false, system: false }), false, key); const sql = new Sql(); const where = whereSql(ctx, object, asked, sql); const table = tableOf(object.base);
  const [count] = await query<{ n: number }>(`select count(*)::int as n from ${table} t where ${where}`, sql.params); const total = count?.n ?? 0; if (total > most) return { ids: [], total, names: [] };
  const rows = await query<{ id: string; name: string | null }>(`select t.id, ${nameExpr(object.base)} as name from ${table} t where ${where} order by ${orderSql(ctx, object, asked.sort, await listOrder(ctx, object, asked.sort))}`, sql.params);
  return { ids: rows.map((r) => r.id), total, names: rows.slice(0, 5).map((r) => r.name || 'Untitled') };
}
/** How many records of a list may not be exported without a permission of their own (ObjectDef.exportNeeds). */
export async function heldFromExport(ctx: Ctx, key: string, options: ListOptions): Promise<number> {
  const whole = await resolveObject(ctx.agency.id, key); const needs = whole.base.exportNeeds; if (!needs || ctx.can(needs.permission)) return 0; const object = fieldsFor(ctx, whole); const sql = new Sql(); const where = whereSql(ctx, object, await withGroups(ctx, askedOf(ctx, whole, options), false, key), sql);
  return (await query<{ n: number }>(`select count(*)::int as n from ${tableOf(object.base)} t where ${where} and (${needs.when})`, sql.params))[0]?.n ?? 0;
}

/** A list that filters by a field the role does not see would tell what the field holds, so it is refused; an order by one is left out. */
function askedOf(ctx: Ctx, object: ResolvedObject, options: ListOptions): ListOptions {
  const hidden = options.system ? [] : hiddenFields(ctx, object); if (!hidden.length) return options;
  if (allFilters(options).some((f) => hidden.includes(f.field))) throw badRequest('This list filters by a field that your role does not see. Remove that filter.');
  return { ...options, sort: options.sort?.filter((x) => !hidden.includes(x.field)) };
}

/**
 * The caseload rule for a hand-written list, as a condition on the column that holds the record's ID: `and ${openSql(ctx, 'episode', 'e.id', (v) => `$${params.push(v)}`)}`.
 * Every list over more than one member needs it, or `listRecords`, which asks it by itself. test/security/caseload.db.test.ts asks every page.
 */
export function openSql(ctx: Ctx, key: string, column: string, p: (value: unknown) => string): string {
  const def = getObject(key)!; const sql = { p }; const rules = [accessSql(ctx, sql, def), restrictedSql(ctx, def, sql)].filter(Boolean);
  return rules.length ? `${column} in (select t.id from ${tableOf(def)} t where t.agency_id = ${p(ctx.agency.id)}::uuid and ${rules.join(' and ')})` : 'true';
}

/** A role that may add or change a record with a link to this kind of setup record may choose one, also without a page of its own for them. */
const mayLink = (ctx: Ctx, key: string): boolean => AGENCY_WIDE.has(key) && allObjects().some((o) => o.fields.some((f) => f.type === 'lookup' && f.ref === key) && (ctx.can(`${o.key}.create`) || ctx.can(`${o.key}.edit`)));

/** Which of these records this person may open, under their role and caseload. One query, for screens that show many at once. */
export const visibleIds = async (ctx: Ctx, key: string, ids: string[]): Promise<Set<string>> => new Set((await visibleNames(ctx, key, ids)).keys());
/** The same, with the name of each record. */
export async function visibleNames(ctx: Ctx, key: string, ids: string[], options: { deleted?: boolean } = {}): Promise<Map<string, string>> {
  if (!ids.length) return new Map();
  const object = await resolveObject(ctx.agency.id, key);
  if (!ctx.can(`${object.key}.view`)) return new Map();
  const sql = new Sql();
  const where = whereSql(ctx, object, options, sql);
  const rows = await query<{ id: string; _name: string | null }>(`select t.id, ${nameExpr(object.base)} as _name from ${tableOf(object.base)} t where ${where} and t.id = any(${sql.p(ids)}::uuid[])`, sql.params);
  return new Map(rows.map((r) => [r.id, r._name ?? '']));
}

export async function getRecord(ctx: Ctx, key: string, id: string, options: { system?: boolean; audit?: boolean; deleted?: boolean; /** Also one marked as entered in error, only to read (modules/clinical/entered-in-error.ts). */ inError?: boolean; /** One covered field to give in full. Only for `showValue` (platform/shown-values.ts), which decides and logs. */ shown?: string } = {}): Promise<RecordRow> {
  const whole = await resolveObject(ctx.agency.id, key); const object = options.system ? whole : fieldsFor(ctx, whole);
  if (!options.system) assertObjectPermission(ctx, object, 'view');
  if (!isUuid(id)) throw notFound(object.label);
  const sql = new Sql();
  const where = [`t.agency_id = ${sql.p(ctx.agency.id)}`, `t.id = ${sql.p(id)}`];
  const marked = Boolean(options.inError) && whole.fieldMap.has('error_at');
  if (!options.deleted) where.push(marked ? '(t.deleted_at is null or t.error_at is not null)' : 't.deleted_at is null');
  const access = options.system ? null : accessSql(ctx, sql, object.base);
  if (access) where.push(access);
  const restricted = options.system ? null : restrictedSql(ctx, object.base, sql);
  if (restricted) where.push(restricted);
  const rows = await query(`select t.*, ${nameExpr(object.base)} as _name${computedSelect(object.fields)} from ${tableOf(object.base)} t where ${where.join(' and ')}`, sql.params);
  if (!rows[0]) throw notFound(object.label);
  const why = options.audit && !options.system && object.base.restrictedField && rows[0][object.base.restrictedField] === true && !rows[0].sensitive_tags ? await reasonFor(ctx, key, rows[0]) : null;
  const [record] = await present(ctx, object, rows, options.system, true, options.shown);
  if (options.audit && object.phi) {
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, ...(why ? { reason: why } : {}), action: 'view', object: key, recordId: id, recordLabel: String(record!._name ?? ''), restricted: Boolean(rows[0].sensitive_tags || (object.base.restrictedField && rows[0][object.base.restrictedField])), ip: ctx.ip, userAgent: ctx.userAgent });
  }
  return record!;
}

/** The tagged records of one kind that this person could work if they had opened them: their role and access let them, and only the tags stand between. The caller
 *  shows no word of them before an opening, and nothing at all to somebody who is not approved for every tag (modules/security/sensitive-records.ts). */
export async function closedRecords(ctx: Ctx, key: string, ids: string[] | null = null): Promise<RecordRow[]> {
  const object = await resolveObject(ctx.agency.id, key); if (assistantScope() || !ctx.can(`${key}.view`) || !object.fieldMap.has('sensitive_tags')) return [];
  const sql = new Sql(); const where = [`t.agency_id = ${sql.p(ctx.agency.id)}`, 't.deleted_at is null', 't.sensitive_tags is not null', ...(ids ? [`t.id = any(${sql.p(ids.filter(isUuid))}::uuid[])`] : []), accessSql(ctx, sql, object.base), restrictedSql(ctx, object.base, sql, true)].filter(Boolean);
  return openTags('opening', () => query<RecordRow>(`select t.* from ${tableOf(object.base)} t where ${where.join(' and ')} order by t.created_at desc limit 5000`, sql.params));
}

export interface LookupOption { id: string; name: string; subtitle: string | null }
/** The name of a chosen record, for a picker that holds only its ID. */
export async function lookupNamed(ctx: Ctx, key: string, ids: string[]): Promise<LookupOption[]> {
  const object = await resolveObject(ctx.agency.id, key); const seen = AGENCY_WIDE.has(object.key) ? null : await visibleIds(ctx, object.key, ids.filter(isUuid));
  return [...(await linkedNames(ctx, object.key, ids.filter(isUuid)))].map(([id, name]) => ({ id, name: !seen || seen.has(id) ? name : RESTRICTED, subtitle: null }));
}

/**
 * Finds records to choose from. A picker follows the person's normal access: the types their role may view and the rows they may open. Two things differ:
 * - a setup record (a payer, a site) can also be chosen by someone who fills in a record that needs it;
 * - `beyond` finds members outside the caseload for one named purpose (platform/lookup-purposes.ts).
 * `system` is for work of the server itself, never for a request.
 */
export async function lookupSearch(ctx: Ctx, key: string, q: string, limit = 20, filters: ListOptions['filters'] = [], system = false, beyond?: { where: (p: (v: unknown) => string) => string }, close?: { how: 'alike' | 'near'; without: string[] }): Promise<LookupOption[]> {
  const whole = await resolveObject(ctx.agency.id, key); const object = system ? whole : fieldsFor(ctx, whole); if (!system) askedOf(ctx, whole, { filters });
  if (key === GROUP_FIELD) system = false; // A private group's name is not offered to others.
  if (!system && !ctx.can(`${object.key}.view`) && !mayLink(ctx, object.key)) return [];
  const sql = new Sql();
  // Records out of use are offered only to someone who is looking for them by name, after the others and marked.
  const out = object.base.outOfUse; const chooses = out && !filters?.some((f) => f.field === out.field);
  // A record about one member that is named by its number (a claim, a charge) is found by the member's name too, and shows whose it is and its date.
  const link = object.fieldMap.get('member_id'); const about = object.key !== 'member' && link?.type === 'lookup' && link.ref === 'member' && !link.sensitive && object.fieldMap.has('number') && ctx.can('member.view');
  let where = whereSql(ctx, object, await withGroups(ctx, { q: beyond ? '' : q, filters, system: system || Boolean(beyond), current: !beyond, memberToo: about, how: close?.how }, system, key), sql);
  if (beyond) where = [where, restrictedSql(ctx, object.base, sql), beyond.where((v) => sql.p(v))].filter(Boolean).join(' and ');
  if (close?.without.length) where += ` and not (t.id = any(${sql.p(close.without)}::uuid[]))`;
  const retired = chooses ? `coalesce(t."${out.field}" = any(${sql.p(out.values)}::text[]), false)` : 'false';
  // A second line that tells similar names apart: record number and date of birth when the record has them.
  const dated = about ? ['service_date', 'service_from'].find((k) => object.fieldMap.has(k)) : undefined;
  const extras = ['number', 'date_of_birth', ...(about ? ['member_id'] : []), ...(dated ? [dated] : [])].filter((k) => object.fieldMap.has(k));
  const rows = await query<{ id: string; name: string | null; number?: string | null; date_of_birth?: string | Date | null; member_id?: string | null; [key: string]: unknown }>(
    `select t.id, ${nameExpr(object.base)} || case when ${retired} then ' (' || replace(t."${chooses ? out.field : 'id'}"::text, '_', ' ') || ')' else '' end as name${extras.map((k) => `, t."${k}"`).join('')} from ${tableOf(object.base)} t where ${where} order by ${chooses ? `${retired}, ` : ''}${nameExpr(object.base)} asc nulls last limit ${Math.min(limit, 50)}`,
    sql.params,
  );
  const dob = (v: unknown) => { if (!v) return null; const d = typeof v === 'string' ? v.slice(0, 10) : (v as Date).toISOString().slice(0, 10); return `born ${usDay(d)}`; };
  const members = about ? rows.map((r) => r.member_id).filter((id): id is string => Boolean(id)) : []; const open = members.length ? await visibleIds(ctx, 'member', members) : new Set<string>(); const names = open.size ? await linkedNames(ctx, 'member', [...open]) : new Map<string, string>();
  const day = (v: unknown) => (v ? usDay(typeof v === 'string' ? v.slice(0, 10) : (v as Date).toISOString().slice(0, 10)) : null);
  return rows.map((r) => ({ id: r.id, name: r.name ?? 'Untitled', subtitle: [r.name?.includes(String(r.number)) ? null : r.number, r.member_id ? names.get(r.member_id) : null, dated ? day(r[dated]) : null, dob(r.date_of_birth)].filter(Boolean).join(', ') || null }));
}

/** Every record type whose records can be searched together. An appointment and a file have a search of their own, with their own rules about what others see. */
export const searchable = async (ctx: Ctx): Promise<ResolvedObject[]> => (await agencyObjects(ctx.agency.id)).filter((o) => !o.base.hidden && ctx.can(`${o.key}.view`) && !['calendar_event', 'document'].includes(o.key));
/** The first records of each type whose words match, and how many there are, in one question to the database. */
export async function searchTypes(ctx: Ctx, q: string, perType: number): Promise<Array<{ object: string; label: string; total: number; ids: string[] }>> {
  const types = await searchable(ctx); const sql = new Sql(); const parts: string[] = [];
  for (const whole of types) {
    const object = fieldsFor(ctx, whole); const name = nameExpr(object.base); const first = sql.p(`${escapeLike(q)}%`);
    parts.push(`(select ${sql.p(object.key)}::text as object, t.id, (count(*) over ())::int as total, (row_number() over (order by (${name} ilike ${first}) desc, ${name} asc nulls last))::int as at from ${tableOf(object.base)} t where ${whereSql(ctx, object, { q, current: true }, sql)} limit ${perType})`);
  }
  if (!parts.length) return [];
  const rows = await query<{ object: string; id: string; total: number; at: number }>(parts.join(' union all '), sql.params);
  return types.flatMap((o) => { const mine = rows.filter((r) => r.object === o.key).sort((a, b) => a.at - b.at); return mine.length ? [{ object: o.key, label: o.plural, total: mine[0]!.total, ids: mine.map((r) => r.id) }] : []; });
}

export async function aggregate(ctx: Ctx, key: string, options: ListOptions & { groupBy?: string[]; metric?: string; /** Number fields to add up beside the metric. */ sums?: string[]; /** Groups in the order a list sorted by the same field has them. */ inOrder?: 'asc' | 'desc'; dateGrain?: 'day' | 'week' | 'month' | 'quarter' | 'year' }) {
  const whole = await resolveObject(ctx.agency.id, key); const object = options.system ? whole : fieldsFor(ctx, whole);
  if (!options.system) assertObjectPermission(ctx, object, 'view');
  const sql = new Sql();
  const where = whereSql(ctx, object, await withGroups(ctx, askedOf(ctx, whole, options), options.system, key), sql);
  const groups = (options.groupBy ?? []).map((g, i) => {
    const field = fieldFor(object, g);
    let expr = askable(ctx, object, field, options.system);
    if (field.type === 'date' || field.type === 'datetime') {
      const grain = options.dateGrain ?? 'month';
      const base = field.type === 'datetime' ? `(${expr} at time zone ${sql.p(ctx.agency.timezone)})` : expr;
      expr = `to_char(date_trunc('${grain}', ${base}), 'YYYY-MM-DD')`;
    } else if (field.type === 'multipicklist' || field.type === 'tags') {
      expr = `unnest(case when cardinality(coalesce(${expr}, '{}')) = 0 then array[null]::text[] else ${expr} end)`;
    } else expr = `${expr}::text`;
    return { field, expr, alias: `g${i}` };
  });
  let metricExpr = 'count(*)::int';
  const metric = options.metric ?? 'count';
  const match = /^(sum|avg|min|max):([a-z0-9_]+)$/.exec(metric);
  if (match) {
    const field = fieldFor(object, match[2]!);
    if (!['number', 'currency', 'percent'].includes(field.type)) throw badRequest(`"${field.label}" is not a number.`);
    metricExpr = `coalesce(${match[1]}(${askable(ctx, object, field, options.system)}), 0)::float`;
  } else if (metric !== 'count') throw badRequest('Unknown total.');
  const sums = (options.sums ?? []).slice(0, 12).map((k) => fieldFor(object, k)); const wrong = sums.find((f) => !['number', 'currency'].includes(f.type)); if (wrong) throw badRequest(`"${wrong.label}" is not a number.`);
  const select = [...groups.map((g) => `${g.expr} as ${g.alias}`), `${metricExpr} as value`, ...sums.map((f, i) => `coalesce(sum(${askable(ctx, object, f, options.system)}), 0)::float as s${i}`)].join(', ');
  const only = options.inOrder && groups.length === 1 && ['picklist', 'user', 'lookup', 'boolean'].includes(groups[0]!.field.type) ? groups[0]! : null;
  const ordered = only ? orderBy(ctx, object, only.field.key, await listOrder(ctx, object, [{ field: only.field.key, dir: 'asc' }]), options.system).map((e) => `min(${only.field.type === 'boolean' ? `(${e})::int` : e}) ${options.inOrder} nulls last`).join(', ') : null;
  const groupBy = groups.length ? `group by ${groups.map((_, i) => i + 1).join(', ')} order by ${ordered ?? groups.map((_, i) => i + 1).join(', ')}` : '';
  const rows = await query<Record<string, unknown>>(`select ${select} from ${tableOf(object.base)} t where ${where} ${groupBy}`, sql.params);

  // Attach readable names for groups that are linked records or people.
  const labels: Record<string, string> = {};
  for (const [i, g] of groups.entries()) {
    const ids = [...new Set(rows.map((r) => r[`g${i}`]).filter((v): v is string => typeof v === 'string'))];
    if (!ids.length) continue;
    if (g.field.type === 'user') {
      for (const u of await query<{ id: string; name: string }>(`select id, name from "user" where id = any($1::text[])`, [ids])) labels[u.id] = u.name;
    } else if (g.field.type === 'lookup' && g.field.ref) {
      for (const [id, name] of await linkedNames(ctx, g.field.ref, ids.filter(isUuid), options.system)) labels[id] = name;
    }
  }
  return { rows: rows.map((r) => ({ groups: groups.map((_, i) => (r[`g${i}`] ?? null) as string | null), value: Number(r.value), ...(sums.length ? { sums: Object.fromEntries(sums.map((f, i) => [f.key, Number(r[`s${i}`])])) } : {}) })), labels };
}

// ---------- Writing ----------

const patterns = {
  email: /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/,
  date: /^\d{4}-\d{2}-\d{2}$/,
  time: /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/,
  url: /^https?:\/\/[^\s]+$/i,
  state: /^[A-Z]{2}$/,
  zip: /^\d{5}(-?\d{4})?$/,
  // A CIN of the wrong length is kept and warned about (lib/cin.ts), not refused.
  cin: /^[A-Z0-9]{1,20}$/,
  // Medicare's own pattern (lib/mbi.ts), wherever the number is typed or read.
  mbi: MBI,
  icd10: /^[A-TV-Z]\d[0-9A-Z](\.?[0-9A-Z]{1,4})?$/,
  hcpcs: /^[A-Z0-9]\d{3}[A-Z0-9]$/,
};

/** NPI check digit (Luhn with the 80840 prefix). */
export function validNpi(npi: string): boolean {
  if (!/^\d{10}$/.test(npi)) return false;
  const digits = `80840${npi}`.split('').map(Number);
  let sum = 0;
  for (let i = digits.length - 1, alt = false; i >= 0; i--, alt = !alt) {
    let d = digits[i]!;
    if (alt) { d *= 2; if (d > 9) d -= 9; }
    sum += d;
  }
  return sum % 10 === 0;
}

export function normalizePhone(value: string): string | null {
  const digits = value.replace(/\D/g, '');
  const ten = digits.length === 11 && digits.startsWith('1') ? digits.slice(1) : digits;
  if (ten.length !== 10 || !/^[2-9]\d{2}[2-9]\d{6}$/.test(ten)) return null;
  return `+1${ten}`;
}

interface FieldIssue { path: string; message: string }

async function coerce(ctx: Ctx, object: ResolvedObject, field: FieldDef, raw: unknown, issues: FieldIssue[], existingValue: unknown, q: typeof query, byTheProduct = false, fromOutside = byTheProduct): Promise<unknown> {
  const fail = (message: string) => { issues.push({ path: field.key, message: `${field.label}: ${message}` }); return undefined; };
  if (raw === undefined) return undefined;
  if (raw === null || raw === '' || (Array.isArray(raw) && raw.length === 0 && field.type !== 'json')) return field.type === 'multipicklist' || field.type === 'tags' ? [] : null;

  switch (field.type) {
    case 'text': case 'textarea': case 'richtext': case 'email': case 'phone': case 'url': {
      if (typeof raw !== 'string' && typeof raw !== 'number') return fail('enter text.');
      let value = String(raw).trim();
      if (!value) return null;
      const max = field.maxLength ?? (field.type === 'text' ? 255 : field.type === 'textarea' || field.type === 'richtext' ? 100_000 : 500);
      if (value.length > max) return fail(`use ${count(max, 'character')} or fewer.`);
      if (field.type === 'email') { value = value.toLowerCase(); if (!patterns.email.test(value)) return fail('enter a valid email address.'); }
      // What a person types is not made a number by leaving letters out. What comes from outside ("tel:", a file of another system) is read as before.
      if (field.type === 'phone' && !fromOutside && /[a-z]/i.test(value)) return fail('enter a 10-digit US phone number.');
      if (field.type === 'phone') { const phone = normalizePhone(value); if (!phone) return fail('enter a 10-digit US phone number.'); value = phone; }
      if (field.type === 'richtext' && field.custom) { value = safeHtml(value); if (!htmlWords(value)) return null; }
      if (field.display === 'address') { const address = readAddress(value); if (!address || !patterns.state.test(address.state)) return fail('enter street, city, state and ZIP code.'); value = writeAddress(address); }
      if (field.type === 'url') { if (!/^https?:\/\//i.test(value)) value = `https://${value}`; if (!patterns.url.test(value)) return fail('enter a valid web address.'); }
      switch (field.format) {
        case 'ssn': value = value.replace(fromOutside ? /\D/g : /[\s-]/g, ''); if (!/^(?!000|666|9)\d{3}(?!00)\d{2}(?!0000)\d{4}$/.test(value)) return fail('enter a valid 9-digit Social Security number.'); break;
        case 'npi': value = value.replace(fromOutside ? /\D/g : /[\s-]/g, ''); if (!validNpi(value)) return fail('enter a valid 10-digit NPI.'); break;
        case 'ein': value = value.replace(fromOutside ? /\D/g : /[\s-]/g, ''); if (!/^\d{9}$/.test(value)) return fail('enter a 9-digit tax ID (EIN).'); break;
        case 'cin': value = value.toUpperCase().replace(/[\s-]/g, ''); if (!patterns.cin.test(value)) return fail('use letters and digits only, for example 91234567A.'); break;
        case 'mbi': value = value.toUpperCase().replace(/[\s-]/g, ''); if (!patterns.mbi.test(value)) return fail('this is not a Medicare number. Enter the 11 characters exactly as on the card, such as 1EG4TE5MK73. A number built on a Social Security number is not used.'); break;
        case 'zip': if (!patterns.zip.test(value)) return fail('enter a 5-digit or 9-digit ZIP code.'); break;
        case 'state': value = value.toUpperCase(); if (!patterns.state.test(value)) return fail('enter a 2-letter state code.'); break;
        case 'icd10': value = value.toUpperCase(); if (!patterns.icd10.test(value)) return fail('enter a valid ICD-10 code, for example F33.1.'); break;
        case 'hcpcs': value = value.toUpperCase(); if (!patterns.hcpcs.test(value)) return fail('enter a valid 5-character procedure code, for example G9008.'); break;
      }
      return value;
    }
    case 'number': case 'currency': case 'percent': {
      // Nothing is moved into the range or rounded without a word: what is not allowed is refused. A comma counts only between thousands.
      const bare = typeof raw === 'number' ? '' : String(raw).replace(/[$%\s]/g, '');
      const value = typeof raw === 'number' ? raw : Number(/^-?\d{1,3}(,\d{3})+(\.\d*)?$/.test(bare) ? bare.replace(/,/g, '') : bare);
      if (!Number.isFinite(value)) return fail('enter a number.');
      if (field.min !== undefined && value < field.min) return fail(`enter ${field.min} or more.`);
      if (field.max !== undefined && value > field.max) return fail(`enter ${field.max} or less.`);
      // Cents for money, the field's own count for a number. A value the product works out itself is rounded as before.
      const places = field.type === 'currency' ? 2 : field.readOnly ? undefined : field.decimals;
      if (places === undefined) return value;
      const rounded = Math.round(value * 10 ** places) / 10 ** places;
      if (!byTheProduct && Math.abs(rounded - value) > 1e-9) return fail(places === 0 ? 'enter a whole number.' : `use at most ${places} decimal places.`);
      return rounded;
    }
    case 'date': {
      const value = String(raw).slice(0, 10);
      if (!patterns.date.test(value) || Number.isNaN(Date.parse(`${value}T00:00:00Z`))) return fail('enter a valid date.');
      if (value < '1880-01-01' || value > '2200-01-01') return fail('check the year.');
      return value;
    }
    case 'datetime': {
      const date = new Date(String(raw));
      if (Number.isNaN(date.getTime())) return fail('enter a valid date and time.');
      return date.toISOString();
    }
    case 'time': {
      const value = String(raw);
      if (!patterns.time.test(value)) return fail('enter a time such as 14:30.');
      return value.slice(0, 5);
    }
    case 'boolean':
      if (typeof raw === 'boolean') return raw;
      if (raw === 'true' || raw === 'yes' || raw === 'Yes' || raw === 1 || raw === '1') return true;
      if (raw === 'false' || raw === 'no' || raw === 'No' || raw === 0 || raw === '0') return false;
      return fail('choose yes or no.');
    case 'picklist': {
      const value = String(raw);
      const options = await picklistOptions(ctx.agency.id, field.picklist!);
      const option = options.find((o) => o.value === value) ?? options.find((o) => o.label.toLowerCase() === value.toLowerCase());
      if (!option) return fail('choose one of the options.');
      if (option.active === false && !option.dated && existingValue !== option.value) return fail(`"${option.label}" is no longer in use. Choose another option.`);
      return option.value;
    }
    case 'multipicklist': {
      const list = Array.isArray(raw) ? raw.map(String) : String(raw).split(/[;,]/).map((s) => s.trim()).filter(Boolean);
      const options = await picklistOptions(ctx.agency.id, field.picklist!);
      const out: string[] = [];
      for (const value of list) {
        const option = options.find((o) => o.value === value) ?? options.find((o) => o.label.toLowerCase() === value.toLowerCase());
        if (!option) return fail(`"${value}" is not one of the options.`);
        if (option.active === false && !option.dated && !(Array.isArray(existingValue) && existingValue.includes(option.value))) return fail(`"${option.label}" is no longer in use. Choose another option.`);
        if (!out.includes(option.value)) out.push(option.value);
      }
      return out;
    }
    case 'tags': {
      const list = Array.isArray(raw) ? raw.map(String) : String(raw).split(/[;,]/);
      return [...new Set(list.map((s) => s.trim()).filter(Boolean))].slice(0, 50);
    }
    case 'lookup': {
      if (!isUuid(raw)) return fail('choose a record from the list.');
      const ref = getObject(field.ref!);
      const found = await q(`select 1 from ${tableOf(ref!)} where id = $1 and agency_id = $2 and deleted_at is null`, [raw, ctx.agency.id]);
      if (!found.length) return fail('that record no longer exists.');
      return raw;
    }
    case 'user': {
      const id = raw === 'me' ? ctx.user.id : String(raw);
      // The product itself is nobody: work it does at night leaves "assigned by" and the like empty.
      if (id === ctx.user.id && personId(ctx) === null && !field.required) return null;
      const found = await q(`select 1 from membership where user_id = $1 and agency_id = $2`, [id, ctx.agency.id]);
      if (!found.length) return fail('choose a staff member.');
      return id;
    }
    case 'json':
      // A list of people or records holds only this agency's. Kinds whose rows can be closed to this person (documents, disclosures) are left to their own screens: "not found" would tell of them.
      if (field.listOf && isOurKind(field.listOf) && Array.isArray(raw) && (await strangers(ctx.agency.id, field.listOf, raw, q)).length) return fail(field.listOf === 'user' ? 'choose staff members from the list.' : 'choose from the list.');
      return raw;
    case 'autonumber':
      return undefined;
  }
}

/** The agency's own form of a record number (Admin, Defaults): letters in front and how many digits. Records on file keep theirs. */
const nextNumber = async (q: typeof query, agencyId: string, def: ObjectDef) => {
  const [own] = await q<{ n: { prefix?: string; digits?: number } | null }>(`select settings #> array['numbering', $2] as n from agency where id = $1`, [agencyId, def.key]);
  return nextOf(q, agencyId, def.key, `${own?.n?.prefix ?? def.numberPrefix}-`, own?.n?.digits ?? 6);
};
async function nextOf(q: typeof query, agencyId: string, counter: string, prefix: string, digits: number): Promise<string> {
  const rows = await q<{ value: number }>(
    `insert into counter (agency_id, key, value) values ($1, $2, 1) on conflict (agency_id, key) do update set value = counter.value + 1 returning value`,
    // A rehearsal counts for itself, so that it never holds the line for people who add records meanwhile.
    [agencyId, rehearsing() ? `rehearsal:${counter}` : counter],
  );
  return `${prefix}${String(rows[0]!.value).padStart(digits, '0')}`;
}

type Listener = (event: { type: 'created' | 'updated' | 'deleted' | 'restored'; ctx: Ctx; object: string; record: RecordRow; previous: RecordRow | null; changes: Record<string, { from: unknown; to: unknown }>; /** Values that followed by themselves, and what follows from them was worked out with them. */ settled?: boolean }) => Promise<unknown> | unknown;
export type RecordEvent = Parameters<Listener>[0];
const listeners: Listener[] = [];
/** Told in this order: first what somebody did, then what followed from it by itself. */
export const tellListeners = async (events: RecordEvent[]) => { for (const e of events) await emit(e); };
/** Automation, notifications and workflows subscribe here. Listeners run after the save is committed. One that answers with a function has it called when all the others are done. */
export const onRecordEvent = (listener: Listener) => { listeners.push(listener); };
async function emit(event: RecordEvent) {
  const after: Array<() => unknown> = [];
  for (const listener of listeners) {
    // What follows by itself counts every record; what the person sees of it goes through the lists, which stay closed.
    try { await openTags('follow-up', async () => { const then = await listener(event); if (typeof then === 'function') after.push(then as () => unknown); }); } catch (error) { console.error('Record event listener failed', event.object, error); }
  }
  for (const then of after) try { await openTags('follow-up', async () => then()); } catch (error) { console.error('Record event listener failed', event.object, error); }
}

/**
 * A question put to a person's own save before anything is written, such as a medication against the member's allergies. It throws to stop the save.
 * What it returns is stored with the record; `after` runs once the record is saved. Imports and the product's own writes are not asked.
 */
export type SaveCheck = (ctx: Ctx, input: Record<string, unknown>, id: string | null) => Promise<{ values?: Record<string, unknown>; after?: (saved: RecordRow) => Promise<string | void> } | void>;
const saveChecks = new Map<string, SaveCheck>();
export const registerSaveCheck = (object: string, check: SaveCheck): void => { saveChecks.set(object, check); };

/** Fields that follow other records and that a person may still set: what somebody puts there is kept in the field named beside it, as one of the sources (platform/facts.ts). */
export const handKept = new Map<string, Record<string, string>>();
const dayOnly = (v: unknown) => (v === undefined || v === null || v === '' ? null : String(v instanceof Date ? v.toISOString() : v).slice(0, 10));
const sameValue = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

export interface WriteOptions {
  /** A person decided exactly this on a page of its own, with the other record beside it: nothing is asked again. */
  decided?: boolean;
  /** What the changed fields held when the person opened them. With it, somebody else's change to other fields is kept beside theirs, and only the same field asks (NFR-124). */
  was?: Record<string, unknown>;
  system?: boolean; reason?: string; skipHooks?: boolean; version?: string;
  /** Records from an older system: saved and audited, but nothing reacts to them (no task, message, deadline or charge). */
  quiet?: boolean;
  /** Only platform/facts.ts: the values follow from other records, nobody put them there. */
  settled?: boolean;
  /** With `settled`: the event of this save is put here, and whoever saves tells the listeners later. */
  hold?: RecordEvent[];
  /** A record of an older system may lack something that is required today. It is kept as it was; the caller lists what is missing. */
  incomplete?: boolean;
}
/** Everything a save does, taken back at the last moment. Thrown inside the transaction, so nothing is kept. */
class OnlyChecked extends Error { constructor(readonly changes: Record<string, { from: unknown; to: unknown }>) { super('checked'); } }

/**
 * A record about one member links only to records of that member: a note to their case, a charge to their authorization, a claim to their coverage.
 * Checked on every save, by whomever, so that no screen, import or automation can put one member's facts on another member's record.
 */
async function sameMember(object: ResolvedObject, columns: Record<string, unknown>, custom: Record<string, unknown>, existing: RecordRow | null, issues: FieldIssue[], q: typeof query): Promise<void> {
  const own = object.fieldMap.get('member_id'); if (own?.ref !== 'member') return;
  const memberId = columns.member_id !== undefined ? columns.member_id : existing?.member_id; if (!memberId) return;
  const moved = existing !== null && columns.member_id !== undefined;
  for (const field of object.fields) {
    // A payer's own line may name the wrong person; moving it to the right charge keeps the link to where it came from.
    if (field.type !== 'lookup' || !field.ref || ['member', 'remittance_line'].includes(field.ref)) continue;
    const target = getObject(field.ref); if (target?.fields.find((f) => f.key === 'member_id')?.ref !== 'member') continue;
    const set = field.custom ? custom[field.key] : columns[field.key]; const value = set !== undefined ? set : moved ? existing[field.key] : null; if (!value) continue;
    const [row] = await q<{ member_id: string | null }>(`select member_id from ${tableOf(target)} where id = $1`, [value]);
    if (row?.member_id && row.member_id !== memberId) issues.push({ path: field.key, message: `${field.label} belongs to another member.` });
  }
}

/** Records that open the member to the people on them. */
const GIVES_ACCESS = new Set(['care_team_member', 'episode']);
/** A member can be put on a record only by someone who may open that member, may choose one from outside the caseload for this kind of record, or was given work with them:
 *  an appointment they staff, or an open task somebody else gave them. Otherwise a guessed or old ID would give access. */
export async function outsideMembers(ctx: Ctx, object: string, ids: string[], q: typeof query = query): Promise<string[]> {
  const member = getObject('member'); if (reachOf(ctx, 'member') === 'all' || !member || !ids.length) return [];
  const sql = new Sql(); const open = accessSql(ctx, sql, member); if (!open) return [];
  const agency = sql.p(ctx.agency.id); const list = sql.p([...new Set(ids)]); const me = GIVES_ACCESS.has(object) ? null : sql.p(ctx.user.id);
  const given = !me ? 'false' : `exists (select 1 from o_calendar_event e where e.agency_id = ${agency} and e.deleted_at is null and e.staff_id = ${me} and (e.member_id = t.id or (jsonb_typeof(e.roster) = 'array' and e.roster @> jsonb_build_array(jsonb_build_object('member_id', t.id::text)))))
      or exists (select 1 from o_task k where k.agency_id = ${agency} and k.deleted_at is null and k.member_id = t.id and k.assignee_id = ${me} and k.created_by is distinct from ${me} and k.completed_at is null)`;
  const near = new Set((await q<{ id: string }>(`select t.id from o_member t where t.agency_id = ${agency} and t.id = any(${list}::uuid[]) and (${open} or ${given})`, sql.params)).map((r) => r.id));
  // An appointment of a restricted case is work with the member as well. The answer names nothing of it.
  const left = me ? [...new Set(ids)].filter((id) => !near.has(id)) : [];
  if (left.length) for (const r of await openTags('calendar', () => q<{ id: string }>(`select t.id from o_member t where t.agency_id = $1 and t.id = any($2::uuid[]) and exists (select 1 from o_calendar_event e where e.agency_id = $1 and e.deleted_at is null and e.staff_id = $3 and e.sensitive_tags is not null
      and (e.member_id = t.id or (jsonb_typeof(e.roster) = 'array' and e.roster @> jsonb_build_array(jsonb_build_object('member_id', t.id::text)))))`, [ctx.agency.id, left, ctx.user.id]))) near.add(r.id);
  return [...new Set(ids)].filter((id) => !near.has(id));
}
/** The same check for a step that saves by itself as the system, such as the calendar. Refuses, or answers which members were chosen from outside the caseload, for `logChosen` after the save. */
const OWN_RECORD = 'This is your own record, or that of a person you act for. A colleague has to do this.';
export async function mayPutMembers(ctx: Ctx, object: string, ids: string[], field = 'member_id'): Promise<string[]> {
  if (ids.some((id) => ctx.ownMembers?.includes(id))) throw fieldError(field, OWN_RECORD);
  const outside = await outsideMembers(ctx, object, ids); if (outside.length && !maySaveBeyond(ctx, object)) throw fieldError(field, 'Member: this member is outside your caseload.');
  return outside;
}

async function ownMembers(ctx: Ctx, object: ResolvedObject, columns: Record<string, unknown>, custom: Record<string, unknown>, issues: FieldIssue[], q: typeof query): Promise<string[]> {
  const fields = object.fields.filter((f) => f.type === 'lookup' && f.ref === 'member' && (f.custom ? custom : columns)[f.key]); const valueOf = (f: FieldDef) => String((f.custom ? custom : columns)[f.key]);
  for (const f of fields) if (ctx.ownMembers?.includes(valueOf(f))) issues.push({ path: f.key, message: OWN_RECORD });
  const outside = fields.length ? await outsideMembers(ctx, object.key, fields.map(valueOf), q) : [];
  if (!maySaveBeyond(ctx, object.key)) for (const f of fields) if (outside.includes(valueOf(f)) && !ctx.ownMembers?.includes(valueOf(f))) issues.push({ path: f.key, message: `${f.label}: this member is outside your caseload.` });
  return outside;
}

/** What is added inside a tagged case, conversation or record gets its tags by itself. */
async function inheritedTags(ctx: Ctx, object: ResolvedObject, input: Record<string, unknown>): Promise<{ linked: string[]; /** This person opened every one of these records by itself. */ opened: boolean }> {
  const none = { linked: [], opened: false };
  if (!object.fieldMap.has('sensitive_tags')) return none;
  const from = object.fields.filter((f) => f.type === 'lookup' && !f.custom && f.ref && isUuid(input[f.key]) && !object.base.noTagsFrom?.includes(f.key) && getObject(f.ref)?.fields.some((x) => x.key === 'sensitive_tags')); if (!from.length) return none;
  const sql = new Sql(); const parts = from.map((f) => `select id::text as id, sensitive_tags as tags from ${tableOf(f.ref!)} where agency_id = ${sql.p(ctx.agency.id)}::uuid and id = ${sql.p(input[f.key])}::uuid`);
  const rows = (await openTags('inherit', () => query<{ id: string; tags: string[] | null }>(parts.join(' union all '), sql.params))).filter((r) => r.tags?.length);
  return { linked: [...new Set(rows.flatMap((r) => r.tags!))].sort(), opened: rows.length > 0 && rows.every((r) => r.tags!.every((t) => openedFor(r.id).includes(t))) };
}
async function save(ctx: Ctx, key: string, id: string | null, input: Record<string, unknown>, options: WriteOptions & { checkOnly?: boolean }): Promise<RecordRow> {
  const whole = await resolveObject(ctx.agency.id, key);
  if (!id && isCompanyAgency(ctx.agency) && holdsMember(key)) throw forbidden('The sales workspace holds no member information.');
  // What is about the whole member stays readable and loses the case, unless its own words give away what the case is about.
  let wide = false; let told: string[] = [];
  if (whole.base.aboutMemberOnly) {
    const [now] = id && isUuid(id) ? await query<RecordRow>(`select * from ${tableOf(whole.base)} where agency_id = $1 and id = $2`, [ctx.agency.id, id]) : []; const row = { ...now, ...input };
    const words = await whole.base.tellsRestricted?.(ctx.agency.id, row); told = words?.tags ?? [];
    // Changed by somebody who has the member's records open: what they add about the case closes it. Nobody else learns by saving whether there is a case.
    if (words?.tells && !now?.sensitive_tags && isUuid(row.member_id)) told = [...new Set([...told, ...openedFor(row.member_id)])];
    wide = whole.base.aboutMemberOnly(row) && !words?.tells;
    if (wide && isUuid(input.episode_id) && await isTagged(ctx, 'episode', String(input.episode_id), true)) input = { ...input, episode_id: null };
  }
  const { linked, opened } = await inheritedTags(ctx, whole, input);
  // A program can put its tag on what is opened in it (MEMB-225). It comes from the program's setup, so nobody has to have opened anything.
  const own = whole.fieldMap.has('sensitive_tags') && isUuid(input.program_id) ? (await query<{ tag: string | null }>(`select record_tag as tag from o_program where agency_id = $1 and id = $2`, [ctx.agency.id, input.program_id]))[0]?.tag : null;
  // A record that this person opened, and may therefore change. Moved to a program with a tag, or linked to a tagged record, it gets that tag on top of what it has.
  const [had] = id && whole.fieldMap.has('sensitive_tags') && isUuid(id) && openedTags() ? await query<{ tags: string[] }>(`select sensitive_tags as tags from ${tableOf(whole.base)} where agency_id = $1 and id = $2 and sensitive_tags is not null`, [ctx.agency.id, id]) : [];
  // The request a form was signed on and its signed copy belong to the case; the form itself does not.
  const all = [...new Set([...(wide && whole.base.tellsRestricted ? [] : linked), ...(own ? [own] : []), ...told])]; const tags = had && all.every((t) => had.tags.includes(t)) ? [] : all; const seen = Boolean(had);
  // A person must have opened the tagged case themself; only the product's own work gets in by the named way. A record without a member (a request of a lead) has nothing
  // else the database could know it by, so there it is enough that the person opened everything it links to.
  const run = () => ((options.system && linked.length) || (tags.length && (!linked.length || (opened && !whole.fieldMap.has('member_id')))) ? openTags('inherit', () => write(ctx, key, id, input, options, tags, seen)) : write(ctx, key, id, input, options, tags, seen));
  // The key that seals belongs to one agency, so work over all agencies saves a tagged record inside its own.
  const saved = await (!scopeNow()?.agency && (tags.length || (id && await isTagged(ctx, key, id))) ? inAgency(ctx.agency.id, run) : run());
  if (!id && linked.length && saved.id && whole.fields.some((f) => f.type === 'lookup' && f.ref && isUuid(input[f.key]) && linked.every((t) => openedFor(String(input[f.key])).includes(t)))) openAlso(saved.id);
  return saved;
}
async function isTagged(ctx: Ctx, key: string, id: string, open = false): Promise<boolean> {
  const object = await resolveObject(ctx.agency.id, key); if (!object.fieldMap.has('sensitive_tags') || !isUuid(id)) return false;
  const ask = async () => (await query(`select 1 from ${tableOf(object.base)} where agency_id = $1 and id = $2 and sensitive_tags is not null`, [ctx.agency.id, id])).length > 0; return open ? openTags('inherit', ask) : ask();
}
async function write(ctx: Ctx, key: string, id: string | null, input: Record<string, unknown>, options: WriteOptions & { checkOnly?: boolean }, tags: string[], seen: boolean): Promise<RecordRow> {
  const whole = await resolveObject(ctx.agency.id, key); const object = options.system ? whole : fieldsFor(ctx, whole, true);
  if (!options.system) assertObjectPermission(ctx, object, id ? 'edit' : 'create');
  const def = object.base;
  const table = tableOf(def);
  const checked = !options.system && !options.quiet && !options.incomplete && !options.checkOnly && !options.decided ? await saveChecks.get(def.key)?.(ctx, input, id) : undefined;

  const result = await transaction(async (q) => {
    let existing: RecordRow | null = null;
    if (id) {
      const sql = new Sql();
      const where = [`t.agency_id = ${sql.p(ctx.agency.id)}`, `t.id = ${sql.p(id)}`, 't.deleted_at is null'];
      const access = options.system ? null : accessSql(ctx, sql, def);
      if (access) where.push(access);
      const restricted = options.system ? null : restrictedSql(ctx, def, sql, seen);
      if (restricted) where.push(restricted);
      const rows = await q<RecordRow>(`select t.* from ${table} t where ${where.join(' and ')} for update`, sql.params);
      existing = rows[0] ?? null;
      if (!existing) throw notFound(object.label);
    }
    const existingCustom = (existing?.custom ?? {}) as Record<string, unknown>;
    const currentValue = (field: FieldDef) => (field.custom ? existingCustom[field.key] : existing?.[field.key]);
    const newer = Boolean(existing && options.version && new Date(existing.updated_at).getTime() !== new Date(options.version).getTime());
    if (newer) {
      if (!options.was) throw conflict('Someone else changed this record while you were editing. Reload to see their changes, then make yours again.');
      const both: FieldIssue[] = [];
      for (const path of Object.keys(input)) {
        const field = path === 'owner_id' ? null : object.fieldMap.get(path); if (field === undefined) continue; const at = field ? currentValue(field) ?? null : existing!.owner_id ?? null; const holds = at instanceof Date ? at.toISOString() : at;
        const same = async (v: unknown) => sameValue(holds ?? (Array.isArray(v) ? [] : null), field ? (await coerce(ctx, object, field, v ?? null, [], holds, q)) ?? null : v || null);
        if (!(await same(options.was[path])) && !(await same(input[path]))) both.push({ path, message: `${field?.label ?? 'Owner'} was changed by someone else while you were editing.` });
      }
      if (both.length) throw Object.assign(new HttpError(409, 'record_changed', both.length === 1 ? both[0]!.message : 'Someone else changed the same fields while you were editing.'), { fields: both });
    }

    // Defaults apply on create only. A value sent for a field that only the system sets is dropped first, so that the field still gets its default.
    const next: Record<string, unknown> = { ...input };
    // A field that the agency closed to this person's role: the change is refused with a sentence. What the form sends back unchanged, or as the default, is none.
    if (!options.system) for (const f of closedFields(ctx, whole)) {
      const was = existing ? currentValue(f) : f.default; const sent = next[f.key]; if (sent === undefined || f.readOnly || (existing && f.sensitive && !seesField(ctx, f, true))) continue; const none = (v: unknown) => v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length);
      if (!(none(sent) && none(was)) && !sameValue(was instanceof Date ? was.toISOString() : was, sent)) throw fieldError(f.key, `Your role cannot change ${f.label}.`);
    }
    if (!options.system) for (const field of object.fields) if (field.readOnly) delete next[field.key];
    if (tags.length) next.sensitive_tags = [...new Set([...((existing?.sensitive_tags as string[] | null) ?? []), ...tags])];
    else delete next.sensitive_tags; // Only the tagging step changes them (modules/security/sensitive-records.ts).
    if (!existing) {
      for (const field of object.fields) {
        if (next[field.key] === undefined && field.default !== undefined && !(field.defaultForPeople && options.system)) next[field.key] = field.default === '$me' ? personId(ctx) : field.default === '$today' ? todayIn(ctx.agency.timezone) : field.default === '$now' ? now().toISOString() : field.default;
      }
    }
    if (existing?.program_id && next.program_id !== undefined && !options.system && def.fields.some((f) => f.key === 'member_id')) {
      const said = await keptProgram(ctx.agency.id, existing, next.program_id); if (said === 'same') delete next.program_id; else if (said === 'refuse') throw fieldError('program_id', 'This record belongs to a restricted program. To change it, open the restricted records first.');
    }
    // The same for what says as much as its name: a form that never had it sends it back empty.
    if (existing?.program_id && !options.system && !seesCodes(ctx)) for (const field of object.fields.filter((f) => f.withProgram && next[f.key] !== undefined && JSON.stringify(next[f.key]) !== JSON.stringify(existing[f.key]))) {
      if (await keptProgram(ctx.agency.id, existing, null) === 'open') break; if (next[field.key] !== null && next[field.key] !== '') throw fieldError(field.key, `${field.label} belongs to a restricted program. Only billing staff or someone who opened the restricted records can change it.`); delete next[field.key];
    }
    // Whoever may not read what an alarm is about gets those fields empty: sent back like that they change nothing, and other words are the care team's to write.
    if (existing && !options.system && isAlarm(existing) && !readsAlarms(ctx)) for (const field of object.fields.filter((f) => f.inAlarm && next[f.key] !== undefined && JSON.stringify(next[f.key]) !== JSON.stringify(existing[f.key]))) {
      const v = next[field.key]; if (v !== null && v !== '' && v !== CALL_CARE_TEAM && !(Array.isArray(v) && !v.length)) throw forbidden('Only the care team can close or change this task. You can say that you are on it, or give it to somebody of the care team.'); delete next[field.key];
    }
    const words = existing && !options.system ? object.fields.filter((f) => f.withCase && next[f.key] !== undefined && JSON.stringify(next[f.key]) !== JSON.stringify(existing[f.key])) : [];
    if (words.length && (await closedCases(ctx.agency.id, object, [existing!])).size) for (const field of words) {
      if (existing![field.key] == null) continue; const v = next[field.key]; if (v !== null && v !== '' && !(Array.isArray(v) && !v.length)) throw fieldError(field.key, `${field.label} belongs to a restricted case. To change it, open the restricted records first.`); delete next[field.key];
    }
    const hookCtx: HookContext = { agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, query: q, system: options.system === true, incomplete: options.incomplete === true, can: (permission) => ctx.can(permission) };
    if (def.hooks?.beforeSave && !options.skipHooks) await def.hooks.beforeSave(hookCtx, next, existing);
    if (checked?.values) Object.assign(next, checked.values);
    if (!options.settled) for (const [field, own] of Object.entries(handKept.get(def.key) ?? {})) if (next[field] !== undefined && next[own] === undefined && dayOnly(next[field]) !== dayOnly(existing?.[field])) next[own] = next[field] || null;
    if (def.stageField && !options.system) await (await import('./stages.js')).checkStageMove(ctx, object, next, existing, (list) => picklistOptions(ctx.agency.id, list));
    await nameSignatures(q as Parameters<typeof nameSignatures>[0], def.key, next, existing as Record<string, unknown> | null);

    // A confidential address is not in the form, so what comes back is empty or a guess: it is changed only in its own step (modules/members/address-reveal.ts).
    const apart = existing && !options.system && (await apartRows(ctx.agency.id, object, [existing])).size > 0;
    const issues: FieldIssue[] = [];
    const columns: Record<string, unknown> = {};
    const custom: Record<string, unknown> = { ...existingCustom };
    let customChanged = false;
    const changes: Record<string, { from: unknown; to: unknown }> = {};

    // An agency's field that shows only for some answers, or some programs, is not asked for elsewhere.
    const asked = (f: FieldDef) => { const w = f.custom ? f.visibleWhen : undefined; if (!w) return true; const on = object.fieldMap.get(w.field); const v = next[w.field] !== undefined ? next[w.field] : on ? currentValue(on) : null; return w.in.includes(v ?? null) || w.in.includes(String(v)); };
    for (const field of object.fields) {
      if (field.type === 'autonumber') { if (field.custom && !existing) custom[field.key] = await nextOf(q, ctx.agency.id, `${def.key}.${field.key}`, field.numbering?.prefix ?? '', field.numbering?.digits ?? 4); continue; }
      if (field.sql) continue;
      const raw = next[field.key];
      if (raw === undefined) {
        if (!existing && field.required && !options.incomplete && asked(field)) issues.push({ path: field.key, message: isRequired(field.label) });
        continue;
      }
      if (field.privateOf && existing && !options.system && keptPrivate(ctx, field, existing)) continue;
      if (apart && field.apart) { if (raw !== null && raw !== '') throw fieldError(field.key, 'This address is confidential. Change it with “Change confidential address” on the member’s page.'); continue; }
      // A form that was not told the value sends back the dots it got.
      if (isCovered(field) && typeof raw === 'string' && raw.includes('•')) { if (!existing && field.required) issues.push({ path: field.key, message: `${field.label} is required.` }); continue; }
      if (field.kind && existing && !options.system && currentValue(field) != null && !(await mayOpenTags(ctx, [field.kind]))) throw fieldError(field.key, `Only people approved to open ${field.label} can change it.`);
      if (!options.system && (field.sensitive || field.seenWith) && !seesField(ctx, field, true)) {
        // People who cannot see a sensitive value cannot overwrite it either (their form holds the masked text).
        if (existing) continue;
      }
      const value = await coerce(ctx, object, field, raw, issues, currentValue(field), q, options.system, options.system || options.quiet);
      if (value === undefined) continue;
      const empty = value === null || (Array.isArray(value) && value.length === 0);
      if (empty && field.required && !options.incomplete && asked(field)) { issues.push({ path: field.key, message: isRequired(field.label) }); continue; }
      const before = currentValue(field) ?? (Array.isArray(value) ? [] : null);
      const comparableBefore = field.type === 'datetime' && before ? new Date(before as string).toISOString() : before;
      if (existing && sameValue(comparableBefore, value)) continue;
      if (field.unique && !empty) {
        // Two people who save the same value at the same moment take turns, so that the second one is told.
        await q(`select pg_advisory_xact_lock(hashtext($1))`, [`unique:${ctx.agency.id}:${key}:${field.key}:${String(value)}`]);
        const dup = await q(`select 1 from ${table} t where t.agency_id = $1 and t.deleted_at is null and ${field.sealed ? `t."${field.key}__match"` : `${columnExpr(field)}::text`} = $2 ${id ? 'and t.id <> $3' : ''} limit 1`, id ? [ctx.agency.id, field.sealed ? matchKey(ctx.agency.id, field.key, String(value)) : String(value), id] : [ctx.agency.id, field.sealed ? matchKey(ctx.agency.id, field.key, String(value)) : String(value)]);
        if (dup.length) { issues.push({ path: field.key, message: `${field.label}: another ${object.label.toLowerCase()} already has this value.` }); continue; }
      }
      if (field.custom) { custom[field.key] = value; customChanged = true; } else columns[field.key] = value;
      changes[field.key] = field.sensitive ? { from: before == null ? null : '(hidden)', to: empty ? null : '(hidden)' } : { from: before, to: value };
    }
    if (next.owner_id !== undefined) {
      const owner = next.owner_id === null || next.owner_id === '' ? null : next.owner_id === 'me' ? ctx.user.id : String(next.owner_id);
      if (owner) {
        const found = await q(`select 1 from membership where user_id = $1 and agency_id = $2`, [owner, ctx.agency.id]);
        if (!found.length) issues.push({ path: 'owner_id', message: 'Owner: choose a staff member.' });
      }
      if ((existing?.owner_id ?? null) !== owner) { columns.owner_id = owner; changes.owner_id = { from: existing?.owner_id ?? null, to: owner }; }
    } else if (!existing) columns.owner_id = personId(ctx);

    await sameMember(object, columns, custom, existing, issues, q);
    // A feature that the agency turned off, everywhere or in this program or site. Only work of a person asks: nothing a member does, and no import, is stopped by it (CUST-015, CUST-215).
    if (ctx.role.key !== 'system' && !options.incomplete && featureProblem(ctx.agency, def.key, columns, existing, () => '')) {
      // Named only when this person chose it just now: the program of a record on file may be one they may not read.
      const names = new Map((await q<{ id: string; name: string }>(`select id::text, name from o_program where agency_id = $1 union all select id::text, name from o_site where agency_id = $1`, [ctx.agency.id])).map((r) => [r.id, r.name]));
      const no = featureProblem(ctx.agency, def.key, columns, existing, (kind, id) => (Object.values(columns).includes(id) ? names.get(id) : null) ?? `this ${kind}`)!; issues.push({ path: no.field, message: no.message });
    }
    // A site that is out of use stays on what already names it and is chosen for nothing new (CUST-013).
    if (!options.system && !options.incomplete) for (const f of object.fields.filter((x) => x.ref === 'site' || x.listOf === 'site')) {
      const set = f.custom ? custom[f.key] : columns[f.key]; const had = currentValue(f); const fresh = (Array.isArray(set) ? set : set ? [set] : []).filter((v) => isUuid(v) && v !== had && !(Array.isArray(had) && had.includes(v)));
      if (fresh.length && (await q(`select 1 from o_site where agency_id = $1 and id = any($2::uuid[]) and status = 'inactive'`, [ctx.agency.id, fresh])).length) issues.push({ path: f.key, message: `${f.label}: this site is inactive. Choose another one.` });
    }
    if (!options.incomplete) {
      const lists = new Map(await Promise.all(object.fields.filter((f) => f.dependsOn && f.picklist).map(async (f) => [f.key, await picklistOptions(ctx.agency.id, f.picklist!)] as const)));
      issues.push(...settingProblems(object.fields, {
        value: (k) => { const f = object.fieldMap.get(k); return f?.custom ? custom[k] : columns[k] !== undefined ? columns[k] : existing?.[k]; }, changed: new Set(Object.keys(changes)), person: !options.system,
        today: todayIn(ctx.agency.timezone), dayOf: (moment) => dayIn(ctx.agency.timezone, new Date(moment)), labelOf: (f, v) => lists.get(f.key)?.find((o) => o.value === v)?.label ?? v,
      }));
      // A value with a start or an end date goes with records of those days. What a record already has stays.
      const at = def.dateField ? columns[def.dateField] ?? existing?.[def.dateField] : null; const day = at ? (typeof at === 'string' && at.length === 10 ? at : dayIn(ctx.agency.timezone, new Date(at as string | Date))) : todayIn(ctx.agency.timezone);
      for (const f of object.fields) if (f.picklist && changes[f.key]) {
        const had = [currentValue(f)].flat(); const chosen = [f.custom ? custom[f.key] : columns[f.key]].flat().filter((v) => v && !had.includes(v));
        const wrong = chosen.length ? (await picklistOptions(ctx.agency.id, f.picklist)).find((o) => chosen.includes(o.value) && !openOn(o, day)) : undefined;
        if (wrong) issues.push({ path: f.key, message: `${f.label}: “${wrong.label}” ${wrong.start_date && day < wrong.start_date ? `can be chosen from ${usDay(wrong.start_date)}` : `could be chosen until ${usDay(wrong.end_date!)}`}. Choose another option.` });
      }
    }
    const chosen = !options.system && !issues.length ? await ownMembers(ctx, object, columns, custom, issues, q) : [];
    if (columns.member_words !== undefined && assistantScope()) await (await import('../modules/assistant/quotes.js')).refuseSummaries(ctx.agency.id, columns.member_id ?? existing?.member_id, [{ label: object.fieldMap.get('member_words')?.label ?? 'Member’s words', text: columns.member_words }]);

    if (issues.length) {
      const error = new HttpError(400, 'invalid_input', issues.length === 1 ? issues[0]!.message : `Some fields need attention: ${issues.map((i) => i.message).join(' ')}`);
      (error as HttpError & { fields?: FieldIssue[] }).fields = issues;
      throw error;
    }

    for (const f of object.fields) if (f.sealed && f.key in columns) {
      if (columns[f.key] && !tagKeyReady()) throw badRequest(`${f.label} cannot be stored, because encryption is not set up on this server.`);
      if (f.sealed === true) columns[`${f.key}__match`] = columns[f.key] ? matchKey(ctx.agency.id, f.key, String(columns[f.key])) : null;
    }
    // An address that is confidential is stored encrypted as well, from the save that makes it so until the one that ends it.
    const own = object.fields.filter((f) => f.apart && !f.custom && isText(f)); const hidden = own.length > 0 && (await apartRows(ctx.agency.id, object, [{ ...existing, ...columns }])).size > 0; const was = own.length > 0 && existing !== null && (await apartRows(ctx.agency.id, object, [existing])).size > 0;
    if (existing && was !== hidden) for (const f of own) if (!(f.key in columns) && existing[f.key]) columns[f.key] = existing[f.key];
    const stored = (k: string) => { const f = object.fieldMap.get(k); return hidden && f && own.includes(f) ? sealedAs(ctx.agency.id, f, columns[k]) : jsonParam(ctx.agency.id, object, k, columns[k]); };
    const at = now();
    let saved: RecordRow;
    if (!existing) {
      if (def.numberPrefix) columns.number = await nextNumber(q, ctx.agency.id, def);
      const keys = Object.keys(columns);
      const params: unknown[] = [ctx.agency.id, JSON.stringify(custom), at, makerId(ctx)];
      const placeholders = keys.map((k) => { params.push(stored(k)); return `$${params.length}`; });
      const rows = await q<RecordRow>(
        `insert into ${table} (agency_id, custom, created_at, created_by, updated_at, updated_by${keys.map((k) => `, "${k}"`).join('')})
         values ($1, $2, $3, $4, $3, $4${placeholders.map((p) => `, ${p}`).join('')}) returning *`,
        params,
      );
      saved = rows[0]!;
    } else {
      const keys = Object.keys(columns);
      if (!keys.length && !customChanged) return { saved: existing, existing, changes: {}, changed: false };
      const params: unknown[] = [id, ctx.agency.id, at, makerId(ctx)];
      const sets = keys.map((k) => { params.push(stored(k)); return `"${k}" = $${params.length}`; });
      if (customChanged) { params.push(JSON.stringify(custom)); sets.push(`custom = $${params.length}`); }
      const rows = await q<RecordRow>(`update ${table} set updated_at = $3, updated_by = $4, ${sets.join(', ')} where id = $1 and agency_id = $2 returning *`, params);
      saved = rows[0]!;
    }

    const nameRows = await q<{ name: string | null }>(`select ${nameExpr(def, 't', true)} as name from ${table} t where t.id = $1`, [saved.id]);
    const label = nameRows[0]?.name ?? '';
    await audit(
      { agencyId: ctx.agency.id, userId: ctx.from ? null : ctx.user.id, userName: ctx.from ?? ctx.user.name, action: existing ? 'update' : 'create', object: key, recordId: saved.id, recordLabel: label, changes: existing ? changes : null, reason: options.reason, ip: ctx.ip, userAgent: ctx.userAgent },
      q,
    );
    for (const memberId of new Set(chosen)) await logChosen(ctx, memberId, key, saved.id, q);
    // A change of stage is also written to the record's timeline so the history reads as a story.
    if (existing && def.stageField && changes[def.stageField]) {
      const options_ = await picklistOptions(ctx.agency.id, object.fieldMap.get(def.stageField)!.picklist!);
      const name = (v: unknown) => options_.find((o) => o.value === v)?.label ?? String(v ?? 'none');
      await q(
        `insert into activity (agency_id, object, record_id, type, subject, meta, occurred_at, user_id, created_at, updated_at) values ($1,$2,$3,'stage_change',$4,$5,$6,$7,$6,$6)`,
        [ctx.agency.id, key, saved.id, `${object.fieldMap.get(def.stageField)!.label} changed from ${name(changes[def.stageField]!.from)} to ${name(changes[def.stageField]!.to)}`, JSON.stringify(changes[def.stageField]), at, ctx.from ? null : personId(ctx)],
      );
    }
    if (def.hooks?.afterSave && !options.skipHooks) await def.hooks.afterSave(hookCtx, saved, existing);
    if (options.checkOnly) throw new OnlyChecked(changes);
    return { saved, existing, changes, changed: true, newer };
  });

  // What was written about the record before it had this tag is closed with it: its files, activity and earlier changes.
  if (result.existing && result.changed && tags.length) await (await import('../modules/security/sensitive-records.js')).tagsFollow(ctx, key, result.saved, tags);
  const [record] = await present(ctx, object, [{ ...result.saved, _name: null }], options.system, true);
  const fresh = await getRecord(ctx, key, record!.id, { system: true });
  if (result.changed && !options.quiet) {
    const event: RecordEvent = { type: result.existing ? 'updated' : 'created', ctx, object: key, record: fresh, previous: result.existing, changes: result.changes };
    if (options.hold) options.hold.push({ ...event, settled: true }); else await emit(event);
  }
  // What the person who saved is told at once, shown by the form beside "saved".
  const note = checked?.after && result.changed ? await checked.after(result.saved) : null;
  if (typeof note === 'string') fresh._note = note;
  if (!options.system) for (const k of hiddenFields(ctx, whole)) { if (whole.fieldMap.get(k)?.custom) delete fresh[k]; else conceal(fresh, [k]); delete (fresh._labels as Record<string, string>)[k]; }
  if ('newer' in result && result.newer) fresh._merged = true;
  return fresh;
}

function jsonParam(agencyId: string, object: ResolvedObject, key: string, value: unknown): unknown {
  const field = object.fieldMap.get(key);
  if (field?.sealed) return sealedAs(agencyId, field, value);
  return field?.type === 'json' && value !== null ? JSON.stringify(value) : value;
}

export const createRecord = (ctx: Ctx, key: string, input: Record<string, unknown>, options: WriteOptions = {}) => save(ctx, key, null, input, options);
export const updateRecord = (ctx: Ctx, key: string, id: string, patch: Record<string, unknown>, options: WriteOptions = {}) => save(ctx, key, id, patch, options);

/** Runs a save with every rule, hook and permission and keeps nothing. Answers with what would change (nothing: the record already matches). */
export async function checkRecord(ctx: Ctx, key: string, id: string | null, input: Record<string, unknown>, options: WriteOptions = {}): Promise<Record<string, { from: unknown; to: unknown }>> {
  try { await save(ctx, key, id, input, { ...options, checkOnly: true, quiet: true }); return {}; } catch (error) { if (error instanceof OnlyChecked) return error.changes; throw error; }
}

/** What the save would say about the form of this one value: null when it is fine, or when this person cannot set the field. */
export async function fieldProblem(ctx: Ctx, key: string, path: string, value: unknown, id: string | null): Promise<string | null> {
  const object = fieldsFor(ctx, await resolveObject(ctx.agency.id, key), true); const field = object.fieldMap.get(path); if (!field || field.readOnly || field.sql || field.type === 'json' || !seesField(ctx, field, true)) return null;
  const issues: FieldIssue[] = []; const clean = await coerce(ctx, object, field, value ?? null, issues, undefined, query); if (issues.length) return issues[0]!.message;
  if (field.unique && clean !== null && clean !== undefined && clean !== '') { const dup = await query(`select 1 from ${tableOf(object.base)} t where t.agency_id = $1 and t.deleted_at is null and ${field.sealed ? `t."${field.key}__match"` : `${columnExpr(field)}::text`} = $2 and ($3::uuid is null or t.id <> $3::uuid) limit 1`, [ctx.agency.id, String(clean), id]); if (dup.length) return `${field.label}: another ${object.label.toLowerCase()} already has this value.`; }
  return null;
}

export async function deleteRecord(ctx: Ctx, key: string, id: string, options: WriteOptions & { /** Marked as entered in error (modules/clinical/entered-in-error.ts): also what is kept once signed, and the record says why. */ inError?: boolean } = {}): Promise<void> {
  const object = await resolveObject(ctx.agency.id, key);
  if (!options.system) { assertObjectPermission(ctx, object, 'delete'); if (object.base.neverDeleted && !options.inError) throw badRequest(object.base.neverDeleted); }
  const record = await getRecord(ctx, key, id, { system: options.system });
  // A legal hold keeps the member's records, whoever asks for the deletion.
  if (object.base.phi) await refuseHeld(ctx, key, record);
  if (object.base.hooks?.beforeDelete && !options.skipHooks && !options.inError) {
    const [raw] = await query<RecordRow>(`select * from ${tableOf(object.base)} where id = $1 and agency_id = $2`, [id, ctx.agency.id]);
    await object.base.hooks.beforeDelete({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, query, can: (permission) => ctx.can(permission) }, raw!);
  }
  await query(`update ${tableOf(object.base)} set deleted_at = $3, updated_at = $3, updated_by = $4 where id = $1 and agency_id = $2`, [id, ctx.agency.id, now(), ctx.user.id]);
  if (options.inError) await query(`update ${tableOf(object.base)} set error_at = $3, error_by_name = $4, error_reason = $5 where id = $1 and agency_id = $2`, [id, ctx.agency.id, now(), ctx.user.name, options.reason]);
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'delete', summary: options.inError ? 'Marked as entered in error' : undefined, object: key, recordId: id, recordLabel: String(record._name ?? ''), reason: options.reason, ip: ctx.ip, userAgent: ctx.userAgent });
  await emit({ type: 'deleted', ctx, object: key, record, previous: record, changes: {} });
}

/** Since when a deleted record can still be brought back: the agency's own period, or no limit. */
export function restorableSince(ctx: Ctx): Date | null {
  const days = (ctx.agency.settings.records as { restore_days?: number | null } | undefined)?.restore_days;
  return days ? new Date(now().getTime() - days * 86_400_000) : null;
}
export async function restoreRecord(ctx: Ctx, key: string, id: string): Promise<RecordRow> {
  const object = await resolveObject(ctx.agency.id, key);
  // Whoever deleted it can take that back for ten minutes; later an administrator restores it.
  if (!ctx.can('data.restore')) { const [own] = await query(`select 1 as ok from ${tableOf(object.base)} where id = $1 and agency_id = $2 and updated_by = $3 and deleted_at > $4`, [id, ctx.agency.id, ctx.user.id, new Date(now().getTime() - 10 * 60_000)]); if (!own) throw forbidden(); }
  const there = await getRecord(ctx, key, id, { deleted: true }); const since = restorableSince(ctx); // Only what this person may open.
  if (there.error_at) throw badRequest('A record marked as entered in error stays that way. Enter it again correctly.');
  const rows = await query(`update ${tableOf(object.base)} set deleted_at = null, updated_at = $3, updated_by = $4 where id = $1 and agency_id = $2 and deleted_at is not null and ($5::timestamptz is null or deleted_at >= $5) returning id`, [id, ctx.agency.id, now(), ctx.user.id, since]);
  if (!rows.length) throw since ? badRequest('This record can no longer be restored.') : notFound(object.label);
  const record = await getRecord(ctx, key, id, { system: true });
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'restore', object: key, recordId: id, recordLabel: String(record._name ?? ''), ip: ctx.ip, userAgent: ctx.userAgent });
  await emit({ type: 'restored', ctx, object: key, record, previous: null, changes: {} });
  return record;
}

export async function recordHistory(ctx: Ctx, key: string, id: string) {
  await getRecord(ctx, key, id, { inError: true });
  const lines = await withWords(ctx.agency.id, await query<{ changes: Record<string, unknown> | null; reason: string | null }>(
    `select id, at, user_id, user_name, action, summary, coalesce(sealed_changes, changes) as changes, reason from audit_log where agency_id = $1 and object = $2 and record_id = $3 and action not in ('view', 'refused') order by at desc limit 500`,
    [ctx.agency.id, key, id],
  ));
  // The reason typed for a change of a restricted record is kept with its words (db/tags.ts, seal_audit). Whoever got here may open them.
  const { readableChanges } = await import('./change-gate.js');
  return readableChanges(ctx, lines.map((l) => { const { _reason: said, ...changes } = l.changes ?? {}; return { ...l, reason: l.reason ?? (said as { to?: string } | undefined)?.to ?? null, changes: l.changes && changes }; }), () => ({ object: key, id }));
}
