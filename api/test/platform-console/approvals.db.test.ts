// Approvals by a second Operator, on a real database: who may decide, that nothing is applied twice, a try that failed or stopped, taking back, and running out after 30 days.
// Every person and agency is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const url = process.env.TEST_DATABASE_URL;
/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('approvals', () => {
  let app: any; let db: typeof import('../../src/db/client.js'); let today: string; let was: string | undefined; let one = ''; let two = ''; let madeCompany = false; let n = 0;
  const tag = Date.now(); const PASS = 'violet-Harbor-lamp-1!'; const who: Record<string, { id: string; email: string; cookie: string }> = {};
  const plus = (d: string, k: number) => new Date(Date.parse(`${d}T12:00:00Z`) + k * 864e5).toISOString().slice(0, 10); const ago = (hours: number) => new Date(Date.now() - hours * 3600_000);
  const call = async (as: string, method: string, path: string, payload?: any) => { const r = await app.inject({ method, url: path, headers: { cookie: who[as]?.cookie ?? '' }, ...(payload === undefined ? {} : { payload }) }); return { status: r.statusCode as number, body: String(r.headers['content-type']).includes('json') ? r.json() : null, said: r.body as string }; };
  const PEOPLE: Array<[string, string, 'admin' | 'operator', string[], boolean]> = [['asker', 'Ana Asker', 'operator', ['packs.manage'], false], ['second', 'Sol Second', 'operator', ['packs.manage'], false], ['third', 'Tia Third', 'operator', ['packs.manage'], false], ['none', 'Noor Nokey', 'operator', ['console.view'], false], ['limited', 'Lia Limited', 'operator', ['packs.manage'], true]];

  beforeAll(async () => {
    was = process.env.OPERATOR_TWO_STEP; for (const k of ['TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'ZEPTOMAIL_TOKEN', 'ZEPTOMAIL_API_URL', 'MAIL_FROM', 'CONSOLE_HOST']) delete process.env[k];
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true', OPERATOR_TWO_STEP: 'off' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); await (await import('../../src/db/migrate.js')).runMigrations(); app = await (await import('../../src/app.js')).buildApp({ logger: false }); await (await import('../../src/platform/ddl.js')).syncObjectTables();
    today = (await import('../../src/lib/agency-date.js')).dayIn('America/Los_Angeles'); const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js');
    const a = await createAgency({ name: `ZZTEST One ${tag}`, slug: `zztest-appr-one-${tag}`, timezone: 'America/Los_Angeles' }); const b = await createAgency({ name: `ZZTEST Two ${tag}`, slug: `zztest-appr-two-${tag}`, timezone: 'America/Los_Angeles' }); one = a.id; two = b.id;
    for (const [key, name, role, keys, scoped] of PEOPLE) {
      const email = `${key}@appr${tag}.test`; const id = await addUserToAgency({ agencyId: a.id, roleId: a.roles.agency_admin!, name, email, password: PASS }); await db.query(`insert into platform_admin (user_id, role) values ($1, $2)`, [id, role]);
      await db.query(`insert into pc_operator (user_id, keys, scope_agency_id, trained_on, confidentiality_on) values ($1, $2, $3, $4, $4) on conflict (user_id) do update set keys = excluded.keys`, [id, keys, scoped ? a.id : null, today]);
      const r = await app.inject({ method: 'POST', url: '/api/auth/sign-in/email', headers: { 'x-forwarded-for': `10.41.0.${++n}` }, payload: { email, password: PASS } }); who[key] = { id, email, cookie: [r.headers['set-cookie']].flat().map((c) => String(c).split(';')[0]).join('; ') };
    }
    ap = await import('../../src/modules/platform-console/work/approvals.js'); ap.approvalKind<{ n: number }>('zztest', { label: 'ZZTEST kind', needs: 'packs.manage', apply: async (p) => { await gate; if (mode === 'refuse') throw (await import('../../src/lib/errors.js')).conflict('The pack changed since it was asked.'); if (mode === 'break') throw new Error('secret inner detail'); done.push(p.n); return 'Applied to 2 agencies.'; }, dropped: async (p) => { if (mode === 'stuck') throw new Error('not freed'); dropped.push(p.n); } });
    ap.approvalKind('zztest_rare', { label: 'ZZTEST rare', needs: 'production.switch', apply: async () => 'Done.' });
    for (const k of ['second', 'third', 'limited', 'none', 'asker']) expect((await call(k, 'POST', '/api/console/confirm', { password: PASS })).status).toBe(200);
  }, 180_000);
  afterAll(async () => {
    if (was === undefined) delete process.env.OPERATOR_TWO_STEP; else process.env.OPERATOR_TWO_STEP = was; const ids = Object.values(who).map((w) => w.id);
    await db?.query(`delete from pc_approval where kind like 'zztest%'`).catch(() => undefined);
    for (const t of ['pc_today', 'pc_operator', 'platform_admin']) await db?.query(`delete from ${t} where user_id = any($1::text[])`, [ids]).catch(() => undefined);
    if (madeCompany) await db.query(`update agency set settings = settings #- '{platform,company}' where id = $1`, [one]).catch(() => undefined); await app?.close(); await db?.pool.end().catch(() => undefined);
  });
  let ap: typeof import('../../src/modules/platform-console/work/approvals.js'); let mode: 'ok' | 'refuse' | 'break' | 'stuck' = 'ok'; let gate: Promise<void> = Promise.resolve(); const done: number[] = []; const dropped: number[] = []; let k = 0; const ROOT = '/api/console/approvals';
  const asOperator = (key: string, scope: string | null = null): any => ({ user: { id: who[key]!.id, name: PEOPLE.find((p) => p[0] === key)![1], email: who[key]!.email }, role: 'operator', title: null, keys: new Set(), scopeAgencyId: scope, ip: '', userAgent: '', can: () => true });
  const ask = async (more: Record<string, unknown> = {}) => { const payload = { n: ++k }; const { id } = await ap.askApproval(asOperator('asker'), { kind: 'zztest', title: `ZZTEST change ${k}`, summary: 'Changes one list.', changes: [{ what: 'Risk levels', before: '3', after: '4' }], payload, reach: 2, reason: 'ZZTEST reason', ...more }); return { id, n: payload.n }; };
  const waits = async (as: string) => (await call(as, 'GET', '/api/console/today')).body.items.filter((i: any) => i.key.startsWith('approval:'));

  it('keeps every route to the right people', async () => {
    const { id } = await ask(); for (const [m, p] of [['GET', ROOT], ['GET', `${ROOT}/${id}`], ['POST', `${ROOT}/${id}/approve`], ['POST', `${ROOT}/${id}/refuse`], ['POST', `${ROOT}/${id}/withdraw`]] as const) expect((await call('nobody', m, p, m === 'POST' ? {} : undefined)).status, p).toBe(401);
    for (const what of ['approve', 'refuse']) { const own = await call('asker', 'POST', `${ROOT}/${id}/${what}`, { reason: 'x' }); expect(own.status).toBe(403); expect(own.said).toContain('Somebody else has to approve'); const no = await call('none', 'POST', `${ROOT}/${id}/${what}`, { reason: 'x' }); expect(no.status).toBe(403); expect(no.said).toContain('does not have this permission'); }
    expect((await call('second', 'POST', `${ROOT}/${id}/withdraw`, {})).status).toBe(403); for (const [m, w] of [['GET', ''], ['POST', '/approve'], ['POST', '/refuse'], ['POST', '/withdraw']] as const) expect((await call('limited', m, `${ROOT}/${id}${w}`, m === 'POST' ? { reason: 'x' } : undefined)).status, w).toBe(404);
    const theirs = await ask({ agencyId: one }); const other = await ask({ agencyId: two }); const seen = (await call('limited', 'GET', ROOT)).body.approvals.map((a: any) => a.id); expect(seen).toContain(theirs.id); expect(seen).not.toContain(other.id); expect(seen).not.toContain(id);
    expect((await call('none', 'GET', `${ROOT}/${id}`)).body).toMatchObject({ mayDecide: false, mayWithdraw: false, why: expect.stringContaining('Needs the permission') }); expect((await call('second', 'GET', `${ROOT}/not-an-id`)).status).toBe(404); expect(done).toEqual([]);
  });

  it('shows what will change and who can decide, and applies it once', async () => {
    const { id, n: mine } = await ask(); const one_ = (await call('asker', 'GET', `${ROOT}/${id}`)).body; expect(one_).toMatchObject({ own: true, mayWithdraw: true, state: 'waiting', reach: 2, reason: 'ZZTEST reason', changes: [{ what: 'Risk levels', before: '3', after: '4' }] }); expect(one_.approvers).toEqual(expect.arrayContaining(['Sol Second', 'Tia Third'])); expect(one_.approvers).not.toContain('Ana Asker'); expect(one_.approvers).not.toContain('Lia Limited'); expect(one_).not.toHaveProperty('payload');
    expect((await waits('second')).map((i: any) => i.key)).toContain(`approval:${id}`); expect((await waits('asker')).map((i: any) => i.key)).not.toContain(`approval:${id}`);
    const both = await Promise.all([call('second', 'POST', `${ROOT}/${id}/approve`, {}), call('third', 'POST', `${ROOT}/${id}/approve`, {})]); expect(both.map((r) => r.status).sort()).toEqual([200, 409]); expect(done.filter((x) => x === mine)).toEqual([mine]);
    const after = (await call('asker', 'GET', `${ROOT}/${id}`)).body; expect(after).toMatchObject({ state: 'done', result: 'Applied to 2 agencies.', mayWithdraw: false }); expect(after.history.map((h: any) => h.what)).toEqual(['Asked for approval', 'Approved and applied']); expect((await call('asker', 'POST', `${ROOT}/${id}/withdraw`, {})).status).toBe(409);
  });

  it('asks for the password again before it approves', async () => { const { id } = await ask(); await db.query(`update pc_confirm set at = $2 where user_id = $1`, [who.third!.id, ago(1)]); const r = await call('third', 'POST', `${ROOT}/${id}/approve`, {}); expect(r.status).toBe(403); expect(r.body.code).toBe('confirm_identity'); expect((await call('third', 'GET', `${ROOT}/${id}`)).body.state).toBe('waiting'); });

  it('needs a reason to refuse, and frees what was held', async () => {
    const { id, n: mine } = await ask(); expect((await call('second', 'POST', `${ROOT}/${id}/refuse`, { reason: '  ' })).said).toContain('Reason is required'); mode = 'stuck'; expect((await call('second', 'POST', `${ROOT}/${id}/refuse`, { reason: 'ZZTEST no' })).status).toBe(500); mode = 'ok'; expect((await call('second', 'GET', `${ROOT}/${id}`)).body).toMatchObject({ state: 'waiting', decidedBy: null });
    expect((await call('second', 'POST', `${ROOT}/${id}/refuse`, { reason: 'ZZTEST no' })).body.state).toBe('refused'); expect(dropped).toContain(mine); expect((await call('asker', 'GET', `${ROOT}/${id}`)).body.history.at(-1)).toMatchObject({ what: 'Did not approve', by: 'Sol Second', reason: 'ZZTEST no' });
    const again = await ask(); expect((await call('asker', 'POST', `${ROOT}/${again.id}/withdraw`, {})).status).toBe(200); expect(dropped).toContain(again.n); expect((await call('second', 'POST', `${ROOT}/${again.id}/approve`, {})).status).toBe(409);
  });

  it('can be tried again after a failure, and keeps both tries', async () => {
    const { id, n: mine } = await ask(); mode = 'refuse'; expect((await call('second', 'POST', `${ROOT}/${id}/approve`, {})).body).toEqual({ state: 'failed', result: 'The pack changed since it was asked.' }); mode = 'break'; const r = await call('second', 'POST', `${ROOT}/${id}/approve`, {}); expect(r.body.state).toBe('failed'); expect(r.said).not.toContain('secret inner detail'); mode = 'ok';
    expect((await waits('asker')).find((i: any) => i.key === `approval:${id}`)).toMatchObject({ group: 'now', tone: 'bad' }); expect((await call('third', 'POST', '/api/console/confirm', { password: PASS })).status).toBe(200); expect((await call('third', 'POST', `${ROOT}/${id}/approve`, {})).body.state).toBe('done'); expect(done).toContain(mine); expect((await call('asker', 'GET', `${ROOT}/${id}`)).body.history).toHaveLength(4);
  });

  it('opens a change again whose server stopped, but never one that is still being applied', async () => {
    const { id } = await ask(); await db.query(`update pc_approval set state = 'applying', decided_at = $2 where id = $1`, [id, ago(0.1)]); await ap.tidyApprovals(); expect((await call('second', 'GET', `${ROOT}/${id}`)).body.state).toBe('applying'); await db.query(`update pc_approval set decided_at = $2 where id = $1`, [id, ago(1)]); await ap.tidyApprovals(); expect((await call('second', 'GET', `${ROOT}/${id}`)).body).toMatchObject({ state: 'failed', mayDecide: true, result: expect.stringContaining('stopped') });
    const slow = await ask(); let open = () => {}; gate = new Promise((r) => { open = r; }); const going = call('second', 'POST', `${ROOT}/${slow.id}/approve`, {}); await expect.poll(async () => (await db.query<{ state: string }>(`select state from pc_approval where id = $1`, [slow.id]))[0]!.state).toBe('applying');
    const { now } = await import('../../src/lib/clock.js'); expect(now()).toBeInstanceOf(Date); await ap.tidyApprovals(); expect((await db.query<{ state: string }>(`select state from pc_approval where id = $1`, [slow.id]))[0]!.state).toBe('applying'); open(); expect((await going).body.state).toBe('done'); gate = Promise.resolve();
  });

  it('leaves slow work alone that another server still applies, and lets nobody apply it a second time', async () => {
    const { waiting } = await import('../../src/lib/jobs.js'); const { id, n: mine } = await ask(); let open = () => {}; gate = new Promise((r) => { open = r; }); const before = new Set(waiting()); const going = call('second', 'POST', `${ROOT}/${id}/approve`, {}); const row = async () => (await db.query<{ state: string; beat_at: Date }>(`select state, beat_at from pc_approval where id = $1`, [id]))[0]!; await expect.poll(async () => (await row()).state).toBe('applying');
    // It began an hour ago. Only what stands in the database counts, as it would for another server.
    const beats = waiting().filter((run) => !before.has(run)); expect(beats).toHaveLength(1); const start = ago(1); await db.query(`update pc_approval set beat_at = $2 where id = $1`, [id, start]); await beats[0]!(); expect(new Date((await row()).beat_at).getTime()).toBeGreaterThan(ago(0.1).getTime());
    await ap.tidyApprovals(); expect((await row()).state).toBe('applying'); expect((await call('third', 'POST', `${ROOT}/${id}/approve`, {})).status).toBe(409); open(); expect((await going).body.state).toBe('done'); gate = Promise.resolve(); expect(done.filter((x) => x === mine)).toEqual([mine]); expect(waiting().filter((run) => !before.has(run))).toEqual([]);
    const old = await ask(); await db.query(`update pc_approval set state = 'applying', decided_at = $2, beat_at = $3 where id = $1`, [old.id, ago(5), ago(0.1)]); await ap.tidyApprovals(); expect((await call('second', 'GET', `${ROOT}/${old.id}`)).body.state).toBe('applying'); await db.query(`update pc_approval set beat_at = $2 where id = $1`, [old.id, ago(0.5)]); await ap.tidyApprovals(); expect((await call('second', 'GET', `${ROOT}/${old.id}`)).body.state).toBe('failed');
  });

  it('runs out after 30 days, also before the job has come round', async () => {
    const { id, n: mine } = await ask(); await db.query(`update pc_approval set asked_at = $2 where id = $1`, [id, ago(31 * 24)]); const late = await call('second', 'POST', `${ROOT}/${id}/approve`, {}); expect(late.status).toBe(409); expect(late.said).toContain('30 days'); await ap.tidyApprovals(); expect((await call('second', 'GET', `${ROOT}/${id}`)).body).toMatchObject({ state: 'expired', mayDecide: false }); expect(dropped).toContain(mine); expect(done).not.toContain(mine);
  });

  it('says so when nobody else could approve, and does not weaken the rule', async () => {
    const holders = await db.query<{ n: number }>(`select count(*)::int as n from platform_admin a left join pc_operator o on o.user_id = a.user_id where a.role = 'admin' or 'production.switch' = any(o.keys)`); const { id, approvers } = await ap.askApproval(asOperator('asker'), { kind: 'zztest_rare', title: 'ZZTEST rare change', summary: 'Rare.', payload: {} }); expect(approvers).toBe(holders[0]!.n); expect(holders[0]!.n).toBe(0);
    expect((await call('asker', 'GET', `${ROOT}/${id}`)).body).toMatchObject({ approvers: [], mayDecide: false }); expect((await waits('asker')).find((i: any) => i.key === `approval:${id}`)).toMatchObject({ group: 'now', title: 'Nobody else can approve: ZZTEST rare change' }); expect((await call('asker', 'POST', `${ROOT}/${id}/approve`, {})).status).toBe(403);
    expect((await ap.openApprovals('zztest_rare')).map((a) => a.id)).toEqual([id]); await expect(ap.askApproval(asOperator('limited', one), { kind: 'zztest', title: 'x', summary: 'x', payload: {} })).rejects.toThrow('limited to one agency');
  });
});
