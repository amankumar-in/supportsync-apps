// A plan's packaging of the statewide files, as settings. DHCS fixes the elements; a plan may vary
// only the packaging: file type, sheet name, header wording, column order, date style, its own
// spellings of codes, agreed extra columns, the file name, how often and by which route. A profile
// holds exactly that. A real plan's profile stays "not confirmed" until the plan confirms it.
import { codesOf, columnsOf, DATE_FORMATS, FILE_KINDS, type FileKind } from './schema.js';
import { readTable, writeCsv, writeXlsx, type Delimiter, type Table } from './table.js';
import type { Row } from './validate.js';

export type ProfileStatus = 'reference' | 'not_confirmed' | 'confirmed';
export type Route = 'sftp' | 'portal' | 'secure_email' | 'not_set';

export interface Cadence {
  /** How often the file is expected. */
  every: 'month' | 'week' | 'two_weeks' | 'as_agreed';
  /** Which day it is due. */
  due: { kind: 'day_of_month'; day: number } | { kind: 'business_day'; n: number } | { kind: 'last_business_week' } | { kind: 'weekday'; weekday: number };
  /** Outbound monthly files: which month the file reports on, relative to the month it is due. */
  reports?: 'same_month' | 'previous_month';
  label?: string;
  /** Where this timing comes from, in words. */
  basis?: string;
  confirmed?: boolean;
}

export interface ExtraColumn {
  header: string; mutuallyAgreed: boolean; agreementRef?: string; position?: 'start' | 'end';
  /** Outbound files: which system value fills the column, e.g. member.cin. Blank means left empty. */
  source?: string;
}

export interface FilePackaging {
  /** The agency exchanges this file with the plan. */
  enabled?: boolean;
  format?: 'csv' | 'xlsx';
  sheet?: string;
  delimiter?: Delimiter;
  /** Column headers are DHCS's labels, or the short column ids. */
  header?: 'label' | 'id';
  order?: string[];
  rename?: Record<string, string>;
  extraColumns?: ExtraColumn[];
  /** The plan's date style, e.g. MM/DD/YYYY (statewide), YYYYMMDD, YYYY-MM-DD, M/D/YYYY. */
  dateFormat?: string;
  /** The plan's own spelling of a value, per column: { "Y": "1", "X": "0" } reads Y as 1 and writes 1 as Y. */
  valueMaps?: Record<string, Record<string, string>>;
  /** File name with placeholders: {NPI} {PROVIDER} {MMYYYY} {MMDDYYYY} {MMDDYYYYHHMMSS} {YYYYMMDD} {YYYYMM}. */
  fileName?: string;
  cadences?: Cadence[];
  route?: Route;
  notes?: string;
}

export interface Profile {
  status: ProfileStatus;
  confirmationRef?: string | null;
  files: Partial<Record<FileKind, FilePackaging>>;
}

export const STATEWIDE_DATE = 'MM/DD/YYYY';
export const EXTRA_SOURCES: Array<{ value: string; label: string }> = [
  { value: 'member.cin', label: 'Member’s Medi-Cal ID (CIN)' }, { value: 'member.first_name', label: 'Member first name' }, { value: 'member.last_name', label: 'Member last name' },
  { value: 'member.date_of_birth', label: 'Member date of birth' }, { value: 'member.mrn', label: 'Medical record number' }, { value: 'authorization.plan_reference', label: 'Plan authorization number' },
  { value: 'agency.tax_id', label: 'Agency tax ID' }, { value: 'agency.npi', label: 'Agency NPI' }, { value: 'care_manager.email', label: 'Care manager email' },
];

export const QUESTIONS_FOR_PLAN = [
  'Which file type (CSV or Excel) and, for Excel, which sheet name do you use for each file?',
  'Do you combine any of these files in one workbook?',
  'Do you use the DHCS element names as column headers, or your own? If your own, please send the header list and column order.',
  'Are there any columns beyond the DHCS elements? If so, are they optional for us, or something we agreed to?',
  'How do you write dates and yes/no values in each file?',
  'What must each file be named?',
  'How and how often is each file sent (SFTP, portal or secure email), and how do you confirm you received ours?',
];

// ---------- dates ----------

