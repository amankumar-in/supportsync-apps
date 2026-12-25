// Reading and writing X12 EDI text. A file is segments ("NM1*85*2*NAME~"), each made of elements
// separated by "*"; some elements are composites with parts separated by ":". The envelope is
// ISA/IEA (interchange) > GS/GE (group) > ST/SE (transaction set).

export interface Delimiters { element: string; component: string; segment: string; repetition: string }
export const defaultDelimiters: Delimiters = { element: '*', component: ':', segment: '~', repetition: '^' };

export interface Segment {
  id: string;
  /** Elements, with el[0] the segment id, so el[1] is the first data element (NM101). */
  el: string[];
  /** Position in the whole file, starting at 1. */
  index: number;
  /** Position inside its transaction set, counting ST as 1 (what a 999 reports). */
  position: number;
}

export interface TransactionSet { id: string; control: string; version: string; segments: Segment[] }
export interface ParsedInterchange {
  delimiters: Delimiters;
  isa: Segment | null;
  gs: Segment[];
  sets: TransactionSet[];
  segments: Segment[];
}

export class X12Error extends Error {}

/** Finds the separators from the fixed-width ISA header (element separator is the 4th character, and so on). */
export function detectDelimiters(text: string): Delimiters {
  const t = text.replace(/^\uFEFF/, '').trimStart();
  if (!t.startsWith('ISA') || t.length < 106) return defaultDelimiters;
  const element = t[3]!;
  const parts = t.split(element);
  // ISA has 16 elements; the 16th is one character (component separator) followed by the segment terminator.
  if (parts.length < 17) return defaultDelimiters;
  const isa16 = parts[16]!;
  const component = isa16[0] ?? ':';
  let segment = isa16[1] ?? '~';
  if (segment === '\r' || segment === '\n') segment = '\n';
  const isa11 = parts[11] ?? '^';
  const repetition = isa11.length === 1 && !/[A-Za-z0-9 ]/.test(isa11) ? isa11 : '^';
  return { element, component, segment, repetition };
}

export function parseX12(text: string): ParsedInterchange {
  const clean = text.replace(/^\uFEFF/, '').trim();
  if (!clean) throw new X12Error('The file is empty.');
  const delimiters = detectDelimiters(clean);
  const raw = clean.split(delimiters.segment).map((s) => s.replace(/[\r\n]+/g, '').trim()).filter(Boolean);
  const segments: Segment[] = [];
  const sets: TransactionSet[] = [];
  const gs: Segment[] = [];
  let isa: Segment | null = null;
  let current: TransactionSet | null = null;
  let version = '';
  for (const [i, line] of raw.entries()) {
    const el = line.split(delimiters.element);
    const seg: Segment = { id: el[0]!.toUpperCase(), el, index: i + 1, position: 0 };
    segments.push(seg);
    if (seg.id === 'ISA') isa = seg;
    else if (seg.id === 'GS') { gs.push(seg); version = el[8] ?? ''; }
    else if (seg.id === 'ST') { current = { id: el[1] ?? '', control: el[2] ?? '', version: el[3] || version, segments: [] }; sets.push(current); }
    if (current) { seg.position = current.segments.length + 1; current.segments.push(seg); }
    if (seg.id === 'SE') current = null;
  }
  if (!sets.length) throw new X12Error('This does not look like an X12 file: no transaction (ST segment) was found.');
  return { delimiters, isa, gs, sets, segments };
}

