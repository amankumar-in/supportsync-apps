// Background work. The app is built before the tables of a new version are changed, so nothing here runs by itself:
// a job is only noted, and index.ts starts all of them with `startJobs` once the tables and the start-up steps are done.
// Every timer that reaches the database goes through here; test/platform/jobs.test.ts refuses one of its own.

export interface Job { stop(): void }
interface Held { start(): void; /** Runs the work once, without its timer. */ run(): unknown }

let running = false;
const held = new Set<Held>();

function job(run: () => unknown, set: () => NodeJS.Timeout, clear: (t: NodeJS.Timeout) => void): Job {
  let timer: NodeJS.Timeout | null = null; const entry: Held = { run, start: () => { timer = set(); timer.unref(); } };
  if (running) entry.start(); else held.add(entry);
  return { stop: () => { held.delete(entry); if (timer) clear(timer); timer = null; } };
}

/** Runs again and again, counted from the start of the jobs. */
export const every = (run: () => unknown, ms: number): Job => job(run, () => setInterval(() => void run(), ms), clearInterval);
/** Runs once, this long after the start of the jobs. */
export const once = (run: () => unknown, ms: number): Job => job(run, () => setTimeout(() => void run(), ms), clearTimeout);

/** Only index.ts calls this, after the tables are done. */
export function startJobs(): void {
  running = true; const all = [...held]; held.clear(); for (const entry of all) entry.start();
}

/** Every job that waits for the start. test/platform/every-job.db.test.ts runs them one after the other. */
export const waiting = (): Array<() => unknown> => [...held].map((entry) => entry.run);
