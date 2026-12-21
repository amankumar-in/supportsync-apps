import { buildApp } from './app.js';
import { pool } from './db/client.js';
import { runMigrations } from './db/migrate.js';
import { env } from './env.js';
import { startClockSync } from './lib/clock.js';
import { syncObjectTables } from './platform/ddl.js';
import { syncRolePermissions } from './lib/agencies.js';

await runMigrations();
const app = await buildApp({ logger: true });
await syncObjectTables();
await syncRolePermissions();
// Agencies with no appointment type get the starter set (a failure here never stops the server from starting).
await import('./modules/scheduling/starter.js').then((m) => m.ensureStarterAppointmentTypes()).catch((error: unknown) => app.log.error(error, 'Starter appointment types could not be made'));
startClockSync(app.log);

const shutdown = async () => {
  await app.close();
  await pool.end();
  process.exit(0);
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);

await app.listen({ port: env.PORT, host: env.HOST });
