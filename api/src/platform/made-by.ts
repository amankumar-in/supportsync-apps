// Records that a booking page, the member website, a calendar feed or the signing page made used to name the staff member they belong to as their maker.
// The audit trail always said where they came from, so what is on file is put right from there, once. The trail itself is not changed.
import { query } from '../db/client.js';
import { inAgency, openTags } from '../db/scope.js';
import { FROM, makerId, type Ctx } from '../lib/context.js';
import { logFailure } from '../lib/errors.js';
import { once } from '../lib/jobs.js';
import { tableOf } from './ddl.js';
import { getObject } from './registry.js';

const NAMES = ['Online booking', 'Contact request', 'Calendar subscription', 'Guest (appointment link)', 'Member (appointment link)', 'Member (waitlist offer)', 'Member website', 'Upload link'];
export async function nameTheSource(): Promise<number> {
  let n = 0;
  for (const a of await query<{ id: string }>(`select id from agency where status <> 'suspended'`)) await inAgency(a.id, () => openTags('keeping', async () => {
    const made = await query<{ object: string; name: string; ids: string[] }>(`select object, user_name as name, array_agg(distinct record_id::text) as ids from audit_log where agency_id = $1 and action = 'create' and record_id is not null and object is not null and user_id is not null and (user_name = any($2::text[]) or user_name like '%member website)') group by 1, 2`, [a.id, NAMES]);
    for (const m of made) { const def = getObject(m.object); if (!def) continue; const by = makerId({ from: m.name, user: { id: '' } } as unknown as Ctx);
      n += (await query(`update ${tableOf(def)} set created_by = $3 where agency_id = $1 and id::text = any($2::text[]) and created_by is distinct from $3 and created_by not like '${FROM}%' returning id`, [a.id, m.ids, by])).length; }
  })).catch(logFailure('Where earlier records came from'));
  return n;
}
once(() => nameTheSource().catch(logFailure('Where earlier records came from')), 120_000);
