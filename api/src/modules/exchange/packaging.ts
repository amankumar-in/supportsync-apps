// A plan's packaging of the statewide files, as settings. DHCS fixes the elements; a plan may vary
// only the packaging: file type, sheet name, header wording, column order, date style, its own
// spellings of codes, agreed extra columns, the file name, how often and by which route. A profile
// holds exactly that. A real plan's profile stays "not confirmed" until the plan confirms it.
import { codesOf, columnsOf, DATE_FORMATS, FILE_KINDS, FILE_NAMES, type FileKind } from './schema.js';
import { readTable, writeCsv, writeXlsx, type Delimiter, type Table, type TextStyle } from './table.js';
import type { Row } from './validate.js';

/** `fictional` is the sample plan of demos and tests: complete and never a real plan's. */
export type ProfileStatus = 'reference' | 'fictional' | 'not_confirmed' | 'confirmed';
export type Route = 'sftp' | 'portal' | 'secure_email' | 'not_set';

/** The public document a value comes from while the plan has not confirmed it. */
export interface PublicSource { title: string; date?: string | null; url?: string | null }

export interface Cadence {
  /** How often the file is expected. */
  every: 'month' | 'quarter' | 'week' | 'two_weeks' | 'as_agreed';
  /** Quarterly files: the month they are due in, counted from the start of the quarter (1 to 3), or from the quarter after it when they report on the one before. */
  quarterMonth?: 1 | 2 | 3;
  /** Which day it is due. */
  due: { kind: 'day_of_month'; day: number } | { kind: 'business_day'; n: number } | { kind: 'last_business_week' } | { kind: 'weekday'; weekday: number };
  /** The name of the file sent at this rhythm, when it differs from the file's usual one. */
  fileName?: string;
  /** What a member file of this rhythm lists. */
  scope?: 'full' | 'additions';
  source?: PublicSource | null;
  /** Which month (or quarter) the file reports on, relative to the one it is due in. */
  reports?: 'same_month' | 'previous_month';
  label?: string;
  /** Where this timing comes from, in words. */
  basis?: string;
  confirmed?: boolean;
}

export interface ExtraColumn {
  /** Suggested by the product for the plan to agree to. It stands in practice files only; nobody can add one this way. */
  proposed?: boolean;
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
  quoting?: TextStyle['quoting']; encoding?: TextStyle['encoding']; lineEnding?: TextStyle['lineEnding'];
  /** Other files whose empty tabs (headers only) the plan wants in the same workbook. */
  headerTabs?: FileKind[];
  /** What the authorization number in a member file covers. Unset: unknown, so it is kept as outreach until the plan says. */
  authorizationNumber?: { means: 'by_letter' | 'outreach' | 'services'; confirmed?: boolean };
  /** The public document the settings of this file come from. */
  source?: PublicSource | null;
  /** Column headers are DHCS's labels, or the short column ids. */
  header?: 'label' | 'id';
  order?: string[];
  rename?: Record<string, string>;
  extraColumns?: ExtraColumn[];
  /** The plan's date style, e.g. MM/DD/YYYY (statewide), YYYYMMDD, YYYY-MM-DD, M/D/YYYY. */
  dateFormat?: string;
  /** The plan's own spelling of a value, per column: { "Y": "1", "X": "0" } reads Y as 1 and writes 1 as Y. */
  valueMaps?: Record<string, Record<string, string>>;
  /** State codes this plan does not take, per column. A row with one is held; nothing is put in its place (PROG-244). */
  refusedCodes?: Record<string, string[]>;
  /** Codes this plan adds to the state's list, per column, in the files it sends. */
  extraCodes?: Record<string, Array<{ code: string; meaning: string }>>;
  /** File name with the parts of NAME_PARTS in braces. */
  fileName?: string;
  cadences?: Cadence[];
  route?: Route;
  notes?: string;
}

export interface Profile {
  status: ProfileStatus;
  confirmationRef?: string | null;
  /** The edition of the state's layout, per kind; the first one when nothing is said. */
  editions?: Partial<Record<FileKind, string>>;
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
  const ids = columnsOf(kind, profile.editions?.[kind]).map((c) => c.id);
  const order = packagingOf(profile, kind).order;
  return order?.length ? order : ids;
};

