// Single sign-on through the agency's own identity provider, by OpenID Connect and SAML: who gets in, where to, and who does not. Every person, agency and provider is made up.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SoftPasskey } from './soft-passkey.js';
import { SoftOidc, SoftSaml, type Said } from './soft-provider.js';

const url = process.env.TEST_DATABASE_URL; const PASS = 'violet-Harbor-lamp-42';
describe.skipIf(!url)('single sign-on', () => {
  let app: Awaited<ReturnType<typeof import('../../src/app.js')['buildApp']>>; let db: typeof import('../../src/db/client.js'); let env: typeof import('../../src/env.js')['env']; let agencyId: string; let otherId: string; let provider: string; let saml: string; const ids: Record<string, string> = {}; const at = Date.now(); let ip = 1;
  const domain = `zz${at}.example.org`; const mail = (name: string) => `${name}@${domain}`; const oidc = new SoftOidc(); const idp = new SoftSaml(); const records = new Map<string, string>();
  class Browser {
    private jar = new Map<string, string>(); private readonly ip = `10.9.${ip >> 8}.${ip++ & 255}`; agency = agencyId;
    async send(method: 'GET' | 'POST' | 'PUT', path: string, payload?: object | string, extra: Record<string, string> = {}) {
      const r = await app.inject({ method, url: path, headers: { origin: env.WEB_ORIGINS[0]!, 'x-agency-id': this.agency, 'x-forwarded-for': this.ip, 'user-agent': 'Mozilla/5.0 (Windows NT 10.0) Chrome/140.0 Safari/537.36', cookie: [...this.jar].map(([k, v]) => `${k}=${v}`).join('; '), ...extra }, ...(payload !== undefined ? { payload } : {}) });
      for (const c of [r.headers['set-cookie']].flat().filter(Boolean).map(String)) { const [pair] = c.split(';'); const i = pair!.indexOf('='); const v = pair!.slice(i + 1); if (!v || /max-age=0/i.test(c)) this.jar.delete(pair!.slice(0, i)); else this.jar.set(pair!.slice(0, i), v); }
      let b: any = {}; try { b = r.body ? r.json() : {}; } catch { b = r.body; } return { s: r.statusCode, b, h: r.headers };
    }
    act(name: string, input: object) { return this.send('POST', `/api/actions/${name}`, input); }
    password(name: string) { return this.send('POST', '/api/auth/sign-in/email', { email: mail(name), password: PASS }); }
    async passkey(key: SoftPasskey) { const o = await this.send('GET', '/api/auth/passkey/generate-authenticate-options'); return this.send('POST', '/api/auth/passkey/verify-authentication', { response: key.answer(o.b) }); }
    async add(key: SoftPasskey) { const o = await this.send('GET', '/api/auth/passkey/generate-register-options'); return o.s === 200 ? this.send('POST', '/api/auth/passkey/verify-registration', { response: key.register(o.b), name: 'ZZTEST key' }) : o; }
    start(id: string, purpose = 'sign_in') { return this.send('POST', '/api/auth/sso/start', { provider_id: id, purpose }); }
    /** The provider's answer up to the ticket. */
    async back(id: string, said: Said, purpose = 'sign_in') {
      const s = await this.start(id, purpose); if (s.s !== 200) return s; let r;
      if (id === saml) { const f = idp.signIn(s.b.url, said); r = await this.send('POST', `/api/auth/sso/acs/${id}`, new URLSearchParams({ ...f }).toString(), { 'content-type': 'application/x-www-form-urlencoded', origin: 'https://saml.zztest.example', cookie: '' }); }
      else r = await this.send('GET', oidc.signIn(s.b.url, said));
      expect(r.s, JSON.stringify(r.b)).toBe(303); return { ...r, ticket: new URL(String(r.h.location)).searchParams.get('ticket')! };
    }
    async sso(said: Said, purpose = 'sign_in', id = provider) { const r = await this.back(id, said, purpose); return 'ticket' in r ? this.send('POST', '/api/auth/sso/finish', { ticket: r.ticket }) : r; }
  }
  const key = () => new SoftPasskey(new URL(env.WEB_ORIGINS[0]!).hostname, env.WEB_ORIGINS[0]!); const MFA = ['pwd', 'mfa']; const kind = (id: string, k: string) => db.query(`update agency set settings = coalesce(settings, '{}') || jsonb_build_object('platform', jsonb_build_object('kind', $2::text)) where id = $1`, [id, k]);
  let ada: Browser; let adaPasskey: SoftPasskey;

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); ({ env } = await import('../../src/env.js')); await (await import('../../src/db/migrate.js')).runMigrations(); const { syncObjectTables } = await import('../../src/platform/ddl.js'); await syncObjectTables();
    app = await (await import('../../src/app.js')).buildApp({ logger: false }); await syncObjectTables(); const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js');
    (await import('../../src/auth/sso-protocols.js')).net.fetch = oidc.answer; (await import('../../src/modules/security/single-sign-on.js')).dns.txt = async (name: string) => (records.has(name) ? [[records.get(name)!]] : []);
    const agency = await createAgency({ name: 'ZZTEST Sign-on Agency', slug: `zztest-sso-${at}`, timezone: 'America/Los_Angeles' }); agencyId = agency.id; const roles = agency.roles as Record<string, string>;
    const other = await createAgency({ name: 'ZZTEST Other Agency', slug: `zztest-sso2-${at}`, timezone: 'America/Los_Angeles' }); otherId = other.id;
    for (const [name, role] of [['ada', 'agency_admin'], ['pia', 'privacy_officer'], ['ben', 'care_manager'], ['cat', 'care_manager'], ['dan', 'care_manager'], ['eve', 'care_manager']] as const) ids[name] = await addUserToAgency({ agencyId, roleId: roles[role]!, name: `ZZTEST ${name}`, email: mail(name), password: PASS });
    await addUserToAgency({ agencyId: otherId, roleId: (other.roles as Record<string, string>).care_manager!, name: 'ZZTEST ben', email: mail('ben'), password: PASS });
    ada = new Browser(); await ada.password('ada'); adaPasskey = key(); expect((await ada.add(adaPasskey)).s).toBe(200);
  }, 120_000);
  afterAll(async () => { await app?.close(); await db?.pool.end().catch(() => undefined); });

  it('is set up, tested and turned on by an administrator, in that order', async () => {
    const id = (await ada.act('prepare_identity_provider', {})).b; expect(id.ours.redirect).toContain(id.id); const settings = { id: id.id, name: 'ZZTEST work account', preset: 'other', kind: 'oidc', issuer: oidc.issuer, client_id: oidc.client };
    expect((await ada.act('save_identity_provider', settings)).b.fields?.[0]?.path).toBe('secret'); expect((await ada.act('save_identity_provider', { ...settings, issuer: 'https://login.microsoftonline.com/common/v2.0', secret: 'x' })).b.fields?.[0]?.path).toBe('issuer');
    const saved = await ada.act('save_identity_provider', { ...settings, secret: 'zztest-secret' }); expect(saved.s, JSON.stringify(saved.b)).toBe(200); provider = saved.b.id;
    const [row] = await db.query<{ secret: string }>(`select secret from sso_provider where id = $1`, [provider]); expect(row!.secret).not.toContain('zztest-secret'); const shown = JSON.stringify((await ada.act('show_single_sign_on', {})).b); expect(shown).not.toContain('zztest-secret'); expect(shown).not.toContain(row!.secret);
    expect((await ada.act('set_identity_provider_on', { id: provider, on: true })).s).toBe(400); expect((await new Browser().start(provider)).s).toBe(403);
    expect((await ada.act('add_sign_on_domain', { provider_id: provider, domain })).s).toBe(200); const d = (await ada.act('show_single_sign_on', {})).b.providers[0].domains[0]; expect((await ada.act('verify_sign_on_domain', { id: d.id })).b.verified).toBe(false); records.set(d.record.name, d.record.value); expect((await ada.act('verify_sign_on_domain', { id: d.id })).b.verified).toBe(true);
    const ben = new Browser(); await ben.password('ben'); expect((await ben.start(provider, 'test')).s).toBe(403); expect((await ben.act('save_identity_provider', settings)).s).toBe(403);
    const t = await ada.sso({ sub: 'a-1', email: mail('ada'), amr: MFA }, 'test'); expect(t.b).toMatchObject({ purpose: 'test', ok: true }); expect((await ada.act('show_single_sign_on', {})).b.providers[0]).toMatchObject({ missing: [], tested: { ok: true, person: 'ZZTEST ada', mfa: true, fresh: true } });
    // A test links nobody and turns nothing on.
    expect(await db.query(`select 1 from sso_link where provider_id = $1`, [provider])).toHaveLength(0); expect((await new Browser().send('POST', '/api/auth/sso/find', { email: mail('ben') })).b.providers).toEqual([]);
    const on = await ada.act('set_identity_provider_on', { id: provider, on: true }); expect(on.s, JSON.stringify(on.b)).toBe(200); expect((await new Browser().send('POST', '/api/auth/sso/find', { email: mail('nobody') })).b.providers).toMatchObject([{ id: provider, name: 'ZZTEST work account' }]);
  });

  it('opens that one agency, and neither another agency, the member website nor the console', async () => {
    const b = new Browser(); const r = await b.sso({ sub: 'b-1', email: mail('ben'), amr: MFA }); expect(r.s, JSON.stringify(r.b)).toBe(200); expect(r.b).toMatchObject({ ok: true, agency_id: agencyId }); expect((await b.send('GET', '/api/meta')).s).toBe(200); expect((await b.send('GET', '/api/session/places')).b.places).toEqual(['staff']);
    b.agency = otherId; expect((await b.send('GET', '/api/meta')).b.code).toBe('sso_elsewhere'); expect((await b.send('GET', '/api/my/home')).s).toBeGreaterThanOrEqual(400); expect((await b.send('GET', '/api/console/agencies')).s).toBeGreaterThanOrEqual(400);
    // It is no way to add a password or an authenticator that would open the other agency.
    b.agency = agencyId; expect((await b.send('POST', '/api/auth/two-factor/enable', { password: PASS })).s).toBeGreaterThanOrEqual(400);
    const h = (await ada.send('GET', `/api/admin/sign-ins?userId=${ids.ben}`)).b.events; expect(h[0]).toMatchObject({ outcome: 'success', method: 'sso' });
  });

  it('lets in nobody who is not on the staff list, has another domain, or took over an address', async () => {
    const say = async (said: Said) => (await new Browser().sso(said)).b.code; expect(await say({ sub: 'x-1', email: mail('nobody'), amr: MFA })).toBe('NOT_STAFF'); expect(await say({ sub: 'x-2', email: `ben@other-${domain}`, amr: MFA })).toBe('OTHER_DOMAIN'); expect(await say({ sub: 'b-2', email: mail('ben'), amr: MFA })).toBe('OTHER_ACCOUNT');
    expect(await say({ sub: 'x-3', email: mail('cat'), email_verified: false })).toBe('EMAIL_NOT_VERIFIED'); expect(await say({ sub: 'x-4', email: mail('cat'), nonce: 'made-up' })).toBe('NOT_VALID'); expect(await say({ sub: 'x-5', email: mail('cat'), audience: 'another-client' })).toBe('NOT_VALID'); expect(await db.query(`select 1 from sso_link where user_id = $1`, [ids.cat])).toHaveLength(0);
    const failed = (await ada.send('GET', '/api/admin/sign-ins?outcome=failed')).b.events; expect(failed.some((e: any) => e.method === 'sso' && /not on the staff list/.test(e.detail))).toBe(true);
    // Somebody whose work here ended does not come back through the provider.
    await db.query(`update membership set status = 'inactive' where agency_id = $1 and user_id = $2`, [agencyId, ids.eve]); expect(await say({ sub: 'e-1', email: mail('eve'), amr: MFA })).toBe('NOT_STAFF');
  });

  it('gives an answer only to the browser that asked, once, and soon', async () => {
    const mine = new Browser(); const r = await mine.back(provider, { sub: 'b-1', email: mail('ben'), amr: MFA }) as { ticket: string }; const thief = new Browser(); await thief.start(provider); expect((await thief.send('POST', '/api/auth/sso/finish', { ticket: r.ticket })).b.code).toBe('SSO_EXPIRED'); expect((await new Browser().send('POST', '/api/auth/sso/finish', { ticket: r.ticket })).b.code).toBe('SSO_EXPIRED');
    expect((await mine.send('POST', '/api/auth/sso/finish', { ticket: r.ticket })).s).toBe(200); expect((await mine.send('POST', '/api/auth/sso/finish', { ticket: r.ticket })).b.code).toBe('SSO_EXPIRED');
    const s = await mine.start(provider); const back = oidc.signIn(s.b.url, { sub: 'b-1', email: mail('ben') }); expect(String((await mine.send('GET', back)).h.location)).toContain('ticket='); expect(String((await mine.send('GET', back)).h.location)).toContain('problem=expired');
    const late = await mine.start(provider); await db.query(`update sso_request set created_at = created_at - interval '11 minutes' where agency_id = $1 and answered_at is null`, [agencyId]); expect(String((await mine.send('GET', oidc.signIn(late.b.url, { sub: 'b-1' }))).h.location)).toContain('problem=expired');
  });

  it('asks for the passkey when the provider named no second step', async () => {
    await kind(agencyId, 'production'); const b = new Browser(); expect((await b.sso({ sub: 'c-1', email: mail('cat'), amr: ['pwd'] })).s).toBe(200); expect((await b.send('GET', '/api/setup/roles')).b.code).toBe('sso_confirm'); expect((await b.send('GET', '/api/session/confirm')).b).toMatchObject({ needed: true, passkey: null, may_add: true });
    const own = key(); const added = await b.add(own); expect(added.s, JSON.stringify(added.b)).toBe(200); expect((await b.send('GET', '/api/setup/roles')).s).toBe(200);
    // Next time the passkey is there: it is used, and no other can be added in its place.
    const next = new Browser(); await next.sso({ sub: 'c-1', email: mail('cat'), amr: ['pwd'] }); const q = (await next.send('GET', '/api/session/confirm')).b; expect(q.may_add).toBe(false); expect((await next.add(key())).s).toBeGreaterThanOrEqual(400); expect((await next.send('POST', '/api/session/confirm', { passkey: key().answer(q.passkey) })).s).toBeGreaterThanOrEqual(400);
    const again = (await next.send('GET', '/api/session/confirm')).b; expect((await next.send('POST', '/api/session/confirm', { passkey: own.answer(again.passkey) })).s).toBe(200); expect((await next.send('GET', '/api/setup/roles')).s).toBe(200); await kind(agencyId, 'demo');
  });

  it('unlocks the screen only for the same person who has just signed in there', async () => {
    const b = new Browser(); await b.sso({ sub: 'b-1', email: mail('ben'), amr: MFA }); await b.send('POST', '/api/session/lock', {}); expect((await b.send('GET', '/api/meta')).s).toBe(423); expect((await b.send('GET', '/api/session/unlock')).b.sso).toMatchObject({ id: provider });
    expect((await b.sso({ sub: 'c-1', email: mail('cat'), amr: MFA }, 'unlock')).b.code).toBe('OTHER_PERSON'); expect((await b.sso({ sub: 'b-1', email: mail('ben'), amr: MFA, authAt: new Date(Date.now() - 3_600_000) }, 'unlock')).b.code).toBe('NOT_FRESH'); expect((await b.send('GET', '/api/meta')).s).toBe(423);
    const r = await b.sso({ sub: 'b-1', email: mail('ben'), amr: MFA }, 'unlock'); expect(r.b, JSON.stringify(r.b)).toMatchObject({ ok: true }); expect((await b.send('GET', '/api/meta')).s).toBe(200);
  });

  it('works with SAML, and takes no unsigned, foreign or unasked answer', async () => {
    const saved = await ada.act('save_identity_provider', { name: 'ZZTEST SAML', preset: 'other', kind: 'saml', metadata: idp.metadata }); expect(saved.s, JSON.stringify(saved.b)).toBe(200); saml = saved.b.id; expect((await ada.act('add_sign_on_domain', { provider_id: saml, domain })).b.verified).toBe(true);
    const t = await ada.sso({ sub: 's-ada', email: mail('ada'), amr: MFA }, 'test', saml); expect(t.b, JSON.stringify(t.b)).toMatchObject({ ok: true }); expect((await ada.act('set_identity_provider_on', { id: saml, on: true })).s).toBe(200);
    const b = new Browser(); const r = await b.sso({ sub: 's-dan', email: mail('dan'), amr: MFA }, 'sign_in', saml); expect(r.s, JSON.stringify(r.b)).toBe(200); expect((await b.send('GET', '/api/meta')).s).toBe(200);
    const say = async (more: Partial<Said>) => (await new Browser().sso({ sub: 's-dan', email: mail('dan'), amr: MFA, ...more }, 'sign_in', saml)).b.code; expect(await say({ signed: false })).toBe('NOT_VALID'); expect(await say({ audience: 'https://another.example' })).toBe('NOT_VALID'); expect(await say({ inResponseTo: '_made-up' })).toBe('NOT_VALID'); expect(await say({ inResponseTo: null })).toBe('NOT_VALID');
    // Another key that claims to be the provider.
    const s = await b.start(saml); const forged = new SoftSaml().signIn(s.b.url, { sub: 's-dan', email: mail('dan') }); const form = { 'content-type': 'application/x-www-form-urlencoded', origin: 'https://saml.zztest.example', cookie: '' }; const f = await b.send('POST', `/api/auth/sso/acs/${saml}`, new URLSearchParams({ ...forged }).toString(), form); expect((await b.send('POST', '/api/auth/sso/finish', { ticket: new URL(String(f.h.location)).searchParams.get('ticket') })).b.code).toBe('NOT_VALID');
    // From the provider's own list of applications: the sign-in begins here instead.
    const open = await b.send('POST', `/api/auth/sso/acs/${saml}`, new URLSearchParams({ SAMLResponse: forged.SAMLResponse }).toString(), form); expect(String(open.h.location)).toContain(`provider=${saml}`);
  });

  it('can be required of everybody, with named administrators who keep their passkey', async () => {
    const officer = new Browser(); await officer.password('pia'); expect((await ada.act('require_single_sign_on', { required: true, local_admins: [] })).b.fields?.[0]?.path).toBe('local_admins'); expect((await ada.act('require_single_sign_on', { required: true, local_admins: [ids.ben!] })).s).toBe(400);
    const r = await ada.act('require_single_sign_on', { required: true, local_admins: [ids.ada!] }); expect(r.s, JSON.stringify(r.b)).toBe(200); expect((await officer.send('GET', '/api/meta')).b.code).toBe('sso_needed'); const p = new Browser(); await p.password('ada'); expect((await p.send('GET', '/api/meta')).b.code).toBe('sso_needed');
    // The general security settings do not turn it off by the way.
    const own = new Browser(); expect((await own.passkey(adaPasskey)).s).toBe(200); expect((await own.send('GET', '/api/meta')).s).toBe(200); await own.send('PUT', '/api/admin/security', { ssoRequired: false, ssoLocalAdmins: [] }); expect((await own.act('show_single_sign_on', {})).b.required).toBe(true);
    await expect.poll(async () => (await db.query(`select 1 from audit_log where agency_id = $1 and summary like '%past single sign-on'`, [agencyId])).length).toBeGreaterThan(0);
    expect((await own.act('set_identity_provider_on', { id: saml, on: false })).s).toBe(200); expect((await own.act('set_identity_provider_on', { id: provider, on: false })).s).toBe(409);
    expect((await own.act('require_single_sign_on', { required: false, local_admins: [ids.ada!] })).s).toBe(200); const b = new Browser(); await b.sso({ sub: 'b-1', email: mail('ben'), amr: MFA }); expect((await b.send('GET', '/api/meta')).s).toBe(200); expect((await own.act('set_identity_provider_on', { id: provider, on: false })).s).toBe(200); expect((await b.send('GET', '/api/meta')).s).toBe(401);
  });
});
