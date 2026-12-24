// Turns a report result into files: CSV, Excel (xlsx) and PDF. A "report pack" is several reports
// in one PDF behind a cover page.
import { taggedKit } from '../../lib/tagged-kit.js';
import { now } from '../../lib/clock.js';
import { count } from '../../lib/words.js';
import ExcelJS from 'exceljs';
import { PDFDocument as PdfFile } from 'pdf-lib';
import { keepTags, saveTagged, type Tags } from '../../lib/tagged-pdf.js';
import { badRequest } from '../../lib/errors.js';
import type { ResolvedObject } from '../../platform/engine.js';
import type { FieldDef, PicklistOption } from '../../platform/types.js';
import { NOT_SHOWN } from './suppress.js';
import type { GridCell, MeasureMeta, ReportDefinition, ReportFilter, ReportResult, ValueFormat } from './types.js';

/** Stands in every file that holds rows about members. */
export const PHI_NOTE = 'Contains protected health information. Keep and send it only as your agency’s privacy policy allows.';

export type ExportFormat = 'csv' | 'xlsx' | 'pdf';
export const CONTENT_TYPES: Record<ExportFormat, string> = {
  csv: 'text/csv; charset=utf-8',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pdf: 'application/pdf',
};

/** "Dec 22, 2026", or "Dec 2026" when only the month is known. */
export const dateWords = (value: string) => { const m = /^(\d{4})-(\d{2})(?:-(\d{2}))?/.exec(value); if (!m) return value; return new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3] ?? 1))).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', year: 'numeric', ...(m[3] ? { day: 'numeric' } : {}) }); };

export function formatValue(value: number | string | boolean | null | undefined, format: ValueFormat | undefined, decimals = 0): string {
  if (value === null || value === undefined || value === '') return '';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value !== 'number') return format === 'date' ? dateWords(value) : String(value);
  switch (format) {
    case 'currency': return value.toLocaleString('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: decimals, maximumFractionDigits: decimals });
    case 'percent': return `${value.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals })}%`;
    case 'days': return `${value.toLocaleString('en-US', { maximumFractionDigits: decimals })} ${Math.abs(value) === 1 ? 'day' : 'days'}`;
    default: return value.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: Math.max(decimals, 0) });
  }
}

/** A number that is left out, whole cell or one measure of it. */
const isHidden = (cell: GridCell | undefined, measure: number) => Boolean(cell?.s || cell?.h?.includes(measure));

export interface FlatTable {
  header: string[];
  /** Raw values (numbers stay numbers) and what kind of row each is. */
  rows: Array<{ cells: Array<string | number | null>; kind: 'group' | 'leaf' | 'total' }>;
  formats: Array<{ format: ValueFormat | 'datetime'; decimals: number } | null>;
}

/** The grouped part of a report as one flat table: a column per row group, then a column per column group and measure. */
export function summaryTable(result: ReportResult, def: Pick<ReportDefinition, 'showSubtotals' | 'showTotals'>): FlatTable {
  const R = result.rowGroups.length;
  const header: string[] = result.rowGroups.length ? result.rowGroups.map((g) => g.label) : [''];
  const formats: FlatTable['formats'] = header.map(() => null);
  const slots: Array<{ column: string; measure: number }> = [];
  for (const column of result.columns) {
    result.measures.forEach((measure, m) => {
      header.push(column.labels.length ? `${column.labels.join(' › ')}${result.measures.length > 1 || !column.labels.length ? ` · ${measure.label}` : ''}` : measure.label);
      formats.push({ format: measure.format, decimals: measure.decimals });
      slots.push({ column: column.id, measure: m });
    });
  }
  const rows: FlatTable['rows'] = [];
  for (const row of result.rows) {
    if (row.total && def.showTotals === false && R > 0) continue;
    if (!row.total && !row.leaf && def.showSubtotals === false) continue;
    const lead: Array<string | null> = Array.from({ length: Math.max(R, 1) }, () => null);
    if (row.total) lead[0] = row.labels[0] ?? 'Total';
    else row.labels.forEach((label, i) => { if (i === row.level - 1 || row.leaf) lead[i] = label; });
    const cells: Array<string | number | null> = [...lead];
    for (const slot of slots) {
      const cell: GridCell | undefined = row.cells[slot.column];
      cells.push(isHidden(cell, slot.measure) ? NOT_SHOWN : cell?.v[slot.measure] ?? null);
    }
    rows.push({ cells, kind: row.total ? 'total' : row.leaf ? 'leaf' : 'group' });
  }
  return { header, rows, formats };
}