export interface HeaderSlot { header: string; columnId: string | null; extra: ExtraColumn | null }
/** The header row of a file in the plan's packaging, in order, with what each header means. */
export function headerSlots(profile: Profile, kind: FileKind): HeaderSlot[] {
  const spec = packagingOf(profile, kind);
  const byId = new Map(columnsOf(kind, profile.editions?.[kind]).map((c) => [c.id, c]));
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
    const ids = columnsOf(kind, profile.editions?.[kind]).map((c) => c.id);
    const order = spec.order?.length ? spec.order : ids;
    const missing = ids.filter((id) => !order.includes(id));
    if (missing.length) problems.push(`${kind}: ${missing.length} DHCS element${missing.length === 1 ? ' is' : 's are'} missing from the column order (${missing.slice(0, 3).join(', ')}${missing.length > 3 ? '…' : ''}). A plan may rename or move a DHCS element but may not drop it.`);
    if (new Set(order).size !== order.length) problems.push(`${kind}: a column is listed twice in the column order.`);
    const unknown = order.filter((id) => !ids.includes(id));
    if (unknown.length) problems.push(`${kind}: the column order names something that is not a DHCS element (${unknown.slice(0, 3).join(', ')}). Add it as an agreed extra column instead.`);
    for (const extra of spec.extraColumns ?? []) {
      if (!extra.header?.trim()) problems.push(`${kind}: an extra column has no header.`);
      // Only a column the product itself proposed may wait for the plan's word, in practice files; everything must be agreed before the setup is confirmed.
      else if (extra.mutuallyAgreed !== true && (profile.status === 'confirmed' || !extra.proposed)) problems.push(`${kind}: the extra column "${extra.header}" is not marked as agreed with the plan. DHCS allows extra columns only when both sides agree.`);
      else if (profile.status === 'confirmed' && !extra.agreementRef?.trim()) problems.push(`${kind}: the extra column "${extra.header}" needs a note of where it was agreed.`);
    }
    const heads = headerSlots({ ...profile, files: { ...profile.files, [kind]: { ...spec, order } } }, kind).map((s) => normalizeHeader(s.header));
    if (new Set(heads).size !== heads.length) problems.push(`${kind}: two columns have the same header.`);
    if (spec.dateFormat && !isDateFormat(spec.dateFormat)) problems.push(`${kind}: "${spec.dateFormat}" is not a date style. Use letters such as MM/DD/YYYY or YYYYMMDD.`);
    for (const [columnId, map] of Object.entries(spec.valueMaps ?? {})) {
      const column = columnsOf(kind, profile.editions?.[kind]).find((c) => c.id === columnId);
      if (!column) { problems.push(`${kind}: a value translation names an unknown column (${columnId}).`); continue; }
      const targets = Object.values(map);
      if (new Set(targets).size !== targets.length) problems.push(`${kind}: two plan values translate to the same statewide value in "${column.label}", so the file could not be written back.`);
      if (column.codes) {
        const allowed = codesOf(column.codes, kind, profile.editions?.[kind]).map((c) => c.code);
        const bad = targets.filter((t) => !allowed.includes(t));
        if (bad.length) problems.push(`${kind}: "${column.label}" translates to ${bad.join(', ')}, which is not a statewide value.`);
      }
    }
    for (const [columnId, codes] of Object.entries(spec.refusedCodes ?? {})) {
      const column = columnsOf(kind, profile.editions?.[kind]).find((c) => c.id === columnId); if (!column) { problems.push(`${kind}: codes the plan does not take name an unknown column (${columnId}).`); continue; }
      const known = column.codes ? codesOf(column.codes, kind, profile.editions?.[kind]).map((c) => c.code) : []; const bad = codes.filter((c) => column.codes && !known.includes(c)); if (bad.length) problems.push(`${kind}: “${column.label}” has no state code ${bad.join(', ')}.`);
      if (known.length && known.every((c) => codes.includes(c)) && column.requirement === 'Yes') problems.push(`${kind}: “${column.label}” is required, so the plan must take at least one of its codes.`);
    }
    for (const [columnId, codes] of Object.entries(spec.extraCodes ?? {})) {
      const column = columnsOf(kind, profile.editions?.[kind]).find((c) => c.id === columnId); if (!column) { problems.push(`${kind}: extra codes name an unknown column (${columnId}).`); continue; }
      const known = new Set([...(column.codes ? codesOf(column.codes, kind, profile.editions?.[kind]).map((c) => c.code) : []), ...Object.keys(spec.valueMaps?.[columnId] ?? {})]);
      for (const c of codes) { if (!c.code.trim() || !c.meaning.trim()) problems.push(`${kind}: an extra code of “${column.label}” needs a code and its meaning.`); else if (known.has(c.code)) problems.push(`${kind}: “${column.label}” already has the code ${c.code}.`); known.add(c.code); }
    }
    if (spec.headerTabs?.length) {
      if (spec.format !== 'xlsx') problems.push(`${kind}: empty tabs of other files need an Excel workbook.`);
      const tabs = [kind, ...spec.headerTabs].map((k) => (profile.files[k]?.sheet?.trim() || k).toLowerCase());
      if (new Set(tabs).size !== tabs.length) problems.push(`${kind}: two tabs of the workbook have the same name.`);
    }
    for (const pattern of [spec.fileName, ...(spec.cadences ?? []).map((c) => c.fileName)]) { const wrong = pattern ? namePatternProblem(pattern) : null; if (wrong) problems.push(`${kind}: ${wrong}`); }
    for (const c of spec.cadences ?? []) { const wrong = cadenceProblem(c); if (wrong) problems.push(`${kind}: ${wrong}`); }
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
  headers: string[]; sheet?: string; encoding?: string;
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
  const columns = columnsOf(kind, profile.editions?.[kind]);
  for (const column of columns) {
    for (const alias of [column.label, column.id]) if (!byHeader.has(normalizeHeader(alias))) byHeader.set(normalizeHeader(alias), { header: alias, columnId: column.id, extra: null });
  }
  const formatOf = new Map(columns.map((c) => [c.id, c.format]));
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
  return { rows, raw, extras, unexpectedHeaders, missingHeaders, columnsFound: [...seen], headers: table.headers, sheet: table.sheet, encoding: table.encoding };
}

