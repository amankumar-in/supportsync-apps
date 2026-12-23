// The template gallery, questions and sections kept once and pulled into forms, and forms brought in from a spreadsheet of questions or from a
// PDF's own fillable boxes. What is brought in is a proposal in the builder; a person accepts it. Precedent: Jotform templates, REDCap's data dictionary.
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import { assertCan, type Ctx } from '../../lib/context.js';
import { badRequest, notFound } from '../../lib/errors.js';
import { fieldError } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { getRecord } from '../../platform/engine.js';
import { checkDefinition, fieldTypes, tr, type FormDefinition, type FormField, type FormFieldType, type FormSection } from '../clinical/forms-eval.js';
import { readTable, writeXlsx } from '../exchange/table.js';
import { toCsv } from '../workforce/service.js';
import { inspectForm } from '../documents/pdf.js';
import { getDocument } from '../documents/files.js';
import { readBlob } from '../documents/storage.js';

export type BlockKind = 'field' | 'section' | 'form';
export interface Block { id: string; name: string; kind: BlockKind; content: unknown; revision: number; updated_at: Date }

export async function listBlocks(ctx: Ctx, kind?: BlockKind): Promise<{ blocks: Block[] }> {
  assertCan(ctx, 'form_definition.view');
  return { blocks: await query<Block>(`select id, name, kind, content, revision, updated_at from form_block where agency_id = $1 and deleted_at is null and ($2::text is null or kind = $2) order by name`, [ctx.agency.id, kind ?? null]) };
}

/** Saves a question, a section or a whole form for reuse. Saving over one raises its revision, which forms that use it can pull in. */
export async function saveBlock(ctx: Ctx, input: { id?: string; name: string; kind: BlockKind; content: unknown }): Promise<Block> {
  assertCan(ctx, 'forms.build');
  if (!input.name.trim()) throw fieldError('name', 'Name is required.');
  const content = input.content as FormDefinition & FormSection & FormField;
  const ok = input.kind === 'form' ? checkDefinition(content).length === 0 : input.kind === 'section' ? Array.isArray(content.fields) : (fieldTypes as readonly string[]).includes(content.type);
  if (!ok) throw badRequest('This cannot be saved to the library. Check the form for problems first.');
  const at = now();
  const [row] = input.id
    ? await query<Block>(`update form_block set name = $3, content = $4, revision = revision + 1, updated_at = $5, updated_by = $6 where agency_id = $1 and id = $2 and kind = $7 and deleted_at is null returning id, name, kind, content, revision, updated_at`, [ctx.agency.id, input.id, input.name.trim(), JSON.stringify(content), at, ctx.user.id, input.kind])
    : await query<Block>(`insert into form_block (agency_id, name, kind, content, updated_at, updated_by) values ($1,$2,$3,$4,$5,$6) returning id, name, kind, content, revision, updated_at`, [ctx.agency.id, input.name.trim(), input.kind, JSON.stringify(content), at, ctx.user.id]);
  if (!row) throw notFound('Library item');
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: input.id ? 'update' : 'create', object: 'form_definition', recordId: row.id, recordLabel: row.name, summary: `Saved a ${input.kind} to the form library`, ip: ctx.ip, userAgent: ctx.userAgent });
  return row;
}
export async function removeBlock(ctx: Ctx, id: string) {
  assertCan(ctx, 'forms.build');
  const [row] = await query<{ name: string }>(`update form_block set deleted_at = $3 where agency_id = $1 and id = $2 and deleted_at is null returning name`, [ctx.agency.id, id, now()]);
  if (!row) throw notFound('Library item');
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'delete', object: 'form_definition', recordId: id, recordLabel: row.name, summary: 'Removed from the form library', ip: ctx.ip, userAgent: ctx.userAgent });
  return { removed: true };
}

// ---------- Data dictionary ----------
const HEADERS = ['page', 'section', 'key', 'label', 'label_es', 'type', 'choices', 'required', 'help'];
const toKey = (text: string, taken: Set<string>) => {
  let base = text.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '_').replace(/^[^a-z]+/, '').replace(/_+$/, '').slice(0, 40) || 'question';
  let key = base; for (let i = 2; taken.has(key); i++) key = `${base}_${i}`;
  taken.add(key); return key;
};

