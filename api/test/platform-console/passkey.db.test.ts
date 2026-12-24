// An Operator who holds a passkey gets into the console only on a sign-in made with it (CONS-002). Everyone is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const url = process.env.TEST_DATABASE_URL; const PASS = 'violet-Harbor-lamp-42';
describe.skipIf(!url)('passkeys of Operators', () => {
  let app: Awaited<ReturnType<typeof import('../../src/app.js')['buildApp']>>; let db: typeof import('../../src/db/client.js'); let userId = ''; let cookie = '';
  const me = () => app.inject({ method: 'GET', url: '/api/console/operators', headers: { cookie } });
  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true', OPERATOR_TWO_STEP: 'off' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js');
    await (await import('../../src/db/migrate.js')).runMigrations(); const { syncObjectTables } = await import('../../src/platform/ddl.js'); await syncObjectTables(); app = await (await import('../../src/app.js')).buildApp({ logger: false }); await syncObjectTables();
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const tag = Date.now(); const agency = await createAgency({ name: 'ZZTEST Passkey', slug: `zztest-pk-${tag}` }); const email = `op${tag}@example.test`;
    userId = await addUserToAgency({ agencyId: agency.id, roleId: agency.roles.agency_admin!, email, name: 'ZZTEST Operator', password: PASS });
    await db.query(`insert into platform_admin (user_id, role) values ($1,'admin')`, [userId]);
    const signed = await app.inject({ method: 'POST', url: '/api/auth/sign-in/email', headers: { origin: 'http://localhost:3100' }, payload: { email, password: PASS } });
    cookie = [signed.headers['set-cookie']].flat().map((c) => String(c).split(';')[0]).join('; ');
    await db.query(`update "user" set two_factor_enabled = true where id = $1`, [userId]);
    // The sign-in was made with the authenticator app too, so it holds whether or not a real agency is on file.
    await db.query(`update session_fact set method = 'authenticator' where user_id = $1`, [userId]);
  }, 120_000);
  afterAll(async () => { await db?.query(`delete from platform_admin where user_id = $1`, [userId]).catch(() => undefined); await app?.close(); await db?.pool.end().catch(() => undefined); });

  it('closes the console to a password sign-in once there is a passkey, and opens it to one made with it', async () => {
    expect((await me()).statusCode).toBe(200);
    await db.query(`insert into passkey (id, public_key, user_id, credential_id, counter, device_type, backed_up) values ($1, 'x', $2, $1, 0, 'singleDevice', false)`, [`zz-${userId}`, userId]);
    expect((await me()).statusCode).toBe(403);
    const [s] = await db.query<{ id: string }>(`select id from session where user_id = $1 order by created_at desc limit 1`, [userId]);
    await db.query(`insert into session_fact (session_id, user_id, method, at) values ($1, $2, 'passkey', $3) on conflict (session_id) do update set method = 'passkey'`, [s!.id, userId, new Date()]);
    expect((await me()).statusCode).toBe(200);
  });
});
