// What a real agency may not do before its papers stand: keep people in a compliance register without the signed privacy agreement, and send a California-only record through a service elsewhere. Fictional data only.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { approveService } from '../approve-service.js';

const url = process.env.TEST_DATABASE_URL;
describe.skipIf(!url)('papers of a real agency', () => {
  let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js'); let processors: typeof import('../../src/modules/platform-console/processors.js'); let agencyId: string; let ctx: Awaited<ReturnType<typeof import('../../src/modules/workflow/store.js')['systemCtx']>>;
  const platform = (info: object) => db.query(`update agency set settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{platform}', $2::jsonb) where id = $1`, [agencyId, JSON.stringify(info)]);
  const settings = async () => (await db.query<{ settings: Record<string, unknown> }>(`select settings from agency where id = $1`, [agencyId]))[0]!;
  const incident = () => engine.createRecord(ctx, 'privacy_incident', { summary: 'ZZTEST letter to the wrong address', discovered_on: '2026-12-01', category: 'other', what_happened: 'ZZTEST' }, { system: true });
  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/app.js'); db = await import('../../src/db/client.js'); engine = await import('../../src/platform/engine.js'); processors = await import('../../src/modules/platform-console/processors.js'); await (await import('../../src/db/migrate.js')).runMigrations(); await (await import('../../src/platform/ddl.js')).syncObjectTables();
    agencyId = (await (await import('../../src/lib/agencies.js')).createAgency({ name: 'ZZTEST Papers', slug: `zztest-papers-${Date.now()}`, timezone: 'America/Los_Angeles' })).id; ctx = await (await import('../../src/modules/workflow/store.js')).systemCtx(agencyId);
  }, 120_000);
  afterAll(async () => { await db?.query(`delete from pc_processor where provider like 'zztest-ca%'`).catch(() => undefined); await db?.pool.end().catch(() => undefined); });

  it('takes an entry of a demo agency, and none of a real one before the agreement is recorded (COMP-235)', async () => {
    await platform({ kind: 'demo' }); await expect(incident()).resolves.toBeTruthy();
    await platform({ kind: 'production' }); await expect(incident()).rejects.toThrow(/signed business associate agreement/);
    await platform({ kind: 'production', baaReference: 'ZZTEST BAA', baaRecordedAt: '2026-11-01' }); const { mustBeFictional } = await import('../../src/modules/platform-console/tenant-info.js');
    expect(mustBeFictional(await settings() as never)).toBe(false); await expect(incident()).resolves.toBeTruthy();
  });
  it('stops a California-only record at a service that is not recorded as staying in California (COMP-172)', async () => {
    const at = await settings(); await approveService('fax', 'zztest-ca'); const ask = (tags: string[], agency = at) => processors.taggedProblem(agency as never, 'fax', 'zztest-ca', tags);
    expect(await ask(['abortion'])).toMatch(/not recorded as keeping its data in California/); expect(await ask(['part2'])).toBeNull(); expect(await ask([])).toBeNull();
    await db.query(`update pc_processor set in_california = true where provider = 'zztest-ca'`); expect(await ask(['abortion'])).toBeNull();
    expect(await processors.taggedProblem(at as never, 'fax', 'zztest-ca-unknown', ['sensitive_service'])).toMatch(/California/);
  });
});
