// Message templates: approval by a second person while the approved words stay in use, translators by name, offers of something of value, no health fields, the agency's own appointment messages, and
// details by text only after the warning.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { healthFieldsIn, longestText, offersIn } from '../../src/modules/messaging/wording.js';

const url = process.env.TEST_DATABASE_URL;

describe('what a template may say', () => {
  it('finds wording that offers something of value, in English and Spanish', () => {
    expect(offersIn('Come by and get a $25 gift card or win a prize.')).toEqual(['gift card', 'win a', 'prize']); expect(offersIn('Reciba una tarjeta de regalo.')).toEqual(['tarjeta de regalo']);
    expect(offersIn('Your visit is free. Bring your card. We gave it to Rosa.')).toEqual([]);
  });
  it('refuses fields that can hold health information, and keeps names and dates', async () => {
    await import('../../src/objects/index.js');
    expect(healthFieldsIn(['Hi {{person.first_name}}, {{agency.name}} {{appointment.date}} {{link.secure}}'])).toEqual([]); expect(healthFieldsIn(['{{lead.need}}'])).toHaveLength(1); expect(healthFieldsIn(['{{record.need}}'])).toHaveLength(1);
    expect(healthFieldsIn(['{{record.need}}'], 'lead')).toHaveLength(1); expect(healthFieldsIn(['{{member.cin}}', '{{member.first_name}}'])).toHaveLength(1);
  });
  it('counts the longest text anybody could get', () => { const a = { name: 'ZZTEST Harbor', phone: '(805) 555-0100', link: null }; expect(longestText('Hi {{person.first_name}}', 'operational', a, 'en').length).toBeGreaterThan(longestText('Hi Rosa', 'operational', a, 'en').length); expect(longestText('Mañana á', 'operational', a, 'es').wide).toBe(true); });
});

