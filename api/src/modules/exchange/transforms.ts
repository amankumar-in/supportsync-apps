// Value conversions used by column maps: dates, translation tables, joining, splitting, defaults.
// Kept free of database code so they can be tested and reused on their own.
import { dateToStatewide, isDateFormat, statewideToIso } from './packaging.js';

export type Transform =
  | { type: 'trim' } | { type: 'upper' } | { type: 'lower' } | { type: 'digits' }
  /** Reads a date written the given way (for example MM/DD/YYYY or YYYYMMDD). On export, writes it that way. */
  | { type: 'date'; format: string }
  /** A translation table: the file's value on the left, the record's value on the right. */
  | { type: 'map'; table: Record<string, string>; otherwise?: 'keep' | 'blank' | 'error' }
  | { type: 'default'; value: string } | { type: 'constant'; value: string }
  /** Joins this column with others, in order. */
  | { type: 'concat'; headers: string[]; separator?: string }
  /** Keeps one piece of a value split on a separator (1 is the first piece). */
  | { type: 'split'; separator: string; index: number };

export interface MapColumn { header: string; field: string; transforms?: Transform[] }
export interface MappingOptions { format?: 'csv' | 'xlsx'; sheet?: string | null; delimiter?: ',' | '|' | '\t' | ';' }
export interface Mapping { direction: 'import' | 'export'; object: string; columns: MapColumn[]; options?: MappingOptions }
export interface RowIssue { row: number; header: string | null; field: string | null; message: string }

export const find = (record: Record<string, string>, header: string) => {
  const wanted = header.trim().toLowerCase();
  const key = Object.keys(record).find((k) => k.trim().toLowerCase() === wanted);
  return key === undefined ? undefined : record[key];
};

/** Applies a column's conversions, in order, to one value read from a file. */
export function transformIn(value: string, transforms: Transform[], source: Record<string, string>): { value: string; error?: string } {
  let out = value;
  for (const t of transforms) {
    switch (t.type) {
      case 'trim': out = out.trim(); break;
      case 'upper': out = out.toUpperCase(); break;
      case 'lower': out = out.toLowerCase(); break;
      case 'digits': out = out.replace(/\D/g, ''); break;
      case 'default': if (!out.trim()) out = t.value; break;
      case 'constant': out = t.value; break;
      case 'concat': out = [out, ...t.headers.map((h) => find(source, h) ?? '')].map((v) => v.trim()).filter(Boolean).join(t.separator ?? ' '); break;
      case 'split': out = (out.split(t.separator)[t.index - 1] ?? '').trim(); break;
      case 'date': {
        if (!out.trim()) break;
        if (!isDateFormat(t.format)) return { value: out, error: `"${t.format}" is not a date style.` };
        const iso = statewideToIso(dateToStatewide(out, t.format));
        if (!iso) return { value: out, error: `"${out}" is not a date written as ${t.format}.` };
        out = iso;
        break;
      }
      case 'map': {
        if (!out.trim()) break;
        const hit = Object.keys(t.table).find((k) => k.trim().toLowerCase() === out.trim().toLowerCase());
        if (hit !== undefined) out = t.table[hit]!;
        else if (t.otherwise === 'blank') out = '';
        else if (t.otherwise === 'error') return { value: out, error: `"${out}" is not in the translation table.` };
        break;
      }
    }
  }
  return { value: out };
}

/** The reverse, for writing a file: translation tables are read right to left and dates are written in the given style. */
export function transformOut(value: string, transforms: Transform[]): string {
  let out = value;
  for (const t of [...transforms].reverse()) {
    if (t.type === 'upper') out = out.toUpperCase();
    else if (t.type === 'lower') out = out.toLowerCase();
    else if (t.type === 'digits') out = out.replace(/\D/g, '');
    else if (t.type === 'constant') out = t.value;
    else if (t.type === 'default' && !out) out = t.value;
    else if (t.type === 'map') { const hit = Object.entries(t.table).find(([, v]) => v === out); if (hit) out = hit[0]; }
    else if (t.type === 'date') {
      const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(out);
      if (m) out = t.format.replace('YYYY', m[1]!).replace('YY', m[1]!.slice(2)).replace('MM', m[2]!).replace('DD', m[3]!).replace(/\bM\b/, String(Number(m[2]))).replace(/\bD\b/, String(Number(m[3])));
    }
  }
  return out;
}

