// When the server asks why a restricted record is opened, the dialog in the shell answers. `api` calls this and then asks for the record again.
export interface Restricted { object: string; record_id: string }
type Ask = (about: Restricted) => Promise<boolean>;
let ask: Ask | null = null; const waiting = new Map<string, Promise<boolean>>(); let last: Promise<unknown> = Promise.resolve();
export const answerReasonWith = (fn: Ask | null) => { ask = fn; };
/** One dialog for each record, one after the other, however many parts of the page ask for it. */
export function giveOpeningReason(about: Restricted): Promise<boolean> {
  const key = `${about.object}:${about.record_id}`; const asked = waiting.get(key); if (asked) return asked;
  const now = last.catch(() => undefined).then(() => (ask ? ask(about) : false)).finally(() => waiting.delete(key)); waiting.set(key, now); last = now; return now;
}
