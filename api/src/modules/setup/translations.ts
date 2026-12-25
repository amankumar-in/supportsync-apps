// The agency's own words in other languages (CUST-067): the names, labels, help texts and values it made its own, one translation per language. What has none, or was changed in English since, is shown in English and stands in the list to translate.
// They reach the member website and the letters written in that language. Precedent: Salesforce Translation Workbench (translate, "out of date" marks, one list of what is missing).
import { z } from 'zod';
import { query, transaction } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, conflict, needs } from '../../lib/errors.js';
import { defineAction } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { registerDdl } from '../../platform/ddl.js';
import { agencyObjects, agencyPicklists, picklistOptions } from '../../platform/engine.js';
import { getPicklist } from '../../platform/registry.js';
import { NOTE_KINDS } from '../portal/note-kinds.js';
import { recordSetupChange, registerSetupItem, type SetupSource, type SetupState } from '../../platform/setup-history.js';
import type { PicklistOption } from '../../platform/types.js';

registerDdl(`create table if not exists setup_translation (
  agency_id uuid not null references agency(id) on delete cascade, language text not null, item text not null, text text not null, source text not null,
  updated_by text, updated_at timestamptz not null, primary key (agency_id, language, item))`);

/** Lists whose values a member reads on the member website. Their standard values are offered for translation too. */
const MEMBER_LISTS = new Set(['language', 'med_route', 'note_type', 'pronouns', 'relationship']);
/** Standard values that the member website already says in Spanish by itself. */
const BUILT_IN = new Set(['language', 'med_route', 'pronouns', 'relationship']);
const ENGLISH = 'english';
/** The Spanish that comes with the product, for a standard value that still has its standard English. */
const shipped = (list: string, value: string, label: string, language: string): string | undefined => (language === 'spanish' && list === 'note_type' && NOTE_KINDS.en[value] === label ? NOTE_KINDS.es[value] : undefined);

interface Line { item: string; kind: 'name' | 'label' | 'help' | 'value'; place: string; english: string; members: boolean }
/** Everything the agency can translate: what it wrote itself, and the standard values that members read. */
async function lines(ctx: Ctx): Promise<Line[]> {
  const [objects, lists, words] = await Promise.all([agencyObjects(ctx.agency.id), agencyPicklists(ctx.agency.id), query<{ settings: { words?: { care_manager?: { one: string; many: string } | null } } }>(`select jsonb_build_object('words', settings -> 'words') as settings from agency where id = $1`, [ctx.agency.id])]); const out: Line[] = [];
  const named = words[0]?.settings.words?.care_manager; if (named) out.push({ item: 'noun:care_manager:one', kind: 'name', place: 'Names', english: named.one, members: false }, { item: 'noun:care_manager:many', kind: 'name', place: 'Names', english: named.many, members: false });
  for (const o of objects) {
    if (o.label !== o.base.label) out.push({ item: `type:${o.key}:one`, kind: 'name', place: 'Names', english: o.label, members: false }); if (o.plural !== o.base.plural) out.push({ item: `type:${o.key}:many`, kind: 'name', place: 'Names', english: o.plural, members: false });
    for (const f of o.fields) {
      const base = o.base.fields.find((b) => b.key === f.key); const own = f.custom || !base;
      if (own || f.label !== base.label) out.push({ item: `field:${o.key}.${f.key}:label`, kind: 'label', place: o.plural, english: f.label, members: false });
      if (f.help && (own || f.help !== base.help)) out.push({ item: `field:${o.key}.${f.key}:help`, kind: 'help', place: `${o.plural}: ${f.label}`, english: f.help, members: false });
    }
  }
  for (const l of lists) { const standard = getPicklist(l.key)?.options ?? []; const members = MEMBER_LISTS.has(l.key); for (const v of l.options) {
    if (v.active === false && !v.dated) continue; const same = standard.find((b) => b.value === v.value)?.label === v.label; if (same && (!members || BUILT_IN.has(l.key))) continue; out.push({ item: `value:${l.key}:${v.value}`, kind: 'value', place: l.label, english: v.label, members });
  } }
  return out;
}

interface Row { item: string; text: string; source: string; by: string | null; updated_at: string }
const rowsOf = (agencyId: string, language: string) => query<Row>(`select t.item, t.text, t.source, u.name as by, t.updated_at from setup_translation t left join "user" u on u.id = t.updated_by where t.agency_id = $1 and t.language = $2`, [agencyId, language]);
/** The languages the agency translates into. Spanish is there from the start, because the member website speaks it. */
const languagesOf = async (agencyId: string): Promise<string[]> => { const [a] = await query<{ on: string[] | null }>(`select settings -> 'languages' as on from agency where id = $1`, [agencyId]); return Array.isArray(a?.on) ? a.on : ['spanish']; };
const choicesOf = async (ctx: Ctx) => (await picklistOptions(ctx.agency.id, 'language')).filter((o) => o.active !== false && o.value !== ENGLISH);
const stateOf = (l: Line, r?: Row) => (!r ? 'missing' as const : r.source === l.english ? 'done' as const : 'changed' as const);

