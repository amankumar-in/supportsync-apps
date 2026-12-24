// A report with member records leaves only after the privacy officer approved it, without the members the sharing check refuses, and writes one disclosure per member. Fictional data only.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const url = process.env.TEST_DATABASE_URL; const PASS = 'violet-Harbor-lamp-1!';
describe.skipIf(!url)('reports with member records', () => {
  let app: Awaited<ReturnType<typeof import('../../src/app.js')['buildApp']>>; let db: typeof import('../../src/db/client.js'); let agencyId: string; const people: Record<string, { id: string; cookie: string }> = {}; const id: Record<string, string> = {};
  const call = async (who: string, method: string, path: string, payload?: unknown) => { const r = await app.inject({ method: method as 'GET', url: path, headers: { cookie: people[who]!.cookie, 'x-agency-id': agencyId, origin: 'http://localhost:5173' }, ...(payload === undefined ? {} : { payload: payload as object }) }); let b: any = null; try { b = JSON.parse(r.payload); } catch { /* a file */ } return { s: r.statusCode, b, text: r.payload }; }; // eslint-disable-line @typescript-eslint/no-explicit-any
  const act = (who: string, name: string, input: object) => call(who, 'POST', `/api/actions/${name}`, input);
  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); const engine = await import('../../src/platform/engine.js'); await (await import('../../src/db/migrate.js')).runMigrations(); const { syncObjectTables } = await import('../../src/platform/ddl.js'); await syncObjectTables(); app = await (await import('../../src/app.js')).buildApp({ logger: false }); await syncObjectTables();
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const slug = `zztest-mrel-${Date.now()}`; const agency = await createAgency({ name: 'ZZTEST Release Agency', slug, timezone: 'America/Los_Angeles' }); agencyId = agency.id; let n = 0;
    for (const [key, role] of [['officer', 'privacy_officer'], ['admin', 'agency_admin'], ['worker', 'care_manager']] as const) {
      const email = `${key}@${slug}.test`; const user = await addUserToAgency({ agencyId, roleId: agency.roles[role]!, name: `ZZTEST ${key}`, email, password: PASS });
      const r = await app.inject({ method: 'POST', url: '/api/auth/sign-in/email', headers: { 'x-forwarded-for': `10.23.0.${++n}`, origin: 'http://localhost:5173' }, payload: { email, password: PASS } }); people[key] = { id: user, cookie: r.cookies.map((c) => `${c.name}=${c.value}`).join('; ') };
    }
    const sys = await (await import('../../src/modules/workflow/store.js')).systemCtx(agencyId); const make = async (key: string, object: string, data: Record<string, unknown>) => (id[key] = (await engine.createRecord(sys, object, data, { system: true, skipHooks: true })).id);
    for (const [key, last] of [['yes', 'Agreed'], ['no', 'Refused']] as const) await make(key, 'member', { first_name: 'ZZTEST', last_name: last, date_of_birth: '1980-01-01', status: 'active' });
    await make('consent', 'consent', { member_id: id.yes, type: 'release_of_information', recipient_name: 'ZZTEST Study', categories: ['genetic'], purpose: 'other', signed_on: '2026-01-01', expires_on: '2099-01-01', method: 'written', signers: ['member'], status: 'active' });
    const report = await call('admin', 'POST', '/api/reports', { name: 'ZZTEST Members', definition: { object: 'member', columns: [{ field: 'last_name' }, { field: 'status' }], rows: [{ field: 'status' }], measures: [], showDetails: true } }); expect(report.s, report.text).toBe(201); id.report = report.b.id;
  }, 180_000);
  afterAll(async () => { await app?.close(); await db?.query(`delete from agency where id = $1`, [agencyId]).catch(() => undefined); await db?.pool.end().catch(() => undefined); });
  const ask = () => ({ report_id: id.report, recipient_name: 'ZZTEST Study', recipient_state: 'CA', purpose: 'other', categories: ['genetic'], route: 'Secure email' });
  const entries = async () => (await db.query<{ member_id: string; legal_basis: string; consent_id: string }>(`select member_id, legal_basis, consent_id from o_disclosure where agency_id = $1 and recipient_name = 'ZZTEST Study'`, [agencyId]));
  const file = (who: string, release: string) => call(who, 'POST', `/api/compliance/member-releases/${release}/file`, {});
  const prove = async (who: string) => { const r = await call(who, 'POST', '/api/security/signing/check', { secret: PASS }); expect(r.s, r.text).toBe(200); };

  it('leaves out who did not permit it, and waits for the privacy officer', async () => {
    const made = await act('admin', 'request_member_release', ask()); expect(made.s, made.text).toBe(200); id.release = made.b.id;
    const { b } = await act('officer', 'show_member_release', { id: id.release }); expect(b.members).toMatchObject([{ id: id.yes, basis: 'release_of_information' }]); expect(b.left_out).toMatchObject([{ id: id.no }]); expect(b.may_decide).toBe(true);
    expect(JSON.stringify(b.rows)).toContain('Agreed'); expect(JSON.stringify(b.rows)).not.toContain('Refused');
    expect((await act('worker', 'show_member_release', { id: id.release })).s).not.toBe(200); expect((await act('admin', 'decide_member_release', { id: id.release, approve: true })).s).toBe(403);
    await prove('admin'); expect((await file('admin', id.release!)).s).toBe(403); expect(await entries()).toHaveLength(0);
  });
  it('writes one entry per member with the first download, and none with the second', async () => {
    expect((await act('officer', 'decide_member_release', { id: id.release, approve: true })).s).toBe(200); expect((await act('officer', 'decide_member_release', { id: id.release, approve: false, note: 'ZZTEST' })).s).toBe(409);
    for (let i = 0; i < 2; i += 1) { await prove('admin'); const r = await file('admin', id.release!); expect(r.s, r.text.slice(0, 200)).toBe(200); expect(await entries()).toEqual([{ member_id: id.yes, legal_basis: 'release_of_information', consent_id: id.consent }]); }
    expect((await act('officer', 'show_member_release', { id: id.release })).b.status).toBe('sent');
  });
  it('stops a file when a permission ended after it was made', async () => {
    const made = await act('admin', 'request_member_release', ask()); await act('officer', 'decide_member_release', { id: made.b.id, approve: true }); await db.query(`update o_consent set ended_on = '2026-02-01', status = 'expired' where id = $1`, [id.consent]);
    await prove('admin'); const r = await file('admin', made.b.id); expect(r.s).toBe(409); expect(r.text).toMatch(/permission of 1 member/); expect(await entries()).toHaveLength(1);
  });
});