/** A moment as "2026-12-22T14:05" on the agency's clock. */
const localMoment = (value: string, timezone: string) => {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(value)).map((x) => [x.type, x.value]));
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
};
/** The same moment in words: "Dec 22, 2026, 2:05 PM". */
const momentWords = (local: string) => new Date(`${local}:00Z`).toLocaleString('en-US', { timeZone: 'UTC', dateStyle: 'medium', timeStyle: 'short' });
const cellText = (value: string | number | null, format: FlatTable['formats'][number]): string =>
  typeof value === 'string' && format?.format === 'datetime' ? (/^\d{4}-\d{2}-\d{2}T/.test(value) ? momentWords(value) : value) : formatValue(value, format?.format === 'datetime' ? 'text' : format?.format, format?.decimals ?? 0);
/** Dates in a CSV are written the way spreadsheets in the United States read them. */
const csvDate = (value: string) => { const m = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}:\d{2}))?$/.exec(value); return m ? `${m[2]}/${m[3]}/${m[1]}${m[4] ? ` ${m[4]}` : ''}` : value; };

export function detailTable(result: ReportResult, timezone: string): FlatTable | null {
  if (!result.details) return null;
  return {
    header: result.details.columns.map((c) => c.label),
    formats: result.details.columns.map((c) => (c.type === 'number' ? { format: c.format ?? 'number', decimals: c.decimals ?? (c.format === 'currency' ? 2 : 0) } : c.type === 'date' || c.type === 'datetime' ? { format: c.type, decimals: 0 } : null)),
    rows: result.details.rows.map((row) => ({
      kind: 'leaf' as const,
      cells: row.values.map((value, i) => {
        const type = result.details!.columns[i]!.type;
        if (value === null) return null;
        if (typeof value === 'boolean') return value ? 'Yes' : 'No';
        if (type === 'datetime') return localMoment(String(value), timezone);
        if (type === 'date') return String(value).slice(0, 10);
        return value;
      }),
    })),
  };
}

function csvCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  const text = String(value);
  // Cells that start with = + - @ are prefixed so spreadsheets never run them as formulas.
  const safe = typeof value !== 'number' && /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

const tableCsv = (table: FlatTable) => [table.header.map(csvCell).join(','), ...table.rows.map((row) => row.cells.map((value, i) => csvCell(typeof value === 'string' && /^date/.test(table.formats[i]?.format ?? '') ? csvDate(value) : value)).join(','))].join('\n');

export interface ExportMeta { title: string; description?: string | null; agencyName: string; preparedBy: string; filters: string[]; notes: string[]; asOf: string; timezone: string; /** Holds rows about single members. */ phi?: boolean }