const pad = (n: number, width = 2) => String(n).padStart(width, '0');
const escapeRegex = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function formatRegex(format: string): RegExp {
  let pattern = '';
  let i = 0;
  while (i < format.length) {
    if (format.startsWith('YYYY', i)) { pattern += '(?<y>\\d{4})'; i += 4; }
    else if (format.startsWith('YY', i)) { pattern += '(?<yy>\\d{2})'; i += 2; }
    else if (format.startsWith('MM', i)) { pattern += '(?<m>\\d{2})'; i += 2; }
    else if (format.startsWith('DD', i)) { pattern += '(?<d>\\d{2})'; i += 2; }
    else if (format[i] === 'M') { pattern += '(?<m>\\d{1,2})'; i += 1; }
    else if (format[i] === 'D') { pattern += '(?<d>\\d{1,2})'; i += 1; }
    else { pattern += escapeRegex(format[i]!); i += 1; }
  }
  return new RegExp(`^${pattern}$`);
}

export const isDateFormat = (format: string) => /Y/.test(format) && /M/.test(format) && /D/.test(format) && !/[^YMD\-/. ]/.test(format);

/** A plan-style date to the statewide style (MM/DD/YYYY). Values that do not fit are returned unchanged, so the validator reports them. */
export function dateToStatewide(value: string, format: string): string {
  const text = value.trim();
  if (!text || format === STATEWIDE_DATE) return text;
  if (/^[0\-/. ]+$/.test(text) && /0/.test(text)) return '00/00/0000';
  const m = formatRegex(format).exec(text);
  if (!m?.groups) return text;
  const year = m.groups.y ?? (m.groups.yy ? String(2000 + Number(m.groups.yy)) : '');
  if (!year || !m.groups.m || !m.groups.d) return text;
  return `${pad(Number(m.groups.m))}/${pad(Number(m.groups.d))}/${year}`;
}

/** A statewide date (MM/DD/YYYY, or the MMDDYYYY form DHCS allows in one column) to the plan's style. */
export function dateFromStatewide(value: string, format: string): string {
  const text = value.trim();
  if (!text || format === STATEWIDE_DATE) return text;
  const m = /^(\d{2})\/?(\d{2})\/?(\d{4})$/.exec(text);
  if (!m) return text;
  const [month, day, year] = [Number(m[1]), Number(m[2]), m[3]!];
  let out = '';
  let i = 0;
  while (i < format.length) {
    if (format.startsWith('YYYY', i)) { out += year; i += 4; }
    else if (format.startsWith('YY', i)) { out += year.slice(2); i += 2; }
    else if (format.startsWith('MM', i)) { out += pad(month); i += 2; }
    else if (format.startsWith('DD', i)) { out += pad(day); i += 2; }
    else if (format[i] === 'M') { out += String(month); i += 1; }
    else if (format[i] === 'D') { out += String(day); i += 1; }
    else { out += format[i]; i += 1; }
  }
  return out;
}

/** MM/DD/YYYY to YYYY-MM-DD for saving on records; null when it is not a real date (including 00/00/0000). */
export function statewideToIso(value: string | undefined | null): string | null {
  const m = /^(\d{2})\/?(\d{2})\/?(\d{4})$/.exec((value ?? '').trim());
  if (!m) return null;
  const [month, day, year] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const d = new Date(Date.UTC(year, month - 1, day));
  if (year < 1900 || d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) return null;
  return `${year}-${pad(month)}-${pad(day)}`;
}
export function isoToStatewide(value: unknown): string {
  const text = value instanceof Date ? value.toISOString() : String(value ?? '');
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(text);
  return m ? `${m[2]}/${m[3]}/${m[1]}` : '';
}

// ---------- headers ----------

export const packagingOf = (profile: Profile, kind: FileKind): FilePackaging => profile.files[kind] ?? {};
export const orderOf = (profile: Profile, kind: FileKind): string[] => {
  const ids = columnsOf(kind).map((c) => c.id);
  const order = packagingOf(profile, kind).order;
  return order?.length ? order : ids;
};

