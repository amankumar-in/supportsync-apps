import { buildApp } from './app.js';
import { pool } from './db/client.js';
import { runMigrations } from './db/migrate.js';
import { env } from './env.js';
import { startClockSync } from './lib/clock.js';
import { syncObjectTables } from './platform/ddl.js';
import { syncRolePermissions } from './lib/agencies.js';
import { runStartSteps } from './startup.js';

// It has a table of its own, so it must be loaded before the tables are made.
import './modules/platform-console/catalog-sync.js';

await runMigrations();
const app = await buildApp({ logger: true });
await syncObjectTables();
await syncRolePermissions();
await runStartSteps(app.log);
startClockSync(app.log);

const shutdown = async () => {
  await app.close();
  await pool.end();
  process.exit(0);
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);

await app.listen({ port: env.PORT, host: env.HOST });
