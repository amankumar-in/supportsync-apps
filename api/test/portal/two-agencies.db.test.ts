// One person with a sign-in at two organizations (PORT-231): each one's things stay apart, and neither organization's staff
// learn of the other. Every person is made up.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const url = process.env.TEST_DATABASE_URL; const PASS = 'violet-Harbor-lamp-42';
/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('one person at two organizations', () => {
  let app: Awaited<ReturnType<typeof import('../../src/app.js')['buildApp']>>; let db: typeof import('../../src/db/client.js'); let n = 0;
  const stamp = Date.now(); const email = `twice.${stamp}@example.invalid`;
  const orgs: Array<{ name: string; staff: Record<string, string>; memberId: string }> = [];
  const call = async (who: Record<string, string>, method: string, path: string, payload?: unknown) => { const r = await app.inject({ method: method as 'GET', url: path, headers: { ...who, 'x-forwarded-for': `10.8.0.${++n % 250}` }, ...(payload === undefined ? {} : { payload: payload as object }) }); return { s: r.statusCode, b: (r.body.startsWith('{') ? r.json() : r.body) as any }; };
  const signIn = async (email: string, password = PASS) => { const r = await app.inject({ method: 'POST', url: '/api/auth/sign-in/email', payload: { email, password } }); expect(r.statusCode, r.body).toBe(200); return { cookie: [r.headers['set-cookie']].flat().map((c) => String(c).split(';')[0]).join('; ') }; };

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js');
    await (await import('../../src/db/migrate.js')).runMigrations(); const { syncObjectTables } = await import('../../src/platform/ddl.js'); await syncObjectTables(); app = await (await import('../../src/app.js')).buildApp({ logger: false }); await syncObjectTables();
    const engine = await import('../../src/platform/engine.js'); const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js');
    for (const [i, name] of ['ZZTEST North Care', 'ZZTEST South Care'].entries()) {
      const slug = `zztest-two-${i}-${stamp}`; const agency = await createAgency({ name, slug, timezone: 'America/Los_Angeles' });
      await addUserToAgency({ agencyId: agency.id, roleId: agency.roles.agency_admin!, name: `Staff ${i}`, email: `staff@${slug}.test`, password: PASS });
      const staff = { ...(await signIn(`staff@${slug}.test`)), 'x-agency-id': agency.id };
      const sys = await (await import('../../src/modules/workflow/store.js')).systemCtx(agency.id);
      const memberId = (await engine.createRecord(sys, 'member', { first_name: 'ZZTEST', last_name: 'Twoplaces', date_of_birth: '1980-01-31', email, phone: '805-555-0161', status: 'active' }, { system: true })).id;
      orgs.push({ name, staff, memberId });
      const made = await call(staff, 'POST', `/api/members/${memberId}/portal/invites`, { kind: 'link', identity_method: 'known_to_staff', email, send: false }); expect(made.s, JSON.stringify(made.b)).toBe(201);
      const token = (made.b.path as string).split('/').pop()!.split('?')[0]!;
      // The second organization's invitation is taken up by the same person, with the password they already have.
      const accepted = await call(i ? await signIn(email) : {}, 'POST', `/api/portal/invite/${token}`, { password: PASS, accept_terms: true, date_of_birth: '1980-01-31', code: made.b.code }); expect(accepted.s, JSON.stringify(accepted.b)).toBe(200);
      expect((await call(staff, 'POST', `/api/members/${memberId}/portal/todos`, { kind: 'answer', title: `Question from ${name}`, question: 'When can we call?' })).s).toBeLessThan(300);
    }
  }, 180_000);
  afterAll(async () => { await app?.close(); await db?.pool.end().catch(() => undefined); });

  it('keeps each organization’s things apart and named, and tells neither about the other', async () => {
    const who = await signIn(email);
    const me = (await call(who, 'GET', '/api/portal/me')).b as { place: string; places: Array<{ id: string; name: string }> };
    expect(me.places.map((p) => p.name).sort()).toEqual(orgs.map((o) => o.name));
    for (const place of me.places) {
      const list = (await call({ ...who, 'x-portal-account': place.id }, 'GET', '/api/portal/todos')).b as { open: Array<{ title: string }> };
      expect(list.open.map((t) => t.title)).toEqual([`Question from ${place.name}`]);
    }
    for (const [i, org] of orgs.entries()) {
      const seen = JSON.stringify((await call(org.staff, 'GET', `/api/members/${org.memberId}/portal`)).b);
      expect(seen).not.toContain(orgs[1 - i]!.name);
      expect(seen).not.toContain(orgs[1 - i]!.memberId);
    }
  });
});
