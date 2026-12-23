// What billing recorded on a signed note reaches its charge (CLIN-027, 030): the diagnosis and social need codes, and the check of the units.
// The note's own diagnosis counts until billing coded the note.
import type { Row } from './store.js';

const plain = (code: unknown) => String(code ?? '').toUpperCase().replace(/[.\s]/g, '');
const listOf = (v: unknown): string[] => (Array.isArray(v) ? v.map(String).filter((x) => x.trim()) : []);

/** Every diagnosis of a note, the first one primary: what billing coded, else what the author chose, then the social need codes. */
export function noteDiagnoses(note: Row | null | undefined): string[] {
  if (!note) return []; const coded = listOf(note.billing_diagnosis_codes); const out: string[] = [];
  for (const c of [...(coded.length ? coded : [note.diagnosis_code].filter(Boolean).map(String)), ...listOf(note.social_need_codes)]) if (!out.some((x) => plain(x) === plain(c))) out.push(c.trim().toUpperCase());
  return out;
}
/** A charge holds four. The claim itself names the rest (claims.ts). */
export const diagnosisFields = (codes: string[]): Row => ({ diagnosis_1: codes[0] ?? null, diagnosis_2: codes[1] ?? null, diagnosis_3: codes[2] ?? null, diagnosis_4: codes[3] ?? null });
export const CODED = ['billing_diagnosis_codes', 'social_need_codes', 'units_confirmed_at', 'diagnosis_code'];
