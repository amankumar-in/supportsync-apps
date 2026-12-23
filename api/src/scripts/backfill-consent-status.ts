// One-off: cases opened before a case carried its consent result get it from the member's latest state consent form
// (signed or declined), through the same path a new consent takes, so the case screen and the workflow's consent steps
// catch up. Cases whose member has no such consent are left alone. Safe to run again.
// Usage: tsx --env-file-if-exists=.env src/scripts/backfill-consent-status.ts   (node dist/scripts/backfill-consent-status.js in production)
import '../db/as-script.js';
import '../objects/index.js';
import '../objects/clinical.js';
import '../modules/workforce/objects-people.js';
import '../modules/billing/index.js';
import { pool, query } from '../db/client.js';
import { runMigrations } from '../db/migrate.js';
import { syncObjectTables } from '../platform/ddl.js';
import type { RecordRow } from '../platform/types.js';
import { installCasework, onConsent } from '../modules/casework/engine.js';
import { systemCtx } from '../modules/workflow/store.js';

await runMigrations();
await syncObjectTables();
installCasework();
const rows = await query<RecordRow & { agency_id: string }>(
  `select distinct on (c.agency_id, c.member_id) c.* from o_consent c
    where c.deleted_at is null and c.type like 'ascmi%' and c.status in ('active', 'expiring', 'declined')
      and exists (select 1 from o_episode e where e.agency_id = c.agency_id and e.member_id = c.member_id and e.deleted_at is null and e.stage <> 'closed' and e.consent_status is null)
    order by c.agency_id, c.member_id, coalesce(c.signed_on, c.declined_on) desc nulls last, c.created_at desc`);
let done = 0;
for (const consent of rows) {
  try { await onConsent(await systemCtx(consent.agency_id), consent); done += 1; }
  catch (error) { console.error(`Consent ${String(consent.number ?? consent.id)} could not be carried to its case:`, error instanceof Error ? error.message : error); }
}
console.log(JSON.stringify({ members_with_a_consent: rows.length, carried_to_cases: done }));
await pool.end();
