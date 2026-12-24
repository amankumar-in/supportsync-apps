// A report about an answer reaches SupportSync without the conversation. Everyone is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';

const url = process.env.TEST_DATABASE_URL;
describe.skipIf(!url)('reports about guidance answers', () => {
  let db: typeof import('../../src/db/client.js'); let reports: typeof import('../../src/modules/guidance/reports.js'); let ctx: Ctx; let conversation = '';
  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); await import('../../src/app.js'); reports = await import('../../src/modules/guidance/reports.js');
    const { createAgency } = await import('../../src/lib/agencies.js'); const agency = await createAgency({ name: 'ZZTEST Reports Agency', slug: `zztest-rep-${Date.now()}`, timezone: 'America/Los_Angeles' });
    ctx = { agency, user: { id: `zz-${Date.now()}`, name: 'ZZTEST Staff' } } as unknown as Ctx;
    conversation = (await db.query<{ id: string }>(`insert into assistant_conversation (agency_id, user_id, title, created_at, updated_at) values ($1, $2, 'ZZTEST', now(), now()) returning id`, [agency.id, ctx.user.id]))[0]!.id;
  }, 120_000);
  afterAll(async () => { await db?.pool.end().catch(() => undefined); });

  it('carries the cited pages and the note, and nothing else of the conversation', async () => {
    const answer = 'ZZTEST Member is due in 30 days [ZZTEST Guide, p. 4](/documents/guidance/11111111-1111-4111-8111-111111111111?page=4).';
    await reports.fileReport(ctx, { conversationId: conversation, kind: 'wrong', answer, note: 'The page says 45 days.' });
    const mine = (await reports.consoleReports()).filter((r) => r.agency === 'ZZTEST Reports Agency');
    expect(mine[0]).toMatchObject({ kind: 'wrong', note: 'The page says 45 days.', documents: ['A document no longer in the library, p. 4'] });
    expect(JSON.stringify(mine)).not.toContain('ZZTEST Member'); expect(JSON.stringify(mine)).not.toContain(ctx.user.name);
  });
  it('refuses a note with a Medi-Cal number, and a conversation of somebody else', async () => {
    await expect(reports.fileReport(ctx, { conversationId: conversation, kind: 'gap', answer: '', note: 'Member 91234567A' })).rejects.toThrow('Medi-Cal number');
    await expect(reports.fileReport({ ...ctx, user: { id: 'someone-else', name: 'ZZTEST Other' } } as unknown as Ctx, { conversationId: conversation, kind: 'gap', answer: '', note: 'x' })).rejects.toThrow();
  });
});
