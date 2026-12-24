// Read-only mode (PLAT-146) and outages (NFR-161, NFR-160): nothing is saved while the switch is on, everything can still be read, and what was entered after an
// outage says so with its real time. After a restore no message that may have left is sent again.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const url = process.env.TEST_DATABASE_URL;
/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('read-only mode and outages', () => {
  let app: any; let db: typeof import('../../src/db/client.js'); let sw: typeof import('../../src/modules/platform-console/switches.js'); let agencyId: string; const cookies: Record<string, string> = {};
  const op = { user: { id: 'x', name: 'ZZTEST Operator' }, ip: '' } as any;
  const call = async (role: string, method: string, path: string, body?: unknown) => { const r = await app.inject({ method, url: path, headers: { cookie: cookies[role], 'x-agency-id': agencyId, ...(body === undefined ? {} : { 'content-type': 'application/json' }) }, payload: body === undefined ? undefined : JSON.stringify(body) }); let b: any = null; try { b = r.json(); } catch { /* a file */ } return { status: r.statusCode as number, body: b }; };
  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' }); delete process.env.READ_ONLY;
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); await (await import('../../src/db/migrate.js')).runMigrations(); app = await (await import('../../src/app.js')).buildApp({ logger: false }); await (await import('../../src/platform/ddl.js')).syncObjectTables(); sw = await import('../../src/modules/platform-console/switches.js');
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const slug = `zztest-ro-${Date.now()}`; const agency = await createAgency({ name: 'ZZTEST Read Only Agency', slug, timezone: 'America/Los_Angeles' }); agencyId = agency.id; let i = 0;
    for (const role of ['agency_admin', 'privacy_officer', 'care_manager']) { const email = `${role.replace(/_/g, '')}@${slug}.test`; await addUserToAgency({ agencyId, roleId: agency.roles[role]!, name: `ZZTEST ${role}`, email, password: 'violet-Harbor-lamp-1!' }); const r = await app.inject({ method: 'POST', url: '/api/auth/sign-in/email', headers: { 'content-type': 'application/json', origin: 'http://localhost:3100', 'x-forwarded-for': `203.0.113.${(i += 1)}` }, payload: JSON.stringify({ email, password: 'violet-Harbor-lamp-1!' }) }); cookies[role] = ([] as string[]).concat(r.headers['set-cookie']).map((c: string) => c.split(';')[0]).join('; '); }
  }, 120_000);
  afterAll(async () => { delete process.env.READ_ONLY; sw?.forgetSwitches(); await db?.query(`delete from pc_switch where agency_id = $1`, [agencyId]).catch(() => undefined); await app?.close(); await db?.pool.end().catch(() => undefined); });

  it('lets no route that changes something through, by the list of what every route does', async () => {
    const { looksOnly } = await import('../../src/modules/platform-console/read-only.js'); await import('../../src/modules/assistant/catalog/index.js'); const { routeActions } = await import('../../src/modules/assistant/catalog.js');
    const through: string[] = []; for (const r of routeActions) if (r.method !== 'GET' && r.effect !== 'read' && await looksOnly({ method: r.method, routeOptions: { url: r.path }, params: {} } as any)) through.push(`${r.method} ${r.path}`);
    expect(through.sort()).toMatchInlineSnapshot(`
      [
        "PATCH /api/me/preferences",
        "PATCH /api/me/profile",
        "POST /api/documents/verify",
        "POST /api/me/devices/:id/remove",
        "POST /api/me/sessions/:id/revoke",
        "POST /api/messaging/threads/:id/read",
        "POST /api/notifications/read",
        "POST /api/visits/:id/fallback",
        "POST /api/visits/:id/lock",
        "POST /api/visits/:id/modality",
        "POST /api/visits/for-event",
      ]
    `);
  });

  it('stops every change and answers every question', async () => {
    const made = await call('agency_admin', 'POST', '/api/o/member', { first_name: 'ZZTEST', last_name: 'Reader', date_of_birth: '1980-02-02' }); expect(made.status).toBeLessThan(300); const id = made.body.id ?? made.body.record?.id; expect(id).toBeTruthy();
    await sw.setSwitch(op, 'read_only', { agencyId, on: true, reason: 'ZZTEST restore check' });
    for (const [method, path, body] of [['POST', '/api/o/member', { first_name: 'ZZTEST', last_name: 'Late' }], ['PATCH', `/api/o/member/${id}`, { first_name: 'ZZTESTB' }], ['DELETE', `/api/o/member/${id}`, undefined], ['POST', '/api/actions/save_outage', { started_at: '2026-01-02T10:00:00Z', cause: 'power' }], ['PUT', '/api/compliance/settings', {}]] as const) { const r = await call('agency_admin', method, path, body); expect([path, r.status, r.body?.code]).toEqual([path, 403, 'switched_off']); }
    expect((await call('agency_admin', 'GET', `/api/o/member/${id}`)).status).toBe(200); expect((await call('agency_admin', 'POST', '/api/o/member/query', {})).body.total).toBe(1); expect((await call('privacy_officer', 'POST', '/api/actions/list_outages', {})).status).toBe(200);
    const meta = (await call('agency_admin', 'GET', '/api/meta')).body.permissions as string[]; expect(meta).toContain('member.view'); expect(meta).toContain('member.export'); expect(meta).not.toContain('member.edit');
    expect((await call('agency_admin', 'GET', '/api/live')).body?.service?.read_only).toBe(true);
    await sw.setSwitch(op, 'read_only', { agencyId, on: false, reason: 'ZZTEST checked' }); expect((await call('agency_admin', 'PATCH', `/api/o/member/${id}`, { first_name: 'ZZTESTC' })).status).toBeLessThan(300);
  });

  it('names what was entered after an outage, with its real time, and nothing else', async () => {
    const [m] = await db.query<{ id: string }>(`select id from o_member where agency_id = $1`, [agencyId]); const { outageOf, WHEN } = await import('../../src/modules/compliance/outages.js'); const { getObject } = await import('../../src/platform/registry.js'); for (const key of Object.keys(WHEN)) { expect([key, Boolean(getObject(key))]).toEqual([key, true]); expect(await outageOf(agencyId, key, agencyId)).toBeNull(); } const hour = 3600_000; const at = (h: number) => new Date(Date.now() - h * hour).toISOString();
    const add = async (h: number) => { const r = await call('agency_admin', 'POST', '/api/o/outreach_attempt', { member_id: m!.id, attempted_at: at(h), method: 'phone', outcome: 'no_answer' }); expect([r.status < 300, r.body?.message ?? null, r.body?.fields ?? null]).toEqual([true, null, null]); return r.body.id ?? r.body.record?.id; };
    const during = await add(4); const before = await add(20); expect(during && before).toBeTruthy();
    expect((await call('care_manager', 'POST', '/api/actions/save_outage', { started_at: at(5), ended_at: at(3), cause: 'system' })).status).toBe(403);
    const saved = await call('privacy_officer', 'POST', '/api/actions/save_outage', { started_at: at(5), ended_at: at(3), cause: 'system' }); expect(saved.status).toBe(200); expect((await call('privacy_officer', 'POST', '/api/actions/save_outage', { started_at: at(4), ended_at: at(2), cause: 'power' })).status).toBe(409);
    expect(await outageOf(agencyId, 'outreach_attempt', during)).not.toBeNull(); expect(await outageOf(agencyId, 'outreach_attempt', before)).toBeNull();
    const out = saved.body.result ?? saved.body; const shown = (await call('privacy_officer', 'POST', '/api/actions/show_outage', { id: out.id })).body; expect([shown.code ?? null, shown.message ?? null]).toEqual([null, null]); const entered = (shown.result ?? shown).entered; expect(entered.map((g: any) => [g.object, g.count])).toEqual([['outreach_attempt', 1]]);
    expect((await call('care_manager', 'GET', '/api/meta')).body.outages).toHaveLength(1);
  });

  it('emails the incident contacts of the agency without a name of anybody', async () => {
    await db.query(`update agency set settings = jsonb_set(coalesce(settings, '{}'), '{compliance}', coalesce(settings->'compliance', '{}') || $2::jsonb) where id = $1`, [agencyId, JSON.stringify({ incident_contacts: [{ role: 'IT', name: 'ZZTEST Contact', phone: '8055550100', email: 'it@zztest.example.test' }, { role: 'Lead', name: 'ZZTEST Two', phone: '8055550101' }] })]);
    const { inAgency } = await import('../../src/db/scope.js'); const { tellContacts } = await import('../../src/modules/compliance/outages.js');
    expect(await inAgency(agencyId, () => tellContacts(agencyId, 'SupportSync: planned maintenance', 'Tonight from 10 to 11 PM.'))).toBe(1); const rows = await db.query<{ to_address: string; status: string }>(`select coalesce(to_address, "to") as to_address, status from outbox_message where agency_id = $1 and kind = 'service_notice'`, [agencyId]); expect(rows.map((r) => r.to_address)).toEqual(['it@zztest.example.test']);
  });

  it('starts read-only by the server’s own setting, and stops what may have left before the restore', async () => {
    const { afterRestore } = await import('../../src/scripts/after-restore.js'); expect((await afterRestore(true))[0]).toContain('READ_ONLY=on'); process.env.READ_ONLY = 'on'; sw.forgetSwitches();
    expect((await call('agency_admin', 'POST', '/api/o/member', { first_name: 'ZZTEST', last_name: 'Never' })).body?.code).toBe('switched_off');
    await db.query(`insert into outbox_message (agency_id, channel, "to", to_address, body, status, scheduled_at, kind) values ($1,'email','a@zztest.example.test','a@zztest.example.test','ZZTEST later','queued', now() + interval '3 days', 'zz_later')`, [agencyId]); await afterRestore(true);
    const rows = await db.query<{ kind: string; status: string }>(`select kind, status from outbox_message where agency_id = $1 and kind in ('service_notice', 'zz_later') order by kind`, [agencyId]); expect(rows).toEqual([{ kind: 'service_notice', status: 'failed' }, { kind: 'zz_later', status: 'queued' }]); expect((await call('agency_admin', 'GET', '/api/meta')).status).toBe(401);
  });
});
