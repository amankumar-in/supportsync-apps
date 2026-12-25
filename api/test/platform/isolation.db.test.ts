// Agencies are kept apart by the database itself. These tests try to get at another agency's rows from every way into the product: a staff request, a guessed ID,
// a route that forgot to ask who is there, a job, the console, a public link, the member website and the application's own database account.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import Fastify from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const url = process.env.TEST_DATABASE_URL; const PASS = 'violet-Harbor-lamp-42';
const src = join(import.meta.dirname, '../../src');
const files = (dir: string): string[] => readdirSync(dir).flatMap((n) => { const p = join(dir, n); return statSync(p).isDirectory() ? files(p) : p.endsWith('.ts') ? [p] : []; });
const sources = files(src).map((path) => ({ path: relative(src, path).replace(/\\/g, '/'), text: readFileSync(path, 'utf8') })).filter((f) => !f.path.startsWith('scripts/'));
/* eslint-disable @typescript-eslint/no-explicit-any */

describe('the ways around the agency rule, in the code', () => {
  const uses = (pattern: RegExp) => sources.filter((f) => pattern.test(f.text)).map((f) => f.path).sort();
  it('works with the account that owns the tables only at start-up, to move files out of the database, to delete a closed agency, and to seal everything again after a leak', () => {
    expect(uses(/\b(asOwner|ownerPool)\b/)).toEqual(['db/client.ts', 'db/isolation.ts', 'db/migrate-cli.ts', 'db/migrate.ts', 'db/owner.ts', 'db/schema-made.ts', 'db/scope.ts', 'modules/platform-console/tenants/deletion.ts', 'platform/ddl.ts', 'platform/files-moved.ts', 'platform/go-back.ts', 'platform/replace-keys.ts', 'server.ts']);
  });
  it('takes a connection of its own only for a lock', () => {
    // A question on a bare connection names no agency, so it would find nothing and say nothing.
    expect(uses(/\bpool\.(query|connect)\b/)).toEqual([]);
    expect(sources.filter((f) => /new pg\.(Pool|Client)/.test(f.text)).map((f) => f.path).sort()).toEqual(['db/client.ts', 'db/isolation.ts', 'db/owner.ts']);
  });
  it('writes the number of a job’s lock in one place, once', async () => {
    const { LOCKS } = await import('../../src/db/locks.js'); expect(new Set(Object.values(LOCKS)).size).toBe(Object.keys(LOCKS).length);
    expect(uses(/try_advisory/)).toEqual(['db/locks.ts', 'modules/platform-console/tenants/deletion.ts']); expect(uses(/advisory[a-z_]*lock\((?!hashtext|\$1|\$\{LOCKS\[)/)).toEqual([]);
  });
  it('reads what belongs to a person or to SupportSync only by a named way, or in the console', async () => {
    const { SHARED } = await import('../../src/db/shared-tables.js'); const closed = Object.entries(SHARED).filter(([, s]) => s[0] === 'ways').map(([name]) => name);
    // Files whose every caller is the console, a job or start-up, which already work by a named way.
    const CONSOLE = /^(modules\/platform-console\/|modules\/planforms\/library\/|lib\/context\.ts|auth\/|db\/|routes\/console)/; const loose: string[] = [];
    for (const f of sources) if (!CONSOLE.test(f.path)) for (const m of f.text.matchAll(/\b(queryAs|query|q)(?:<[^(]*?>)?\(\s*(?:'[a-z-]+',\s*)?(?:each \? )?`([^`]*)`/g)) {
      const table = closed.find((t) => new RegExp(`\\b(?:from|join|into|update)\\s+"?${t}"?\\b`).test(m[2]!)); if (!table || m[1] === 'queryAs' || /across\([^)]*$/.test(f.text.slice(Math.max(0, m.index! - 80), m.index!))) continue;
      loose.push(`${f.path}: ${table}`);
    }
    expect(loose).toEqual([]);
  });
});

describe.skipIf(!url)('agencies kept apart by the database', () => {
  let app: Awaited<ReturnType<typeof import('../../src/app.js')['buildApp']>>; let db: typeof import('../../src/db/client.js'); let scope: typeof import('../../src/db/scope.js'); let isolation: typeof import('../../src/db/isolation.js'); let owner: typeof import('../../src/db/owner.js'); let accounts: typeof import('../../src/db/accounts.js');
  const A = { id: '', cookie: '', member: '', sys: null as any }; const B = { id: '', cookie: '', member: '', sys: null as any }; const MARK = `ZZTESTSECRET${Date.now()}`;
  const agencyTables = async () => (await owner.ownerPool.query(`select c.relname as name from pg_class c join pg_attribute a on a.attrelid = c.oid and a.attname = 'agency_id' and not a.attisdropped where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') order by 1`)).rows.map((r) => r.name as string);
  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); scope = await import('../../src/db/scope.js'); isolation = await import('../../src/db/isolation.js'); owner = await import('../../src/db/owner.js'); accounts = await import('../../src/db/accounts.js');
    app = await (await import('../../src/app.js')).buildApp({ logger: false });
    // A route written by someone in a hurry: nobody is asked who they are, and the agency is not named.
    app.get('/api/zztest-forgot', async () => db.query(`select id, last_name from o_member`)); app.get('/api/public/zztest-entered', async (r) => { scope.enterAgency(B.id); return db.query(`select id, last_name from o_member where id = $1 or agency_id = $2`, [(r.query as any).id, A.id]); });
    await (await import('../../src/platform/ddl.js')).syncObjectTables();
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const engine = await import('../../src/platform/engine.js'); const { systemCtx } = await import('../../src/modules/workflow/store.js');
    for (const [key, x] of [['a', A], ['b', B]] as const) {
      const slug = `zztest-apart-${key}-${Date.now()}`; const agency = await createAgency({ name: `ZZTEST Apart ${key.toUpperCase()}`, slug, timezone: 'America/Los_Angeles' }); x.id = agency.id; const email = `admin@${slug}.test`;
      await addUserToAgency({ agencyId: agency.id, roleId: agency.roles.agency_admin!, name: `ZZTEST Admin ${key}`, email, password: PASS });
      const r = await app.inject({ method: 'POST', url: '/api/auth/sign-in/email', headers: { origin: 'http://localhost:5173' }, payload: { email, password: PASS } }); x.cookie = r.cookies.map((c) => `${c.name}=${c.value}`).join('; '); expect(x.cookie).toContain('session');
      x.sys = await systemCtx(agency.id); const last_name = key === 'a' ? MARK : 'Ordinary'; const m = await engine.createRecord(x.sys, 'member', { first_name: 'ZZTEST', last_name, date_of_birth: '1980-01-01', status: 'active' }, { system: true }); x.member = m.id;
      await engine.createRecord(x.sys, 'task', { subject: `${last_name} task`, member_id: m.id }, { system: true }); const program = await engine.createRecord(x.sys, 'program', { name: `${last_name} program`, type: 'ecm' }, { system: true }); await engine.createRecord(x.sys, 'referral', { program_id: program.id, person_first_name: 'ZZTEST', person_last_name: last_name }, { system: true });
    }
  }, 120_000);
  afterAll(async () => { await app?.close(); await db?.pool.end().catch(() => undefined); });

  it('has the rule on every table, and an application account that cannot get around it', async () => { expect(await isolation.isolationProblems()).toEqual([]); });
  it('names a table that was made without an agency, keeps it closed, and puts the rule on one that has it', async () => {
    const q = (text: string) => owner.ownerPool.query(text);
    try {
      await q(`create table zz_forgotten (id int, words text)`); await q(`insert into zz_forgotten values (1, 'ZZTEST')`); await q(`create table zz_new (id int, agency_id uuid)`); await q(`insert into zz_new values (1, '${A.id}'), (2, '${B.id}'), (3, null)`); await q(`create view zz_view as select * from o_member`);
      // Before the start-up step: closed to everyone, also by a named way.
      await expect(db.query(`select * from zz_new`)).rejects.toThrow('permission denied');
      expect(await isolation.isolationProblems()).toEqual([expect.stringMatching(/^Table zz_forgotten has no agency_id\. Add/), 'Table zz_new does not have the agency rule.', expect.stringMatching(/^View zz_view would read past/)]);
      await isolation.protectTables(); expect(await isolation.isolationProblems()).toEqual([expect.stringMatching(/^Table zz_forgotten/)]);
      await expect(db.query(`select * from zz_forgotten`)).rejects.toThrow('permission denied'); expect(await scope.inAgency(B.id, () => db.query(`select id from zz_new`))).toEqual([{ id: 2 }]);
      expect(await scope.inAgency(B.id, () => db.query(`select count(*)::int as n from zz_view where last_name = '${MARK}'`))).toEqual([{ n: 0 }]);
      // A rule that somebody loosened is seen, and set right at the next start.
      await q(`drop policy agency_only on zz_new; create policy agency_only on zz_new for all to "${accounts.APP_ROLE}" using (true)`); expect(await isolation.isolationProblems()).toContain('Table zz_new does not have the agency rule.'); await isolation.protectTables(); expect(await scope.inAgency(B.id, () => db.query(`select id from zz_new`))).toEqual([{ id: 2 }]);
    } finally { await q(`drop view if exists zz_view; drop table if exists zz_forgotten; drop table if exists zz_new`); }
  });
  it('starts on an older database, where a kept table does not have a column yet that the server may update', async () => {
    const { APPEND_ONLY } = await import('../../src/db/shared-tables.js'); const [name, before] = Object.entries(APPEND_ONLY).find(([, c]) => c.length > 0)!;
    const may = async (column: string) => (await owner.ownerPool.query(`select has_column_privilege($1, $2, $3, 'update') as ok`, [accounts.APP_ROLE, `public.${name}`, column])).rows[0].ok;
    try {
      APPEND_ONLY[name] = [...before, 'zz_later']; await isolation.protectTables(); expect(await may(before[0]!)).toBe(true);
      // The start-up adds the column, and the rules are put on again after it.
      await owner.ownerPool.query(`alter table "${name}" add column zz_later text`); expect(await may('zz_later')).toBe(false); await isolation.protectTables(); expect(await may('zz_later')).toBe(true);
      expect((await owner.ownerPool.query(`select has_table_privilege($1, $2, 'delete') as ok`, [accounts.APP_ROLE, `public.${name}`])).rows[0].ok).toBe(false);
    } finally { APPEND_ONLY[name] = before; await owner.ownerPool.query(`alter table "${name}" drop column if exists zz_later`); await isolation.protectTables(); }
  });
  it('shows an agency no row of another one, in any table', async () => {
    const names = await agencyTables(); expect(names.length).toBeGreaterThan(300); let theirs = 0;
    for (const name of names) {
      const [mine] = await scope.inAgency(B.id, () => db.query<{ n: number }>(`select count(*)::int as n from "${name}" where agency_id is distinct from $1${name === 'plan_form_blank' ? ' and agency_id is not null' : ''}`, [B.id])); expect(mine!.n, name).toBe(0);
      theirs += (await db.query<{ n: number }>(`select count(*)::int as n from "${name}" where agency_id = $1`, [A.id]))[0]!.n;
    }
    // A publisher's blank form is kept once for everyone: an agency's own request writes it, and every agency reads it.
    const { storeBlank } = await import('../../src/modules/planforms/blanks.js'); const { createHash } = await import('node:crypto');
    const bytes = Buffer.from('%PDF-1.7 ZZTEST blank'); const sha256 = createHash('sha256').update(bytes).digest('hex');
    await scope.inAgency(B.id, () => storeBlank({ key: 'zztest' } as never, { id: 'zztest', sha256, title: 'ZZTEST form', number: '' } as never, bytes, 'ZZTEST'));
    expect(await scope.inAgency(A.id, () => db.query(`select sha256 from plan_form_blank where form_set = 'zztest'`))).toEqual([{ sha256 }]);
    await db.query(`delete from plan_form_blank where form_set = 'zztest'`);
    expect(theirs).toBeGreaterThan(50); expect((await scope.inAgency(B.id, () => db.query(`select id from agency`))).map((r) => r.id)).toEqual([B.id]);
  });
  it('refuses to add, change, move or delete a row of another agency', async () => {
    const b = <T>(text: string, params: unknown[] = []) => scope.inAgency(B.id, () => db.query<T>(text, params));
    expect(await b(`update o_member set last_name = 'Taken' where id = $1 returning id`, [A.member])).toEqual([]); expect(await b(`delete from o_member where id = $1 returning id`, [A.member])).toEqual([]);
    await expect(b(`insert into o_member (agency_id, last_name) values ($1, 'Planted')`, [A.id])).rejects.toThrow('row-level security'); await expect(b(`update o_member set agency_id = $2 where id = $1`, [B.member, A.id])).rejects.toThrow('row-level security');
    // A row under a parent takes the agency of the parent, and a parent of another agency cannot be seen.
    const [batch] = await scope.inAgency(A.id, () => db.query<{ id: string }>(`insert into assistant_conversation (agency_id, user_id, title, created_at, updated_at) select $1, user_id, 'ZZTEST', now(), now() from membership where agency_id = $1 limit 1 returning id`, [A.id])); await expect(b(`insert into assistant_message (conversation_id, role, content) values ($1, 'user', '[]')`, [batch!.id])).rejects.toThrow();
    // The same inside a transaction, a rehearsal, and work that is saved together.
    await scope.inAgency(B.id, async () => { await db.transaction(async (q) => { expect(await q(`select id from o_member where id = $1`, [A.member])).toEqual([]); }); await db.rehearse(async () => { expect(await db.query(`select id from o_member where id = $1`, [A.member])).toEqual([]); }); await db.atOnce(async () => { expect(await db.query(`select id from o_member where id = $1`, [A.member])).toEqual([]); }); });
  });
  it('shows an agency the names of its own people only, and lets the sign-in find everybody', async () => {
    const { rows } = await owner.ownerPool.query(`select user_id as id from membership where agency_id = $1 and not exists (select 1 from membership o where o.user_id = membership.user_id and o.agency_id = $2) limit 1`, [B.id, A.id]);
    const theirs = rows[0]?.id ?? `zztest-${Math.random()}`; if (!rows[0]) { await owner.ownerPool.query(`insert into "user" (id, name, email, email_verified, created_at, updated_at) values ($1, 'ZZTEST Elsewhere', $1 || '@zztest.example', false, now(), now())`, [theirs]); await owner.ownerPool.query(`insert into membership (agency_id, user_id, role_id, created_at, updated_at) values ($1, $2, (select id from role where agency_id = $1 limit 1), now(), now())`, [B.id, theirs]).catch(() => undefined); }
    const names = () => db.query<{ id: string }>(`select id from "user" where id = $1`, [theirs]);
    expect(await scope.inAgency(A.id, names)).toEqual([]); expect(await scope.across('sign-in', names)).toEqual([{ id: theirs }]);
    expect(await scope.inAgency(A.id, () => db.query(`update "user" set name = 'ZZTEST changed' where id = $1 returning id`, [theirs]))).toEqual([]);
    if (rows[0]) expect(await scope.inAgency(B.id, names)).toEqual([{ id: theirs }]);
    const { assertOurs } = await import('../../src/platform/ours.js'); await expect(scope.inAgency(A.id, () => assertOurs(A.id, 'who', 'user', theirs))).rejects.toMatchObject({ statusCode: 400 }); await scope.inAgency(A.id, () => assertOurs(A.id, 'who', 'user', null));
  });

  it('never mixes up agencies that work at the same moment', async () => {
    const one = (x: typeof A) => scope.inAgency(x.id, async () => { const seen = await db.query<{ agency_id: string }>(`select agency_id, pg_sleep(random() * 0.01) from o_member`); await new Promise((r) => { setTimeout(r, 1); }); const [again] = await db.transaction((q) => q<{ a: string }>(`select current_setting('app.agency') as a`)); return seen.every((r) => r.agency_id === x.id) && seen.length > 0 && again!.a === x.id; });
    expect((await Promise.all(Array.from({ length: 200 }, (_, i) => one(i % 2 ? A : B)))).every(Boolean)).toBe(true);
    // Nothing stays behind on a connection, also not after a failure.
    await scope.inAgency(A.id, () => db.query(`select 1 / 0`)).catch(() => undefined); const left = await Promise.all(Array.from({ length: 10 }, () => db.pool.query(`select current_setting('app.agency', true) as a, current_user::text as u, (select count(*)::int from o_member) as n`)));
    for (const r of left) { expect(r.rows[0].a || null).toBeNull(); expect(r.rows[0]).toMatchObject({ u: accounts.APP_ROLE, n: 0 }); }
  });
  it('gives the application no right to change tables, rules or accounts', async () => {
    const sql = [`create table zz_mine (id int)`, `alter table o_member disable row level security`, `drop policy agency_only on o_member`, `create policy mine on o_member using (true)`, `truncate o_member`, `alter role "${accounts.APP_ROLE}" bypassrls`, `create role zz_mine`, `create function zz_f() returns int language sql security definer as 'select 1'`, `set session authorization postgres`, `drop table o_member`];
    for (const text of sql) for (const run of [() => scope.inAgency(B.id, () => db.query(text)), () => scope.across('jobs', () => db.query(text))]) await expect(run(), text).rejects.toThrow(/permission denied|must be owner|only roles with/i);
    // Switching the rules off for a question makes the question fail, not answer.
    const client = await db.pool.connect(); try { await client.query('begin'); await client.query('set local row_security = off'); await expect(client.query('select * from o_member')).rejects.toThrow('row-level security'); } finally { await client.query('rollback'); client.release(); }
    for (const text of [`select * from session`, `select * from account`, `select * from two_factor`, `select * from platform_admin`]) await expect(scope.inAgency(B.id, () => db.query(text)), text).rejects.toThrow('permission denied');
  });
  it('lets an agency read the reference tables of the state, the plans and SupportSync, and change none', async () => {
    const { SHARED } = await import('../../src/db/shared-tables.js'); const read = Object.entries(SHARED).filter(([, v]) => v[0] === 'read').map(([t]) => t); expect(read.length).toBeGreaterThan(12);
    for (const t of read) { await scope.inAgency(B.id, () => db.query(`select 1 from ${t} limit 1`)); for (const text of [`delete from ${t} where false`, `insert into ${t} select * from ${t} where false`]) await expect(scope.inAgency(B.id, () => db.query(text)), text).rejects.toThrow(/permission denied/); }
  });
  it('shows background work on shared data no row of any agency, and lets it change nothing', async () => {
    const { SHARED } = await import('../../src/db/shared-tables.js'); const own = (await owner.ownerPool.query<{ t: string }>(`select table_name as t from information_schema.columns where table_schema = 'public' and column_name = 'agency_id' and table_name in (select tablename from pg_tables where schemaname = 'public')`)).rows.map((r) => r.t).filter((t) => !SHARED[t]); expect(own.length).toBeGreaterThan(300);
    const seen: string[] = []; for (const t of own) if ((await db.queryAs('shared-data', `select 1 from "${t}" where agency_id is not null limit 1`)).length) seen.push(t); expect(seen).toEqual([]);
    expect(await db.queryAs('shared-data', `select 1 from guidance_source limit 1`)).toBeInstanceOf(Array); await expect(db.queryAs('shared-data', `update guidance_source set title = title where false`)).rejects.toThrow('permission denied');
  });
  it('refuses work that names no agency, instead of finding nothing', async () => { await expect(scope.runScope(scope.requestScope(null), () => db.query(`select 1`))).rejects.toThrow('names no agency'); });

  it('answers no request with a record of another agency', async () => {
    const real: Array<[string, string]> = []; const list = Fastify({ pluginTimeout: 120_000 }); list.addHook('onRoute', (r) => { for (const m of [r.method].flat()) if (m === 'GET' && !(r as { websocket?: boolean }).websocket) real.push([m, r.url]); }); await list.register((await import('@fastify/websocket')).default); await list.register((await import('@fastify/multipart')).default); await list.register((await import('../../src/platform/routes.js')).platformRoutes); await list.register((await import('../../src/routes/index.js')).moduleRoutes); await list.close();
    const get = async (x: typeof A, path: string, agency = x.id) => app.inject({ method: 'GET', url: path, headers: { cookie: x.cookie, 'x-agency-id': agency } }); const path = (u: string) => u.replace(':object', 'member').replace(/:[A-Za-z]*(token|slug|code)\b/gi, 'nothing').replace(/:(year)/g, '2026').replace(/:\w+/g, A.member);
    // The control: the member's own agency does get an answer with the name.
    expect((await get(A, `/api/o/member/${A.member}`)).body).toContain(MARK); expect((await get(B, `/api/o/member/${A.member}`)).statusCode).toBe(404); expect((await get(B, `/api/o/member/${B.member}`, A.id)).statusCode).toBe(403);
    const leaks: string[] = []; let answered = 0; const todo = real.map(([, u]) => u).filter((u) => !/\*|events|stream/.test(u)); expect(todo.length).toBeGreaterThan(400);
    await Promise.all(Array.from({ length: 6 }, async () => { for (;;) { const u = todo.pop(); if (!u) return; const r = await get(B, `${path(u)}${u.includes('?') ? '' : `?member_id=${A.member}&member=${A.member}&id=${A.member}&q=${MARK}`}`); if (r.statusCode === 200) answered += 1; const body = r.body.replaceAll(MARK.toLowerCase(), MARK); if (body.includes(MARK) && !/"(q|query|search|text|term)":"[^"]*$/.test(body.slice(0, body.indexOf(MARK)))) leaks.push(u); } }));
    expect(leaks).toEqual([]); expect(answered).toBeGreaterThan(150);
    for (const [method, u, payload] of [['PATCH', `/api/o/member/${A.member}`, { last_name: 'Taken' }], ['DELETE', `/api/o/member/${A.member}`, undefined], ['POST', `/api/o/member/${A.member}/activity`, { type: 'note', body: 'Planted' }]] as const) expect((await app.inject({ method, url: u, headers: { cookie: B.cookie, 'x-agency-id': B.id }, ...(payload ? { payload } : {}) })).statusCode, u).toBeGreaterThanOrEqual(400);
    expect(await db.query(`select last_name, deleted_at from o_member where id = $1`, [A.member])).toEqual([{ last_name: MARK, deleted_at: null }]);
  }, 60_000);
  it('gives nothing from a route that forgot to ask who is there, and only its own agency behind a public link', async () => {
    const forgot = await app.inject({ method: 'GET', url: '/api/zztest-forgot', headers: { cookie: B.cookie, 'x-agency-id': B.id } }); expect(forgot.statusCode).toBe(500); expect(forgot.body).not.toContain(MARK);
    const link = await app.inject({ method: 'GET', url: `/api/public/zztest-entered?id=${A.member}` }); expect(link.statusCode).toBe(200); expect(link.json()).toEqual([]);
  });
  it('lets a request, a member website visit, a connected app or a job into one agency only, and into another never again', async () => {
    for (const way of ['public', 'member-website', 'connected-app', 'sign-in'] as const) await scope.runScope(scope.requestScope(way), async () => {
      expect((await db.query(`select id from o_member where id = any($1::uuid[])`, [[A.member, B.member]])).length, way).toBe(2); scope.enterAgency(B.id); expect(await db.query(`select id from o_member where id = any($1::uuid[])`, [[A.member, B.member]]), way).toEqual([{ id: B.member }]); expect(() => scope.enterAgency(A.id)).toThrow('another agency');
      // What the request starts and does not wait for stays in the agency too.
      expect(await new Promise((r) => { setTimeout(() => void db.query(`select id from o_member`).then(r), 1); })).toEqual([{ id: B.member }]);
    });
    await scope.across('jobs', async () => { for (const x of [A, B]) await scope.inAgency(x.id, async () => { expect(await db.query(`select id from o_member`)).toEqual([{ id: x.member }]); }); });
  });
  it('opens the console to Operators only', async () => { for (const path of ['/api/console/tenants', '/api/console/health', '/api/console/incidents', '/api/console/audit']) { const r = await app.inject({ method: 'GET', url: path, headers: { cookie: B.cookie, 'x-agency-id': B.id } }); expect(r.statusCode, path).toBeGreaterThanOrEqual(401); expect(r.body).not.toContain('Apart A'); } });
});
