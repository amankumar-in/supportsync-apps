// Adds the federal holidays to an agency that has none yet (default: the demonstration agency).
//   npx tsx --env-file-if-exists=.env src/scripts/seed-holidays.ts [agency-slug]
import '../db/as-script.js';
import { pool, query } from '../db/client.js';
import { runMigrations } from '../db/migrate.js';
import { now } from '../lib/clock.js';
import { seedFederalHolidays } from '../lib/us-holidays.js';
import '../objects/index.js';
import { syncObjectTables } from '../platform/ddl.js';

await runMigrations();
await syncObjectTables();
const slug = process.argv[2] ?? 'demo-agency';
const [agency] = await query<{ id: string }>(`select id from agency where slug = $1`, [slug]);
if (!agency) { console.log(`No agency ${slug}.`); process.exit(1); }
console.log(`Added ${await seedFederalHolidays(agency.id, now().getUTCFullYear())} holidays to ${slug}.`);
await pool.end();
