// An agency's own domain is used only while its DNS records prove it, and never for messages that must not name the agency. Every agency and domain is fictional.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { fixture, type Fixture } from '../compliance/fixture.js';

/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!process.env.TEST_DATABASE_URL)('own domain', () => {
  let f: Fixture; let app: any; let own: typeof import('../../src/modules/messaging/own-domain.js'); let addresses: typeof import('../../src/lib/own-addresses.js'); let slug = ''; let agency: any;
  const APP = 'http://localhost:5173'; let txt: Record<string, string[]> = {}; let cname: Record<string, string[]> = {}; let down = false;
  const answer = (from: Record<string, string[]>, host: string) => { if (down) throw Object.assign(new Error('timeout'), { code: 'ETIMEOUT' }); if (!from[host]) throw Object.assign(new Error('none'), { code: 'ENOTFOUND' }); return from[host]!; };
  const KEY = 'k=rsa; p=MIGfZZTESTkey'; const MAIL = 'zz-harbor.example'; const SITE = 'members.zz-harbor.example';
  const row = async (kind: string) => (await own.agencyDomains(f.agencyId)).find((d) => d.kind === kind)!;
  const mailReady = async () => {
    const d = await own.saveDomain(f.backup, { kind: 'email', domain: MAIL, mailbox: 'notices' }); txt[`_supportsync.${MAIL}`] = [`supportsync-verification=${d.token}`]; txt[`zz1._domainkey.${MAIL}`] = ['k=rsa; p=MIGf', 'x']; txt[`zz1._domainkey.${MAIL}`] = ['k=rsa;p=MIGfZZTESTkey']; cname[`bounce.${MAIL}`] = ['Mail.Provider.example.'];
    await own.prepareDomain(f.agencyId, d.id, { dkimHost: 'zz1._domainkey', dkimValue: KEY, bounceHost: 'bounce', bounceTarget: 'mail.provider.example', ready: true }, 'Zztest Operator'); return d;
  };
  beforeAll(async () => {
    f = await fixture(process.env.TEST_DATABASE_URL!); own = await import('../../src/modules/messaging/own-domain.js'); addresses = await import('../../src/lib/own-addresses.js'); app = await (await import('../../src/app.js')).buildApp({ logger: false });
    (await import('../../src/modules/messaging/dns.js')).useNames({ resolveTxt: async (h) => answer(txt, h).map((v) => [v.slice(0, 20), v.slice(20)]), resolveCname: async (h) => answer(cname, h) });
    agency = f.backup.agency; slug = agency.slug;
  }, 180_000);
  beforeEach(async () => { txt = {}; cname = {}; down = false; await f.db.query(`delete from agency_domain where agency_id = $1`, [f.agencyId]); await own.refreshOwnAddresses(); });
  afterAll(async () => { await app?.close(); await f?.end(); });

  it('takes a domain as people type it, and refuses ours, mailbox services and a bare domain for the website', () => {
    expect(own.readDomain('website', ' https://Members.ZZ-Harbor.example/home?x=1 ')).toBe(SITE); expect(own.readDomain('email', 'me@zz-harbor.example')).toBe(MAIL);
    for (const [kind, bad] of [['email', 'gmail.com'], ['website', MAIL], ['email', 'harbor'], ['email', 'a b.example'], ['email', '-x.example'], ['email', '10.0.0.1']] as const) expect(() => own.readDomain(kind, bad), bad).toThrow();
  });

  it('sends from the domain only after every record is right and a person turned it on', async () => {
    const d = await own.saveDomain(f.backup, { kind: 'email', domain: MAIL, mailbox: 'notices' }); await expect(own.turnDomain(f.backup, 'email', true)).rejects.toThrow(/not finished/);
    await expect(own.prepareDomain(f.agencyId, d.id, { dkimHost: 'zz1._domainkey', dkimValue: 'nothing', ready: true }, 'x')).rejects.toThrow(/key/); await expect(own.prepareDomain(f.agencyId, d.id, { ready: true }, 'x')).rejects.toThrow(/all records/);
    await mailReady(); txt[`zz1._domainkey.${MAIL}`] = ['k=rsa; p=another']; await expect(own.turnDomain(f.backup, 'email', true)).rejects.toThrow(/missing or wrong/); expect((await row('email')).checks.find((c) => c.key === 'dkim')).toMatchObject({ state: 'wrong' });
    txt[`zz1._domainkey.${MAIL}`] = [KEY]; expect(await own.ownSender(agency)).toBeNull(); await own.turnDomain(f.backup, 'email', true); expect(await own.ownSender(agency)).toBe(`notices@${MAIL}`);
    expect((await row('email')).checks.find((c) => c.key === 'dmarc')).toMatchObject({ state: 'missing', optional: true });
    // Under a neutral name the domain would give the agency away.
    expect(await own.ownSender({ ...agency, settings: { ...agency.settings, messaging: { ...(agency.settings.messaging ?? {}), displayName: 'Your care team' } } })).toBeNull();
    await expect(own.saveDomain(f.worker, { kind: 'email', domain: MAIL, mailbox: 'x' })).rejects.toThrow(/role/);
  });

  it('goes back after two wrong checks, not when the name server is silent, and returns when the records do', async () => {
    await mailReady(); await own.turnDomain(f.backup, 'email', true); const later = async (hours: number) => { f.setNow(new Date(Date.parse('2026-12-22T18:00:00Z') + hours * 3_600_000).toISOString()); await own.recheckDomains(); return own.ownSender(agency); };
    down = true; expect(await later(23)).toBe(`notices@${MAIL}`); down = false; delete cname[`bounce.${MAIL}`]; expect(await later(46)).toBe(`notices@${MAIL}`); expect(await later(46.5)).toBe(`notices@${MAIL}`); expect(await later(47.5)).toBeNull();
    const told = await f.db.query<any>(`select title from notification where agency_id = $1 and title like $2`, [f.agencyId, `%${MAIL}%`]); expect(told.length).toBeGreaterThan(0);
    cname[`bounce.${MAIL}`] = ['mail.provider.example']; expect(await later(49)).toBe(`notices@${MAIL}`); f.setNow('2026-12-22T18:00:00Z');
    // Another domain starts from nothing.
    await own.saveDomain(f.backup, { kind: 'email', domain: 'zz-other.example', mailbox: 'notices' }); expect(await own.ownSender(agency)).toBeNull(); expect(await row('email')).toMatchObject({ is_on: false, healthy: false, records: {}, ready_at: null });
  });

  it('leaves the SupportSync address on discreet, product and setup emails', async () => {
    await mailReady(); await own.turnDomain(f.backup, 'email', true); const { fromAddressOf } = await import('../../src/modules/messaging/sender.js');
    expect(await fromAddressOf(agency, { discreet: false, kind: 'message', product: false })).toBe(`notices@${MAIL}`);
    for (const x of [{ discreet: true, kind: 'message', product: false }, { discreet: false, kind: 'onboarding', product: false }, { discreet: false, kind: 'message', product: true }]) expect(await fromAddressOf(agency, x)).toBeNull();
    const { namedSender } = await import('../../src/modules/messaging/adapters.js'); expect(namedSender('Zztest Harbor', `notices@${MAIL}`)).toBe(`"Zztest Harbor" <notices@${MAIL}>`);
  });

  it('opens the member website, and nothing of staff, at a proven address, for its own pages only', async () => {
    const at = (method: string, url: string, headers: Record<string, string> = {}, payload?: unknown) => app.inject({ method, url, headers: { host: SITE, ...headers }, ...(payload === undefined ? {} : { payload }) });
    const { memberLink } = await import('../../src/modules/portal/links.js'); const { neutralLinks } = await import('../../src/modules/portal/links.js'); const page = `https://${SITE}`;
    const d = await own.saveDomain(f.backup, { kind: 'website', domain: SITE }); txt[`_supportsync.${SITE}`] = [`supportsync-verification=${d.token}`]; cname[SITE] = ['sites.example.net']; await own.prepareDomain(f.agencyId, d.id, { webTarget: 'sites.example.net', ready: true }, 'Zztest Operator');
    await expect(own.turnDomain(f.backup, 'website', true)).rejects.toThrow(/DNS records/); expect((await at('GET', '/api/public/own-address')).json()).toEqual({ slug: null }); // nobody had opened the address before
    const signIn = () => at('POST', '/api/auth/sign-in/email', { origin: page }, { email: f.worker.user.email, password: 'violet-Harbor-lamp-1!' }); expect((await signIn()).statusCode).toBe(403);
    await own.turnDomain(f.backup, 'website', true); expect((await at('GET', '/api/public/own-address')).json()).toEqual({ slug }); expect(memberLink(agency, '/messages')).toBe(`${page}/my/messages?agency=${slug}`);
    const s = await signIn(); expect(s.statusCode, s.body).toBe(200); expect(String(s.headers['set-cookie'])).not.toMatch(/domain=/i); const cookie = s.cookies.map((c: any) => `${c.name}=${c.value}`).join('; ');
    expect((await at('GET', '/api/o/member', { cookie })).statusCode).toBe(404); expect((await at('GET', '/api/me', { cookie })).statusCode).toBe(404); expect((await at('GET', '/api/console/me', { cookie })).statusCode).toBe(404);
    // Its page speaks for itself only: not to our address, and no other page to it.
    const ours = await app.inject({ method: 'POST', url: '/api/auth/sign-in/email', headers: { origin: page }, payload: { email: f.worker.user.email, password: 'violet-Harbor-lamp-1!' } }); expect(ours.statusCode).toBe(403);
    expect((await at('POST', '/api/auth/sign-in/email', { origin: 'https://share.example.com' }, {})).statusCode).toBe(403); expect((await at('POST', '/api/auth/sign-out', { origin: `http://${SITE}`, cookie }, {})).statusCode).toBe(403);
    // Discreet words never show whose website it is.
    expect(neutralLinks(`See ${page}/my/messages?agency=${slug}`)).toBe(`See ${APP}/my/messages?agency=${slug}`);
    await own.turnDomain(f.backup, 'website', false); expect(memberLink(agency, '/messages')).toBe(`${APP}/my/messages?agency=${slug}`); expect((await signIn()).statusCode).toBe(403); expect(addresses.ownAddresses.at(SITE)).toBeNull();
  });
});
