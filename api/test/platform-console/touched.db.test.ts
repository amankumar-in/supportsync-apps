// A change that reaches an agency with real records needs the agency's written request, also when no agency is in the address: releases, starter sets, hand-outs and approvals.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const url = process.env.TEST_DATABASE_URL;
/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('which agencies a change reaches', () => {
  let db: typeof import('../../src/db/client.js'); let touchedBy: typeof import('../../src/modules/platform-console/work/touched.js').touchedBy; let app: any; const tag = Date.now(); let real = ''; let demo = ''; let pack = ''; let cookie = ''; let user = ''; const was = process.env.OPERATOR_TWO_STEP; const PASS = 'violet-Harbor-lamp-1!';
  const ids = async (route: string, p: Record<string, string>, body: unknown = {}) => (await touchedBy(route, p, body))?.map((a) => a.id).sort() ?? null;
  const approval = async (kind: string, payload: unknown) => (await db.query<{ id: string }>(`insert into pc_approval (kind, title, summary, payload, asked_by, asked_by_name, asked_at) values ($1,'ZZTEST','ZZTEST',$2,'zz','ZZTEST',now()) returning id`, [kind, JSON.stringify(payload)]))[0]!.id;
  beforeAll(async () => {
    for (const k of ['TWILIO_ACCOUNT_SID', 'ZEPTOMAIL_TOKEN', 'MAIL_FROM', 'CONSOLE_HOST']) delete process.env[k];
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true', OPERATOR_TWO_STEP: 'off' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); await (await import('../../src/db/migrate.js')).runMigrations(); app = await (await import('../../src/app.js')).buildApp({ logger: false }); await (await import('../../src/platform/ddl.js')).syncObjectTables(); ({ touchedBy } = await import('../../src/modules/platform-console/work/touched.js'));
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const x = await createAgency({ name: `ZZTEST Touched real ${tag}`, slug: `zztest-touched-r-${tag}`, timezone: 'America/Los_Angeles' }); real = x.id; demo = (await createAgency({ name: `ZZTEST Touched demo ${tag}`, slug: `zztest-touched-d-${tag}`, timezone: 'America/Los_Angeles' })).id;
    const email = `owner@touched${tag}.test`; user = await addUserToAgency({ agencyId: demo, roleId: (await db.query<{ id: string }>(`select id from role where agency_id = $1 limit 1`, [demo]))[0]!.id, name: 'Zoperator', email, password: PASS }); await db.query(`insert into platform_admin (user_id, role) values ($1, 'admin')`, [user]);
    await db.query(`insert into pc_operator (user_id, keys) values ($1, '{}') on conflict (user_id) do nothing`, [user]); const r = await app.inject({ method: 'POST', url: '/api/auth/sign-in/email', payload: { email, password: PASS } }); cookie = [r.headers['set-cookie']].flat().map((c: unknown) => String(c).split(';')[0]).join('; '); await db.query(`update "user" set two_factor_enabled = true where id = $1`, [user]); await db.query(`delete from session_fact where user_id = $1`, [user]);
    await db.query(`update agency set settings = jsonb_set(coalesce(settings, '{}'), '{platform}', '{"kind":"production"}') where id = $1`, [real]);
    pack = (await db.query<{ id: string }>(`insert into pc_pack (key, name, kind, created_at, updated_at) values ($1, 'ZZTEST pack', 'custom', now(), now()) returning id`, [`zztest-touched-${tag}`]))[0]!.id;
  }, 180_000);
  afterAll(async () => {
    await db?.query(`delete from pc_approval where title = 'ZZTEST'`).catch(() => undefined); await db?.query(`delete from pc_pack where id = $1`, [pack]).catch(() => undefined); for (const t of ['pc_operator', 'platform_admin']) await db?.query(`delete from ${t} where user_id = $1`, [user]).catch(() => undefined); await db?.query(`update agency set settings = settings - 'platform' where id = $1`, [real]).catch(() => undefined);
    if (was === undefined) delete process.env.OPERATOR_TWO_STEP; else process.env.OPERATOR_TWO_STEP = was; await app?.close(); await db?.pool.end().catch(() => undefined);
  });
  it('finds them for starter sets, hand-outs and each kind of approval, and leaves other routes alone', async () => {
    expect(await ids('/api/console/starter-sets/:key/install', { key: 'x' }, { agencyId: real })).toEqual([real]); expect(await ids('/api/console/plan-profiles/:key/handout', { key: 'P06' }, { agencies: [{ id: real, token: 'x' }, { id: demo, token: 'y' }] })).toEqual([real, demo].sort());
    expect(await ids('/api/console/approvals/:id/approve', { id: await approval('plan_profile_handout', { agencies: [{ id: real, token: 'x' }] }) })).toEqual([real]); expect(await ids('/api/console/approvals/:id/approve', { id: await approval('answer', { id: 'x' }) })).toEqual([]); expect(await ids('/api/console/upkeep/:id', { id: 'x' })).toBeNull();
    const [r] = await db.query<{ id: string }>(`insert into pc_pack_release (pack_id, version, ring, state, asked_by, asked_by_name, asked_at) values ($1, 999, 'everyone', 'done', 'zz', 'ZZTEST', now()) returning id`, [pack]); await db.query(`insert into pc_pack_release_agency (release_id, agency_id) values ($1, $2)`, [r!.id, real]);
    for (const route of ['again', 'take-back']) expect(await ids(`/api/console/pack-releases/:id/${route}`, { id: r!.id }), route).toEqual([real]); expect(await ids('/api/console/approvals/:id/approve', { id: await approval('pack_release', { id: r!.id }) })).toEqual([real]); await db.query(`delete from pc_pack_release where id = $1`, [r!.id]);
  });
  it('finds them also by the key of a pack, by an ID in capitals, and at every agency that a sign-out ends work at', async () => {
    const [v] = await db.query<{ id: string }>(`insert into pc_pack_version (pack_id, version, content, hash, created_at) values ($1, 1, '{}', 'zz', now()) returning id`, [pack]); await db.query(`insert into pc_pack_install (pack_id, version_id, version, agency_id) values ($1, $2, 1, $3)`, [pack, v!.id, real]);
    for (const id of [pack, `zztest-touched-${tag}`]) expect(await ids('/api/console/packs/:id/releases', { id }, { version: 1, ring: 'everyone' }), id).toEqual([real]);
    const [r] = await db.query<{ id: string }>(`insert into pc_pack_release (pack_id, version, ring, state, asked_by, asked_by_name, asked_at) values ($1, 998, 'everyone', 'done', 'zz', 'ZZTEST', now()) returning id`, [pack]); await db.query(`insert into pc_pack_release_agency (release_id, agency_id) values ($1, $2)`, [r!.id, real]); expect(await ids('/api/console/pack-releases/:id/take-back', { id: r!.id.toUpperCase() })).toEqual([real]);
    const [role] = await db.query<{ id: string }>(`select id from role where agency_id = $1 limit 1`, [real]); await db.query(`insert into membership (agency_id, user_id, role_id, status) values ($1, $2, $3, 'active')`, [real, user, role!.id]); expect(await ids('/api/console/agencies/:id/people/:user/sign-out', { id: demo, user })).toEqual([real, demo].sort());
    const post = (path: string) => app.inject({ method: 'POST', url: path, headers: { cookie }, payload: { reason: 'ZZTEST reason', version: 1, ring: 'everyone' } });
    for (const path of [`/api/console/packs/zztest-touched-${tag}/releases`, `/api/console/pack-releases/${r!.id.toUpperCase()}/take-back`, `/api/console/agencies/${demo}/people/${user}/sign-out`, `/api/console/agencies/${real.toUpperCase()}/people/${user}/sign-out`]) expect((await post(path)).json().code, path).toMatch(/^(reference_needed|papers_missing)$/);
    await db.query(`delete from membership where agency_id = $1 and user_id = $2`, [real, user]); await db.query(`delete from pc_pack_install where pack_id = $1`, [pack]); await db.query(`delete from pc_pack_release where id = $1`, [r!.id]);
  });
  it('stops the change at a real agency, and lets it on at a demo agency', async () => {
    const post = (path: string, payload: unknown) => app.inject({ method: 'POST', url: path, headers: { cookie }, payload });
    const at = await post('/api/console/starter-sets/every-agency/install', { agencyId: real }); expect(at.statusCode, at.body).toBe(403); expect(at.json().code).toMatch(/^(reference_needed|papers_missing)$/); expect((await db.query(`select 1 from pc_pack_install where agency_id = $1`, [real])).length).toBe(0);
    const said = (await post('/api/console/starter-sets/every-agency/install', { agencyId: demo })).json(); expect(said.code).toBe('confirm_identity');
  });
});
