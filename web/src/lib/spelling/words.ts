// Which words of a text are looked up, and which of them are marked. No screen here, so that a test can ask it (api/test/web-spelling.test.ts).
export interface Mark { start: number; end: number; word: string }

/** Links, email addresses, tags and text phrases, codes and anything with a digit are not words. */
const NOT_WORDS = /(?:https?:\/\/|www\.)\S+|\S+@\S+|[#@/\\.]\p{L}[\p{L}\p{N}_-]*|\p{L}*\p{N}[\p{L}\p{N}-]*|\{\{[^}]*\}\}|___+/gu;
const WORD = /\p{L}(?:[\p{L}'’]*\p{L})?/gu;
/** How a word is looked up. */
export const plain = (word: string): string => word.replaceAll('’', "'").toLowerCase();

/** The words to look up. A word with a capital letter is taken for a name or an abbreviation; one that is still being typed waits. */
export function wordsOf(text: string, caret: number | null = null): Mark[] {
  const quiet = text.replace(NOT_WORDS, (x) => ' '.repeat(x.length)); const out: Mark[] = [];
  for (const m of quiet.matchAll(WORD)) { const [start, end] = [m.index, m.index + m[0].length]; if (m[0].length > 2 && end !== caret && m[0] === m[0].toLowerCase()) out.push({ start, end, word: m[0] }); }
  return out;
}

/** The unknown words. When most of a text is unknown it is in another language, and nothing is marked. */
export function marksOf(words: Mark[], wrong: ReadonlySet<string>, own: ReadonlySet<string>): Mark[] {
  const marks = words.filter((w) => wrong.has(plain(w.word)) && !own.has(plain(w.word)));
  return words.length >= 6 && marks.length > words.length * 0.4 ? [] : marks;
}
