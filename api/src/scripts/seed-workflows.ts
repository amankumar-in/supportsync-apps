// Installs the workflow starter pack for one agency (default: the demonstration agency) and starts
// the ECM workflow for its existing episodes. Safe to run again.
//   npx tsx --env-file-if-exists=.env src/scripts/seed-workflows.ts [agency-slug]
import '../db/as-script.js';
import '../objects/index.js';
import { demoSeeded } from './demo-seeded.js';
import { pool, query } from '../db/client.js';
import { initWorkflowModule } from '../modules/workflow/index.js';
import { idle } from '../modules/workflow/runtime.js';
import { seedWorkflowDefaults } from '../modules/workflow/seed.js';
import { syncObjectTables } from '../platform/ddl.js';

const slug = process.argv[2] ?? process.env.SEED_AGENCY_SLUG ?? 'demo-agency';
if (!process.argv[2] && await demoSeeded(slug)) { await pool.end(); process.exit(0); }
const [agency] = await query<{ id: string; name: string }>(`select id, name from agency where slug = $1`, [slug]);
if (!agency) {
  console.error(`No agency with the web address name "${slug}".`);
  await pool.end();
  process.exit(1);
}
// Same additive table sync the server does at start-up, so this also works before the server has run.
await syncObjectTables();
await initWorkflowModule();
const result = await seedWorkflowDefaults(agency.id);
await idle();
console.log(`Workflow starter pack for ${agency.name}:`);
console.log(JSON.stringify(result, null, 2));
await pool.end();
