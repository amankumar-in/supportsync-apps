// Runs once before the tests: a new, empty database gets every table in the same way the server makes them at start. A test file that loads only its own
// modules then never misses the table of another one, and the order of the files does not matter.
export default async function allTables(): Promise<void> {
  const url = process.env.TEST_DATABASE_URL; if (!url) return;
  Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
  await (await import('../src/db/migrate.js')).runMigrations(); await import('../src/app.js');
  await (await import('../src/platform/ddl.js')).syncObjectTables();
  // These two make their own tables when their background work starts, which is off in tests.
  await (await import('../src/modules/workflow/store.js')).ensureWorkflowTables(); await (await import('../src/modules/scheduling/tables.js')).ensureSchedulingTables();
  await (await import('../src/db/client.js')).pool.end();
}