/** What a file holds: the totals, the records under them, or both. A CSV is one table, so it holds the totals of a grouped report unless the records are asked for. */
export type Contents = 'all' | 'records' | 'totals';
export type Encoding = 'utf-8' | 'utf-16' | 'windows-1252';
export function toCsv(result: ReportResult, def: ReportDefinition, contents: Contents, timezone: string): string {
  const grouped = result.rowGroups.length + result.colGroups.length > 0 || !result.details;
  const table = contents === 'records' || !grouped ? detailTable(result, timezone) ?? summaryTable(result, def) : summaryTable(result, def);
  return `${tableCsv(table)}\n`;
}
/** The signs that Windows-1252 has at 0x80 to 0x9F; older spreadsheets and some state upload pages still read it. */
const WINDOWS = new Map([...'€\0‚ƒ„…†‡ˆ‰Š‹Œ\0Ž\0\0‘’“”•–—˜™š›œ\0žŸ'].flatMap((c, i) => (c === '\0' ? [] : [[c, 0x80 + i] as const])));
/** A letter that the encoding does not have becomes its plain form where there is one (ő to o), else a question mark. */
export function encodeText(text: string, encoding: Encoding): Buffer {
  if (encoding === 'utf-16') return Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, 'utf16le')]);
  if (encoding === 'utf-8') return Buffer.from(`\uFEFF${text}`, 'utf8');
  return Buffer.from([...text].flatMap((c) => { const own = WINDOWS.get(c); if (own) return [own]; const code = c.codePointAt(0)!; if (code < 0x80 || (code >= 0xa0 && code <= 0xff)) return [code]; const plain = c.normalize('NFD').replace(/[\u0300-\u036f]/g, ''); return plain && plain !== c && [...plain].every((x) => x.charCodeAt(0) < 0x80) ? [...plain].map((x) => x.charCodeAt(0)) : [0x3f]; }));
}
/** Some pages of a finished PDF. */
export async function pagesOf(file: Buffer, from: number, to: number): Promise<Buffer> {
  const all = await PdfFile.load(file); const count = all.getPageCount(); const [a, b] = [Math.max(1, from), Math.min(count, to)];
  if (a > b) throw badRequest(`The PDF has ${count === 1 ? 'one page' : `${count} pages`}. Choose pages within them.`);
  if (a === 1 && b === count) return file;
  keepTags(all); const part = await PdfFile.create(); for (const page of await part.copyPages(all, Array.from({ length: b - a + 1 }, (_, i) => a - 1 + i))) part.addPage(page);
  part.setTitle(all.getTitle() ?? 'Report'); return Buffer.from(await saveTagged(part));
}

const numFmt = (format: ValueFormat | 'datetime', decimals: number) => {
  if (format === 'date') return 'mmm d, yyyy';
  if (format === 'datetime') return 'mmm d, yyyy h:mm AM/PM';
  const places = decimals > 0 ? `.${'0'.repeat(decimals)}` : '';
  return format === 'currency' ? `"$"#,##0${places || '.00'}` : format === 'percent' ? `#,##0${places}"%"` : `#,##0${places}`;
};

