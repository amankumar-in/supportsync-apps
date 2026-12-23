import { buildApp } from './app.js';
import { pool } from './db/client.js';
import { runMigrations } from './db/migrate.js';
import { isolationProblems, protectTables } from './db/isolation.js';
import { ownerPool } from './db/owner.js';
import { across } from './db/scope.js';
import { env } from './env.js';
import { startClockSync } from './lib/clock.js';
import { syncObjectTables, tablesDone } from './platform/ddl.js';
import { syncRolePermissions } from './lib/agencies.js';
import { runStartSteps } from './startup.js';

await runMigrations();
// The application's own database account, which the app needs while it is built. Made at the first start; later starts find it.
await protectTables();
// Timers are set while the app is built, and what they start works over all agencies.
const app = await across('jobs', () => buildApp({ logger: true }));
await syncObjectTables(); tablesDone();
for (const problem of await isolationProblems()) app.log.error(problem);
await across('start-up', repairs);
await across('jobs', () => app.ready());
await app.listen({ port: env.PORT, host: env.HOST });

/** What is made or corrected once, after the tables stand. Not indented, so that the builders who add a line here do not all change the same block. */
async function repairs(): Promise<void> {
await syncRolePermissions();
await runStartSteps(app.log);
startClockSync(app.log);
}

const shutdown = async () => {
  await app.close();
  await pool.end(); await ownerPool.end();
  process.exit(0);
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
