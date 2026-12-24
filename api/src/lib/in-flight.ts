// One answer for the same question while it is on the way. A list that is slow gets asked again: by a second click, a second window, a page that tries once more.
// Each copy took a connection and its memory, and the copies together stopped the server (2026-12-24). The key names the person and everything the answer
// depends on; whoever asks while the first answer is on the way gets that answer.
const going = new Map<string, Promise<unknown>>();

export function shared<T>(key: string, run: () => Promise<T>): Promise<T> {
  const have = going.get(key); if (have) return have as Promise<T>;
  const answer = run().finally(() => { going.delete(key); });
  going.set(key, answer); return answer;
}
/** How many questions are on the way, for a test. */
export const sharedNow = (): number => going.size;
