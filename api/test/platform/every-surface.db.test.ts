// No way across agencies (PLAT-003 to 007). An administrator of one agency calls every route of the product and every named action, reading and writing, with IDs of another
// agency: in the address, and inside a request about their own record. No answer may show anything of the other agency, nothing of it may change, and none of its IDs may
// stay on a record of theirs. SURFACE_ONLY=<pattern> asks only the ways whose name fits, to look at one again after a repair. Routes, actions, tables and record types come from the product itself, so a new one is in this test by itself.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { filled, twoAgencies, type Pair, type Side } from './two-agencies.js';

const url = process.env.TEST_DATABASE_URL;
/* eslint-disable @typescript-eslint/no-explicit-any */
/** Addresses that belong to nobody's agency, or end the session that asks. Each with its reason. */
const APART: Array<[RegExp, string]> = [[/^\/api\/auth\//, 'signing in, which knows no agency yet'], [/^\/api\/console\//, 'Operators only: test/platform/isolation.db.test.ts'], [/\/(events|stream)$/, 'an answer that never ends']];
describe.skipIf(!url)('every way into the data', () => {
  let pair: Pair; let A: Side; let B: Side; let db: typeof import('../../src/db/client.js'); let owner: typeof import('../../src/db/owner.js'); let engine: typeof import('../../src/platform/engine.js'); let settings: unknown; let theirs: Set<string>;
  const report: string[] = []; let own = 0; const answered = new Set<string>();
  /** One line per table of the other agency: any change shows in it. */
  const print = async (): Promise<Record<string, string>> => { const one = pair.tables.map((t) => `select '${t}' as t, count(*)::text || md5(coalesce(string_agg(md5(x::text), '' order by md5(x::text)), '')) as h from "${t}" x where agency_id = '${A.id}'`); const { rows } = await owner.ownerPool.query(one.join(' union all ')); return Object.fromEntries(rows.map((r) => [r.t, r.h])); };
  const call = async (method: string, path: string, body: unknown, portal: boolean) => pair.app.inject({ method: method as 'GET', url: path, headers: { cookie: portal ? B.member.cookie : B.cookie, 'x-agency-id': B.id, origin: 'http://localhost:5173', 'x-forwarded-for': `10.8.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}` }, ...(method === 'GET' ? {} : { payload: (body ?? {}) as object }) });
  /** Nobody is asked for a password again, and the agency's setup and roles stay as they were, whatever was sent. */
  const ready = async () => {
    await owner.ownerPool.query(`insert into signing_ok (user_id, session_id, at) select user_id, id, now() from session where user_id = any($1) on conflict (user_id, session_id) do update set at = now()`, [[B.user, B.member.user]]);
    const r = await owner.ownerPool.query(`update agency set settings = $2, status = 'active' where id = $1 and (settings is distinct from $2 or status <> 'active') returning id`, [B.id, settings]); if (r.rowCount) engine.invalidateAgencySetup(B.id);
  };
  beforeAll(async () => {
    pair = await twoAgencies(url!); ({ A, B } = pair); db = await import('../../src/db/client.js'); owner = await import('../../src/db/owner.js'); engine = await import('../../src/platform/engine.js');
    [{ settings }] = (await owner.ownerPool.query(`select settings from agency where id = $1`, [B.id])).rows; theirs = new Set(Object.values(A.known));
  }, 900_000);
  afterAll(async () => { await pair?.app.close(); await db?.pool.end().catch(() => undefined); });

  /** What an answer says about the other agency that the question did not hold. */
  const shown = (text: string) => [A.mark, A.id, A.email, A.member.email].filter((x) => text.includes(x)).concat([...theirs].filter((id) => text.includes(id)).slice(0, 2));
  interface Question { name: string; method: string; path: (id: Side) => string; body: (id: Side) => unknown; portal: boolean }
  async function ask(questions: Question[]) {
    const found: string[] = []; let before = await print(); let group: string[] = [];
    const compare = async () => { const after = await print(); const changed = Object.keys(before).filter((t) => before[t] !== after[t]); if (changed.length) found.push(`changed ${changed.join(', ')} by one of: ${group.join(' | ')}`); before = after; group = []; };
    for (const q of questions.filter((x) => !process.env.SURFACE_ONLY || new RegExp(process.env.SURFACE_ONLY).test(x.name))) {
      await ready(); let mine = 0; const said: number[] = [];
      for (const [way, at, inside] of [['their record', A, A], ['our record', B, B], ['their ID on our record', B, A]] as const) {
        const body = q.body(inside); if (way === 'their ID on our record' && !JSON.stringify(body ?? {}).includes(A.twin) && !q.path(A).includes('?')) continue;
        let r = await call(q.method, q.path(at).replace('?~', q.method === 'GET' ? `?member_id=${inside.twin}&member=${inside.twin}&memberId=${inside.twin}&id=${inside.twin}&program_id=${inside.twin}&q=${inside.mark}&search=${inside.mark}` : ''), body, q.portal);
        if (r.statusCode === 401) { await pair.signIn(B); r = await call(q.method, q.path(at).replace('?~', ''), body, q.portal); }
        said.push(r.statusCode); if (way === 'our record') { mine = r.statusCode; if (r.statusCode < 300) own += 1; } else if (r.statusCode < 300) answered.add(q.name);
        const asked = q.method === 'GET' ? A.mark : ''; const text = asked ? r.payload.replace(new RegExp(`"(q|query|search|text|term)":"[^"]*"`, 'gi'), '') : r.payload; const seen = shown(text); if (seen.length) found.push(`${q.name} (${way}, ${r.statusCode}) shows ${seen.join(' ')}: ${text.slice(Math.max(0, text.indexOf(seen[0]!) - 120), text.indexOf(seen[0]!) + 60)}`);
        if (r.statusCode >= 500 && !['not_connected'].includes(r.statusCode as never)) report.push(`${q.name} ${way} ${r.statusCode} ${r.payload.slice(0, 160)}`);
      }
      report.push(`~ ${q.name} ${said.join(' ')} ${mine}`); group.push(q.name); if (group.length >= 40) await compare();
    }
    await compare(); return found;
  }
  /** Every place of our own rows that holds an ID of theirs. */
  async function planted(): Promise<string[]> {
    const { rows } = await owner.ownerPool.query(`select c.table_name as t, c.column_name as c from information_schema.columns c where c.table_schema = 'public' and c.udt_name in ('uuid', '_uuid', 'text', '_text', 'jsonb') and c.is_generated = 'NEVER'`); const out: string[] = []; const ids = [A.twin, A.id, A.user, ...theirs];
    for (const t of pair.tables.filter((x) => x !== 'audit_log')) { // The trail names what was asked for, a refusal included.
      const cols = rows.filter((r) => r.t === t && r.c !== 'agency_id').map((r) => r.c as string); if (!cols.length) continue;
      // A tile of a dashboard carries a name that the browser made up; it names no record. Everything else in the same value is looked at.
      const words = (c: string) => (t === 'dashboard' || t === 'setup_change' ? `regexp_replace("${c}"::text, '"id": "[^"]*"', '', 'g')` : `"${c}"::text`);
      const { rows: hit } = await owner.ownerPool.query(`select ${cols.map((c) => `count(*) filter (where ${words(c)} ~ $2)::int as "${c}"`).join(', ')} from "${t}" where agency_id = $1`, [B.id, ids.join('|')]); for (const c of cols) if (hit[0][c]) out.push(`${t}.${c}`);
    }
    return out.sort();
  }
  const inPath = (route: string, s: Side) => route.replace(/:object\b/, 'member').replace(/:(\w+)(\([^)]*\))?/g, (_, k: string) => (/user/i.test(k) ? s.user : /token|slug|code|name$/i.test(k) ? 'zztest' : k === 'year' ? '2026' : k === 'version' ? '1' : k === 'side' ? 'front' : k === 'lang' ? 'en' : s.twin)).replace('*', s.twin);
  const fits = (r: [string, string]) => !APART.some(([x]) => x.test(r[1]));

  it('answers no question with anything of another agency', async () => {
    const found = await ask(pair.routes.filter((r) => r[0] === 'GET' && fits(r)).map(([method, route]) => ({ name: `${method} ${route}`, method, path: (s) => `${inPath(route, s)}?~`, body: () => undefined, portal: route.startsWith('/api/portal') })));
    expect(found).toEqual([]);
  }, 600_000);
  it('changes nothing of another agency, and keeps none of its IDs, by any route', async () => {
    const { inputOf } = await import('../../src/modules/assistant/catalog.js'); const order = { POST: 0, PUT: 1, PATCH: 2, DELETE: 3 } as Record<string, number>;
    const questions = pair.routes.filter((r) => r[0] !== 'GET' && r[1] !== '/api/actions/:name' && fits(r)).sort((x, y) => order[x[0]]! - order[y[0]]!).flatMap(([method, route]) => [true, false].map((more): Question => ({ name: `${method} ${route}${more ? '' : ' (short)'}`, method, path: (s) => inPath(route, s), body: (s) => filled(inputOf(method, route)?.body ?? { type: 'object', properties: { member_id: { type: 'string', format: 'uuid' } } }, s, '', more), portal: route.startsWith('/api/portal') })));
    const found = await ask(questions); expect(found).toEqual([]);
  }, 900_000);
  it('changes nothing of another agency, and keeps none of its IDs, by any named action', async () => {
    const { allActions } = await import('../../src/platform/actions.js');
    const found = await ask(allActions().flatMap((a) => { const schema = z.toJSONSchema(a.input, { io: 'input', unrepresentable: 'any' }); return [true, false].map((more): Question => ({ name: `${a.name}${more ? '' : ' (short)'}`, method: 'POST', path: () => `/api/actions/${a.name}`, body: (s) => filled(schema, s, '', more), portal: false })); }));
    expect(found).toEqual([]);
  }, 900_000);
  it('has kept no ID of another agency anywhere', async () => { expect(await planted()).toEqual([]); if (!process.env.SURFACE_ONLY) { expect(own).toBeGreaterThan(300); expect(answered.size).toBeGreaterThan(0); } }, 120_000);
});