/** The values of a list in the reader's language. One without a translation of its present wording stays English; `own` marks the others, so that a page does not put its built-in word over them. */
export async function optionsIn(agencyId: string, list: string, language: string): Promise<Array<PicklistOption & { own?: boolean }>> {
  const options = await picklistOptions(agencyId, list); if (language === ENGLISH) return options;
  const said = new Map((await query<Row>(`select item, text, source from setup_translation where agency_id = $1 and language = $2 and starts_with(item, $3)`, [agencyId, language, `value:${list}:`])).map((r) => [r.item, r]));
  return options.map((o) => { const r = said.get(`value:${list}:${o.value}`); const text = r && r.source === o.label ? r.text : shipped(list, o.value, o.label, language); return text ? { ...o, label: text, own: true } : o; });
}
/** The same for many lists at once: the labels of a letter. */
export async function labelsIn(agencyId: string, language: string): Promise<Map<string, { text: string; source: string }>> {
  if (language === ENGLISH) return new Map();
  const own = new Map((await query<Row>(`select item, text, source from setup_translation where agency_id = $1 and language = $2 and starts_with(item, 'value:')`, [agencyId, language])).map((r) => [r.item.slice(6), r]));
  for (const o of await picklistOptions(agencyId, 'note_type')) { const text = shipped('note_type', o.value, o.label, language); const key = `note_type:${o.value}`; if (text && own.get(key)?.source !== o.label) own.set(key, { item: `value:${key}`, text, source: o.label, by: null, updated_at: '' }); }
  return own;
}
/** The key of the language a template is written in. Templates name it in words ("Spanish"). */
export async function languageKey(agencyId: string, said: string | null | undefined): Promise<string> {
  const word = String(said ?? '').trim().toLowerCase(); if (!word || word === ENGLISH) return ENGLISH; return (await picklistOptions(agencyId, 'language')).find((o) => o.value.toLowerCase() === word || o.label.toLowerCase() === word)?.value ?? ENGLISH;
}
export const screenLanguage = (lang: string | null | undefined): string => (lang === 'es' ? 'spanish' : ENGLISH);

async function put(ctx: Ctx, language: string, texts: Record<string, string | null>, how: { source: SetupSource; note?: string | null }): Promise<number> {
  const english = new Map((await lines(ctx)).map((l) => [l.item, l.english])); const label = (await picklistOptions(ctx.agency.id, 'language')).find((o) => o.value === language)?.label ?? language; let changed = 0;
  await transaction(async (q) => {
    await q(`select 1 from agency where id = $1 for update`, [ctx.agency.id]); const had = new Map((await q<Row>(`select item, text, source from setup_translation where agency_id = $1 and language = $2`, [ctx.agency.id, language])).map((r) => [r.item, r])); const before: Record<string, unknown> = {}; const after: Record<string, unknown> = {};
    for (const [item, raw] of Object.entries(texts)) {
      const text = raw?.trim() || null; const was = had.get(item); const source = english.get(item); if (text && source === undefined) continue; if ((was?.text ?? null) === text && (!text || was?.source === source)) continue;
      if (text) await q(`insert into setup_translation (agency_id, language, item, text, source, updated_by, updated_at) values ($1,$2,$3,$4,$5,$6,$7) on conflict (agency_id, language, item) do update set text = excluded.text, source = excluded.source, updated_by = excluded.updated_by, updated_at = excluded.updated_at`, [ctx.agency.id, language, item, text, source, ctx.user.id, now()]);
      else await q(`delete from setup_translation where agency_id = $1 and language = $2 and item = $3`, [ctx.agency.id, language, item]);
      before[item] = was?.text ?? null; after[item] = text; changed += 1;
    }
    if (changed) await recordSetupChange(ctx, { kind: 'translation', item: language, label, before: before as SetupState, after: after as SetupState, ...how }, q);
  });
  if (changed) await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'setup', object: 'setup_change', summary: `Changed translations: ${label}`, ip: ctx.ip });
  return changed;
}
registerSetupItem({ kind: 'translation', label: 'Translations', permission: 'setup.customize', read: async (ctx, language) => Object.fromEntries((await rowsOf(ctx.agency.id, language)).map((r) => [r.item, r.text])) as SetupState, apply: async (ctx, language, state, how) => { await put(ctx, language, (state ?? {}) as Record<string, string | null>, how); } });
/** What an item is called in the setup history. */
export async function translationNames(ctx: Ctx): Promise<Map<string, string>> { return new Map((await lines(ctx)).map((l) => [l.item, l.kind === 'help' ? `${l.place} (help text)` : `${l.place}: ${l.english}`])); }

