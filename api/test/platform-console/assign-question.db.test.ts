// A colleague given a question of the setup questionnaire is emailed its link, once (CONS-056). Everyone is fictional.
import { beforeAll, describe, expect, it } from 'vitest';

const url = process.env.TEST_DATABASE_URL;
describe.skipIf(!url)('a question given to a colleague', () => {
  let db: typeof import('../../src/db/client.js'); let q: typeof import('../../src/modules/platform-console/readiness/questionnaire.js'); let agencyId = '';
  const operator = { user: { id: 'zz', name: 'ZZTEST Operator', email: 'op@example.test' }, ip: '' } as never;
  const who = () => ({ id: null, name: 'ZZTEST Admin', via: 'link' as const, actor: operator });
  const sent = async () => (await db.query<{ body: string }>(`select body from outbox_message where agency_id = $1 and to_address = 'colleague@example.test'`, [agencyId]));
  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    db = await import('../../src/db/client.js'); await import('../../src/app.js'); q = await import('../../src/modules/platform-console/readiness/questionnaire.js');
    const { createAgency } = await import('../../src/lib/agencies.js'); agencyId = (await createAgency({ name: 'ZZTEST Assign', slug: `zztest-assign-${Date.now()}` })).id;
    await q.createLink(agencyId, operator);
  }, 120_000);

  it('emails the link once for one address, and nobody without an address', async () => {
    await q.assignQuestion(agencyId, 'Q04', { name: 'ZZTEST Colleague' }, who()); expect(await sent()).toHaveLength(0);
    await q.assignQuestion(agencyId, 'Q04', { name: 'ZZTEST Colleague', email: 'Colleague@example.test' }, who());
    await q.assignQuestion(agencyId, 'Q04', { name: 'ZZTEST Colleague', email: 'colleague@example.test' }, who());
    const mails = await sent(); expect(mails).toHaveLength(1); expect(mails[0]!.body).toContain('/questionnaire/');
  });
});
