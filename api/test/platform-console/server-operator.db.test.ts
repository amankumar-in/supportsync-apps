// The way back when no Operator can sign in: only from the server's configuration, one account that exists, only the named permissions, once. Everyone is fictional.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const url = process.env.TEST_DATABASE_URL; const files = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(d, e.name)) : e.name.endsWith('.ts') ? [join(d, e.name).replaceAll('\\', '/')] : []));
it('is started by the server and by nothing else', () => {
  const uses = files('src').filter((f) => /server-operator\.js|grantFromServer/.test(readFileSync(f, 'utf8'))).sort(); expect(uses).toEqual(['src/modules/platform-console/server-operator.ts', 'src/startup.ts']);
});
describe.skipIf(!url)('an Operator from the server setting', () => {
  let db: typeof import('../../src/db/client.js'); let m: typeof import('../../src/modules/platform-console/server-operator.js'); const tag = Date.now(); const id = `zztest-server-op-${tag}`; const email = `server-op@zz${tag}.test`;
  const operator = async () => (await db.query<{ role: string; keys: string[] }>(`select a.role, o.keys from platform_admin a left join pc_operator o on o.user_id = a.user_id where a.user_id = $1`, [id]))[0]; const log = () => db.query<{ user_id: string | null; user_name: string; summary: string }>(`select user_id, user_name, summary from pc_audit where target = $1 order by id`, [id]);
  beforeAll(async () => { Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' }); db = await import('../../src/db/client.js'); m = await import('../../src/modules/platform-console/server-operator.js'); await db.queryAs('test', `insert into \"user\" (id, name, email, email_verified, created_at, updated_at) values ($1, 'Zztest Server', $2, true, now(), now())`, [id, email]); vi.spyOn(console, 'error').mockImplementation(() => undefined); }, 60_000);
  afterAll(async () => { vi.restoreAllMocks(); await db?.query(`delete from platform_admin where user_id = $1`, [id]); await db?.query(`delete from pc_operator where user_id = $1`, [id]); await db?.pool.end().catch(() => undefined); });
  it('adds nobody without a setting, with a wrong one, or for an account that does not exist', async () => {
    expect(await m.grantFromServer('')).toBe('none'); for (const bad of [email, `${email}=`, `${email}=readiness.manage,everything`, `${email}=admin`, 'readiness.manage', `${email}=audit.view=x`, `a@b.test,${email}=audit.view`]) expect(await m.grantFromServer(bad), bad).toBe('not_valid');
    expect(await m.grantFromServer(`nobody@zz${tag}.test=readiness.manage`)).toBe('no_account'); expect(await operator()).toBeUndefined(); expect(await log()).toEqual([]);
  });
  it('gives the named permissions and nothing more, and writes who and from where', async () => {
    expect(await m.grantFromServer(` ${email.toUpperCase()} = readiness.manage `)).toBe('added'); expect(await operator()).toEqual({ role: 'operator', keys: ['readiness.manage'] });
    expect(await log()).toEqual([{ user_id: null, user_name: 'System', summary: `Operator ${email} was added from the server’s configuration, with: Manage onboarding questionnaires, health plan readiness, and go-live checklists.` }]);
  });
  it('does nothing the second time, also after the Operator was removed', async () => {
    expect(await m.grantFromServer(`${email}=readiness.manage`)).toBe('done_before');
    await db.query(`delete from platform_admin where user_id = $1`, [id]); expect(await m.grantFromServer(`${email}=readiness.manage`)).toBe('done_before'); expect(await operator()).toBeUndefined(); expect(await log()).toHaveLength(1);
  });
  it('widens one who is there, once, and never takes anything away', async () => {
    await db.query(`insert into platform_admin (user_id, role) values ($1, 'operator')`, [id]); await db.query(`update pc_operator set keys = '{audit.view}', ends_on = '2020-01-01' where user_id = $1`, [id]);
    expect(await m.grantFromServer(`${email}=operators.manage`)).toBe('widened'); expect((await operator())!.keys.sort()).toEqual(['audit.view', 'operators.manage']);
    expect((await db.query(`select ends_on from pc_operator where user_id = $1`, [id]))).toEqual([{ ends_on: null }]);
    expect((await log()).at(-1)!.summary).toContain('was widened from the server’s configuration, with: ');
    // Taken away on the Operators page, it stays away.
    await db.query(`update pc_operator set keys = '{audit.view}' where user_id = $1`, [id]); expect(await m.grantFromServer(`${email}=operators.manage`)).toBe('done_before'); expect((await operator())!.keys).toEqual(['audit.view']);
    // An administrator has everything and is left as they are.
    await db.query(`update platform_admin set role = 'admin' where user_id = $1`, [id]); expect(await m.grantFromServer(`${email}=sales.work`)).toBe('is_operator'); expect((await operator())!.keys).toEqual(['audit.view']);
  });
});
