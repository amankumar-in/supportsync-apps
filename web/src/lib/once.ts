// A change is made once (api/src/platform/request-keys.ts). Pressed twice, the second press waits for the first and shares its answer. Sent again after the connection broke,
// the request carries the key it had, and the server hands out the first answer instead of doing the work a second time. Staff app and member website both send their changes here.
import { announceChanged } from './refresh';

const under = new Map<string, Promise<unknown>>(); const unanswered = new Map<string, string>();
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
/** The server did answer, and the answer is no: the AI could not write it or is away, a service is switched off, a question took too long. Sent again it costs the same again and keeps the person waiting. */
const SAID = /^(ai_|switched_off|speech_off|scan_failed|no_storage|took_too_long)/;
/** Without an answer nobody knows whether it was saved: no connection, or a server that is being replaced. */
const lost = (e: unknown) => [0, 502, 503, 504].includes((e as { status?: number } | null)?.status ?? -1) && !SAID.test((e as { code?: string } | null)?.code ?? '');

/** Without any answer it is asked twice more. A server that is being replaced is back within seconds, so then it is asked for longer. */
const patience = (e: unknown) => ((e as { status?: number }).status ? 5 : 2);

/** `same` says what is being done, with its content. `again`: asks by itself again when the answer was lost. */
export function once<T>(same: string, send: (key: string) => Promise<T>, again = true): Promise<T> {
  const running = under.get(same) as Promise<T> | undefined; if (running) return running;
  const key = unanswered.get(same) ?? crypto.randomUUID(); unanswered.set(same, key);
  const run = async (): Promise<T> => {
    for (let tries = 0; ; tries++) {
      try { const answer = await send(key); unanswered.delete(same); return answer; } catch (e) {
        // The server has this key and lost its answer: it may be saved. The key is kept, so that a second press cannot save it twice, and the page is read again to show what is there.
        const unclear = (e as { code?: string } | null)?.code === 'request_unclear'; if (unclear) announceChanged();
        if (!lost(e) && !unclear) unanswered.delete(same); if (!lost(e) || !again || tries >= patience(e)) throw e; await wait(700 * (tries + 1)); }
    }
  };
  const work = run().finally(() => { under.delete(same); }); under.set(same, work); return work;
}

/** Questions that are asked with POST, because their words do not belong in an address. They change nothing and need no key. */
export const onlyAsks = (path: string) => /\/(query|lookup|aggregate|ids|check|export|search|preview|count)(\?|$)/.test(path);