/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('message templates', () => {
  let db: typeof import('../../src/db/client.js'); let app: Awaited<ReturnType<typeof import('../../src/app.js')['buildApp']>>; let svc: typeof import('../../src/modules/messaging/service.js');
  let clock: typeof import('../../src/lib/clock.js'); let agencyId = ''; let slug = ''; let headers: Record<string, string> = {}; let n = 0; let queue = ''; const password = 'violet-Harbor-lamp-1!'; let boss = ''; let care = '';
  const post = async (path: string, payload: unknown) => { const r = await app.inject({ method: 'POST', url: path, headers, payload: payload as object }); return { code: r.statusCode, body: r.statusCode === 204 ? null : r.json() }; };
  const patch = async (path: string, payload: unknown) => { const r = await app.inject({ method: 'PATCH', url: path, headers, payload: payload as object }); return { code: r.statusCode, body: r.body ? r.json() : null }; };
  const get = async (path: string) => (await app.inject({ url: path, headers })).json(); const act = (name: string, input: unknown) => post(`/api/actions/${name}`, input);
  const make = async (object: string, data: Record<string, unknown>) => { const r = await post(`/api/o/${object}`, data); expect(r.code, JSON.stringify(r.body)).toBe(201); return r.body; };
  const mail = (from: string, more: object = {}) => svc.receiveInbound(agencyId, { channel: 'email', from, body: 'Hello', subject: 'Question', ...more }); const list = async (more: object) => (await post('/api/messaging/threads/query', more)).body.threads.map((t: any) => t.id);
  const member = async (more: object = {}) => { n += 1; const m = await make('member', { first_name: 'ZZTEST', last_name: `Inbox ${n}`, date_of_birth: '1980-02-02', email: `m${n}@${slug}.test`, ok_email: true, status: 'active', ...more }); await db.query(`insert into msg_address (agency_id, channel, address, person_object, person_id, verified_at, created_at) values ($1,'email',$2,'member',$3,now(),now())`, [agencyId, m.email, m.id]); return m; };
  // Another hour is another sign-in: a session ends after a time without use.
  const at = async (iso: string) => { clock.setClockOffset(new Date(iso).getTime() - Date.now()); const r = await app.inject({ method: 'POST', url: '/api/auth/sign-in/email', payload: { email: `avery@${slug}.test`, password } }); headers = { cookie: [r.headers['set-cookie']].flat().map((c) => String(c).split(';')[0]).join('; '), 'x-agency-id': agencyId }; };

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    const { buildApp } = await import('../../src/app.js'); db = await import('../../src/db/client.js'); clock = await import('../../src/lib/clock.js'); svc = await import('../../src/modules/messaging/service.js');
    await (await import('../../src/db/migrate.js')).runMigrations(); await (await import('../../src/platform/ddl.js')).syncObjectTables(); const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); slug = `zztest-tpl-${Date.now()}`;
    const agency = await createAgency({ name: 'ZZTEST Harbor', slug, timezone: 'America/Los_Angeles' }); agencyId = agency.id;
    for (const [name, role] of [['Avery Admin', 'agency_admin'], ['Casey Caremanager', 'care_manager'], ['Sam Supervisor', 'supervisor']] as const) await addUserToAgency({ agencyId, roleId: agency.roles[role]!, name, email: `${name.split(' ')[0]!.toLowerCase()}@${slug}.test`, password });
    const id = async (who: string) => (await db.query<{ id: string }>(`select id from "user" where email = $1`, [`${who}@${slug}.test`]))[0]!.id; boss = await id('sam'); care = await id('casey');
    await db.query(`update o_staff_profile set supervisor_id = $3 where agency_id = $1 and user_id = $2`, [agencyId, care, boss]);
    app = await buildApp(); await at('2026-12-23T18:00:00Z');
    queue = (await get('/api/messaging/bootstrap')).queues[0].id;
  }, 180_000);
  beforeEach(() => at('2026-12-23T18:00:00Z'));
  afterAll(async () => { clock?.setClockOffset(0); await app?.close(); await db?.pool.end(); });

  const template = (more: object) => make('message_template', { name: 'ZZTEST words', channel: 'sms', purpose: 'operational', language: 'english', body: 'Please call us.', ...more });
  const decide = (id: string, more: object = {}) => act('decide_message_template', { template_id: id, decision: 'approve', ...more }); const read = async (id: string) => get(`/api/o/message_template/${id}`);
  const as = async (who: string) => { const r = await app.inject({ method: 'POST', url: '/api/auth/sign-in/email', payload: { email: `${who}@${slug}.test`, password } }); headers = { cookie: [r.headers['set-cookie']].flat().map((c) => String(c).split(';')[0]).join('; '), 'x-agency-id': agencyId }; };

  it('keeps the approved words in use until another person approves the new ones', async () => {
    const t = await template({}); expect(t.approved).toBe(false); expect((await decide(t.id)).code).toBe(200);
    await patch(`/api/o/message_template/${t.id}`, { body: 'Please call us today.' }); expect(await read(t.id)).toMatchObject({ approved: true, body: 'Please call us.' });
    const { addUserToAgency } = await import('../../src/lib/agencies.js'); const [role] = await db.query<{ id: string }>(`select id from role where agency_id = $1 and key = 'agency_admin'`, [agencyId]); await addUserToAgency({ agencyId, roleId: role!.id, name: 'Robin Second', email: `robin@${slug}.test`, password });
    expect((await decide(t.id)).body.message).toMatch(/Another person must approve/); await as('robin'); expect((await decide(t.id, { decision: 'return' })).code).toBe(400);
    expect((await decide(t.id)).code).toBe(200); expect(await read(t.id)).toMatchObject({ approved: true, body: 'Please call us today.' });
    const { versions } = (await act('list_template_versions', { template_id: t.id })).body; expect(versions.map((v: any) => [v.number, v.state, v.written_by_name, v.decided_by_name])).toEqual([[2, 'approved', 'Avery Admin', 'Robin Second'], [1, 'replaced', 'Avery Admin', 'Avery Admin']]);
    await as('casey'); expect((await decide(t.id, { decision: 'withdraw' })).code).toBe(403);
    await db.query(`delete from membership where agency_id = $1 and user_id = (select id from "user" where email = $2)`, [agencyId, `robin@${slug}.test`]);
  });
  it('asks for the translator, for a check of offers, and for a length that fits', async () => {
    const t = await template({ name: 'ZZTEST offer', body: 'Join our class and get a gift card.' }); expect((await decide(t.id)).body.message).toMatch(/gift card/); expect((await decide(t.id, { offers_checked: true })).code).toBe(200);
    const es = await template({ name: 'ZZTEST offer', language: 'spanish', variant_of_id: t.id, body: 'Llámenos, por favor.' }); expect((await decide(es.id)).body.message).toBe('Translator is required.'); expect((await decide(es.id, { translator_name: 'ZZTEST Translator', translator_qualification: 'ATA certified' })).code).toBe(200);
    const long = await template({ name: 'ZZTEST long', body: `${'Please call us today. '.repeat(14)}{{person.first_name}}` }); expect((await decide(long.id)).body.message).toMatch(/can reach \d+ characters/);
    expect((await post('/api/o/message_template', { name: 'ZZTEST need', channel: 'email', purpose: 'operational', language: 'english', subject: 'Hello', body: 'About {{lead.need}}' })).body.message).toMatch(/health information/);
  });
  it('sends the agency’s own appointment words, and tells the day by text only after the warning', async () => {
    const { composeMemberMessage } = await import('../../src/modules/scheduling/notify.js'); const { loadAgency } = await import('../../src/modules/messaging/settings.js'); const agency = async () => (await loadAgency(agencyId))!;
    const m = await member({ phone: '8055550123', ok_text: true, first_name: 'ZZTEST Rosa' }); const row = { id: 'x', member_id: m.id, start_at: new Date('2026-12-28T18:00:00Z'), confirm_token: 'abc', all_day: false } as any; const text = async (use: any = 'reminder') => (await composeMemberMessage(await agency(), row, m.id, use)) as any;
    expect((await text()).body).toBe(`ZZTEST Harbor: you have an appointment coming up. Reply 1 to confirm, 2 to change. Details: ${(await import('../../src/modules/scheduling/access.js')).publicBaseUrl()}/appointment/abc`);
    expect((await act('allow_text_details', { member_id: m.id, how: 'told', agreed: true })).body.message).toMatch(/not approved/);
    const w = await template({ name: 'ZZTEST warning', used_for: 'text_warning', body: 'Texts are not encrypted. Other people may be able to read them.' }); expect((await decide(w.id)).body.message).toMatch(/counsel/); expect((await decide(w.id, { counsel_name: 'ZZTEST Lawyer' })).code).toBe(200);
    expect((await act('allow_text_details', { member_id: m.id, how: 'told', agreed: true })).code).toBe(200); expect((await text()).body).toMatch(/Mon, Dec 28(?: at|,) 10:00 AM/);
    const own = await template({ name: 'ZZTEST reminder', used_for: 'appointment_reminder', body: 'See you {{appointment.date}}! {{link.appointment}}' }); expect((await text()).body).toMatch(/appointment Mon, Dec 28, 10:00 AM\. Reply 1/); await decide(own.id); expect((await text()).body).toMatch(/^ZZTEST Harbor: See you Mon, Dec 28!/);
    expect((await post('/api/o/message_template', { name: 'ZZTEST again', channel: 'sms', purpose: 'operational', language: 'english', used_for: 'appointment_reminder', body: 'x' })).body.message).toMatch(/already sent for this/);
    expect((await act('stop_text_details', { member_id: m.id })).code).toBe(200); expect((await text()).body).toMatch(/you have an appointment coming up/); expect((await act('get_text_details', { member_id: m.id })).body.history).toHaveLength(1);
  });
  it('starts texts again only with a new agreement', async () => {
    const m = await member({ phone: '8055550177', ok_text: true }); const say = (body: string) => svc.receiveInbound(agencyId, { channel: 'sms', from: '+18055550177', body }); const out = () => db.query(`select 1 from msg_optout where agency_id = $1 and address = '+18055550177'`, [agencyId]);
    expect((await say('STOP')).handled).toBe('stop'); const back = await say('START'); expect(back.handled).toBe('message'); expect(back.threadId).toBeTruthy(); expect(await out()).toHaveLength(1);
    expect((await act('record_message_agreement', { object: 'member', id: m.id, channel: 'sms', address: '+18055550177', written: false, agreed_on: '2026-12-23' })).code).toBe(200); expect(await out()).toHaveLength(0);
  });
  it('moves reminder wording out of the calendar settings once', async () => {
    await db.query(`update o_message_template set active = false where agency_id = $1 and used_for = 'appointment_reminder'`, [agencyId]); await db.query(`update o_message_template set deleted_at = now() where agency_id = $1 and used_for = 'appointment_reminder'`, [agencyId]);
    await db.query(`update agency set settings = jsonb_set(settings, '{scheduling}', '{"reminder_templates":{"en":{"sms":"{agency} hopes to see you {date}. {link}"}}}') where id = $1`, [agencyId]); const { moveReminderWords } = await import('../../src/modules/scheduling/member-words.js'); await moveReminderWords(); await moveReminderWords();
    expect(await db.query(`select body, approved, channel from o_message_template where agency_id = $1 and used_for = 'appointment_reminder' and deleted_at is null`, [agencyId])).toEqual([{ body: '{{agency.name}} hopes to see you {{appointment.date}}. {{link.appointment}}', approved: true, channel: 'sms' }]);
  });
});
