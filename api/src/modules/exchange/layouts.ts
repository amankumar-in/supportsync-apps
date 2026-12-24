// New editions of DHCS's file layouts, and the value lists DHCS names without printing them (gender, race or ethnicity, language, the form
// of the Medi-Cal ID). An Operator loads both in the console; every agency's files are then checked against them. An edition is never
// overwritten: the next one stands beside it with the day from which it counts, and a file keeps the edition it was checked against.
// Precedent: the versioned specifications of an EDI validator (a guideline is loaded, compared, then put in use).
import { registerDdl } from '../../platform/ddl.js';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import { badRequest, conflict, notFound } from '../../lib/errors.js';
import { count } from '../../lib/words.js';
import { readTable, writeXlsx } from './table.js';
import { allFiles, codeLists, codesOf, columnsOf, fileSchema, FILE_NAMES, FIRST_EFFECTIVE, formats, loadedEditions, SCHEMA_VERSION, useLayouts, versionInForce, type CodeOption, type Column, type Edition, type FileKind, type FileSchema, type Requirement, type ValueList, type ValueListKey } from './schema.js';
import { parseCondition } from './validate.js';

registerDdl(
  `create table if not exists exchange_layout_edition (
     id uuid primary key default gen_random_uuid(), kind text not null, version text not null unique, edition text not null, source_title text not null, effective_on date not null,
     schema jsonb not null, code_lists jsonb not null default '{}', status text not null default 'staged' check (status in ('staged', 'active', 'retired')),
     added_by text not null, added_at timestamptz not null, activated_by text, activated_at timestamptz
   )`,
  `create table if not exists exchange_value_list (
     id uuid primary key default gen_random_uuid(), key text not null, source text not null, edition text not null, "values" jsonb not null default '[]', pattern text,
     current boolean not null default true, added_by text not null, added_at timestamptz not null
   )`,
  `create unique index if not exists exchange_value_list_current on exchange_value_list (key) where current`,
);

interface EditionRow { id: string; kind: FileKind; version: string; edition: string; source_title: string; effective_on: string; schema: FileSchema; code_lists: Record<string, CodeOption[]>; status: 'staged' | 'active' | 'retired'; added_by: string; added_at: string; activated_by: string | null; activated_at: string | null }
const EDITION = `id, kind, version, edition, source_title, to_char(effective_on, 'YYYY-MM-DD') as effective_on, schema, code_lists, status, added_by, added_at, activated_by, activated_at`;

let readAt = 0;
/** Reads the loaded editions and lists into memory. Another server may have loaded one, so it is asked again after a minute. */
export async function ensureLayouts(fresh = false): Promise<void> {
  if (!fresh && Date.now() - readAt < 60_000) return;
  const editions = await query<EditionRow>(`select ${EDITION} from exchange_layout_edition where status <> 'staged'`);
  const values = await query<ValueList>(`select key, source, edition, "values", pattern from exchange_value_list where current`);
  useLayouts(editions.map((e): Edition => ({ version: e.version, kind: e.kind, effectiveOn: e.effective_on, schema: e.schema, codeLists: e.code_lists, retired: e.status === 'retired' })), values);
  readAt = Date.now();
}

// ---------- an edition as a workbook ----------
const HEAD = ['Column ID', 'Table', 'Label', 'Requirement', 'Condition', 'Format', 'Code list', 'Page'];
const NEEDS: Requirement[] = ['Yes', 'Conditional', 'IfApplicable', 'Optional'];

/** The edition in force as a workbook to change and load again: one sheet of columns, one of codes. */
export async function editionWorkbook(kind: FileKind, version?: string | null): Promise<Buffer> {
  const cols = columnsOf(kind, version); const used = [...new Set(cols.map((c) => c.codes).filter((x): x is string => Boolean(x)))];
  return writeXlsx([
    { name: 'Columns', rows: [HEAD, ...cols.map((c) => [c.id, c.table, c.label, c.requirement, c.condition ?? '', c.format, c.codes ?? '', c.page === null ? '' : String(c.page)])] },
    { name: 'Codes', rows: [['Code list', 'Code', 'Meaning'], ...used.flatMap((l) => codesOf(l, kind, version).map((c) => [l, c.code, c.meaning]))] },
  ]);
}

