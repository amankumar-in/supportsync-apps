// An agency's own words for the four nouns that stand everywhere: member, care manager, episode and site. The same file is in web/src/lib and api/src/lib (a test compares them).
// Precedent: Salesforce Setup, "Rename tabs and labels". Names of plan and state forms, titles that belong to a rule and words in quotation marks stay as they are.
export interface Noun { one: string; many: string }
export const NOUNS = { member: { one: 'member', many: 'members' }, care_manager: { one: 'care manager', many: 'care managers' }, episode: { one: 'episode', many: 'episodes' }, site: { one: 'site', many: 'sites' } } as const satisfies Record<string, Noun>;
export type NounKey = keyof typeof NOUNS;
/** `nouns` are the four; `labels` are whole names of other record types ("Referrals" to "Intakes"), changed only where they stand alone. */
export interface OwnWords { nouns: Partial<Record<NounKey, Noun>>; labels?: Record<string, string> }

/** The same word with another meaning: a staff member, a family member, the number on an insurance card, a plan's phone line, a site on the web. */
const NOT_BEFORE = '(?<!\\b(?:staff|team|family|household|board|committee|crew|panel|faculty)[ -])';
const NOT_AFTER = "(?![\\w/_-]|\\.\\w| (?:ids?|services (?:line|phone|number|department)|months?)\\b)";
const FIND = new RegExp(`(?:\\b(an?)( +))?(?<![\\w/_.@-])${NOT_BEFORE}(care managers?|members?|episodes?|(?<!\\b(?:web|test|injection|on|off|body)[ -])sites?)${NOT_AFTER}`, 'gi');
const WORD: Record<string, [NounKey, keyof Noun]> = Object.fromEntries((Object.keys(NOUNS) as NounKey[]).flatMap((k) => [[NOUNS[k].one, [k, 'one']], [NOUNS[k].many, [k, 'many']]]));
export const holdsNoun = (text: string): boolean => { FIND.lastIndex = 0; return FIND.test(text); };

/** Written inside a sentence. An abbreviation such as "ECM lead" keeps its capitals. */
const inside = (word: string) => word.split(' ').map((p) => (/^[A-Z][^A-Z]*$/.test(p) ? p.charAt(0).toLowerCase() + p.slice(1) : p)).join(' ');
const vowel = (word: string) => /^(?:[aeio]|u(?!ni|se|ti)|hour|hon)/i.test(word);

/** `composed` is for a sentence that already holds names and other data: words in quotation marks stay, and so does a capital in the middle of a sentence, which is part of a name. */
export function withOwnWords(words: OwnWords | null | undefined, text: string, composed = false): string {
  if (!words || !text) return text; const label = words.labels?.[text]; if (label) return label; if (!Object.keys(words.nouns).length) return text;
  const change = (part: string, from: number) => part.replace(FIND, (whole: string, article: string | undefined, gap: string | undefined, noun: string, at: number) => {
    const [key, form] = WORD[noun.toLowerCase()]!; const own = words.nouns[key]?.[form]; if (!own) return whole; const capital = /^[A-Z]/.test(noun); const before = text.slice(0, from + at);
    if (composed && capital && !article && !/(?:^|[.!?:;·(\n]\s*|^\s*)$/.test(before)) return whole;
    const word = noun === noun.toUpperCase() ? own.toUpperCase() : capital ? own.charAt(0).toUpperCase() + (noun.includes(' ') && /^\w+ [A-Z]/.test(noun) ? own.slice(1) : inside(`x${own.slice(1)}`).slice(1)) : inside(own);
    return article ? `${article.charAt(0)}${vowel(own) ? 'n' : ''}${gap}${word}` : word;
  });
  if (!composed) return change(text, 0); let at = 0; return text.split(/(“[^”]*”|"[^"]*"|https?:\/\/\S+)/).map((part, i) => { const from = at; at += part.length; return i % 2 ? part : change(part, from); }).join('');
}