function addSheet(book: ExcelJS.Workbook, name: string, table: FlatTable, meta: ExportMeta, indentGroups: boolean): void {
  const sheet = book.addWorksheet(name.replace(/[\\/*?:[\]]/g, ' ').slice(0, 31) || 'Report');
  sheet.addRow([meta.title]).font = { bold: true, size: 14 };
  sheet.addRow([`${meta.agencyName} · As of ${formatWhen(meta.asOf, meta.timezone)} · Prepared by ${meta.preparedBy}`]).font = { color: { argb: 'FF666666' } };
  for (const line of [...meta.filters, ...meta.notes]) sheet.addRow([line]).font = { color: { argb: 'FF666666' } };
  sheet.addRow([]);
  const head = sheet.addRow(table.header);
  head.font = { bold: true };
  head.eachCell((cell) => { cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEFF2F6' } }; cell.border = { bottom: { style: 'thin', color: { argb: 'FFB8C0CC' } } }; });
  sheet.views = [{ state: 'frozen', ySplit: head.number }];
  for (const row of table.rows) {
    // Dates become real dates, so they sort and filter in Excel.
    const asDate = (value: string | number | null, i: number) => (typeof value === 'string' && /^date/.test(table.formats[i]?.format ?? '') && /^\d{4}-\d{2}-\d{2}/.test(value) ? new Date(value.length > 10 ? `${value}:00Z` : `${value}T00:00:00Z`) : null);
    const added = sheet.addRow(row.cells.map((value, i) => asDate(value, i) ?? (typeof value === 'string' && /^[=+\-@]/.test(value) ? `'${value}` : value)));
    if (row.kind !== 'leaf' && indentGroups) added.font = { bold: true };
    if (row.kind === 'total') added.eachCell((cell) => { cell.border = { top: { style: 'thin', color: { argb: 'FF666666' } } }; });
    table.formats.forEach((format, i) => { if (format && (typeof row.cells[i] === 'number' || asDate(row.cells[i] ?? null, i))) added.getCell(i + 1).numFmt = numFmt(format.format, format.decimals); });
  }
  sheet.columns.forEach((column, i) => {
    const longest = Math.max(String(table.header[i] ?? '').length, ...table.rows.slice(0, 500).map((row) => cellText(row.cells[i] ?? null, table.formats[i] ?? null).length));
    column.width = Math.min(Math.max(longest + 2, 10), 48);
  });
  if (table.rows.length) sheet.autoFilter = { from: { row: head.number, column: 1 }, to: { row: head.number, column: table.header.length } };
}

export async function toXlsx(result: ReportResult, def: ReportDefinition, meta: ExportMeta, contents: Contents = 'all'): Promise<Buffer> {
  const book = new ExcelJS.Workbook();
  book.creator = 'SupportSync';
  book.created = new Date(meta.asOf);
  const grouped = result.rowGroups.length + result.colGroups.length > 0 || !result.details;
  const details = contents === 'totals' && grouped ? null : detailTable(result, meta.timezone);
  if (grouped && (contents !== 'records' || !details)) addSheet(book, 'Summary', summaryTable(result, def), meta, true);
  if (details) addSheet(book, grouped ? 'Records' : 'Report', details, meta, false);
  return Buffer.from(await book.xlsx.writeBuffer());
}

export function formatWhen(iso: string, timezone: string): string {
  return new Intl.DateTimeFormat('en-US', { timeZone: timezone, dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso));
}

// ---------- Filters in words ----------

const OP_WORDS: Record<string, string> = {
  eq: 'is', ne: 'is not', contains: 'contains', not_contains: 'does not contain', starts_with: 'starts with', in: 'is any of', not_in: 'is none of', gt: 'is more than', gte: 'is at least',
  lt: 'is less than', lte: 'is at most', between: 'is between', is_empty: 'is empty', is_not_empty: 'is filled in', relative: 'is in', in_team: 'is on the team', with: 'has at least one', without: 'has none',
};

/** Says one filter in words: "Stage is any of Outreach, Enrolled". `start` is the record type its field belongs to. */
export function filterWords(def: ReportDefinition, objects: Map<string, ResolvedObject>, picklists: Map<string, PicklistOption[]>, people: Map<string, string>) {
  return (filter: ReportFilter, start = def.object): string => {
    const root = objects.get(start);
    let object: ResolvedObject | undefined = root;
    const labels: string[] = [];
    let picklist: string | undefined;
    let isPerson = false;
    if (filter.field.startsWith('calc:')) labels.push(def.calcs.find((c) => c.id === filter.field.slice(5))?.label ?? 'Calculated column');
    else if (filter.field.startsWith('bucket:')) labels.push(def.buckets.find((b) => b.id === filter.field.slice(7))?.label ?? 'Ranges');
    else if (filter.field.startsWith('rel:')) labels.push(def.related?.find((x) => x.id === filter.field.slice(4))?.label ?? 'Related records');
    else for (const key of filter.field.split('.')) {
      const field: FieldDef | undefined = object?.fieldMap.get(key);
      labels.push(field?.label ?? ({ owner_id: 'Owner', created_at: 'Created', updated_at: 'Last changed', created_by: 'Created by', id: 'Record', name: 'Name', team: 'Team' } as Record<string, string>)[key] ?? key);
      picklist = field?.picklist;
      isPerson = field?.type === 'user' || key === 'owner_id' || key === 'created_by';
      object = field?.ref ? objects.get(field.ref) : undefined;
    }
    const show = (value: unknown): string => {
      if (value === null || value === undefined || value === '') return 'any';
      if (typeof value === 'boolean') return value ? 'Yes' : 'No';
      if (value === 'me') return 'me';
      if (isPerson && people.has(String(value))) return people.get(String(value))!;
      const option = picklists.get(picklist ?? '')?.find((o) => o.value === value);
      if (option) return option.label;
      if (filter.op === 'relative') return value === 'past' || value === 'future' ? `the ${value}` : String(value).replace(/_/g, ' ');
      return /^[0-9a-f]{8}-[0-9a-f]{4}-/.test(String(value)) ? 'a chosen record' : String(value);
    };
    const value = ['is_empty', 'is_not_empty', 'with', 'without'].includes(filter.op) ? '' : filter.op === 'between' && Array.isArray(filter.value) ? `${show(filter.value[0])} and ${show(filter.value[1])}` : Array.isArray(filter.value) ? filter.value.map(show).join(', ') : show(filter.value);
    const one = Array.isArray(filter.value) && filter.value.length === 1; const op = one && filter.op === 'in' ? 'is' : one && filter.op === 'not_in' ? 'is not' : OP_WORDS[filter.op] ?? filter.op;
    return `${labels.join(' › ')} ${op} ${value}`.trim();
  };
}

export function describeFilters(def: ReportDefinition, objects: Map<string, ResolvedObject>, picklists: Map<string, PicklistOption[]>, people: Map<string, string>, extra: ReportFilter[] = []): string[] {
  if (!objects.has(def.object)) return [];
  const describe = filterWords(def, objects, picklists, people);
  const own = (def.filters ?? []).map((f) => describe(f));
  const out: string[] = [];
  if (own.length) out.push(`Filters: ${def.logic?.trim() ? `${own.map((text, i) => `(${i + 1}) ${text}`).join('; ')}; combined as ${def.logic.trim()}` : own.join(def.match === 'or' ? ' OR ' : '; ')}`);
  if (extra.length) out.push(`Also limited to: ${extra.map((f) => describe(f)).join('; ')}`);
  return out;
}

// ---------- PDF ----------

interface PdfSection { title: string; description?: string | null; filters: string[]; notes: string[]; result: ReportResult; def: ReportDefinition }
export interface PdfCover { title: string; subtitle?: string; period?: string; lines?: string[] }

const PAGE = { margin: 40 };
const COLORS = { text: '#1f2933', muted: '#667085', line: '#d0d5dd', head: '#eff2f6', bar: '#3b6fb6', total: '#f7f8fa' };

function drawBars(doc: PDFKit.PDFDocument, result: ReportResult): void {
  if (result.rowGroups.length < 1 || !result.measures.length) return;
  const measure: MeasureMeta = result.measures[0]!;
  const column = result.columns.find((c) => c.id === 'total') ?? result.columns[0];
  if (!column) return;
  const rows = result.rows.filter((r) => !r.total && r.level === 1).slice(0, 12);
  const values = rows.map((r) => { const v = r.cells[column.id]?.v[0]; return typeof v === 'number' ? v : null; });
  const max = Math.max(0, ...values.map((v) => v ?? 0));
  if (!rows.length || max <= 0) return;
  const width = doc.page.width - PAGE.margin * 2;
  const labelWidth = Math.min(200, width * 0.3);
  if (doc.y + rows.length * 16 + 20 > doc.page.height - PAGE.margin) doc.addPage();
  doc.fontSize(8);
  let y = doc.y + 4;
  rows.forEach((row, i) => {
    const value = values[i];
    doc.fillColor(COLORS.text).text(row.labels[0] ?? '', PAGE.margin, y + 2, { width: labelWidth - 8, height: 10, ellipsis: true, lineBreak: false });
    if (isHidden(row.cells[column.id], 0)) doc.fillColor(COLORS.muted).text(NOT_SHOWN, PAGE.margin + labelWidth, y + 2, { lineBreak: false });
    else if (value !== null && value !== undefined) {
      const bar = Math.max(1, ((width - labelWidth - 90) * value) / max);
      doc.rect(PAGE.margin + labelWidth, y, bar, 10).fill(COLORS.bar);
      doc.fillColor(COLORS.text).text(formatValue(value, measure.format, measure.decimals), PAGE.margin + labelWidth + bar + 4, y + 2, { lineBreak: false });
    }
    y += 16;
  });
  doc.y = y + 6;
  doc.x = PAGE.margin;
}

/** The names of what is drawn, for a screen reader. */
const tagsOf = new WeakMap<PDFKit.PDFDocument, Tags>();

function drawTable(doc: PDFKit.PDFDocument, table: FlatTable, maxRows = 2000): void {
  const tags = tagsOf.get(doc)!;
  const width = doc.page.width - PAGE.margin * 2;
  const columns = Math.min(table.header.length, 14);
  const text = (value: string | number | null, i: number) => cellText(value, table.formats[i] ?? null);
  // Column widths follow the longest text in each column, squeezed to fit the page.
  const natural = Array.from({ length: columns }, (_, i) => Math.min(30, Math.max(String(table.header[i]).length, ...table.rows.slice(0, 200).map((row) => text(row.cells[i] ?? null, i).length)) + 2));
  const sum = natural.reduce((a, b) => a + b, 0) || 1;
  const widths = natural.map((n) => (n / sum) * width);
  const numeric = table.formats.map((f) => Boolean(f) && f?.format !== 'date' && f?.format !== 'datetime');
  const drawRow = (cells: Array<string | number | null>, kind: 'head' | 'group' | 'leaf' | 'total') => {
    doc.fontSize(7.5).font(kind === 'leaf' ? 'Helvetica' : 'Helvetica-Bold');
    const texts = cells.slice(0, columns).map((value, i) => text(value, i));
    const height = Math.max(12, ...texts.map((value, i) => doc.heightOfString(value, { width: widths[i]! - 6 }) + 5));
    if (doc.y + height > doc.page.height - PAGE.margin - 14) { doc.addPage(); if (kind !== 'head') tags.quiet(() => drawRow(table.header, 'head')); }
    const y = doc.y;
    if (kind === 'head' || kind === 'total') doc.rect(PAGE.margin, y, width, height).fill(kind === 'head' ? COLORS.head : COLORS.total);
    let x = PAGE.margin;
    tags.as('TR', () => texts.forEach((value, i) => {
      tags.as(kind === 'head' ? 'TH' : 'TD', () => doc.fillColor(COLORS.text).text(value, x + 3, y + 3, { width: widths[i]! - 6, align: numeric[i] ? 'right' : 'left' }));
      x += widths[i]!;
    }));
    doc.moveTo(PAGE.margin, y + height).lineTo(PAGE.margin + width, y + height).lineWidth(0.5).strokeColor(COLORS.line).stroke();
    doc.y = y + height;
    doc.x = PAGE.margin;
  };
  tags.as('Table', () => { drawRow(table.header, 'head'); for (const row of table.rows.slice(0, maxRows)) drawRow(row.cells, row.kind); });
  doc.font('Helvetica');
  if (table.rows.length > maxRows) doc.moveDown(0.5).fontSize(8).fillColor(COLORS.muted).text(`Showing the first ${maxRows.toLocaleString('en-US')} of ${count(table.rows.length.toLocaleString('en-US'), 'row')}. Export to Excel for all rows.`);
  if (table.header.length > columns) doc.moveDown(0.5).fontSize(8).fillColor(COLORS.muted).text(`This table has ${count(table.header.length, 'column')}; the first ${columns} fit on the page. Export to Excel for all columns.`);
}

function drawSection(doc: PDFKit.PDFDocument, section: PdfSection, timezone: string): void {
  doc.x = PAGE.margin;
  doc.font('Helvetica-Bold').fontSize(14).fillColor(COLORS.text).text(section.title);
  doc.font('Helvetica').fontSize(9).fillColor(COLORS.muted);
  if (section.description) doc.text(section.description);
  for (const line of [...section.filters, ...section.notes]) doc.text(line);
  doc.moveDown(0.6);
  const { result, def } = section;
  if (result.missing) { doc.fontSize(10).fillColor(COLORS.text).text(result.missing.message); return; }
  const grouped = result.rowGroups.length + result.colGroups.length > 0 || !result.details;
  if (grouped) {
    if (!result.colGroups.length) drawBars(doc, result);
    drawTable(doc, summaryTable(result, def));
    doc.moveDown(0.8);
  }
  const details = detailTable(result, timezone);
  if (details && details.rows.length) {
    if (grouped) doc.font('Helvetica-Bold').fontSize(10).fillColor(COLORS.text).text('Records').moveDown(0.3);
    drawTable(doc, details, 1000);
  } else if (!grouped) doc.fontSize(10).fillColor(COLORS.muted).text('No records match this report.');
}

export const toPdf = (sections: PdfSection[], meta: ExportMeta, cover?: PdfCover): Promise<Buffer> => paper(meta, cover, sections.map((s) => s.title), sections.map((s) => (doc) => drawSection(doc, s, meta.timezone)));

/** Letter pages with an optional cover and the same footer on each. */
function paper(meta: ExportMeta, cover: PdfCover | undefined, titles: string[], sections: Array<(doc: PDFKit.PDFDocument) => void>): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const { doc, tags } = taggedKit({ size: 'LETTER', layout: 'landscape', margin: PAGE.margin, bufferPages: true, info: { Title: cover?.title ?? meta.title, Author: meta.agencyName, Creator: 'SupportSync' } }); tagsOf.set(doc, tags);
    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    if (cover) {
      doc.y = 170;
      doc.font('Helvetica').fontSize(12).fillColor(COLORS.muted).text(meta.agencyName, { align: 'center' });
      doc.moveDown(0.6).font('Helvetica-Bold').fontSize(28).fillColor(COLORS.text).text(cover.title, { align: 'center' });
      if (cover.subtitle) doc.moveDown(0.3).font('Helvetica').fontSize(13).fillColor(COLORS.muted).text(cover.subtitle, { align: 'center' });
      if (cover.period) doc.moveDown(0.8).font('Helvetica-Bold').fontSize(14).fillColor(COLORS.text).text(cover.period, { align: 'center' });
      doc.moveDown(1.2).font('Helvetica').fontSize(10).fillColor(COLORS.muted).text(`Prepared ${formatWhen(meta.asOf, meta.timezone)} by ${meta.preparedBy}`, { align: 'center' });
      for (const line of cover.lines ?? []) doc.moveDown(0.3).text(line, { align: 'center' });
      doc.moveDown(2).fontSize(10).fillColor(COLORS.text).text('Contents', { align: 'center' });
      titles.forEach((title, i) => doc.fontSize(10).fillColor(COLORS.muted).text(`${i + 1}. ${title}`, { align: 'center' }));
    }
    sections.forEach((section, i) => {
      if (cover || i > 0) doc.addPage();
      section(doc);
    });
    // Footer on every page.
    const range = doc.bufferedPageRange();
    for (let i = range.start; i < range.start + range.count; i += 1) {
      doc.switchToPage(i);
      const y = doc.page.height - PAGE.margin + 8;
      doc.page.margins.bottom = 0;
      tags.quiet(() => doc.font('Helvetica').fontSize(7.5).fillColor(COLORS.muted)
        .text(`${meta.agencyName} · ${cover?.title ?? meta.title} · As of ${formatWhen(meta.asOf, meta.timezone)} · Contains confidential information`, PAGE.margin, y, { lineBreak: false })
        .text(`Page ${i - range.start + 1} of ${range.count}`, PAGE.margin, y, { width: doc.page.width - PAGE.margin * 2, align: 'right', lineBreak: false }));
      doc.page.margins.bottom = PAGE.margin;
    }
    doc.end();
  });
}

export interface ListTable { title: string; header: string[]; /** Field types: currency, number, date, datetime or anything else for text. */ types: string[]; rows: unknown[][]; filters?: string[]; phi: boolean; agencyName: string; preparedBy: string; timezone: string }
/** A list as it stands on a screen, as a file: the same table, notes and footer as a report. */
export async function listAs(list: ListTable, format: ExportFormat): Promise<Buffer> {
  const meta: ExportMeta = { title: list.title, agencyName: list.agencyName, preparedBy: list.preparedBy, filters: list.filters ?? [], notes: list.phi ? [PHI_NOTE] : [], asOf: now().toISOString(), timezone: list.timezone, phi: list.phi };
  const table: FlatTable = {
    header: list.header,
    formats: list.types.map((type) => (type === 'currency' ? { format: 'currency', decimals: 2 } : type === 'number' ? { format: 'number', decimals: 2 } : type === 'date' || type === 'datetime' ? { format: type, decimals: 0 } : null)),
    rows: list.rows.map((row) => ({ kind: 'leaf' as const, cells: row.map((value, i) => {
      if (value === null || value === undefined || value === '') return null;
      if (list.types[i] === 'datetime') return localMoment(String(value), list.timezone);
      return typeof value === 'number' ? value : Array.isArray(value) ? value.join(', ') : String(value);
    }) })),
  };
  if (format === 'csv') return Buffer.from(`\uFEFF${tableCsv(table)}\n`, 'utf8');
  if (format === 'xlsx') { const book = new ExcelJS.Workbook(); book.creator = 'SupportSync'; book.created = now(); addSheet(book, list.title, table, meta, false); return Buffer.from(await book.xlsx.writeBuffer()); }
  return paper(meta, undefined, [list.title], [(doc) => {
    doc.x = PAGE.margin;
    doc.font('Helvetica-Bold').fontSize(14).fillColor(COLORS.text).text(list.title);
    doc.font('Helvetica').fontSize(9).fillColor(COLORS.muted).text(count(list.rows.length, 'record'));
    for (const line of [...meta.filters, ...meta.notes]) doc.text(line);
    doc.moveDown(0.6);
    if (list.rows.length) drawTable(doc, table, 10000); else doc.fontSize(10).text('No records in this list.');
  }]);
}

export interface PaperPart { title: string; lines?: string[]; tables: Array<{ title?: string; header: string[]; /** As in `ListTable`. */ types: string[]; rows: unknown[][]; /** The last row adds the others up. */ total?: boolean; /** Said when there are no rows. */ empty?: string }> }
/** Several tables under their own headings as one paper with a cover: the packet of a closed month. */
export function packetPdf(parts: PaperPart[], meta: ExportMeta, cover: PdfCover): Promise<Buffer> {
  // Short parts follow each other: a new page starts only when the next heading would stand at the foot of this one.
  return paper(meta, cover, parts.map((p) => p.title), [(doc) => parts.forEach((p, k) => {
    if (k && doc.y > doc.page.height - 200) doc.addPage(); else if (k) doc.moveDown(1);
    doc.x = PAGE.margin; doc.font('Helvetica-Bold').fontSize(14).fillColor(COLORS.text).text(p.title); doc.font('Helvetica').fontSize(9).fillColor(COLORS.muted); for (const line of p.lines ?? []) doc.text(line); doc.moveDown(0.6);
    for (const t of p.tables) {
      if (t.title) { if (doc.y > doc.page.height - 110) doc.addPage(); doc.x = PAGE.margin; doc.font('Helvetica-Bold').fontSize(10).fillColor(COLORS.text).text(t.title).moveDown(0.3); }
      if (t.rows.length) drawTable(doc, { header: t.header, formats: t.types.map((type) => (type === 'currency' ? { format: 'currency', decimals: 2 } : type === 'number' ? { format: 'number', decimals: 0 } : type === 'date' ? { format: 'date', decimals: 0 } : null)), rows: t.rows.map((row, i) => ({ kind: t.total && i === t.rows.length - 1 ? 'total' as const : 'leaf' as const, cells: row.map((v) => (v === null || v === undefined || v === '' ? null : typeof v === 'number' ? v : String(v))) })) }, 5000);
      else { doc.x = PAGE.margin; doc.font('Helvetica').fontSize(9).fillColor(COLORS.muted).text(t.empty ?? 'None'); }
      doc.moveDown(0.9);
    }
  })]);
}
