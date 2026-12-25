// Staff-assisted members and the member's own choice of notices (PORT-011, PORT-049): no step sends to a staff-assisted member, each makes one task instead; a kind of notice that the member turned off stays off,
// and turning it on loosens nothing. Every person is fictional and nothing leaves.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { phoneWords } from '../../src/modules/messaging/call-instead.js';
import { noticeRows, withChoices } from '../../src/modules/messaging/notices.js';

const url = process.env.TEST_DATABASE_URL; const TOPICS = ['appointments', 'conversation', 'todos', 'secure_notice', 'notices', 'safety_call', 'billing', 'care_notices'];
describe('choices of notices', () => {
  it('changes only what the member changed', () => {
    expect(withChoices(null, { bill: { text: false } })).toEqual(['bill_text']); expect(withChoices(['bill_text', 'todo_email'], { bill: { text: true }, appointment: { email: false } })).toEqual(['appointment_email', 'todo_email']);
    expect(noticeRows(['bill_text'], 'es').at(-1)).toEqual({ key: 'bill', label: 'Facturas', text: false, email: true });
  });
});
/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('who gets a notice', () => {
  let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js'); let send: typeof import('../../src/modules/messaging/send.js'); let uses: typeof import('../../src/modules/messaging/uses.js'); let sender: typeof import('../../src/modules/messaging/sender.js'); let clock: typeof import('../../src/lib/clock.js');
  let ctx: import('../../src/lib/context.js').Ctx; let agencyId = ''; let calendar = ''; let manager = ''; let n = 0;
  const make = (o: string, d: Record<string, unknown>) => engine.createRecord(ctx, o, d, { system: true, skipHooks: true });
  const person = async (extra: Record<string, unknown> = {}) => {
    n += 1; const phone = `+1805555${String(5000 + n)}`; const email = `zzn${n}-${Date.now()}@example.test`; const m = await make('member', { first_name: 'ZZTEST', last_name: `Notice ${n}`, date_of_birth: '1980-01-01', status: 'active', phone, email, ok_text: true, ok_email: true, care_manager_id: manager, spoken_language: 'spanish', ok_voicemail: false, quiet_start: '20:00', quiet_end: '09:00', ...extra });
    await (await import('../../src/modules/messaging/agreements.js')).addAgreement(agencyId, { object: 'member', id: m.id, memberId: m.id }, { channel: 'sms', address: phone, basis: 'written', topics: TOPICS as never, how: 'website', agreedOn: '2026-12-01', by: null });
    for (const [c, a] of [['sms', phone], ['email', email]]) await db.query(`insert into msg_address (agency_id, channel, address, person_object, person_id, verified_at, created_at) values ($1, $2, $3, 'member', $4, now(), now()) on conflict do nothing`, [agencyId, c, a, m.id]);
    return { id: m.id, phone, email };
  };
  const tasks = (id: string) => db.query<any>(`select subject, description, assignee_id, due_date::text as due_date, status, id from o_task where agency_id = $1 and member_id = $2 and deleted_at is null order by created_at`, [agencyId, id]);
  const waiting = async (id: string) => (await db.query<any>(`select channel from outbox_message where agency_id = $1 and member_id = $2 and status = 'queued'`, [agencyId, id])).map((r) => r.channel).sort();
  const words = (use: string) => ((uses.SEND_USES as any)[use].neutral ? {} : { words: 'Something is waiting: 1234', subject: 'A notice' });

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' }); await import('../../src/app.js');
    db = await import('../../src/db/client.js'); engine = await import('../../src/platform/engine.js'); clock = await import('../../src/lib/clock.js'); send = await import('../../src/modules/messaging/send.js'); uses = await import('../../src/modules/messaging/uses.js'); sender = await import('../../src/modules/messaging/sender.js');
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const slug = `zztest-notices-${Date.now()}`; const agency = await createAgency({ name: 'ZZTEST Harbor', slug, timezone: 'America/Los_Angeles' }); agencyId = agency.id;
    manager = String(((await addUserToAgency({ agencyId, roleId: agency.roles.care_manager!, name: 'Casey Caremanager', email: `casey@${slug}.test`, password: 'violet-Harbor-lamp-1!' })) as any).userId ?? (await db.query<any>(`select id from "user" where email = $1`, [`casey@${slug}.test`]))[0].id);
    ctx = await (await import('../../src/modules/workflow/store.js')).systemCtx(agencyId); calendar = String((await make('calendar', { name: 'ZZTEST', kind: 'team' })).id); await db.query(`update agency set settings = jsonb_set(coalesce(settings, '{}'), '{messaging}', '{"capPerDay":null,"capPerWeek":null}') where id = $1`, [agencyId]);
  }, 120_000);
  beforeEach(() => clock.setClockOffset(new Date('2026-12-23T20:00:00Z').getTime() - Date.now())); afterAll(async () => { clock?.setClockOffset(0); await db?.pool.end().catch(() => undefined); });

  it('makes one task instead of every notice to a staff-assisted member, and still sends what the member just asked for', async () => {
    for (const use of Object.keys(uses.SEND_USES) as Array<keyof typeof uses.SEND_USES>) {
      const m = await person({ staff_assisted: true }); const rule: import('../../src/modules/messaging/uses.js').SendUseRule = uses.SEND_USES[use]; const ask = (more: object = {}) => send.sendToPerson({ agencyId, userId: null, to: { memberId: m.id }, channel: 'either', use, key: `k-${use}`, ...words(use), ...more } as any);
      if (rule.answers) { expect((await ask()).sent, use).toBe(true); expect(await tasks(m.id), use).toEqual([]); continue; }
      expect(await ask({ ask: true }), use).toMatchObject({ sent: false, reasons: [expect.stringMatching(/doesn’t use the app/)] }); expect(await tasks(m.id), use).toEqual([]);
      expect((await ask()).sent, use).toBe(false); await ask(); const made = await tasks(m.id); expect(made, use).toHaveLength(1); expect(made[0]).toMatchObject({ subject: `Call ZZTEST Notice ${n} about ${rule.tell}`, assignee_id: manager, due_date: '2026-12-23' }); expect(await waiting(m.id), use).toEqual([]);
      expect(made[0].description).toContain(phoneWords(m.phone)); expect(made[0].description).toMatch(/Language: Spanish[\s\S]*Don’t call: 8:00 PM to 9:00 AM[\s\S]*Voicemail: Not allowed/);
      if (process.env.PRINT) console.log(JSON.stringify({ subject: made[0].subject, text: made[0].description }));
      // Done stays done: the same step asked again makes no second one.
      await db.query(`update o_task set status = 'done' where id = $1`, [made[0].id]); await ask(); expect(await tasks(m.id), use).toHaveLength(1);
    }
  });
  it('does the same for appointments, a class, and a notice that waited while the mark was set', async () => {
    const { messageMember } = await import('../../src/modules/scheduling/notify.js'); const fresh = (await db.query<any>(`select * from agency where id = $1`, [agencyId]))[0]; const start = '2026-12-28T18:00:00.000Z'; const end = '2026-12-28T19:00:00.000Z';
    const visit = async (id: string) => (await db.query<any>(`select * from o_calendar_event where id = $1`, [(await make('calendar_event', { calendar_id: calendar, title: 'Visit', kind: 'appointment', member_id: id, start_at: start, end_at: end, status: 'scheduled' })).id]))[0];
    const m = await person({ staff_assisted: true }); const row = await visit(m.id); for (const channel of ['sms', 'email'] as const) expect(await messageMember(fresh, row, m.id, 'reminder', { channel })).toEqual({ queued: false, reason: 'staff_assisted' });
    expect(await tasks(m.id)).toMatchObject([{ subject: expect.stringMatching(/^Call ZZTEST Notice \d+ about an upcoming appointment$/), due_date: '2026-12-27', description: expect.stringMatching(/Mon, Dec 28/) }]); await messageMember(fresh, row, m.id, 'cancelled'); expect((await tasks(m.id)).map((t) => t.due_date)).toEqual(['2026-12-27', '2026-12-23']); await messageMember(fresh, row, m.id, 'feedback'); expect(await tasks(m.id)).toHaveLength(2);
    const pupil = await person({ staff_assisted: true }); const group = await make('calendar_event', { calendar_id: calendar, title: 'Class', kind: 'appointment', is_group: true, start_at: start, end_at: end, status: 'scheduled', roster: [{ member_id: pupil.id, status: 'enrolled' }] });
    const classes = await import('../../src/modules/scheduling/classes.js'); expect((await classes.classReminderPreview(ctx, group.id)).recipients[0]).toMatchObject({ channel: null, reason: expect.stringMatching(/gets a task/) }); expect(await tasks(pupil.id)).toEqual([]); expect((await classes.sendClassReminders(ctx, group.id, null)).sent).toBe(0); expect((await tasks(pupil.id)).map((t) => t.subject)).toEqual([expect.stringMatching(/^Call ZZTEST .+ about an upcoming class$/)]);
    const late = await person(); expect((await send.sendToPerson({ agencyId, userId: null, to: { memberId: late.id }, channel: 'email', use: 'form_request', ...words('form_request') })).sent).toBe(true); await db.query(`update o_member set staff_assisted = true where id = $1`, [late.id]); await sender.deliverDue(200);
    expect((await db.query<any>(`select status, error from outbox_message where member_id = $1`, [late.id]))[0]).toMatchObject({ status: 'blocked', error: expect.stringMatching(/doesn’t use the app/) }); expect((await tasks(late.id)).map((t) => t.subject)).toEqual([expect.stringMatching(/^Call ZZTEST Notice \d+ about forms to complete$/)]);
  });
  it('keeps a kind of notice off for the channel the member chose, and loosens nothing when it is on', async () => {
    for (const use of Object.keys(uses.SEND_USES) as Array<keyof typeof uses.SEND_USES>) {
      const rule: import('../../src/modules/messaging/uses.js').SendUseRule = uses.SEND_USES[use]; const ask = (id: string) => send.sendToPerson({ agencyId, userId: null, to: { memberId: id }, channel: 'either', use, ...words(use) } as any); const m = await person(rule.event ? { notices_off: [`${rule.event}_text`] } : { notices_off: ['todo_text', 'appointment_text', 'message_text', 'document_text', 'bill_text'] });
      expect(await ask(m.id), use).toMatchObject({ sent: true, channel: rule.event && !rule.answers ? 'email' : 'sms' }); if (!rule.event || rule.answers) continue;
      const none = await person({ notices_off: [`${rule.event}_text`, `${rule.event}_email`] }); expect(await ask(none.id), use).toMatchObject({ sent: false, reasons: [expect.stringMatching(/^Text: The member turned off texts about/), expect.stringMatching(/^Email: The member turned off email about/)] }); expect(await tasks(none.id), use).toEqual([]);
    }
    const no = await person({ ok_text: false, ok_email: false, notices_off: [] }); expect((await send.sendToPerson({ agencyId, userId: null, to: { memberId: no.id }, channel: 'either', use: 'member_notice' })).sent).toBe(false);
    const doc = await person({ notices_off: ['document_text', 'document_email'] }); const notice = (event?: 'document') => send.sendToPerson({ agencyId, userId: null, to: { memberId: doc.id }, channel: 'either', use: 'member_notice', ...(event ? { event } : {}) }); expect((await notice('document')).sent).toBe(false); expect((await notice()).sent).toBe(true);
    const { messageMember } = await import('../../src/modules/scheduling/notify.js'); const fresh = (await db.query<any>(`select * from agency where id = $1`, [agencyId]))[0]; const a = await person({ notices_off: ['appointment_text'] }); const b = await person({ notices_off: ['appointment_text', 'appointment_email'] });
    for (const [who, want] of [[a, { queued: true, channel: 'email' }], [b, { queued: false, reason: 'own_choice' }]] as const) { const [row] = await db.query<any>(`select * from o_calendar_event where id = $1`, [(await make('calendar_event', { calendar_id: calendar, title: 'Visit', kind: 'appointment', member_id: who.id, start_at: '2026-12-28T18:00:00.000Z', end_at: '2026-12-28T19:00:00.000Z', status: 'scheduled' })).id]); expect(await messageMember(fresh, row, who.id, 'reminder')).toMatchObject(want); }
  });
  it('tells staff outside the app only that something waits, for every kind of notification', async () => {
    const n = await import('../../src/modules/messaging/notify.js'); const settings = await import('../../src/modules/messaging/settings.js'); const kinds = n.notificationEvents().map((e) => e.key); const always = n.notificationEvents().filter((e) => e.always).length; expect(always).toBe(1); expect(kinds.length).toBeGreaterThan(10);
    for (const email of ['instant', 'daily'] as const) {
      await db.query(`delete from outbox_message where agency_id = $1`, [agencyId]); const now = await settings.userSetting(agencyId, manager); await settings.saveUserSetting(agencyId, manager, { notify: { ...now.notify, events: Object.fromEntries(kinds.map((k) => [k, { in_app: true, email }])) } });
      for (const event of kinds) await n.notify(agencyId, manager, { event, title: 'QUOTED Maria Lopez', body: 'QUOTED relapse', link: '/inbox?c=1' });
      if (email === 'daily') await n.sendDigests();
      const mail = await db.query<any>(`select subject, body from outbox_message where agency_id = $1 and user_id = $2`, [agencyId, manager]); expect(mail).toHaveLength(email === 'instant' ? kinds.length : 1 + always);
      for (const m of mail) expect(`${m.subject} ${m.body}`).not.toMatch(/QUOTED|Maria|relapse/);
    }
  });
});
