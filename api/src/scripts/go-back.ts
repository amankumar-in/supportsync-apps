// Before the server goes back to a version from before the agencies' keys (docs/setup/encryption-keys.md, "Going back to an earlier version"). Stop the server first, then:
//   node dist/scripts/go-back.js --server-is-stopped
// Safe to run again after a stop in the middle: an agency that is finished has no key any more and is passed over.
import '../db/as-script.js';
import '../objects/index.js';
import { across, inAgency } from '../db/scope.js';
import { pool, queryAs } from '../db/client.js';
import { ownerPool } from '../db/owner.js';
import { count } from '../lib/words.js';
import { moveFilesBack } from '../platform/files-moved.js';
import { goBack } from '../platform/go-back.js';
import { ONLY_SEALED } from '../platform/sealed-tables.js';

if (!process.argv.includes('--server-is-stopped')) { console.error('Stop the server, then run this again with --server-is-stopped. A server that is running would go on encrypting.'); process.exit(1); }
// Files stood in the database until 2026-12-25. They go back first, while every key is still there.
const files = await across('script', () => moveFilesBack()); console.log(`${count(files, 'file')} put back into the database`);
const left = await across('script', () => queryAs<{ id: string }>('keys', `select agency_id as id from data_key group by agency_id`));
for (const a of left) { const d = await inAgency(a.id, () => goBack(a.id)); console.log(`${a.id}: ${count(d.values, 'value')} and ${count(d.files, 'file')} written as before`); }
// A rule of the tables that the earlier version does not know; it would name it in its log at each start.
for (const t of (await ownerPool.query<{ name: string }>(`select quote_ident(tablename) as name from pg_policies where schemaname = 'public' and policyname = 'no_operator'`)).rows) await ownerPool.query(`drop policy no_operator on ${t.name}`);
// It writes in clear what is only accepted encrypted now.
for (const t of (await ownerPool.query<{ name: string }>(`select c.oid::regclass::text as name from pg_trigger g join pg_class c on c.oid = g.tgrelid where g.tgname = '${ONLY_SEALED}'`)).rows) await ownerPool.query(`drop trigger ${ONLY_SEALED} on ${t.name}`);
// Tables that only the later version knows. What they protected is in the database again.
await ownerPool.query(`drop table if exists file_gone, shared_key; drop function if exists file_gone() cascade`);
// The earlier version looks for a sign-in by its email from inside an agency.
await ownerPool.query(`drop policy if exists people_of_agency on "user"; drop policy if exists named_way on "user"; alter table "user" disable row level security`);
console.log(`${count(left.length, 'agency', 'agencies')} done. The earlier version can start now.`);
await pool.end(); await ownerPool.end();
