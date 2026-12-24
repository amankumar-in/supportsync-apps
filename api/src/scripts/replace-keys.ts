// Replaces the keys that protect an agency's records and files, after somebody may have seen them (docs/setup/encryption-keys.md). Everything is sealed again, then the earlier keys are deleted.
//   node dist/scripts/replace-keys.js <agency's short name>   or   all
// While the server runs, add --running: every server learns the new key first, which takes six minutes for each agency.
import '../db/as-script.js';
import '../objects/index.js';
import { inAgency } from '../db/scope.js';
import { pool, queryAs } from '../db/client.js';
import { ownerPool } from '../db/owner.js';
import { count } from '../lib/words.js';
import { replaceAllKeys, replaceKeys, type Replaced } from '../platform/replace-keys.js';

const [which, ...more] = process.argv.slice(2); if (!which) { console.error('Usage: replace-keys <short name of the agency | all> [--running]'); process.exit(1); }
const waits = more.includes('--running') ? 6 * 60_000 : 0; const say = (id: string, d: Replaced) => console.log(`${id}: ${count(d.values, 'value')} and ${count(d.files, 'file')} sealed again, the earlier keys are deleted`);
if (which === 'all') await replaceAllKeys(waits, say);
else { const [a] = await queryAs<{ id: string }>('script', `select id from agency where slug = $1`, [which]); if (!a) { console.error('No agency has this short name.'); process.exit(1); } say(a.id, await inAgency(a.id, () => replaceKeys(a.id, waits))); }
await pool.end(); await ownerPool.end();