export interface HeaderSlot { header: string; columnId: string | null; extra: ExtraColumn | null }
/** The header row of a file in the plan's packaging, in order, with what each header means. */
export function headerSlots(profile: Profile, kind: FileKind): HeaderSlot[] {
  const spec = packagingOf(profile, kind);
  const byId = new Map(columnsOf(kind).map((c) => [c.id, c]));
  const main: HeaderSlot[] = orderOf(profile, kind).filter((id) => byId.has(id)).map((id) => ({ header: spec.rename?.[id]?.trim() || (spec.header === 'id' ? id : byId.get(id)!.label), columnId: id, extra: null }));
  const extras = (spec.extraColumns ?? []).filter((x) => x.header?.trim());
  const slot = (x: ExtraColumn): HeaderSlot => ({ header: x.header.trim(), columnId: null, extra: x });
  return [...extras.filter((x) => x.position === 'start').map(slot), ...main, ...extras.filter((x) => x.position !== 'start').map(slot)];
}

/** Headers are compared without regard to case, spacing, or straight versus curly punctuation. */
export const normalizeHeader = (text: string) => text.normalize('NFKC').toLowerCase().replace(/[\u2013\u2014\u2212]/g, '-').replace(/[\u2018\u2019]/g, "'").replace(/[\u201C\u201D]/g, '"').replace(/\s+/g, ' ').trim();

/** Problems that make a profile unusable. An empty list means it follows the rules. */
export function checkProfile(profile: Profile): string[] {
  const problems: string[] = [];
  if (profile.status === 'confirmed' && !profile.confirmationRef?.trim()) problems.push('A confirmed profile needs a note of where the plan confirmed it (for example the email date and sender).');
  for (const kind of FILE_KINDS) {
    const spec = profile.files[kind];
    if (!spec) continue;
    const ids = columnsOf(kind).map((c) => c.id);
    const order = spec.order?.length ? spec.order : ids;
    const missing = ids.filter((id) => !order.includes(id));
    if (missing.length) problems.push(`${kind}: ${missing.length} DHCS element${missing.length === 1 ? ' is' : 's are'} missing from the column order (${missing.slice(0, 3).join(', ')}${missing.length > 3 ? '…' : ''}). A plan may rename or move a DHCS element but may not drop it.`);
    if (new Set(order).size !== order.length) problems.push(`${kind}: a column is listed twice in the column order.`);
    const unknown = order.filter((id) => !ids.includes(id));
    if (unknown.length) problems.push(`${kind}: the column order names something that is not a DHCS element (${unknown.slice(0, 3).join(', ')}). Add it as an agreed extra column instead.`);
    for (const extra of spec.extraColumns ?? []) {
      if (!extra.header?.trim()) problems.push(`${kind}: an extra column has no header.`);
      // While the plan's setup is not confirmed, a proposed column may stand (files are practice copies); it must be agreed before the setup is confirmed.
      else if (extra.mutuallyAgreed !== true && profile.status === 'confirmed') problems.push(`${kind}: the extra column "${extra.header}" is not marked as agreed with the plan. DHCS allows extra columns only when both sides agree.`);
      else if (profile.status === 'confirmed' && !extra.agreementRef?.trim()) problems.push(`${kind}: the extra column "${extra.header}" needs a note of where it was agreed.`);
    }
    const heads = headerSlots({ ...profile, files: { ...profile.files, [kind]: { ...spec, order } } }, kind).map((s) => normalizeHeader(s.header));
    if (new Set(heads).size !== heads.length) problems.push(`${kind}: two columns have the same header.`);
    if (spec.dateFormat && !isDateFormat(spec.dateFormat)) problems.push(`${kind}: "${spec.dateFormat}" is not a date style. Use letters such as MM/DD/YYYY or YYYYMMDD.`);
    for (const [columnId, map] of Object.entries(spec.valueMaps ?? {})) {
      const column = columnsOf(kind).find((c) => c.id === columnId);
      if (!column) { problems.push(`${kind}: a value translation names an unknown column (${columnId}).`); continue; }
      const targets = Object.values(map);
      if (new Set(targets).size !== targets.length) problems.push(`${kind}: two plan values translate to the same statewide value in "${column.label}", so the file could not be written back.`);
      if (column.codes) {
        const allowed = codesOf(column.codes).map((c) => c.code);
        const bad = targets.filter((t) => !allowed.includes(t));
        if (bad.length) problems.push(`${kind}: "${column.label}" translates to ${bad.join(', ')}, which is not a statewide value.`);
      }
    }
  }
  return problems;
}

