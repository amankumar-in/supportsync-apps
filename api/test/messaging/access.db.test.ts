// Who reads a conversation about a member (COMM-130), who may be brought into one (COMM-060), and what a change of hands says (COMM-057, 067).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const url = process.env.TEST_DATABASE_URL;
describe.skipIf(!url)('conversations and who may open them', () => {
  let db: typeof import('../../src/db/client.js'); let agencyId = ''; let threadId = ''; let queueId = '';
  const people: Record<string, string> = {};

  const ctxOf = async (role: string) => (await (await import('../../src/modules/reports/store.js')).ctxForUser(agencyId, people[role]!))!;

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/app.js'); db = await import('../../src/db/client.js');
    agencyId = (await (await import('../../src/lib/agencies.js')).createAgency({ name: 'ZZTEST Access Agency', slug: `zztest-access-${Date.now()}`, timezone: 'America/Los_Angeles' })).id;
    for (const role of ['agency_admin', 'billing_specialist', 'intake_coordinator', 'trainee']) {
      const id = `zz-access-${role}-${Date.now()}`; people[role] = id;
      await db.query(`insert into "user" (id, name, email) values ($1, $2, $3)`, [id, `ZZTEST ${role}`, `${id}@example.test`]);
      await db.query(`insert into membership (id, agency_id, user_id, role_id, status, created_at) select gen_random_uuid(), $1, $2, id, 'active', now() from role where agency_id = $1 and key = $3`, [agencyId, id, role]);
    }
    const engine = await import('../../src/platform/engine.js'); const svc = await import('../../src/modules/messaging/service.js');
    const admin = await ctxOf('agency_admin');
    const member = await engine.createRecord(admin, 'member', { first_name: 'ZZTEST', last_name: 'Access', date_of_birth: '1980-01-01', status: 'active' }, {});
    const queue = await engine.createRecord(admin, 'message_queue', { name: 'ZZTEST Named inbox', member_ids: [people.intake_coordinator], assignment_method: 'manual' }, {});
    queueId = queue.id;
    threadId = (await svc.createThread(admin, { memberId: member.id, person: { object: 'member', id: member.id }, subject: 'ZZTEST about a member' })).id;
  }, 120_000);
  afterAll(async () => { await db?.pool.end().catch(() => undefined); });

  it('keeps what is said about a member from billing, in the inbox and in the record lists', async () => {
    const svc = await import('../../src/modules/messaging/service.js'); const engine = await import('../../src/platform/engine.js');
    const billing = await ctxOf('billing_specialist');
    await expect(svc.threadFor(billing, threadId)).rejects.toThrow(/not found/i);
    const listed = await engine.listRecords(billing, 'conversation', { pageSize: 50 } as never) as unknown as { rows?: Array<{ id: string }>; records?: Array<{ id: string }> };
    expect((listed.rows ?? listed.records ?? []).map((r) => r.id)).not.toContain(threadId);
    await expect(svc.threadFor(await ctxOf('intake_coordinator'), threadId)).resolves.toMatchObject({ id: threadId });
  });

  it('refuses a mention of someone who cannot open the member, before the note is kept', async () => {
    const svc = await import('../../src/modules/messaging/service.js');
    const admin = await ctxOf('agency_admin'); const trainee = people.trainee!;
    await expect(svc.sendMessage(admin, threadId, { channel: 'note', body: `Please look @[ZZTEST trainee](${trainee})` })).rejects.toThrow(/cannot open this member/);
    expect(await db.query(`select 1 from msg_message where thread_id = $1`, [threadId])).toHaveLength(0);
    await expect(svc.updateThread(admin, threadId, { assigneeId: trainee })).rejects.toThrow(/cannot open this member/);
    await expect(svc.sendMessage(admin, threadId, { channel: 'note', body: `Please look @[ZZTEST intake](${people.intake_coordinator})` })).resolves.toMatchObject({ outcome: 'sent' });
  });

  it('says whom a conversation was taken from', async () => {
    const svc = await import('../../src/modules/messaging/service.js'); const admin = await ctxOf('agency_admin');
    await svc.updateThread(admin, threadId, { assigneeId: people.intake_coordinator, queueId });
    await svc.updateThread(admin, threadId, { assigneeId: people.agency_admin });
    const events = await db.query<{ body: string }>(`select body from msg_message where thread_id = $1 and channel = 'event' order by created_at`, [threadId]);
    expect(events.map((e) => e.body).join(' | ')).toContain('from ZZTEST intake_coordinator to themself');
  });

  it('keeps a conversation about a substance use treatment episode sensitive while it is linked', async () => {
    const engine = await import('../../src/platform/engine.js'); const svc = await import('../../src/modules/messaging/service.js'); const admin = await ctxOf('agency_admin');
    const thread = await svc.threadFor(admin, threadId);
    const program = await engine.createRecord(admin, 'program', { name: 'ZZTEST Treatment', type: 'ecm', status: 'active', part2_program: true }, { incomplete: true } as never);
    const episode = await engine.createRecord(admin, 'episode', { member_id: thread.member_id, program_id: program.id }, { incomplete: true } as never);
    await svc.linkThread(admin, threadId, 'episode', episode.id);
    expect((await svc.threadFor(admin, threadId)).sensitive).toBe(true);
    await expect(svc.updateThread(admin, threadId, { sensitive: false })).rejects.toThrow(/stays sensitive/);
    expect((await svc.threadDetail(admin, threadId)).sensitive_because).toContain('restricted episode');
    await svc.unlinkThread(admin, threadId, 'episode', episode.id);
    await expect(svc.updateThread(admin, threadId, { sensitive: false })).resolves.toBeUndefined();
  });

  it('sends a helper nothing on a sensitive matter, on any channel', async () => {
    const engine = await import('../../src/platform/engine.js'); const svc = await import('../../src/modules/messaging/service.js'); const admin = await ctxOf('agency_admin');
    const memberId = (await svc.threadFor(admin, threadId)).member_id!;
    const helper = await engine.createRecord(admin, 'member_contact', { member_id: memberId, first_name: 'ZZTEST', last_name: 'Helper', relationship: 'sibling', email: 'zz-helper@example.test', may_receive_messages: true }, { incomplete: true } as never);
    const thread = await svc.createThread(admin, { memberId, person: { object: 'member_contact', id: helper.id }, subject: 'ZZTEST private matter', sensitive: true });
    for (const channel of ['secure', 'email'] as const) {
      const sent = await svc.sendMessage(admin, thread.id, { channel, subject: 'ZZTEST', body: 'About the treatment plan.' });
      expect(sent.outcome).toBe('blocked');
      expect(sent.reasons.join(' ')).toContain('Sensitive messages never go to a helper');
    }
  });

  it('carries none of a tagged conversation\u2019s words into a task', async () => {
    const svc = await import('../../src/modules/messaging/service.js'); const scope = await import('../../src/db/scope.js'); const admin = await ctxOf('agency_admin');
    const memberId = (await svc.threadFor(admin, threadId)).member_id!;
    const thread = await svc.createThread(admin, { memberId, subject: 'ZZTEST private words' });
    const note = await svc.sendMessage(admin, thread.id, { channel: 'note', body: 'ZZTEST hidden detail' });
    const task = await scope.inAgency(agencyId, () => scope.openTags('charge' as never, async () => {
      await db.query(`update o_conversation set sensitive_tags = array['sensitive_service'] where id = $1`, [thread.id]);
      return svc.convertToTask(admin, thread.id, { messageId: note.message!.id, subject: 'Follow up: ZZTEST private words' });
    }));
    expect(String(task.subject)).toBe('Follow up on a restricted conversation');
    expect(String(task.description)).not.toContain('hidden detail');
  });

  it('warns before care details go to a relative with no release, and takes no file for them', async () => {
    const svc = await import('../../src/modules/messaging/service.js'); const engine = await import('../../src/platform/engine.js'); const admin = await ctxOf('agency_admin');
    const memberId = (await svc.threadFor(admin, threadId)).member_id!;
    const sister = await engine.createRecord(admin, 'member_contact', { member_id: memberId, first_name: 'ZZTEST', last_name: 'Sister', relationship: 'sibling', email: 'zz-sister@example.test', may_receive_messages: true }, { incomplete: true } as never);
    const thread = await svc.createThread(admin, { memberId, person: { object: 'member_contact', id: sister.id }, subject: 'ZZTEST ride' });
    expect((await svc.threadDetail(admin, thread.id)).care_warning).toContain('May discuss care: no');
    expect((await svc.composeOptions(admin, { object: 'member_contact', id: sister.id })) as { care_warning?: string }).toMatchObject({ care_warning: expect.stringContaining('no') });
  });

  it('gives figures about member messages, as counts only, to those who read member messages', async () => {
    const svc = await import('../../src/modules/messaging/service.js'); const { messageFigures } = await import('../../src/modules/messaging/figures.js'); const admin = await ctxOf('agency_admin');
    await svc.markRead(admin, threadId);
    const figures = await messageFigures(admin, 30);
    expect(figures.opened).toBeLessThanOrEqual(figures.received);
    expect(figures.opt_outs).toBeGreaterThanOrEqual(0);
    await expect(messageFigures(await ctxOf('billing_specialist'), 30)).rejects.toThrow('cannot see figures');
  });

  it('takes no reply where replies are off, and a new message goes to a new conversation', async () => {
    const app = await import('../../src/modules/messaging/member-app.js'); const svc = await import('../../src/modules/messaging/service.js'); const admin = await ctxOf('agency_admin');
    const memberId = (await svc.threadFor(admin, threadId)).member_id!;
    const who = { object: 'member' as const, id: memberId, memberId };
    const first = await app.fromApp(admin.agency.id, who, 'ZZTEST first', { category: 'Billing' });
    const thread = (await app.appMessages(admin.agency.id, who)).find((m) => m.id === first)!.thread_id;
    await svc.updateThread(admin, thread, { repliesOff: true });
    await expect(app.fromApp(admin.agency.id, who, 'ZZTEST again', { threadId: thread })).rejects.toThrow('turned replies off');
    const next = await app.fromApp(admin.agency.id, who, 'ZZTEST new one');
    expect((await app.appMessages(admin.agency.id, who)).find((m) => m.id === next)!.thread_id).not.toBe(thread);
  });

  it('keeps only the listed looks of an email and writes them for mail programs', async () => {
    const { cleanDoc, emailHtml } = await import('../../src/modules/messaging/rich-text.js');
    const doc = cleanDoc({ type: 'doc', content: [{ type: 'paragraph', attrs: { textAlign: 'center' }, content: [{ type: 'text', text: 'Hi', marks: [{ type: 'textStyle', attrs: { color: 'crimson', fontSize: 'url(x)' } }] }] }] })!;
    const out = emailHtml(doc, null, '');
    expect(out).toContain('text-align:center');
    expect(out).toContain('color:crimson');
    expect(out).not.toContain('url(');
  });
});
