// Collects files from payers' folders on the schedule each trading partner connection sets. Precedent: the scheduled file pickups of clearinghouses and of athenaOne's EDI worklists.
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import { jobMayRun } from '../platform-console/holdings.js';
import { reachesOutside } from '../platform-console/outside.js';
import { switchedOff } from '../platform-console/switches.js';
import { systemCtx } from '../workflow/store.js';
import { collect } from './adapter.js';
import { every, type Job } from '../../lib/jobs.js';

const EVERY_MIN: Record<string, number> = { hour: 60, day: 24 * 60 };
/** A connection that failed waits its whole time too, so that a wrong password never locks the account. */
export async function collectDue(): Promise<{ collected: number; failed: number }> {
  const out = { collected: 0, failed: 0 }; const at = now();
  const rows = await query<{ id: string; agency_id: string; payer_id: string | null; route: string | null; collect_every: string; last: Date | null }>(
    `select c.id, c.agency_id, c.payer_id, c.route, c.collect_every, greatest(c.last_pull_at, (select max(t.at) from edi_transfer t where t.agency_id = c.agency_id and t.connection_id = c.id and t.transaction = 'pickup')) as last
     from o_exchange_connection c where c.deleted_at is null and coalesce(c.status, 'active') = 'active' and c.collect_every in ('hour', 'day') and coalesce(c.route, 'sftp') in ('sftp', 'ftps', 'availity') and coalesce(c.inbound_folder, '') <> ''`);
  for (const r of rows) {
    // Five minutes of grace, so that a run every ten minutes does not drift by one each day.
    if (r.last && at.getTime() - r.last.getTime() < (EVERY_MIN[r.collect_every]! - 5) * 60_000) continue;
    const ctx = await systemCtx(r.agency_id); if (!(['billing', 'exchange'] as const).some((m) => jobMayRun(ctx.agency, m)) || !(await reachesOutside(r.agency_id, 'plan_files')) || await switchedOff('plan_files', r.agency_id) || await switchedOff('read_only', r.agency_id)) continue;
    try { out.collected += (await collect(ctx, r.id)).length; } catch (e) {
      out.failed += 1; await query(`insert into edi_transfer (agency_id, payer_id, connection_id, transaction, direction, route, ok, message, at) values ($1,$2,$3,'pickup','in',$4,false,$5,$6)`, [r.agency_id, r.payer_id, r.id, r.route ?? 'sftp', (e as Error).message.slice(0, 1000), now()]);
    }
  }
  return out;
}
let timer: Job | null = null;
export function startCollecting(log: { error: (o: object, m: string) => void }): void { if (timer) return; timer = every(() => void collectDue().catch((e: Error) => log.error({ error: e.message }, 'Collecting files from payers failed')), 10 * 60_000); }
