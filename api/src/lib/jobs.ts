// Background work. The app is built before the tables of a new version are changed, so nothing here runs by itself:
// a job is only noted, and server.ts starts all of them with `startJobs` once the tables and the start-up steps are done.
// Every timer that reaches the database goes through here; test/platform/jobs.test.ts refuses one of its own.
import { endsAsking } from './ask-first.js';

export interface Job { stop(): void }
interface Held { start(): void; /** Runs the work once, without its timer. */ run(): unknown }

let running = false;
const held = new Set<Held>(); const going = new Set<() => void>(); const working = new Set<Promise<unknown>>();

function job(run: () => unknown, set: () => NodeJS.Timeout, clear: (t: NodeJS.Timeout) => void): Job {
  let timer: NodeJS.Timeout | null = null; const halt = () => { if (timer) clear(timer); timer = null; going.delete(halt); };
  const entry: Held = { run, start: () => { timer = set(); timer.unref(); going.add(halt); } };
  if (running) entry.start(); else held.add(entry);
  return { stop: () => { held.delete(entry); halt(); } };
}

/** Notes work that has begun, so that a server that leaves can let it finish. */
const work = (run: () => unknown) => { const one = Promise.resolve(run()).catch(() => undefined).finally(() => working.delete(one)); working.add(one); };

/** Runs again and again, counted from the start of the jobs. */
export const every = (run: () => unknown, ms: number): Job => job(run, () => setInterval(() => work(run), ms), clearInterval);
/** Runs once, this long after the start of the jobs. */
export const once = (run: () => unknown, ms: number): Job => (endsAsking(), job(run, () => setTimeout(() => work(run), ms), clearTimeout));

/** Only server.ts calls this, after the tables are done. */
export function startJobs(): void {
  running = true; const all = [...held]; held.clear(); for (const entry of all) entry.start();
}

/** The server leaves: nothing new begins, and what runs is given the time to finish. The next server takes up the rest. */
export async function stopJobs(): Promise<void> { running = false; for (const halt of [...going]) halt(); await Promise.allSettled([...working]); }

/** Waits, and keeps no server alive by it. */
export const pause = (ms: number) => new Promise<void>((done) => { setTimeout(done, ms).unref(); });

/** Every job that waits for the start. test/platform/every-job.db.test.ts runs them one after the other. */
export const waiting = (): Array<() => unknown> => [...held].map((entry) => entry.run);
