// Other file layouts: a saved column map says which column of a file goes to which field of a
// record type (or the reverse), and how each value is converted on the way. This is how a new
// plan's own layout, or any other spreadsheet, is brought in or sent out without new code.
import type { Ctx } from '../../lib/context.js';
import { badRequest, HttpError } from '../../lib/errors.js';
import { agencyPicklists, createRecord, listRecords, resolveObject } from '../../platform/engine.js';
import type { FieldDef } from '../../platform/types.js';
import { readTable, writeCsv, writeXlsx, type Delimiter, type Table } from './table.js';

import { find, transformIn, transformOut, type MapColumn, type Mapping, type MappingOptions, type RowIssue } from './transforms.js';
export { transformIn, transformOut };
export type { MapColumn, Mapping, MappingOptions, RowIssue, Transform } from './transforms.js';

export interface DryRunRow { index: number; record: Record<string, unknown>; issues: RowIssue[] }
export interface DryRun { headers: string[]; unmappedHeaders: string[]; missingHeaders: string[]; rows: DryRunRow[]; total: number; ready: number; withProblems: number }

function checkField(field: FieldDef, value: string, picklists: Map<string, Set<string>>): string | null {
  if (!value) return null;
  if (field.type === 'picklist' && field.picklist && !picklists.get(field.picklist)?.has(value)) return `"${value}" is not one of the choices for ${field.label}. Add a translation table.`;
  if ((field.type === 'date') && !/^\d{4}-\d{2}-\d{2}$/.test(value)) return `"${value}" is not a date. Add a date conversion that says how the file writes dates.`;
  if ((field.type === 'number' || field.type === 'currency' || field.type === 'percent') && Number.isNaN(Number(value))) return `"${value}" is not a number.`;
  if (field.type === 'boolean' && !['true', 'false', '1', '0', 'yes', 'no', 'y', 'n'].includes(value.toLowerCase())) return `"${value}" is not yes or no. Add a translation table.`;
  return null;
}

/** Converts every row and reports what would not save, without saving anything. */
export async function dryRun(ctx: Ctx, mapping: Mapping, table: Table): Promise<DryRun> {
  const object = await resolveObject(ctx.agency.id, mapping.object);
  const fields = new Map(object.fields.map((f) => [f.key, f]));
  const picklists = new Map((await agencyPicklists(ctx.agency.id)).map((p: { key: string; options: Array<{ value: string }> }) => [p.key, new Set(p.options.map((o) => o.value))]));
  const columns = mapping.columns.filter((c) => c.field);
  for (const c of columns) if (!fields.has(c.field)) throw badRequest(`The column map sends “${c.header}” to a field that does not exist (${c.field}).`);
  const lower = table.headers.map((h) => h.trim().toLowerCase());
  const usesOnlyConstant = (c: MapColumn) => (c.transforms ?? []).some((t) => t.type === 'constant');
  const missingHeaders = columns.filter((c) => !usesOnlyConstant(c) && !lower.includes(c.header.trim().toLowerCase())).map((c) => c.header);
  const used = new Set(columns.flatMap((c) => [c.header, ...(c.transforms ?? []).flatMap((t) => (t.type === 'concat' ? t.headers : []))]).map((h) => h.trim().toLowerCase()));
  const unmappedHeaders = table.headers.filter((h) => h && !used.has(h.trim().toLowerCase()));
  const required = object.fields.filter((f) => f.required && f.default === undefined && f.type !== 'autonumber');
  const rows: DryRunRow[] = table.rows.map((cells, index) => {
    const source = Object.fromEntries(table.headers.map((h, i) => [h, cells[i] ?? '']));
    const record: Record<string, unknown> = {};
    const issues: RowIssue[] = [];
    for (const c of columns) {
      const field = fields.get(c.field)!;
      const result = transformIn(find(source, c.header) ?? '', [{ type: 'trim' }, ...(c.transforms ?? [])], source);
      if (result.error) { issues.push({ row: index, header: c.header, field: c.field, message: result.error }); continue; }
      const problem = checkField(field, result.value, picklists);
      if (problem) { issues.push({ row: index, header: c.header, field: c.field, message: problem }); continue; }
      if (result.value !== '') record[c.field] = field.type === 'boolean' ? ['true', '1', 'yes', 'y'].includes(result.value.toLowerCase()) : field.type === 'multipicklist' || field.type === 'tags' ? result.value.split(/[;,]/).map((v) => v.trim()).filter(Boolean) : result.value;
    }
    for (const f of required) if (record[f.key] === undefined && !issues.some((i) => i.field === f.key)) issues.push({ row: index, header: null, field: f.key, message: `${f.label} is required and the file gives no value for it.` });
    return { index, record, issues };
  });
  return { headers: table.headers, unmappedHeaders, missingHeaders, rows, total: rows.length, ready: rows.filter((r) => !r.issues.length).length, withProblems: rows.filter((r) => r.issues.length).length };
}

/** Saves the rows that passed the dry run. Each row is saved through the normal record rules, with the person's own permissions. */
export async function runImport(ctx: Ctx, mapping: Mapping, table: Table): Promise<{ created: number; failed: number; skipped: number; issues: RowIssue[]; ids: string[] }> {
  const preview = await dryRun(ctx, mapping, table);
  const issues: RowIssue[] = preview.rows.flatMap((r) => r.issues);
  const ids: string[] = [];
  let failed = 0;
  for (const row of preview.rows) {
    if (row.issues.length) continue;
    try { ids.push((await createRecord(ctx, mapping.object, row.record, { reason: 'Imported with a column map' })).id); } catch (error) {
      if (!(error instanceof HttpError)) throw error;
      failed += 1;
      issues.push({ row: row.index, header: null, field: null, message: error.message });
    }
  }
  return { created: ids.length, failed, skipped: preview.withProblems, issues, ids };
}

export async function readForMapping(buffer: Buffer, fileName: string, options: MappingOptions = {}): Promise<Table> {
  return readTable(buffer, fileName, { sheet: options.sheet ?? null, delimiter: options.delimiter });
}

/** Writes the records a person may see in the mapped layout. */
export async function runExport(ctx: Ctx, mapping: Mapping, limit = 10_000): Promise<{ buffer: Buffer; contentType: string; extension: string; rows: number }> {
  const object = await resolveObject(ctx.agency.id, mapping.object);
  const fields = new Map(object.fields.map((f) => [f.key, f]));
  const columns = mapping.columns.filter((c) => c.header);
  for (const c of columns) if (c.field && !fields.has(c.field) && !['id', 'created_at', 'updated_at'].includes(c.field)) throw badRequest(`The column map reads a field that does not exist (${c.field}).`);
  const { records } = await listRecords(ctx, mapping.object, { pageSize: limit });
  const text = (value: unknown): string => (value === null || value === undefined ? '' : value instanceof Date ? value.toISOString() : Array.isArray(value) ? value.join('; ') : typeof value === 'object' ? JSON.stringify(value) : String(value));
  const cells = [columns.map((c) => c.header), ...records.map((record) => columns.map((c) => {
    const field = fields.get(c.field);
    const raw = c.field ? text(record[c.field]) : '';
    return transformOut(field?.type === 'date' ? raw.slice(0, 10) : raw, c.transforms ?? []);
  }))];
  if (mapping.options?.format === 'xlsx') return { buffer: await writeXlsx([{ name: mapping.options.sheet || object.plural, rows: cells }]), contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', extension: 'xlsx', rows: records.length };
  return { buffer: writeCsv(cells, mapping.options?.delimiter ?? ','), contentType: 'text/csv; charset=utf-8', extension: 'csv', rows: records.length };
}
