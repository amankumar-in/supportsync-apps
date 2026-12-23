// Records with a sensitive tag (Part 2, sensitive services, minor consent): the database keeps them back and seals their words, and a person opens them with a
// reason only after the privacy officer approved the tag for them. Every person is fictional.
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const url = process.env.TEST_DATABASE_URL; const PASS = 'violet-Harbor-lamp-42'; const MARK = 'Zztestsecretwords';
/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('records with a sensitive tag', () => {
  let app: Awaited<ReturnType<typeof import('../../src/app.js')['buildApp']>>; let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js'); let scope: typeof import('../../src/db/scope.js'); let agencyId: string; let sys: any; let raw: pg.Pool; let n = 0;
  const people: Record<string, { id: string; cookie: string }> = {}; const roles: Record<string, string> = {}; let member = ''; let other = ''; let episode = ''; let tagged = ''; let plain = ''; let visit = '';
  const call = async (who: string, method: string, path: string, payload?: unknown, headers: Record<string, string> = {}) => { const r = await app.inject({ method: method as 'GET', url: path, headers: { cookie: people[who]!.cookie, 'x-agency-id': agencyId, ...headers }, ...(payload === undefined ? {} : { payload: payload as object }) }); let b: any = null; try { b = JSON.parse(r.payload); } catch { /* a file */ } return { s: r.statusCode, b, text: r.payload }; };
  const act = (who: string, name: string, input: unknown, headers: Record<string, string> = {}) => call(who, 'POST', `/api/actions/${name}`, input, headers);
  /** As work of a request that opened nothing. */
  const closed = <T>(run: () => Promise<T>): Promise<T> => scope.runScope(scope.requestScope(null), async () => { scope.enterAgency(agencyId); return run(); });
  const make = async (object: string, data: Record<string, unknown>) => (await engine.createRecord(sys, object, data, { system: true, skipHooks: true })).id;
  const note = (more: Record<string, unknown> = {}) => make('note', { member_id: member, episode_id: episode, type: 'care_coordination', status: 'draft', narrative: `${MARK} narrative`, author_id: people.ana!.id, service_date: '2026-01-02', ...more });
  const REASON = { reason: '', details: 'Needed for the visit this afternoon.' };
  const open = async (who: string) => { const r = await act(who, 'open_restricted_records', { member_id: member, ...REASON }); return r; };

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' }); raw = new pg.Pool({ connectionString: url, max: 2 });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); scope = await import('../../src/db/scope.js'); engine = await import('../../src/platform/engine.js'); await (await import('../../src/db/migrate.js')).runMigrations(); const { syncObjectTables } = await import('../../src/platform/ddl.js'); await syncObjectTables(); app = await (await import('../../src/app.js')).buildApp({ logger: false }); await syncObjectTables();
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const slug = `zztest-tags-${Date.now()}`; const agency = await createAgency({ name: 'ZZTEST Tags Agency', slug, timezone: 'America/Los_Angeles' }); agencyId = agency.id; Object.assign(roles, agency.roles);
    for (const [key, role] of [['officer', 'agency_admin'], ['ana', 'care_manager'], ['nell', 'care_manager'], ['clin', 'clinician'], ['billing', 'billing_specialist']] as const) {
      const email = `${key}@${slug}.test`; const id = await addUserToAgency({ agencyId, roleId: agency.roles[role]!, name: `ZZTEST ${key}`, email, password: PASS });
      const r = await app.inject({ method: 'POST', url: '/api/auth/sign-in/email', headers: { 'x-forwarded-for': `10.8.0.${++n}`, origin: 'http://localhost:5173' }, payload: { email, password: PASS } }); people[key] = { id, cookie: r.cookies.map((c) => `${c.name}=${c.value}`).join('; ') };
    }
    sys = await (await import('../../src/modules/workflow/store.js')).systemCtx(agencyId); const own = { date_of_birth: '1980-01-01', care_manager_id: people.ana!.id, owner_id: people.ana!.id, status: 'active' };
    await db.query(`update role set record_access = 'all' where agency_id = $1`, [agencyId]);
    member = await make('member', { first_name: 'Zztest', last_name: 'Adult', ...own }); other = await make('member', { first_name: 'Zztest', last_name: 'Second', ...own });
    const program = await make('program', { name: 'ZZTEST ECM', type: 'ecm' }); episode = await make('episode', { member_id: member, program_id: program, stage: 'enrolled', care_manager_id: people.ana!.id });
    tagged = await note(); plain = await note({ narrative: 'Zztest ordinary' }); REASON.reason = (await db.query<{ v: string }>(`select 1 as v`)) && (await engine.picklistOptions(agencyId, 'restricted_open_reason'))[0]!.value;
  }, 180_000);
  afterAll(async () => { await app?.close(); await raw?.end(); await db?.pool.end().catch(() => undefined); });

  it('has the rule on every table that can hold a tag', async () => {
    expect(await (await import('../../src/db/isolation.js')).isolationProblems()).toEqual([]);
    const { rows } = await raw.query(`select c.relname from pg_class c join pg_attribute a on a.attrelid = c.oid and a.attname = 'sensitive_tags' where c.relkind = 'r' and not exists (select 1 from pg_trigger t where t.tgrelid = c.oid and t.tgname = 'zz_seal')`); expect(rows).toEqual([]);
    expect((await raw.query(`select count(*)::int as n from pg_policy where polname = 'tagged_rows'`)).rows[0].n).toBeGreaterThan(12);
    // Every table that keeps words of a tagged record is there and takes its tags, and the rule lets the database read a long list in parallel.
    const { TAG_CHILDREN, TAG_RECORDS } = await import('../../src/db/tags.js'); const has = new Set((await raw.query(`select tgrelid::regclass::text || ':' || tgname as t from pg_trigger where tgname in ('tags_from_parent','tags_from_record')`)).rows.map((x) => x.t));
    for (const t of Object.keys(TAG_CHILDREN)) expect(has, t).toContain(`${t}:tags_from_parent`); for (const t of Object.keys(TAG_RECORDS)) expect(has, t).toContain(`${t}:tags_from_record`);
    expect((await raw.query(`select proparallel from pg_proc where proname = 'ss_tags_open'`)).rows[0].proparallel).toBe('s');
  });

  it('lets nobody tag or open anything before the privacy officer approved it', async () => {
    const list = await act('officer', 'list_tag_approvals', {}); expect(list.s, list.text.slice(0, 300)).toBe(200); expect(JSON.stringify(list.b)).not.toContain('"approved"');
    const cm = list.b.roles.find((r: any) => r.id === roles.care_manager); expect(cm.tags.mental_health.state).toBe('proposed'); expect(cm.tags.hiv.state).toBe('none');
    expect((await act('ana', 'list_tag_approvals', {})).s).toBe(403); expect((await act('ana', 'add_sensitive_tags', { object: 'note', record_id: tagged, tags: ['part2'] })).s).toBe(403);
    expect((await act('officer', 'decide_tag_approval', { tag: 'part2', user_id: people.officer!.id, approved: true })).s).toBe(403);
    expect((await act('officer', 'decide_tag_approval', { tag: 'part2', role_id: roles.care_manager, approved: true })).s).toBe(200); expect((await act('officer', 'decide_tag_approval', { tag: 'part2', user_id: people.nell!.id, approved: false, note: 'ZZTEST' })).s).toBe(200);
  });

  it('seals the words, with everything that was written about the record before', async () => {
    await engine.updateRecord(sys, 'note', tagged, { narrative: `${MARK} changed` }, { system: true }); await call('ana', 'POST', `/api/o/note/${tagged}/activity`, { type: 'note', body: `${MARK} comment` });
    const r = await act('ana', 'add_sensitive_tags', { object: 'note', record_id: tagged, tags: ['part2'] }); expect(r.s, r.text.slice(0, 300)).toBe(200);
    const left: string[] = []; for (const { t } of (await raw.query(`select c.relname as t from pg_class c join pg_attribute a on a.attrelid = c.oid and a.attname = 'agency_id' where c.relkind = 'r' and c.relnamespace = 'public'::regnamespace`)).rows) { const f = await raw.query(`select 1 from "${t}" x where agency_id = $1 and x::text ilike $2 limit 1`, [agencyId, `%${MARK}%`]); if (f.rowCount) left.push(t); }
    expect(left).toEqual([]);
    const [row] = await db.query<any>(`select narrative, sensitive, sensitive_tags from o_note where id = $1`, [tagged]); expect(row).toEqual({ narrative: `${MARK} changed`, sensitive: true, sensitive_tags: ['part2'] });
  });

  it('shows, counts and changes nothing of it without an opening', async () => {
    expect(await closed(() => db.query(`select id from o_note where member_id = $1`, [member]))).toEqual([{ id: plain }]); expect(await closed(() => db.query(`update o_note set status = status where id = $1 returning id`, [tagged]))).toEqual([]);
    for (const who of ['ana', 'nell', 'clin', 'officer']) {
      expect((await call(who, 'GET', `/api/o/note/${tagged}`)).s, who).toBe(404); const l = await call(who, 'POST', '/api/o/note/query', { filters: [{ field: 'member_id', op: 'eq', value: member }] }); expect(l.b.total, who).toBe(1); expect(l.text).not.toContain(tagged);
    }
    expect((await call('ana', 'POST', '/api/o/note/query', { filters: [{ field: 'sensitive_tags', op: 'is_not_empty' }] })).b.total).toBe(0);
  });

  it('says that there is something only to who may open it, and opens it with a reason', async () => {
    expect((await act('ana', 'get_restricted_records', { member_id: member })).b).toMatchObject({ present: true, opening: null }); for (const who of ['nell', 'clin', 'officer']) expect((await act(who, 'get_restricted_records', { member_id: member })).b, who).toEqual({ present: false });
    expect((await act('ana', 'get_restricted_records', { member_id: other })).b).toEqual({ present: false });
    const no = await open('nell'); const none = await act('ana', 'open_restricted_records', { member_id: other, ...REASON }); expect([no.s, none.s]).toEqual([404, 404]); expect(no.b.message).toBe(none.b.message);
    expect((await act('ana', 'open_restricted_records', { member_id: member, reason: REASON.reason, details: 'short' })).s).toBe(400);
    const o = await open('ana'); expect(o.s, o.text.slice(0, 300)).toBe(200); visit = o.b.id; const h = { 'x-restricted-open': visit };
    expect((await call('ana', 'GET', `/api/o/note/${tagged}`)).s).toBe(404); const seen = await call('ana', 'GET', `/api/o/note/${tagged}`, undefined, h); expect(seen.s, seen.text.slice(0, 300)).toBe(200); expect(seen.b.narrative).toBe(`${MARK} changed`);
    const l = await act('ana', 'list_restricted_records', { member_id: member }, h); expect(l.b.records.map((r: any) => r.id)).toEqual([tagged]); expect((await act('ana', 'list_restricted_records', { member_id: member })).s).toBe(403);
    // An opening belongs to one person and one member, and never widens a list over members, a search or a picker.
    expect((await call('nell', 'GET', `/api/o/note/${tagged}`, undefined, h)).s).toBe(404); expect((await call('ana', 'POST', '/api/o/note/query', {}, h)).text).not.toContain(tagged); expect((await call('ana', 'POST', '/api/o/note/lookup', { q: '' }, h)).text).not.toContain(tagged);
    const log = await db.query<any>(`select action, user_id, restricted, reason from audit_log where agency_id = $1 and action like 'restricted_%' order by id`, [agencyId]);
    expect(log.map((x) => [x.action, x.user_id])).toEqual([['restricted_refused', people.nell!.id], ['restricted_refused', people.ana!.id], ['restricted_opened', people.ana!.id]]); expect(log[2].reason).toContain(REASON.details);
    expect(await db.query(`select 1 from audit_log where agency_id = $1 and action = 'view' and record_id = $2 and restricted`, [agencyId, tagged])).toHaveLength(1);
  });

  it('closes sensitive services outside California, and everything when the approval or the opening ends', async () => {
    const h = { 'x-restricted-open': visit }; const sees = async (more = {}) => (await call('ana', 'GET', `/api/o/note/${tagged}`, undefined, { ...h, ...more })).s; expect(await sees({ 'cf-ipcountry': 'US', 'cf-region-code': 'NV' })).toBe(200);
    const s = await import('../../src/platform/sensitive.js'); expect(s.openFrom(['abortion', 'part2'], 'elsewhere')).toEqual(['part2']); expect(s.openFrom(['abortion', 'part2'], 'unknown')).toEqual(['part2']); expect(s.placeOf({ headers: { 'cf-ipcountry': 'US', 'cf-region-code': 'NV' } })).toBe('elsewhere'); expect(s.placeOf({ headers: { 'cf-ipcountry': 'MX' } })).toBe('elsewhere');
    await db.query(`update tag_opening set used_at = used_at - interval '31 minutes' where id = $1`, [visit]); expect(await sees()).toBe(404); await db.query(`update tag_opening set used_at = used_at + interval '31 minutes' where id = $1`, [visit]); expect(await sees()).toBe(200);
    await act('officer', 'decide_tag_approval', { tag: 'part2', role_id: roles.care_manager, approved: null }); expect(await sees()).toBe(404); await act('officer', 'decide_tag_approval', { tag: 'part2', role_id: roles.care_manager, approved: true }); expect(await sees()).toBe(200);
    await act('ana', 'close_restricted_records', { opening_id: visit }); expect(await sees()).toBe(404); visit = (await open('ana')).b.id;
  });

  it('gives what is added inside a tagged case its tags, and saves changes sealed', async () => {
    const h = { 'x-restricted-open': visit }; const e = await call('ana', 'PATCH', `/api/o/note/${tagged}`, { narrative: `${MARK} third` }, h); expect(e.s, e.text.slice(0, 300)).toBe(200); expect(e.b.narrative ?? '').toContain('third');
    expect((await raw.query(`select narrative from o_note where id = $1`, [tagged])).rows[0].narrative).toBe(`${MARK} third`); // The owner's account answers through the same reader of this process; the stored text is looked at as text of the row.
    expect((await raw.query(`select position('Zztest' in narrative) as p from o_note where id = $1`, [tagged])).rows[0].p).toBe(0);
    expect((await act('ana', 'add_sensitive_tags', { object: 'episode', record_id: episode, tags: ['part2'] })).s).toBe(200); expect((await db.query<any>(`select sensitive_tags from o_note where id = $1`, [plain]))[0].sensitive_tags).toEqual(['part2']);
    // A person who did not open the case cannot put anything in it; who opened it can, and what they add is tagged.
    const mine = { member_id: member, episode_id: episode, type: 'care_coordination', narrative: `${MARK} mine`, service_date: '2026-01-02' };
    const no = await call('ana', 'POST', '/api/o/note', mine); expect(no.s, no.text.slice(0, 200)).toBe(400); expect((await call('ana', 'PATCH', `/api/o/note/${tagged}`, { episode_id: episode, narrative: `${MARK} fourth` }, h)).s).toBe(200);
    const yes = await call('ana', 'POST', '/api/o/note', mine, h); expect(yes.s, yes.text.slice(0, 300)).toBe(201); expect((await db.query<any>(`select sensitive_tags from o_note where id = $1`, [yes.b.id]))[0].sensitive_tags).toEqual(['part2']);
    const added = await note({ narrative: `${MARK} later` }); expect((await db.query<any>(`select sensitive_tags, narrative from o_note where id = $1`, [added]))[0]).toEqual({ sensitive_tags: ['part2'], narrative: `${MARK} later` });
  });

  it('lets staff ask for a tag they are not approved for, and the privacy officer decide without opening the record', async () => {
    const id = await note({ member_id: other, episode_id: null, narrative: `${MARK} asked` }); const mine = await act('ana', 'get_tag_choices', {}); expect(mine.b.tags.filter((t: any) => t.approved).map((t: any) => t.key)).toEqual(['part2']);
    expect((await act('ana', 'ask_for_sensitive_tag', { object: 'note', record_id: id, reason: 'ZZTEST HIV result' })).s).toBe(200); const list = await act('officer', 'list_tag_approvals', {}); expect(list.b.requests).toHaveLength(1); expect(list.text).not.toContain(MARK);
    expect((await act('ana', 'decide_tag_request', { request_id: list.b.requests[0].id, tags: ['hiv'] })).s).toBe(403); expect((await act('officer', 'decide_tag_request', { request_id: list.b.requests[0].id, tags: [] })).s).toBe(400);
    const yes = await act('officer', 'decide_tag_request', { request_id: list.b.requests[0].id, tags: ['hiv'] }); expect(yes.s, yes.text.slice(0, 300)).toBe(200); expect((await db.query<any>(`select sensitive_tags from o_note where id = $1`, [id]))[0].sensitive_tags).toEqual(['hiv']);
    expect((await act('officer', 'decide_tag_request', { request_id: list.b.requests[0].id, tags: ['hiv'] })).s).toBe(409); expect((await db.query<any>(`select status from o_task where agency_id = $1 and source_key = $2`, [agencyId, `sensitive_tag:${id}:decide`]))[0].status).toBe('done');
  });

  it('counts only what a person does as use, and takes the opening from the address of a file', async () => {
    const before = (await db.query<any>(`select used_at from tag_opening where id = $1`, [visit]))[0].used_at; await db.query(`update tag_opening set used_at = used_at - interval '10 minutes' where id = $1`, [visit]); const idle = new Date(new Date(before).getTime() - 15 * 60_000).toISOString();
    const page = await call('ana', 'GET', `/api/o/note/${tagged}?restricted_open=${visit}`, undefined, { 'x-activity-at': idle }); expect(page.s).toBe(200); expect(new Date((await db.query<any>(`select used_at from tag_opening where id = $1`, [visit]))[0].used_at).getTime()).toBeLessThan(new Date(before).getTime() - 9 * 60_000);
    await call('ana', 'GET', `/api/o/note/${tagged}`, undefined, { 'x-restricted-open': visit }); expect(new Date((await db.query<any>(`select used_at from tag_opening where id = $1`, [visit]))[0].used_at).getTime()).toBeGreaterThanOrEqual(new Date(before).getTime());
  });

  it('takes a tag off only by the privacy officer, with a reason, and gives the words back', async () => {
    expect((await act('ana', 'remove_sensitive_tags', { object: 'note', record_id: tagged, tags: ['part2'], reason: 'Wrong record' })).s).toBe(403);
    await act('officer', 'decide_tag_approval', { tag: 'part2', role_id: roles.agency_admin, approved: true }); const o = await open('officer'); expect(o.s, o.text.slice(0, 200)).toBe(200); const h = { 'x-restricted-open': o.b.id };
    expect((await act('officer', 'remove_sensitive_tags', { object: 'note', record_id: tagged, tags: ['part2'] }, h)).s).toBe(400);
    const r = await act('officer', 'remove_sensitive_tags', { object: 'note', record_id: tagged, tags: ['part2'], reason: 'Wrong record' }, h); expect(r.s, r.text.slice(0, 300)).toBe(200);
    expect((await raw.query(`select position('${MARK}' in narrative) as p, sensitive_tags, sensitive from o_note where id = $1`, [tagged])).rows[0]).toEqual({ p: 1, sensitive_tags: null, sensitive: true });
    expect((await raw.query(`select position('${MARK}' in body) as p from activity where record_id = $1`, [tagged])).rows[0].p).toBe(1);
  });
  it('lets nobody approve their own role while somebody else can decide', async () => {
    const own = { tag: 'hiv', role_id: roles.agency_admin, approved: true }; expect((await act('officer', 'decide_tag_approval', own)).s).toBe(200);
    expect((await db.query<any>(`select summary from audit_log where agency_id = $1 and summary like 'Access to the tag HIV%' order by at desc limit 1`, [agencyId]))[0].summary).toContain('nobody else could decide');
    await db.query(`update role set permissions = array_append(permissions, 'privacy.grant_sensitive') where id = $1`, [roles.clinician]); const r = await act('officer', 'decide_tag_approval', own); expect(r.s).toBe(403); expect(r.text).toContain('your own role');
    expect((await act('officer', 'decide_tag_approval', { ...own, approved: null })).s).toBe(200);
  });
});
