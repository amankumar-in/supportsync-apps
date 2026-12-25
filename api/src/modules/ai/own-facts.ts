// What an AI text may not add: a quotation nobody said, a name that stands nowhere, and words this product does not use. Checked for every AI place in one spot (generate.ts).
const plain = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const strings = (v: unknown): string[] => (typeof v === 'string' ? [v] : Array.isArray(v) ? v.flatMap(strings) : v && typeof v === 'object' ? Object.values(v).flatMap(strings) : []);

/** Quotations of three words or more that are not in what the AI was given. Shorter ones are titles and labels. */
export function madeUpQuotes(answer: unknown, given: string): string[] {
  const known = ` ${plain(given)} `;
  return strings(answer).flatMap((t) => [...t.matchAll(/[“"]([^“”"]{3,400})[”"]/g)].map((m) => m[1]!)).filter((q) => { const p = plain(q); return p.split(' ').length > 2 && !known.includes(` ${p} `); }).slice(0, 5);
}
/** A person named with a title or a first and last name of which no part was given. A program or an office can look the same, so this is asked once and not refused. */
export function unknownNames(answer: unknown, given: string): string[] {
  const known = new Set(plain(given).split(' ')); const found = new Set<string>();
  for (const t of strings(answer)) for (const m of t.matchAll(/(?:\b(?:Dr|Mr|Ms|Mrs)\.?\s+\p{Lu}\p{Ll}+)|(?:(?<=[\p{Ll},;:]\s)\p{Lu}\p{Ll}+\s\p{Lu}\p{Ll}+)/gu)) { const words = plain(m[0]).split(' ').filter((w) => !['dr', 'mr', 'ms', 'mrs'].includes(w)); if (words.every((w) => !known.has(w))) found.add(m[0]); }
  return [...found].slice(0, 5);
}
/** “Patient” and “client” for a member. The names of tools and laws keep theirs, and so does what the data says itself. */
export const notOurWords = (answer: unknown, given: string): boolean => /\b(patients?|clients?)\b/.test(strings(answer).join('\n')) && !/\b(patients?|clients?)\b/i.test(given);
