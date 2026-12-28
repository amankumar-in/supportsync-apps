// What the tests of plans, counties and rule changes share: a running app, four Operators and one agency they belong to. Every name is fictional.
/* eslint-disable @typescript-eslint/no-explicit-any */
export async function consoleArea(url: string, name: string, net: string) {
  Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true', OPERATOR_TWO_STEP: 'off' }); delete process.env.CONSOLE_HOST;
  await import('../../src/objects/index.js'); const db = await import('../../src/db/client.js'); await (await import('../../src/db/migrate.js')).runMigrations(); const app: any = await (await import('../../src/app.js')).buildApp({ logger: false }); await (await import('../../src/platform/ddl.js')).syncObjectTables();
  const tag = Date.now(); const PASS = 'violet-Harbor-lamp-1!'; const who: Record<string, { id: string; cookie: string }> = {}; let n = 0; const made: string[] = []; const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js');
  const agency = async (word: string) => { const a = await createAgency({ name: `ZZTEST ${name} ${word} ${tag}`, slug: `zztest-${name}-${word}-${tag}`.toLowerCase(), timezone: 'America/Los_Angeles' }); made.push(a.id); return a; };
  const call = async (as: string, method: string, path: string, payload?: any) => { const r = await app.inject({ method, url: path, headers: { cookie: who[as]!.cookie }, ...(payload === undefined ? {} : { payload }) }); return { status: r.statusCode as number, body: String(r.headers['content-type']).includes('json') ? r.json() : null, said: r.body as string }; };
  const home = await agency('Home');
  const person = async (key: string, full: string, at = home) => { const email = `${key}@${name}${tag}.test`.toLowerCase(); const id = await addUserToAgency({ agencyId: at.id, roleId: at.roles.agency_admin!, name: full, email, password: PASS }); const r = await app.inject({ method: 'POST', url: '/api/auth/sign-in/email', headers: { 'x-forwarded-for': `${net}.${++n}` }, payload: { email, password: PASS } }); who[key] = { id, cookie: [r.headers['set-cookie']].flat().map((c: any) => String(c).split(';')[0]).join('; ') }; return id; };
  for (const [key, full, role, keys, scope] of [['one', 'Ona One', 'operator', ['readiness.manage'], null], ['two', 'Tao Two', 'operator', ['readiness.manage'], null], ['three', 'Thea Three', 'operator', ['readiness.manage'], null], ['limited', 'Lia Limited', 'operator', ['readiness.manage'], home.id], ['none', 'Noor Nokey', 'operator', ['audit.view'], null]] as const) {
    const id = await person(key, full); await db.query(`insert into platform_admin (user_id, role) values ($1, $2)`, [id, role]); await db.query(`insert into pc_operator (user_id, keys, scope_agency_id) values ($1, $2, $3) on conflict (user_id) do update set keys = excluded.keys, scope_agency_id = excluded.scope_agency_id`, [id, keys, scope]);
  }
  for (const key of ['one', 'two', 'three']) { const r = await call(key, 'POST', '/api/console/confirm', { password: PASS }); if (r.status !== 200) throw new Error(r.said); }
  /** An approval that could not be applied is answered with 200 and the state `failed`. For these tests that is a refusal. */
  const approve = async (as: string, id: string) => { const r = await call(as, 'POST', `/api/console/approvals/${id}/approve`, {}); return r.status === 200 && r.body.state !== 'done' ? { ...r, status: 409 } : r; };
  const end = async () => {
    const ids = Object.values(who).map((w) => w.id); await db.query(`delete from pc_approval where asked_by = any($1)`, [ids]); for (const t of ['pc_operator', 'platform_admin']) await db.query(`delete from ${t} where user_id = any($1::text[])`, [ids]);
    for (const id of made) await db.query(`update agency set status = 'closed' where id = $1`, [id]); await app.close(); await db.pool.end();
  };
  return { app, db, tag, who, home, agency, person, call, approve, end };
}
export type Area = Awaited<ReturnType<typeof consoleArea>>;
export const plus = (d: string, k: number) => new Date(Date.parse(`${d}T12:00:00Z`) + k * 864e5).toISOString().slice(0, 10);