// ---------- reading a plan file ----------

export interface MappedFile {
  /** Values keyed by column id, converted to the statewide style. */
  rows: Row[];
  /** Every cell exactly as received, keyed by the file's own header. */
  raw: Array<Record<string, string>>;
  /** Values of agreed extra columns, keyed by header. */
  extras: Array<Record<string, string>>;
  /** Headers the profile does not expect, and expected headers that are absent. Never dropped silently. */
  unexpectedHeaders: string[]; missingHeaders: string[];
  /** Ids of the DHCS columns the file actually has. */
  columnsFound: string[];
  headers: string[]; sheet?: string;
}

function toStatewide(kind: FileKind, spec: FilePackaging, columnId: string, format: string, value: string): string {
  let out = value;
  const map = spec.valueMaps?.[columnId];
  if (map) {
    const hit = Object.keys(map).find((k) => k.trim().toLowerCase() === out.trim().toLowerCase());
    if (hit !== undefined) out = map[hit]!;
  }
  const dateFormat = spec.dateFormat || STATEWIDE_DATE;
  if (DATE_FORMATS.has(format)) out = dateToStatewide(out, dateFormat);
  else if (format === 'period' && dateFormat !== STATEWIDE_DATE) {
    const parts = out.split(dateFormat.includes('.') ? /\s+(?:-|to)\s+/ : /\s*\.\s*|\s+(?:-|to)\s+/).filter(Boolean);
    if (parts.length === 2) out = `${dateToStatewide(parts[0]!, dateFormat)}.${dateToStatewide(parts[1]!, dateFormat)}`;
  }
  return out;
}

export function mapTable(profile: Profile, kind: FileKind, table: Table): MappedFile {
  const spec = packagingOf(profile, kind);
  const slots = headerSlots(profile, kind);
  const byHeader = new Map(slots.map((s) => [normalizeHeader(s.header), s]));
  // A file that uses DHCS's labels or the column ids is always understood, whatever the profile says.
  for (const column of columnsOf(kind)) {
    for (const alias of [column.label, column.id]) if (!byHeader.has(normalizeHeader(alias))) byHeader.set(normalizeHeader(alias), { header: alias, columnId: column.id, extra: null });
  }
  const formatOf = new Map(columnsOf(kind).map((c) => [c.id, c.format]));
  const mapped = table.headers.map((h) => (h ? byHeader.get(normalizeHeader(h)) ?? null : null));
  const seen = new Set(mapped.filter((s): s is HeaderSlot => Boolean(s?.columnId)).map((s) => s.columnId!));
  const unexpectedHeaders = table.headers.filter((h, i) => h && !mapped[i]);
  const missingHeaders = slots.filter((s) => (s.columnId ? !seen.has(s.columnId) : !table.headers.some((h) => normalizeHeader(h) === normalizeHeader(s.header)))).map((s) => s.header);
  const rows: Row[] = [];
  const raw: Array<Record<string, string>> = [];
  const extras: Array<Record<string, string>> = [];
  for (const line of table.rows) {
    const row: Row = {};
    const rawRow: Record<string, string> = {};
    const extra: Record<string, string> = {};
    table.headers.forEach((header, i) => {
      const value = line[i] ?? '';
      if (header) rawRow[header] = value;
      const slot = mapped[i];
      if (!slot || value === '') return;
      if (slot.columnId) row[slot.columnId] = toStatewide(kind, spec, slot.columnId, formatOf.get(slot.columnId) ?? 'text', value);
      else if (slot.extra) extra[slot.extra.header] = value;
    });
    rows.push(row); raw.push(rawRow); extras.push(extra);
  }
  return { rows, raw, extras, unexpectedHeaders, missingHeaders, columnsFound: [...seen], headers: table.headers, sheet: table.sheet };
}

export async function readPlanFile(profile: Profile, kind: FileKind, buffer: Buffer, fileName: string): Promise<MappedFile> {
  const spec = packagingOf(profile, kind);
  return mapTable(profile, kind, await readTable(buffer, fileName, { sheet: spec.sheet ?? null, delimiter: spec.delimiter }));
}

