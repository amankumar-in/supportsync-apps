import { buildApp } from './app.js';
import { pool } from './db/client.js';
import { runMigrations } from './db/migrate.js';
import { checkServingAccount, isolationProblems, NotIsolated, prepareAccounts } from './db/isolation.js';
import { ownerPool } from './db/owner.js';
import { across } from './db/scope.js';
import { env } from './env.js';
import { startClockSync } from './lib/clock.js';
import { guardConsole, safeLogger } from './lib/safe-log.js';
import { syncObjectTables, tablesDone } from './platform/ddl.js';
import { syncRolePermissions } from './lib/agencies.js';
import { runStartSteps } from './startup.js';

// No name, address or value of a record in the server's log.
guardConsole();

// Without the limited database account there is no server: it stops here with the reason, and never goes on with the account that owns the tables.
const orStop = (error: unknown): never => { console.error(error instanceof NotIsolated ? error.message : error); process.exit(1); };

await runMigrations();
// The application's own database account, which the app needs while it is built. Made at the first start; later starts find it.
await prepareAccounts().catch(orStop);
// Timers are set while the app is built, and what they start works over all agencies.
const app = await across('jobs', () => buildApp({ logger: safeLogger }));
await syncObjectTables(); tablesDone();
for (const problem of await isolationProblems()) app.log.error(problem);
await checkServingAccount().catch(orStop);
await across('start-up', repairs);
await across('jobs', () => app.ready());
// From here on nothing can use the account that owns the tables.
await ownerPool.end();
await app.listen({ port: env.PORT, host: env.HOST });

/** What is made or corrected once, after the tables stand. Not indented, so that the builders who add a line here do not all change the same block. */
async function repairs(): Promise<void> {
await syncRolePermissions();
await runStartSteps(app.log);
startClockSync(app.log);
}

const shutdown = async () => {
  await app.close();
  await pool.end();
  process.exit(0);
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
