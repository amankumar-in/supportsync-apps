// The one way to text or email a member from any part of the product (messaging/send.ts). Nothing leaves this computer; every person is fictional.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { SendToPerson } from '../../src/modules/messaging/send.js';

const url = process.env.TEST_DATABASE_URL; const ALL = ['appointments', 'conversation', 'todos', 'secure_notice', 'notices', 'safety_call', 'billing'];
/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('sendToPerson', () => {
  let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js'); let send: typeof import('../../src/modules/messaging/send.js'); let ledger: typeof import('../../src/modules/messaging/agreements.js'); let sender: typeof import('../../src/modules/messaging/sender.js'); let clock: typeof import('../../src/lib/clock.js'); let ctx: import('../../src/lib/context.js').Ctx; let agencyId = ''; let program = ''; let n = 0;
  const make = (o: string, d: Record<string, unknown>) => engine.createRecord(ctx, o, d, { system: true, skipHooks: true }); const row = async (id: string | null) => (await db.query<any>(`select * from outbox_message where id = $1`, [id]))[0];
  const confirm = (channel: string, address: string, id: string, object = 'member') => db.query(`insert into msg_address (agency_id, channel, address, person_object, person_id, verified_at, created_at) values ($1, $2, $3, $4, $5, now(), now()) on conflict do nothing`, [agencyId, channel, address, object, id]);
  /** A member who agreed to both, with a confirmed number and email. */
  const person = async (extra: Record<string, unknown> = {}, sure = true) => { n += 1; const phone = `+1805555${String(2000 + n)}`; const email = `zz${n}-${Date.now()}@example.test`; const m = await make('member', { first_name: 'ZZTEST', last_name: `Send ${n}`, date_of_birth: '1980-01-01', status: 'active', phone, email, ok_text: true, ok_email: true, ...extra }); if (sure && extra.ok_text !== false) await agree(m.id, phone, ALL); if (sure) { await confirm('sms', phone, m.id); await confirm('email', email, m.id); } return { id: m.id, phone, email }; };
  const agree = (id: string, address: string, topics: string[], more: Record<string, unknown> = {}) => ledger.addAgreement(agencyId, { object: 'member', id, memberId: id }, { channel: 'sms', address, basis: 'written', topics: topics as never, how: 'website', agreedOn: '2026-12-01', by: null, ...more });
  const ask = (memberId: string, more: Partial<SendToPerson> = {}) => send.sendToPerson({ agencyId, userId: null, to: { memberId }, channel: 'sms', use: 'pay_link', words: { en: 'You can pay here: https://example.test/p', es: 'Puede pagar aquí: https://example.test/p' }, ...more }); const why = async (memberId: string, more: Partial<SendToPerson> = {}) => { const a = await ask(memberId, more); expect(a.sent, JSON.stringify(a)).toBe(false); return (a as any).reasons.join(' ') as string; };
  /** Noon in California, so that quiet hours do not decide. */ const noon = () => clock.setClockOffset(new Date('2026-12-23T20:00:00Z').getTime() - Date.now());
  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' }); await import('../../src/app.js'); db = await import('../../src/db/client.js'); engine = await import('../../src/platform/engine.js'); clock = await import('../../src/lib/clock.js'); send = await import('../../src/modules/messaging/send.js'); ledger = await import('../../src/modules/messaging/agreements.js'); sender = await import('../../src/modules/messaging/sender.js');
    const a = await (await import('../../src/lib/agencies.js')).createAgency({ name: 'ZZTEST Send Agency', slug: `zztest-send-${Date.now()}`, timezone: 'America/Los_Angeles' }); agencyId = a.id; ctx = await (await import('../../src/modules/workflow/store.js')).systemCtx(agencyId); program = String((await make('program', { name: 'ZZTEST ECM', type: 'ecm' })).id);
  }, 120_000);
  beforeEach(() => { noon(); }); afterAll(async () => { clock?.setClockOffset(0); await db?.pool.end().catch(() => undefined); });

  it('queues the message with the agency’s name and the way to opt out, in the member’s language, and keeps what it is about', async () => {
    const en = await person(); const a = await ask(en.id, { about: { object: 'member', id: en.id } }); expect(a).toMatchObject({ sent: true, channel: 'sms', at: null, waits: null }); const m = await row((a as any).messageId); expect(m).toMatchObject({ status: 'queued', kind: 'pay_link', to_address: en.phone, member_id: en.id, related_object: 'member', body: 'ZZTEST Send Agency: You can pay here: https://example.test/p. Reply STOP to opt out.' });
    const es = await person({ written_language: 'spanish' }); expect((await row(((await ask(es.id)) as any).messageId)).body).toContain('Puede pagar aquí'); const mail = await ask(en.id, { channel: 'email', subject: { en: 'Pay online', es: 'Pague en línea' } }); expect(await row((mail as any).messageId)).toMatchObject({ channel: 'email', subject: 'Pay online', to_address: en.email });
  });
  it('says why it does not send: permission, opt-out, safety hold, death, closed case, unconfirmed number, private details, no number', async () => {
    expect(await why((await person({ ok_text: false })).id)).toMatch(/has not agreed to texts/); const out = await person(); await db.query(`insert into msg_optout (agency_id, channel, address, opted_out_at) values ($1, 'sms', $2, now())`, [agencyId, out.phone]); expect(await why(out.id)).toMatch(/opted out/);
    expect(await why((await person({ safety_hold: true })).id)).toMatch(/safety hold/); expect(await why((await person({ status: 'deceased' })).id)).toMatch(/recorded as deceased/); expect(await why((await person({ date_of_death: '2026-12-01' })).id, { channel: 'email' })).toMatch(/recorded as deceased/);
    expect(await why((await person({}, false)).id)).toMatch(/No one has confirmed/); expect(await why((await person({ phone: null })).id)).toMatch(/no phone number/); expect(await why((await person()).id, { words: 'Your diagnosis changed.' })).toMatch(/This message appears to include a diagnosis or medication, which can’t be sent by text/);
    const [log] = await db.query<{ n: number }>(`select count(*)::int as n from msg_block_log where agency_id = $1 and outcome = 'blocked'`, [agencyId]); expect(log!.n).toBe(8);
  });
  it('knows a closed case: nothing about the care after it ended, but money still open may follow', async () => {
    const m = await person(); expect((await ask(m.id, { use: 'workflow_notice', ask: true })).sent).toBe(true); const e = await make('episode', { member_id: m.id, program_id: program, stage: 'closed' }); for (const use of ['workflow_notice', 'visit_invite', 'signature_request', 'outreach'] as const) expect(await why(m.id, { use }), use).toMatch(/case is closed/);
    expect((await ask(m.id)).sent).toBe(true); const now2 = await make('episode', { member_id: m.id, program_id: program, stage: 'enrolled' }); expect((await ask(m.id, { use: 'workflow_notice', channel: 'email', subject: 'ZZTEST' })).sent).toBe(true); expect(await why(m.id, { use: 'workflow_notice', channel: 'email', subject: 'ZZTEST', episodeId: e.id })).toMatch(/case is closed/); expect((await ask(m.id, { use: 'workflow_notice', channel: 'email', subject: 'ZZTEST', episodeId: now2.id })).sent).toBe(true);
  });
  it('writes to a helper only while the member allows it', async () => {
    const m = await person(); const h = await make('member_contact', { member_id: m.id, first_name: 'ZZTEST', last_name: 'Helper', phone: '+18055559901', may_receive_messages: false }); await confirm('sms', '+18055559901', h.id, 'member_contact'); const to = { helperId: h.id };
    expect(await why(m.id, { to })).toMatch(/helper is not allowed/); await db.query(`update o_member_contact set may_receive_messages = true where id = $1`, [h.id]); expect(await why(m.id, { to })).toMatch(/need a written agreement/); await ledger.addAgreement(agencyId, { object: 'member_contact', id: h.id, memberId: m.id }, { channel: 'sms', address: '+18055559901', basis: 'written', topics: ['billing'], how: 'website', agreedOn: '2026-12-01', by: null }); expect((await ask(m.id, { to })).sent).toBe(true); await db.query(`update o_member set safety_hold = true where id = $1`, [m.id]); expect(await why(m.id, { to })).toMatch(/Messages to helpers are blocked/);
  });
  it('goes by text when it may, else by email, and names both reasons when neither may', async () => {
    const m = await person({ ok_text: false }); expect(await ask(m.id, { channel: 'either' })).toMatchObject({ sent: true, channel: 'email' }); const none = await person({ ok_text: false, ok_email: false }); const w = await why(none.id, { channel: 'either' }); expect(w).toMatch(/Text: The member has not agreed to texts/); expect(w).toMatch(/Email: The member has not agreed to email/);
  });
  it('has a neutral notice for the member website: a link, in their language, never what it is about', async () => {
    const notice = { use: 'member_notice' as const, words: undefined }; const en = await person(); const sms = await row(((await ask(en.id, notice)) as any).messageId); expect(sms.body).toMatch(/^ZZTEST Send Agency: You have 1 thing to do\. \S+\/my\?agency=zztest-send-\d+\. Reply STOP to opt out\.$/);
    const es = await person({ written_language: 'spanish' }); expect((await row(((await ask(es.id, { ...notice, count: 2 })) as any).messageId)).body).toMatch(/: Tiene 2 pendientes\. \S+\/my\?agency=\S+ Responda STOP para no recibir más mensajes\.$/);
    const mail = await row(((await ask(es.id, { ...notice, channel: 'email' })) as any).messageId); expect(mail.subject).toBe(`ZZTEST Send Agency: tiene algo por revisar`); expect(mail.body).toMatch(/^Tiene algo nuevo por revisar en su cuenta\.\n\nInicie sesión para revisar: \S+[\s\S]*ZZTEST Send Agency/); await expect(ask(en.id, { ...notice, words: 'Your consent form' })).rejects.toThrow('fixed text');
  });
  it('warns the number that is being replaced, and the warning still goes after the record has changed', async () => {
    const changes = await import('../../src/modules/portal/changes.js'); const m = await person();
    expect(await changes.warnOldContact(agencyId, m.id)).toBe(true);
    const [queued] = await db.query<{ id: string; to_address: string }>(`select id, to_address from outbox_message where member_id = $1 and kind = 'security_notice'`, [m.id]); expect(queued!.to_address).toBe(m.phone);
    await db.query(`update o_member set phone = '+18055558124' where id = $1`, [m.id]); await sender.deliverDue(50);
    expect(await row(queued!.id)).toMatchObject({ status: 'delivered', to_address: m.phone });
  });
  it('texts an invitation to the member website only with an agreement on record, holding the name, the link and how to stop (PORT-014)', async () => {
    const link = 'https://example.test/my/start/abc123'; const invite = { use: 'portal_invite' as const, words: { en: link, es: link } };
    const m = await person(); await ledger.endAgreements(agencyId, { object: 'member', id: m.id }, { channel: 'sms', why: 'ZZTEST', by: null });
    expect(await why(m.id, invite)).toMatch(/agreement/);
    await agree(m.id, m.phone, ['todos']); const sent = await row(((await ask(m.id, invite)) as any).messageId);
    expect(sent.body).toBe(`ZZTEST Send Agency: ${link}. Reply STOP to opt out.`);
  });
  it('sends the email made of parts by email, its short words by text, and the page says what the text says', async () => {
    const { mailIn, mailText } = await import('../../src/modules/messaging/mail.js'); const parts = { en: mailIn('en', 'Your receipt', 'Thank you for your payment.', { kind: 'amount', label: 'Amount paid', amount: '$90.00' }), es: mailIn('es', 'Su recibo', 'Gracias por su pago.') };
    const m = await person(); const by = async (channel: 'sms' | 'email') => row(((await ask(m.id, { channel, use: 'payment_receipt', words: { en: 'We received $90.00.', es: 'Recibimos $90.00.' }, mail: parts, subject: 'Your receipt' })) as any).messageId);
    const mail = await by('email'); expect(mail.body.startsWith(mailText(parts.en))).toBe(true); expect(mail.meta.mail).toEqual(parts.en); const text = await by('sms'); expect(text.body).toContain('We received $90.00.'); expect(text.meta.mail).toBeUndefined();
  });
  it('sends the same key once, waits for quiet hours, and gives up when it would come too late', async () => {
    const m = await person(); const a = await ask(m.id, { key: 'plan-1' }); expect(await ask(m.id, { key: 'plan-1' })).toMatchObject({ sent: true, again: true, messageId: (a as any).messageId }); const late = await person(); clock.setClockOffset(new Date('2026-12-24T06:00:00Z').getTime() - Date.now()); const held = await ask(late.id); expect(held).toMatchObject({ sent: true, waits: expect.stringMatching(/quiet hours/) }); expect((held as any).at.toISOString()).toBe('2026-12-24T17:00:00.000Z');
    expect(await why((await person()).id, { notAfter: new Date('2026-12-24T10:00:00Z') })).toMatch(/before the time it refers to/); expect(await ask((await person()).id, { notBefore: new Date('2026-12-24T18:00:00Z') })).toMatchObject({ sent: true, waits: null, at: new Date('2026-12-24T18:00:00Z') });
  });
  it('uses an approved template with fields of the caller, and refuses one that is not approved, retired or missing a value', async () => {
    const m = await person(); const t = await make('message_template', { name: 'ZZTEST Notice', channel: 'sms', purpose: 'operational', body: 'Your visit is on {{visit.day}}.', approved: true, active: true, language: 'english' }); const by = { words: undefined, templateId: t.id, use: 'workflow_notice' as const };
    expect((await row(((await ask(m.id, { ...by, data: { visit: { day: 'Monday' } } })) as any).messageId)).body).toContain('Your visit is on Monday.'); const x = await person(); expect(await why(x.id, by)).toMatch(/visit/i); await db.query(`update o_message_template set approved = false where id = $1`, [t.id]); expect(await why(x.id, { ...by, data: { visit: { day: 'Monday' } } })).toMatch(/approved template/); await db.query(`update o_message_template set approved = true, active = false where id = $1`, [t.id]); expect(await why(x.id, { ...by, data: { visit: { day: 'Monday' } } })).toMatch(/retired/);
  });
  it('checks again at the moment it leaves: a member who died, or whose case closed since, gets nothing', async () => {
    const run = async (change: (id: string) => Promise<unknown>) => { const m = await person(); await make('episode', { member_id: m.id, program_id: program, stage: 'enrolled' }); const a = await ask(m.id, { use: 'workflow_notice' }) as any; expect(a.sent, JSON.stringify(a)).toBe(true); await change(m.id); await db.query(`update outbox_message set created_at = '2000-01-01' where id = $1`, [a.messageId]); /* First in the queue, before what other test files left. */ await sender.deliverDue(1); return row(a.messageId); };
    expect(await run(async () => undefined)).toMatchObject({ status: 'delivered' }); expect(await run((id) => db.query(`update o_member set status = 'deceased' where id = $1`, [id]))).toMatchObject({ status: 'blocked', error: expect.stringMatching(/deceased/) }); expect(await run((id) => db.query(`update o_episode set stage = 'closed' where member_id = $1`, [id]))).toMatchObject({ status: 'blocked', error: expect.stringMatching(/case is closed/) }); expect(await run((id) => db.query(`update o_member set ok_text = false where id = $1`, [id]))).toMatchObject({ status: 'blocked' });
  });
  it('texts only about what the person agreed to for that number, and names what is missing', async () => {
    const m = await person(); await ledger.endAgreements(agencyId, { object: 'member', id: m.id }, { channel: 'sms', why: 'ZZTEST', by: null }); const text = { words: 'We have news.', ask: true as const };
    // The number was given for care and nothing was signed: appointments may go, news and payments may not, whatever the agency's setting says about payments.
    expect((await ask(m.id, { ...text, use: 'appointment' })).sent).toBe(true); expect(await why(m.id, { ...text, use: 'workflow_notice' })).toMatch(/“Agency news and notices” need a written agreement/);
    const setting = (topics: string[]) => db.query(`update agency set settings = jsonb_set(coalesce(settings, '{}'), '{messaging}', coalesce(settings->'messaging', '{}') || $2) where id = $1`, [agencyId, JSON.stringify({ givenTopics: topics })]);
    await setting(['notices', 'billing']); expect((await ask(m.id, { ...text, use: 'workflow_notice' })).sent).toBe(true); expect(await why(m.id, { ...text, use: 'pay_link' })).toMatch(/“Payments and statements” need a written agreement/); expect(await why(m.id, { ...text, use: 'workflow_notice', words: 'News. '.repeat(30) })).toMatch(/under 160 characters/); await setting(['appointments', 'care_notices', 'conversation']);
    await agree(m.id, m.phone, ['notices']); expect((await ask(m.id, { ...text, use: 'workflow_notice' })).sent).toBe(true); expect(await why(m.id, { ...text, use: 'pay_link' })).toMatch(/agreement to texts does not cover “Payments/);
    // Another number is another agreement.
    await db.query(`update o_member set phone = '+18055558123' where id = $1`, [m.id]); await confirm('sms', '+18055558123', m.id); expect(await why(m.id, { ...text, use: 'appointment' })).toMatch(/No agreement to texts is on file for this number. The person agreed for the number ending in \d{4}/);
  });
  it('keeps every agreement as it was, with its proof', async () => {
    const m = await person(); await expect(agree(m.id, m.phone, [])).rejects.toThrow('Choose what the agreement covers'); await expect(agree(m.id, m.phone, ['notices'], { how: 'paper' })).rejects.toThrow('Add the signed agreement'); await agree(m.id, m.phone, ['notices'], { agreedOn: '2026-12-02' });
    const list = await ledger.agreementsOf(agencyId, 'member', m.id); expect(list.filter((r) => r.channel === 'sms' && !r.ended_at)).toMatchObject([{ topics: ['notices'], agreed_on: '2026-12-02' }]); expect(list.find((r) => r.ended_at)).toMatchObject({ topics: ALL, ended_why: 'Replaced' });
    // The tick on the record writes and ends entries too.
    const plain = await engine.createRecord(ctx, 'member', { first_name: 'ZZTEST', last_name: 'Ledger', date_of_birth: '1980-01-01', phone: '8055558200', ok_text: true }); const rows = () => ledger.agreementsOf(agencyId, 'member', plain.id); expect(await rows()).toMatchObject([{ basis: 'number_given', address: '+18055558200', how: 'record', ended_at: null }]);
    await engine.updateRecord(ctx, 'member', plain.id, { ok_text: false }); expect((await rows())[0]!.ended_why).toMatch(/turned off/);
  });
  it('never texts a member marked unsafe to text, and says “Please call us” only to the safe number', async () => {
    const m = await person({ unsafe_to_text: true }); expect(await why(m.id)).toMatch(/Unsafe to text/); const hold = await person({ safety_hold: true }); const { decide } = await import('../../src/modules/messaging/service.js'); const { loadPerson } = await import('../../src/modules/messaging/people.js'); const agency = { ...(await db.query<any>(`select * from agency where id = $1`, [agencyId]))[0], phone: '(805) 555-0100', settings: { messaging: { discreetName: 'ZZ' } } };
    const call = async () => decide(agency, { person: await loadPerson(agencyId, 'member', hold.id), channel: 'sms', purpose: 'sensitive', body: 'x', fromApprovedTemplate: true }); expect((await call()).decision.reasons.join(' ')).toMatch(/A “Please call us” text can go only to the member’s safe phone number, and none is recorded/);
    await db.query(`update o_member set safe_phone = '+18055558300' where id = $1`, [hold.id]); expect((await call()).decision.reasons.join(' ')).toMatch(/No agreement to texts is on file for this number/); await agree(hold.id, '+18055558300', ['safety_call']); const ok = await call(); expect(ok.decision.reasons).toEqual([]); expect(ok.address).toBe('+18055558300'); expect(ok.outside!.body).toBe('ZZ: New notification. Please call (805) 555-0100. Reply STOP to opt out.');
  });
  it('asks for a call when an appointment message may not go, once, but not after a death', async () => {
    const m = await person({ ok_text: false }); const tasks = (id: string) => db.query<any>(`select subject, description from o_task where agency_id = $1 and member_id = $2 and deleted_at is null`, [agencyId, id]); await why(m.id, { use: 'appointment' }); await why(m.id, { use: 'appointment' }); expect(await tasks(m.id)).toMatchObject([{ subject: 'Call the member: appointment message not sent', description: expect.stringMatching(/has not agreed to texts/) }]);
    await why(m.id, { use: 'workflow_notice' }); expect(await tasks(m.id)).toHaveLength(1); const gone = await person({ status: 'deceased' }); await why(gone.id, { use: 'appointment' }); expect(await tasks(gone.id)).toHaveLength(0);
  });
  it('holds what the agency starts to one text a day, but not an answer to what the member asked for', async () => {
    const m = await person(); expect((await ask(m.id)).sent).toBe(true); expect((await ask(m.id, { use: 'payment_receipt', words: 'We received your payment. Thank you.' })).sent).toBe(true); expect((await ask(m.id, { use: 'sign_in_code', words: 'Your code is 123456.' })).sent).toBe(true);
    expect((await ask(m.id, { use: 'workflow_notice', words: 'Our office is closed on Monday.' })).sent).toBe(true); expect(await why(m.id, { use: 'autopay_failed', words: 'Your payment did not go through.' })).toMatch(/limit is 1 a day/); expect((await ask(m.id)).sent).toBe(true);
    await db.query(`update o_member set ok_text = false where id = $1`, [m.id]); expect(await why(m.id)).toMatch(/has not agreed to texts/);
  });
  it('only answers when asked, and leaves no trace', async () => {
    const m = await person(); const count = async () => (await db.query<{ n: number }>(`select (select count(*) from outbox_message where agency_id = $1)::int + (select count(*) from msg_block_log where agency_id = $1)::int as n`, [agencyId]))[0]!.n; const before = await count(); expect(await ask(m.id, { ask: true })).toMatchObject({ sent: true, messageId: null }); expect(await ask((await person({ ok_text: false })).id, { ask: true })).toMatchObject({ sent: false }); expect(await count()).toBe(before);
  });
  it('tells the old phone of a member without an account when staff change it, unless they write why not (COMP-164)', async () => {
    const saver = { ...ctx, user: { id: 'zztest-staff', name: 'ZZTEST Staff', email: 'zz@example.test' } }; const told = async (id: string) => (await db.query<{ to_address: string }>(`select to_address from outbox_message where member_id = $1 and kind = 'contact_notice'`, [id])).map((r) => r.to_address);
    const change = (id: string, data: Record<string, unknown>) => engine.updateRecord({ ...saver, can: () => true, permissions: new Set(['*']) }, 'member', id, data);
    const a = await person(); await change(a.id, { phone: '+18055558201' }); expect(await told(a.id)).toEqual([a.phone]); const b = await person(); await change(b.id, { email: `new-${Date.now()}@example.test` }); expect(await told(b.id)).toEqual([b.email]);
    const c = await person(); await change(c.id, { phone: '+18055558202', old_contact_untold: 'ZZTEST shares the old phone with somebody dangerous' }); expect(await told(c.id)).toEqual([]);
    expect((await db.query<{ old_contact_untold: string | null }>(`select old_contact_untold from o_member where id = $1`, [c.id]))[0]!.old_contact_untold).toBeNull(); expect((await db.query<{ reason: string }>(`select reason from audit_log where record_id = $1 and summary like 'The old phone or email was not told%'`, [c.id]))[0]?.reason).toMatch(/dangerous/);
  });
  it('lets the member’s own rule decide about a number or email that a helper shares with them (COMP-163)', async () => {
    const m = await person({ ok_text: false, ok_email: false }); const h = await make('member_contact', { member_id: m.id, first_name: 'ZZTEST', last_name: 'Same number', phone: m.phone, email: m.email, may_receive_messages: true }); const to = { helperId: h.id };
    expect(await why(m.id, { to })).toMatch(/member’s own number/); expect(await why(m.id, { to, channel: 'email', subject: 'ZZTEST' })).toMatch(/member’s own email/); await db.query(`update o_member_contact set phone = '+18055559955' where id = $1`, [h.id]); expect(await why(m.id, { to })).not.toMatch(/member’s own/);
  });
});
