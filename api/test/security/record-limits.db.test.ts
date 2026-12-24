// An administrator limits whose leads and referrals a person sees, by program, county or site (SCRM-204).
// Every person is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixture, type Fixture } from '../compliance/fixture.js';

/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!process.env.TEST_DATABASE_URL)('limits on whose leads and referrals a person sees', () => {
  let f: Fixture; let app: any; const who: Record<string, { id: string; cookie: string }> = {}; const ids: Record<string, string> = {};
  const ask = async (person: string, method: string, url: string, payload?: unknown) => { const r = await app.inject({ method, url, payload, headers: { origin: 'http://localhost:5173', cookie: who[person]!.cookie } }); let body: any = null; try { body = r.json(); } catch { /* no body */ } return { status: r.statusCode, body, text: r.body }; };
  const limit = (by: string, extra: Record<string, unknown>, target = 'intake') => ask(by, 'POST', '/api/actions/set_staff_places', { user_id: who[target]!.id, site_id: null, program_ids: [], ...extra });
  const seen = async (object: 'lead' | 'referral') => { const r = await ask('intake', 'POST', `/api/o/${object}/query`, { pageSize: 100 }); expect(r.status, r.text).toBe(200); return (r.body.rows ?? r.body.records).map((x: any) => x.id).sort(); };
  const list = (...keys: string[]) => keys.map((k) => ids[k]!).sort();
  beforeAll(async () => {
    f = await fixture(process.env.TEST_DATABASE_URL!); app = await (await import('../../src/app.js')).buildApp({ logger: false });
    const { addUserToAgency } = await import('../../src/lib/agencies.js'); const slug = f.backup.user.email.split('@')[1]!;
    for (const [name, role] of [['intake', 'intake_coordinator'], ['admin', 'agency_admin']] as const) {
      const [r] = await f.db.query<{ id: string }>(`select id from role where agency_id = $1 and key = $2`, [f.agencyId, role]);
      const uid = await addUserToAgency({ agencyId: f.agencyId, roleId: r!.id, name: `Zztest ${name}`, email: `${name}@${slug}`, password: 'violet-Harbor-lamp-1!' });
      const s = await app.inject({ method: 'POST', url: '/api/auth/sign-in/email', headers: { origin: 'http://localhost:5173' }, payload: { email: `${name}@${slug}`, password: 'violet-Harbor-lamp-1!' } });
      who[name] = { id: uid, cookie: s.cookies.map((c: any) => `${c.name}=${c.value}`).join('; ') };
    }
    await f.db.query(`update role set record_access = 'all' where agency_id = $1`, [f.agencyId]);
    const make = async (object: string, data: Record<string, unknown>) => (await f.engine.createRecord(f.officer, object, data, { system: true })).id;
    ids.site = await make('site', { name: 'ZZTEST North office', county: 'santa_barbara' });
    ids.one = await make('program', { name: 'ZZTEST One', type: 'other', status: 'active', site_ids: [ids.site] });
    ids.two = await make('program', { name: 'ZZTEST Two', type: 'other', status: 'active' });
    const lead = (name: string, extra: Record<string, unknown>) => make('lead', { type: 'member', first_name: 'Zztest', last_name: name, phone: '8055550100', source: 'website_form', ...extra });
    ids.leadOne = await lead('One', { program_id: ids.one, county: 'santa_barbara' });
    ids.leadTwo = await lead('Two', { program_id: ids.two, county: 'ventura' });
    ids.leadNone = await lead('None', {});
    ids.leadMine = await lead('Mine', { program_id: ids.two, county: 'ventura', owner_id: who.intake!.id });
    const referral = (name: string, extra: Record<string, unknown>) => make('referral', { person_first_name: 'Zztest', person_last_name: name, received_at: '2026-12-20T17:00:00.000Z', owner_id: f.officer.user.id, backup_owner_id: f.officer.user.id, ...extra });
    ids.refOne = await referral('One', { program_id: ids.one, person_county: 'santa_barbara' });
    ids.refTwo = await referral('Two', { program_id: ids.two, person_county: 'ventura' });
  }, 180_000);
  afterAll(async () => { await app?.close(); await f?.end(); });

  it('shows everything the role allows while there is no limit', async () => {
    expect(await seen('lead')).toEqual(list('leadOne', 'leadTwo', 'leadNone', 'leadMine'));
    expect(await seen('referral')).toEqual(list('refOne', 'refTwo'));
  });

  it.each([
    ['program', () => ({ limit_program_ids: [ids.one] })],
    ['county', () => ({ limit_program_ids: [], limit_counties: ['santa_barbara'] })],
    ['site', () => ({ limit_counties: [], limit_site_ids: [ids.site] })],
  ])('narrows lists, single records and searches by %s, also for a role that sees everything', async (_by, extra) => {
    const set = await limit('admin', extra()); expect(set.status, set.text).toBe(200);
    expect(await seen('lead')).toEqual(list('leadOne', 'leadMine'));
    expect(await seen('referral')).toEqual(list('refOne'));
    expect((await ask('intake', 'GET', `/api/o/lead/${ids.leadTwo}`)).status).toBe(404);
    expect((await ask('intake', 'GET', `/api/o/referral/${ids.refTwo}`)).status).toBe(404);
    expect((await ask('intake', 'PATCH', `/api/o/lead/${ids.leadTwo}`, { phone: '8055550101' })).status).toBe(404);
    expect((await ask('intake', 'GET', '/api/search?q=Zztest%20Two')).text).not.toContain(ids.leadTwo);
  });

  it('cannot be lifted by the person it holds for, and empty lists lift it', async () => {
    const self = await limit('admin', { limit_program_ids: [ids.one] }, 'admin'); expect(self.status, self.text).toBeGreaterThanOrEqual(400);
    expect((await limit('intake', { limit_site_ids: [] })).status).toBeGreaterThanOrEqual(400);
    expect((await limit('admin', { limit_program_ids: [], limit_counties: [], limit_site_ids: [] })).status).toBe(200);
    expect(await seen('lead')).toEqual(list('leadOne', 'leadTwo', 'leadNone', 'leadMine'));
  });
});
