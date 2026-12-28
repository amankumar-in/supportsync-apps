// The three official exclusion lists (OIG, SAM.gov, Medi-Cal): reading their files, and looking one person up in them. No database and no screen here.
// The answer is only "no match", "possible match" or "could not check". A person decides every possible match. Precedent: Streamline Verify and
// ProviderTrust, which compare on names, former names, aliases, NPI and date of birth, and leave the decision to the employer.
import { createHash } from 'node:crypto';
import { inflateRawSync } from 'node:zlib';

export type Source = 'oig' | 'sam' | 'medical';
export const SOURCES: Source[] = ['oig', 'sam', 'medical'];
/** The app's own names of the same lists (dropdown list `wf_screening_list`). */
export const APP_LIST: Record<Source, string> = { oig: 'oig_leie', sam: 'sam', medical: 'medi_cal_suspended' };
export const sourceOf = (list: string): Source | null => SOURCES.find((s) => APP_LIST[s] === list) ?? null;
export const LIST_TITLE: Record<Source, string> = { oig: 'OIG exclusion list (LEIE)', sam: 'SAM.gov exclusions', medical: 'Medi-Cal Suspended and Ineligible Provider List' };

/** Our own limits, not official rules: after how many days a copy is too old to answer "no match", and how much smaller than the last one a file may be. */
export const LIMITS = { maxAgeDays: { oig: 45, sam: 8, medical: 60 } as Record<Source, number>, smallestShare: 0.9 };

export interface ListRecord {
  last: string; first: string; middle: string; business: string; /** Other names, parted by " | ". */ aka: string; dob: string | null; /** Taken from the OIG list, because this list has none. */ dobFrom?: 'oig';
  npi: string | null; npis?: string[]; state: string; city: string; address?: string; work: string; reason: string; since: string | null;
}
export interface ListVersion { id?: string; fileName: string; downloadName: string; sourceDate: string; lastModified: string | null; importedAt: string; importedBy: string; fingerprint: string; records: number }
export interface FoundList { source: Source; version: ListVersion; index: Map<string, ListRecord[]> }
export interface FormerName { first?: string | null; last: string }
export interface Person { first: string; middle?: string | null; last: string; dob?: string | null; npi?: string | null; formerNames?: FormerName[] }
export type BirthDate = 'same' | 'unknown' | 'different';
export interface Match { why: string; record: ListRecord; birthDate: BirthDate }
export interface ListAnswer { source: Source; namesSearched: string[]; result: 'no_match' | 'possible_match' | 'could_not_check'; reason?: string; matches: Match[]; version: ListVersion | null }

/** What is wrong with a list, in words that a person can act on. */
export class ListProblem extends Error {}

// ---------- Names ----------
const SUFFIX = new Set(['JR', 'SR', 'II', 'III', 'IV']);
const PARTICLE = new Set(['DE', 'DEL', 'LA', 'LAS', 'LOS', 'DA', 'DI', 'DOS', 'VAN', 'VON', 'DER', 'EL', 'AL', 'ST', 'SAN', 'LE', 'BIN', 'Y']);
/** Letters that do not break into a plain letter and an accent. */
const LETTERS: Record<string, string> = { Ø: 'O', Ł: 'L', Đ: 'D', Ð: 'D', Æ: 'AE', Œ: 'OE', ẞ: 'SS', Þ: 'TH' };