/** Why a file is not whole: a closing segment is missing, or a count or control number does not agree (a transfer that was cut off). Null when it is whole. */
export function x12Incomplete(text: string): string | null {
  const clean = text.replace(/^\uFEFF/, '').trim();
  const d = detectDelimiters(clean);
  const same = (a: string | undefined, b: string | undefined) => (a ?? '').trim().replace(/^0+/, '') === (b ?? '').trim().replace(/^0+/, '');
  type Open = { el: string[]; inside: number };
  let isa: Open | null = null; let gs: Open | null = null; let st: Open | null = null;
  const bad = (why: string) => `The file is not complete: ${why} Nothing in it was applied. Ask for the file again.`;
  for (const line of clean.split(d.segment).map((s) => s.replace(/[\r\n]+/g, '').trim()).filter(Boolean)) {
    const el = line.split(d.element); const id = el[0]!.toUpperCase();
    if (st) st.inside += 1;
    if (id === 'ISA') { if (isa) return bad('one envelope starts before the one before it ends.'); isa = { el, inside: 0 }; }
    else if (id === 'GS') { if (gs) return bad('the end of a group (GE) is missing.'); gs = { el, inside: 0 }; if (isa) isa.inside += 1; }
    else if (id === 'ST') { if (st) return bad('the end of a transaction (SE) is missing.'); st = { el, inside: 1 }; if (gs) gs.inside += 1; }
    else if (id === 'SE') { if (!st || Number(el[1]) !== st.inside || !same(el[2], st.el[2])) return bad('a transaction does not have the number of lines its end states.'); st = null; }
    else if (id === 'GE') { if (st) return bad('the end of a transaction (SE) is missing.'); if (!gs || Number(el[1]) !== gs.inside || !same(el[2], gs.el[6])) return bad('a group does not have the number of transactions its end states.'); gs = null; }
    else if (id === 'IEA') { if (st || gs) return bad('the end of a group or transaction is missing.'); if (!isa || Number(el[1]) !== isa.inside || !same(el[2], isa.el[13])) return bad('the envelope does not have the number of groups its end states.'); isa = null; }
  }
  if (st) return bad('the end of a transaction (SE) is missing.');
  if (gs) return bad('the end of a group (GE) is missing.');
  if (isa) return bad('the end of the file (IEA) is missing.');
  return null;
}

export const comp = (value: string | undefined, d: Delimiters) => (value ?? '').split(d.component);
export const num = (value: string | undefined) => { const n = Number(value); return value !== undefined && value !== '' && Number.isFinite(n) ? n : 0; };
/** CCYYMMDD (or YYMMDD) to YYYY-MM-DD. */
export const dateOf = (value: string | undefined): string | null => {
  if (!value) return null;
  const v = value.length === 6 ? `20${value}` : value.slice(0, 8);
  return /^\d{8}$/.test(v) ? `${v.slice(0, 4)}-${v.slice(4, 6)}-${v.slice(6, 8)}` : null;
};

// ---------- Writing ----------

/** Makes a value safe for an element: upper case, basic characters only, never a separator. */
export function clean(value: unknown, max = 80): string {
  if (value === null || value === undefined) return '';
  return String(value)
    .normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[~*:^|<>\\\r\n\t]/g, ' ')
    .replace(/[^\x20-\x7E]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max)
    .trim();
}
export const digits = (value: unknown) => String(value ?? '').replace(/\D/g, '');
export const ymd = (date: string) => date.slice(0, 10).replace(/-/g, '');
/** Amounts and quantities: no thousands separators, no trailing zeros, at most two decimals. */
export const amount = (value: number) => {
  const text = (Math.round((value + Number.EPSILON) * 100) / 100).toFixed(2).replace(/\.?0+$/, '');
  return text === '-0' || text === '' ? '0' : text;
};

/** Joins elements into a segment, dropping empty elements at the end. */
export function seg(id: string, ...elements: Array<string | number | null | undefined>): string {
  const parts = elements.map((e) => (e === null || e === undefined ? '' : String(e)));
  while (parts.length && parts[parts.length - 1] === '') parts.pop();
  return [id, ...parts].join('*');
}
/** Joins parts into a composite, dropping empty parts at the end. */
export function composite(...parts: Array<string | null | undefined>): string {
  const list = parts.map((p) => p ?? '');
  while (list.length && list[list.length - 1] === '') list.pop();
  return list.join(':');
}

export const pad = (value: string, length: number) => value.slice(0, length).padEnd(length, ' ');
export const controlNumber = (value: number, length = 9) => String(value % 10 ** length).padStart(length, '0');
