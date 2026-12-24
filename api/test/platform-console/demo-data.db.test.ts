// The demo data set has something in every main area, and every person in it is fictional (CONS-042).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const url = process.env.TEST_DATABASE_URL;
describe.skipIf(!url)('demo data', () => {
  let db: typeof import('../../src/db/client.js'); let agencyId = '';
  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js');
    await (await import('../../src/db/migrate.js')).runMigrations(); const { syncObjectTables } = await import('../../src/platform/ddl.js'); await syncObjectTables(); await import('../../src/app.js'); await syncObjectTables();
    const { createAgency } = await import('../../src/lib/agencies.js'); const made = await createAgency({ name: 'ZZTEST Demo Data', slug: `zztest-demo-${Date.now()}` }); agencyId = made.id;
    const demo = await import('../../src/modules/platform-console/tenants/demo-data.js'); const { inAgency } = await import('../../src/db/scope.js'); const { systemCtx } = await import('../../src/modules/workflow/store.js');
    await inAgency(agencyId, async () => { const ids = await demo.addDemoStaff(agencyId, made.roles); await demo.loadDemoRecords(await systemCtx(agencyId), ids); });
  }, 180_000);
  afterAll(async () => { await db?.pool.end().catch(() => undefined); });

  it('has a row in each main area and only ZZTEST members', async () => {
    for (const table of ['o_lead', 'o_member', 'o_referral', 'o_episode', 'o_care_plan', 'o_note', 'o_service_line', 'o_claim', 'o_remittance', 'o_task']) expect((await db.query<{ n: number }>(`select count(*)::int as n from ${table} where agency_id = $1`, [agencyId]))[0]!.n, table).toBeGreaterThan(0);
    expect((await db.query(`select 1 from o_member where agency_id = $1 and first_name not like 'ZZTEST%'`, [agencyId]))).toEqual([]);
  });
});
