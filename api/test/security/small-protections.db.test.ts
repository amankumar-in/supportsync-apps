// Protections that each stand in one place: the device in the audit trail, who lifts a safety hold, contact details under a hold, the agency's own
// password length for somebody who joins, and the receipt of a send by hand. Every person is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const url = process.env.TEST_DATABASE_URL; const PASS = 'violet-Harbor-lamp-42';
describe.skipIf(!url)('smaller protections', () => {
  let app: Awaited<ReturnType<typeof import('../../src/app.js')['buildApp']>>; let db: typeof import('../../src/db/client.js'); let agencyId: string; let roles: Record<string, string>; let member: string; let ip = 1;
  const people: Record<string, { id: string; cookie: string }> = {};
  const call = async (who: string, method: 'GET' | 'POST' | 'PATCH', path: string, payload?: unknown) => { const r = await app.inject({ method, url: path, headers: { cookie: people[who]!.cookie, 'x-agency-id': agencyId, 'x-forwarded-for': `10.7.0.${ip++ % 250}` }, ...(payload ? { payload: payload as object } : {}) }); return { s: r.statusCode, b: (r.body ? r.json() : null) as any }; };
  const act = (who: string, name: string, input: object) => call(who, 'POST', `/api/actions/${name}`, input);

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); await (await import('../../src/db/migrate.js')).runMigrations(); const { syncObjectTables } = await import('../../src/platform/ddl.js'); await syncObjectTables();
    app = await (await import('../../src/app.js')).buildApp({ logger: false }); await syncObjectTables();
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const slug = `zztest-small-${Date.now()}`; const agency = await createAgency({ name: 'ZZTEST Small Agency', slug, timezone: 'America/Los_Angeles' }); agencyId = agency.id; roles = agency.roles as Record<string, string>;
    for (const [key, role] of [['pat', 'privacy_officer'], ['ada', 'agency_admin'], ['sam', 'supervisor'], ['sol', 'safety_administrator']] as const) {
      const email = `${key}@${slug}.test`; const id = await addUserToAgency({ agencyId, roleId: roles[role]!, name: `ZZTEST ${key}`, email, password: PASS });
      const r = await app.inject({ method: 'POST', url: '/api/auth/sign-in/email', headers: { 'x-forwarded-for': `10.9.7.${ip++}` }, payload: { email, password: PASS } }); people[key] = { id, cookie: [r.headers['set-cookie']].flat().map((c) => String(c).split(';')[0]).join('; ') };
    }
    const made = await call('sam', 'POST', '/api/o/member', { first_name: 'ZZTEST', last_name: 'Small', date_of_birth: '1980-01-01', status: 'active' }); expect(made.s, JSON.stringify(made.b)).toBeLessThan(300); member = made.b.id;
  }, 180_000);
  afterAll(async () => { await app?.close(); await db?.pool.end().catch(() => undefined); });

  it('names the device in the audit trail, and the chain still fits with and without one', async () => {
    const [fact] = await db.query<{ device_id: string | null }>(`select f.device_id::text from session_fact f join "session" s on s.id = f.session_id where s.user_id = $1`, [people.sam!.id]); expect(fact!.device_id).toBeTruthy();
    const [row] = await db.query<{ device_id: string }>(`select device_id from audit_log where agency_id = $1 and object = 'member' and record_id = $2 and action = 'create'`, [agencyId, member]); expect(row!.device_id).toBe(fact!.device_id);
    const { audit } = await import('../../src/platform/audit.js'); await audit({ agencyId, userId: null, userName: 'System', action: 'zztest', object: 'member', recordId: member });
    const chain = await import('../../src/platform/audit-chain.js'); await chain.linkNewEntries(); expect(await chain.verifyAuditChain(agencyId)).toMatchObject({ intact: true, broken_at: null });
  });

  it('lets only a supervisor and a safety administrator lift a safety hold', async () => {
    const hold = (who: string, on: boolean, why: string) => call(who, 'PATCH', `/api/o/member/${member}`, { safety_hold: on, safety_hold_reason: why });
    for (const lifter of ['sam', 'sol']) {
      expect((await hold('sam', true, `ZZTEST threat ${lifter}`)).s).toBe(200);
      for (const who of ['ada', 'pat']) { const no = await hold(who, false, `ZZTEST ${who} ${lifter}`); expect(no.s, who).toBeGreaterThanOrEqual(400); }
      const yes = await hold(lifter, false, `ZZTEST over ${lifter}`); expect(yes.s, JSON.stringify(yes.b)).toBe(200);
    }
    const { lockOf } = await import('../../src/platform/staff-roles.js'); for (const key of ['agency_admin', 'privacy_officer', 'care_manager']) expect(lockOf({ key, based_on: null }, 'safety.lift_hold')).toMatch(/safety administrator/); expect(lockOf({ key: 'own', based_on: 'supervisor' }, 'safety.lift_hold')).toBeNull();
  });

  it('opens nobody their own record, or that of a person they act for, whatever their role', async () => {
    const make = async (last: string) => (await call('ada', 'POST', '/api/o/member', { first_name: 'ZZTEST', last_name: last, date_of_birth: '1980-01-01', status: 'active' })).b.id as string; const self = await make('Self'); const child = await make('Child'); const other = await make('Other');
    const contact = (await call('ada', 'POST', '/api/o/member_contact', { member_id: child, first_name: 'ZZTEST', last_name: 'Parent', relationship: 'parent' })).b.id as string; expect(contact).toBeTruthy();
    const [account] = await db.query<{ id: string }>(`insert into portal_account (agency_id, user_id, kind, member_id, created_at) values ($1, $2, 'member', $3, now()) returning id`, [agencyId, people.sam!.id, self]);
    await db.query(`insert into portal_grant (agency_id, member_id, contact_id, account_id, basis, created_by, created_by_name, created_at, updated_at) values ($1, $2, $3, $4, 'parent', $5, 'ZZTEST', now(), now())`, [agencyId, child, contact, account!.id, people.ada!.id]);
    for (const id of [self, child]) { expect((await call('sam', 'GET', `/api/o/member/${id}`)).s).toBe(404); const note = await call('sam', 'POST', '/api/o/allergy', { member_id: id, substance: 'ZZTEST', allergen: 'ZZTEST' }); expect(note.s).toBe(400); expect(JSON.stringify(note.b)).toContain('A colleague has to do this.'); expect((await call('ada', 'GET', `/api/o/member/${id}`)).s).toBe(200); }
    expect((await call('sam', 'GET', `/api/o/member/${other}`)).s).toBe(200);
    const list = await call('sam', 'POST', '/api/o/member/query', {}); const ids = list.b.records.map((r: { id: string }) => r.id); expect(ids).toContain(other); expect(ids).not.toContain(self); expect(ids).not.toContain(child);
  });

  it('changes no contact detail on the member website under a hold, and keeps the preferred name open', async () => {
    const { saveProfile } = await import('../../src/modules/portal/profile.js'); const [m] = await db.query<any>(`select * from o_member where id = $1`, [member]); const view = { lang: 'en', self: true, account: { id: 'x' }, user: { id: 'x' }, agency: { id: agencyId }, member: { ...m, safety_hold: true } } as any;
    for (const input of [{ phone: '8055550123' }, { street: '1 Elm St' }, { emergency: { first_name: 'A', last_name: 'B', relationship: null, phone: '8055550124' } }]) await expect(saveProfile(view, input as any)).rejects.toThrow('Call your care team to change your contact information.');
  });

  it('asks somebody who joins for the password length of that agency', async () => {
    const { passwordProblem } = await import('../../src/auth/passwords.js'); await db.query(`update agency set settings = jsonb_set(coalesce(settings, '{}'), '{security}', coalesce(settings->'security', '{}') || '{"minPasswordLength": 30}') where id = $1`, [agencyId]);
    expect(await passwordProblem(PASS, { name: 'ZZTEST New', email: 'new@example.com', agencyId }, { skipBreachCheck: true })).toMatch(/30/); expect(await passwordProblem(PASS, { name: 'ZZTEST New', email: 'new@example.com' }, { skipBreachCheck: true })).toBeNull();
  });

  it('keeps the number and the receipt of a send by hand, and refuses the document as its own proof', async () => {
    const { createDocumentFromBuffer } = await import('../../src/modules/documents/files.js') as any; const { inAgency } = await import('../../src/db/scope.js'); const { systemCtx } = await import('../../src/modules/workflow/store.js');
    const file = (name: string) => inAgency(agencyId, async () => createDocumentFromBuffer(await systemCtx(agencyId), Buffer.from(`%PDF-1.4 ZZTEST ${name}`), { name, mime: 'application/pdf', kind: 'file' })); const paper = await file('policy.pdf'); const receipt = await file('receipt.pdf');
    const send = (more: object) => act('ada', 'send_document_outside', { document_id: paper.id, recipient: 'ZZTEST County office', route: 'fax', ...more });
    expect((await send({ proof_document_id: paper.id })).s).toBe(400); const ok = await send({ reference: 'FAX-881', proof_document_id: receipt.id }); expect(ok.s, JSON.stringify(ok.b)).toBe(200);
    const [row] = await db.query(`select status, ack_reference, ack_recorded_by, proof_document_id from o_document_send where id = $1`, [ok.b.send_id]); expect(row).toEqual({ status: 'acknowledged', ack_reference: 'FAX-881', ack_recorded_by: people.ada!.id, proof_document_id: receipt.id });
  });
});