export function dictionaryRows(def: FormDefinition): string[][] {
  return [HEADERS, ...def.pages.flatMap((p) => p.sections.flatMap((s) => s.fields.map((f) => [tr(p.title), tr(s.title), f.key, tr(f.label), typeof f.label === 'string' ? '' : f.label.es ?? '', f.type, (f.options ?? []).map((o) => `${o.value}=${tr(o.label)}`).join(' | '), f.required ? 'yes' : '', tr(f.help)])))];
}
export async function exportDictionary(ctx: Ctx, formId: string, format: 'csv' | 'xlsx'): Promise<{ name: string; mime: string; bytes: Buffer }> {
  const form = await getRecord(ctx, 'form_definition', formId);
  const rows = dictionaryRows(form.draft as FormDefinition);
  const name = `${String(form.key)}-questions.${format}`;
  return format === 'csv' ? { name, mime: 'text/csv; charset=utf-8', bytes: Buffer.from(`\uFEFF${toCsv(rows)}`) } : { name, mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', bytes: await writeXlsx([{ name: 'Questions', rows }]) };
}

/** Pages built from a spreadsheet of questions, one row each. Every problem names its row. */
export function pagesFromDictionary(rows: string[][]): FormDefinition['pages'] {
  const head = (rows[0] ?? []).map((h) => h.trim().toLowerCase());
  const at = (name: string) => head.indexOf(name);
  if (at('label') < 0 || at('type') < 0) throw badRequest('The first row needs the columns "label" and "type".');
  const taken = new Set<string>(); const pages: FormDefinition['pages'] = [];
  rows.slice(1).forEach((r, i) => {
    const cell = (name: string) => (at(name) < 0 ? '' : String(r[at(name)] ?? '').trim());
    if (!r.some((c) => String(c ?? '').trim())) return;
    const type = cell('type').toLowerCase().replace(/ /g, '_') as FormFieldType;
    if (!(fieldTypes as readonly string[]).includes(type)) throw badRequest(`Row ${i + 2}: "${cell('type')}" is not a question type.`);
    if (!cell('label') && type !== 'divider') throw badRequest(`Row ${i + 2}: label is required.`);
    const pageTitle = cell('page') || 'Page 1'; const sectionTitle = cell('section');
    let page = pages.find((p) => p.title === pageTitle);
    if (!page) pages.push((page = { key: `page_${pages.length + 1}`, title: pageTitle, sections: [] }));
    let section = page.sections.find((s) => (s.title ?? '') === sectionTitle);
    if (!section) page.sections.push((section = { key: `section_${pages.length}_${page.sections.length + 1}`, ...(sectionTitle ? { title: sectionTitle } : {}), fields: [] }));
    const given = cell('key');
    if (given && taken.has(given)) throw badRequest(`Row ${i + 2}: the key "${given}" is used twice.`);
    if (given) taken.add(given);
    const choices = cell('choices') ? cell('choices').split('|').map((c) => c.trim()).filter(Boolean).map((c) => { const eq = c.indexOf('='); return eq > 0 ? { value: c.slice(0, eq).trim(), label: c.slice(eq + 1).trim() } : { value: c, label: c }; }) : undefined;
    const es = cell('label_es');
    section.fields.push({
      key: given || toKey(cell('label') || type, taken), type, label: es ? { en: cell('label'), es } : cell('label'), ...(choices ? { options: choices } : {}),
      ...(/^(y|yes|true|1)$/i.test(cell('required')) ? { required: true } : {}), ...(cell('help') ? { help: cell('help') } : {}),
      ...(type === 'scale' || type === 'slider' ? { scale: { min: 0, max: 10 } } : type === 'rating' ? { scale: { min: 1, max: 5 } } : {}),
    });
  });
  if (!pages.length) throw badRequest('The file has no questions.');
  return pages;
}
export async function readDictionary(data: Buffer, fileName: string): Promise<{ pages: FormDefinition['pages'] }> {
  const table = await readTable(data, fileName);
  return { pages: pagesFromDictionary([table.headers, ...table.rows]) };
}

/** The fillable boxes of a PDF as proposed questions, each remembering its box so that answers can be written back into the PDF. */
export async function proposeFromPdf(ctx: Ctx, documentId: string): Promise<{ proposals: Array<{ control: string; field: FormField }> }> {
  assertCan(ctx, 'forms.build');
  const doc = await getDocument(ctx, documentId);
  if (doc.mime !== 'application/pdf') throw badRequest('Choose a PDF.');
  const controls = await inspectForm(await readBlob(ctx.agency.id, doc.sha256));
  const taken = new Set<string>();
  const words = (name: string) => { const last = name.split('.').at(-1)!.replace(/\[\d+\]/g, '').replace(/[_-]+/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').trim(); return last ? last[0]!.toUpperCase() + last.slice(1) : name; };
  const proposals = controls.filter((c) => !c.readOnly && c.type !== 'button' && c.type !== 'other').map((c) => {
    const type: FormFieldType = c.type === 'checkbox' ? 'yes_no' : c.type === 'radio' ? 'single_choice' : c.type === 'dropdown' || c.type === 'list' ? 'dropdown' : c.type === 'signature' ? 'signature' : 'short_text';
    return { control: c.name, field: { key: toKey(words(c.name), taken), type, label: words(c.name), ...(c.options?.length ? { options: c.options.map((o) => ({ value: o, label: o })) } : {}) } as FormField };
  });
  if (!proposals.length) throw badRequest('This PDF has no fillable boxes. Place your questions on its pages instead.');
  return { proposals };
}
