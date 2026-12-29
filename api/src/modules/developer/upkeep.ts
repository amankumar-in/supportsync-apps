// What the API does by itself: due deliveries and load jobs every few seconds, and once an hour the lines that are past their time and the keys that end soon.
import { query } from '../../db/client.js';
import { across, inAgency } from '../../db/scope.js';
import { addDays, dayIn } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import { usDay } from '../../lib/words.js';
import { notifyMany, registerNotificationEvent } from '../messaging/notify.js';
import { runJobs } from './jobs.js';
import { sendDue, tidy } from './webhooks.js';
import { every } from '../../lib/jobs.js';

registerNotificationEvent({ key: 'api_key.ends', group: 'Administration', label: 'An API key expires in two weeks', defaults: { email: 'instant' } });
const AHEAD = 14;
/** Keys with a last day in the next two weeks: the people who manage them hear of it once. */
export async function warnOfEnds(): Promise<void> {
  const soon = await across('jobs', () => query<{ id: string; agency_id: string; name: string; expires_on: string; timezone: string }>(`select k.id, k.agency_id, k.name, k.expires_on::text as expires_on, a.timezone from api_key k join agency a on a.id = k.agency_id where k.state = 'active' and k.kind = 'key' and k.warned_on is null and k.expires_on is not null and k.expires_on <= $1::date`, [addDays(dayIn('UTC', now()), AHEAD + 1)]));
  for (const k of soon) await inAgency(k.agency_id, async () => {
    const today = dayIn(k.timezone, now()); if (k.expires_on < today || k.expires_on > addDays(today, AHEAD)) return; if (!(await query(`update api_key set warned_on = $2 where id = $1 and warned_on is null returning 1`, [k.id, today])).length) return;
    const people = await query<{ user_id: string }>(`select m.user_id from membership m where m.agency_id = $1 and m.status = 'active' and 'setup.integrations' = any(held_permissions(m.agency_id, m.user_id))`, [k.agency_id]);
    await notifyMany(k.agency_id, people.map((p) => p.user_id), { event: 'api_key.ends', title: `The API key “${k.name}” expires on ${usDay(k.expires_on)}`, body: 'Give it a later day, or its system stops working then.', link: `/admin/api?key=${k.id}` });
  });
}
let started = false;
export function startDeveloperJobs(log: { error: (o: object, m: string) => void }): void {
  if (started) return; started = true;
  const repeat = (ms: number, what: string, run: () => Promise<unknown>) => { let busy = false; every(() => { if (busy) return Promise.resolve(); busy = true; return run().catch((e: Error) => log.error({ error: e.message }, `${what} failed`)).finally(() => { busy = false; }); }, ms); };
  repeat(5000, 'Sending webhooks', sendDue); repeat(5000, 'Load jobs of the API', runJobs); repeat(3_600_000, 'Upkeep of the API', async () => { await tidy(); await warnOfEnds(); });
}
