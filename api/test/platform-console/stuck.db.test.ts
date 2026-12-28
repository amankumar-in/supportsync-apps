// Stuck work, on a real database: each queue shows its cause, nothing that may have gone out is sent again, two people at once act only once, and no word about a person comes out.
// Every message and address is fictional, and nothing leaves this machine.
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CAUSES, KINDS, LATE } from '../../src/modules/platform-console/work/stuck-kinds.js';

const url = process.env.TEST_DATABASE_URL;
/* eslint-disable @typescript-eslint/no-explicit-any */
describe('the words of stuck work', () => {
  it('counts as late what System health counts as late', () => {
    const health = readFileSync(new URL('../../src/modules/platform-console/health.ts', import.meta.url), 'utf8');
    for (const [kind, minutes] of Object.entries(LATE)) expect(health).toMatch(new RegExp(`key: '${kind}', name: '[^']+', late: ${minutes},`));
  });
  it('gives each cause a title, a reason and what helps', () => { for (const c of Object.values(CAUSES)) for (const t of [c.title, c.why, c.help]) expect(t.length).toBeGreaterThan(8); expect(Object.keys(KINDS)).toHaveLength(10); });
});
describe.skipIf(!url)('stuck work', () => {
  let app: any; let db: typeof import('../../src/db/client.js'); let hooks: typeof import('../../src/modules/developer/webhooks.js'); let was: string | undefined; let n = 0; const tag = Date.now(); const PASS = 'violet-Harbor-lamp-1!'; const who: Record<string, { id: string; email: string; cookie: string }> = {}; let a = ''; let b = ''; let user = ''; const SECRET = `Zsecretword${tag}`;
  const call = async (as: string, method: string, path: string, payload?: any) => { const r = await app.inject({ method, url: path, headers: { cookie: who[as]!.cookie }, ...(payload === undefined ? {} : { payload }) }); return { status: r.statusCode as number, body: String(r.headers['content-type']).includes('json') ? r.json() : null, said: r.body as string }; };
  const signIn = async (key: string, email: string, id: string) => { const r = await app.inject({ method: 'POST', url: '/api/auth/sign-in/email', headers: { 'x-forwarded-for': `10.9.0.${++n}` }, payload: { email, password: PASS } }); who[key] = { id, email, cookie: [r.headers['set-cookie']].flat().map((c) => String(c).split(';')[0]).join('; ') }; await db.query(`update "user" set two_factor_enabled = true where id = $1`, [id]); await db.query(`delete from session_fact where user_id = $1`, [id]); };
  const groups = async (as = 'owner') => { const r = await call(as, 'GET', '/api/console/stuck-work'); expect(r.status, r.said).toBe(200); return r.body.groups as any[]; }; const group = async (kind: string, cause: string, agency = a) => (await groups()).find((g) => g.kind === kind && g.cause === cause && g.agencyId === agency);
  const act = (what: string, kind: string, cause: string, more: any = {}, as = 'owner', agency = a) => call(as, 'POST', `/api/console/agencies/${agency}/stuck-work/${what}`, { kind, cause, expected: 500, reason: 'ZZTEST reason', ...more });
  const message = async (o: { status?: string; error?: string | null; meta?: any; ago?: number; next?: number | null; attempts?: number; provider?: string | null; kind?: string; agency?: string }) => (await db.query<{ id: string }>(`insert into outbox_message (agency_id, channel, "to", to_address, subject, body, status, error, meta, created_at, next_attempt_at, attempts, provider_id, kind) values ($1,'sms','+15555550123','+15555550123',$2,$2,$3,$4,$5, now() - make_interval(mins => $6), case when $7::int is null then null else now() + make_interval(mins => $7::int) end, $8, $9, $10) returning id`, [o.agency ?? a, `${SECRET} body`, o.status ?? 'failed', o.error === undefined ? null : o.error, JSON.stringify(o.meta ?? {}), o.ago ?? 60, o.next === undefined ? null : o.next, o.attempts ?? 1, o.provider ?? null, o.kind ?? 'conversation']))[0]!.id;
  const statusOf = async (id: string) => (await db.query<{ status: string }>(`select status from outbox_message where id = $1`, [id]))[0]!.status;

  beforeAll(async () => {
    was = process.env.OPERATOR_TWO_STEP; for (const k of ['TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'ZEPTOMAIL_TOKEN', 'ZEPTOMAIL_API_URL', 'MAIL_FROM', 'CONSOLE_HOST']) delete process.env[k];
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true', OPERATOR_TWO_STEP: 'off' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); await (await import('../../src/db/migrate.js')).runMigrations(); app = await (await import('../../src/app.js')).buildApp({ logger: false }); await (await import('../../src/platform/ddl.js')).syncObjectTables(); hooks = await import('../../src/modules/developer/webhooks.js');
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const x = await createAgency({ name: `ZZTEST Stuck a ${tag}`, slug: `zztest-stuck-a-${tag}`, timezone: 'America/Los_Angeles' }); a = x.id; b = (await createAgency({ name: `ZZTEST Stuck b ${tag}`, slug: `zztest-stuck-b-${tag}`, timezone: 'America/Los_Angeles' })).id;
    for (const [key, role, keys, scope] of [['owner', 'admin', [], null], ['second', 'admin', [], null], ['limited', 'operator', ['operations.manage'], a], ['none', 'operator', ['tenants.manage'], null]] as const) {
      const email = `${key}@stuck${tag}.test`; const id = await addUserToAgency({ agencyId: a, roleId: x.roles.agency_admin!, name: `Zoperator ${key}`, email, password: PASS }); await db.query(`insert into platform_admin (user_id, role) values ($1, $2)`, [id, role]);
      await db.query(`insert into pc_operator (user_id, keys, scope_agency_id) values ($1, $2, $3) on conflict (user_id) do update set keys = excluded.keys, scope_agency_id = excluded.scope_agency_id`, [id, keys, scope]); await signIn(key, email, id);
    }
    user = who.owner!.id;
  }, 180_000);
  afterAll(async () => {
    await db?.query(`update agency set settings = settings - 'platform' where id = $1`, [a]).catch(() => undefined);
    hooks?.setTransport(null); if (was === undefined) delete process.env.OPERATOR_TWO_STEP; else process.env.OPERATOR_TWO_STEP = was; for (const t of ['outbox_message', 'api_delivery', 'data_export', 'import_batch', 'calendar_connection', 'report_schedule', 'pc_stuck_aside']) await db?.query(`delete from ${t} where agency_id = any($1::uuid[])`, [[a, b]]).catch(() => undefined);
    for (const t of ['pc_operator', 'platform_admin']) await db?.query(`delete from ${t} where user_id = any($1::text[])`, [Object.values(who).map((w) => w.id)]).catch(() => undefined); await app?.close(); await db?.pool.end().catch(() => undefined);
  });

  it('refuses whoever may not run operations, and keeps an Operator of one agency to it', async () => {
    await message({ agency: b }); await message({}); const body = { kind: 'messages', cause: 'not_sent', expected: 5, reason: 'ZZTEST' };
    for (const [m, p, x] of [['GET', '/api/console/stuck-work'], ['GET', `/api/console/agencies/${a}/stuck-work?kind=messages&cause=not_sent`], ['POST', `/api/console/agencies/${a}/stuck-work/retry/preview`, body], ['POST', `/api/console/agencies/${a}/stuck-work/retry`, body]] as const) expect((await call('none', m, p, x)).status, p).toBe(403);
    for (const [m, p, x] of [['GET', `/api/console/agencies/${b}/stuck-work?kind=messages&cause=not_sent`], ['POST', `/api/console/agencies/${b}/stuck-work/retry/preview`, body], ['POST', `/api/console/agencies/${b}/stuck-work/retry`, body]] as const) expect((await call('limited', m, p, x)).status, p).toBe(403);
    expect(new Set((await groups('limited')).map((g) => g.agencyId))).toEqual(new Set([a])); expect(await group('messages', 'not_sent', b)).toBeTruthy(); await db.query(`delete from outbox_message where agency_id = any($1::uuid[])`, [[a, b]]);
  });

  it('sorts messages by cause and never tries again what may have gone out', async () => {
    const ids: Record<string, string> = {
      may_have_gone: await message({ error: 'It may or may not have been sent: the system stopped while sending this text. Check with the person before you send it again.', meta: { handed_over: 'x' } }), undelivered: await message({ error: `${SECRET} bounced`, provider: 'SM1', meta: { handed_over: 'x' } }), refused: await message({ error: `Refused +15555550123 ${SECRET}`, meta: { handed_over: 'x' } }),
      code_gone: await message({ error: 'x', kind: 'password_reset' }), no_address: await message({ error: 'There’s no phone number or email address to send it to.' }), file_missing: await message({ error: 'A file in this message is missing. Attach it again and send.' }), file_unread: await message({ error: 'A file in this message couldn’t be read. Attach it again and send.' }),
      not_connected: await message({ status: 'blocked', error: 'Texting is not connected yet.' }), switched_off: await message({ status: 'queued', error: 'Text messages are paused', attempts: 0, next: 4 }), service_away: await message({ status: 'queued', error: 'No answer', attempts: 4, next: 60 }), late: await message({ status: 'queued', attempts: 0, next: -40 }),
    };
    await message({ status: 'blocked', error: 'This phone number opted out of texts.' }); await message({ status: 'queued', next: 5, ago: 1 }); await message({ status: 'sent', provider: 'SM2' });
    const mine = (await groups()).filter((g) => g.agencyId === a && g.kind === 'messages'); expect(mine.map((g) => g.cause).sort()).toEqual(Object.keys(ids).sort()); expect(mine.every((g) => g.n === 1)).toBe(true);
    for (const cause of ['may_have_gone', 'undelivered', 'refused', 'code_gone', 'no_address', 'file_missing', 'switched_off', 'late']) { expect(mine.find((g) => g.cause === cause).can, cause).not.toContain('retry'); expect((await act('retry', 'messages', cause)).status, cause).toBe(400); }
    for (const cause of ['file_unread', 'not_connected', 'service_away']) expect((await act('retry', 'messages', cause)).body, cause).toEqual({ done: 1, skipped: 0, left: 0 });
    for (const k of ['may_have_gone', 'undelivered', 'refused', 'code_gone']) expect(await statusOf(ids[k]!), k).toBe('failed'); expect(await statusOf(ids.not_connected!)).toBe('queued');
    // Neither the list nor a group nor the trail says who, what or where to.
    const list = await call('owner', 'GET', '/api/console/stuck-work'); const one = await call('owner', 'GET', `/api/console/agencies/${a}/stuck-work?kind=messages&cause=refused`); expect(one.body.jobs[0]).toMatchObject({ number: ids.refused!.slice(0, 8) }); const trail = JSON.stringify([await db.query(`select * from pc_audit where action like 'stuck.%'`), await db.query(`select summary, reason from audit_log where agency_id = $1`, [a])]); for (const t of [list.said, one.said, trail]) { expect(t).not.toContain(SECRET); expect(t).not.toContain('5550123'); }
    expect(await db.query(`select 1 from audit_log where agency_id = $1 and summary like 'Tried again: 1 message.%'`, [a])).toHaveLength(3); await db.query(`delete from outbox_message where agency_id = $1`, [a]);
  }, 40_000);

  it('leaves alone a message that is on its way at this moment', async () => {
    const id = await message({ status: 'queued', error: 'No answer', attempts: 3, next: 4 }); expect((await act('retry', 'messages', 'service_away')).body).toEqual({ done: 0, skipped: 1, left: 0 }); await db.query(`update outbox_message set meta = '{"handed_over":"x"}' where id = $1`, [id]); expect((await act('stop', 'messages', 'service_away')).body.done).toBe(0); expect(await statusOf(id)).toBe('queued'); await db.query(`delete from outbox_message where agency_id = $1`, [a]);
  });

  it('counts first, asks for the password above 25, and refuses when there are more than were shown', async () => {
    for (let i = 0; i < 30; i += 1) await message({ error: 'Unexpected', ago: i < 3 ? 60 * 24 * 9 : 60 }); const path = `/api/console/agencies/${a}/stuck-work/retry`; const w = { kind: 'messages', cause: 'not_sent' };
    expect((await call('owner', 'POST', `${path}/preview`, w)).body).toEqual({ n: 30, old: 3, left: 0, password: true, said: '30 messages, 3 of them older than 7 days' }); expect((await call('owner', 'POST', `${path}/preview`, { ...w, old: false })).body).toMatchObject({ n: 27, old: 0 });
    expect((await act('retry', 'messages', 'not_sent', { expected: 12 })).status).toBe(409); const ask = await act('retry', 'messages', 'not_sent'); expect(ask.status).toBe(403); expect(ask.said).toContain('confirm_identity');
    const ids = (await call('owner', 'GET', `/api/console/agencies/${a}/stuck-work?kind=messages&cause=not_sent`)).body.jobs.map((j: any) => j.id); expect((await act('retry', 'messages', 'not_sent', { ids: ids.slice(0, 2) })).body).toEqual({ done: 2, skipped: 0, left: 0 });
    for (const as of ['owner', 'second']) expect((await call(as, 'POST', '/api/console/confirm', { password: PASS })).status).toBe(200); const both = await Promise.all([act('retry', 'messages', 'not_sent'), act('retry', 'messages', 'not_sent', {}, 'second')]); expect(both.reduce((s, r) => s + (r.body.done ?? 0), 0)).toBe(28);
    expect((await act('retry', 'messages', 'not_sent')).status).toBe(409); await db.query(`delete from outbox_message where agency_id = $1`, [a]);
  }, 60_000);

  it('stops and sets aside with a reason, and shows it again when it fails again', async () => {
    const id = await message({ status: 'queued', error: 'No answer', attempts: 4, next: 60 }); expect((await act('stop', 'messages', 'service_away', { reason: '' })).status).toBe(400); expect((await act('stop', 'messages', 'service_away')).body.done).toBe(1); expect(await statusOf(id)).toBe('cancelled');
    const f = await message({ error: 'x', meta: { handed_over: 'x' } }); expect((await act('aside', 'messages', 'refused')).body.done).toBe(1); expect(await group('messages', 'refused')).toBeUndefined(); expect(await statusOf(f)).toBe('failed'); await db.query(`update outbox_message set next_attempt_at = now() + interval '1 hour' where id = $1`, [f]); expect(await group('messages', 'refused')).toBeTruthy(); await db.query(`delete from outbox_message where agency_id = $1`, [a]);
  });

  it('sends an event again with the same event ID, and says why it failed', async () => {
    const [w] = await db.query<{ id: string }>(`insert into api_webhook (agency_id, name, url, events, own_system, secret, created_by, created_by_name, created_at, updated_at) values ($1,$2,'https://hooks.example.com/x','{member.created}',true,$3,'x','x',now(),now()) returning id`, [a, SECRET, Buffer.from('x'.repeat(32))]);
    const event = '11111111-1111-4111-8111-111111111111'; const add = (status: number | null, problem: string) => db.query(`insert into api_delivery (agency_id, webhook_id, event_id, event, object, event_at, state, tries, status, problem, created_at, finished_at) values ($1,$2,$3,'member.created','member',now(),'failed',8,$4,$5,now() - interval '1 hour',now())`, [a, w!.id, event, status, problem]);
    await add(503, 'Had a fault of its own (503).'); await add(404, 'Nothing is at this address (404).'); await add(401, 'Refused the call (401).'); const mine = (await groups()).filter((g) => g.kind === 'webhooks' && g.agencyId === a); expect(mine.map((g) => g.cause).sort()).toEqual(['hook_address', 'hook_away', 'hook_refused']); expect(JSON.stringify(mine)).not.toContain(SECRET);
    const sent: string[] = []; hooks.setTransport(async (_url, body) => { sent.push(body); return { status: 200 }; }); const r = await act('retry', 'webhooks', 'hook_away'); expect(r.body, r.said).toMatchObject({ done: 1 });
    const [d] = await db.query<{ state: string }>(`select state from api_delivery where agency_id = $1 and status is distinct from 404 and status is distinct from 401`, [a]); expect(['sent', 'simulated']).toContain(d!.state); if (sent.length) expect(sent[0]).toContain(event);
  });

  it('puts an export whose server died back in line, and an ended one of the agency starts again', async () => {
    const add = (state: string, kind: string, ago: number) => db.query<{ id: string }>(`insert into data_export (agency_id, kind, state, reason, requested_by, requested_name, requested_at, decided_at, started_at, finished_at) values ($1,$2,$3,$5,$6,'x',now() - make_interval(mins => $4),now() - make_interval(mins => $4),now() - make_interval(mins => $4),case when $3 = 'failed' then now() end) returning id`, [a, kind, state, ago, SECRET, user]);
    const [dead] = await add('running', 'agency', 90); const [alive] = await add('running', 'agency', 5); const [failed] = await add('failed', 'agency', 30); await add('failed', 'api', 30);
    expect((await group('exports', 'worker_gone')).can).toEqual(['release', 'stop']); expect((await group('exports', 'export_system')).can).toEqual(['aside']); expect((await act('release', 'exports', 'worker_gone')).body.done).toBe(1); expect((await act('retry', 'exports', 'export_failed')).body.done).toBe(1);
    const state = async (id: string) => (await db.query<{ state: string }>(`select state from data_export where id = $1`, [id]))[0]!.state; expect([await state(dead!.id), await state(alive!.id), await state(failed!.id)]).toEqual(['queued', 'running', 'queued']);
  });

  it('releases an import only when its lease is over, and stops it through the import itself', async () => {
    const add = (lease: number) => db.query<{ id: string }>(`insert into import_batch (agency_id, number, object, file_name, status, created_by, created_by_name, created_at, started_at, lease_until) values ($1,$2,'contact',$3,'running',$4,'x',now(),now() - interval '3 hours',now() + make_interval(mins => $5)) returning id`, [a, ++n, SECRET, user, lease]);
    const [x] = await add(-90); await add(10); const g = await group('imports', 'worker_gone'); expect(g).toMatchObject({ n: 1, can: ['release', 'stop'] }); expect((await act('stop', 'imports', 'worker_gone')).body.done).toBe(1); expect((await db.query<{ status: string }>(`select status from import_batch where id = $1`, [x!.id]))[0]!.status).toBe('cancelled');
    const [y] = await add(-90); expect((await act('release', 'imports', 'worker_gone')).body.done).toBe(1); expect((await db.query<{ l: unknown }>(`select lease_until as l from import_batch where id = $1`, [y!.id]))[0]!.l).toBeNull(); expect((await act('release', 'imports', 'worker_gone')).status).toBe(409);
  });

  it('tries a calendar again, but not one that needs its person', async () => {
    const add = (sign: boolean, provider: string) => db.query(`insert into calendar_connection (agency_id, user_id, provider, tokens_enc, status, failures, retry_at, needs_sign_in, created_at, updated_at, account_email) values ($1,$2,$3,'x','active',4,now() + interval '3 hours',$4,now(),now(),$5)`, [a, user, provider, sign, `${SECRET}@x.test`]);
    await add(false, 'google'); await add(true, 'microsoft'); expect((await group('calendars', 'sign_in_again')).can).toEqual(['aside']); expect((await act('retry', 'calendars', 'calendar_away')).body.done).toBe(1); expect((await act('retry', 'calendars', 'sign_in_again')).status).toBe(400); expect((await call('owner', 'GET', '/api/console/stuck-work')).said).not.toContain(SECRET);
  });

  it('runs a report again only when nobody got a copy', async () => {
    const add = async (copy: boolean) => { const [s] = await db.query<{ id: string }>(`insert into report_schedule (agency_id, name, target_kind, target_id, spec, timezone, owner_id, next_run_at, last_run_at, last_status) values ($1,$2,'report',gen_random_uuid(),'{}','America/Los_Angeles',$3,now() + interval '5 days',now(),'failed') returning id`, [a, SECRET, user]); const [r] = await db.query<{ id: string }>(`insert into report_run (agency_id, schedule_id, target_kind, status, started_at, message) values ($1,$2,'report','failed',now(),$3) returning id`, [a, s!.id, SECRET]); if (copy) await db.query(`insert into report_run_copy (agency_id, run_id, user_id, status) values ($1,$2,$3,'sent')`, [a, r!.id, user]); return s!.id; };
    const ok = await add(false); const partly = await add(true); expect((await act('retry', 'reports', 'report_failed')).body.done).toBe(1); expect((await act('retry', 'reports', 'report_partly')).status).toBe(400); const due = async (id: string) => (await db.query<{ d: boolean }>(`select next_run_at <= now() as d from report_schedule where id = $1`, [id]))[0]!.d; expect([await due(ok), await due(partly)]).toEqual([true, false]); expect((await act('stop', 'reports', 'report_partly')).body.done).toBe(1);
  });

  it('only shows claims and plan files, and refuses what does not fit', async () => {
    const file = (await db.query<{ id: string }>(`select gen_random_uuid() as id`))[0]!.id; await db.query(`insert into exchange_send (agency_id, file_id, route, destination, send_key, state, tries, recorded_at, problem) values ($1,$2,'sftp',$3,'k','unsure',1,now(),$3)`, [a, file, SECRET]).catch((e) => { throw new Error(`exchange_send: ${e.message}`); });
    expect((await group('plan_files', 'file_unsure')).can).toEqual(['aside']); for (const [what, kind, cause] of [['retry', 'plan_files', 'file_unsure'], ['stop', 'plan_files', 'file_unsure'], ['retry', 'claims', 'claim_rejected'], ['stop', 'claims', 'claim_rejected'], ['retry', 'messages', 'zz'], ['zz', 'messages', 'late'], ['retry', 'zz', 'late']] as const) expect((await act(what, kind, cause)).status, `${what} ${kind}`).toBe(400);
    expect((await act('retry', 'messages', 'not_sent', { ids: [] })).status).toBe(400); expect((await act('retry', 'messages', 'not_sent', { expected: 501 })).status).toBe(400); await db.query(`delete from exchange_send where agency_id = $1`, [a]);
  });

  it('asks for the agency’s written request at a real agency, but not to count', async () => {
    await message({ error: 'Unexpected' }); await db.query(`update agency set settings = jsonb_set(coalesce(settings, '{}'), '{platform}', '{"kind":"production"}') where id = $1`, [a]); expect((await call('owner', 'POST', `/api/console/agencies/${a}/stuck-work/retry/preview`, { kind: 'messages', cause: 'not_sent' })).status).toBe(200); const r = await act('retry', 'messages', 'not_sent'); expect(r.status).toBe(403); expect(r.said).toMatch(/reference_needed|papers_missing/); await db.query(`update agency set settings = settings - 'platform' where id = $1`, [a]);
  });
});
