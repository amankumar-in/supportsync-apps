// Asks the dictionary. What it answered once is remembered for the visit to the page.
import type { Answer, Ask } from './worker';
import { plain } from './words';

let worker: Worker | null = null; let count = 0; let broken = false;
const waiting = new Map<number, (words: string[] | null) => void>(); const known = new Map<string, boolean>();

type Question = Ask extends infer A ? (A extends { id: number } ? Omit<A, 'id'> : never) : never;
function ask(q: Question): Promise<string[] | null> {
  if (broken) return Promise.resolve(null);
  if (!worker) {
    worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (e: MessageEvent<Answer>) => { waiting.get(e.data.id)?.(e.data.words); waiting.delete(e.data.id); };
    // Without the dictionary the browser's own spell check stays in charge.
    worker.onerror = () => { broken = true; for (const answer of waiting.values()) answer(null); waiting.clear(); };
  }
  const id = (count += 1); return new Promise((resolve) => { waiting.set(id, resolve); worker!.postMessage({ id, ...q }); });
}
/** The words among these that no dictionary knows, or null when there is no dictionary. */
export async function wrongWords(words: string[]): Promise<ReadonlySet<string> | null> {
  const all = [...new Set(words.map(plain))]; const fresh = all.filter((w) => !known.has(w));
  if (fresh.length || !worker) { const wrong = await ask({ check: fresh }); if (!wrong) return null; const set = new Set(wrong); for (const w of fresh) known.set(w, !set.has(w)); }
  return new Set(all.filter((w) => known.get(w) === false));
}
export const suggestions = async (word: string): Promise<string[]> => (await ask({ suggest: plain(word) })) ?? [];
