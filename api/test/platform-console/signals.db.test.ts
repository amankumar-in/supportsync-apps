// Agency signals, on a real database: each of the six signs appears with its limit and goes when its cause is gone, small numbers about members stay hidden, practice agencies are
// left out, and what an Operator does with a sign is kept. Every agency and person is fictional.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const url = process.env.TEST_DATABASE_URL;
/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('agency signals', () => {
  let app: any; let db: typeof import('../../src/db/client.js'); let sig: typeof import('../../src/modules/platform-console/work/signals.js'); let across: any; let was: string | undefined; let n = 0; const tag = Date.now(); const PASS = 'violet-Harbor-lamp-1!'; const who: Record<string, { id: string; email: string; cookie: string }> = {}; let a: any; let b: any; let demo: any; let member = ''; const ROOT = '/api/console/signals';
  const call = async (as: string, method: string, path: string, payload?: any) => { const r = await app.inject({ method, url: path, headers: { cookie: who[as]!.cookie }, ...(payload === undefined ? {} : { payload }) }); return { status: r.statusCode as number, body: String(r.headers['content-type']).includes('json') ? r.json() : null, said: r.body as string }; };
  const run = (only?: any) => across('jobs', () => sig.evaluateSignals(only)); const of = async (id: string) => (await call('owner', 'GET', `/api/console/agencies/${id}/signals`)).body.signals as any[]; const one = async (key: string, id = a.id) => (await of(id)).find((s) => s.key === key);
  const kind = (id: string, k: string) => db.query(`update agency set settings = jsonb_set(coalesce(settings, '{}'), '{platform}', coalesce(settings->'platform', '{}') || jsonb_build_object('kind', $2::text)) where id = $1`, [id, k]);
  const today = async (as: string) => { const { waitingFor } = await import('../../src/modules/platform-console/work/waiting.js'); const [p] = await db.query<any>(`select p.role, o.keys, o.scope_agency_id from platform_admin p left join pc_operator o on o.user_id = p.user_id where p.user_id = $1`, [who[as]!.id]); const o: any = { user: { id: who[as]!.id, name: as }, role: p.role, keys: p.keys, scopeAgencyId: p.scope_agency_id, can: (k: string) => p.role === 'admin' || p.keys.includes(k) }; return ((await across('console', () => waitingFor(o))) as any).items.filter((i: any) => i.key.startsWith('signal:')); };

  beforeAll(async () => {
    was = process.env.OPERATOR_TWO_STEP; for (const k of ['TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'ZEPTOMAIL_TOKEN', 'ZEPTOMAIL_API_URL', 'MAIL_FROM', 'CONSOLE_HOST']) delete process.env[k];
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true', OPERATOR_TWO_STEP: 'off' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); await (await import('../../src/db/migrate.js')).runMigrations(); app = await (await import('../../src/app.js')).buildApp({ logger: false }); await (await import('../../src/platform/ddl.js')).syncObjectTables(); sig = await import('../../src/modules/platform-console/work/signals.js'); across = (await import('../../src/db/scope.js')).across;
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const make = (k: string) => createAgency({ name: `ZZTEST Signals ${k} ${tag}`, slug: `zztest-signals-${k}-${tag}`, timezone: 'America/Los_Angeles' }) as any; a = await make('a'); b = await make('b'); demo = await make('demo');
    for (const [key, role, keys, scope] of [['owner', 'admin', [], null], ['ann', 'operator', ['tenants.manage'], null], ['limited', 'operator', ['tenants.manage', 'operations.manage'], b.id], ['none', 'operator', ['audit.view'], null]] as const) {
      const email = `${key}@signals${tag}.test`; const id = await addUserToAgency({ agencyId: demo.id, roleId: demo.roles.agency_admin!, name: `Zoperator ${key}`, email, password: PASS }); await db.query(`insert into platform_admin (user_id, role) values ($1, $2)`, [id, role]);
      await db.query(`insert into pc_operator (user_id, keys, scope_agency_id) values ($1, $2, $3) on conflict (user_id) do update set keys = excluded.keys, scope_agency_id = excluded.scope_agency_id`, [id, keys, scope]);
      const r = await app.inject({ method: 'POST', url: '/api/auth/sign-in/email', headers: { 'x-forwarded-for': `10.10.0.${++n}` }, payload: { email, password: PASS } }); who[key] = { id, email, cookie: [r.headers['set-cookie']].flat().map((c) => String(c).split(';')[0]).join('; ') }; await db.query(`update "user" set two_factor_enabled = true where id = $1`, [id]); await db.query(`delete from session_fact where user_id = $1`, [id]);
    }
    for (const x of [a, b, demo]) await addUserToAgency({ agencyId: x.id, roleId: x.roles.agency_admin!, name: 'Zadmin', email: `admin-${x.id.slice(0, 6)}@signals${tag}.test`, password: PASS }); await kind(a.id, 'production'); await kind(b.id, 'production'); await db.query(`update agency set created_at = now() - interval '40 days' where id = any($1::uuid[])`, [[a.id, demo.id]]);
    member = (await db.query<{ id: string }>(`insert into o_member (agency_id, first_name, last_name) values ($1, 'Zsecretname', 'Zlast${tag}') returning id`, [a.id]))[0]!.id; for (const t of ['pc_signal_rule', 'pc_signal_run', 'pc_agency_signal']) await db.query(`delete from ${t}`);
  }, 180_000);
  afterAll(async () => {
    if (was === undefined) delete process.env.OPERATOR_TWO_STEP; else process.env.OPERATOR_TWO_STEP = was; for (const t of ['pc_signal_rule', 'pc_signal_run', 'pc_agency_signal']) await db?.query(`delete from ${t}`).catch(() => undefined); await db?.query(`update agency set settings = settings - 'platform' where id = any($1::uuid[])`, [[a?.id, b?.id]]).catch(() => undefined);
    for (const t of ['pc_operator', 'platform_admin']) await db?.query(`delete from ${t} where user_id = any($1::text[])`, [Object.values(who).map((w) => w.id)]).catch(() => undefined); await app?.close(); await db?.pool.end().catch(() => undefined);
  });

  it('shows when no administrator signed in, and only at real agencies', async () => {
    expect(await run()).toMatchObject({ failed: [] }); expect(await one('no_admin')).toMatchObject({ strong: true, title: 'No administrator signed in' }); expect((await one('no_admin')).said).toMatch(/None of 1 administrator signed in for (39|40|41) days\./); expect(await one('no_admin', b.id)).toBeUndefined(); expect(await of(demo.id)).toEqual([]);
    const page = (await call('owner', 'GET', ROOT)).body; expect(page.agencies.map((x: any) => x.id)).not.toContain(demo.id); const mine = page.agencies.find((x: any) => x.id === a.id); expect(mine.weeks).toHaveLength(12); expect(mine.weeks[11]).toMatchObject({ level: 'strong', signs: 1 }); expect(mine.weeks[5].level).toBe('unknown'); expect(page.checked.failed).toEqual([]);
  });

  it('refuses whoever may not act, and keeps an Operator of one agency to it', async () => {
    const s = await one('no_admin'); const acts: Array<[string, string, any]> = [['POST', `${ROOT}/${s.id}/called`, { note: 'ZZTEST' }], ['POST', `${ROOT}/${s.id}/snooze`, { until: '2099-01-01', note: 'ZZTEST' }], ['POST', `${ROOT}/${s.id}/assign`, { to: null }]];
    for (const as of ['none', 'limited']) for (const [m, p, x] of acts) expect((await call(as, m, p, x)).status, `${as} ${p}`).toBe(403); const rule = { on: true, limits: { days: 14, strong: 30 } }; for (const as of ['none', 'ann', 'limited']) expect((await call(as, 'PUT', `${ROOT}/rules/no_admin`, rule)).status, as).toBe(403);
    expect((await call('limited', 'GET', ROOT)).body.agencies.map((x: any) => x.id)).toEqual([b.id]); expect((await call('limited', 'GET', `/api/console/agencies/${a.id}/signals`)).status).toBe(403); expect((await call('none', 'GET', ROOT)).body).toMatchObject({ mayAct: false, mayRule: false });
  });

  it('puts strong ones and mine on Today, and is quiet after a call', async () => {
    const s = await one('no_admin'); expect((await today('ann')).map((i: any) => i.key)).toContain(`signal:${s.id}`); expect(await today('none')).toEqual([]); expect(await today('limited')).toEqual([]);
    expect((await call('ann', 'POST', `${ROOT}/${s.id}/assign`, { to: who.limited!.id })).status).toBe(400); expect((await call('ann', 'POST', `${ROOT}/${s.id}/assign`, { to: 'nobody' })).status).toBe(400); expect((await call('ann', 'POST', `${ROOT}/${s.id}/assign`, { to: who.ann!.id })).status).toBe(200);
    expect((await today('ann')).find((i: any) => i.key === `signal:${s.id}`)).toMatchObject({ mine: true, tone: 'bad' }); expect((await today('owner')).find((i: any) => i.key === `signal:${s.id}`)).toMatchObject({ mine: false });
    // A number that identifies a person is refused in every note, before anything is saved.
    for (const [what, more] of [['called', {}], ['snooze', { until: new Date(Date.now() + 5 * 864e5).toISOString().slice(0, 10) }], ['assign', { to: null }]] as const) { const was_ = await one('no_admin'); const r = await call('ann', 'POST', `${ROOT}/${s.id}/${what}`, { ...more, note: 'ZZTEST about 123-45-6789' }); expect(r.status, what).toBe(400); expect(r.said).toContain('identifies a person'); expect(await one('no_admin')).toEqual(was_); }
    expect((await call('ann', 'POST', `${ROOT}/${s.id}/called`, { note: '' })).status).toBe(400); expect((await call('ann', 'POST', `${ROOT}/${s.id}/called`, { note: 'ZZTEST spoke with them' })).status).toBe(200); expect(await today('ann')).toEqual([]);
    const now_ = await one('no_admin'); expect(now_).toMatchObject({ called: { by: 'Zoperator ann' }, assignee: { id: who.ann!.id } }); expect(now_.quietUntil).toBeTruthy(); expect(now_.notes.map((x: any) => x.what)).toEqual(['Called', 'Assigned to Zoperator ann']); expect((await call('ann', 'POST', `${ROOT}/${s.id}/snooze`, { until: '2020-01-01', note: 'ZZTEST' })).status).toBe(400);
    // What was agreed stays when the night comes again.
    await run(); expect(await one('no_admin')).toMatchObject({ id: s.id, called: { by: 'Zoperator ann' } }); expect(await db.query(`select 1 from audit_log where agency_id = $1 and summary ilike '%called about%'`, [a.id])).toEqual([]);
  });

  it('goes by itself when an administrator signs in, and stays in the past', async () => {
    const s = await one('no_admin'); await db.query(`insert into auth_event (at, email, user_id, outcome, method) select now(), 'x', user_id, 'success', 'password' from membership where agency_id = $1`, [a.id]); await run(); expect(await one('no_admin')).toBeUndefined(); expect((await call('owner', 'POST', `${ROOT}/${s.id}/called`, { note: 'ZZTEST' })).status).toBe(409);
    await db.query(`update pc_agency_signal set opened_on = current_date - 20, strong_on = current_date - 20, closed_on = current_date - 12 where id = $1`, [s.id]); await db.query(`insert into pc_signal_run (ran_on, at, agencies) select current_date - g, now(), 2 from generate_series(1, 30) g on conflict do nothing`);
    const weeks = (await call('owner', 'GET', ROOT)).body.agencies.find((x: any) => x.id === a.id).weeks; expect(weeks.map((w: any) => w.level).slice(6)).toContain('strong'); expect(weeks[11].level).toBe('none');
  });

  it('counts invited staff who never came', async () => {
    const role = a.roles.care_manager; const add = async (i: number) => { const id = `zzinv${tag}${i}`; await db.query(`insert into "user" (id, name, email, email_verified, created_at, updated_at) values ($1,'Zinvited',$2,true,now(),now())`, [id, `${id}@x.test`]); await db.query(`insert into membership (agency_id, user_id, role_id, status) values ($1,$2,$3,'invited')`, [a.id, id, role]); await db.query(`insert into invitation (agency_id, email, name, role_id, token, invited_by, expires_at, created_at) values ($1,$2,'x',$3,$4,$5,now(),now() - interval '9 days')`, [a.id, `${id}@x.test`, role, id, who.owner!.id]); };
    await add(1); await add(2); await run('never_signed_in'); expect(await one('never_signed_in')).toBeUndefined(); await add(3); await run('never_signed_in'); expect(await one('never_signed_in')).toMatchObject({ strong: false, said: '3 of 4 people never accepted the invitation.' });
  });

  it('compares signatures with the agency’s own usual time, and hides small numbers', async () => {
    const note = (signed: number, done: number | null) => db.query(`insert into o_note (agency_id, member_id, status, signed_at, cosigned_at) values ($1,$2,$3,now() - make_interval(days => $4),case when $5::int is null then null else now() - make_interval(days => $5::int) end)`, [a.id, member, done === null ? 'pending_cosign' : 'signed', signed, done]);
    for (let i = 0; i < 6; i += 1) await note(9, null); await run('signatures'); expect(await one('signatures')).toBeUndefined(); for (let i = 0; i < 10; i += 1) await note(30, 28); await run('signatures'); expect(await one('signatures')).toMatchObject({ strong: false, said: '6 notes (usually signed in 2 days) wait for a signature.' });
    await db.query(`update o_note set status = 'signed', cosigned_at = now() where agency_id = $1 and id in (select id from o_note where agency_id = $1 and status = 'pending_cosign' limit 2)`, [a.id]); await run('signatures'); expect(await one('signatures')).toBeUndefined(); expect((await call('owner', 'GET', ROOT)).said).not.toMatch(/Zsecretname|Zlast/);
  });

  it('counts failed claims and files together, never a small number of either', async () => {
    const send = (i: number) => db.query(`insert into exchange_send (agency_id, file_id, route, destination, send_key, state, tries, recorded_at) values ($1,gen_random_uuid(),'sftp','x',$2,'failed',1,now())`, [a.id, `k${i}`]); for (let i = 0; i < 4; i += 1) await send(i); await run('sending_fails'); expect(await one('sending_fails')).toBeUndefined(); await send(5); await run('sending_fails'); expect((await one('sending_fails')).said).toBe('In the last 14 days, 5 plan files failed.');
  });

  it('sees setup behind its date and a problem that came back', async () => {
    const day = (k: number) => new Date(Date.now() + k * 864e5).toISOString().slice(0, 10); await db.query(`insert into pc_alert (key, agency_id, severity, title, n, state, first_at, last_at) select 'link:zz', $1, 2, 'ZZTEST link: the last try failed', 1, 'closed', now() - make_interval(days => g), now() from generate_series(1, 3) g`, [a.id]); await run('same_problem'); expect((await one('same_problem')).said).toBe('ZZTEST link: the last try failed: 3 times in 30 days.');
    await db.query(`delete from ob_project where agency_id = $1`, [a.id]); await db.query(`insert into ob_project (agency_id, token, status, started_on, target_on, created_at) values ($1,$2,'active',$3,$4,now())`, [a.id, `zz${tag}`.padEnd(30, 'z'), day(-90), day(-20)]); await run('setup_late'); expect(await one('setup_late')).toMatchObject({ strong: true, since: day(-20) });
  });

  it('keeps limits as settings, works them out at once and marks its own suggestion', async () => {
    const rules = async () => (await call('owner', 'GET', ROOT)).body.rules.find((r: any) => r.key === 'never_signed_in'); expect(await rules()).toMatchObject({ on: true, own: false }); for (const limits of [{ days: 7, count: 3 }, { days: 7, count: 3, strong: 3 }, { days: 0, count: 3, strong: 9 }, { days: 7.5, count: 3, strong: 9 }]) expect((await call('owner', 'PUT', `${ROOT}/rules/never_signed_in`, { on: true, limits })).status).toBe(400);
    expect((await call('owner', 'PUT', `${ROOT}/rules/signatures`, { on: true, limits: { times: 2, count: 2, strong: 20 } })).status).toBe(400); expect((await call('owner', 'PUT', `${ROOT}/rules/never_signed_in`, { on: true, limits: { days: 7, count: 2, strong: 3 } })).status).toBe(200); expect(await one('never_signed_in')).toMatchObject({ strong: true }); expect(await rules()).toMatchObject({ own: true, by: 'Zoperator owner' });
    expect((await call('owner', 'PUT', `${ROOT}/rules/never_signed_in`, { on: false, limits: { days: 7, count: 3, strong: 10 } })).status).toBe(200); expect(await one('never_signed_in')).toBeUndefined(); expect((await call('owner', 'PUT', `${ROOT}/rules/zz`, { on: true, limits: {} })).status).toBe(400);
  });

  it('keeps the last answer of a sign that cannot be worked out, and names it', async () => {
    const { FIND } = await import('../../src/modules/platform-console/work/signal-rules.js'); const spy = vi.spyOn(FIND, 'sending_fails').mockRejectedValue(new Error('ZZTEST')); const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined); expect((await run()).failed).toEqual(['sending_fails']); spy.mockRestore(); quiet.mockRestore();
    expect(await one('sending_fails')).toBeTruthy(); expect((await call('owner', 'GET', ROOT)).body.checked.failed).toEqual(['Claims or plan files keep failing']); await sig.nightlySignals(); expect((await call('owner', 'GET', ROOT)).body.checked.failed).toHaveLength(1);
  });
});
