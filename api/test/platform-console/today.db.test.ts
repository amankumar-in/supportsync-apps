// Today, the count in the menu, the morning brief and the search of the console, on a real database: what each Operator sees, that a part that fails is named, and that no member comes out.
// Every person, agency and member is fictional.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const url = process.env.TEST_DATABASE_URL;
/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('today', () => {
  let app: any; let db: typeof import('../../src/db/client.js'); let today: string; let was: string | undefined; let one = ''; let two = ''; let ours = ''; let n = 0;
  const tag = Date.now(); const PASS = 'violet-Harbor-lamp-1!'; const who: Record<string, { id: string; email: string; cookie: string }> = {};
  const plus = (d: string, k: number) => new Date(Date.parse(`${d}T12:00:00Z`) + k * 864e5).toISOString().slice(0, 10); const ago = (hours: number) => new Date(Date.now() - hours * 3600_000);
  const call = async (as: string, method: string, path: string, payload?: any) => { const r = await app.inject({ method, url: path, headers: { cookie: who[as]?.cookie ?? '' }, ...(payload === undefined ? {} : { payload }) }); return { status: r.statusCode as number, body: String(r.headers['content-type']).includes('json') ? r.json() : null, said: r.body as string }; };
  const PEOPLE: Array<[string, string, 'admin' | 'operator', string[], boolean]> = [['owner', 'Olive Owner', 'admin', [], false], ['ops', 'Otto Ops', 'operator', ['operations.manage'], false], ['ready', 'Rae Ready', 'operator', ['readiness.manage', 'entitlements.edit', 'support.request'], false], /* Reads the console and changes nothing. */ ['none', 'Noor Nokey', 'operator', ['console.view'], false], ['bare', 'Bo Bare', 'operator', [], false], ['limited', 'Lia Limited', 'operator', ['readiness.manage', 'operations.manage', 'tenants.manage'], true]];

  beforeAll(async () => {
    was = process.env.OPERATOR_TWO_STEP; for (const k of ['TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'ZEPTOMAIL_TOKEN', 'ZEPTOMAIL_API_URL', 'MAIL_FROM', 'CONSOLE_HOST']) delete process.env[k];
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true', OPERATOR_TWO_STEP: 'off' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); await (await import('../../src/db/migrate.js')).runMigrations(); app = await (await import('../../src/app.js')).buildApp({ logger: false }); await (await import('../../src/platform/ddl.js')).syncObjectTables();
    today = (await import('../../src/lib/agency-date.js')).dayIn('America/Los_Angeles'); const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js');
    const a = await createAgency({ name: `ZZTEST One ${tag}`, slug: `zztest-today-one-${tag}`, timezone: 'America/Los_Angeles' }); const b = await createAgency({ name: `ZZTEST Two ${tag}`, slug: `zztest-today-two-${tag}`, timezone: 'America/Los_Angeles' }); one = a.id; two = b.id;
    for (const [key, name, role, keys, scoped] of PEOPLE) {
      const email = `${key}@today${tag}.test`; const id = await addUserToAgency({ agencyId: a.id, roleId: a.roles.agency_admin!, name, email, password: PASS }); await db.query(`insert into platform_admin (user_id, role) values ($1, $2)`, [id, role]);
      await db.query(`insert into pc_operator (user_id, keys, scope_agency_id, trained_on, confidentiality_on) values ($1, $2, $3, $4, $4) on conflict (user_id) do update set keys = excluded.keys`, [id, keys, scoped ? a.id : null, today]);
      const r = await app.inject({ method: 'POST', url: '/api/auth/sign-in/email', headers: { 'x-forwarded-for': `10.43.0.${++n}` }, payload: { email, password: PASS } }); who[key] = { id, email, cookie: [r.headers['set-cookie']].flat().map((c) => String(c).split(';')[0]).join('; ') };
    }
    await db.query(`insert into o_member (agency_id, first_name, last_name) values ($1, 'Mona', $2)`, [one, MEMBER]);
    if (!(await db.query(`select 1 from agency where settings->'platform'->>'company' = 'true'`)).length) { /* SupportSync itself is in no list of agencies, so it is neither of the two. */ ours = (await createAgency({ name: `ZZTEST Ours ${tag}`, slug: `zztest-today-ours-${tag}` })).id; await db.query(`update agency set settings = jsonb_set(coalesce(settings, '{}'), '{platform}', coalesce(settings->'platform', '{}') || '{"company":"true"}') where id = $1`, [ours]); }
  }, 180_000);
  afterAll(async () => {
    if (was === undefined) delete process.env.OPERATOR_TWO_STEP; else process.env.OPERATOR_TWO_STEP = was; const ids = Object.values(who).map((w) => w.id);
    vi.useRealTimers(); for (const t of ['ob_project', 'setup_request', 'pc_alert', 'pc_support_access', 'pc_admin_recovery', 'o_member']) await db?.query(`delete from ${t} where agency_id = any($1::uuid[])`, [[one, two]]).catch(() => undefined);
    await db?.query(`delete from pc_alert where key like 'zztest%'`).catch(() => undefined); await db?.query(`delete from pc_incident where number like 'ZZTEST%'`).catch(() => undefined); await db?.query(`delete from outbox_message where "to" = any($1::text[])`, [Object.values(who).map((w) => w.email)]).catch(() => undefined);
    for (const t of ['pc_today', 'pc_operator', 'platform_admin']) await db?.query(`delete from ${t} where user_id = any($1::text[])`, [ids]).catch(() => undefined);
    if (ours) await db.query(`update agency set settings = settings #- '{platform,company}' where id = $1`, [ours]).catch(() => undefined); await app?.close(); await db?.pool.end().catch(() => undefined);
  });
  const MEMBER = `Zzmemberton${tag}`; const T = '/api/console/today'; const items = async (as: string) => (await call(as, 'GET', T)).body.items as any[]; const at = async (as: string, key: string) => (await items(as)).find((i) => i.key === key);
  const alert = async (key: string, severity: number, more: { agency?: string; to?: string } = {}) => (await db.query<{ id: string }>(`insert into pc_alert (key, agency_id, severity, title, first_at, last_at, assignee_id) values ($1, $2, $3, $4, now(), now(), $5) returning id`, [key, more.agency ?? null, severity, `ZZTEST ${key}`, more.to ?? null]))[0]!.id;

  it('refuses everyone who is not an Operator, on every route', async () => {
    for (const [m, p, b] of [['GET', T], ['GET', `${T}/count`], ['POST', `${T}/seen`, { keys: [] }], ['POST', `${T}/brief`, { on: true }], ['GET', '/api/console/search?q=zz']] as Array<[string, string, any?]>) expect((await call('nobody', m, p, b)).status, p).toBe(401);
    expect((await call('none', 'POST', `${T}/seen`, { keys: 'x' })).status).toBe(400); expect((await call('none', 'POST', `${T}/brief`, {})).status).toBe(400); expect((await call('none', 'GET', '/api/console/search')).status).toBe(400);
    // Without any permission there is their own day, and no search over agencies.
    expect((await call('bare', 'GET', T)).status).toBe(200); expect((await call('bare', 'GET', '/api/console/search?q=zz')).status).toBe(403);
  });

  it('is empty in plain words for somebody with nothing to do', async () => { const r = (await call('none', 'GET', T)).body; expect(r).toMatchObject({ items: [], missing: [], covers: [], today }); expect(r.brief).toMatch(/^[A-Z][a-z]+ \d+, \d{4}\. Nothing waits for you\.$/); });

  it('shows open alerts once, to those who can work on them, and as theirs only when nobody else has them', async () => {
    const bad = await alert('zztest_bad', 1); const given = await alert('zztest_given', 2, { to: who.owner!.id }); await alert('upkeep:zztest', 3); await alert('barriers_new', 3).catch(() => undefined);
    const ops = await items('ops'); expect(ops.find((i) => i.key === `alert:${bad}`)).toMatchObject({ group: 'now', tone: 'bad', mine: true, to: '/console/health' }); expect(ops.find((i) => i.key === `alert:${given}`)).toMatchObject({ mine: false, owner: 'Olive Owner' }); expect(ops.filter((i) => i.key.startsWith('alert:') && /upkeep:|barriers_/.test(i.title))).toEqual([]); expect(ops[0].tone).toBe('bad');
    expect(await at('owner', `alert:${given}`)).toMatchObject({ mine: true }); expect(await at('ready', `alert:${bad}`)).toBeUndefined(); expect(await at('limited', `alert:${bad}`)).toBeUndefined();
    await db.query(`delete from pc_alert where key in ('upkeep:zztest', 'barriers_new')`); await db.query(`update pc_alert set state = 'closed' where id = $1`, [bad]); expect(await at('ops', `alert:${bad}`)).toBeUndefined();
  });

  it('gathers requests, steps, packages, papers and incidents, each with the page where it is settled', async () => {
    const ask = async (agency: string, k: number, state: string, planned: string | null, side: string) => (await db.query<{ id: string }>(`insert into setup_request (agency_id, number, area, title, state, planned_on, thread, asked_by_name, asked_at, updated_at) values ($1, $2, 'package', $3, $4, $5, $6, 'ZZTEST Person', now(), now()) returning id`, [agency, k, `Help with ${MEMBER}`, state, planned, JSON.stringify([{ side: 'agency' }, { side }])]))[0]!.id;
    const [a, b, c, d] = [await ask(one, 1, 'open', null, 'agency'), await ask(two, 1, 'open', null, 'supportsync'), await ask(two, 2, 'planned', plus(today, 3), 'supportsync'), await ask(two, 3, 'planned', plus(today, -1), 'supportsync')]; const ready = await items('ready'); const of = (k: string) => ready.find((i) => i.key === k);
    expect(of(`ask:${a}`)).toMatchObject({ group: 'now', title: 'Request 1 about the package waits for an answer', agency: `ZZTEST One ${tag}` }); expect(of(`ask:${b}`).group).toBe('agency'); expect(of(`ask:${c}`)).toMatchObject({ group: 'week', due: plus(today, 3) }); expect(of(`ask:${d}`)).toMatchObject({ group: 'now', tone: 'warn' });
    const [p] = await db.query<{ id: string }>(`insert into ob_project (agency_id, status, started_on, token, created_at) values ($1, 'active', $2, $3, now()) returning id`, [two, today, `zztest-token-${tag}`]); for (const [side, due, status] of [['client', -3, 'not_started'], ['client', -1, 'in_progress'], ['supportsync', 2, 'not_started'], ['supportsync', -9, 'done'], ['supportsync', 30, 'not_started']] as const) await db.query(`insert into ob_task (project_id, stage, stage_position, position, title, side, due_on, status, updated_at) values ($1, 'Start', 1, 1, 'ZZTEST step', $2, $3, $4, now())`, [p!.id, side, plus(today, due), status]);
    const steps = (await items('ready')).filter((i) => i.key.startsWith(`onboarding:${two}`)); expect(steps.map((s) => [s.group, s.title])).toEqual([['week', 'Due: ZZTEST step'], ['agency', '2 onboarding steps are late']]); expect(steps[0].to).toBe(`/console/agencies/${two}?tab=onboarding`);
    await db.query(`update agency set settings = settings || $2 where id = $1`, [two, JSON.stringify({ entitlements: { modules: { crm: { on: true, to: plus(today, 40) }, billing: { on: true, to: plus(today, 40) }, export: { on: false, to: plus(today, 5) } } } })]); const pack = (await items('ready')).find((i) => i.key.startsWith(`package:${two}`)); expect(pack).toMatchObject({ group: 'later', title: 'The package ends', due: plus(today, 40) });
    await db.query(`update agency set settings = jsonb_set(settings, '{entitlements,next}', $2) where id = $1`, [two, JSON.stringify({ from: plus(today, 41), modules: { crm: { on: true } } })]); expect((await items('ready')).some((i) => i.key.startsWith(`package:${two}`))).toBe(false);
    await db.query(`update pc_operator set ends_on = $2, trained_on = $3 where user_id = $1`, [who.ready!.id, plus(today, 20), plus(today, -340)]); expect(await at('owner', `account:${who.ready!.id}`)).toMatchObject({ group: 'later', title: 'The Operator account of Rae Ready ends' }); expect(await at('ready', `papers:${who.ready!.id}`)).toMatchObject({ title: 'Your privacy and security training runs out', due: plus(today, 25) });
    const incident = async (k: number, hours: number) => (await db.query<{ id: string }>(`insert into pc_incident (number, title, severity, component, owner_id, started_at, made_by_name) values ($1, 'ZZTEST incident', 2, 'app', $2, $3, 'ZZTEST') returning id`, [`ZZTEST-${tag}-${k}`, who.ops!.id, ago(hours)]))[0]!.id; const [old, fresh] = [await incident(1, 50), await incident(2, 1)]; expect(await at('ops', `incident:${old}`)).toMatchObject({ why: 'No update for 2 days', tone: 'bad', mine: true }); expect(await at('ops', `incident:${fresh}`)).toMatchObject({ tone: 'warn' }); expect(await at('owner', `incident:${old}`)).toMatchObject({ mine: false, owner: 'Otto Ops' });
    const [r] = await db.query<{ id: string }>(`insert into pc_admin_recovery (agency_id, user_id, user_name, contact_name, contact_phone, how, reason, asked_at, asked_by, asked_by_name) values ($1, 'x', 'ZZTEST', 'ZZTEST', '1', 'call', 'x', now(), $2, 'ZZTEST') returning id`, [two, who.owner!.id]); expect(await at('owner', `recovery:${r!.id}`)).toBeUndefined(); await db.query(`update pc_admin_recovery set asked_by = 'other' where id = $1`, [r!.id]); expect(await at('owner', `recovery:${r!.id}`)).toMatchObject({ group: 'approval' });
    const [s] = await db.query<{ id: string }>(`insert into pc_support_access (agency_id, operator_id, operator_name, scope, reason, reference, minutes, requested_at, member_numbers) values ($1, $2, 'ZZTEST', 'records', $3, 'x', 30, now(), $4) returning id`, [two, who.ready!.id, `Look at ${MEMBER}`, [MEMBER]]); expect(await at('ready', `access:${s!.id}`)).toMatchObject({ group: 'agency' }); await db.query(`update pc_support_access set approved = true, decided_at = now(), opened_at = now(), expires_at = now() + interval '20 minutes' where id = $1`, [s!.id]); expect(await at('ready', `access:${s!.id}`)).toMatchObject({ group: 'now', why: expect.stringMatching(/^Ends at .* Pacific/) }); expect(await at('owner', `access:${s!.id}`)).toBeUndefined();
  }, 60_000);

  it('shows an Operator of one agency only that agency, and nobody a member', async () => {
    const mine = await items('limited'); expect(mine.length).toBeGreaterThan(0); expect(mine.every((i) => i.agencyId === one || i.personal)).toBe(true); for (const as of ['owner', 'ops', 'ready', 'limited']) { const r = await call(as, 'GET', T); expect(r.body.missing, as).toEqual([]); expect(r.said).not.toContain(MEMBER); } expect((await call('owner', 'GET', `/api/console/search?q=${MEMBER}`)).body).toEqual({ groups: [], missing: [] });
  });

  it('counts what is new for this person until they have looked', async () => {
    const count = async () => (await call('ops', 'GET', `${T}/count`)).body.fresh; const list = await items('ops'); expect(await count()).toBe(list.filter((i) => i.mine && ['now', 'approval'].includes(i.group)).length); expect((await call('ops', 'POST', `${T}/seen`, { keys: list.map((i) => i.key) })).status).toBe(200); expect(await count()).toBe(0);
    await alert('zztest_other', 1, { to: who.owner!.id }); expect(await count()).toBe(0); await alert('zztest_new', 2); expect(await count()).toBe(1);
  });

  it('names a part that cannot be read, and keeps the rest', async () => {
    const { addWaiting } = await import('../../src/modules/platform-console/work/waiting.js'); const { addSearch } = await import('../../src/modules/platform-console/work/today.js'); addWaiting('zztest', { label: 'ZZTEST part', read: async () => { throw new Error('secret inner detail'); } }); addSearch('zztest', { label: 'ZZTEST finder', find: async () => { throw new Error('secret inner detail'); } });
    const r = await call('ops', 'GET', T); expect(r.status).toBe(200); expect(r.body.missing).toEqual(['ZZTEST part']); expect(r.body.items.length).toBeGreaterThan(0); expect(r.body.brief).toContain('Could not be loaded: ZZTEST part.'); expect(r.said).not.toContain('secret inner detail'); expect((await call('none', 'GET', T)).body.brief).toContain('Nothing else is known'); expect((await call('ops', 'GET', '/api/console/search?q=zztest')).body.missing).toEqual(['ZZTEST finder']);
    addWaiting('zztest', { read: async () => [] }); addSearch('zztest', { label: 'ZZTEST finder', needs: 'operations.manage', find: async (_o, text) => (text === 'needle' ? [{ name: 'Needle', to: '/console/needle' }] : []) }); expect((await call('ops', 'GET', '/api/console/search?q=Needle')).body.groups).toEqual([{ key: 'zztest', label: 'ZZTEST finder', found: [{ name: 'Needle', to: '/console/needle' }] }]); expect((await call('none', 'GET', '/api/console/search?q=Needle')).body.groups).toEqual([]);
  });

  it('finds agencies, health plans and packs that the Operator may open', async () => {
    const find = async (as: string, q: string) => Object.fromEntries((await call(as, 'GET', `/api/console/search?q=${encodeURIComponent(q)}`)).body.groups.map((g: any) => [g.key, g.found.map((f: any) => f.to)])); expect((await find('none', `two ${tag}`)).agencies).toEqual([`/console/agencies/${two}`]); expect((await find('none', `zztest-today-one-${tag}`)).agencies).toEqual([`/console/agencies/${one}`]); expect((await find('limited', `zztest ${tag}`)).agencies).toEqual([`/console/agencies/${one}`]);
    const { PLANS } = await import('../../src/modules/platform-console/registry.js'); expect((await find('none', PLANS[0]!.name)).plans).toContain(`/console/plan-profiles/${PLANS[0]!.id}`); const { listPacks } = await import('../../src/modules/platform-console/packs/store.js'); const [pack] = await listPacks(); expect((await find('owner', pack!.name)).packs).toBeDefined(); expect((await find('none', pack!.name)).packs).toBeUndefined(); expect(await find('owner', 'z')).toEqual({}); expect(await find('owner', '%%')).toEqual({});
  });

  it('mails the brief once on a weekday morning to those who asked, without a name of an agency', async () => {
    const { mailBriefs } = await import('../../src/modules/platform-console/work/today.js'); const mails = () => db.query<{ to: string; body: string; html: string }>(`select * from outbox_message where kind = 'operator_alert' and subject = 'SupportSync: your morning brief' and "to" = any($1::text[])`, [Object.values(who).map((w) => w.email)]); const set = (iso: string) => { vi.setSystemTime(new Date(iso)); };
    expect((await call('ops', 'POST', `${T}/brief`, { on: true })).body).toEqual({ on: true }); expect((await call('ops', 'GET', T)).body.mail).toEqual({ on: true, possible: true }); vi.useFakeTimers({ toFake: ['Date'] });
    try {
      for (const quiet of ['2027-01-09T16:00:00Z', '2027-01-11T13:00:00Z', '2027-01-11T22:00:00Z']) { set(quiet); await mailBriefs(); } expect(await mails()).toHaveLength(0); set('2027-01-11T16:00:00Z'); await Promise.all([mailBriefs(), mailBriefs()]); await mailBriefs(); const sent = await mails(); expect(sent.map((m) => m.to)).toEqual([who.ops!.email]); const said = JSON.stringify(sent[0]); expect(said).toContain('need'); expect(said).toContain('/console/today'); expect(said).not.toContain('ZZTEST'); expect(said).not.toContain(MEMBER);
      set('2027-01-12T16:00:00Z'); await mailBriefs(); expect(await mails()).toHaveLength(2);
    } finally { vi.useRealTimers(); } await call('ops', 'POST', `${T}/brief`, { on: false }); expect((await call('ops', 'GET', T)).body.mail.on).toBe(false);
  });
});
