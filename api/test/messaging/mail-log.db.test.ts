// Mail of a connected mailbox is written on the records of known contacts (SCRM-135), never on members or prospective members
// unless the agency turns that on (SCRM-136). A stand-in answers as the mail provider. Every person is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixture, type Fixture } from '../compliance/fixture.js';
import type { MailAdapter } from '../../src/modules/messaging/mail-providers.js';

/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!process.env.TEST_DATABASE_URL)('email logged from a connected mailbox', () => {
  let f: Fixture; let log: typeof import('../../src/modules/messaging/mail-log.js'); let providers: typeof import('../../src/modules/messaging/mail-providers.js'); let scope: typeof import('../../src/db/scope.js'); let connection: any; let me = '';
  const ids: Record<string, string> = {}; const box: Record<string, string> = {};
  const mail = (id: string, from: string, to: string, subject: string) => { box[id] = `From: ${from}\r\nTo: ${to}\r\nSubject: ${subject}\r\nDate: Thu, 24 Dec 2026 10:00:00 -0800\r\nContent-Type: text/plain\r\n\r\nZZTEST words of ${id}\r\n`; };
  const adapter: MailAdapter = { configured: () => true, authUrl: () => '', exchangeCode: async () => ({ tokens: { access_token: 't', expires_at: 0 }, email: 'me@zztest.example' }), refresh: async () => ({ access_token: 'fresh', expires_at: Date.now() + 3_600_000, refresh_token: 'r' }), list: async () => Object.keys(box), raw: async (_t, id) => box[id]! };
  const entries = (record: string) => f.db.query<any>(`select a.id, a.subject, a.meta, a.user_id from activity a where a.agency_id = $1 and a.type = 'email' and (a.record_id = $2 or exists (select 1 from activity_link l where l.activity_id = a.id and l.record_id = $2)) order by a.subject`, [f.agencyId, record]);
  const run = (settings: { members: boolean; excluded_domains: string[] }) => scope.inAgency(f.agencyId, () => log.syncMailbox(connection, settings, adapter));
  beforeAll(async () => {
    process.env.CALENDAR_TOKEN_KEY = 'zztest-calendar-token-key-0123456789abcdef';
    f = await fixture(process.env.TEST_DATABASE_URL!); log = await import('../../src/modules/messaging/mail-log.js'); providers = await import('../../src/modules/messaging/mail-providers.js'); scope = await import('../../src/db/scope.js');
    const make = async (object: string, data: Record<string, unknown>) => (await f.engine.createRecord(f.officer, object, data, { system: true })).id;
    ids.contact = await make('contact', { first_name: 'Zztest', last_name: 'Partner', email: 'pat@partner.example' });
    ids.org = await make('organization', { name: 'ZZTEST Clinic', email: 'office@clinic.example' });
    ids.other = await make('contact', { first_name: 'Zztest', last_name: 'Excluded', email: 'x@blocked.example' });
    ids.lead = await make('lead', { type: 'member', first_name: 'Zztest', last_name: 'Prospect', phone: '8055550100', source: 'website_form', email: 'prospect@home.example' });
    const { encryptSecret } = await import('../../src/modules/scheduling/crypto.js'); me = f.officer.user.id;
    const [row] = await f.db.query<any>(`insert into mail_connection (agency_id, user_id, provider, address, tokens_enc, since, created_at) values ($1,$2,'google','me@zztest.example',$3,'2026-12-01',now()) returning *`, [f.agencyId, me, encryptSecret(f.agencyId, JSON.stringify({ access_token: 't', expires_at: 0 }))]);
    connection = row;
  }, 180_000);
  afterAll(async () => { await f?.end(); });

  it('logs sent and received mail with contacts and organizations, and never twice', async () => {
    mail('m1', 'me@zztest.example', 'pat@partner.example, office@clinic.example', 'ZZTEST one');
    mail('m2', 'pat@partner.example', 'me@zztest.example', 'ZZTEST two');
    mail('m3', 'stranger@nowhere.example', 'me@zztest.example', 'ZZTEST stranger');
    expect(await run({ members: false, excluded_domains: [] })).toEqual({ logged: 2 });
    expect((await entries(ids.contact!)).map((e) => [e.subject, e.meta.direction, e.user_id])).toEqual([['ZZTEST one', 'outbound', me], ['ZZTEST two', 'inbound', me]]);
    expect((await entries(ids.org!)).map((e) => e.subject)).toEqual(['ZZTEST one']);
    expect(await run({ members: false, excluded_domains: [] })).toEqual({ logged: 0 });
  });

  it('never writes a message again after its entry was deleted', async () => {
    const [entry] = await entries(ids.org!);
    await f.db.query(`delete from activity where id = $1`, [entry.id]);
    await run({ members: false, excluded_domains: [] });
    expect(await entries(ids.org!)).toEqual([]);
  });

  it('leaves out excluded domains, and mail with a prospective member unless the agency turned that on', async () => {
    mail('m4', 'x@blocked.example', 'me@zztest.example', 'ZZTEST blocked');
    mail('m5', 'prospect@home.example', 'me@zztest.example, pat@partner.example', 'ZZTEST prospect');
    expect(await run({ members: false, excluded_domains: ['blocked.example'] })).toEqual({ logged: 0 });
    expect(await entries(ids.lead!)).toEqual([]); expect(await entries(ids.other!)).toEqual([]);
    expect((await entries(ids.contact!)).map((e) => e.subject)).not.toContain('ZZTEST prospect');
    expect(await run({ members: true, excluded_domains: ['blocked.example'] })).toEqual({ logged: 1 });
    expect((await entries(ids.lead!)).map((e) => e.subject)).toEqual(['ZZTEST prospect']);
  });

  it('reads Gmail and Microsoft 365 the way their interfaces answer', async () => {
    const asked: string[] = [];
    const answer = (body: unknown) => ({ ok: true, status: 200, text: async () => (typeof body === 'string' ? body : JSON.stringify(body)) });
    const gmail = providers.gmailAdapter(async (url) => { asked.push(url); return answer(url.includes('format=raw') ? { raw: Buffer.from('Subject: ZZTEST\r\n\r\nhi').toString('base64url') } : { messages: [{ id: 'g1' }] }); });
    expect(await gmail.list({ access_token: 'a', expires_at: 0 }, new Date('2026-12-01'))).toEqual(['g1']);
    expect(await gmail.raw({ access_token: 'a', expires_at: 0 }, 'g1')).toContain('Subject: ZZTEST');
    const graph = providers.graphMailAdapter(async (url) => { asked.push(url); return answer(url.endsWith('$value') ? 'Subject: ZZTEST\r\n\r\nhi' : { value: [{ id: 'o1' }] }); });
    expect(await graph.list({ access_token: 'a', expires_at: 0 }, new Date('2026-12-01'))).toEqual(['o1']);
    expect(await graph.raw({ access_token: 'a', expires_at: 0 }, 'o1')).toContain('Subject: ZZTEST');
    expect(asked[0]).toContain('gmail.googleapis.com');
  });
});
