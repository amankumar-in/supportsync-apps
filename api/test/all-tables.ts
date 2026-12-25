// Runs once before the tests: a new, empty database gets every table in the same way the server makes them at start. A test file that loads only its own
// modules then never misses the table of another one, and the order of the files does not matter.
export default async function allTables(): Promise<void> {
  const url = process.env.TEST_DATABASE_URL; if (!url) return;
  Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
  await (await import('../src/db/migrate.js')).runMigrations();
  // Building the app loads every route, and with it the modules that name their own tables.
  // The first load of every route on a busy machine can take longer than Fastify's own ten seconds.
  const app = await (await import('../src/app.js')).buildApp({ logger: false, pluginTimeout: 120_000 });
  // A step of the start can have a table of its own as well.
  await import('../src/modules/platform-console/catalog-sync.js');
  await (await import('../src/platform/ddl.js')).syncObjectTables();
  // A test database from before files left the database.
  await (await import('../src/platform/keys.js')).prepareKeys(); const { across } = await import('../src/db/scope.js'); await across('start-up', (await import('../src/platform/files-moved.js')).moveFilesOut);
  await app.close(); await (await import('../src/db/client.js')).pool.end();
}
