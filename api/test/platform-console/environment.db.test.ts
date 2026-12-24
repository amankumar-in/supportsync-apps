// A server that is not production reaches nobody by its agencies (CONS-253). Everyone is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const url = process.env.TEST_DATABASE_URL;
describe.skipIf(!url)('a staging server', () => {
  let outside: typeof import('../../src/modules/platform-console/outside.js'); let real = ''; const was = process.env.ENVIRONMENT;
  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/app.js'); outside = await import('../../src/modules/platform-console/outside.js');
    const { createAgency } = await import('../../src/lib/agencies.js'); const { patchPlatformInfo } = await import('../../src/modules/platform-console/tenant-info.js');
    real = (await createAgency({ name: 'ZZTEST Staging', slug: `zztest-env-${Date.now()}` })).id;
    await patchPlatformInfo(real, { kind: 'production', baaReference: 'ZZTEST BAA' });
  }, 120_000);
  afterAll(() => { if (was === undefined) delete process.env.ENVIRONMENT; else process.env.ENVIRONMENT = was; });

  it('holds back a real agency until it is production', async () => {
    delete process.env.ENVIRONMENT; expect(await outside.reachesOutside(real, 'text')).toBe(true);
    process.env.ENVIRONMENT = 'staging';
    for (const door of ['text', 'email', 'claims', 'webhook'] as const) expect(await outside.reachesOutside(real, door), door).toBe(false);
    await expect(outside.beforeLeaving(real, 'claims')).rejects.toThrow('nothing was sent');
    process.env.ENVIRONMENT = 'production'; expect(await outside.reachesOutside(real, 'email')).toBe(true);
  });
});
