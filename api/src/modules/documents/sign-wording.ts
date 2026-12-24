// The agency's own words in signing messages and on the signing page (FORM-231). Precedent: brands and email resource files of DocuSign.
// The link, the day it ends and "only for you" are always added here, so no wording can lose them. Spanish of the agency is used only
// once a person who read it is named; until then the signer gets the product's own Spanish.
import { z } from 'zod';
import type { AgencyRow } from '../../lib/context.js';
import { fieldError } from '../../lib/errors.js';

export const WORDING_KEYS = ['ask_subject', 'ask', 'copy_subject', 'copy', 'welcome', 'thanks'] as const;
export type WordingKey = (typeof WORDING_KEYS)[number];
type Words = Partial<Record<WordingKey, string>>;
export interface SignWording { en: Words; es: Words; /** Who read the Spanish, and when. */ es_reviewed_by: string }
export const NO_WORDING: SignWording = { en: {}, es: {}, es_reviewed_by: '' };

/** What is said when the agency wrote nothing. */
export const STANDARD: Record<'en' | 'es', Record<WordingKey, string>> = {
  en: { ask_subject: 'A document to sign from {agency}', ask: '{agency} asks you to sign a document.', copy_subject: 'Your signed copy from {agency}', copy: 'Your copy is ready.', welcome: '', thanks: '' },
  es: { ask_subject: 'Documento para firmar de {agency}', ask: '{agency} le pide su firma.', copy_subject: 'Su copia firmada de {agency}', copy: 'Su copia está lista.', welcome: '', thanks: '' },
};
/** A message has to fit in a text. */
const MOST: Record<WordingKey, number> = { ask_subject: 90, ask: 160, copy_subject: 90, copy: 160, welcome: 400, thanks: 400 };
const words = z.object(Object.fromEntries(WORDING_KEYS.map((k) => [k, z.string().trim().max(MOST[k]).optional()])) as Record<WordingKey, z.ZodOptional<z.ZodString>>);
export const wordingSchema = z.object({ en: words, es: words, es_reviewed_by: z.string().trim().max(200) });

const saved = (agency: Pick<AgencyRow, 'settings'>): SignWording => ({ ...NO_WORDING, ...((agency.settings.documents as { wording?: Partial<SignWording> } | undefined)?.wording ?? {}) });
export function wordingOf(agency: Pick<AgencyRow, 'settings' | 'name'>, spanish: boolean, key: WordingKey): string {
  const w = saved(agency); const own = spanish ? (w.es_reviewed_by ? w.es[key] : undefined) : w.en[key];
  return (own?.trim() || STANDARD[spanish ? 'es' : 'en'][key]).replaceAll('{agency}', agency.name);
}
/** Refuses what a signing message may never hold, and takes the review back when the Spanish changed. */
export function checkWording(next: SignWording, before: SignWording): SignWording {
  for (const lang of ['en', 'es'] as const) for (const key of WORDING_KEYS) {
    const text = next[lang][key] ?? '';
    if (/https?:|www\.|\.(com|org|net)\b/i.test(text)) throw fieldError(`wording.${lang}.${key}`, 'Leave out links. The private link is added for you.');
    if (/\{(?!agency\})/.test(text)) throw fieldError(`wording.${lang}.${key}`, 'Only {agency} can be filled in here.');
  }
  const changed = WORDING_KEYS.some((k) => (next.es[k] ?? '') !== (before.es[k] ?? '')); const has = WORDING_KEYS.some((k) => next.es[k]);
  if (!has) return { ...next, es_reviewed_by: '' };
  return changed && next.es_reviewed_by && next.es_reviewed_by === before.es_reviewed_by ? { ...next, es_reviewed_by: '' } : next;
}
