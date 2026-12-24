// The second sign-in step of Operators cannot be switched off where a real agency is held. Everyone is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const url = process.env.TEST_DATABASE_URL;
describe.skipIf(!url)('two-step verification of Operators', () => {
  let db: typeof import('../../src/db/client.js'); let rule: typeof import('../../src/modules/platform-console/two-step.js'); let agencyId = ''; let sales = ''; const was = process.env.ENVIRONMENT; const others: Array<{ id: string; settings: unknown }> = [];
  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); await import('../../src/app.js'); rule = await import('../../src/modules/platform-console/two-step.js');
    const { createAgency } = await import('../../src/lib/agencies.js'); agencyId = (await createAgency({ name: 'ZZTEST Two Step Agency', slug: `zztest-two-${Date.now()}` })).id; sales = (await createAgency({ name: 'ZZTEST Two Step Sales', slug: `zztest-two-sales-${Date.now()}` })).id;
    delete process.env.ENVIRONMENT;
    // Real agencies that other test files left behind stand aside while this one decides when there is one.
    others.push(...await db.query<{ id: string; settings: unknown }>(`select id, settings from agency where settings->'platform'->>'kind' = 'production'`));
    await db.query(`update agency set settings = jsonb_set(settings, '{platform,kind}', '"demo"') where settings->'platform'->>'kind' = 'production'`);
  }, 120_000);
  afterAll(async () => {
    delete process.env.OPERATOR_TWO_STEP; if (was === undefined) delete process.env.ENVIRONMENT; else process.env.ENVIRONMENT = was;
    for (const id of [agencyId, sales]) await db?.query(`update agency set settings = settings #- '{platform}' where id = $1`, [id]).catch(() => undefined);
    for (const o of others) await db?.query(`update agency set settings = $2 where id = $1`, [o.id, JSON.stringify(o.settings)]).catch(() => undefined);
    await db?.pool.end().catch(() => undefined);
  });

  it('is required unless the server says otherwise', async () => { delete process.env.OPERATOR_TWO_STEP; expect(await rule.twoStepRule()).toEqual({ needed: true, off: false }); });
  it('can stay off while the only production workspace is our own sales workspace', async () => {
    process.env.OPERATOR_TWO_STEP = 'off';
    await db.query(`update agency set settings = jsonb_set(coalesce(settings, '{}'), '{platform}', '{"kind":"production","company":true}') where id = $1`, [sales]);
    expect(await rule.twoStepRule()).toEqual({ needed: false, off: true });
  });
  it('lets our own sales workspace in with a password alone only while the console may, and no other agency of production', async () => {
    process.env.OPERATOR_TWO_STEP = 'off';
    const ours = { settings: { platform: { kind: 'production', company: true } } }; const customer = { settings: { platform: { kind: 'production' } } };
    expect([(await rule.policyHere(ours)).requireTwoStep, (await rule.policyHere(ours)).passwordSignIn]).toEqual(['off', true]);
    expect((await rule.policyHere(customer)).requireTwoStep).toBe('everyone');
    process.env.ENVIRONMENT = 'production'; expect((await rule.policyHere(ours)).requireTwoStep).toBe('everyone'); delete process.env.ENVIRONMENT;
    delete process.env.OPERATOR_TWO_STEP; expect((await rule.policyHere(ours)).requireTwoStep).toBe('everyone'); process.env.OPERATOR_TWO_STEP = 'off';
  });
  it('cannot be switched off on a server marked production', async () => {
    process.env.ENVIRONMENT = 'production'; expect(await rule.twoStepRule()).toEqual({ needed: true, off: false }); delete process.env.ENVIRONMENT;
  });
  it('cannot be switched off once a real customer agency is held', async () => {
    process.env.OPERATOR_TWO_STEP = 'off';
    await db.query(`update agency set settings = jsonb_set(coalesce(settings, '{}'), '{platform}', '{"kind":"production"}') where id = $1`, [agencyId]);
    expect(await rule.twoStepRule()).toEqual({ needed: true, off: false });
  });
});