export interface EditionInput { kind: FileKind; edition: string; sourceTitle: string; effectiveOn: string }
/** Reads the workbook and refuses what the product could not check by. */
export async function readEdition(input: EditionInput, data: Buffer, fileName: string): Promise<{ schema: FileSchema; codeLists: Record<string, CodeOption[]> }> {
  const columns = await readTable(data, fileName, { sheet: 'Columns' }); const codes = await readTable(data, fileName, { sheet: 'Codes' });
  if (HEAD.some((h, i) => columns.headers[i] !== h)) throw badRequest(`The sheet “Columns” must have these headers: ${HEAD.join(', ')}.`);
  if (columns.sheet !== 'Columns' || codes.sheet !== 'Codes') throw badRequest('The workbook needs a sheet “Columns” and a sheet “Codes”. Download the current edition and change that file.');
  const base = fileSchema(input.kind); const lists: Record<string, CodeOption[]> = {};
  for (const [i, [list, code, meaning]] of codes.rows.entries()) { if (!list || !code) throw badRequest(`Codes, row ${i + 2}: a code list and a code are needed.`); (lists[list] ??= []).push({ code, meaning: meaning || code }); }
  for (const [name, values] of Object.entries(lists)) if (new Set(values.map((v) => v.code)).size !== values.length) throw badRequest(`Codes: the list “${name}” has the same code twice.`);
  const known = formats(); const out: Column[] = []; const at = (i: number, text: string) => badRequest(`Columns, row ${i + 2}: ${text}`);
  for (const [i, r] of columns.rows.entries()) {
    const [id, table, label, need, condition, format, list, page] = r as [string, string, string, string, string, string, string, string];
    if (!id.startsWith(`${input.kind}.`)) throw at(i, `the column ID must start with ${input.kind}. A column that stays keeps its ID.`);
    if (!label) throw at(i, 'the label is missing.'); if (!NEEDS.includes(need as Requirement)) throw at(i, `the requirement must be one of ${NEEDS.join(', ')}.`);
    if (format !== 'code' && !known[format]) throw at(i, `the format “${format}” is not one the product can check.`); if (format === 'code' && !lists[list]?.length) throw at(i, `the code list “${list}” is not on the sheet “Codes”.`);
    if ((need === 'Conditional') !== Boolean(condition)) throw at(i, condition ? 'a condition is only for the requirement “Conditional”.' : 'the condition is missing.');
    if (page && !/^\d+$/.test(page)) throw at(i, 'the page must be a number.');
    out.push({ id, table, label, requirement: need as Requirement, condition: condition || null, format, codes: format === 'code' ? list : null, page: page ? Number(page) : null, source: base.columns[0]!.source });
  }
  if (!out.length) throw badRequest('The sheet “Columns” has no columns.');
  if (new Set(out.map((c) => c.id)).size !== out.length) throw badRequest('Columns: an ID is used twice.'); if (new Set(out.map((c) => c.label)).size !== out.length) throw badRequest('Columns: a label is used twice.');
  const labels = new Set(out.map((c) => c.label));
  for (const [i, c] of out.entries()) if (c.condition) { let clauses; try { clauses = parseCondition(c.condition); } catch { throw at(i, 'the condition cannot be read. Write it like “IF Referral Status = 5”.'); } for (const x of clauses) if (!labels.has(x.label)) throw at(i, `the condition names “${x.label}”, which is not a column.`); }
  // Without these a row could not be matched to a person, whatever else it holds.
  const person = base.columns.filter((c) => c.requirement === 'Yes' && /Client Index Number|Member (First|Last) Name|Member Date of Birth/.test(c.label)).filter((c) => !out.some((o) => o.id === c.id));
  if (person.length) throw badRequest(`These columns are missing, and rows are matched to members by them: ${person.map((c) => c.label).join(', ')}.`);
  return { schema: { ...base, edition: input.edition, sourceTitle: input.sourceTitle, columns: out }, codeLists: lists };
}