export async function readPlanFile(profile: Profile, kind: FileKind, buffer: Buffer, fileName: string): Promise<MappedFile> {
  const spec = packagingOf(profile, kind);
  return mapTable(profile, kind, await readTable(buffer, fileName, { sheet: spec.sheet ?? null, delimiter: spec.delimiter, encoding: spec.encoding }));
}

// ---------- writing a file for a plan ----------

export interface NameParts { npi?: string | null; provider?: string | null; periodStart?: string | null; periodEnd?: string | null; producedAt: Date; timezone?: string }

function localParts(at: Date, timezone = 'America/Los_Angeles') {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(at).map((p) => [p.type, p.value]));
  return { y: parts.year!, m: parts.month!, d: parts.day!, hh: parts.hour!, mi: parts.minute!, ss: parts.second! };
}

/** Fills a file-name pattern. The period placeholders ({MMYYYY}, {YYYYMM}) use the reporting month. */
export function fileNameFor(kind: FileKind, spec: FilePackaging, parts: NameParts, own?: string | null): string {
  const ext = spec.format === 'xlsx' ? 'xlsx' : 'csv';
  const now = localParts(parts.producedAt, parts.timezone);
  const period = /^(\d{4})-(\d{2})/.exec(parts.periodStart ?? '');
  const py = period?.[1] ?? now.y;
  const pm = period?.[2] ?? now.m;
  const provider = (parts.provider ?? '').toUpperCase().replace(/[^A-Z0-9]+/g, '');
  const end = /^(\d{4})-(\d{2})-(\d{2})/.exec(parts.periodEnd ?? parts.periodStart ?? '');
  const pattern = own?.trim() || spec.fileName?.trim() || `${kind}_{NPI}_{YYYYMM}_{YYYYMMDD}.${ext}`;
  const name = pattern
    .replaceAll('{NPI}', parts.npi ?? '').replaceAll('{PROVIDER}', provider).replaceAll('{PROVIDERNAME}', provider)
    .replaceAll('{PERIOD_MMDDYYYY}', end ? `${end[2]}${end[3]}${end[1]}` : `${now.m}${now.d}${now.y}`)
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

// ---------- file names ----------

/** What a file name can be built from, with an example of each part. */
export const NAME_PARTS: Array<{ value: string; label: string }> = [
  { value: 'NPI', label: 'Your NPI' }, { value: 'PROVIDER', label: 'Your name, without spaces' }, { value: 'MMYYYY', label: 'Month reported, 062026' }, { value: 'YYYYMM', label: 'Month reported, 202606' }, { value: 'PERIOD_MMDDYYYY', label: 'Last day reported, 06302026' },
  { value: 'MMDDYYYY', label: 'Day made, 07012026' }, { value: 'YYYYMMDD', label: 'Day made, 20260701' }, { value: 'MMDDYYYYHHMMSS', label: 'Day and time made, 07012026093000' },
];
const PART: Record<string, string> = { NPI: '\\d{10}', PROVIDER: "[A-Za-z0-9 .,&'()-]+?", PROVIDERNAME: "[A-Za-z0-9 .,&'()-]+?", MMYYYY: '\\d{6}', YYYYMM: '\\d{6}', PERIOD_MMDDYYYY: '\\d{8}', MMDDYYYY: '\\d{8}', YYYYMMDD: '\\d{8}', MMDDYYYYHHMMSS: '\\d{14}' };
function namePatternProblem(pattern: string): string | null {
  const unknown = [...pattern.matchAll(/\{([^}]*)\}/g)].map((m) => m[1]!).find((x) => !PART[x]); if (unknown !== undefined) return `the file name uses {${unknown}}, which is not a part the product can fill in.`;
  return /[\\/:*?"<>|]/.test(pattern) ? 'the file name holds a character that file names cannot have.' : null;
}
/** Whether a name follows a pattern, and the period it states. Case, and the ending of the file, do not matter. */
export function matchName(pattern: string, name: string): { period: string | null } | null {
  const strip = (x: string) => x.trim().replace(/\.(csv|xlsx|txt)$/i, ''); const names: string[] = [];
  const source = strip(pattern).split(/(\{[^}]*\})/).map((x) => { const part = /^\{(.*)\}$/.exec(x)?.[1]; if (part === undefined) return escapeRegex(x).replace(/\s+/g, '[ _]+'); names.push(part); return `(${PART[part] ?? '.+?'})`; }).join('');
  const m = new RegExp(`^${source}$`, 'i').exec(strip(name).replace(/^PRACTICE_/i, '')); if (!m) return null;
  const get = (part: string) => { const i = names.indexOf(part); return i < 0 ? null : m[i + 1]!; };
  const month = get('MMYYYY'); const month2 = get('YYYYMM'); const last = get('PERIOD_MMDDYYYY');
  const day = last ? `${last.slice(4)}-${last.slice(0, 2)}-${last.slice(2, 4)}` : month ? `${month.slice(2)}-${month.slice(0, 2)}-01` : month2 ? `${month2.slice(0, 4)}-${month2.slice(4)}-01` : null;
  return { period: day && statewideToIso(isoToStatewide(day)) };
}
/** Which file a name announces in this plan's setup. The pattern of a rhythm (a weekly name) counts before the file's usual one. */
export function recognizeName(profile: Profile, name: string): { kind: FileKind; cadence: Cadence | null; period: string | null } | null {
  for (const kind of FILE_KINDS) {
    const spec = profile.files[kind]; if (!spec || spec.enabled === false) continue;
    for (const c of spec.cadences ?? []) { const hit = c.fileName ? matchName(c.fileName, name) : null; if (hit) return { kind, cadence: c, period: hit.period }; }
    const hit = spec.fileName ? matchName(spec.fileName, name) : null; if (hit) return { kind, cadence: (spec.cadences ?? []).find((c) => !c.fileName) ?? null, period: hit.period };
  }
  return null;
}