// ---------- writing a file for a plan ----------

export interface NameParts { npi?: string | null; provider?: string | null; periodStart?: string | null; producedAt: Date; timezone?: string }

function localParts(at: Date, timezone = 'America/Los_Angeles') {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(at).map((p) => [p.type, p.value]));
  return { y: parts.year!, m: parts.month!, d: parts.day!, hh: parts.hour!, mi: parts.minute!, ss: parts.second! };
}

/** Fills a file-name pattern. The period placeholders ({MMYYYY}, {YYYYMM}) use the reporting month. */
export function fileNameFor(kind: FileKind, spec: FilePackaging, parts: NameParts): string {
  const ext = spec.format === 'xlsx' ? 'xlsx' : 'csv';
  const now = localParts(parts.producedAt, parts.timezone);
  const period = /^(\d{4})-(\d{2})/.exec(parts.periodStart ?? '');
  const py = period?.[1] ?? now.y;
  const pm = period?.[2] ?? now.m;
  const provider = (parts.provider ?? '').toUpperCase().replace(/[^A-Z0-9]+/g, '');
  const pattern = spec.fileName?.trim() || `${kind}_{NPI}_{YYYYMM}_{YYYYMMDD}.${ext}`;
  const name = pattern
    .replaceAll('{NPI}', parts.npi ?? '').replaceAll('{PROVIDER}', provider).replaceAll('{PROVIDERNAME}', provider)
    .replaceAll('{MMDDYYYYHHMMSS}', `${now.m}${now.d}${now.y}${now.hh}${now.mi}${now.ss}`).replaceAll('{MMDDYYYY}', `${now.m}${now.d}${now.y}`).replaceAll('{YYYYMMDD}', `${now.y}${now.m}${now.d}`)
    .replaceAll('{MMYYYY}', `${pm}${py}`).replaceAll('{YYYYMM}', `${py}${pm}`)
    .replace(/[^A-Za-z0-9._\- ]+/g, '').replace(/\s+/g, '_');
  return /\.[A-Za-z0-9]{2,5}$/.test(name) ? name : `${name}.${ext}`;
}

function fromStatewide(spec: FilePackaging, columnId: string, format: string, value: string): string {
  let out = value;
  const dateFormat = spec.dateFormat || STATEWIDE_DATE;
  if (DATE_FORMATS.has(format)) out = dateFromStatewide(out, dateFormat);
  else if (format === 'period' && dateFormat !== STATEWIDE_DATE) {
    const [from, to] = out.split('.');
    if (from && to) out = `${dateFromStatewide(from, dateFormat)}.${dateFromStatewide(to, dateFormat)}`;
  }
  const map = spec.valueMaps?.[columnId];
  if (map) {
    const hit = Object.entries(map).find(([, statewideValue]) => statewideValue === value);
    if (hit) out = hit[0];
  }
  return out;
}

/** The header row and every data row as text cells, in the plan's packaging. */
export function toCells(profile: Profile, kind: FileKind, rows: Row[], extras: Array<Record<string, string>> = []): string[][] {
  const spec = packagingOf(profile, kind);
  const slots = headerSlots(profile, kind);
  const formatOf = new Map(columnsOf(kind).map((c) => [c.id, c.format]));
  return [
    slots.map((s) => s.header),
    ...rows.map((row, i) => slots.map((s) => (s.columnId ? fromStatewide(spec, s.columnId, formatOf.get(s.columnId) ?? 'text', row[s.columnId] ?? '') : extras[i]?.[s.extra!.header] ?? ''))),
  ];
}

