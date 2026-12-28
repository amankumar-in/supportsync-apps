// One change to the setup of an agency at a time, on every server: two installs at once would each find the same item missing and add it twice, and a rollback beside an install would undo half of it.
// Precedent: Salesforce runs one deployment per org and lets the next one wait.
import { AsyncLocalStorage } from 'node:async_hooks';
import { query } from '../../../db/client.js';
import { now } from '../../../lib/clock.js';
import { conflict, logFailure } from '../../../lib/errors.js';
import { registerDdl } from '../../../platform/ddl.js';

registerDdl(`create table if not exists pc_pack_busy (agency_id uuid primary key references agency(id) on delete cascade, at timestamptz not null)`);

/** A lost server leaves its mark behind; after this long it no longer counts. */
const BUSY_MS = 10 * 60_000;
/** The agencies that the running work holds already, so that a set of packs does not wait for itself. */
const holds = new AsyncLocalStorage<ReadonlySet<string>>();
export async function oneAtATime<T>(agencyId: string, run: () => Promise<T>): Promise<T> {
  const mine = holds.getStore(); if (mine?.has(agencyId)) return run();
  const at = now(); const [got] = await query(`insert into pc_pack_busy (agency_id, at) values ($1, $2) on conflict (agency_id) do update set at = excluded.at where pc_pack_busy.at < $3 returning agency_id`, [agencyId, at, new Date(at.getTime() - BUSY_MS)]);
  if (!got) throw conflict('Another setup is being installed at this agency. Try again in a minute.');
  try { return await holds.run(new Set([...(mine ?? []), agencyId]), run); } finally { await query(`delete from pc_pack_busy where agency_id = $1 and at = $2`, [agencyId, at]).catch(logFailure('Ending the hold on a setup')); }
}
