// Checks rows of a statewide file against DHCS's published layout. A row is a set of values keyed
// by column id (for example MIF.T1.01), already converted to the statewide style (dates as
// MM/DD/YYYY, statewide codes). Errors break a DHCS rule; warnings are worth a look.
import { codesOf, columnsOf, fileSchema, formats, valueListFor, type Column, type FileKind } from './schema.js';

export interface Problem { row: number; column: string | null; label: string | null; level: 'error' | 'warning'; code: string; message: string; /** Where DHCS states the rule: the page of the guidance for this file. */ page?: number | null }
export type Row = Record<string, string>;

const HOMELESS_PLACEHOLDERS = ['No fixed current address', 'HOMELESS'];
const regexCache = new Map<string, RegExp>();
const regex = (pattern: string) => {
  let r = regexCache.get(pattern);
  if (!r) { r = new RegExp(pattern, 's'); regexCache.set(pattern, r); }
  return r;
};

interface Clause { label: string; op: '=' | '!='; value: string }
/** "IF <label> = v [AND <label> != v]" as DHCS conditions are written in the schema. */
export function parseCondition(condition: string): Clause[] {
  return condition.replace(/^IF\s+/, '').split(' AND ').map((part) => {
    const m = /^(.*?) (!=|=) (\S+)$/.exec(part.trim());
    if (!m) throw new Error(`Cannot read condition "${condition}"`);
    return { label: m[1]!, op: m[2] as '=' | '!=', value: m[3]! };
  });
}

export function conditionHolds(condition: string, row: Row, idByLabel: Map<string, string>): boolean {
  return parseCondition(condition).every((clause) => {
    const current = (row[idByLabel.get(clause.label) ?? ''] ?? '').trim();
    return clause.op === '=' ? current === clause.value : current !== clause.value;
  });
}

/** The condition in everyday words, e.g. "Referral Status is 5 (Referral Loop Closed)". */
export function conditionText(kind: FileKind, condition: string, version?: string | null): string {
  const cols = columnsOf(kind, version);
  return parseCondition(condition).map((clause) => {
    const column = cols.find((c) => c.label === clause.label);
    const meaning = column?.codes ? codesOf(column.codes, kind, version).find((c) => c.code === clause.value)?.meaning : null;
    return `${clause.label} ${clause.op === '=' ? 'is' : 'is not'} ${clause.value}${meaning ? ` (${meaning})` : ''}`;
  }).join(' and ');
}

function realDate(value: string): boolean {
  const m = /^(\d{2})\/?(\d{2})\/?(\d{4})$/.exec(value);
  if (!m) return false;
  const [month, day, year] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const d = new Date(Date.UTC(year, month - 1, day));
  return d.getUTCFullYear() === year && d.getUTCMonth() === month - 1 && d.getUTCDate() === day;
}

/** Checks one value against its column's format or code list. Returns the problem text, or null when it is fine. */
export function checkValue(column: Column, value: string, kind?: FileKind, version?: string | null): string | null {
  if (column.format === 'code') {
    const list = codesOf(column.codes ?? '', kind, version);
    if (!list.some((c) => c.code === value)) return `"${value}" is not one of the listed values (${list.map((c) => (c.code === c.meaning ? c.code : `${c.code} = ${c.meaning}`)).join('; ')}).`;
    return null;
  }
  const format = formats()[column.format];
  if (!format) return null;
  const own = valueListFor(column);
  if (own?.pattern && !regex(own.pattern).test(value)) return `"${value}" is not in the form of a Medi-Cal ID (${own.source}, ${own.edition}).`;
  if (own?.values.length && !own.values.some((c) => c.code === value)) return `"${value}" is not on the list of ${own.source}, ${own.edition}.`;
  if (format.allowed && !format.allowed.includes(value)) return `"${value}" is not allowed here. Use ${format.description}.`;
  if (format.pattern && !regex(format.pattern).test(value)) return `"${value}" is not in the expected form: ${format.description}.`;
  if ((column.format === 'date' || column.format === 'date_numeric_or_slash' || (column.format === 'date_or_zero' && value !== '00/00/0000')) && !realDate(value)) return `"${value}" is not a real calendar date.`;
  if (column.format === 'period') {
    const [from, to] = value.split('.');
    if (!realDate(from ?? '') || !realDate(to ?? '')) return `"${value}" does not hold two real dates.`;
  }
  return null;
}

