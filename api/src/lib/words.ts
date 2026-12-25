/** A number with its word, right for one: count(1, 'charge') is "1 charge", count(3, 'charge') is "3 charges". */
export function count(n: unknown, one: string, many = `${one}s`): string {
  const value = Number(n ?? 0);
  return `${typeof n === 'string' ? n : value.toLocaleString('en-US')} ${value === 1 ? one : many}`;
}

/** A US phone number as people write it: (805) 555-0100. Anything else is returned as typed. */
export const phoneText = (value: string | null | undefined): string => {
  const digits = (value ?? '').replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '');
  return digits.length === 10 ? `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}` : (value ?? '');
};
/** A stored day in words, for sentences a person reads. */
export const usDay = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
/** The month of a stored day: January 2026. */
export const usMonth = (iso: string) => new Date(`${iso.slice(0, 7)}-01T00:00:00Z`).toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
/** The same for every stored day inside a sentence. A time, a number and the name of a file stay as they are. */
export const usDays = (text: string) => text.replace(/(?<![\w-])\d{4}-\d{2}-\d{2}\b(?!T|-|\.\w)/g, usDay);

const INTERNAL = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-|\([0-9a-f]{8}\)|(?:^|[\s(:“"])[a-z]+(?:_[a-z0-9]+)+(?=$|[\s):.,;”"])/;
/** Whether a text for people holds an internal id or a stored code ("rate_not_set"). */
export const hasInternalWords = (text: string | null | undefined): boolean => INTERNAL.test((text ?? '').replace(/@\[[^\]]*\]\([^)]*\)/g, '').replace(/(?:https?:\/\/|(?<=^|\s)\/)\S+/g, ''));
/** Every task and notification the product writes passes here. A slip stops the tests and is logged in use; the text still goes out. */
export function plainWords(where: string, ...texts: Array<string | null | undefined>): void {
  const bad = texts.find(hasInternalWords); if (!bad) return; const message = `${where} shows an internal id or code: ${bad.slice(0, 160)}`; if (process.env.NODE_ENV === 'test') throw new Error(message); console.error(message);
}
/** "December 22, 2026", for letters. */
export const longDay = (v: unknown) => (v ? new Date(`${String(v).slice(0, 10)}T12:00:00Z`).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' }) : '');
/** What is said of a required field left empty. A label that is a question cannot be followed by "is required". */
export const isRequired = (label: string) => (label.trim().endsWith('?') ? 'Answer this question.' : `${label} is required.`);

const KEPT = new Set(['HMO', 'PPO', 'EPO', 'POS', 'SNP', 'D-SNP', 'ECM', 'CS', 'MCP', 'IPA', 'PCP', 'VA', 'LLC', 'LLP', 'PC', 'MD', 'DO', 'NP', 'PA', 'RN', 'DDS', 'US', 'USA', 'CA', 'LA', 'II', 'III', 'IV', 'QMB', 'SLMB', 'FFS', 'DHCS']);
const SPELLED: Record<string, string> = { CENCAL: 'CenCal', 'MEDI-CAL': 'Medi-Cal', CALOPTIMA: 'CalOptima', CALVIVA: 'CalViva', CALAIM: 'CalAIM', CALWORKS: 'CalWORKs', OF: 'of', AND: 'and', THE: 'the', FOR: 'for' };
/** A name that arrives in capitals only, as payers send it ("CENCAL HEALTH"), the way people write it. A name with small letters stays as it is. */
export const nameWords = (name: string): string => (/[a-z]/.test(name) || !/[A-Z]{3}/.test(name) ? name
  : name.replace(/[A-Z][A-Z'’-]*/g, (w, at: number) => (KEPT.has(w) ? w : SPELLED[w] && !(at === 0 && /^[a-z]/.test(SPELLED[w]!)) ? SPELLED[w]! : w.toLowerCase().replace(/(^|[-'’])([a-z])(?=[a-z])/g, (_, a: string, b: string) => a + b.toUpperCase()))));
/** A noun with its article: an("incoming referral") is "an incoming referral", an("unit") is "a unit", an("ECM case") is "an ECM case". */
export const an = (noun: string): string => `${(/^[A-Z]{2,}\b/.test(noun) ? /^[AEFHILMNORSX]/ : /^(?!uni|use|usu|eu|one\b)[aeiou]/i).test(noun) ? 'an' : 'a'} ${noun}`;
export const An = (noun: string): string => `A${an(noun).slice(1)}`;

/** The names a setting has in code, as words for a history line: `['idleMinutes', 'require_mfa']` reads “idle minutes, require MFA”. */
export const settingWords = (keys: string[]): string => keys.map((k) => k.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/_/g, ' ').toLowerCase()
  .replace(/\b(ai|mfa|sms|phi|pdf|ehr|id|url|otp|pin)\b/g, (w) => w.toUpperCase())).join(', ');

/** “Walter G.”: a member's name where there is room for little, as on a calendar entry. The same is in web/src/modules/calendar/grid/appearance.ts. */
export const shortName = (name: string): string => { const [last, first] = name.split(','); const words = (first ? `${first} ${last}` : name).trim().split(/\s+/); return words.length > 1 ? `${words.slice(0, -1).join(' ')} ${words.at(-1)![0]}.` : name; };
