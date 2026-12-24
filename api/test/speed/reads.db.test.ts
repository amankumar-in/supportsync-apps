// How fast the product answers with a full agency: SPEED=1 npx vitest run test/speed. It is not part of the ordinary run, because it takes minutes and measures the machine it runs on.
// Every address that reads and every action that reads is asked by an administrator and by a care manager. The slowest ones are written to SPEED_OUT. Every person is fictional.
import Fastify from 'fastify';
import { appendFileSync, writeFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const url = process.env.TEST_DATABASE_URL; const PASS = 'violet-Harbor-lamp-42'; const MEMBERS = Number(process.env.SPEED_MEMBERS ?? 4000);
/** How many of each there are for one member. The rest of the record types stay at one or two. */
const EACH: Record<string, number> = { coverage: 1, episode: 1, note: 12, task: 8, calendar_event: 10, service_line: 10, claim: 8, document: 6, outreach_attempt: 5, authorization: 2, referral: 1, care_plan: 1, consent: 2, diagnosis: 4, medication: 4, eligibility_check: 6, form_response: 2, conversation: 1, member_contact: 2 };
/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url || !process.env.SPEED)('speed with a full agency', () => {
  let app: Awaited<ReturnType<typeof import('../../src/app.js')['buildApp']>>; let db: typeof import('../../src/db/client.js'); let agencyId: string; let sys: any; const ids: Record<string, string> = {}; const people: Record<string, { id: string; cookie: string }> = {};
  const call = async (who: string, method: string, path: string, payload?: unknown) => { const at = performance.now(); const r = await app.inject({ method: method as 'GET', url: path, headers: { cookie: people[who]!.cookie, 'x-agency-id': agencyId }, ...(payload === undefined ? {} : { payload: payload as object }) }); return { s: r.statusCode, ms: performance.now() - at, size: r.rawPayload.length, text: r.statusCode >= 300 ? r.body.slice(0, 160) : '' }; };
  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); const engine = await import('../../src/platform/engine.js'); await (await import('../../src/db/migrate.js')).runMigrations(); await (await import('../../src/platform/ddl.js')).syncObjectTables();
    app = await (await import('../../src/app.js')).buildApp(); await app.ready();
    const enter = async (key: string, email: string) => { const r = await app.inject({ method: 'POST', url: '/api/auth/sign-in/email', headers: { 'x-forwarded-for': `10.9.0.${Object.keys(people).length + 1}`, origin: 'http://localhost:5173' }, payload: { email, password: PASS } }); expect(r.statusCode).toBe(200); people[key] = { id: (r.json() as { user: { id: string } }).user.id, cookie: r.cookies.map((c) => `${c.name}=${c.value}`).join('; ') }; };
    // A database that was filled before is measured again as it is, which saves the minutes of filling.
    const [full] = await db.queryAs<{ id: string; slug: string }>('test', `select a.id, a.slug from agency a where a.slug like 'zztest-speed-%' and (select count(*) from o_member m where m.agency_id = a.id) >= $1 order by a.created_at desc limit 1`, [MEMBERS]);
    if (full) { agencyId = full.id; for (const key of ['admin', 'care']) await enter(key, `${key}@${full.slug}.test`); sys = await (await import('../../src/modules/workflow/store.js')).systemCtx(agencyId);
      for (const { key } of (await import('../../src/platform/registry.js')).allObjects()) { const [row] = await db.query<{ id: string }>(`select id from o_${key} where agency_id = $1 and deleted_at is null order by created_at desc limit 1`, [agencyId]); if (row) ids[key] = row.id; } return; }
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const slug = `zztest-speed-${Date.now()}`; const agency = await createAgency({ name: 'ZZTEST Speed Agency', slug, timezone: 'America/Los_Angeles' }); agencyId = agency.id;
    const staff: string[] = [];
    for (const [key, role] of [['admin', 'agency_admin'], ['care', 'care_manager'], ...Array.from({ length: 12 }, (_, i) => [`cm${i}`, 'care_manager'])] as Array<[string, string]>) {
      const email = `${key}@${slug}.test`; const id = await addUserToAgency({ agencyId, roleId: (agency.roles as Record<string, string>)[role]!, name: `ZZTEST ${key}`, email, password: PASS }); staff.push(id); if (staff.length > 2) continue;
      await enter(key, email);
    }
    sys = await (await import('../../src/modules/workflow/store.js')).systemCtx(agencyId); const admin = people.admin!.id;
    const make = async (object: string, data: Record<string, unknown>) => (ids[object] = (await engine.createRecord(sys, object, data, { system: true, skipHooks: true })).id);
    const member = await make('member', { first_name: 'ZZTEST', last_name: 'First', date_of_birth: '1981-04-09', cin: '91234567A', care_manager_id: admin, owner_id: admin, status: 'active' }); const payer = await make('payer', { name: 'ZZTEST Plan', type: 'medi_cal_mcp' });
    const program = await make('program', { name: 'ZZTEST ECM', type: 'ecm' }); await make('episode', { member_id: member, owner_id: admin, program_id: program, payer_id: payer, stage: 'enrolled', care_manager_id: admin });
    await (await import('../security/one-of-each.js')).oneOfEach(sys, ids, admin, 'ZZTEST words');
    // The agency is filled by copying what the engine made: other people, other days, everything else as it was saved.
    const columns = async (table: string) => (await db.query<{ n: string; t: string }>(`select column_name as n, udt_name as t from information_schema.columns where table_schema = 'public' and table_name = $1 and is_generated = 'NEVER'`, [table]));
    const unique = async (table: string) => new Set((await db.query<{ d: string }>(`select indexdef as d from pg_indexes where tablename = $1 and indexdef ilike 'create unique%'`, [table])).flatMap((r) => r.d.slice(r.d.indexOf('(')).match(/[a-z_0-9]+/g) ?? []));
    const copy = async (object: string, sets: Record<string, string>, from: string) => { const table = `o_${object}`; const cols = await columns(table); const once = await unique(table);
      const value = (c: { n: string; t: string }) => { if (c.n === 'id') return 'gen_random_uuid()'; if (sets[c.n]) return sets[c.n]!; if (c.n === 'agency_id') return 't.agency_id'; if (['date', 'timestamptz'].includes(c.t)) return c.n === 'date_of_birth' ? `t.${c.n} - (g * 7 % 18000)` : `t.${c.n} - make_interval(days => (g * 13 % 540)::int)`;
        if (once.has(c.n) && ['text', 'varchar'].includes(c.t)) return `left(t.${c.n}, 20) || '-' || g`; if (once.has(c.n) && c.t === 'uuid') return 'null'; return `t.${c.n}`; };
      await db.query(`insert into ${table} (${cols.map((c) => `"${c.n}"`).join(', ')}) select ${cols.map((c) => (c.t === 'date' ? `(${value(c)})::date` : value(c))).join(', ')} from ${from}`); };
    const own = `(array[${staff.map((s) => `'${s}'::uuid`).join(',')}])[1 + (m.n % ${staff.length})]`;
    await copy('member', { last_name: `'Person' || g`, first_name: `'ZZTEST' || (g % 90)`, care_manager_id: own.replace('m.n', 'g'), owner_id: own.replace('m.n', 'g'), cin: 'null', cin__match: 'null', merged_into_id: 'null' }, `o_member t, generate_series(1, ${MEMBERS}) g where t.id = '${member}'`);
    await db.query(`create temp table speed_members as select id, row_number() over () as n from o_member where agency_id = '${agencyId}'`).catch(() => undefined);
    const members = `(select id, row_number() over (order by id) as n from o_member where agency_id = '${agencyId}')`; const one = (o: string) => `(select * from o_${o} where agency_id = '${agencyId}' order by created_at limit 6)`;
    const failed: string[] = []; const { getObject } = await import('../../src/platform/registry.js');
    for (const [object, each] of Object.entries(EACH)) { const def = getObject(object); if (!def) { failed.push(`${object}: no such type`); continue; }
      const sets: Record<string, string> = { member_id: 'm.id' }; for (const f of def.fields) { if (f.type === 'user') sets[f.key] = own; /* A link to another record of a member (what it corrects, its charge) is not copied: half the agency would hang on one record. */ if (f.type === 'lookup' && f.ref !== 'member' && getObject(f.ref ?? '')?.fields.some((x) => x.ref === 'member')) sets[f.key] = 'null'; } if (object !== 'episode' && def.fields.some((f) => f.key === 'episode_id')) sets.episode_id = `(select e.id from o_episode e where e.agency_id = '${agencyId}' and e.member_id = m.id limit 1)`;
      await copy(object, sets, `(select x.*, row_number() over () as rn, count(*) over () as many from ${one(object)} x) t, ${members} m, generate_series(m.n * ${each} + 1, m.n * ${each} + ${each}) g where t.rn = 1 + g % t.many and m.id <> '${member}'`).catch((e: Error) => failed.push(`${object}: ${e.message}`)); }
    await db.query(`analyze`); console.log(JSON.stringify(failed)); expect(failed).toEqual([]);
  }, 600_000);
  afterAll(async () => { await app?.close(); await db?.pool.end().catch(() => undefined); });

  it('answers every question to read in good time', async () => {
    const { allObjects } = await import('../../src/platform/registry.js'); const { allActions } = await import('../../src/platform/actions.js'); const day = new Date().toISOString().slice(0, 10); const back = new Date(Date.now() - 60 * 86_400_000).toISOString().slice(0, 10); const month = day.slice(0, 7);
    const routes: string[] = []; const list = Fastify({ pluginTimeout: 120_000 }); list.addHook('onRoute', (r) => { if ([r.method].flat().includes('GET') && !(r as { websocket?: boolean }).websocket) routes.push(r.url); });
    await list.register((await import('@fastify/websocket')).default as any); await list.register((await import('@fastify/multipart')).default as any); await list.register((await import('../../src/platform/routes.js')).platformRoutes); await list.register((await import('../../src/routes/index.js')).moduleRoutes); await list.ready();
    const rest = `date=${day}&day=${day}&month=${month}&year=${day.slice(0, 4)}&test=ZZTEST`; const WAYS = ['', `?member_id=${ids.member}&memberId=${ids.member}&q=ZZTEST&search=ZZTEST`, `?from=${back}&to=${day}&${rest}&period=${month}`, `?from=${back}T08:00:00Z&to=${day}T20:00:00Z&start=${back}T08:00:00Z&end=${day}T20:00:00Z&${rest}`, `?program_id=${ids.program}&payer_id=${ids.payer}&from=${back}&to=${day}&${rest}`];
    const seen: Array<{ who: string; name: string; ms: number; size: number }> = []; const elsewhere = /^\/fhir\/|^\/api\/(console|public|portal|auth|v1)\b|stream|events\/live/;
    const time = async (who: string, name: string, method: string, path: string, body?: unknown) => { const first = await call(who, method, path, body); if (first.s >= 300) return false; const again = await call(who, method, path, body); seen.push({ who, name, ms: again.ms, size: again.size }); if (again.ms > 500 && process.env.SPEED_OUT) appendFileSync(`${process.env.SPEED_OUT}.slow`, `${Math.round(again.ms)} ms ${who} ${name}\n`); return true; };
    const only = new RegExp(process.env.SPEED_ONLY ?? '.');
    for (const who of ['admin', 'care']) {
      for (const route of routes) { if (elsewhere.test(route) || route.includes(':object') || !only.test(route)) continue; const noun = Object.keys(ids).filter((k) => route.includes(k.replaceAll('_', '-')) || route.includes(k)); const tries = route.includes(':') ? [...new Set([...noun.map((k) => ids[k]!), ids.member!])] : [''];
        outer: for (const id of tries) for (const way of WAYS) if (await time(who, route, 'GET', route.replace(/:([a-zA-Z]+)/g, id) + way)) break outer; }
      for (const { key, fields } of allObjects()) { const name = `/api/o/${key}`; if (!only.test(name)) continue; await time(who, `${name}/query`, 'POST', `${name}/query`, {}); await time(who, `${name}/query q`, 'POST', `${name}/query`, { q: 'ZZTEST5' }); await time(who, `${name}/lookup`, 'POST', `${name}/lookup`, { q: 'ZZ' }); if (ids[key]) await time(who, `${name}/:id`, 'GET', `${name}/${ids[key]}`); if (fields.some((f) => f.key === 'member_id')) await time(who, `${name}/query member`, 'POST', `${name}/query`, { filters: [{ field: 'member_id', op: 'eq', value: ids.member }] }); }
      for (const a of allActions()) { if (a.effect !== 'read' || !only.test(a.name)) continue; const shape = a.input.shape as Record<string, unknown>; const input = Object.fromEntries(Object.keys(shape).flatMap((k) => { const v = /^(member|memberId|member_id)$/.test(k) ? ids.member : ids[k.replace(/_?id$/i, '')] ?? (/^(q|query|search|text)$/.test(k) ? 'ZZTEST5' : /from|start/.test(k) ? back : /to$|end|until/.test(k) ? day : undefined); return v === undefined ? [] : [[k, v]]; }));
        if (!await time(who, `action ${a.name}`, 'POST', `/api/actions/${a.name}`, input)) await time(who, `action ${a.name}`, 'POST', `/api/actions/${a.name}`, {}); }
    }
    const sorted = seen.map((x) => x.ms).sort((a, b) => a - b); const at = (p: number) => Math.round(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))] ?? 0);
    const report = [`${seen.length} questions, half ${at(0.5)} ms, 95% ${at(0.95)} ms, 99% ${at(0.99)} ms`, ...seen.sort((a, b) => b.ms - a.ms).slice(0, 150).map((x) => `${Math.round(x.ms)} ms\t${Math.round(x.size / 1024)} KB\t${x.who}\t${x.name}`)].join('\n'); if (process.env.SPEED_OUT) writeFileSync(process.env.SPEED_OUT, report); console.log(report.split('\n').slice(0, 25).join('\n'));
    expect(at(0.95)).toBeLessThan(500); expect(at(0.99)).toBeLessThan(1500);
  }, 1_800_000);
});