/** Timings that could never come due as written. */
function cadenceProblem(c: Cadence): string | null {
  if (c.every === 'as_agreed') return null;
  if (['week', 'two_weeks'].includes(c.every)) return c.due?.kind === 'weekday' && c.due.weekday >= 0 && c.due.weekday <= 6 ? null : 'a weekly file needs a day of the week.';
  if (c.due?.kind === 'weekday' || !c.due) return 'a monthly or quarterly file needs a day of the month, a business day or the last business week.';
  if (c.every === 'quarter' && ![1, 2, 3].includes(c.quarterMonth ?? 0)) return 'a quarterly file needs the month of the quarter it is due in.';
  if (c.due.kind === 'day_of_month' && !(c.due.day >= 1 && c.due.day <= 31)) return 'the day of the month must be from 1 to 31.'; if (c.due.kind === 'business_day' && !(c.due.n >= 1 && c.due.n <= 23)) return 'the business day must be from 1 to 23.';
  return null;
}

// ---------- what to ask the plan ----------

/** DHCS added the three columns of the closed loop to both return files with these editions; a template from before does not have them. */
const LOOP_LABELS = /^(Referral Status|Date of Referral Status|Reason for Referral Loop Closure)/i; const LOOP_SINCE = '2024-12-01';
export const loopColumns = (kind: FileKind, version?: string | null) => columnsOf(kind, version).filter((c) => LOOP_LABELS.test(c.label));
/** Return files whose template must be asked for again: the plan's published one is older than the closed loop, or the template on file lacks its columns. */
export function templatesToAskFor(profile: Profile): Array<{ kind: FileKind; why: string }> {
  if (profile.status !== 'not_confirmed') return [];
  return (['ECM_RTF', 'CS_RTF'] as FileKind[]).flatMap((kind) => {
    const spec = profile.files[kind]; if (!spec || spec.enabled === false) return []; const date = spec.source?.date;
    return date && date < LOOP_SINCE ? [{ kind, why: `${spec.source!.title} is older than the three referral columns of the ${FILE_NAMES[kind].name}. Ask the plan for its current template.` }] : [];
  });
}

