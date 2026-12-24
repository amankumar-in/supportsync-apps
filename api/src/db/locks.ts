// Background work that only one server may do at a moment, each with the number of its database lock. Two jobs with one number would silently
// keep each other waiting, so a number is written here and nowhere else (test/platform/isolation.db.test.ts refuses a number in a query).
import { transaction } from './client.js';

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
  'own domains': 81614,
  'email logging': 81615,
  'single sign-on': 81616,
} as const;
export type LockName = keyof typeof LOCKS;

/** Does the work unless another server is doing it now. The lock is given back by itself, also when the server stops in the middle. */
export async function onOneServer(name: LockName, work: () => Promise<void>): Promise<boolean> {
  return transaction(async (q) => {
    const [got] = await q<{ ok: boolean }>(`select pg_try_advisory_xact_lock($1) as ok`, [LOCKS[name]]);
    if (got?.ok) await work();
    return got?.ok === true;
  });
}
