// Checks an answer about rules against the passages it was given (TELE-160 to 163): every page it cites was read, and every
// number, code and date in a cited sentence stands in that source. Plain text work, so that it can be tested without a model.
import { aiText } from '../ai/texts.js';
export interface Read { source_id: string; page: number | null; text: string }
const LINK = /\[([^\]]*)\]\((\/(?:documents\/guidance|o\/policy)\/([0-9a-f-]{36})(?:\?page=(\d+))?)\)/g;

/** Every passage in the results of the guidance tools. */
export function readsIn(toolResult: string): Read[] {
  try {
    const d = (JSON.parse(toolResult) as { data?: { hits?: Array<Record<string, unknown>>; pages?: Array<{ page: number; text: string }>; source?: { id: string; title?: string; edition?: string } } }).data; if (!d) return [];
    return [...(d.hits ?? []).map((h) => ({ source_id: String(h.source_id), page: typeof h.page === 'number' ? h.page : null, text: `${h.title} ${h.edition} ${h.text}` })), ...(d.pages ?? []).map((p) => ({ source_id: d.source!.id, page: p.page, text: `${d.source!.title ?? ''} ${d.source!.edition ?? ''} ${p.text}` }))];
  } catch { return []; }
}
/** The pages that an answer cites. */
export const citedIn = (answer: string): Array<{ source_id: string; page: number | null }> => [...answer.matchAll(LINK)].map((c) => ({ source_id: c[3]!, page: c[4] ? Number(c[4]) : null }));
const plain = (t: string) => t.toLowerCase().replace(/[‐-―−]/g, '-').replace(/(\d),(?=\d{3}\b)/g, '$1');
const WORDS: Record<string, string> = { one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9', ten: '10', twelve: '12', thirty: '30', sixty: '60', ninety: '90' };
/** The values a reader would act on: numbers, codes, section numbers. A list's own numbering is not one. */
export function valuesIn(sentence: string): string[] { return [...new Set((plain(sentence).replace(/^\s*\d+[.)]\s+/, '').match(/[a-z]{0,4}\d[\da-z]*(?:[.-]\d+)*/g) ?? []))]; }

const RULE_FIGURE = /\b\d+[ -](?:(?:calendar|business|working) )?(?:days?|hours?|months?)\b|\b[HGTS]\d{4}\b|\bsection \d+(?:\.\d+)*/gi;
/** What is wrong with the answer, in words the model can act on. Empty: nothing. */
export function citationProblems(answer: string, reads: Read[], /** What the person and their records said: a figure from there is a fact of the record, not a rule. */ known = ''): string[] {
  const problems: string[] = []; const by = new Map<string, Read[]>(); for (const r of reads) by.set(r.source_id, [...(by.get(r.source_id) ?? []), r]);
  for (const line of answer.split(/\n+|(?<=[.!?])\s+(?=[A-Z“"*[-])/)) {
    const cites = [...line.matchAll(LINK)];
    // A deadline, code or section number is a rule's figure: without a page to show for it, it does not stand (TELE-160).
    if (!cites.length) { const bare = (line.match(RULE_FIGURE) ?? []).filter((v) => !plain(known).includes(plain(v))); if (bare.length) problems.push(`“${line.trim().slice(0, 90)}” gives ${bare.join(', ')} without a source. Cite the page that says it, or leave it out.`); }
    if (!cites.length) continue; const text = cites.flatMap((c) => by.get(c[3]!) ?? []); const words = plain(line.replace(LINK, ' ')).trim();
    for (const c of cites) { const got = by.get(c[3]!); if (!got) problems.push(`You cite “${c[1]}”, which you did not read. Cite only what the guidance tools returned.`); else if (c[4] && !got.some((r) => r.page === Number(c[4]))) problems.push(`You cite page ${c[4]} of “${c[1]}”, which you did not read. Cite the page the passage came from.`); }
    if (!text.length) continue; const all = plain(text.map((r) => r.text).join(' ')); const spelled = all.replace(/\b[a-z]+\b/g, (w) => WORDS[w] ?? w);
    const missing = valuesIn(words).filter((v) => { const re = new RegExp(`(^|[^\\da-z])${v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\da-z])`); return !re.test(all) && !re.test(spelled); }); if (missing.length) problems.push(`The source you cite for “${words.slice(0, 90)}” does not contain ${missing.join(', ')}. Use only values that stand in the passage, or leave them out.`);
  }
  return [...new Set(problems)].slice(0, 6);
}
/** What is shown when a second try is still not right: the documents to open, and no claim about what they say. */
export function fallback(reads: Read[], titles: Map<string, string>): string { const seen = [...new Map(reads.map((r) => [r.source_id, r])).values()].slice(0, 4); return `${aiText('not_in_library')}${seen.length ? ` ${aiText('closest_documents')}\n${seen.map((r) => `- [${titles.get(r.source_id) ?? 'Document'}${r.page ? `, p. ${r.page}` : ''}](/documents/guidance/${r.source_id}${r.page ? `?page=${r.page}` : ''})`).join('\n')}` : ''}`; }
