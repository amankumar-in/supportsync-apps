// Roles, risks and cover for Operators, on a real database: who may change them, that a role never gives permissions by itself, and that cover gives none either.
// Every person and agency is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const url = process.env.TEST_DATABASE_URL;
/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('roles and cover', () => {
  let app: any; let db: typeof import('../../src/db/client.js'); let today: string; let was: string | undefined; let one = ''; let two = ''; let madeCompany = false; let n = 0;
  const tag = Date.now(); const PASS = 'violet-Harbor-lamp-1!'; const who: Record<string, { id: string; email: string; cookie: string }> = {};
  const plus = (d: string, k: number) => new Date(Date.parse(`${d}T12:00:00Z`) + k * 864e5).toISOString().slice(0, 10); const ago = (hours: number) => new Date(Date.now() - hours * 3600_000);
  const call = async (as: string, method: string, path: string, payload?: any) => { const r = await app.inject({ method, url: path, headers: { cookie: who[as]?.cookie ?? '' }, ...(payload === undefined ? {} : { payload }) }); return { status: r.statusCode as number, body: String(r.headers['content-type']).includes('json') ? r.json() : null, said: r.body as string }; };
  const PEOPLE: Array<[string, string, 'admin' | 'operator', string[], boolean]> = [['owner', 'Olive Owner', 'admin', [], false], ['manager', 'Max Manager', 'operator', ['operators.manage'], false], ['ana', 'Ana Away', 'operator', ['readiness.manage', 'golive.approve', 'operations.manage'], false], ['cal', 'Cal Cover', 'operator', ['readiness.manage'], false], ['limited', 'Lia Limited', 'operator', ['operators.manage'], true]];

  beforeAll(async () => {
    was = process.env.OPERATOR_TWO_STEP; for (const k of ['TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'ZEPTOMAIL_TOKEN', 'ZEPTOMAIL_API_URL', 'MAIL_FROM', 'CONSOLE_HOST']) delete process.env[k];
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true', OPERATOR_TWO_STEP: 'off' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); await (await import('../../src/db/migrate.js')).runMigrations(); app = await (await import('../../src/app.js')).buildApp({ logger: false }); await (await import('../../src/platform/ddl.js')).syncObjectTables();
    today = (await import('../../src/lib/agency-date.js')).dayIn('America/Los_Angeles'); const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js');
    const a = await createAgency({ name: `ZZTEST One ${tag}`, slug: `zztest-team-one-${tag}`, timezone: 'America/Los_Angeles' }); const b = await createAgency({ name: `ZZTEST Two ${tag}`, slug: `zztest-team-two-${tag}`, timezone: 'America/Los_Angeles' }); one = a.id; two = b.id;
    for (const [key, name, role, keys, scoped] of PEOPLE) {
      const email = `${key}@team${tag}.test`; const id = await addUserToAgency({ agencyId: a.id, roleId: a.roles.agency_admin!, name, email, password: PASS }); await db.query(`insert into platform_admin (user_id, role) values ($1, $2)`, [id, role]);
      await db.query(`insert into pc_operator (user_id, keys, scope_agency_id, trained_on, confidentiality_on) values ($1, $2, $3, $4, $4) on conflict (user_id) do update set keys = excluded.keys`, [id, keys, scoped ? a.id : null, today]);
      const r = await app.inject({ method: 'POST', url: '/api/auth/sign-in/email', headers: { 'x-forwarded-for': `10.42.0.${++n}` }, payload: { email, password: PASS } }); who[key] = { id, email, cookie: [r.headers['set-cookie']].flat().map((c) => String(c).split(';')[0]).join('; ') };
    }
  }, 180_000);
  afterAll(async () => {
    if (was === undefined) delete process.env.OPERATOR_TWO_STEP; else process.env.OPERATOR_TWO_STEP = was; const ids = Object.values(who).map((w) => w.id);
    for (const t of ['pc_operator_away', 'pc_operator_role_of']) await db?.query(`delete from ${t} where user_id = any($1::text[])`, [ids]).catch(() => undefined); await db?.query(`delete from pc_operator_risk; `).catch(() => undefined); await db?.query(`delete from pc_operator_role where name like 'ZZTEST%'`).catch(() => undefined);
    await db?.query(`delete from ob_project where agency_id = any($1::uuid[])`, [[one, two]]).catch(() => undefined);
    for (const t of ['pc_today', 'pc_operator', 'platform_admin']) await db?.query(`delete from ${t} where user_id = any($1::text[])`, [ids]).catch(() => undefined);
    if (madeCompany) await db.query(`update agency set settings = settings #- '{platform,company}' where id = $1`, [one]).catch(() => undefined); await app?.close(); await db?.pool.end().catch(() => undefined);
  });
  const ROOT = '/api/console/team'; const page = async (as = 'owner') => (await call(as, 'GET', ROOT)).body; const op = async (key: string) => (await page()).operators.find((p: any) => p.user_id === who[key]!.id); const away = (o: Record<string, unknown>) => ({ user_id: who.ana!.id, cover_id: who.cal!.id, from_on: today, to_on: plus(today, 5), ...o });
  const project = async (agency: string, owner: string, due: string) => { const [p] = await db.query<{ id: string }>(`insert into ob_project (agency_id, status, started_on, owner_id, token, created_at) values ($1, 'active', $2, $3, $4, now()) returning id`, [agency, today, owner, `zztest-token-${agency}`]); await db.query(`insert into ob_task (project_id, stage, stage_position, position, title, side, due_on, status, updated_at) values ($1, 'Start', 1, 1, 'ZZTEST load the list', 'supportsync', $2, 'not_started', now())`, [p!.id, due]); };

  it('refuses an Operator of one agency on every route, and changes to roles without the permission', async () => {
    const manage: Array<[string, string, any?]> = [['POST', `${ROOT}/roles`, { name: 'ZZTEST x', keys: [] }], ['PUT', `${ROOT}/roles/own_x`, { name: 'ZZTEST x', keys: [] }], ['DELETE', `${ROOT}/roles/own_x`], ['PUT', `${ROOT}/operators/${who.cal!.id}/role`, { role: null }], ['POST', `${ROOT}/risks/accept`, { key: 'x', reason: 'x' }]]; const all = [...manage, ['GET', ROOT], ['POST', `${ROOT}/away`, away({})], ['DELETE', `${ROOT}/away/00000000-0000-0000-0000-000000000000`]] as typeof manage;
    for (const [m, p, b] of all) { const r = await call('limited', m, p, b); expect(r.status, p).toBe(403); expect(r.said).toContain('limited to one agency'); expect((await call('nobody', m, p, b)).status).toBe(401); } for (const [m, p, b] of manage) { const r = await call('cal', m, p, b); expect(r.status, p).toBe(403); expect(r.said).toContain('does not have this permission'); }
    expect(await page('cal')).toMatchObject({ manage: false, operators: [], roles: [], risks: [], keys: {} }); expect((await call('cal', 'POST', `${ROOT}/away`, away({}))).status).toBe(403);
  });

  it('has ready-made roles of known permissions, in which nobody prepares and approves the same thing', async () => {
    const { roles, keys } = await page(); expect(roles.filter((r: any) => !r.own).map((r: any) => r.name)).toEqual(['Owner', 'Onboarding', 'Support', 'Content editor', 'Content approver', 'Compliance', 'Finance', 'Engineer', 'Read only', 'Sales', 'Sales manager']); expect(roles.every((r: any) => r.keys.every((k: string) => k in keys))).toBe(true);
    for (const r of roles.filter((x: any) => !x.admin && !x.own)) for (const [a, b] of [['forms.map', 'forms.approve'], ['readiness.manage', 'golive.approve'], ['golive.approve', 'production.switch']]) expect(r.keys.includes(a) && r.keys.includes(b), r.name).toBe(false); expect((await call('owner', 'PUT', `${ROOT}/roles/support`, { name: 'ZZTEST', keys: [] })).status).toBe(400); expect((await call('owner', 'DELETE', `${ROOT}/roles/support`)).status).toBe(400);
  });

  it('adds, changes and removes an own role without touching anybody’s permissions', async () => {
    expect((await call('manager', 'POST', `${ROOT}/roles`, { name: 'support', keys: [] })).said).toContain('A role has this name'); expect((await call('manager', 'POST', `${ROOT}/roles`, { name: 'ZZTEST a', keys: ['no.such'] })).status).toBe(400); const twice = await Promise.all([1, 2].map(() => call('manager', 'POST', `${ROOT}/roles`, { name: 'ZZTEST Reviewer', keys: ['readiness.manage'] }))); expect(twice.map((r) => r.status).sort()).toEqual([201, 400]); const key = twice.find((r) => r.status === 201)!.body.key;
    expect((await call('manager', 'PUT', `${ROOT}/operators/${who.cal!.id}/role`, { role: key })).status).toBe(200); expect(await op('cal')).toMatchObject({ role: 'ZZTEST Reviewer', differs: null }); expect((await call('manager', 'DELETE', `${ROOT}/roles/${key}`)).status).toBe(409);
    expect((await call('manager', 'PUT', `${ROOT}/roles/${key}`, { name: 'ZZTEST Reviewer', keys: ['readiness.manage', 'audit.view'] })).status).toBe(200); expect((await db.query<{ keys: string[] }>(`select keys from pc_operator where user_id = $1`, [who.cal!.id]))[0]!.keys).toEqual(['readiness.manage']); expect((await op('cal')).differs).toEqual({ more: [], less: ['Read and export the console audit trail'] });
    expect((await call('manager', 'PUT', `${ROOT}/operators/${who.cal!.id}/role`, { role: 'gone' })).status).toBe(400); expect((await call('manager', 'PUT', `${ROOT}/operators/${who.manager!.id}/role`, { role: key })).status).toBe(400); expect((await call('manager', 'PUT', `${ROOT}/operators/${who.owner!.id}/role`, { role: key })).status).toBe(403);
    expect((await call('manager', 'PUT', `${ROOT}/operators/${who.cal!.id}/role`, { role: null })).status).toBe(200); expect((await call('manager', 'DELETE', `${ROOT}/roles/${key}`)).status).toBe(200); expect((await op('cal')).role).toBeNull();
  });

  it('names risky access on the page and on Today, and lets it wait only with a reason', async () => {
    const risk = async (start: string) => (await page()).risks.find((r: any) => r.key.startsWith(start)); expect(await risk(`pair:${who.ana!.id}:readiness.manage+golive.approve`)).toMatchObject({ title: 'Ana Away prepares go-live and approves it', tone: 'warn', accepted: null }); expect((await page()).risks.some((r: any) => r.key.startsWith(`pair:${who.owner!.id}`))).toBe(false);
    expect((await risk(`only:${who.owner!.id}`)).why).toContain('packages'); expect(await risk(`idle:${who.cal!.id}`)).toBeUndefined();
    await db.query(`update pc_operator set created_at = $2 where user_id = $1`, [who.limited!.id, ago(24 * 100)]); await db.query(`delete from auth_event where user_id = $1`, [who.limited!.id]); await db.query(`delete from session_activity where session_id in (select id from session where user_id = $1)`, [who.limited!.id]); expect(await risk(`idle:${who.limited!.id}`)).toMatchObject({ why: expect.stringContaining('never used') });
    const { key } = await risk(`pair:${who.ana!.id}`); const items = async () => (await call('manager', 'GET', '/api/console/today')).body.items.map((i: any) => i.key); expect(await items()).toContain(`risk:${key}`); expect((await call('manager', 'POST', `${ROOT}/risks/accept`, { key, reason: ' ' })).status).toBe(400); expect((await call('manager', 'POST', `${ROOT}/risks/accept`, { key: 'pair:gone', reason: 'x' })).status).toBe(409); expect((await call('manager', 'POST', `${ROOT}/risks/accept`, { key, reason: 'ZZTEST small team' })).status).toBe(200); expect(await items()).not.toContain(`risk:${key}`);
    await db.query(`update pc_operator_risk set until_on = $2 where key = $1`, [key, plus(today, -1)]); expect(await items()).toContain(`risk:${key}`);
  });

  it('lets nobody accept a risk about their own account', async () => {
    const [r] = (await page()).risks.filter((x: any) => x.user_id === who.owner!.id); expect(r.tone).toBe('warn'); const own = await call('owner', 'POST', `${ROOT}/risks/accept`, { key: r.key, reason: 'ZZTEST mine' }); expect(own.status).toBe(403); expect(own.said).toContain('Somebody else has to accept'); expect((await page()).risks.find((x: any) => x.key === r.key).accepted).toBeNull(); expect((await call('manager', 'POST', `${ROOT}/risks/accept`, { key: r.key, reason: 'ZZTEST small team' })).status).toBe(200);
  });

  it('gives cover the items and no permission', async () => {
    await project(one, who.ana!.id, plus(today, -2)); const find = async (as: string) => (await call(as, 'GET', '/api/console/today')).body.items.find((i: any) => i.key.startsWith(`onboarding:${one}`)); expect(await find('cal')).toMatchObject({ mine: false, owner: 'Ana Away', group: 'now', tone: 'bad' }); expect(await find('ana')).toMatchObject({ mine: true });
    for (const [bad, why] of [[{ cover_id: who.ana!.id }, 'somebody else'], [{ to_on: plus(today, -1), from_on: plus(today, -3) }, 'has passed'], [{ from_on: plus(today, 6) }, 'before the first'], [{ to_on: plus(today, 500) }, 'one year'], [{ cover_id: who.limited!.id }, 'Choose an Operator'], [{ from_on: 'soon' }, 'date']] as const) { const r = await call('owner', 'POST', `${ROOT}/away`, away(bad)); expect(r.status, why).toBe(400); expect(r.said).toContain(why); }
    const twice = await Promise.all([1, 2].map(() => call('ana', 'POST', `${ROOT}/away`, away({})))); expect(twice.map((r) => r.status).sort()).toEqual([201, 409]); const [w] = (await page('cal')).away; expect(w).toMatchObject({ name: 'Ana Away', cover: 'Cal Cover', now: true, may: false }); expect(w.lacks).toHaveLength(2);
    expect(await find('cal')).toMatchObject({ mine: true }); expect((await call('cal', 'GET', '/api/console/today')).body.covers).toEqual([{ id: who.ana!.id, name: 'Ana Away', until: plus(today, 5), lacks: w.lacks }]); expect((await call('cal', 'GET', '/api/console/me')).body.keys).toEqual(['readiness.manage']); expect((await call('cal', 'GET', '/api/console/upkeep')).status).toBe(403);
    // Whoever covers cannot leave at the same time, and nobody who is away covers.
    expect((await call('cal', 'POST', `${ROOT}/away`, { user_id: who.cal!.id, cover_id: who.manager!.id, from_on: today, to_on: today })).said).toContain('covers for Ana Away'); expect((await call('manager', 'POST', `${ROOT}/away`, { user_id: who.manager!.id, cover_id: who.ana!.id, from_on: today, to_on: today })).said).toContain('Ana Away is away');
    expect((await call('cal', 'DELETE', `${ROOT}/away/${w.id}`)).status).toBe(403); expect((await call('ana', 'DELETE', `${ROOT}/away/${w.id}`)).status).toBe(200); expect((await call('ana', 'DELETE', `${ROOT}/away/${w.id}`)).status).toBe(404); expect(await find('cal')).toMatchObject({ mine: false });
  });
  it('starts cover on its first day', async () => { expect((await call('owner', 'POST', `${ROOT}/away`, away({ from_on: plus(today, 1) }))).status).toBe(201); expect((await call('cal', 'GET', '/api/console/today')).body.covers).toEqual([]); });
});
