// The second sign-in step of Operators cannot be switched off where a real agency is held. Everyone is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const url = process.env.TEST_DATABASE_URL;
describe.skipIf(!url)('two-step verification of Operators', () => {
  let db: typeof import('../../src/db/client.js'); let rule: typeof import('../../src/modules/platform-console/two-step.js'); let agencyId = '';
  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); await import('../../src/app.js'); rule = await import('../../src/modules/platform-console/two-step.js');
    const { createAgency } = await import('../../src/lib/agencies.js'); agencyId = (await createAgency({ name: 'ZZTEST Two Step Agency', slug: `zztest-two-${Date.now()}` })).id;
  }, 120_000);
  afterAll(async () => { delete process.env.OPERATOR_TWO_STEP; await db?.query(`update agency set settings = settings #- '{platform,kind}' where id = $1`, [agencyId]).catch(() => undefined); await db?.pool.end().catch(() => undefined); });

  it('is required unless the server says otherwise', async () => { delete process.env.OPERATOR_TWO_STEP; expect(await rule.twoStepRule()).toEqual({ needed: true, off: false }); });
  it('cannot be switched off once a real agency is held', async () => {
    process.env.OPERATOR_TWO_STEP = 'off';
    await db.query(`update agency set settings = jsonb_set(coalesce(settings, '{}'), '{platform}', '{"kind":"production"}') where id = $1`, [agencyId]);
    expect(await rule.twoStepRule()).toEqual({ needed: true, off: false });
  });
});
