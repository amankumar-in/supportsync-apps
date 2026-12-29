// What is only wording in an AI suggestion is put right and never costs the suggestion; only an invented fact, quote or name does (plan-suggest.ts, generate.ts).
import { GENDERED } from '../assistant/wording.js';

/** `wording` is rewritten. `doubt` is one line that could not be checked: asked again, and what stays is kept and marked for the person. `fact` is not on file. `shape` and `not_asked` cannot be used as they came. `already_there` is on the plan or waiting. */
export type FaultKind = 'wording' | 'doubt' | 'fact' | 'shape' | 'not_asked' | 'already_there';
/** `reason` is what the log keeps: fixed words, never words of the record or of the model. `words` is for the model. */
export interface Fault { kind: FaultKind; reason: 'pronoun' | 'not_our_word' | 'quotation_not_on_file' | 'name_not_on_file' | 'number_not_on_file' | 'no_source_on_file' | 'record_not_named' | 'no_content' | 'not_what_was_asked' | 'already_there' | 'hard_to_read' | 'not_ordered' | 'no_action'; words: string }

/** The last resort when a rewrite still says he or she: the first name in its place, which takes the same form of the verb. */
export function withName(text: string, name: string): string {
  if (!name || !GENDERED.test(text)) return text;
  return text.replace(/\b(?:Mr|Mrs|Ms|Miss)\b\.?\s+(?=\p{Lu})/gu, '').replace(/\b(?:himself|herself)\b/gi, name).replace(/\b(?:his|hers)\b/gi, `${name}’s`)
    .replace(/\bher\b(?=\s+(?!(?:and|or|to|if|when|at|in|on|about|with|for|that|a|an|the)\b)\p{L})/giu, `${name}’s`).replace(/\b(?:he|she|him|her)\b/gi, name);
}
export const ourWords = (text: string): string => text.replace(/\b([Pp])atient(s?)\b/g, (_m, p, s) => `${p === 'P' ? 'M' : 'm'}ember${s}`).replace(/\b([Cc])lient(s?)\b/g, (_m, c, s) => `${c === 'C' ? 'M' : 'm'}ember${s}`);
