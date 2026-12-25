// Every package that ships with the product passes the check an uploaded file gets, and one that does not leaves the others in place.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const refuse = vi.hoisted(() => ({ name: '' }));
vi.mock('../../src/modules/platform-console/packs/safety.js', async (load) => {
  const real = await load<typeof import('../../src/modules/platform-console/packs/safety.js')>();
  return { ...real, scanPack: (raw: unknown) => ((raw as { name?: string }).name === refuse.name ? [{ path: 'sections', reason: 'a password, key, token or other secret' }] : real.scanPack(raw)) };
});
const url = process.env.TEST_DATABASE_URL;

describe('shipped packages', () => {
  it('all pass the safety check', async () => {
    await import('../../src/objects/index.js');
    const { starterPackContents } = await import('../../src/modules/platform-console/packs/store.js'); const { scanPack } = await import('../../src/modules/platform-console/packs/safety.js');
    const packs = starterPackContents();
    expect(packs.map((p) => p.key)).toContain('starter_ecm');
    expect(packs.flatMap((p) => scanPack(p.content).map((f) => `${p.key}: ${f.path}: ${f.reason}`))).toEqual([]);
  });
});

describe.skipIf(!url)('a refused package', () => {
  let db: typeof import('../../src/db/client.js');
  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js');
    await (await import('../../src/db/migrate.js')).runMigrations(); await (await import('../../src/platform/ddl.js')).syncObjectTables();
    await (await import('../../src/app.js')).buildApp();
  }, 180_000);
  afterAll(async () => { await db?.pool.end().catch(() => undefined); });
  it('leaves the others listed and is named', async () => {
    const { starterPackContents, ensureStarterPacks, listPacks } = await import('../../src/modules/platform-console/packs/store.js');
    const ecm = starterPackContents().find((p) => p.key === 'starter_ecm')!; refuse.name = ecm.content.name;
    const { across } = await import('../../src/db/scope.js');
    const [refused, listed] = await across('controls', async () => [await ensureStarterPacks(), await listPacks()] as const);
    expect(refused.map((r) => r.key)).toEqual(['starter_ecm']);
    expect(listed.map((p) => p.key)).not.toContain('starter_ecm'); expect(listed.map((p) => p.key)).toContain('starter_crm');
  });
});
