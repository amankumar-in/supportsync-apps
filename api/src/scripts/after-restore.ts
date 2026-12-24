// After a backup was brought back, before the app opens again (docs/setup/recovery.md): the copy believes that whatever waited at the time of the backup is still
// to be sent, though much of it has left since. Every waiting text and email is set to "Unknown, check before sending again", so that nobody gets one twice, and
// everybody signs in again. A reminder planned for later stays. What a person has to compare with the other side is listed by number.
// Usage: node dist/scripts/after-restore.js            shows what it would do
//        node dist/scripts/after-restore.js --apply    does it
import '../db/as-script.js';
import '../objects/index.js';
import '../modules/billing/index.js';
import { pool, query } from '../db/client.js';
import { now } from '../lib/clock.js';

const count = async (sql: string, p: unknown[] = []) => (await query<{ n: number }>(`select count(*)::int as n ${sql}`, p))[0]!.n;
export async function afterRestore(apply: boolean): Promise<string[]> {
  if (process.env.READ_ONLY !== 'on') return ['Set READ_ONLY=on first and start the server with it, so that nothing is sent or saved while you check.'];
  // What was planned for a later time has not left: it stays.
  const due = `status = 'queued' and coalesce(next_attempt_at, scheduled_at, send_after, created_at) <= $1`; const waiting = await count(`from outbox_message where ${due}`, [now()]); const sessions = await count(`from session`); const events = await count(`from api_delivery where state = 'waiting'`);
  if (apply) {
    await query(`update outbox_message set status = 'failed', error = 'Unknown, check before sending again. The system was brought back from a backup, and this message may have left already.', next_attempt_at = null where ${due}`, [now()]);
    await query(`delete from session`);
  }
  const day = (await query<{ at: Date | null }>(`select max(at) as at from audit_log`))[0]?.at;
  return [`Last entry in this copy: ${day ? new Date(day).toISOString() : 'none'}. What was entered after it is not here.`, `${waiting} waiting texts and emails ${apply ? 'are stopped' : 'would be stopped'}.`, `${sessions} sign-ins ${apply ? 'are ended' : 'would be ended'}.`,
    `${events} events for other systems are still waiting. They go out again with the same ID, which the receiver uses to leave out repeats.`, 'Compare by hand before anything is sent: claims with the claim acknowledgments, plan files with the plan’s site, and payments with the processor.'];
}
if (process.argv[1]?.includes('after-restore')) afterRestore(process.argv.includes('--apply')).then((lines) => { console.log(lines.join('\n')); }).finally(() => pool.end());