/** A plan's own blank template, read into settings: which column each header means, its order, and what is left to clear up. */
export function readTemplate(kind: FileKind, table: Table, version?: string | null): { packaging: Pick<FilePackaging, 'format' | 'sheet' | 'header' | 'order' | 'rename'>; unknown: Array<{ header: string; position: 'start' | 'end' }>; missing: Array<{ id: string; label: string }>; loopMissing: boolean } {
  const cols = columnsOf(kind, version); const plain = (x: string) => normalizeHeader(x).replace(/\((mm|yyyy|cin)[^)]*\)/g, '').replace(/[^a-z0-9]+/g, ' ').trim(); const used = new Set<string>();
  const found = table.headers.map((h) => { const hit = cols.find((c) => !used.has(c.id) && (normalizeHeader(c.label) === normalizeHeader(h) || c.id.toLowerCase() === h.trim().toLowerCase())) ?? cols.find((c) => !used.has(c.id) && plain(c.label) === plain(h)); if (hit) used.add(hit.id); return { h: h.trim(), hit }; });
  const first = found.findIndex((x) => x.hit); const missing = cols.filter((c) => !used.has(c.id));
  const rename = Object.fromEntries(found.filter((x) => x.hit && x.h !== x.hit.label).map((x) => [x.hit!.id, x.h])); const order = [...found.filter((x) => x.hit).map((x) => x.hit!.id), ...missing.map((c) => c.id)];
  return {
    packaging: { format: table.sheet ? 'xlsx' : 'csv', ...(table.sheet ? { sheet: table.sheet } : {}), header: 'label', order: order.every((id, i) => id === cols[i]?.id) ? [] : order, rename },
    unknown: found.flatMap((x, i) => (x.hit || !x.h ? [] : [{ header: x.h, position: i < first || first < 0 ? 'start' as const : 'end' as const }])), missing: missing.map((c) => ({ id: c.id, label: c.label })), loopMissing: missing.some((c) => LOOP_LABELS.test(c.label)),
  };
}