export function tokens(s: unknown): string[] {
  return String(s ?? '').toUpperCase().replace(/[ØŁĐÐÆŒẞÞ]/g, (c) => LETTERS[c]!).normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toUpperCase()
    .replace(/['’`.]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim().split(' ').filter((t) => t && !SUFFIX.has(t));
}
const joined = (s: unknown) => tokens(s).join('');

/** Every form of a last name to look up: the whole name, then each part of a name with two parts. */
export function lastNameForms(last: unknown): string[] {
  const t = tokens(last); const forms = new Set([t.join('')]);
  if (t.length > 1) for (const x of t) if (x.length > 1 && !PARTICLE.has(x)) forms.add(x);
  forms.delete(''); return [...forms];
}

function oneLetterOff(a: string, b: string): boolean {
  if (a === b) return true; if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0; while (i < a.length && a[i] === b[i]) i++;
  let j = 0; while (j < a.length - i && j < b.length - i && a[a.length - 1 - j] === b[b.length - 1 - j]) j++;
  if (Math.max(a.length, b.length) - i - j <= 1) return true;
  return a.length === b.length && a.length - i - j === 2 && a[i] === b[i + 1] && a[i + 1] === b[i]; // Two letters swapped.
}
function firstNameFits(a: unknown, b: unknown): boolean {
  const x = tokens(a); const y = tokens(b); const [p, q] = [x[0], y[0]];
  if (!p || !q) return true; // A missing first name cannot rule anybody out.
  if (x.join('') === y.join('') || p === q) return true;
  if (p.length === 1 || q.length === 1) return p[0] === q[0];
  return p.length >= 5 && q.length >= 5 && oneLetterOff(p, q);
}

// ---------- Reading the official files ----------
/** One row at a time: the SAM.gov file has about 170,000, so never all rows and all records at once. */
export function* csvRows(text: string): Generator<string[]> {
  let row: string[] = []; let i = 0; const n = text.length;
  while (i < n) {
    let cell: string;
    if (text[i] === '"') {
      let from = i + 1; let at: number; let extra = '';
      for (;;) { at = text.indexOf('"', from); if (at < 0) throw new ListProblem('The file is cut off or damaged.'); if (text[at + 1] !== '"') break; extra += text.slice(from, at + 1); from = at + 2; }
      cell = extra + text.slice(from, at); i = at + 1; const s = i; while (i < n && text[i] !== ',' && text[i] !== '\n') i++; cell += text.slice(s, i).replace(/\r$/, '');
    } else { const s = i; while (i < n && text[i] !== ',' && text[i] !== '\n') i++; cell = text.slice(s, i); if (text[i] !== ',' && cell.endsWith('\r')) cell = cell.slice(0, -1); }
    row.push(cell);
    if (text[i] === ',') { i++; if (i < n) continue; row.push(''); } else i++;
    if (row.some((x) => x.trim())) yield row; row = [];
  }
}
const day = (s: string) => (/^(?!0{8})\d{8}$/.test(s) ? `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6)}` : null);
const realNpi = (s: string | null | undefined): string | null => (s && /^\d{10}$/.test(s) && !/^0+$/.test(s) ? s : null);

type Get = (column: string) => string;
interface Layout { /** Columns by their exact names. */ need?: string[]; /** Columns by what they are called. */ find?: Record<string, RegExp>; must?: string[]; map: (g: Get) => ListRecord }
const LAYOUT: Record<Source, Layout> = {
  // Checked against the file of 2026-12-27.
  oig: {
    need: ['LASTNAME', 'FIRSTNAME', 'MIDNAME', 'BUSNAME', 'NPI', 'DOB', 'STATE', 'EXCLTYPE', 'EXCLDATE'],
    map: (g) => ({ last: g('LASTNAME'), first: g('FIRSTNAME'), middle: g('MIDNAME'), business: g('BUSNAME'), aka: '', dob: day(g('DOB')), npi: realNpi(g('NPI')), state: g('STATE'), city: g('CITY'), work: g('SPECIALTY') || g('GENERAL'), reason: g('EXCLTYPE'), since: day(g('EXCLDATE')) }),
  },
  // Checked against the file of November 2026. A business has "N/A" as the first name.
  medical: {
    must: ['address', 'work', 'since'], find: { last: /last.?name/i, first: /first.?name/i, middle: /middle/i, aka: /a\/?k\/?a|also known/i, address: /address/i, work: /provider.?type/i, numbers: /provider.?number/i, since: /date of suspension/i },
    map: (g) => {
      const v = (k: string) => (/^n\/?a$/i.test(g(k)) ? '' : g(k)); const person = v('first') !== '';
      return { last: person ? v('last') : '', first: v('first'), middle: v('middle'), business: person ? '' : v('last'), aka: v('aka').split(';').map((s) => s.trim()).filter(Boolean).join(' | '), dob: null, npi: null, npis: g('numbers').match(/\b1\d{9}\b/g) ?? [], state: '', city: '', address: v('address'), work: v('work'), reason: 'Suspended or ineligible',
        since: g('since').replace(/^(\d+)\/(\d+)\/(\d{4})$/, (_, m: string, d: string, y: string) => `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`) || null };
    },
  },
  // The daily public file (V2). Checked against the published layout of April 2026 and its sample file.
  sam: {
    must: ['business', 'aka', 'npi', 'reason', 'since'], find: { last: /^last( name)?$/i, first: /^first( name)?$/i, middle: /^middle( name)?$/i, business: /^name$/i, aka: /^cross-reference$/i, npi: /^npi$/i, state: /^state/i, city: /^city$/i, reason: /^exclusion type$/i, since: /^active date$/i },
    map: (g) => ({ last: g('last'), first: g('first'), middle: g('middle'), business: g('business'), aka: g('aka').replace(/^\(also\s+|\)$/gi, '').split(/[,;]/).map((s) => s.trim()).filter(Boolean).join(' | '), dob: null, npi: realNpi(g('npi')), state: g('state'), city: g('city'), work: '', reason: g('reason'), since: g('since').replace(/^(\d\d)\/(\d\d)\/(\d{4})$/, '$3-$1-$2') || null }),
  },
};

export interface ListFile { bytes: Uint8Array; fileName: string; /** The date the site gave with the file. */ sourceDate?: string; lastModified?: string | null }
export interface LoadBy { importedBy: string; importedAt: string; /** Of the copy in use now: a cut-off or older file is refused. */ lastCount?: number; lastDate?: string | null }

export const fingerprintOf = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

/** Opens a downloaded file or one that a person brought, a CSV or a ZIP with one. The records come one at a time; `settleList` says at the end whether the file may be used. */
export function openList(source: Source, file: ListFile): { fileName: string; fingerprint: string; records: Generator<ListRecord> } {
  const fingerprint = fingerprintOf(file.bytes); let { bytes, fileName } = file;
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) ({ bytes, fileName } = csvFromZip(bytes, source === 'sam' ? 500e6 : 80e6)); // An agency may bring the Medi-Cal file, and one that unpacks to more would stop the server for everybody.
  let text: string; try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { text = new TextDecoder('windows-1252').decode(bytes); }
  if (/^\s*</.test(text.slice(0, 2000))) throw new ListProblem('We got a web page instead of the list.');
  const layout = LAYOUT[source]; const rows = csvRows(text); const head = ((rows.next().value as string[] | undefined) ?? []).map((h) => h.trim());
  const at: Record<string, number> = layout.find ? Object.fromEntries(Object.entries(layout.find).map(([k, re]) => [k, head.findIndex((h) => re.test(h))])) : Object.fromEntries(head.map((h, i) => [h, i]));
  const missing = layout.find ? ['last', 'first', ...(layout.must ?? [])].filter((k) => at[k]! < 0) : (layout.need ?? []).filter((k) => !(k in at));
  if (missing.length) throw new ListProblem(`The columns of the file changed, or it is the wrong file. Missing: ${missing.join(', ')}.`);
  function* records(): Generator<ListRecord> { for (const r of rows) { if (r.length !== head.length) throw new ListProblem('Some rows are damaged.'); yield layout.map((n) => (r[at[n] ?? -1] ?? '').trim()); } }
  return { fileName, fingerprint, records: records() };
}
/** After the last record: refuses a file that is empty, cut off, older than the one in use, or of a day nobody can tell. `newest` is the latest date an entry of it carries. */
export function settleList(source: Source, file: ListFile, read: { fileName: string; fingerprint: string; count: number; newest: string }, by: LoadBy): ListVersion {
  if (!read.count) throw new ListProblem('The file is empty.');
  if (read.count < (by.lastCount ?? 0) * LIMITS.smallestShare) throw new ListProblem(`The file is much smaller than last time (${read.count} records, was ${by.lastCount}).`);
  const date = file.sourceDate ?? listDateOf(source, read.newest, read.fileName) ?? listDateOf(source, read.newest, file.fileName);
  if (!date || Number.isNaN(Date.parse(date))) throw new ListProblem(source === 'medical' ? 'We can’t tell which month this list is from. Keep the name the state gave the file.' : 'We can’t tell which day this list is from. Keep the name the file came with.');
  if (by.lastDate && Date.parse(date) < Date.parse(by.lastDate)) throw new ListProblem('This file is older than the one in use.');
  return { fileName: read.fileName, downloadName: file.fileName, sourceDate: new Date(date).toISOString(), lastModified: file.lastModified ?? null, importedAt: by.importedAt, importedBy: by.importedBy, fingerprint: read.fingerprint, records: read.count };
}
/** The whole list at once, for a small one. */
export function loadList(source: Source, file: ListFile, by: LoadBy): { version: ListVersion; records: ListRecord[] } {
  const read = openList(source, file); const records = [...read.records]; const newest = records.reduce((m, r) => (r.since && r.since > m ? r.since : m), '');
  return { records, version: settleList(source, file, { ...read, count: records.length, newest }, by) };
}

const MONTHS = 'january february march april may june july august september october november december'.split(' ');
/** For a file a person brought: the day it is from, out of its name or its newest entry. */
export function listDateOf(source: Source, newest: string, fileName = ''): string | undefined {
  if (source === 'oig') return newest ? `${newest.slice(0, 7)}-10T20:00:00Z` : undefined; // The newest exclusions of a monthly file start on the 20th, and the file comes out around the 10th.
  if (source === 'sam') { const d = /_(\d\d)(\d{3})(?!\d)/.exec(fileName); return d ? new Date(Date.UTC(2000 + Number(d[1]), 0, Number(d[2]), 20)).toISOString() : undefined; } // V2_26361 is day 361 of 2026.
  const m = new RegExp(`(${MONTHS.join('|')})\\D*(20\\d\\d)`).exec(fileName.toLowerCase());
  return m ? new Date(Date.UTC(Number(m[2]), MONTHS.indexOf(m[1]!) + 1, 0, 20)).toISOString() : undefined;
}

/** The CSV inside a ZIP: SAM.gov sends its daily file zipped. */
export function csvFromZip(bytes: Uint8Array, most = 500e6): { fileName: string; bytes: Uint8Array } {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength); const bad = () => new ListProblem('The ZIP file is damaged.');
  let end = bytes.length - 22; while (end >= 0 && v.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw bad();
  try {
    let p = v.getUint32(end + 16, true);
    for (let n = v.getUint16(end + 10, true); n > 0; n--) {
      const method = v.getUint16(p + 10, true); const size = v.getUint32(p + 20, true); const full = v.getUint32(p + 24, true); const len = v.getUint16(p + 28, true); const at = v.getUint32(p + 42, true);
      const fileName = new TextDecoder().decode(bytes.subarray(p + 46, p + 46 + len));
      if (/\.csv$/i.test(fileName)) {
        if (full > most) throw bad();
        const from = at + 30 + v.getUint16(at + 26, true) + v.getUint16(at + 28, true); const data = bytes.subarray(from, from + size);
        const out = method === 0 ? data : new Uint8Array(inflateRawSync(data, { maxOutputLength: Math.max(1, full) }));
        if (out.length !== full) throw bad(); return { fileName, bytes: out };
      }
      p += 46 + len + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
    }
  } catch { throw bad(); }
  throw new ListProblem('There’s no CSV file in that ZIP.');
}

// ---------- Finding a person ----------
/** The words a record is found by. They are saved with it, under an index. */
export function keysOf(rec: ListRecord): string[] {
  const k = new Set(lastNameForms(rec.last));
  if (!k.size) for (const t of tokens(`${rec.first} ${rec.middle ?? ''}`)) if (t.length > 1) k.add(t); // A few people are listed without a usable last name.
  for (const t of tokens(rec.aka)) if (t.length > 1) k.add(`AKA:${t}`);
  for (const n of rec.npis ?? [rec.npi]) if (n) k.add(`NPI:${n}`);
  return [...k];
}
const former = (p: Person) => (p.formerNames ?? []).map((n) => ({ first: n.first || p.first, last: n.last }));
/** The words to look up for one person. The records with any of these are all that `checkPerson` needs. */
export function keysToFind(person: Person): string[] {
  const k = new Set<string>(realNpi(person.npi) ? [`NPI:${person.npi}`] : []);
  for (const { last } of [person, ...former(person)]) for (const f of lastNameForms(last)) k.add(f).add(`AKA:${f}`);
  return [...k];
}
export function makeList(source: Source, records: ListRecord[], version: ListVersion): FoundList {
  const index = new Map<string, ListRecord[]>();
  for (const rec of records) for (const k of keysOf(rec)) { const a = index.get(k); if (a) a.push(rec); else index.set(k, [rec]); }
  return { source, version, index };
}

/**
 * SAM.gov and Medi-Cal give no birth dates, but many of their people are on the OIG list too, which does. This takes the OIG date only when the
 * full name and the place are the same and OIG has a single date for them. It helps whoever compares, and never takes a possible match away.
 */
export function borrowBirthDates(records: ListRecord[], known: Map<string, ListRecord[]>): number {
  const flat = (s: string) => ` ${tokens(s).join(' ')} `; let count = 0;
  for (const r of records) {
    r.dob = null; delete r.dobFrom; if (!r.last || !r.first) continue;
    const place = flat(r.address || `${r.city} ${r.state}`);
    const days = new Set((known.get(fullName(r)) ?? []).filter((o) => (r.address ? place.includes(flat(`${o.city} ${o.state}`)) : place === flat(`${o.city} ${o.state}`))).map((o) => o.dob));
    const [only] = [...days]; if (days.size === 1 && only) { r.dob = only; r.dobFrom = 'oig'; count++; }
  }
  return count;
}
export const fullName = (r: Pick<ListRecord, 'last' | 'first' | 'middle'>) => [r.last, r.first, r.middle].map((x) => tokens(x).join(' ')).join('|');
/** The people of the OIG list by full name, for `borrowBirthDates`. */
export function byFullName(oig: Iterable<ListRecord>): Map<string, ListRecord[]> {
  const known = new Map<string, ListRecord[]>();
  for (const r of oig) if (r.last && r.first && r.city && r.state) { const k = fullName(r); const a = known.get(k); if (a) a.push(r); else known.set(k, [r]); }
  return known;
}

/** Listed under, or hired under, a middle name. */
const goesBy = (middle: unknown, first: unknown) => { const [m] = tokens(middle); return m !== undefined && m.length > 2 && m === tokens(first)[0]; };
/** The first and the last name must stand in the same "also known as". */
const akaFits = (first: string, last: string, aka: string) => aka.split('|').some((one) => { const t = tokens(one); const i = t.indexOf(last); return i >= 0 && t.some((x, j) => j !== i && firstNameFits(first, x)); });
const ORDER: BirthDate[] = ['same', 'unknown', 'different'];

export function searchList(person: Person, list: FoundList): Match[] {
  const found = new Map<ListRecord, string>(); const keep = (rec: ListRecord, why: string) => { if (!found.has(rec)) found.set(rec, why); };
  if (realNpi(person.npi)) for (const r of list.index.get(`NPI:${person.npi}`) ?? []) keep(r, 'Same NPI');
  for (const n of [{ first: person.first, last: person.last }, ...former(person)]) {
    if (!joined(n.last) || !joined(n.first)) throw new ListProblem('A first and last name are needed.');
    for (const form of lastNameForms(n.last)) {
      for (const rec of list.index.get(form) ?? []) if (!lastNameForms(rec.last).length || firstNameFits(n.first, rec.first) || goesBy(person.middle, rec.first) || goesBy(rec.middle, n.first)) keep(rec, joined(n.last) === joined(rec.last) ? 'Same or similar name' : 'Part of the last name matches');
      for (const rec of list.index.get(`AKA:${form}`) ?? []) if (akaFits(n.first, form, rec.aka)) keep(rec, 'Listed under another name');
    }
  }
  return [...found].map(([record, why]): Match => ({ why, record, birthDate: !person.dob || !record.dob ? 'unknown' : person.dob === record.dob ? 'same' : 'different' })).sort((a, b) => ORDER.indexOf(a.birthDate) - ORDER.indexOf(b.birthDate));
}

export function listIsCurrent(source: Source, sourceDate: string, at: Date): boolean {
  const age = (at.getTime() - Date.parse(sourceDate)) / 864e5;
  return age >= (source === 'medical' ? -31 : -1) && age <= LIMITS.maxAgeDays[source]; // The Medi-Cal list is dated the last day of its month, so that of this month lies ahead.
}

/** A short code for one record, so that the one HR settled is known again without a copy of the listed person's details. It changes when the record does. */
export const recordCode = (r: ListRecord): string => createHash('sha256').update(JSON.stringify([r.last, r.first, r.middle, r.aka, r.city, r.state, r.address ?? '', r.reason, r.since])).digest('hex').slice(0, 32);

export const namesOf = (person: Person): string[] => [person, ...former(person)].map((n) => `${n.first} ${n.last}`);
/** One person against the lists. A list that is missing, too old or cannot be searched gives "could not check", never "no match". */
export function checkPerson(person: Person, lists: Partial<Record<Source, FoundList | null>>, at: Date, only: Source[] = SOURCES): ListAnswer[] {
  const namesSearched = namesOf(person);
  return only.map((source): ListAnswer => {
    const list = lists[source]; const base = { source, namesSearched, matches: [], version: list?.version ?? null };
    if (!list) return { ...base, result: 'could_not_check', reason: 'This list is not loaded yet.' };
    if (!listIsCurrent(source, list.version.sourceDate, at)) return { ...base, result: 'could_not_check', reason: 'Our copy of this list is too old.' };
    try { const matches = searchList(person, list); return { ...base, matches, result: matches.length ? 'possible_match' : 'no_match' }; } catch (e) { if (e instanceof ListProblem) return { ...base, result: 'could_not_check', reason: e.message }; throw e; }
  });
}