export async function writePlanFile(profile: Profile, kind: FileKind, rows: Row[], extras: Array<Record<string, string>> = []): Promise<{ buffer: Buffer; contentType: string }> {
  const spec = packagingOf(profile, kind);
  const cells = toCells(profile, kind, rows, extras);
  if (spec.format === 'xlsx') return { buffer: await writeXlsx([{ name: spec.sheet?.trim() || kind, rows: cells }]), contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' };
  return { buffer: writeCsv(cells, spec.delimiter ?? ','), contentType: 'text/csv; charset=utf-8' };
}

// ---------- starting points ----------

/** DHCS's own layout: its labels as headers, its order, its date style. Used as the copy source for every new plan. */
export function statewideDefault(): Profile {
  const files: Profile['files'] = {};
  for (const kind of FILE_KINDS) files[kind] = { enabled: true, format: 'xlsx', sheet: kind, header: 'label', dateFormat: STATEWIDE_DATE, route: 'not_set', cadences: [], extraColumns: [] };
  return { status: 'reference', confirmationRef: null, files };
}

/**
 * CenCal Health starting point. Only what CenCal's published ECM data sharing quick reference
 * (Form G) states is filled in: CSV files, their names and their timing. CenCal's column headers,
 * column order and any extra columns are NOT known, so DHCS's layout stands in and the profile is
 * "not confirmed". Form G predates the three closed-loop referral columns.
 */
const IDENTITY_COLUMNS = (): ExtraColumn[] => [
  { header: 'Medi-Cal Member Client Index Number (CIN)', source: 'member.cin', position: 'start', mutuallyAgreed: false, agreementRef: 'Proposed: confirm the header with the plan' },
  { header: 'Member Last Name', source: 'member.last_name', position: 'start', mutuallyAgreed: false, agreementRef: 'Proposed: confirm the header with the plan' },
  { header: 'Member First Name', source: 'member.first_name', position: 'start', mutuallyAgreed: false, agreementRef: 'Proposed: confirm the header with the plan' },
  { header: 'Member Date of Birth (MM/DD/YYYY)', source: 'member.date_of_birth', position: 'start', mutuallyAgreed: false, agreementRef: 'Proposed: confirm the header with the plan' },
];

export function cencalStarter(): Profile {
  const basis = 'CenCal Health ECM Data Sharing Quick Reference Guide (Form G). Not confirmed with CenCal for this agency.';
  const base = (fileName: string, cadences: Cadence[]): FilePackaging => ({ enabled: true, format: 'csv', delimiter: ',', header: 'label', dateFormat: STATEWIDE_DATE, route: 'sftp', fileName, cadences, extraColumns: [], notes: 'Column headers and order are not known. DHCS’s statewide layout is used until CenCal sends its template.' });
  return {
    status: 'not_confirmed', confirmationRef: null,
    files: {
      MIF: base('MIF_{NPI}_{PROVIDER}_M_{MMYYYY}_{MMDDYYYYHHMMSS}.csv', [
        { every: 'month', due: { kind: 'business_day', n: 1 }, label: 'Monthly file', basis, confirmed: false },
        { every: 'week', due: { kind: 'weekday', weekday: 5 }, label: 'Weekly additions', basis, confirmed: false },
      ]),
      // DHCS's return file layout starts at the homelessness indicator and carries no member identity, so the plan
      // could not tell whose row is whose. Every plan template seen adds the member's Medi-Cal ID and name; these are
      // proposed here and must be agreed with CenCal (with its exact headers) before the setup is confirmed.
      ECM_RTF: { ...base('PRTF_{NPI}_{PROVIDER}_{MMYYYY}_{MMDDYYYY}.csv', [{ every: 'month', due: { kind: 'last_business_week' }, reports: 'same_month', label: 'Monthly return file', basis, confirmed: false }]), extraColumns: IDENTITY_COLUMNS() },
      OUTREACH: base('PIOTF_{NPI}_{PROVIDER}_{MMYYYY}_{MMDDYYYY}.csv', [{ every: 'month', due: { kind: 'last_business_week' }, reports: 'same_month', label: 'Monthly outreach tracker', basis, confirmed: false }]),
      CS_AUTH: { enabled: false, format: 'csv', header: 'label', dateFormat: STATEWIDE_DATE, route: 'not_set', cadences: [], extraColumns: [], notes: 'CenCal’s Community Supports file names, timing and route are not known.' },
      CS_RTF: { enabled: false, format: 'csv', header: 'label', dateFormat: STATEWIDE_DATE, route: 'not_set', cadences: [], extraColumns: [], notes: 'CenCal’s Community Supports file names, timing and route are not known.' },
    },
  };
}

export const routeLabels: Record<Route, string> = { sftp: 'Secure file transfer (SFTP)', portal: 'Upload on the plan’s portal', secure_email: 'Secure email', not_set: 'Not set' };
