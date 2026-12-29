// Background work. The app is built before the tables of a new version are changed, so nothing here runs by itself:
// a job is only noted, and server.ts starts all of them with `startJobs` once the tables and the start-up steps are done.
// Every timer that reaches the database goes through here; test/platform/jobs.test.ts refuses one of its own.
import { endsAsking } from './ask-first.js';

import { AsyncLocalStorage } from 'node:async_hooks';

export interface Job { stop(): void }

// Which work a job began, for what is told about it (lib/job-notices.ts).
const inJob = new AsyncLocalStorage<boolean>();
export const fromJob = (): boolean => inJob.getStore() === true;
export const outsideJob = <T>(run: () => T): T => inJob.run(false, run);
export const asJob = <T>(run: () => T): T => inJob.run(true, run);
const atStop: Array<() => Promise<unknown>> = [];
/** Runs when the server leaves, after the running work. */
export const onStop = (run: () => Promise<unknown>): void => { atStop.push(run); };
interface Held { start(): void; /** Runs the work once, without its timer. */ run(): unknown }
/** A job gives back the promise of its work, so that a server that leaves can wait for it. */
type Run = () => Promise<unknown>;

let running = false;
const held = new Set<Held>(); const going = new Set<() => void>(); const working = new Set<Promise<unknown>>();

function job(run: () => unknown, set: () => NodeJS.Timeout, clear: (t: NodeJS.Timeout) => void): Job {
  let timer: NodeJS.Timeout | null = null; const halt = () => { if (timer) clear(timer); timer = null; going.delete(halt); };
  const entry: Held = { run, start: () => { timer = set(); timer.unref(); going.add(halt); } };
  if (running) entry.start(); else held.add(entry);
  return { stop: () => { held.delete(entry); halt(); } };
}

/** Notes work that has begun, so that a server that leaves can let it finish. */
const note = (begun: unknown) => { const one = Promise.resolve(begun).catch(() => undefined).finally(() => working.delete(one)); working.add(one); };
const work = (run: () => unknown) => note(asJob(run));

/** For work that goes on after its request was answered (a send, a bulk change): a server that leaves lets it finish. */
export const inBackground = (begun: Promise<unknown>): void => note(begun);
/** Waits until nothing runs, also what running work began meanwhile. */
export async function finished(): Promise<void> { while (working.size) await Promise.allSettled([...working]); }

/** Runs again and again, counted from the start of the jobs. */
export const every = (run: Run, ms: number): Job => job(run, () => setInterval(() => work(run), ms), clearInterval);
/** Runs once, this long after the start of the jobs. */
export const once = (run: Run, ms: number): Job => (endsAsking(), job(run, () => setTimeout(() => work(run), ms), clearTimeout));

/** Only server.ts calls this, after the tables are done. */
export function startJobs(): void {
  running = true; const all = [...held]; held.clear(); for (const entry of all) entry.start();
}

/** The server leaves: nothing new begins, and what runs is given the time to finish. The next server takes up the rest. */
export async function stopJobs(): Promise<void> { running = false; for (const halt of [...going]) halt(); await finished(); await Promise.allSettled(atStop.map((run) => run())); }

/** Waits, and keeps no server alive by it. */
export const pause = (ms: number) => new Promise<void>((done) => { setTimeout(done, ms).unref(); });

/** Every job that waits for the start. test/platform/every-job.db.test.ts runs them one after the other. */
export const waiting = (): Array<() => unknown> => [...held].map((entry) => entry.run);