/** The header row and every data row as text cells, in the plan's packaging. */
export function toCells(profile: Profile, kind: FileKind, rows: Row[], extras: Array<Record<string, string>> = []): string[][] {
  const spec = packagingOf(profile, kind);
  const slots = headerSlots(profile, kind);
  const formatOf = new Map(columnsOf(kind, profile.editions?.[kind]).map((c) => [c.id, c.format]));
  return [
    slots.map((s) => s.header),
    ...rows.map((row, i) => slots.map((s) => (s.columnId ? fromStatewide(spec, s.columnId, formatOf.get(s.columnId) ?? 'text', row[s.columnId] ?? '') : extras[i]?.[s.extra!.header] ?? ''))),
  ];
}

export async function writePlanFile(profile: Profile, kind: FileKind, rows: Row[], extras: Array<Record<string, string>> = []): Promise<{ buffer: Buffer; contentType: string }> {
  const spec = packagingOf(profile, kind);
  const cells = toCells(profile, kind, rows, extras);
  if (spec.format === 'xlsx') return { buffer: await writeXlsx([{ name: spec.sheet?.trim() || kind, rows: cells }, ...(spec.headerTabs ?? []).filter((k) => k !== kind).map((k) => ({ name: profile.files[k]?.sheet?.trim() || k, rows: [headerSlots(profile, k).map((s) => s.header)] }))]), contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' };
  return { buffer: writeCsv(cells, spec.delimiter ?? ',', spec), contentType: `text/csv; charset=${spec.encoding === 'windows-1252' ? 'windows-1252' : 'utf-8'}` };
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
const PROPOSED = { position: 'start', mutuallyAgreed: false, proposed: true, agreementRef: '' } as const;
const IDENTITY_COLUMNS = (): ExtraColumn[] => [
  { header: 'Medi-Cal Member Client Index Number (CIN)', source: 'member.cin', ...PROPOSED },
  { header: 'Member Last Name', source: 'member.last_name', ...PROPOSED },
  { header: 'Member First Name', source: 'member.first_name', ...PROPOSED },
  { header: 'Member Date of Birth (MM/DD/YYYY)', source: 'member.date_of_birth', ...PROPOSED },
];

/** The plan's published guide, read on its website on Dec 24, 2026. Its form number carries the date January 2023. */
const FORM_G: PublicSource = { title: 'CenCal Health, ECM Data Sharing Quick Reference Guide (Form G, P-MM-ECMDRQRGF-0123)', date: '2023-01-01', url: 'https://www.cencalhealth.org/wp-content/uploads/2025/01/ecm-data-sharing-quick-reference-guide-form-g20221230-tagged.pdf' };

export function cencalStarter(): Profile {
  const base = (fileName: string, cadences: Cadence[]): FilePackaging => ({ enabled: true, format: 'csv', delimiter: ',', header: 'label', dateFormat: STATEWIDE_DATE, route: 'not_set', fileName, source: FORM_G, cadences: cadences.map((c) => ({ ...c, source: FORM_G, confirmed: false })), extraColumns: [], notes: 'Column headers, their order and the route are not published. The statewide layout stands in until the plan sends its template.' });
  const cs = (): FilePackaging => ({ enabled: false, format: 'csv', header: 'label', dateFormat: STATEWIDE_DATE, route: 'not_set', cadences: [], extraColumns: [], notes: 'File names, timing and route for Community Supports are not published.' });
  return {
    status: 'not_confirmed', confirmationRef: null,
    files: {
      MIF: { ...base('MIF_{NPI}_{PROVIDER}_M_{MMYYYY}_{MMDDYYYYHHMMSS}.csv', [
        { every: 'month', due: { kind: 'business_day', n: 1 }, label: 'Monthly file', scope: 'full' },
        // The guide says weekly and names no day, so nothing is called late; the name still tells the two files apart.
        { every: 'as_agreed', due: { kind: 'weekday', weekday: 5 }, label: 'Weekly additions', fileName: 'MIF_{NPI}_{PROVIDER}_W_{PERIOD_MMDDYYYY}_{MMDDYYYYHHMMSS}.csv', scope: 'additions' },
      // The plan's ECM guide: a number with A is for outreach, one with W, asked for on its portal, for services.
      ]), authorizationNumber: { means: 'by_letter', confirmed: false } },
      // DHCS's return file layout starts at the homelessness indicator and carries no member identity, so the plan
      // could not tell whose row is whose. Every plan template seen adds the member's Medi-Cal ID and name; these are
      // proposed here and must be agreed with the plan (with its exact headers) before the setup is confirmed.
      ECM_RTF: { ...base('PRTF_{NPI}_{PROVIDER}_{MMYYYY}_{MMDDYYYY}.csv', [{ every: 'month', due: { kind: 'last_business_week' }, reports: 'same_month', label: 'Monthly return file' }]), extraColumns: IDENTITY_COLUMNS() },
      OUTREACH: base('PIOTF_{NPI}_{PROVIDER}_{MMYYYY}_{MMDDYYYY}.csv', [{ every: 'month', due: { kind: 'last_business_week' }, reports: 'same_month', label: 'Monthly outreach tracker' }]),
      CS_AUTH: cs(), CS_RTF: cs(),
    },
  };
}

/** An empty setup for a real plan: the statewide columns and nothing else, so that every choice is one the plan gave. */
export function blankPlan(): Profile {
  const files: Profile['files'] = {}; for (const kind of FILE_KINDS) files[kind] = { enabled: false, header: 'label', dateFormat: STATEWIDE_DATE, route: 'not_set', cadences: [], extraColumns: [] };
  return { status: 'not_confirmed', confirmationRef: null, files };
}

/** The made-up plan of demos and tests. It differs from the statewide layout in every way a plan may, so that each setting is seen at work. */
export const SAMPLE_PLAN = 'Sample Health Plan (fictional)';
export function samplePlan(): Profile {
  const agreed = 'Made-up agreement of the sample plan'; const id: ExtraColumn[] = IDENTITY_COLUMNS().map(({ proposed: _, ...x }) => ({ ...x, mutuallyAgreed: true, agreementRef: agreed }));
  const file = (over: FilePackaging): FilePackaging => ({ enabled: true, format: 'xlsx', header: 'label', dateFormat: STATEWIDE_DATE, route: 'sftp', extraColumns: [], ...over, cadences: (over.cadences ?? []).map((c) => ({ ...c, confirmed: true })) });
  return {
    status: 'fictional', confirmationRef: agreed,
    files: {
      MIF: file({ format: 'csv', delimiter: '|', quoting: 'all', fileName: 'SHP_MIF_{NPI}_M_{MMYYYY}.csv', cadences: [{ every: 'month', due: { kind: 'day_of_month', day: 5 }, label: 'Monthly file', scope: 'full' }, { every: 'week', due: { kind: 'weekday', weekday: 1 }, label: 'Weekly additions', fileName: 'SHP_MIF_{NPI}_W_{PERIOD_MMDDYYYY}.csv', scope: 'additions' }] }),
      ECM_RTF: file({ sheet: 'Return', headerTabs: ['OUTREACH'], fileName: 'SHP_ECM_RETURN_{NPI}_{YYYYMM}.xlsx', extraColumns: id, cadences: [{ every: 'month', due: { kind: 'day_of_month', day: 15 }, reports: 'previous_month', label: 'Monthly return file' }] }),
      OUTREACH: file({ sheet: 'Outreach', dateFormat: 'YYYY-MM-DD', fileName: 'SHP_OUTREACH_{NPI}_{YYYYMM}.xlsx', cadences: [{ every: 'month', due: { kind: 'business_day', n: 10 }, reports: 'previous_month', label: 'Monthly outreach file' }] }),
      CS_AUTH: file({ sheet: 'Authorizations', fileName: 'SHP_CS_AUTH_{NPI}_{YYYYMMDD}.xlsx', cadences: [{ every: 'two_weeks', due: { kind: 'weekday', weekday: 3 }, label: 'Every two weeks' }] }),
      CS_RTF: file({ sheet: 'CS Return', fileName: 'SHP_CS_RETURN_{NPI}_{YYYYMM}.xlsx', cadences: [{ every: 'quarter', quarterMonth: 1, due: { kind: 'day_of_month', day: 15 }, reports: 'previous_month', label: 'Quarterly return file' }] }),
    },
  };
}

export const routeLabels: Record<Route, string> = { sftp: 'Secure file transfer (SFTP)', portal: 'Upload on the plan’s portal', secure_email: 'Secure email', not_set: 'Not set' };