export interface EditionChanges { added: string[]; removed: string[]; changed: Array<{ label: string; what: string }>; codes: Array<{ list: string; added: string[]; removed: string[] }> }
/** What a new edition changes against the one before it, for the Operator who puts it in use. */
export function compareEditions(kind: FileKind, next: { schema: FileSchema; codeLists: Record<string, CodeOption[]> }, before: string | null): EditionChanges {
  const old = new Map(columnsOf(kind, before).map((c) => [c.id, c])); const fresh = new Map(next.schema.columns.map((c) => [c.id, c])); const changed: EditionChanges['changed'] = [];
  for (const c of fresh.values()) {
    const was = old.get(c.id); if (!was) continue; const say: string[] = [];
    if (was.label !== c.label) say.push(`renamed from “${was.label}”`); if (was.requirement !== c.requirement || was.condition !== c.condition) say.push(`requirement was ${was.requirement}${was.condition ? ` (${was.condition})` : ''}, now ${c.requirement}${c.condition ? ` (${c.condition})` : ''}`);
    if (was.format !== c.format || was.codes !== c.codes) say.push(`format was ${was.codes ?? was.format}, now ${c.codes ?? c.format}`); if (say.length) changed.push({ label: c.label, what: say.join('; ') });
  }
  const words = (list: CodeOption[]) => new Map(list.map((c) => [c.code, c.meaning]));
  const codes = Object.entries(next.codeLists).map(([list, values]) => { const a = words(codesOf(list, kind, before)); const b = words(values); return { list, added: [...b].filter(([c]) => !a.has(c)).map(([c, m]) => `${c} ${m}`), removed: [...a].filter(([c]) => !b.has(c)).map(([c, m]) => `${c} ${m}`) }; }).filter((x) => x.added.length || x.removed.length);
  return { added: [...fresh.values()].filter((c) => !old.has(c.id)).map((c) => c.label), removed: [...old.values()].filter((c) => !fresh.has(c.id)).map((c) => c.label), changed, codes };
}

export async function stageEdition(input: EditionInput, data: Buffer, fileName: string, by: string): Promise<{ id: string; changes: EditionChanges }> {
  const read = await readEdition(input, data, fileName); const version = `DHCS-${input.kind}-${input.edition.replace(/[^A-Za-z0-9.]+/g, '-').replace(/^-|-$/g, '')}`;
  if (fileSchema(input.kind).edition === input.edition || (await query(`select 1 from exchange_layout_edition where version = $1`, [version])).length) throw conflict(`The edition “${input.edition}” of this file is loaded already.`);
  if (input.effectiveOn <= FIRST_EFFECTIVE[input.kind]) throw badRequest('The new edition must start after the first one.');
  const [r] = await query<{ id: string }>(`insert into exchange_layout_edition (kind, version, edition, source_title, effective_on, schema, code_lists, added_by, added_at) values ($1, $2, $3, $4, $5, $6, $7, $8, $9) returning id`,
    [input.kind, version, input.edition, input.sourceTitle, input.effectiveOn, JSON.stringify(read.schema), JSON.stringify(read.codeLists), by, now()]);
  await ensureLayouts(); return { id: r!.id, changes: compareEditions(input.kind, read, versionInForce(input.kind, input.effectiveOn)) };
}
const one = async (id: string): Promise<EditionRow> => { const [r] = await query<EditionRow>(`select ${EDITION} from exchange_layout_edition where id = $1`, [id]); if (!r) throw notFound('Edition'); return r; };
export async function activateEdition(id: string, by: string): Promise<EditionRow> {
  const e = await one(id); if (e.status === 'active') throw conflict('This edition is in use already.');
  if ((await query(`select 1 from exchange_layout_edition where kind = $1 and effective_on = $2 and status = 'active'`, [e.kind, e.effective_on])).length) throw conflict('Another edition of this file starts on the same day. Take that one out of use first.');
  await query(`update exchange_layout_edition set status = 'active', activated_by = $2, activated_at = $3 where id = $1`, [id, by, now()]); await ensureLayouts(true); return one(id);
}
/** An edition loaded by mistake: gone while nobody used it, otherwise out of use and still readable for the files that name it. */
export async function retireEdition(id: string): Promise<EditionRow> {
  const e = await one(id); if (e.status === 'staged') await query(`delete from exchange_layout_edition where id = $1 and status = 'staged'`, [id]); else await query(`update exchange_layout_edition set status = 'retired' where id = $1`, [id]);
  await ensureLayouts(true); return e;
}

