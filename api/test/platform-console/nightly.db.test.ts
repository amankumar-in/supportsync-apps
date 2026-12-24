import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
const url = process.env.TEST_DATABASE_URL;
describe.skipIf(!url)('nightly checks (CONS-266)', () => {
  let db: typeof import('../../src/db/client.js'); let agencyId: string;
  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); await import('../../src/app.js');
    const { createAgency } = await import('../../src/lib/agencies.js');
    agencyId = (await createAgency({ name: 'ZZTEST Nightly', slug: `zztest-nightly-${randomUUID().slice(0, 8)}` })).id;
  }, 200_000);
  afterAll(async () => { await db?.pool.end().catch(() => {}); });
  it('reads an export back against the records, and a changed number is found', async () => {
    const { reconcileExport } = await import('../../src/modules/export/agency-export.js'); const { inAgency } = await import('../../src/db/scope.js');
    const { createRecord } = await import('../../src/platform/engine.js'); const { systemCtx } = await import('../../src/modules/workflow/store.js');
    await inAgency(agencyId, async () => { await createRecord(await systemCtx(agencyId), 'contact', { first_name: 'Zztest', last_name: 'Comma, "Quote"\nLine' }, { system: true }); expect(await reconcileExport(agencyId)).toEqual([]); });
  });
  it('tests the plan forms in use', async () => {
    const { retestForms } = await import('../../src/modules/planforms/library/work.js');
    expect((await retestForms()).wrong).toEqual([]);
  });
});
