// Background work that only one server may do at a moment, each with the number of its database lock. Two jobs with one number would silently
// keep each other waiting, so a number is written here and nowhere else (test/platform/isolation.db.test.ts refuses a number in a query).
import type pg from 'pg';
import { lockConnection } from './client.js';

export const LOCKS = {
  'calendar every minute': 81501,
  'outside calendars': 81502,
  'calendar sync': 81503,
  'assistant drafts': 81504,
  'rule documents': 81524,
  'required reports': 81505,
  'record copies': 81506,
  'follow-ups': 81507,
  'form reminders': 81508,
  'safety check-ins': 81509,
  'visit recordings': 81519,
  billing: 81611,
  'automatic payments': 81612,
  workflows: 7_340_021,
  'functions and views': 81520,
  'tables at start-up': 81521,
  'audit chain': 81522,
  'bulk changes': 81523,
  viewers: 81613,
  'planned handovers': 81640,
  keys: 81617,
  'kept files': 81618,
  'own domains': 81614,
  'kept facts': 81619,
  'email logging': 81615,
  'single sign-on': 81616,
  'exclusion lists': 81525,
  'pack releases': 81531,
  'pack differences': 81532,
  'agency signals': 81526,
} as const;
export type LockName = keyof typeof LOCKS;

/** One connection holds all the locks of this server while there are any. A job must not hold one of the connections that people's work needs, and its own work is not one long transaction. */
const held = new Set<number>(); let holder: pg.Client | null = null; let line: Promise<unknown> = Promise.resolve();
const inLine = <T>(run: () => Promise<T>): Promise<T> => { const next = line.then(run); line = next.catch(() => undefined); return next; };
async function take(key: number): Promise<boolean> {
  if (held.has(key)) return false;
  // A lost connection lost its locks. The work goes on: every job is safe to run twice, and the next round takes the lock again.
  holder ??= await lockConnection(() => { holder = null; });
  try { if ((await holder.query<{ ok: boolean }>('select pg_try_advisory_lock($1) as ok', [key])).rows[0]!.ok) { held.add(key); return true; } return false; } finally { await closeUnused(); }
}
async function giveBack(key: number): Promise<void> { held.delete(key); await holder?.query('select pg_advisory_unlock($1)', [key]).catch(() => undefined); await closeUnused(); }
async function closeUnused() { if (held.size || !holder) return; const last = holder; holder = null; await last.end().catch(() => undefined); }

/** Does the work unless it is being done now, here or on another server. The lock is given back by itself, also when the server stops in the middle. */
export async function onOneServer(name: LockName, work: () => Promise<void>): Promise<boolean> {
  const key = LOCKS[name]; if (!(await inLine(() => take(key)))) return false;
  try { await work(); return true; } finally { await inLine(() => giveBack(key)); }
}