// ---------- value lists ----------
export const VALUE_LISTS: Record<ValueListKey, { name: string; kind: 'list' | 'pattern' }> = { gender: { name: 'Member gender codes', kind: 'list' }, race_ethnicity: { name: 'Race or ethnicity codes', kind: 'list' }, language: { name: 'Language codes', kind: 'list' }, cin: { name: 'Medi-Cal ID (CIN) form', kind: 'pattern' } };
export async function loadValueList(input: { key: ValueListKey; source: string; edition: string; text?: string | null; pattern?: string | null }, by: string): Promise<number> {
  let values: CodeOption[] = []; let pattern: string | null = null;
  if (VALUE_LISTS[input.key].kind === 'pattern') {
    pattern = input.pattern?.trim() || null; if (!pattern) throw badRequest('Enter the form of the ID.'); if (pattern.length > 120 || /\([^)]*[+*][^)]*\)[+*{]/.test(pattern)) throw badRequest('Use a simple form, for example ^\\d{8}[A-Z]$.');
    try { new RegExp(pattern); } catch { throw badRequest('This form cannot be read. Example: ^\\d{8}[A-Z]$'); } if (!/^\^.*\$$/.test(pattern)) throw badRequest('Start the form with ^ and end it with $, so that the whole ID is checked.');
  } else {
    values = (input.text ?? '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((l) => { const m = /^([^\s,;\t|]+)[\s,;\t|]+(.+)$/.exec(l); if (!m) throw badRequest(`Write one code and its meaning per line. This line has only one of them: “${l.slice(0, 60)}”.`); return { code: m[1]!, meaning: m[2]!.trim() }; });
    if (!values.length) throw badRequest('Enter the codes, one per line.'); const twice = values.find((v, i) => values.findIndex((x) => x.code === v.code) !== i); if (twice) throw badRequest(`The code ${twice.code} is there twice.`);
  }
  await query(`update exchange_value_list set current = false where key = $1 and current`, [input.key]);
  await query(`insert into exchange_value_list (key, source, edition, "values", pattern, added_by, added_at) values ($1, $2, $3, $4, $5, $6, $7)`, [input.key, input.source, input.edition, JSON.stringify(values), pattern, by, now()]);
  await ensureLayouts(true); return values.length;
}
export async function dropValueList(key: ValueListKey): Promise<void> { await query(`update exchange_value_list set current = false where key = $1 and current`, [key]); await ensureLayouts(true); }

/** Everything the console page shows. */
export async function layoutsForConsole(today: string) {
  await ensureLayouts(true);
  const rows = await query<EditionRow>(`select ${EDITION} from exchange_layout_edition order by effective_on desc`); const usedBy = new Map((await query<{ v: string; n: number }>(`select schema_version as v, count(*)::int as n from o_exchange_file where deleted_at is null group by 1`)).map((r) => [r.v, r.n]));
  const lists = await query<ValueList & { added_by: string; added_at: string; current: boolean; id: string }>(`select id, key, source, edition, "values", pattern, current, added_by, added_at from exchange_value_list order by added_at desc`);
  return {
    files: allFiles().map((f) => ({
      kind: f.id, name: FILE_NAMES[f.id].name, inForce: versionInForce(f.id, today),
      editions: [
        ...rows.filter((r) => r.kind === f.id).map((r) => ({ id: r.id, version: r.version, edition: r.edition, source: r.source_title, effectiveOn: r.effective_on, status: r.status, columns: r.schema.columns.length, addedBy: r.added_by, addedAt: r.added_at, activatedBy: r.activated_by, activatedAt: r.activated_at, files: usedBy.get(r.version) ?? 0,
          changes: compareEditions(f.id, { schema: r.schema, codeLists: r.code_lists }, loadedEditions().filter((e) => e.kind === f.id && !e.retired && e.effectiveOn < r.effective_on).at(-1)?.version ?? null) })),
        { id: null, version: SCHEMA_VERSION, edition: f.edition, source: f.sourceTitle, effectiveOn: FIRST_EFFECTIVE[f.id], status: 'active' as const, columns: f.columns.length, addedBy: null, addedAt: null, activatedBy: null, activatedAt: null, files: usedBy.get(SCHEMA_VERSION) ?? 0, changes: null },
      ],
    })),
    lists: (Object.keys(VALUE_LISTS) as ValueListKey[]).map((key) => ({ key, ...VALUE_LISTS[key], current: lists.find((l) => l.key === key && l.current) ?? null, earlier: lists.filter((l) => l.key === key && !l.current).length })),
    codeLists: Object.keys(codeLists()).length,
  };
}
export const editionSummary = (c: EditionChanges): string => [c.added.length && count(c.added.length, 'new column'), c.removed.length && `${count(c.removed.length, 'column')} gone`, c.changed.length && count(c.changed.length, 'changed column'), c.codes.length && count(c.codes.length, 'changed code list')].filter(Boolean).join(', ') || 'No differences';
