// The translator's copy of a form: every text a reader sees beside its English, as a spreadsheet that comes back filled in, and the words of the
// buttons that the agency already has in that language. The product translates nothing itself: a named person does and another reads it.
// Precedent: the translation files of Qualtrics.
import { query } from '../../db/client.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest } from '../../lib/errors.js';
import { getRecord } from '../../platform/engine.js';
import { FORM_WORDS, languageName, languages, textsOf, tr, wordsNeeded, type FormDefinition, type Lang } from '../clinical/forms-eval.js';
import { readTable, writeXlsx } from '../exchange/table.js';

const HEAD = 'Do not change';
async function rowsOf(bytes: Buffer): Promise<string[][]> { const t = await readTable(bytes, 'translation.xlsx'); return [t.headers, ...t.rows]; }
export async function translationFile(ctx: Ctx, formId: string, lang: Lang): Promise<{ name: string; mime: string; bytes: Buffer }> {
  if (lang === 'en') throw badRequest('Choose the language to translate into.');
  const form = await getRecord(ctx, 'form_definition', formId); const def = form.draft as FormDefinition;
  const known = await knownWords(ctx, lang); const name = languageName(lang);
  const rows = [[HEAD, 'Where', 'English', name],
    ...textsOf(def).map((t) => [`text:${t.id}`, t.where, tr(t.value, 'en'), typeof t.value === 'string' ? '' : t.value[lang] ?? '']),
    // Spanish buttons and messages come with the product.
    ...(lang === 'es' ? [] : wordsNeeded(def).map((key) => [`word:${key}`, 'Button or message', FORM_WORDS[key]!.en, def.words?.[lang]?.[key] ?? known[key] ?? '']))];
  return { name: `${String(form.key)}-${lang}.xlsx`, mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', bytes: await writeXlsx([{ name, rows }]) };
}

/** What came back. A `{n}` that stands for a number has to stand in the translation too, or the message would lose it. */
export async function readTranslation(bytes: Buffer): Promise<{ lang: Lang; texts: Record<string, string>; words: Record<string, string>; dropped: string[] }> {
  const rows = await rowsOf(bytes);
  const head = rows[0] ?? []; const lang = languages.find((l) => l.code !== 'en' && l.name === String(head[3] ?? '').trim())?.code;
  if (String(head[0] ?? '').trim() !== HEAD || !lang) throw badRequest('This is not a translation file of a form. Download one here and fill in its last column.');
  const texts: Record<string, string> = {}; const words: Record<string, string> = {}; const dropped: string[] = [];
  for (const r of rows.slice(1)) {
    const id = String(r[0] ?? '').trim(); const value = String(r[3] ?? '').trim(); if (!id || !value) continue;
    if (id.startsWith('text:')) texts[id.slice(5)] = value.slice(0, 20_000);
    else if (id.startsWith('word:') && FORM_WORDS[id.slice(5)]) { const word = FORM_WORDS[id.slice(5)]!; if (word.en.includes('{n}') && !value.includes('{n}')) dropped.push(word.en); else words[id.slice(5)] = value.slice(0, 400); }
  }
  return { lang, texts, words, dropped };
}

/** Buttons and messages the agency's published forms already say in this language, the newest wording of each. */
export async function knownWords(ctx: Ctx, lang: Lang): Promise<Record<string, string>> {
  const rows = await query<{ words: Record<string, string> | null }>(`select v.definition->'words'->$2 as words from o_form_version v where v.agency_id = $1 and v.deleted_at is null and v.definition->'words' ? $2 order by v.published_at`, [ctx.agency.id, lang]);
  return Object.assign({}, ...rows.map((r) => r.words ?? {})) as Record<string, string>;
}