const language = z.string().min(2).max(60).describe('The language, by its key in the picklist of languages, such as spanish.');
defineAction({
  name: 'list_translations', title: 'View translations of the agency’s own words', effect: 'read', permission: ['setup.customize'], description: 'The names, labels, help texts and values that the agency made its own, with their translation into one language, and what still needs one.',
  input: z.object({ language: z.string().min(2).max(60).optional().describe('The language to show, by its key in the picklist of languages. Without it the first one is shown.') }),
  run: async (ctx, i) => {
    const [on, choices, all] = await Promise.all([languagesOf(ctx.agency.id), choicesOf(ctx), lines(ctx)]);
    const counted = await Promise.all(on.map(async (l) => { const rows = new Map((await rowsOf(ctx.agency.id, l)).map((r) => [r.item, r]));
      for (const x of all) { const [kind, list = '', value = ''] = x.item.split(':'); const text = kind === 'value' ? shipped(list, value, x.english, l) : undefined; if (text && !rows.has(x.item)) rows.set(x.item, { item: x.item, text, source: x.english, by: null, updated_at: '' }); }
      return { value: l, label: choices.find((c) => c.value === l)?.label ?? l, missing: all.filter((x) => stateOf(x, rows.get(x.item)) !== 'done').length, rows }; }));
    const shown = counted.find((c) => c.value === (i.language ?? on[0]));
    // A visit type of the agency's own has no Spanish until somebody writes it on the type: the member website then shows the English name.
    const [types] = shown?.value === 'spanish' ? await query<{ n: number }>(`select count(*)::int as n from o_appointment_type where agency_id = $1 and deleted_at is null and status = 'active' and coalesce(btrim(name_es), '') = ''`, [ctx.agency.id]) : [];
    return { unnamed: types?.n ?? 0, languages: counted.map(({ rows: _, ...c }) => c), choices: choices.filter((c) => !on.includes(c.value)).map((c) => ({ value: c.value, label: c.label })), language: shown?.value ?? null,
      lines: shown ? all.map((l) => { const r = shown.rows.get(l.item); return { ...l, text: r?.text ?? null, state: stateOf(l, r), was: r && r.source !== l.english ? r.source : null, by: r?.by ?? null, at: r?.updated_at || null }; }) : [] };
  },
});
defineAction({
  name: 'save_translations', title: 'Save translations', effect: 'change', permission: ['setup.customize'], description: 'Saves translations of the agency’s own names, labels, help texts and values into one language. An empty text takes the translation away, and English is shown.',
  input: z.object({ language, texts: z.record(z.string().max(200), z.string().max(2000).nullable()).describe('The translations by item, as list_translations names them.') }),
  run: async (ctx, i) => { if (!(await languagesOf(ctx.agency.id)).includes(i.language)) throw needs('Add this language first.', { to: '/setup/languages', label: 'Open Languages', may: 'setup.customize' }); const changed = await put(ctx, i.language, i.texts, { source: 'change' }); if (!changed) throw conflict('Nothing to save. The words may have changed in the meantime.'); return { changed }; },
});
defineAction({
  name: 'choose_translation_language', title: 'Add or remove a language', effect: 'change', permission: ['setup.customize'], description: 'Adds a language that the agency translates its own words into, or takes one off the list. Translations that were made stay on file.',
  input: z.object({ language, on: z.boolean().describe('True adds the language, false takes it off the list.') }),
  run: async (ctx, i) => {
    const choice = (await choicesOf(ctx)).find((c) => c.value === i.language); if (!choice) throw badRequest('Choose a language from the picklist of languages.'); const was = await languagesOf(ctx.agency.id); const next = i.on ? [...new Set([...was, i.language])] : was.filter((l) => l !== i.language);
    await query(`update agency set settings = settings || jsonb_build_object('languages', $2::jsonb), updated_at = $3 where id = $1`, [ctx.agency.id, JSON.stringify(next), now()]);
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'setup', object: 'setup_change', summary: `${i.on ? 'Added' : 'Removed'} the language ${choice.label}`, ip: ctx.ip }); return { languages: next };
  },
});
