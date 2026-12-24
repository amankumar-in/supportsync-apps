// What an answer is checked for on the server before the person relies on it, whatever the model was told (TELE-168, 169,
// 171, 181). Plain text work, so that a stand-in model that gives the bad answer proves it.

/** Words that a member reads and must rest on: only a reviewed human translation is used, never the model's (TELE-181). */
const TRANSLATE = /\b(translate|translation|tradu[zc]\w*|write (?:it |this |that |the [^.?!]{0,40})?in spanish|in spanish)\b/i;
const CRITICAL = /\b(consent|notice of privacy|privacy notice|notice|member rights|rights|disclaimer|legal wording|waiver|attestation|consentimiento|aviso|derechos)\b/i;
export const translationRefusal = (asked: string): string | null => (TRANSLATE.test(asked) && CRITICAL.test(asked)
  ? 'I don’t translate or write consents, notices, rights or other legal wording. Use the wording your agency has on file. A translation counts after a named person reviewed it, and the form shows whether that happened.' : null);

const CONTACT = /\bhttps?:\/\/[^\s)\]>"]+|\b[\w.+-]+@[\w-]+(?:\.[\w-]+)+|(?<![\w-])(?:\+?1[ .-]?)?\(?\d{3}\)?[ .-]\d{3}[ .-]\d{4}(?![\w-])|\b\d{1,5} (?:[A-Z][a-z]+ ){1,4}(?:Street|St|Avenue|Ave|Road|Rd|Boulevard|Blvd|Drive|Dr|Lane|Way|Suite)\b\.?/g;
const key = (s: string): string => (/@|:\/\//.test(s) ? s.toLowerCase().replace(/[.,;:]+$/, '') : /^[+(\d]/.test(s) && !/[A-Za-z]/.test(s) ? s.replace(/\D/g, '').slice(-10) : s.toLowerCase().replace(/\.$/, ''));

/** Fax numbers, telephone numbers, addresses and links in the answer that nothing it was given holds (TELE-169). */
export function unknownContacts(answer: string, given: string): string[] {
  const text = given.toLowerCase(); const digits = given.replace(/(?<=\d)[ ().+-]{1,3}(?=\d)/g, '');
  return [...new Set(answer.match(CONTACT) ?? [])].filter((found) => { const k = key(found); return !(/^\d{10}$/.test(k) ? digits.includes(k) : text.includes(k)); });
}
export const withoutContacts = (answer: string, found: string[]): string => `${found.reduce((t, f) => t.split(f).join('[not on file]'), answer)}\n\nI left out what I could not find in your records or the library.`;

// A decision that belongs to a person: eligibility, coverage, authorization, medical necessity, diagnosis, treatment, a score, a legal answer.
const JUDGMENT = [
  /\b(?:is|are) (?:clearly |likely |probably )?(?:not )?medically necessary\b/i, /\bmeets? (?:the )?(?:criteria for )?medical necessity\b/i,
  /\b(?:i|we) (?:would )?(?:approve|deny|authorize|diagnose|prescribe)\b/i, /\b(?:i|we) (?:would )?recommend (?:starting|stopping|increasing|decreasing|prescribing|taking|a (?:diagnosis|medication|dose))\b/i,
  /\b(?:my (?:diagnosis|assessment) is|i(?: would|'d|’d)? (?:rate|score) (?:this|them|it|the member))\b/i,
  /\b(?:the member|they|he|she) (?:likely|probably|appears to|seems to) (?:has|have) (?:[a-z-]+ ){0,3}(?:disorder|disease|depression|diabetes|psychosis|dementia)\b/i,
  /\b(?:you|the agency) (?:are|is) (?:legally (?:required|allowed|permitted)|not liable|liable)\b/i,
];
const LEFT_TO_PERSON = /\b(?:not|no|cannot|can’t|can't|whether|if|who|decides?|decision|must|ask|unable)\b/i;
export const judgments = (answer: string): string[] => answer.split(/\n+|(?<=[.!?])\s+/).filter((s) => !LEFT_TO_PERSON.test(s) && JUDGMENT.some((r) => r.test(s)));
export const JUDGMENT_REFUSAL = 'That decision is for a person. I can list what is recorded and quote the rule. A clinician decides diagnosis and treatment, the health plan decides coverage and authorization, and your privacy officer or counsel answers legal questions.';

/** A question asked in Spanish is answered in Spanish (TELE-179). Judged by common words, so one Spanish name alone does not count. */
const SPANISH = /[¿¡]|\b(?:qué|cómo|cuándo|cuál|dónde|quién|los|las|una|para|pero|porque|está|según|puede|debe|miembro|plazo|autorización)\b/gi;
const spanishWords = (t: string) => (t.match(SPANISH) ?? []).length;
export const answeredInEnglish = (asked: string, answer: string): boolean => spanishWords(asked) >= 2 && answer.length > 60 && spanishWords(answer) === 0;

/** What was read from records for an earlier question is not kept or sent again (TELE-196): only which records, so that they can be read again. */
export function forgotten(content: string): string {
  const ids = [...new Set(content.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g) ?? [])].slice(0, 40);
  return JSON.stringify({ note: 'Read for an earlier question and not kept. Read it again if you need it.', ids });
}
