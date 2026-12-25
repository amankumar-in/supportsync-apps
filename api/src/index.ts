import { buildApp } from './app.js';
import { pool } from './db/client.js';
import { runMigrations } from './db/migrate.js';
import { checkServingAccount, isolationProblems, NotIsolated, prepareAccounts } from './db/isolation.js';
import { ownerPool } from './db/owner.js';
import { across } from './db/scope.js';
import { checkServerKey, NoKey } from './db/keyring.js';
import { env } from './env.js';
import { startClockSync } from './lib/clock.js';
import { guardConsole, safeLogger } from './lib/safe-log.js';
import { startJobs } from './lib/jobs.js';
import { leave } from './lib/leaving.js';
import { syncObjectTables, tablesDone } from './platform/ddl.js';
import { syncRolePermissions } from './lib/agencies.js';
import { startFileJobs } from './platform/file-sweep.js';
import { prepareKeys, startKeyJobs } from './platform/keys.js';
import { runStartSteps } from './startup.js';

// No name, address or value of a record in the server's log.
guardConsole();

// Without the limited database account there is no server: it stops here with the reason, and never goes on with the account that owns the tables.
const orStop = (error: unknown): never => { console.error(error instanceof NotIsolated || error instanceof NoKey ? error.message : error); process.exit(1); };

try { checkServerKey(); } catch (error) { orStop(error); }
await runMigrations();
// The application's own database account, which the app needs while it is built. Made at the first start; later starts find it.
await prepareAccounts().catch(orStop);
// Jobs are noted while the app is built (lib/jobs.ts). None runs before the tables are done.
const app = await across('jobs', () => buildApp({ logger: safeLogger }));
await syncObjectTables(); tablesDone();
// Every agency's key is at hand before anybody is answered, or the server does not start.
await prepareKeys().catch(orStop);
for (const problem of await isolationProblems()) app.log.error(problem);
await checkServingAccount().catch(orStop);
await across('start-up', repairs);
await across('jobs', () => app.ready());
// From here on nothing can use the account that owns the tables.
await ownerPool.end();
await across('jobs', async () => startJobs());
await app.listen({ port: env.PORT, host: env.HOST });

/** What is made or corrected once, after the tables stand. Not indented, so that the builders who add a line here do not all change the same block. */
async function repairs(): Promise<void> {
await syncRolePermissions();
await runStartSteps(app.log);
startClockSync(app.log);
startKeyJobs(app.log);
startFileJobs(app.log);
}

// The host replaces this server (SIGTERM): it leaves slowly. Ctrl+C on a developer's computer ends it at once.
const stop = (times?: { answer: number; finish: number }) => void leave(() => app.close(), () => pool.end(), times).finally(() => process.exit(0));
process.on('SIGTERM', () => stop());
process.on('SIGINT', () => stop({ answer: 0, finish: 2_000 }));
