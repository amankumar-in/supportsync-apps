// The words about a member's rights (records requests, grievances and appeals) in both languages. At a real agency the Spanish is shown only when a named person read exactly these words: the fingerprint says which ones.
import { STRINGS, type Lang, type Strings } from './strings';

const KEYS = ['records', 'recordsClock', 'wantWhat', 'copies', 'look', 'recordsAmend', 'recordsAccounting', 'wantHow', 'electronic', 'paper', 'forClaim', 'amendWhat', 'noteOptional', 'askRecords', 'recordsSent', 'recordsPast', 'stages', 'answerBy', 'asOf', 'someWithheld', 'secondReview', 'secondReviewSure',
  'secondReviewAsked', 'secondReviewDone', 'inDocuments', 'correctionMade', 'correctionGoesAlong', 'iDisagree', 'whyDisagree', 'disagreeKept', 'sendStatement', 'statementSent', 'sendAlong', 'sendAlongSure', 'grievances', 'grievanceIntro', 'helperGrievance', 'topic', 'topics', 'chooseTopic', 'whatHappened', 'whatWanted', 'sayWhat',
  'urgentGrievance', 'sendGrievance', 'grievanceSent', 'grievancesPast', 'ourAnswer', 'readLetter', 'appeal', 'appealWhy', 'appealWord', 'sendAppeal', 'planDecides', 'planSent', 'planAnswer', 'callPlan', 'hearingBy'] as const satisfies ReadonlyArray<keyof Strings>;
export interface Pair { key: string; en: string; es: string }
/** A sentence with a gap is read with the gap shown. */
const flat = (key: string, en: unknown, es: unknown): Pair[] => {
  if (typeof en === 'function' && typeof es === 'function') { const gaps = Array.from({ length: Math.max(1, en.length) }, () => '…'); return [{ key, en: String((en as (...a: string[]) => unknown)(...gaps)), es: String((es as (...a: string[]) => unknown)(...gaps)) }]; }
  if (en && typeof en === 'object') return Object.keys(en).flatMap((k) => flat(`${key}.${k}`, (en as Record<string, unknown>)[k], (es as Record<string, unknown>)[k]));
  return [{ key, en: String(en ?? ''), es: String(es ?? '') }];
};
export const rightsPairs = (): Pair[] => KEYS.flatMap((k) => flat(k, STRINGS.en[k], STRINGS.es[k]));

/** A short name for exactly these words (cyrb53). It tells one wording from another; it protects nothing. */
export function fingerprint(pairs: Pair[]): string {
  const text = JSON.stringify(pairs.map((p) => [p.key, p.en, p.es])); let a = 0xdeadbeef; let b = 0x41c6ce57;
  for (let i = 0; i < text.length; i += 1) { const c = text.charCodeAt(i); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677); }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909); b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(16).padStart(14, '0');
}
let own: string | null = null;
/** The words to show: Spanish when they were read by somebody or the records are made up, else English. */
export function rightsWords(lang: Lang, approved: string | null | undefined): { t: Strings; lang: Lang; inEnglish: boolean } {
  if (lang === 'en' || approved === 'any' || approved === (own ??= fingerprint(rightsPairs()))) return { t: STRINGS[lang], lang, inEnglish: false };
  return { t: STRINGS.en, lang: 'en', inEnglish: true };
}
