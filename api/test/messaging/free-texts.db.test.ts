// A text without a written agreement must be free to the person (COMM-205). Only a real texting service can charge anybody, so this file stands one in; nothing is sent.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/modules/messaging/adapters.js', async (original) => {
  const real = await original<typeof import('../../src/modules/messaging/adapters.js')>();
  return { ...real, adapterFor: (channel: 'sms' | 'email') => ({ ...real.adapterFor(channel)!, live: true, send: async () => { throw new Error('Nothing is sent in this test.'); } }) };
});
vi.mock('../../src/modules/platform-console/outside.js', async (original) => ({ ...(await original<object>()), reachesOutside: async () => true }));

const url = process.env.TEST_DATABASE_URL;
describe.skipIf(!url)('texts that could cost the person', () => {
  let db: typeof import('../../src/db/client.js'); let agencyId = '';
  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/app.js'); db = await import('../../src/db/client.js');
    agencyId = (await (await import('../../src/lib/agencies.js')).createAgency({ name: 'ZZTEST Free Agency', slug: `zztest-free-${Date.now()}`, timezone: 'America/Los_Angeles' })).id;
    await db.query(`update agency set phone = '+18055550100' where id = $1`, [agencyId]); // a text without a written agreement names a number to call
    /* Noon in California, so that quiet hours do not decide. */ (await import('../../src/lib/clock.js')).setClockOffset(new Date('2026-12-23T20:00:00Z').getTime() - Date.now());
  }, 120_000);
  afterAll(async () => { (await import('../../src/lib/clock.js')).setClockOffset(0); await db?.pool.end().catch(() => undefined); });

  it('keeps a text off until the number’s contract says it is free, and lets an agreement in writing stand instead', async () => {
    const engine = await import('../../src/platform/engine.js'); const send = await import('../../src/modules/messaging/send.js'); const agreements = await import('../../src/modules/messaging/agreements.js');
    const ctx = (await import('../../src/modules/workflow/store.js')).systemCtxFor((await db.query<never>(`select * from agency where id = $1`, [agencyId]))[0]!);
    const phone = '+18055550177'; const m = await engine.createRecord(ctx, 'member', { first_name: 'ZZTEST', last_name: 'Free', date_of_birth: '1980-01-01', status: 'active', phone, ok_text: true }, { system: true, skipHooks: true });
    await db.query(`insert into msg_address (agency_id, channel, address, person_object, person_id, verified_at, created_at) values ($1, 'sms', $2, 'member', $3, now(), now())`, [agencyId, phone, m.id]);
    const ask = () => send.sendToPerson({ agencyId, userId: null, to: { memberId: m.id }, channel: 'sms', use: 'appointment', words: { en: 'ZZTEST Free Agency: see you soon.', es: 'ZZTEST: hasta pronto.' }, ask: true });
    const before = await ask(); expect(before.sent).toBe(false); expect(before.sent ? '' : before.reasons.join(' ')).toContain('a text must be free to the person');
    await agreements.addAgreement(agencyId, { object: 'member', id: m.id, memberId: m.id }, { channel: 'sms', address: phone, basis: 'written', topics: ['appointments'] as never, how: 'website', agreedOn: '2026-12-01', by: null });
    expect((await ask()).sent).toBe(true);
  });
});
