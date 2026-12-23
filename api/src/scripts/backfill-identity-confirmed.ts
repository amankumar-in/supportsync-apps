// One-off: referrals a person linked to a member before the confirmation was being saved get it from the audit trail
// (who linked or created the member, and when). Referrals with no such entry are left alone.
// node dist/scripts/backfill-identity-confirmed.js
import '../db/as-script.js';
import { pool, query } from '../db/client.js';

const rows = await query<{ id: string }>(
  `update o_referral r set identity_confirmed_at = a.at,
          identity_confirmed_how = coalesce(a.user_name, 'Someone') || case when a.reason like 'Member created%' then ' confirmed a new person' else ' chose the member on file' end || ' (recorded from the audit trail)'
     from (select distinct on (l.agency_id, l.record_id) l.agency_id, l.record_id, l.at, l.user_name, l.reason from audit_log l
            where l.object = 'referral' and (l.reason = 'Member linked from the referral' or l.reason like 'Member created from referral%') order by l.agency_id, l.record_id, l.at desc) a
    where a.agency_id = r.agency_id and a.record_id = r.id::text and r.deleted_at is null and r.member_id is not null and r.identity_confirmed_at is null returning r.id`);
console.log(JSON.stringify({ confirmed: rows.length }));
await pool.end();
