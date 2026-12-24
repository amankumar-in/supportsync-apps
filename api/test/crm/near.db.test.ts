// Partner organizations near where a person stands, against a stand-in of the address finder. Every organization is made up.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const url = process.env.TEST_DATABASE_URL;
/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('partners near me (SCRM-207)', () => {
  let db: typeof import('../../src/db/client.js'); let near: typeof import('../../src/modules/crm/near.js'); let ctx: import('../../src/lib/context.js').Ctx;
  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/app.js'); db = await import('../../src/db/client.js'); near = await import('../../src/modules/crm/near.js');
    await (await import('../../src/db/migrate.js')).runMigrations(); await (await import('../../src/platform/ddl.js')).syncObjectTables();
    const a = await (await import('../../src/lib/agencies.js')).createAgency({ name: 'ZZTEST Near Agency', slug: `zztest-near-${Date.now()}`, timezone: 'America/Los_Angeles' });
    const { systemCtxFor } = await import('../../src/modules/workflow/store.js'); ctx = systemCtxFor((await db.query<any>(`select * from agency where id = $1`, [a.id]))[0]);
    const { createRecord } = await import('../../src/platform/engine.js');
    for (const [name, street] of [['ZZTEST Far Pantry', '2 Far Road'], ['ZZTEST Near Clinic', '1 Near Street'], ['ZZTEST No Address', '']]) await createRecord(ctx, 'organization', { name, street, city: street ? 'Town' : '', state: 'CA' }, { system: true, skipHooks: true });
  }, 120_000);
  afterAll(async () => { delete process.env.GEOCODE_URL; await db?.pool.end().catch(() => undefined); });

  const finder = (async (address: any) => new Response(JSON.stringify([String(address).includes('Near') ? { lat: '34.95', lon: '-120.43', place_rank: 30 } : { lat: '34.42', lon: '-119.70', place_rank: 30 }]))) as typeof fetch;

  it('says it is not connected without an address finder', async () => {
    delete process.env.GEOCODE_URL;
    expect(await near.organizationsNear(ctx, { lat: 34.95, lon: -120.43 }, finder)).toEqual({ connected: false, places: [], looked: 0 });
  });
  it('lists the organizations with a street address, nearest first', async () => {
    process.env.GEOCODE_URL = 'http://finder.zztest';
    const found = await near.organizationsNear(ctx, { lat: 34.95, lon: -120.43 }, finder);
    expect(found.places.map((p) => [p.name, p.miles > 0])).toEqual([['ZZTEST Near Clinic', false], ['ZZTEST Far Pantry', true]]);
    expect(found.looked).toBe(3);
  });
});
