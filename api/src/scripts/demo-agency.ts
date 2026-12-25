// Fills an empty database on this computer with one believable, fictional agency, by the app's own steps. Run through
// scripts/demo.sh (docs/demo-copy.md). It refuses any database that is not on this computer.
import { state, day, bindClock, goNow } from './demo/lib.js';

const url = process.env.DEMO_DATABASE_URL ?? process.env.DATABASE_URL ?? '';
if (!url || !['localhost', '127.0.0.1', '[::1]', '::1', ''].includes(new URL(url).hostname)) { console.error('The demo filling runs on a database of this computer only.'); process.exit(1); }
Object.assign(process.env, { DATABASE_URL: url, DISABLE_JOBS: 'true', MAIL_TEST_RECIPIENTS: '', ZEPTOMAIL_TOKEN: '' });

await import('../objects/index.js');
const { buildApp } = await import('../app.js');
const { runMigrations } = await import('../db/migrate.js');
const { prepareAccounts } = await import('../db/isolation.js');
const { syncObjectTables, tablesDone } = await import('../platform/ddl.js');
const { across } = await import('../db/scope.js');
const { prepareKeys } = await import('../platform/keys.js');
const { pool, query } = await import('../db/client.js');
// Loaded before the tables are made, as the server does: a step of the start can have a table of its own.
const { runStartSteps } = await import('../startup.js');
const { ownerPool } = await import('../db/owner.js');

state.password = process.env.DEMO_PASSWORD ?? 'Harbor-demo-lamp-2026';
state.slug = 'harbor';
state.today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles' }).format(new Date());

await runMigrations();
await prepareAccounts();
state.app = await across('jobs', () => buildApp({ logger: false, pluginTimeout: 120_000 }));
await syncObjectTables(); tablesDone();
await prepareKeys();
const { syncRolePermissions } = await import('../lib/agencies.js');
await across('start-up', async () => { await syncRolePermissions(); await runStartSteps(state.app.log); });
await across('jobs', () => state.app.ready());
await ownerPool.end();

const have = await across('start-up', () => query(`select id from agency where slug = $1`, [state.slug])) as Array<{ id: string }>;
if (process.env.DEMO_TIDY) {
  state.agency = have[0]!.id;
  await bindClock();
  const { tidy } = await import('./demo/tidy.js');
  const { inAgency } = await import('./../db/scope.js');
  await across('test', () => tidy((sql, v) => inAgency(state.agency, () => query(sql, v))));
}
else if (have.length) { console.log('The demo agency is already there. To fill it again: scripts/demo.sh --fresh'); }
else {
  await bindClock();
  const started = Date.now();
  const { fill } = await import('./demo/fill.js');
  await across('test', fill);
  goNow();
  const counts = new Map<string, number>();
  for (const f of state.failures) counts.set(`${f.step.replace(/ .*/, '')}: ${f.why.slice(0, 260)}`, (counts.get(`${f.step.replace(/ .*/, '')}: ${f.why.slice(0, 260)}`) ?? 0) + 1);
  for (const [why, n] of counts) console.log(`  refused ${n}x  ${why}`);
  console.log(`Filled for ${day(0)} in ${Math.round((Date.now() - started) / 1000)} s; ${state.failures.length} steps refused.`);
}
await state.app.close(); await pool.end();
process.exit(0);
