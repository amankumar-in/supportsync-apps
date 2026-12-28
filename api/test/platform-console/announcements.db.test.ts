// Announcements, on a real database: whom they reach, the second person, versions, who has read them, and what staff see in the agency app. Every agency and person is made up.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const url = process.env.TEST_DATABASE_URL;
/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('announcements', () => {
  let app: any; let db: typeof import('../../src/db/client.js'); let today: string; let was: string | undefined; const tag = Date.now(); const PASS = 'violet-Harbor-lamp-1!'; const ROOT = '/api/console/announcements'; let n = 0;
  const who: Record<string, { id: string; email: string; cookie: string }> = {}; const ag: Record<string, { id: string; roles: Record<string, string> }> = {};
  const plus = (d: string, k: number) => new Date(Date.parse(`${d}T12:00:00Z`) + k * 864e5).toISOString().slice(0, 10);
  const call = async (as: string, method: string, path: string, payload?: any) => { const r = await app.inject({ method, url: path, headers: { cookie: who[as]!.cookie }, ...(payload === undefined ? {} : { payload }) }); return { status: r.statusCode as number, body: String(r.headers['content-type']).includes('json') ? r.json() : null, said: r.body as string }; };
  const audience = (over: any = {}) => ({ to: 'named', kinds: [], programs: [], plans: [], counties: [], packages: [], rings: [], agencies: [], ...over });
  const words = (over: any = {}) => ({ kind: 'news', title: `ZZTEST news ${tag}`, text: 'The calendar has a new view.', audience: audience({ agencies: [ag.one!.id] }), staff: [], starts_on: today, ends_on: plus(today, 14), ...over });
  const make = async (over: any = {}) => { const r = await call('owner', 'POST', ROOT, words(over)); expect(r.status, r.said).toBe(200); return r.body.id as string; };
  const staff = async (as: string) => { const r = await call(as, 'POST', '/api/actions/list_announcements', {}); expect(r.status, r.said).toBe(200); return (r.body.announcements ?? r.body.result?.announcements) as any[]; };
  /** The tables belong to the owner of the database, not to the app. */
  const owner = async (sql: string) => { const { asOwner } = await import('../../src/db/scope.js'); await asOwner(() => db.query(sql)); };
  const confirm = async (as: string) => expect((await call(as, 'POST', '/api/console/confirm', { password: PASS })).status).toBeLessThan(300);

  beforeAll(async () => {
    was = process.env.OPERATOR_TWO_STEP; for (const k of ['CONSOLE_HOST', 'ENVIRONMENT']) delete process.env[k];
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true', OPERATOR_TWO_STEP: 'off' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); await (await import('../../src/db/migrate.js')).runMigrations(); app = await (await import('../../src/app.js')).buildApp({ logger: false }); await (await import('../../src/platform/ddl.js')).syncObjectTables();
    today = (await import('../../src/lib/agency-date.js')).dayIn('America/Los_Angeles'); const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js');
    for (const k of ['one', 'two', 'three']) ag[k] = await createAgency({ name: `ZZTEST Announce ${k} ${tag}`, slug: `zztest-announce-${k}-${tag}`, timezone: 'America/Los_Angeles' });
    const sign = async (key: string, email: string, id: string) => { const r = await app.inject({ method: 'POST', url: '/api/auth/sign-in/email', headers: { 'x-forwarded-for': `10.8.0.${++n}` }, payload: { email, password: PASS } }); who[key] = { id, email, cookie: [r.headers['set-cookie']].flat().map((c) => String(c).split(';')[0]).join('; ') }; };
    for (const [key, name, role, keys, scope] of [['owner', 'ZZTEST Owner', 'admin', [], null], ['second', 'ZZTEST Second', 'operator', ['operations.manage'], null], ['limited', 'ZZTEST Limited', 'operator', ['operations.manage'], 'two'], ['none', 'ZZTEST Nokey', 'operator', ['audit.view'], null]] as const) {
      const email = `${key}@announce${tag}.test`; const id = await addUserToAgency({ agencyId: ag.three!.id, roleId: ag.three!.roles.agency_admin!, name, email, password: PASS }); await db.query(`insert into platform_admin (user_id, role) values ($1, $2)`, [id, role]);
      await db.query(`insert into pc_operator (user_id, keys, scope_agency_id) values ($1, $2, $3) on conflict (user_id) do update set keys = excluded.keys, scope_agency_id = excluded.scope_agency_id`, [id, keys, scope ? ag[scope]!.id : null]); await sign(key, email, id);
    }
    for (const [key, at, role] of [['admin1', 'one', 'agency_admin'], ['care1', 'one', 'care_manager'], ['bill1', 'one', 'billing_specialist'], ['admin2', 'two', 'agency_admin']] as const) { const email = `${key}@announce${tag}.test`; await sign(key, email, await addUserToAgency({ agencyId: ag[at]!.id, roleId: ag[at]!.roles[role]!, name: `ZZTEST ${key}`, email, password: PASS })); }
    // A real agency asks everybody for a second step; its administrator allowed the authenticator app.
    await db.query(`update agency set settings = jsonb_set(coalesce(settings, '{}'), '{security}', '{"passwordSignIn":true}') where id = any($1::uuid[])`, [Object.values(ag).map((a) => a.id)]);
    await db.query(`update "user" set two_factor_enabled = true where id = any($1::text[])`, [Object.values(who).map((w) => w.id)]); await db.query(`delete from session_fact where user_id = any($1::text[])`, [Object.values(who).map((w) => w.id)]);
  }, 180_000);
  afterAll(async () => {
    if (was === undefined) delete process.env.OPERATOR_TWO_STEP; else process.env.OPERATOR_TWO_STEP = was; const mine = Object.values(who).map((w) => w.id);
    await db?.query(`delete from pc_announcement where made_by = any($1::text[])`, [mine]).catch(() => undefined); await db?.query(`delete from pc_approval where asked_by = any($1::text[])`, [mine]).catch(() => undefined); for (const t of ['pc_operator', 'platform_admin']) await db?.query(`delete from ${t} where user_id = any($1::text[])`, [mine]).catch(() => undefined);
    await db?.query(`update agency set status = 'closed', settings = settings #- '{platform,kind}' where id = any($1::uuid[])`, [Object.values(ag).map((a) => a.id)]).catch(() => undefined); await app?.close(); await db?.pool.end().catch(() => undefined);
  });

  it('refuses an Operator without the permission on every change, and one of a single agency everything that is not theirs', async () => {
    const id = await make(); const routes: Array<[string, string, any?]> = [['POST', ROOT, words()], ['POST', `${ROOT}/preview`, { audience: audience({ to: 'all' }), staff: [] }], ['POST', `${ROOT}/${id}/send`, {}], ['POST', `${ROOT}/${id}/correct`, {}], ['POST', `${ROOT}/${id}/down`, { reason: 'A test' }], ['DELETE', `${ROOT}/${id}`]];
    for (const [m, p, b] of routes) { const none = await call('none', m, p, b); expect(none.status, p).toBe(403); expect(none.said).toContain('does not have this permission'); const limited = await call('limited', m, p, b); expect([403, 404], `${m} ${p}`).toContain(limited.status); const agency = await call('admin1', m, p, b); expect(agency.status, p).toBe(403); }
    expect((await call('limited', 'GET', `${ROOT}/${id}`)).status).toBe(404); const seen = (await call('limited', 'GET', ROOT)).body; expect(seen.announcements).toEqual([]); expect(seen.choices.agencies.map((a: any) => a.value)).toEqual([ag.two!.id]);
    const own = await call('limited', 'POST', ROOT, words({ audience: audience({ agencies: [ag.two!.id] }) })); expect(own.status, own.said).toBe(200); expect((await call('limited', 'GET', ROOT)).body.announcements).toHaveLength(1); expect((await call('none', 'GET', ROOT)).status).toBe(200); expect((await call('owner', 'DELETE', `${ROOT}/${id}`)).status).toBe(200);
  }, 60_000);

  it('counts agencies and people before it is sent, by rule and by work', async () => {
    const look = async (a: any, s: string[] = []) => (await call('owner', 'POST', `${ROOT}/preview`, { audience: audience(a), staff: s })); const both = [ag.one!.id, ag.two!.id];
    expect((await look({ agencies: both })).body).toMatchObject({ people: 4, needs_approval: false }); expect((await look({ agencies: both }, ['billing'])).body).toMatchObject({ people: 1 }); expect((await look({ agencies: both }, ['admins', 'billing'])).body.people).toBe(3);
    await db.query(`insert into pc_cell (agency_id, plan_id, program, created_at) values ($1, 'zztest_plan', 'zztest_program', now())`, [ag.one!.id]); await db.query(`insert into o_site (id, agency_id, name, county, created_at, updated_at) values (gen_random_uuid(), $1, 'ZZTEST Site', 'ZZTEST County', now(), now())`, [ag.two!.id]);
    expect((await look({ to: 'some', plans: ['zztest_plan'] })).body.agencies.map((a: any) => a.id)).toEqual([ag.one!.id]); expect((await look({ to: 'some', programs: ['zztest_program'] })).body.agencies.map((a: any) => a.id)).toEqual([ag.one!.id]); expect((await look({ to: 'some', counties: ['ZZTEST County'] })).body.agencies.map((a: any) => a.id)).toEqual([ag.two!.id]);
    expect((await look({ to: 'some', plans: ['zztest_plan'], counties: ['ZZTEST County'] })).body.agencies).toEqual([]); expect((await look({ to: 'some' })).status).toBe(400); expect((await look({})).status).toBe(400); expect((await look({ to: 'all' })).body.agencies.map((a: any) => a.id)).toEqual(expect.arrayContaining(both));
  }, 40_000);

  it('refuses what does not belong in an announcement', async () => {
    for (const [over, why] of [[{ text: 'Look at 123-45-6789 today' }, 'number that identifies'], [{ text: 'Write to a@b.test' }, 'email address'], [{ link: 'javascript:alert(1)' }, 'app address'], [{ link: 'http://x.test' }, 'app address'], [{ link: '//x.test' }, 'app address'], [{ kind: 'action', link: '/calendar' }, 'Act by is required'], [{ kind: 'action', act_by: '2999-01-01' }, 'Link is required'], [{ ends_on: plus(today, -1) }, 'before the start'], [{ ends_on: plus(today, 500) }, 'within a year']] as const) { const r = await call('owner', 'POST', ROOT, words(over)); expect(r.status, why).toBe(400); expect(r.said).toContain(why); }
  });

  it('stands in the agency app for the right people, until each has read it', async () => {
    const id = await make({ staff: ['billing'], must_read: true, kind: 'action', act_by: plus(today, 5), link: '/billing' }); expect(await staff('bill1')).toEqual([]); const sent = await call('owner', 'POST', `${ROOT}/${id}/send`, {}); expect(sent.body, sent.said).toMatchObject({ state: 'sent', agencies: 1, people: 1 });
    expect(await staff('bill1')).toMatchObject([{ id, read: false, must_read: true, act_by: plus(today, 5), link: '/billing' }]); for (const as of ['care1', 'admin1', 'admin2']) expect((await staff(as)).map((a) => a.id)).not.toContain(id);
    expect((await call('care1', 'POST', `/api/announcements/${id}/read`, {})).status).toBe(404); for (let k = 0; k < 2; k++) expect((await call('bill1', 'POST', `/api/announcements/${id}/read`, {})).status).toBe(200); expect((await staff('bill1'))[0].read).toBe(true);
    const page = (await call('owner', 'GET', `${ROOT}/${id}`)); expect(page.body.reads).toMatchObject([{ agency_id: ag.one!.id, people: 1, read: 1, admins: 0 }]); expect(page.said).not.toContain('ZZTEST bill1');
    expect((await call('owner', 'POST', ROOT, { ...words(), id })).status).toBe(409); expect((await call('owner', 'DELETE', `${ROOT}/${id}`)).status).toBe(409); expect((await call('owner', 'POST', `${ROOT}/${id}/send`, {})).status).toBe(409);
    expect(await db.query(`select 1 from audit_event where agency_id = $1 and summary like '%announcement to staff%'`, [ag.one!.id]).catch(async () => db.query(`select 1 from audit_log where agency_id = $1 and summary like '%announcement to staff%'`, [ag.one!.id]))).not.toEqual([]);
    const down = await call('owner', 'POST', `${ROOT}/${id}/down`, { reason: 'ZZTEST reason' }); expect(down.status, down.said).toBe(200); expect(await staff('bill1')).toEqual([]); expect((await call('owner', 'POST', `${ROOT}/${id}/down`, { reason: 'Again' })).status).toBe(409);
  }, 40_000);

  it('marks a rule change as told only for an Operator of all agencies', async () => {
    const change = async () => (await db.query<{ id: string }>(`insert into pc_change (title, what, publisher, source_title, found_on, state, certainty, created_by_name, created_at, updated_at) values ('ZZTEST change', 'x', 'x', 'x', $1, 'confirmed', 'document', 'ZZTEST', now(), now()) returning id`, [today]))[0]!.id; const state = async (id: string) => (await db.query<{ state: string }>(`select state from pc_change where id = $1`, [id]))[0]!.state;
    for (const [as, after] of [['limited', 'confirmed'], ['owner', 'handed_out']] as const) { const id = await change(); const a = await call(as, 'POST', ROOT, words({ audience: audience({ agencies: [ag.two!.id] }), change_ref: id })); expect(a.status, a.said).toBe(200); expect((await call(as, 'POST', `${ROOT}/${a.body.id}/send`, {})).body.state).toBe('sent'); expect(await state(id), as).toBe(after); await call(as, 'POST', `${ROOT}/${a.body.id}/down`, { reason: 'ZZTEST over' }); await db.query(`delete from pc_change where id = $1`, [id]); }
  }, 40_000);

  it('is not shown before its start or after its end', async () => {
    const id = await make({ starts_on: plus(today, 2), ends_on: plus(today, 4) }); expect((await call('owner', 'POST', `${ROOT}/${id}/send`, {})).status).toBe(200); expect((await staff('care1')).map((a) => a.id)).not.toContain(id); expect((await call('owner', 'GET', `${ROOT}/${id}`)).body.announcement.state).toBe('planned');
    await db.query(`update pc_announcement set starts_on = $2, ends_on = $2 where id = $1`, [id, plus(today, -1)]); expect((await staff('care1')).map((a) => a.id)).not.toContain(id); expect((await call('owner', 'GET', `${ROOT}/${id}`)).body.announcement.state).toBe('ended');
  }, 40_000);

  it('replaces a sent one with a correction that says so', async () => {
    const id = await make({ title: `ZZTEST first ${tag}` }); await call('owner', 'POST', `${ROOT}/${id}/send`, {}); await call('care1', 'POST', `/api/announcements/${id}/read`, {});
    const [a, b] = await Promise.all([call('owner', 'POST', `${ROOT}/${id}/correct`, {}), call('second', 'POST', `${ROOT}/${id}/correct`, {})]); const next = (a.body?.id && a.status === 200 ? a : b).body.id as string; expect([a.status, b.status]).toContain(200); expect((await db.query(`select 1 from pc_announcement where thread_id = $1`, [id]))).toHaveLength(2);
    expect((await staff('care1')).map((x) => x.id)).toContain(id); const lacks = await call('owner', 'POST', `${ROOT}/${next}/send`, {}); expect(lacks.status).toBe(400); expect(lacks.said).toContain('What was corrected');
    expect((await call('owner', 'POST', ROOT, { ...words({ title: `ZZTEST first ${tag}`, correction: 'The day was wrong' }), id: next })).status).toBe(200); expect((await call('owner', 'POST', `${ROOT}/${next}/send`, {})).status).toBe(200);
    const now = await staff('care1'); expect(now.map((x) => x.id)).not.toContain(id); expect(now.find((x) => x.id === next)).toMatchObject({ correction: 'The day was wrong', read: false }); expect((await call('owner', 'GET', `${ROOT}/${next}`)).body.versions.map((v: any) => v.state)).toEqual(['sent', 'replaced']);
  }, 40_000);

  it('asks a second person when more than one real agency hears it, and checks again before it goes out', async () => {
    const real = (on: boolean) => db.query(`update agency set settings = jsonb_set(coalesce(settings, '{}'), '{platform}', coalesce(settings->'platform', '{}') || $2::jsonb) where id = any($1::uuid[])`, [[ag.one!.id, ag.two!.id], JSON.stringify({ kind: on ? 'production' : 'demo' })]); await real(true);
    try {
      const to = { audience: audience({ to: 'some', kinds: ['production'], agencies: [] }), title: `ZZTEST real ${tag}`, must_read: true }; const id = await make(to); await db.query(`delete from pc_confirm where user_id = any($1::text[])`, [[who.owner!.id, who.second!.id]]);
      const asks = await call('owner', 'POST', `${ROOT}/${id}/send`, {}); expect(asks.body.code).toBe('confirm_identity'); await confirm('owner'); const r = await call('owner', 'POST', `${ROOT}/${id}/send`, {}); expect(r.body, r.said).toMatchObject({ state: 'waiting' }); expect((await call('owner', 'POST', ROOT, { ...words(to), id })).status).toBe(409);
      const open = async () => (await db.query<{ id: string }>(`select id from pc_approval where kind = 'announcement' and payload->>'id' = $1 and state in ('waiting', 'failed')`, [id]))[0]!.id; const first = await open(); await confirm('second'); expect((await call('owner', 'POST', `/api/console/approvals/${first}/approve`, {})).status).toBe(403); expect((await staff('admin1')).map((x) => x.id)).not.toContain(id);
      // Another agency became a real one meanwhile: nobody approved that.
      await db.query(`update agency set settings = jsonb_set(coalesce(settings, '{}'), '{platform}', coalesce(settings->'platform', '{}') || '{"kind":"production"}') where id = $1`, [ag.three!.id]); expect((await call('second', 'POST', `/api/console/approvals/${first}/approve`, {})).body).toMatchObject({ state: 'failed' }); expect((await staff('admin1')).map((x) => x.id)).not.toContain(id);
      expect((await call('owner', 'POST', `/api/console/approvals/${first}/withdraw`, {})).status).toBe(200); expect((await call('owner', 'GET', `${ROOT}/${id}`)).body.announcement.state).toBe('draft'); await db.query(`update agency set settings = settings #- '{platform,kind}' where id = $1`, [ag.three!.id]);
      expect((await call('owner', 'POST', `${ROOT}/${id}/send`, {})).body.state).toBe('waiting'); const done = await call('second', 'POST', `/api/console/approvals/${await open()}/approve`, {}); expect(done.body, done.said).toMatchObject({ state: 'done' }); for (const as of ['admin1', 'care1', 'admin2']) expect((await staff(as)).map((x) => x.id)).toContain(id);
      const { waitingFor } = await import('../../src/modules/platform-console/work/waiting.js'); const { across } = await import('../../src/db/scope.js'); const wait = async () => (await across('console', () => waitingFor({ user: who.owner, can: () => true, scopeAgencyId: null, keys: new Set() } as any))).items.filter((x) => x.key === `announcement:${id}`);
      expect(await wait()).toEqual([]); await db.query(`update pc_announcement set starts_on = $2 where id = $1`, [id, plus(today, -3)]); expect(await wait()).toMatchObject([{ group: 'agency', title: expect.stringContaining('Administrators of 2 agencies') }]);
      await call('admin1', 'POST', `/api/announcements/${id}/read`, {}); expect(await wait()).toMatchObject([{ agencyId: ag.two!.id }]); await call('admin2', 'POST', `/api/announcements/${id}/read`, {}); expect(await wait()).toEqual([]);
    } finally { await real(false); await db.query(`update agency set settings = settings #- '{platform,kind}' where id = any($1::uuid[])`, [Object.values(ag).map((a) => a.id)]); }
  }, 60_000);

  it('sends no email for an agency with made-up records', async () => {
    const id = await make({ email_admins: true }); expect((await call('owner', 'POST', `${ROOT}/${id}/send`, {})).status).toBe(200); expect(await db.query(`select 1 from outbox_message where meta->>'announcement' = $1`, [id])).toEqual([]);
    const real = JSON.stringify({ kind: 'production', baaReference: 'ZZTEST-BAA' }); await db.query(`update agency set settings = jsonb_set(coalesce(settings, '{}'), '{platform}', $2::jsonb) where id = $1`, [ag.one!.id, real]);
    try { const next = await make({ email_admins: true, starts_on: plus(today, 1) }); const sent = await call('owner', 'POST', `${ROOT}/${next}/send`, {}); expect(sent.status, sent.said).toBe(200); expect(await db.query(`select "to", status from outbox_message where meta->>'announcement' = $1`, [next])).toEqual([{ to: who.admin1!.email, status: 'queued' }]);
      await call('owner', 'POST', `${ROOT}/${next}/down`, { reason: 'ZZTEST' }); expect(await db.query(`select status from outbox_message where meta->>'announcement' = $1`, [next])).toEqual([{ status: 'cancelled' }]); } finally { await db.query(`update agency set settings = settings - 'platform' where id = $1`, [ag.one!.id]); }
  }, 40_000);

  it('counts a confirmed rule change as told once its announcement is out, and leaves an unconfirmed one alone', async () => {
    const change = async (state: string) => (await db.query<{ id: string }>(`insert into pc_change (title, what, publisher, source_title, found_on, certainty, state, created_by_name, created_at, updated_at) values ($1, 'ZZTEST what', 'ZZTEST publisher', 'ZZTEST source', $2, 'probable', $3, 'ZZTEST', now(), now()) returning id`, [`ZZTEST change ${state} ${tag}`, today, state]))[0]!.id; const of = async (id: string) => (await db.query<{ state: string }>(`select state from pc_change where id = $1`, [id]))[0]!.state;
    const sure = await change('confirmed'); const not = await change('found');
    try { for (const [ref, after] of [[sure, 'handed_out'], [not, 'found']] as const) { const id = await make({ change_ref: ref }); expect(await of(ref)).not.toBe('handed_out'); expect((await call('owner', 'POST', `${ROOT}/${id}/send`, {})).body).toMatchObject({ state: 'sent' }); expect(await of(ref)).toBe(after); } } finally { await db.query(`delete from pc_change where id = any($1::uuid[])`, [[sure, not]]); }
  }, 40_000);

  describe('a correction', () => {
    const real = (on: boolean) => db.query(`update agency set settings = jsonb_set(coalesce(settings, '{}'), '{platform}', $2::jsonb) where id = any($1::uuid[])`, [[ag.one!.id, ag.two!.id], JSON.stringify(on ? { kind: 'production', baaReference: 'ZZTEST-BAA' } : {})]);
    const forget = () => db.query(`delete from pc_confirm where user_id = any($1::text[])`, [[who.owner!.id, who.second!.id, who.limited!.id]]); const stateOf = async (id: string) => (await db.query<{ state: string }>(`select state from pc_announcement where id = $1`, [id]))[0]!.state;
    const approve = async (id: string) => { const [p] = await db.query<{ id: string }>(`select id from pc_approval where kind = 'announcement' and payload->>'id' = $1 and state = 'waiting'`, [id]); await confirm('second'); return call('second', 'POST', `/api/console/approvals/${p!.id}/approve`, {}); };
    const both = () => audience({ agencies: [ag.one!.id, ag.two!.id] }); const narrow = async (id: string, over: any = {}) => { const next = (await call('owner', 'POST', `${ROOT}/${id}/correct`, {})).body.id as string; const r = await call('owner', 'POST', ROOT, { ...words({ correction: 'ZZTEST fewer', ...over }), id: next }); expect(r.status, r.said).toBe(200); return next; };

    it('stops the email of the version it replaces, and needs a second person when it takes that away from real agencies', async () => {
      await real(true);
      try {
        await confirm('owner'); const id = await make({ audience: both(), email_admins: true, starts_on: plus(today, 1) }); expect((await call('owner', 'POST', `${ROOT}/${id}/send`, {})).body).toMatchObject({ state: 'waiting' }); expect((await approve(id)).body).toMatchObject({ state: 'done' });
        const mails = () => db.query(`select distinct status from outbox_message where meta->>'announcement' = $1`, [id]); expect(await mails()).toEqual([{ status: 'queued' }]); const next = await narrow(id, { starts_on: plus(today, 1) });
        const look = await call('owner', 'POST', `${ROOT}/preview`, { audience: audience({ agencies: [ag.one!.id] }), staff: [], id: next }); expect(look.body).toMatchObject({ leaves: 1, needs_approval: true }); expect(look.body.agencies).toHaveLength(1);
        await forget(); expect((await call('owner', 'POST', `${ROOT}/${next}/send`, {})).body.code).toBe('confirm_identity'); await confirm('owner'); expect((await call('owner', 'POST', `${ROOT}/${next}/send`, {})).body).toMatchObject({ state: 'waiting', agencies: 1 }); expect(await stateOf(id)).toBe('sent'); expect(await mails()).toEqual([{ status: 'queued' }]);
        const [p] = await db.query<{ changes: any }>(`select changes from pc_approval where payload->>'id' = $1`, [next]); expect(p!.changes).toEqual(expect.arrayContaining([expect.objectContaining({ what: 'No longer shown at', after: '1 agency, 1 real agency' })])); expect((await approve(next)).body).toMatchObject({ state: 'done' }); expect(await stateOf(id)).toBe('replaced'); expect(await mails()).toEqual([{ status: 'cancelled' }]);
        expect(await db.query(`select 1 from pc_audit where target = $1 and agency_id = $2 and action = 'announcement.down'`, [next, ag.two!.id])).toHaveLength(1);
      } finally { await real(false); }
    }, 60_000);

    it('keeps an Operator of one agency away from a version that stands at others, and shows them nothing of others', async () => {
      await confirm('owner'); const id = await make({ audience: both() }); expect((await call('owner', 'POST', `${ROOT}/${id}/send`, {})).status).toBe(200); const next = await narrow(id, { audience: audience({ agencies: [ag.two!.id] }) });
      for (const [m, p, b] of [['GET', `${ROOT}/${next}`], ['POST', `${ROOT}/${next}/send`, {}], ['DELETE', `${ROOT}/${next}`]] as Array<[string, string, any?]>) expect((await call('limited', m, p, b)).status, p).toBe(404); expect((await call('limited', 'GET', ROOT)).body.announcements.map((a: any) => a.id)).not.toContain(next); expect(await stateOf(id)).toBe('sent');
      expect((await call('owner', 'POST', `${ROOT}/${next}/send`, {})).status).toBe(200); const seen = await call('limited', 'GET', `${ROOT}/${next}`); expect(seen.status).toBe(200); expect(seen.body.versions.map((v: any) => v.id)).toEqual([next]);
      await db.query(`insert into o_site (id, agency_id, name, county, created_at, updated_at) values (gen_random_uuid(), $1, 'ZZTEST Site', 'ZZTEST Elsewhere', now(), now())`, [ag.one!.id]); expect((await call('owner', 'GET', ROOT)).body.choices.counties).toContain('ZZTEST Elsewhere'); expect((await call('limited', 'GET', ROOT)).body.choices).toMatchObject({ counties: [], rings: null });
    }, 40_000);

    it('leaves everything as it was when one part of the sending fails', async () => {
      const id = await make(); expect((await call('owner', 'POST', `${ROOT}/${id}/send`, {})).status).toBe(200); const next = await narrow(id); await owner(`create or replace function zztest_stop() returns trigger language plpgsql as $f$ begin if new.action = 'announcement.send' then raise exception 'ZZTEST'; end if; return new; end $f$`); await owner(`create trigger zztest_stop before insert on pc_audit for each row execute function zztest_stop()`);
      try { expect((await call('owner', 'POST', `${ROOT}/${next}/send`, {})).status).toBe(500); } finally { await owner(`drop trigger zztest_stop on pc_audit`); await owner(`drop function zztest_stop()`); }
      expect([await stateOf(id), await stateOf(next)]).toEqual(['sent', 'draft']); expect((await call('owner', 'POST', `${ROOT}/${next}/send`, {})).status).toBe(200);
    }, 40_000);

    it('asks for the password before it is taken down from more than one agency', async () => {
      await confirm('owner'); const id = await make({ audience: both() }); expect((await call('owner', 'POST', `${ROOT}/${id}/send`, {})).status).toBe(200); await forget(); expect((await call('owner', 'POST', `${ROOT}/${id}/down`, { reason: 'ZZTEST' })).body.code).toBe('confirm_identity'); expect(await stateOf(id)).toBe('sent'); await confirm('owner'); expect((await call('owner', 'POST', `${ROOT}/${id}/down`, { reason: 'ZZTEST' })).status).toBe(200);
    }, 40_000);
  });
});
