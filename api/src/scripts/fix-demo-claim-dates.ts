// One-off for the live demo: claims sent in the fictional October batch carry the 3 November send date, so "days to
// payment" is measured from when they went out. Only ZZTEST claims are touched.
import '../db/as-script.js';
import { query } from '../db/client.js';
const rows = await query(`update o_claim c set submitted_at = '2026-11-03T17:00:00Z' from o_member m where m.id = c.member_id and (m.first_name like 'ZZTEST%' or m.last_name like 'ZZTEST%') and c.paid_on is not null and c.paid_on < (c.submitted_at at time zone 'America/Los_Angeles')::date returning c.number`);
console.log('Claims given their November send date:', rows.length);
process.exit(0);
