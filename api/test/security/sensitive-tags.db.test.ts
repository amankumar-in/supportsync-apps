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
  const mode = async (on: boolean) => { const { settings } = (await call('officer', 'GET', '/api/compliance/settings')).b; return call('officer', 'PUT', '/api/compliance/settings', { ...settings, part2_mode: on }); };
  const REASON = { basis: 'program', reason: '', details: 'Needed for the visit this afternoon.' };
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
    // Substance use treatment records can be tagged once the agency is in Part 2 mode, and until then nobody is offered the tag (PLAT-052).
    expect(list.b.part2).toBe(false); expect(list.b.tags.map((t: any) => t.key)).not.toContain('part2'); expect((await act('officer', 'decide_tag_approval', { tag: 'part2', role_id: roles.care_manager, approved: true })).s).toBe(409);
    expect((await act('ana', 'get_tag_choices', {})).b.tags.map((t: any) => t.key)).not.toContain('part2');
    // A record about it that arrives from outside asks the privacy officer once, without a name.
    const { part2Arrived } = await import('../../src/modules/security/part2-mode.js'); await part2Arrived(sys); await part2Arrived(sys); const asked = await db.query<any>(`select subject, member_id, status from o_task where agency_id = $1 and source_key like 'part2_mode:%'`, [agencyId]); expect(asked).toEqual([{ subject: 'Decide whether your agency needs Part 2 mode', member_id: null, status: 'open' }]);
    const on = await mode(true); expect(on.s, on.text.slice(0, 300)).toBe(200); expect((await act('officer', 'list_tag_approvals', {})).b.part2).toBe(true);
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

  it('writes what was read of a restricted case before the answer leaves, and shows nothing when it cannot', async () => {
    const h = { 'x-restricted-open': visit }; const list = (object: string) => call('ana', 'POST', `/api/o/${object}/query`, {}, h); expect((await list('note')).s).toBe(200);
    expect((await db.query<any>(`select summary from audit_log where agency_id = $1 and user_id = $2 and action = 'view' and restricted and summary = 'Search notes'`, [agencyId, people.ana!.id]))).toHaveLength(1);
    const { asOwner } = await import('../../src/db/scope.js'); await asOwner(() => db.query(`alter table audit_log add constraint zz_stop check (summary is distinct from 'Search calendar') not valid`));
    try { const r = await list('calendar_event'); expect(r.s, r.text.slice(0, 200)).toBe(503); expect(r.b).toEqual({ code: 'not_recorded', message: 'This could not be opened, because the audit log is not available. Try again in a minute.' }); expect((await list('calendar_event')).s).toBe(503); } finally { await asOwner(() => db.query(`alter table audit_log drop constraint zz_stop`)); }
    expect((await list('calendar_event')).s).toBe(200);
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
  it('seals the words that the audit trail keeps beside a tagged record', async () => {
    const h = { 'x-restricted-open': visit }; expect((await call('ana', 'PATCH', `/api/o/note/${tagged}`, { narrative: `${MARK} audited words` }, h)).s).toBe(200);
    const kept = (await raw.query(`select body from audit_words where object = 'note' and record_id = $1`, [tagged])).rows;
    expect(kept.length).toBeGreaterThan(0); for (const r of kept) expect(Buffer.from(r.body, 'base64').toString('utf8')).not.toContain(MARK);
  });
  it('shows work on a tagged case only to who is approved for the tag, and gives it only to them (TASK-116, TASK-232)', async () => {
    // Ana's role is approved for the tag, Nell was refused it by name. Both may open every record otherwise.
    const words = { filters: [{ field: 'subject', op: 'contains', value: 'tagged case follow' }] };
    const task = (await engine.createRecord(sys, 'task', { subject: 'ZZTEST tagged case follow up', member_id: member, episode_id: episode, assignee_id: people.ana!.id, due_date: '2026-01-05', status: 'open' }, { system: true })).id;
    const seen = async (who: string) => ({
      list: (await call(who, 'POST', '/api/o/task/query', words)).b.total,
      search: (await call(who, 'GET', '/api/search?q=tagged%20case%20follow')).text.includes(task),
      page: (await call(who, 'GET', `/api/o/task/${task}`)).s === 200,
    });
    expect(await seen('nell')).toEqual({ list: 0, search: false, page: false });
    expect(await seen('ana')).toMatchObject({ list: 1, page: true });
    for (const path of ['/api/home/my-work', '/api/my-day', '/api/tasks/my']) expect((await call('ana', 'GET', path)).text, path).toContain(task);
    // A person cannot hand it to somebody who is not approved, and the product's own work goes to somebody who is.
    const no = await call('ana', 'PATCH', `/api/o/task/${task}`, { assignee_id: people.nell!.id }); expect(no.s, no.text.slice(0, 200)).toBe(400); expect(no.text).toContain('not approved');
    const made = await engine.createRecord(sys, 'task', { subject: 'ZZTEST made by the product', member_id: member, episode_id: episode, assignee_id: people.nell!.id, due_date: '2026-01-05' }, { system: true });
    expect(made.assignee_id).toBe(people.ana!.id);
    // The task keeps what its case is tagged with.
    expect((await db.query<any>(`select episode_tags from o_task where id = $1`, [task]))[0].episode_tags).toEqual(['part2']);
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
  it('ends an approval after its last day, tells the person, and says so in the audit trail', async () => {
    const day = async (n: number) => { const { addDays, dayIn } = await import('../../src/lib/agency-date.js'); return addDays(dayIn('America/Los_Angeles', (await import('../../src/lib/clock.js')).now()), n); }; const hiv = { tag: 'hiv', user_id: people.clin!.id }; const has = async () => (await act('clin', 'get_tag_choices', {})).b.tags.find((t: any) => t.key === 'hiv').approved;
    expect((await act('officer', 'decide_tag_approval', { ...hiv, approved: true, ends_on: await day(-1) })).s).toBe(400); expect((await act('officer', 'decide_tag_approval', { ...hiv, approved: false, ends_on: await day(5) })).s).toBe(400);
    expect((await act('officer', 'decide_tag_approval', { ...hiv, approved: true, ends_on: await day(0) })).s).toBe(200); expect(await has()).toBe(true); const line = (await act('officer', 'list_tag_approvals', {})).b; expect(JSON.stringify(line)).toContain(`"ends_on":"${await day(0)}"`);
    await db.query(`update tag_approval set ends_on = $2 where agency_id = $1 and tag = 'hiv' and user_id = $3 and ended_at is null`, [agencyId, await day(-1), people.clin!.id]); expect(await has()).toBe(false);
    const { endApprovals } = await import('../../src/modules/security/sensitive-records.js'); expect(await endApprovals(agencyId, await day(0))).toBe(1); expect(await endApprovals(agencyId, await day(0))).toBe(0);
    const told = await db.query<any>(`select title, body from notification where agency_id = $1 and user_id = $2`, [agencyId, people.clin!.id]); expect(told.map((x) => x.title)).toContain('Your access to some restricted records ended'); expect(JSON.stringify(told)).not.toMatch(/hiv/i);
    expect((await db.query<any>(`select summary from audit_log where agency_id = $1 and summary like '%ended on its end date'`, [agencyId]))[0].summary).toContain('HIV');
  });

  it('sends nothing of a tagged record to the AI, not even while the person has it open', async () => {
    const provider = await import('../../src/modules/assistant/provider.js'); const { env } = await import('../../src/env.js'); const before = { key: env.DEEPSEEK_API_KEY, on: env.ASSISTANT_ON }; const sent: string[] = [];
    Object.assign(env, { DEEPSEEK_API_KEY: 'stand-in-key', ASSISTANT_ON: true }); provider.setProviderFetch((async (_u: string, init: { body: string }) => { sent.push(init.body); return new Response(`data: ${JSON.stringify({ model: 'stand-in', choices: [{ delta: { content: '{}' }, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`); }) as unknown as typeof fetch);
    try {
      // A member with a tagged case and everything in it, signed two days ago, next to an ordinary note. The mark stands in the tagged ones only.
      const at = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString(); const m = await make('member', { first_name: 'Zztest', last_name: 'Third', date_of_birth: '1980-01-01', status: 'active', care_manager_id: people.ana!.id, owner_id: people.ana!.id, pronouns: 'they_them' }); const [p] = await db.query<any>(`select id from o_program where agency_id = $1 limit 1`, [agencyId]);
      const e = await make('episode', { member_id: m, program_id: p.id, stage: 'enrolled', care_manager_id: people.ana!.id }); const n = { member_id: m, author_id: people.ana!.id, owner_id: people.ana!.id };
      const secret = await note({ ...n, episode_id: null, narrative: `${MARK} signed`, plan: `${MARK} plan` }); const draft = await note({ ...n, episode_id: null, narrative: `${MARK} draft` }); const open2 = await note({ ...n, episode_id: e, narrative: 'Zztest ordinary words' }); const free = await note({ ...n, episode_id: e, narrative: 'Zztest free draft' });
      const thread = await make('conversation', { subject: `${MARK} subject`, status: 'open', member_id: m, assignee_id: people.ana!.id }); await db.query(`insert into msg_message (agency_id, thread_id, direction, channel, author_name, body, status, created_at) values ($1,$2,'in','secure','Zztest',$3,'received',$4)`, [agencyId, thread, `${MARK} message`, at(3)]);
      const o = { place: 'note', field: 'narrative', label: 'Narrative', words: 'Zztest called today', how: 'write' }; for (const [object, id] of [['note', secret], ['note', draft], ['conversation', thread]]) { const r = await act('ana', 'add_sensitive_tags', { object, record_id: id, tags: ['part2'] }); expect(r.s, r.text.slice(0, 200)).toBe(200); }
      // The older mark of a restricted record is taken away here, so that only the tag keeps it back.
      await db.query(`update o_note set sensitive = false, status = case when id = any($2::uuid[]) then 'signed' else status end, signed_at = case when id = any($2::uuid[]) then $3::timestamptz end where member_id = $1`, [m, [secret, open2], at(48)]); await db.query(`update o_conversation set sensitive = false where id = $1`, [thread]);
      const { DRAFT_KINDS } = await import('../../src/modules/ai/settings.js'); void DRAFT_KINDS; const { allActions } = await import('../../src/platform/actions.js'); const opening = await act('ana', 'open_restricted_records', { member_id: m, ...REASON }); expect(opening.s, opening.text.slice(0, 200)).toBe(200); const h = { 'x-restricted-open': opening.b.id }; expect((await call('ana', 'GET', `/api/o/note/${draft}`, undefined, h)).b.narrative).toContain(MARK);
      const places: Array<[string, object]> = [['write_with_ai', { ...o, record_id: draft }], ['write_with_ai', { ...o, record_id: free }], ...['form', 'referral', 'letter', 'compliance'].map((place): [string, object] => ['write_with_ai', { ...o, place, member_id: m }]), ['write_with_ai', { ...o, place: 'message', record_id: thread, member_id: m }], ['suggest_next_steps', { record_id: draft, field: 'plan', label: 'Plan', around: { narrative: 'Zztest called' } }], ['suggest_next_steps', { record_id: free, field: 'plan', label: 'Plan', around: { narrative: 'Zztest called' } }],
        ['propose_care_plan', { episode_id: e, from: 'ai' }], ['propose_goal_steps', { episode_id: e, text: 'Keep a home', domain: 'housing', from: 'ai' }], ['get_session_brief', { member_id: m }]];
      for (const [name, input] of places) { const r = await act('ana', name, input, h); expect(r.s, `${name} ${r.text.slice(0, 200)}`).toBe(403); expect(r.text).toContain('never sent to the AI'); } expect(sent).toEqual([]);
      for (const [name, input] of places) await act('ana', name, input); expect(sent.length).toBeGreaterThan(4); expect(sent.join(' ')).toContain('Zztest ordinary words'); expect(sent.join(' ')).not.toContain(MARK);
      // What is prepared ahead is work without a request, for which everything is open: it closes the tags by itself.
      const [agency] = await db.query<any>(`select * from agency where id = $1`, [agencyId]); const { aiSettings } = await import('../../src/modules/ai/settings.js'); const drafts = Object.fromEntries(Object.keys(aiSettings(agency).drafts).map((k) => [k, true])); agency.settings = { ...agency.settings, ai: { ...agency.settings?.ai, drafts }, assistant: { ...agency.settings?.assistant, drafts } };
      sent.length = 0; await scope.inAgency(agencyId, async () => (await import('../../src/modules/ai/drafts.js')).prepareDrafts(agency)); expect(sent.join(' ')).not.toContain(MARK); expect(JSON.stringify(await db.query(`select * from ai_draft where agency_id = $1`, [agencyId]))).not.toContain(MARK);
      // And the assistant in the chat: every action that reads, asked for this member, with the opening named in the request.
      const { asAssistant } = await import('../../src/modules/assistant/scope.js'); const ids: Record<string, string> = { member: m, note: secret, episode: e, conversation: thread, record: secret }; let answered = 0;
      for (const a of allActions()) {
        if (a.effect !== 'read') continue; const shape = a.input.shape as Record<string, any>; const input = Object.fromEntries(Object.keys(shape).flatMap((k) => { const v = ids[k.replace(/_?id$/i, '')] ?? (k === 'object' ? 'note' : /^(q|query|search|text)$/.test(k) ? MARK : undefined); return v && shape[k].safeParse(v).success ? [[k, v]] : []; }));
        const r = await asAssistant({ runId: 'zztest' }, () => act('ana', a.name, input, h)); if (r.s < 300) answered += 1; expect(r.text.replaceAll(`"${MARK}"`, ''), a.name).not.toContain(MARK);
      }
      expect(answered).toBeGreaterThan(40); const { generate } = await import('../../src/modules/ai/generate.js'); await expect(generate({} as any, {} as any)).rejects.toThrow('closedToAi');
      // A session of a tagged case is neither written down nor drafted by an AI.
      const { sessionTagged } = await import('../../src/modules/visits/capture.js'); const v = { agency_id: agencyId, event_id: m, episode_id: null, note_id: secret }; expect(await closed(() => sessionTagged(v as any))).toBe(true); expect(await closed(() => sessionTagged({ ...v, note_id: open2 } as any))).toBe(false);
    } finally { provider.setProviderFetch(null); Object.assign(env, { DEEPSEEK_API_KEY: before.key, ASSISTANT_ON: before.on }); }
  }, 180_000);

  it('lets the AI read an opened record only for a tag the privacy officer allowed, only on a record with every open tag, and never in the chat (TELE-201)', async () => {
    const provider = await import('../../src/modules/assistant/provider.js'); const { env } = await import('../../src/env.js'); const before = { key: env.DEEPSEEK_API_KEY, on: env.ASSISTANT_ON }; const sent: string[] = [];
    Object.assign(env, { DEEPSEEK_API_KEY: 'stand-in-key', ASSISTANT_ON: true }); provider.setProviderFetch((async (_u: string, init: { body: string }) => { sent.push(init.body); return new Response(`data: ${JSON.stringify({ model: 'stand-in', choices: [{ delta: { content: '{"text":"Written."}' }, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`); }) as unknown as typeof fetch);
    try {
      const m = await make('member', { first_name: 'Zztest', last_name: 'Fourth', date_of_birth: '1980-01-01', status: 'active', care_manager_id: people.ana!.id, owner_id: people.ana!.id, pronouns: 'they_them' }); const n = { member_id: m, episode_id: null, author_id: people.ana!.id, owner_id: people.ana!.id };
      const one = await note({ ...n, narrative: `${MARK} one` }); const both = await note({ ...n, narrative: `${MARK} both` }); const free = await note({ ...n, narrative: 'Zztest free' });
      for (const tag of ['mental_health', 'hiv']) expect((await act('officer', 'decide_tag_approval', { tag, user_id: people.ana!.id, approved: true })).s).toBe(200);
      for (const [id, tags] of [[one, ['mental_health']], [both, ['mental_health', 'hiv']]] as const) { const r = await act('ana', 'add_sensitive_tags', { object: 'note', record_id: id, tags }); expect(r.s, r.text.slice(0, 200)).toBe(200); }
      const ask = async (id: string, h: Record<string, string> = {}, who = 'ana') => act(who, 'write_with_ai', { place: 'note', record_id: id, field: 'narrative', label: 'Narrative', words: 'Zztest called', around: { Plan: `${MARK} around` }, how: 'write' }, h);
      const opening = await act('ana', 'open_restricted_records', { member_id: m, ...REASON }); expect(opening.s).toBe(200); const h = { 'x-restricted-open': opening.b.id };
      // Off for every tag, and only the privacy officer decides, with a reason; for Part 2 also with an attorney.
      expect((await ask(both, h)).s).toBe(403); expect((await act('ana', 'decide_ai_for_tag', { tag: 'hiv', allowed: true, reason: 'ZZTEST' })).s).toBe(403); expect((await act('officer', 'decide_ai_for_tag', { tag: 'hiv', allowed: true, reason: '' })).s).toBe(400); expect((await act('officer', 'decide_ai_for_tag', { tag: 'part2', allowed: true, reason: 'ZZTEST' })).s).toBe(400);
      expect((await act('officer', 'decide_ai_for_tag', { tag: 'hiv', allowed: true, reason: 'ZZTEST' })).s).toBe(200); expect((await ask(both, h)).s).toBe(403); expect(sent).toEqual([]);
      expect((await act('officer', 'decide_ai_for_tag', { tag: 'mental_health', allowed: true, reason: 'ZZTEST' })).s).toBe(200); const yes = await ask(both, h); expect(yes.s, yes.text.slice(0, 300)).toBe(200); expect(yes.b.text).toBe('Written.'); expect(sent.length).toBeGreaterThan(0);
      expect((await db.query<any>(`select restricted from audit_log where agency_id = $1 and record_id = $2 and summary like 'AI read an opened restricted record%'`, [agencyId, both]))[0]?.restricted).toBe(true);
      // A record without every open tag would carry the words out of their circle; without an opening nothing is read; and other places stay closed.
      sent.length = 0; expect((await ask(one, h)).s).toBe(403); expect((await ask(free, h)).s).toBe(403); expect((await ask(both)).s).toBe(404); expect((await act('ana', 'write_with_ai', { place: 'letter', member_id: m, field: 'body', label: 'Letter', words: 'x', how: 'write' }, h)).s).toBe(403); expect((await act('ana', 'get_session_brief', { member_id: m }, h)).s).toBe(403); expect(sent).toEqual([]);
      const { asAssistant } = await import('../../src/modules/assistant/scope.js'); const chat = await asAssistant({ runId: 'zztest' }, () => call('ana', 'GET', `/api/o/note/${both}`, undefined, h)); expect(chat.text).not.toContain(MARK);
      // Turned off again, or the person's approval ended: closed at once.
      expect((await act('officer', 'decide_ai_for_tag', { tag: 'hiv', allowed: false, reason: 'ZZTEST' })).s).toBe(200); expect((await ask(both, h)).s).toBe(403); await act('officer', 'decide_ai_for_tag', { tag: 'hiv', allowed: true, reason: 'ZZTEST' }); expect((await ask(both, h)).s).toBe(200);
      sent.length = 0; await act('officer', 'decide_tag_approval', { tag: 'hiv', user_id: people.ana!.id, approved: false }); expect((await ask(both, h)).s).not.toBe(200); expect(sent.join(' ')).not.toContain(MARK);
    } finally { provider.setProviderFetch(null); Object.assign(env, { DEEPSEEK_API_KEY: before.key, ASSISTANT_ON: before.on }); }
  }, 60_000);

  it('keeps Part 2 mode while it is needed, writes neutral words, and needs the clause for real records', async () => {
    const off = await mode(false); expect(off.s, off.text.slice(0, 200)).toBe(409); const say = async (title: string) => (await db.query<any>(`insert into notification (agency_id, user_id, title, body, created_at) values ($1,$2,$3,'Zztest', now()) returning title, body`, [agencyId, people.ana!.id, title]))[0];
    expect(await say('Naloxone training is due')).toEqual({ title: 'Something needs your attention', body: 'Open it to see the details.' }); expect((await say('Visit tomorrow')).title).toBe('Visit tomorrow');
    const { discreetMembers } = await import('../../src/modules/messaging/discreet.js'); expect(await discreetMembers(agencyId)).toBeGreaterThan(1); const { loadPerson } = await import('../../src/modules/messaging/people.js'); expect((await loadPerson(agencyId, 'member', other))!.discreet).toBe(true);
    // The agency gets real records: not before the clause is on file, and the clause stays while the mode is on.
    const { changeTenant } = await import('../../src/modules/platform-console/tenants/provision.js'); const op: any = { user: { id: 'zz-operator', name: 'ZZTEST Operator', email: 'zz@example.test' }, ip: '', scopeAgencyId: null, can: () => true, keys: new Set() }; const real = { baaReference: 'ZZ-1' }; await (await import('../../src/modules/platform-console/tenant-info.js')).patchPlatformInfo(agencyId, { kind: 'production' });
    await expect(changeTenant(agencyId, real, op)).rejects.toThrow('service organization clause'); await expect(changeTenant(agencyId, { agreements: { part2Reference: 'ZZ-2' } }, op)).rejects.toThrow('Date signed is required'); await expect(changeTenant(agencyId, { agreements: { part2Reference: 'ZZ-2', part2SignedOn: '2999-01-01' } }, op)).rejects.toThrow('future');
    await changeTenant(agencyId, { ...real, agreements: { part2Reference: 'ZZ-2', part2SignedOn: '2026-01-05' } }, op);
    // Staff of a real agency sign in with a passkey, which these people have not: they read the page before the agency is marked as real.
    const kind = async (k: string | null) => db.query(k ? `update agency set settings = jsonb_set(settings, '{platform,kind}', to_jsonb($2::text)) where id = $1` : `update agency set settings = settings #- '{platform,kind}' where id = $1`, k ? [agencyId, k] : [agencyId]); await kind(null); expect((await call('officer', 'GET', '/api/compliance/settings')).b.part2_clause).toMatchObject({ reference: 'ZZ-2', signed_on: '2026-01-05' }); await kind('production');
    await expect(changeTenant(agencyId, { agreements: { part2Reference: null, part2SignedOn: null } }, op)).rejects.toThrow('Reason'); await expect(changeTenant(agencyId, { agreements: { part2Reference: null, part2SignedOn: null }, reason: 'ZZTEST' }, op)).rejects.toThrow('Part 2 mode'); await kind(null);
  });

  it('seals a conversation with its messages, formatted words, files and what waits to go out, and still takes what arrives for it', async () => {
    const { TAG_CHILDREN, TAG_RECORDS } = await import('../../src/db/tags.js'); // Every column that is to be sealed is there: a wrong name would stop the tag from being put on.
    for (const [t, c] of [...Object.entries(TAG_CHILDREN), ...Object.entries(TAG_RECORDS)]) { const have = (await raw.query(`select column_name as n from information_schema.columns where table_schema = 'public' and table_name = $1`, [t])).rows.map((x) => x.n); expect(have, t).toEqual(expect.arrayContaining([...c.text, ...c.json, ...c.lists, ...(c.clear ?? []), ...Object.keys(c.within ?? {})])); }
    const WORD = 'Zztesttalkwords'; const t = await make('conversation', { subject: `${WORD} subject`, status: 'open', member_id: other, assignee_id: people.ana!.id }); const [p] = await db.query<any>(`insert into msg_participant (agency_id, thread_id, kind, name, ref_object, ref_id, created_at) values ($1,$2,'member','Zztest Second','member',$3, now()) returning id`, [agencyId, t, other]);
    await db.query(`insert into msg_message (agency_id, thread_id, direction, channel, author_name, subject, body, outside_body, doc, quoted, attachments, status, created_at) values ($1,$2,'out','email','Zztest',$3,$3,$3,$4,$4,$5,'sent', now())`, [agencyId, t, `${WORD} mail`, JSON.stringify({ blocks: [WORD] }), JSON.stringify([{ id: 'x', name: `${WORD}.pdf` }])]);
    const [out] = await db.query<any>(`insert into outbox_message (agency_id, channel, "to", subject, body, html, status, related_object, related_id, member_id, kind, provider_id, meta, created_at) values ($1,'email','zz@example.test',$2,$2,$2,'sent','conversation',$3,$4,'conversation','zz-provider-1',$5, now()) returning id`, [agencyId, `${WORD} mail`, t, other, JSON.stringify({ staff_body: WORD, doc: { blocks: [WORD] }, purpose: 'operational' })]);
    const r = await act('ana', 'add_sensitive_tags', { object: 'conversation', record_id: t, tags: ['part2'] }); expect(r.s, r.text.slice(0, 300)).toBe(200);
    // From outside, where nothing is open: a reply, and the report that the email arrived.
    const svc = await import('../../src/modules/messaging/service.js'); const sender = await import('../../src/modules/messaging/sender.js');
    expect((await closed(() => svc.receiveInbound(agencyId, { channel: 'secure', from: '', participantId: p.id, body: `${WORD} answer` } as any))).threadId).toBe(t); expect(await closed(() => sender.recordDeliveryStatus('zz-provider-1', 'delivered', null))).toBe(true);
    const left: string[] = []; for (const { t: name } of (await raw.query(`select c.relname as t from pg_class c join pg_attribute a on a.attrelid = c.oid and a.attname = 'agency_id' where c.relkind = 'r' and c.relnamespace = 'public'::regnamespace`)).rows) { const f = await raw.query(`select 1 from "${name}" x where agency_id = $1 and x::text ilike $2 limit 1`, [agencyId, `%${WORD}%`]); if (f.rowCount) left.push(name); } expect(left).toEqual([]);
    const [kept] = await db.query<any>(`select body, html, status, meta from outbox_message where id = $1`, [out.id]); expect(kept).toMatchObject({ body: `${WORD} mail`, html: `${WORD} mail`, status: 'delivered', meta: { staff_body: WORD, doc: { blocks: [WORD] }, purpose: 'operational' } }); expect(await closed(() => db.query(`select 1 from outbox_message where id = $1`, [out.id]))).toEqual([]);
    expect((await db.query<any>(`select subject, body, outside_body, doc, quoted, attachments from msg_message where thread_id = $1 order by created_at limit 1`, [t]))[0]).toEqual({ subject: `${WORD} mail`, body: `${WORD} mail`, outside_body: `${WORD} mail`, doc: { blocks: [WORD] }, quoted: { blocks: [WORD] }, attachments: [{ id: 'x', name: `${WORD}.pdf` }] });
    // The notice about the reply opens the conversation and says nothing of it.
    const told = await db.query<any>(`select title from notification where agency_id = $1 and link = $2`, [agencyId, `/inbox?c=${t}`]); expect(told.length).toBeGreaterThan(0); expect(new Set(told.map((x) => x.title))).toEqual(new Set(['Something needs your attention']));
    // And without the tag every word is back.
    const { setTags } = await import('../../src/modules/security/sensitive-records.js'); await setTags(sys, 'conversation', t, []); const plainNow = await raw.query(`select (select count(*) from outbox_message x where x.id = $1 and x::text like $3) + (select count(*) from msg_message x where thread_id = $2 and x::text like $3) as n`, [out.id, t, `%${WORD}%`]); expect(Number(plainNow.rows[0].n)).toBe(3);
  });

  it('lets nobody approve their own role while somebody else can decide', async () => {
    const own = { tag: 'hiv', role_id: roles.agency_admin, approved: true }; expect((await act('officer', 'decide_tag_approval', own)).s).toBe(200);
    expect((await db.query<any>(`select summary from audit_log where agency_id = $1 and summary like 'Access to the tag HIV%' order by at desc limit 1`, [agencyId]))[0].summary).toContain('no one else could decide');
    await db.query(`update role set permissions = array_append(permissions, 'privacy.grant_sensitive') where id = $1`, [roles.clinician]); const r = await act('officer', 'decide_tag_approval', own); expect(r.s).toBe(403); expect(r.text).toContain('your own role');
    expect((await act('officer', 'decide_tag_approval', { ...own, approved: null })).s).toBe(200);
  });
  it('moves open work on a tagged case when the approval of its person ends, and asks for an approval when nobody is left (TASK-116)', async () => {
    const decide = async (who: string, approved: boolean) => { const r = await act('officer', 'decide_tag_approval', { tag: 'mental_health', user_id: people[who]!.id, approved }); expect(r.s, r.text.slice(0, 300)).toBe(200); };
    await decide('ana', true); await decide('clin', false); await decide('nell', false);
    const program = await make('program', { name: 'ZZTEST Handover', type: 'ecm', record_tag: 'mental_health' }); const e = await make('episode', { member_id: other, program_id: program, stage: 'enrolled', care_manager_id: people.ana!.id, supervisor_id: people.clin!.id });
    const task = (await engine.createRecord(sys, 'task', { subject: 'ZZTEST handover', member_id: other, episode_id: e, assignee_id: people.ana!.id, due_date: '2026-01-05', status: 'open' }, { system: true })).id;
    const now = async () => { const [t] = await db.query<any>(`select assignee_id, to_char(due_date, 'YYYY-MM-DD') as due from o_task where id = $1`, [task]); const asks = await db.query<any>(`select subject, member_id, status from o_task where agency_id = $1 and source_key = $2`, [agencyId, `episode:${e}:approve`]); return { to: Object.keys(people).find((k) => people[k]!.id === t.assignee_id), due: t.due, asks: asks.map((a: any) => a.status) , text: JSON.stringify(asks) }; };
    // Nobody is approved any more: the work stays where it is and the privacy officer is asked once, without a name.
    await decide('ana', false); await decide('ana', false); const left = await now(); expect(left).toMatchObject({ to: 'ana', due: '2026-01-05', asks: ['open'] }); expect(left.text).not.toMatch(/Zztest Second|Handover/); expect(left.text).toContain('"member_id":null');
    // The supervisor of the case is approved: the work moves to them with its date, and the question is closed.
    await decide('clin', true); expect(await now()).toMatchObject({ to: 'clin', due: '2026-01-05', asks: ['done'] });
  });

  it('marks a restricted record as entered in error, keeps its reason and paper restricted, and opens both only with a reason', async () => {
    const files = await import('../../src/modules/documents/files.js'); const mine = await make('member', { first_name: 'Zztest', last_name: 'Fifth', date_of_birth: '1980-01-01', status: 'active', care_manager_id: people.ana!.id, owner_id: people.ana!.id });
    const consent = await make('consent', { member_id: mine, type: 'release_of_information', recipient_name: 'ZZTEST Clinic', title: `${MARK} consent`, sensitive_tags: ['hiv'] });
    const paper = await scope.inAgency(agencyId, async () => scope.openTags('keeping', async () => {
      const id = (await files.createDocumentFromBuffer(sys, Buffer.from('ZZTEST restricted paper'), { name: `${MARK} paper.txt`, mime: 'text/plain', memberId: mine })).id; await db.query(`update o_document set sensitive_tags = '{hiv}' where id = $1`, [id]);
      await db.query(`update o_consent set document_id = $2, signed_on = '2026-01-02', status = 'active', sensitive_tags = '{hiv}' where id = $1`, [consent, id]); return id;
    }));
    expect((await act('officer', 'decide_tag_approval', { tag: 'hiv', user_id: people.ana!.id, approved: true })).s).toBe(200); const what = { object: 'consent', record_id: consent };
    await db.query(`update role set permissions = array_append(permissions, 'consent.delete') where id = $1`, [roles.care_manager]);
    const early = await act('ana', 'mark_entered_in_error', { ...what, reason: `${MARK} reason` }); expect(early.s).toBeGreaterThanOrEqual(400);
    const opened = await act('ana', 'open_restricted_records', { member_id: mine, ...REASON }); expect(opened.s).toBe(200); const h = { 'x-restricted-open': opened.b.id };
    const marked = await act('ana', 'mark_entered_in_error', { ...what, reason: `${MARK} reason` }, h); expect(marked.s, marked.text.slice(0, 300)).toBe(200);
    const kept = (await raw.query(`select error_reason like '{{sealed1:%' as sealed, error_at from o_consent where id = $1`, [consent])).rows[0]; expect(kept.error_at).not.toBeNull(); expect(kept.sealed).toBe(true);
    // Without opening it: neither the record, nor its paper, nor a word of the reason.
    const shut = await act('ana', 'show_entered_in_error', what); expect(shut.s).toBeGreaterThanOrEqual(400); expect(shut.text).not.toContain(MARK); expect((await call('ana', 'GET', `/api/documents/${paper}/content`)).s).toBeGreaterThanOrEqual(400);
    expect((await act('nell', 'show_entered_in_error', what, h)).s).toBeGreaterThanOrEqual(400);
    const shown = await act('ana', 'show_entered_in_error', what, h); expect(shown.s, shown.text.slice(0, 300)).toBe(200); expect(shown.b.record.error_reason).toBe(`${MARK} reason`); expect(shown.b.papers.map((d: any) => d.id)).toEqual([paper]);
  });
});
