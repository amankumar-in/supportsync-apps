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
import { closeServer, leave, leaving, watchStartScript } from './lib/leaving.js';
import { syncObjectTables, tablesDone } from './platform/ddl.js';
import { syncRolePermissions } from './lib/agencies.js';
import { startFileJobs } from './platform/file-sweep.js';
import { prepareKeys, startKeyJobs } from './platform/keys.js';
import { runStartSteps, startStepsNow } from './startup.js';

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
const tables = await syncObjectTables(); tablesDone();
// Every agency's key is at hand before anybody is answered, or the server does not start.
await prepareKeys().catch(orStop);
// The account was looked at before the app was built; again only when a table was made or changed since.
if (tables.changed) await checkServingAccount().catch(orStop);
const steps = await across('start-up', async () => { await syncRolePermissions(); const now = await startStepsNow(); await runStartSteps(app.log, now.first); return now; });
await across('jobs', () => app.ready());
startClockSync(app.log);

// The host replaces this server (SIGTERM): it leaves slowly. Ctrl+C on a developer's computer ends it at once.
const stop = (times?: { answer: number; finish: number }) => {
  const began = Date.now();
  void leave(() => closeServer(app), () => pool.end(), times).finally(() => { app.log.info(`Leaving: done after ${Date.now() - began} ms`); process.exit(0); });
};
// Both can arrive for one release. Only the first counts: a second call would end the process at once, in the middle of the work the first waits for.
// Each writes its line, also when it comes second, so that the host's log shows which of the two reached this server.
const replaced = (heard: string) => { app.log.info(`Leaving: ${heard}`); if (!leaving()) stop(); };
process.on('SIGTERM', () => replaced('the host asked this server to stop'));
if (process.env.RENDER) watchStartScript(() => replaced('the start script has ended'));
process.on('SIGINT', () => stop({ answer: 0, finish: 2_000 }));

await app.listen({ port: env.PORT, host: env.HOST });
// People work again from here on. What follows moves no data that they could read half done (`later` in startup.ts), and the jobs wait for it.
for (const problem of await isolationProblems()) app.log.error(problem);
// From here on nothing can use the account that owns the tables.
await ownerPool.end();
await across('start-up', repairs);
if (!leaving()) await across('jobs', async () => startJobs());

/** What is made or corrected once, after the server began to answer. Not indented, so that the builders who add a line here do not all change the same block. */
async function repairs(): Promise<void> {
await runStartSteps(app.log, steps.later);
startKeyJobs(app.log);
startFileJobs(app.log);
}
