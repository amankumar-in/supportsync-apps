// Reads a driver license or state ID card. The barcode on the back follows the AAMVA DL/ID card design standard, so its
// values are exact; the printed front is the fallback. Sex on the card is not offered: it is not sex at birth.
import { properName, readDate, type OcrLine, type Side } from './read-card.js';

export type IdField = 'first_name' | 'middle_name' | 'last_name' | 'date_of_birth' | 'street' | 'city' | 'state' | 'zip';
export interface IdSuggestion { field: IdField; value: string; confidence: 'high' | 'check'; side: Side; from: string }
export interface IdReading { source: 'barcode' | 'text' | null; expires_on: string | null; suggestions: IdSuggestion[] }

const ELEMENTS: Record<string, IdField> = { DAC: 'first_name', DCT: 'first_name', DAD: 'middle_name', DCS: 'last_name', DAB: 'last_name', DBB: 'date_of_birth', DAG: 'street', DAI: 'city', DAJ: 'state', DAK: 'zip' };
/** US cards write MMDDYYYY; Canadian ones YYYYMMDD. */
const aamvaDate = (v: string): string | null => {
  const m = /^(\d{2})(\d{2})(\d{4})$/.exec(v);
  if (!m) return null;
  return Number(m[1]) <= 12 ? readDate(`${m[1]}/${m[2]}/${m[3]}`) : readDate(`${v.slice(4, 6)}/${v.slice(6)}/${v.slice(0, 4)}`);
};

export function readAamva(payload: string): IdReading | null {
  if (!/ANSI |AAMVA/.test(payload)) return null;
  const values = new Map<string, string>();
  // The first element follows the subfile code (DL or ID) with no line break before it.
  for (const line of payload.replace(/(DL|ID)(?=D[A-Z]{2})/g, '$1\n').split(/[\n\r\x1e]+/)) {
    const m = /^([A-Z]{3})(.*)$/.exec(line.trim());
    if (m && !values.has(m[1]!)) values.set(m[1]!, m[2]!.trim());
  }
  const suggestions: IdSuggestion[] = [];
  for (const [code, field] of Object.entries(ELEMENTS)) {
    const raw = values.get(code);
    if (!raw || /^(NONE|UNAVL?|N\/A)$/i.test(raw) || suggestions.some((s) => s.field === field)) continue;
    const value = field === 'date_of_birth' ? aamvaDate(raw) : field === 'zip' ? raw.replace(/\D/g, '').replace(/^(\d{5})(\d{4})$/, (_, a: string, b: string) => (b === '0000' ? a : `${a}-${b}`)).slice(0, 10)
      : field === 'state' ? raw.slice(0, 2).toUpperCase() : field === 'street' || field === 'city' ? raw.toLowerCase().replace(/(^|[\s-])(\p{L})/gu, (_, a: string, b: string) => a + b.toUpperCase()) : properName(raw);
    if (value) suggestions.push({ field, value, confidence: 'high', side: 'back', from: 'Barcode' });
  }
  return suggestions.length ? { source: 'barcode', expires_on: aamvaDate(values.get('DBA') ?? ''), suggestions } : null;
}

/** The printed front of a California card: LN, FN, DOB and EXP, with the address under the name. */
export function readIdText(lines: OcrLine[]): IdReading {
  const out: IdSuggestion[] = []; let expires: string | null = null;
  const rows = lines.map((l) => ({ text: l.words.map((w) => w.text).join(' ') }));
  const put = (field: IdField, value: string | null | undefined, row: { text: string }) => { if (value && !out.some((s) => s.field === field)) out.push({ field, value, confidence: 'check', side: 'front', from: row.text }); };
  rows.forEach((row, i) => {
    const last = /\bLN\s+([A-Z'’ -]{2,})/.exec(row.text); if (last) put('last_name', properName(last[1]!), row);
    const first = /\bFN\s+([A-Z'’ -]{2,})/.exec(row.text);
    if (first) {
      const [given, ...middle] = first[1]!.trim().split(/\s+/);
      put('first_name', properName(given!), row); if (middle.length) put('middle_name', properName(middle.join(' ')), row);
      const street = rows[i + 1]; const town = rows[i + 2];
      const place = town ? /^(.*?),?\s+([A-Z]{2})\s+(\d{5})(-\d{4})?$/.exec(town.text.trim()) : null;
      if (street && place && /^\d/.test(street.text)) { put('street', properStreet(street.text), street); put('city', properStreet(place[1]!), town!); put('state', place[2], town!); put('zip', `${place[3]}${place[4] ?? ''}`, town!); }
    }
    const dob = /\bDOB\s+(\S+)/.exec(row.text); if (dob) put('date_of_birth', readDate(dob[1]!), row);
    const exp = /\bEXP\s+(\S+)/.exec(row.text); if (exp) expires ??= readDate(exp[1]!);
  });
  return { source: out.length ? 'text' : null, expires_on: expires, suggestions: out };
}
const properStreet = (text: string) => text.trim().toLowerCase().replace(/(^|[\s-])(\p{L})/gu, (_, a: string, b: string) => a + b.toUpperCase());