export interface ValidateOptions { /** Column ids present in the file beyond the DHCS list (agreed extra columns are not passed here). */ unknownColumns?: string[]; /** The edition to check against; without it the first. */ version?: string | null; /** What this plan takes beyond the state's list or not at all, per column. */ plan?: { refusedCodes?: Record<string, string[]>; extraCodes?: Record<string, Array<{ code: string; meaning: string }>> } | null }

export function validateRows(kind: FileKind, rows: Row[], options: ValidateOptions = {}): Problem[] {
  const cols = columnsOf(kind, options.version);
  const idByLabel = new Map(cols.map((c) => [c.label, c.id]));
  const known = new Set(cols.map((c) => c.id));
  const problems: Problem[] = [];
  const homelessColumn = cols.find((c) => c.label === 'Member Homelessness Indicator' || c.label === 'Member New Homelessness Indicator')?.id ?? null;

  for (const id of options.unknownColumns ?? []) problems.push({ row: -1, column: id, label: id, level: 'error', code: 'unknown_column', message: `Column "${id}" is not in the DHCS list for this file and is not an agreed extra column.` });

  rows.forEach((row, index) => {
    for (const key of Object.keys(row)) {
      if (!known.has(key)) problems.push({ row: index, column: key, label: key, level: 'error', code: 'unknown_column', message: 'This column is not in the DHCS list for this file.' });
    }
    const homeless = Boolean(homelessColumn) && (row[homelessColumn!] ?? '').trim() === '1';
    for (const column of cols) {
      const value = (row[column.id] ?? '').trim();
      const add = (level: Problem['level'], code: string, message: string) => problems.push({ row: index, column: column.id, label: column.label, level, code, message, page: column.page });
      if (!value) {
        if (column.requirement === 'Yes') add('error', 'required', 'This value is required and is missing.');
        else if (column.requirement === 'Conditional' && column.condition && conditionHolds(column.condition, row, idByLabel)) add('error', 'conditional', `This value is required because ${conditionText(kind, column.condition, options.version)}.`);
        continue;
      }
      if (options.plan?.refusedCodes?.[column.id]?.includes(value)) { const meaning = column.codes ? codesOf(column.codes, kind, options.version).find((c) => c.code === value)?.meaning : null; add('error', 'plan_code', `The plan does not take “${meaning && meaning !== value ? `${value}, ${meaning}` : value}” here.`); continue; }
      if (options.plan?.extraCodes?.[column.id]?.some((c) => c.code === value)) continue;
      const bad = checkValue(column, value, kind, options.version);
      if (bad) add('error', column.format === 'code' ? 'code' : 'format', bad);
      if (column.format === 'zip' && value === '99999' && homelessColumn && !homeless) add('warning', 'zip_placeholder', '99999 is meant only for members flagged as homeless.');
      if (HOMELESS_PLACEHOLDERS.includes(value)) {
        if (homelessColumn && !homeless) add('warning', 'homeless_placeholder', 'The address says the member has no fixed address, but the homelessness indicator is not 1.');
        const expected = column.source === 'SC04' ? 'HOMELESS' : 'No fixed current address';
        if (value !== expected) add('warning', 'placeholder_wording', `The guidance for this file uses "${expected}" for a member with no fixed address.`);
      }
      if (kind === 'CS_AUTH' && column.label === 'Denial Reason Code' && column.condition && !conditionHolds(column.condition, row, idByLabel)) add('warning', 'denial_without_denied', 'A denial reason is given but the status is not Denied. The guidance says to leave it blank otherwise.');
    }
  });
  return problems;
}

export const countProblems = (problems: Problem[]) => ({
  errors: problems.filter((p) => p.level === 'error').length,
  warnings: problems.filter((p) => p.level === 'warning').length,
  rowsWithErrors: new Set(problems.filter((p) => p.level === 'error' && p.row >= 0).map((p) => p.row)).size,
});

/** The document behind the page numbers of a file's problems. */
export const pageSource = (kind: FileKind, version?: string | null): string => { const f = fileSchema(kind, version); return `${f.sourceTitle}`; };
