// Who reads a conversation about a member (COMM-130), who may be brought into one (COMM-060), and what a change of hands says (COMM-057, 067).
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

const url = process.env.TEST_DATABASE_URL;
describe.skipIf(!url)('conversations and who may open them', () => {
  let db: typeof import('../../src/db/client.js'); let agencyId = ''; let threadId = ''; let queueId = '';
  const people: Record<string, string> = {};

  /** The time of day decides what may be sent: noon in California, so that a run at night finds no quiet hours. */
  const noon = async () => (await import('../../src/lib/clock.js')).setClockOffset(new Date('2026-12-23T20:00:00Z').getTime() - Date.now()); afterEach(async () => { (await import('../../src/lib/clock.js')).setClockOffset(0); });
  const ctxOf = async (role: string) => (await (await import('../../src/modules/reports/store.js')).ctxForUser(agencyId, people[role]!))!;

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/app.js'); db = await import('../../src/db/client.js');
    agencyId = (await (await import('../../src/lib/agencies.js')).createAgency({ name: 'ZZTEST Access Agency', slug: `zztest-access-${Date.now()}`, timezone: 'America/Los_Angeles' })).id;
    for (const role of ['agency_admin', 'billing_specialist', 'intake_coordinator', 'trainee']) {
      const id = `zz-access-${role}-${Date.now()}`; people[role] = id;
      await db.queryAs('test', `insert into \"user\" (id, name, email) values ($1, $2, $3)`, [id, `ZZTEST ${role}`, `${id}@example.test`]);
      await db.query(`insert into membership (id, agency_id, user_id, role_id, status, created_at) select gen_random_uuid(), $1, $2, id, 'active', now() from role where agency_id = $1 and key = $3`, [agencyId, id, role]);
    }
    const engine = await import('../../src/platform/engine.js'); const svc = await import('../../src/modules/messaging/service.js');
    const admin = await ctxOf('agency_admin');
    const member = await engine.createRecord(admin, 'member', { first_name: 'ZZTEST', last_name: 'Access', date_of_birth: '1980-01-01', status: 'active' }, {});
    const queue = await engine.createRecord(admin, 'message_queue', { name: 'ZZTEST Named inbox', member_ids: [people.intake_coordinator], assignment_method: 'manual' }, {});
    queueId = queue.id;
    threadId = (await svc.createThread(admin, { memberId: member.id, person: { object: 'member', id: member.id }, subject: 'ZZTEST about a member' })).id;
  }, 120_000);
  afterAll(async () => { (await import('../../src/lib/clock.js')).setClockOffset(0); await db?.pool.end().catch(() => undefined); });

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
    const { cleanDoc, docHtml } = await import('../../src/modules/messaging/rich-text.js');
    const doc = cleanDoc({ type: 'doc', content: [{ type: 'paragraph', attrs: { textAlign: 'center' }, content: [{ type: 'text', text: 'Hi', marks: [{ type: 'textStyle', attrs: { color: 'crimson', fontSize: 'url(x)' } }] }] }] })!;
    const out = docHtml(doc, null);
    expect(out).toContain('text-align:center');
    expect(out).toContain('color:crimson');
    expect(out).not.toContain('url(');
  });

  it('sends a secure email as a link only, opens it with the password, and ends it when withdrawn', async () => { await noon();
    const svc = await import('../../src/modules/messaging/service.js'); const engine = await import('../../src/platform/engine.js');
    const secure = await import('../../src/modules/messaging/secure-email.js'); const { runAction } = await import('../../src/platform/actions.js');
    const admin = await ctxOf('agency_admin');
    const email = `zz.secure.${Date.now()}@example.test`;
    const member = await engine.createRecord(admin, 'member', { first_name: 'ZZTEST', last_name: 'Secure', date_of_birth: '1981-01-01', status: 'active', email, ok_email: true });
    await db.query(`insert into msg_address (agency_id, channel, address, person_object, person_id, verified_at, created_at) values ($1,'email',$2,'member',$3,now(),now())`, [agencyId, email, member.id]);
    const clock = await import('../../src/lib/clock.js'); clock.setClockOffset(new Date('2027-01-12T20:00:00Z').getTime() - Date.now()); // noon: no quiet hours
    const thread = await svc.createThread(admin, { memberId: member.id, person: { object: 'member', id: member.id }, subject: 'ZZTEST secure' });
    const sent = await svc.sendMessage(admin, thread.id, { channel: 'email', subject: 'ZZTEST results', body: 'Your diabetes result is here.', secure: { days: 7, password: 'harbor-42' } });
    expect(sent.reasons).toEqual([]);
    const [out] = await db.query<{ body: string; subject: string }>(`select body, subject from outbox_message where id = $1`, [sent.message!.outbox_id]);
    expect(`${out!.subject} ${out!.body}`).not.toContain('diabetes');
    const token = /\/secure\/([\w-]+)/.exec(out!.body)![1]!;
    expect(await secure.openSecureEmail(token, undefined, '', false)).toMatchObject({ locked: true });
    await expect(secure.openSecureEmail(token, 'wrong-one', '', false)).rejects.toMatchObject({ statusCode: 401 });
    expect(await secure.openSecureEmail(token, 'harbor-42', '', true)).toMatchObject({ locked: false, body: 'Your diabetes result is here.' });
    await runAction(admin, 'withdraw_secure_email', { message_id: sent.message!.id });
    await expect(secure.openSecureEmail(token, 'harbor-42', '', false)).rejects.toMatchObject({ statusCode: 404 });
  });

  it('answers once by email while the assignee is away, with the reply signature on a later email', async () => {
    const svc = await import('../../src/modules/messaging/service.js'); const engine = await import('../../src/platform/engine.js');
    const settings = await import('../../src/modules/messaging/settings.js');
    const admin = await ctxOf('agency_admin');
    const email = `zz.away.${Date.now()}@example.test`;
    const member = await engine.createRecord(admin, 'member', { first_name: 'ZZTEST', last_name: 'Away', date_of_birth: '1982-01-01', status: 'active', email, ok_email: true });
    await db.query(`insert into msg_address (agency_id, channel, address, person_object, person_id, verified_at, created_at) values ($1,'email',$2,'member',$3,now(),now())`, [agencyId, email, member.id]);
    await db.query(`insert into msg_agreement (agency_id, person_object, person_id, member_id, channel, address, basis, how, agreed_on, created_at) values ($1,'member',$2,$2,'email',$3,'number_given','told',current_date,now()) on conflict do nothing`, [agencyId, member.id, email]); await db.query(`update msg_agreement set how = 'told' where person_id = $1 and channel = 'email'`, [member.id]);
    const thread = await svc.createThread(admin, { memberId: member.id, person: { object: 'member', id: member.id }, subject: 'ZZTEST away' });
    const para = (text: string) => ({ type: 'doc' as const, content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });
    await settings.saveUserSetting(agencyId, people.agency_admin!, { signature_doc: para('Main sign'), signature: 'Main sign', reply_signature_doc: para('Short sign') });
    const first = await svc.sendMessage(admin, thread.id, { channel: 'email', subject: 'ZZTEST', body: 'Hello.' });
    const second = await svc.sendMessage(admin, thread.id, { channel: 'email', subject: 'ZZTEST', body: 'Hello again.' });
    const words = async (id: string) => (await db.query<{ body: string }>(`select body from outbox_message where id = $1`, [id]))[0]!.body;
    expect(await words(first.message!.outbox_id!)).toContain('Main sign');
    expect(await words(second.message!.outbox_id!)).toContain('Short sign');
    await settings.saveUserSetting(agencyId, people.agency_admin!, { out_of_office: { from: '2020-01-01T00:00:00Z', until: null, autoReply: 'I am away until Monday.' } });
    expect((await settings.userSetting(agencyId, people.agency_admin!)).out_of_office.autoReply).toBe('I am away until Monday.');
    await db.query(`update o_conversation set assignee_id = $2 where id = $1`, [thread.id, people.agency_admin]);
    for (const body of ['Are you there?', 'Hello?']) await svc.receiveInbound(agencyId, { channel: 'email', from: email, body, threadId: thread.id });
    const sent = await db.query<{ body: string }>(`select body from outbox_message where agency_id = $1 and kind = 'away_reply' and related_id = $2`, [agencyId, thread.id]);
    expect(sent.length).toBe(1);
    expect(sent[0]!.body).toContain('I am away until Monday.');
    await settings.saveUserSetting(agencyId, people.agency_admin!, { out_of_office: { from: null, until: null } });
  });

  it('runs a rule on a message that arrives and on one that waits without a reply', async () => {
    const svc = await import('../../src/modules/messaging/service.js'); const engine = await import('../../src/platform/engine.js'); const run = await import('../../src/modules/messaging/rules-run.js');
    const admin = await ctxOf('agency_admin');
    const member = await engine.createRecord(admin, 'member', { first_name: 'ZZTEST', last_name: 'Rules', date_of_birth: '1983-01-01', status: 'active', email: `zz.rules.${Date.now()}@example.test` });
    const thread = await svc.createThread(admin, { memberId: member.id, person: { object: 'member', id: member.id }, subject: 'ZZTEST ride' });
    const add = (name: string, when: object, then: object) => db.query(`insert into msg_rule (agency_id, name, position, active, "when", "then", created_at) values ($1,$2,1,true,$3,$4,now())`, [agencyId, name, JSON.stringify(when), JSON.stringify(then)]);
    await add('ZZTEST every', { trigger: 'every', subjectContains: ['ride'] }, { tags: ['zz-ride'] });
    await add('ZZTEST waited', { trigger: 'unanswered', minutes: 5 }, { tags: ['zz-waited'] });
    await svc.receiveInbound(agencyId, { channel: 'email', from: String((member as unknown as { email: string }).email), body: 'Can you help?', threadId: thread.id });
    await db.query(`update o_conversation set waiting_since = now() - interval '1 hour' where id = $1`, [thread.id]);
    await run.unansweredRules(agencyId);
    const [after] = await db.query<{ tags: string[] }>(`select tags from o_conversation where id = $1`, [thread.id]);
    expect(after!.tags).toEqual(expect.arrayContaining(['zz-ride', 'zz-waited']));
    await db.query(`delete from msg_rule where agency_id = $1 and name like 'ZZTEST%'`, [agencyId]);
  });

  it('lets a role read a team inbox without replying, or keeps it out', async () => {
    const svc = await import('../../src/modules/messaging/service.js'); const engine = await import('../../src/platform/engine.js');
    const admin = await ctxOf('agency_admin');
    const queue = await engine.createRecord(admin, 'message_queue', { name: 'ZZTEST Role inbox', member_ids: [], role_access: { agency_admin: 'view' } });
    const thread = await svc.createThread(admin, { subject: 'ZZTEST role access', queueId: queue.id });
    await db.query(`update o_conversation set queue_id = $2, assignee_id = null where id = $1`, [thread.id, queue.id]);
    await expect(svc.threadFor(admin, thread.id)).resolves.toBeTruthy();
    await expect(svc.threadFor(admin, thread.id, 'edit')).rejects.toMatchObject({ statusCode: 403 });
    await db.query(`update o_message_queue set role_access = '{"agency_admin":"none"}' where id = $1`, [queue.id]);
    await db.query(`delete from msg_participant where thread_id = $1`, [thread.id]);
    await expect(svc.threadFor(admin, thread.id)).rejects.toMatchObject({ statusCode: 404 });
  });

  it('counts every role a person holds in a team inbox: the widest one, among those that open conversations', async () => {
    const svc = await import('../../src/modules/messaging/service.js'); const engine = await import('../../src/platform/engine.js'); const admin = await ctxOf('agency_admin');
    const queue = await engine.createRecord(admin, 'message_queue', { name: 'ZZTEST Two roles', member_ids: [] }); const thread = await svc.createThread(admin, { subject: 'ZZTEST two roles', queueId: queue.id });
    await db.query(`update o_conversation set queue_id = $2, assignee_id = null, created_by = null where id = $1`, [thread.id, queue.id]); await db.query(`delete from msg_participant where thread_id = $1`, [thread.id]);
    const role = async (key: string) => (await db.query<{ id: string }>(`select id from role where agency_id = $1 and key = $2`, [agencyId, key]))[0]!.id; const says = (access: object) => db.query(`update o_message_queue set role_access = $2 where id = $1`, [queue.id, JSON.stringify(access)]);
    const may = async (action: 'view' | 'edit') => svc.threadFor(await ctxOf('intake_coordinator'), thread.id, action).then(() => true, () => false); const inList = async () => { const ctx = await ctxOf('intake_coordinator'); const params: unknown[] = [agencyId, thread.id]; return (await db.query(`select 1 from o_conversation t where t.agency_id = $1 and t.id = $2 and ${svc.visibleSql(ctx, params)}`, params)).length === 1; };
    await says({ intake_coordinator: 'none', supervisor: 'reply' }); expect([await may('view'), await inList()]).toEqual([false, false]);
    await db.query(`insert into staff_role (agency_id, user_id, role_id, created_at) values ($1, $2, $3, now())`, [agencyId, people.intake_coordinator, await role('supervisor')]);
    expect([await may('view'), await inList(), await may('edit')]).toEqual([true, true, true]);
    await says({ intake_coordinator: 'none', supervisor: 'view' }); expect([await may('view'), await may('edit')]).toEqual([true, false]);
    await says({ intake_coordinator: 'none', supervisor: 'none' }); expect([await may('view'), await inList()]).toEqual([false, false]);
    // A role that opens no conversations opens no inbox either.
    const [plain] = await db.query<{ id: string }>(`insert into role (agency_id, key, name, permissions, record_access, system, created_at, updated_at) values ($1, 'zz_plain', 'ZZTEST Plain', array['task.view'], 'all', false, now(), now()) returning id`, [agencyId]);
    await db.query(`update staff_role set role_id = $3 where agency_id = $1 and user_id = $2`, [agencyId, people.intake_coordinator, plain!.id]); expect([await may('view'), await inList()]).toEqual([false, false]);
    await db.query(`delete from staff_role where agency_id = $1`, [agencyId]);
  });

  it('takes an email of a team mailbox into its inbox, once', async () => {
    const engine = await import('../../src/platform/engine.js'); const { runAction } = await import('../../src/platform/actions.js');
    await import('../../src/modules/messaging/mailboxes.js');
    const admin = await ctxOf('agency_admin');
    const queue = await engine.createRecord(admin, 'message_queue', { name: 'ZZTEST Mail inbox', member_ids: [] });
    const { id } = await runAction(admin, 'add_mailbox', { provider: 'google', address: `zz.team.${Date.now()}@example.test`, purpose: 'team', queue_id: queue.id }) as { id: string };
    const email = 'From: ZZTEST Sender <zz.sender@example.test>\nTo: team@example.test\nSubject: ZZTEST by hand\nMessage-ID: <zz-1@example.test>\n\nHello there.\n';
    const first = await runAction(admin, 'add_mailbox_email', { id, email }) as { added: boolean; threadId: string };
    expect(first.added).toBe(true);
    expect((await runAction(admin, 'add_mailbox_email', { id, email }) as { added: boolean }).added).toBe(false);
    const [t] = await db.query<{ queue_id: string }>(`select queue_id from o_conversation where id = $1`, [first.threadId]);
    expect(t!.queue_id).toBe(queue.id);
  });

  it('sends an outside care team member a secure summary only after the may-share check', async () => {
    const engine = await import('../../src/platform/engine.js'); const { runAction } = await import('../../src/platform/actions.js');
    await import('../../src/modules/messaging/outside-summary.js');
    const admin = await ctxOf('agency_admin');
    const member = await engine.createRecord(admin, 'member', { first_name: 'ZZTEST', last_name: 'Summary', date_of_birth: '1980-01-01' });
    const doctor = await engine.createRecord(admin, 'care_team_member', { member_id: member.id, kind: 'outside', name: 'ZZTEST Doctor', role: 'other', email: 'zz.doctor@example.test' });
    const input = { address_confirmed: true, care_team_member_id: doctor.id, purpose: 'care_coordination', subject: 'An update', message: 'ZZTEST summary words.', days: 7, password: 'zz-secret-1' };
    await expect(runAction(admin, 'send_outside_summary', { ...input, categories: ['sud_part2'] })).rejects.toThrow(/cannot be shared/);
    const none = await db.query(`select 1 from o_disclosure where member_id = $1`, [member.id]);
    expect(none).toHaveLength(0);
    const done = await runAction(admin, 'send_outside_summary', { ...input, categories: ['general_medical'] }) as { sent: boolean; reasons: string[] };
    expect(done.sent, done.reasons.join(' ')).toBe(true);
    const logged = await db.query<{ recipient_name: string; route: string }>(`select recipient_name, route from o_disclosure where member_id = $1`, [member.id]);
    expect(logged).toEqual([{ recipient_name: 'ZZTEST Doctor', route: 'secure_email' }]);
  });

  it('takes a fax into the team inbox of its line, and only a PDF', async () => {
    const engine = await import('../../src/platform/engine.js'); const { runAction } = await import('../../src/platform/actions.js');
    const admin = await ctxOf('agency_admin');
    const queue = await engine.createRecord(admin, 'message_queue', { name: 'ZZTEST Fax inbox', member_ids: [] });
    const { id } = await runAction(admin, 'add_mailbox', { provider: 'fax', address: '(805) 555-0142', purpose: 'team', queue_id: queue.id }) as { id: string };
    const add = (data: string) => runAction(admin, 'add_received_file', { id, from: '805-555-0100', file_name: 'zz.pdf', data: Buffer.from(data).toString('base64') });
    await expect(add('not a pdf at all')).rejects.toThrow();
    const { threadId } = await add('%PDF-1.4 ZZTEST') as { threadId: string };
    const [t] = await db.query<{ queue_id: string; subject: string }>(`select queue_id, subject from o_conversation where id = $1`, [threadId]);
    expect(t).toMatchObject({ queue_id: queue.id, subject: 'Fax from 805-555-0100' });
    expect(await db.query(`select 1 from msg_message where thread_id = $1 and channel = 'fax' and direction = 'in' and jsonb_array_length(attachments) = 1`, [threadId])).toHaveLength(1);
  });

  it('does not send a text again by itself when the server stopped while handing it over', async () => {
    const sender = await import('../../src/modules/messaging/sender.js');
    const admin = await ctxOf('agency_admin');
    const [row] = await db.query<{ id: string }>(`insert into outbox_message (agency_id, channel, "to", to_address, body, status, kind, meta, created_at) values ($1,'sms','+18055550199','+18055550199','ZZTEST','queued','message','{"handed_over":"2026-01-01"}', now() - interval '1 hour') returning id`, [admin.agency.id]);
    for (let i = 0; i < 20; i++) { await sender.deliverDue(50); const [m] = await db.query<{ status: string }>(`select status from outbox_message where id = $1`, [row!.id]); if (m!.status !== 'queued') break; }
    const [m] = await db.query<{ status: string; error: string }>(`select status, error from outbox_message where id = $1`, [row!.id]);
    expect(m!.status).toBe('failed'); expect(m!.error).toContain('before you send it again');
  });

  it('keeps the words of a secure email as the message and never shows its link to staff', async () => {
    const rows = await db.query<{ body: string; outside_body: string | null; staff: string | null }>(`select m.body, m.outside_body, (select o.meta->>'staff_body' from outbox_message o where o.meta->>'message_id' = m.id::text limit 1) as staff from msg_message m where m.meta ? 'secure' and m.agency_id = $1`, [(await ctxOf('agency_admin')).agency.id]);
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) expect({ body: r.body.includes('/secure/'), outside: (r.outside_body ?? '').includes('/secure/'), staff: (r.staff ?? '').includes('/secure/') }).toEqual({ body: false, outside: false, staff: false });
  });

  it('runs a rule when staff add a label, and sets the reply target it names', async () => {
    const svc = await import('../../src/modules/messaging/service.js'); const admin = await ctxOf('agency_admin');
    await db.query(`insert into msg_rule (agency_id, name, position, active, "when", "then", created_at) values ($1,'ZZTEST tagged',1,true,'{"trigger":"tagged","tags":["ride"]}','{"tags":["seen by rule"],"replyMinutes":30}', now())`, [agencyId]);
    await svc.updateThread(admin, threadId, { addTags: ['ride'] });
    const [t] = await db.query<{ tags: string[]; target: string }>(`select tags, custom->>'target_minutes' as target from o_conversation where id = $1`, [threadId]);
    expect(t!.tags).toContain('seen by rule'); expect(t!.target).toBe('30');
  });

  it('matches a time of day that runs over midnight, and the kind of contact', async () => {
    const { matchAssignRule } = await import('../../src/modules/messaging/rules.js');
    const rule = { id: 'r', name: 'n', active: true, position: 1, when: { fromTime: '17:00', toTime: '08:00', kinds: ['member'] }, then: {} };
    const facts = { channel: 'sms', body: '', hasMember: true, kind: 'member' };
    expect(matchAssignRule([rule], { ...facts, time: '23:30' })).toBeTruthy();
    expect(matchAssignRule([rule], { ...facts, time: '12:00' })).toBeNull();
    expect(matchAssignRule([rule], { ...facts, time: '23:30', kind: 'lead' })).toBeNull();
  });

  it('puts several people in the To line and an organization on the email', async () => {
    const engine = await import('../../src/platform/engine.js'); const admin = await ctxOf('agency_admin');
    const org = await engine.createRecord(admin, 'organization', { name: 'ZZTEST Clinic', email: 'front@zztest-clinic.example.test' }, {});
    const { findCopies } = await import('../../src/modules/messaging/email.js');
    const r = await findCopies(admin, [{ object: 'organization', id: org.id, to: true }, { userId: people.intake_coordinator! }]);
    expect(r.problems).toEqual([]); expect(r.copies.map((c) => Boolean(c.to))).toEqual([true, false]);
  });

  it('sends words a person typed by text only after the member agreed to unencrypted texts', async () => {
    const svc = await import('../../src/modules/messaging/service.js'); const engine = await import('../../src/platform/engine.js'); const admin = await ctxOf('agency_admin');
    const m = await engine.createRecord(admin, 'member', { first_name: 'ZZTEST', last_name: 'Typed', date_of_birth: '1980-01-01', status: 'active', phone: '(805) 555-0181', ok_to_text: true }, {});
    const t = await svc.createThread(admin, { memberId: m.id, person: { object: 'member', id: m.id }, subject: 'ZZTEST ride' });
    const ask = () => svc.sendMessage(admin, t.id, { channel: 'sms', body: 'We can help with the ride.', dryRun: true });
    expect((await ask()).reasons.join(' ')).toContain('not encrypted');
    await db.query(`insert into msg_text_detail (agency_id, member_id, how, language, words, shown_at, shown_by) values ($1,$2,'told','english','ZZTEST warning', now(), $3)`, [agencyId, m.id, people.agency_admin]);
    expect((await ask()).reasons.join(' ')).not.toContain('not encrypted');
  });
});
