// An Operator who signed in with a password alone, on a console that let them: once a real agency is held, the console leads them through setting up the
// authenticator app and then lets them in, on that sign-in and on the next one. Nobody is shut out. Everyone is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const url = process.env.TEST_DATABASE_URL;
/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('an Operator when two-step verification becomes required', () => {
  let app: Awaited<ReturnType<typeof import('../../src/app.js')['buildApp']>>; let db: typeof import('../../src/db/client.js'); let real = ''; let ip = 1; let was: string | undefined;
  const at = Date.now(); const PASS = 'Quiet-Harbor-Lantern-9471!'; const others: Array<{ id: string; settings: unknown }> = [];
  const jar = () => { const have = new Map<string, string>(); return { take: (r: { headers: Record<string, unknown> }) => { for (const c of [r.headers['set-cookie'] ?? []].flat()) { const [pair] = String(c).split(';'); const i = pair!.indexOf('='); if (i > 0) { const [k, v] = [pair!.slice(0, i), pair!.slice(i + 1)]; if (v) have.set(k, v); else have.delete(k); } } }, header: () => [...have].map(([k, v]) => `${k}=${v}`).join('; ') }; };
  const send = async (j: ReturnType<typeof jar>, method: 'GET' | 'POST', path: string, payload?: object) => { const r = await app.inject({ method, url: path, headers: { ...(j.header() ? { cookie: j.header() } : {}), origin: 'http://localhost:5173', 'x-forwarded-for': `10.9.${ip % 200}.${ip++ % 250}` }, ...(payload ? { payload } : {}) }); j.take(r); let b: any = r.body; try { b = JSON.parse(r.body); } catch { /* words */ } return { s: r.statusCode, b }; };

  beforeAll(async () => {
    was = process.env.OPERATOR_TWO_STEP;
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true', OPERATOR_TWO_STEP: 'off' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); await (await import('../../src/db/migrate.js')).runMigrations(); const { syncObjectTables } = await import('../../src/platform/ddl.js'); await syncObjectTables();
    app = await (await import('../../src/app.js')).buildApp({ logger: false }); await syncObjectTables();
    // Other test files leave real agencies behind: they stand aside while this one decides when the first real one arrives.
    others.push(...await db.query<{ id: string; settings: unknown }>(`select id, settings from agency where settings->'platform'->>'kind' = 'production'`));
    await db.query(`update agency set settings = jsonb_set(settings, '{platform,kind}', '"demo"') where settings->'platform'->>'kind' = 'production'`);
    real = (await (await import('../../src/lib/agencies.js')).createAgency({ name: 'ZZTEST Later Real', slug: `zztest-later-${at}` })).id;
  }, 120_000);
  afterAll(async () => {
    await db?.query(`update agency set settings = settings #- '{platform,kind}' where id = $1`, [real]).catch(() => undefined);
    for (const o of others) await db.query(`update agency set settings = $2 where id = $1`, [o.id, JSON.stringify(o.settings)]).catch(() => undefined);
    if (was === undefined) delete process.env.OPERATOR_TWO_STEP; else process.env.OPERATOR_TWO_STEP = was;
    await app?.close(); await db?.pool.end().catch(() => undefined);
  });

  for (const place of ['a place in an agency', 'no place in any agency'] as const) it(`leads an Operator with ${place} through it, and lets them in`, async () => {
    const email = `zz-op-${place.startsWith('no') ? 'alone' : 'member'}-${at}@zz.test`;
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js');
    const home = await createAgency({ name: 'ZZTEST Op Home', slug: `zztest-ophome-${place.length}-${at}` });
    const userId = await addUserToAgency({ agencyId: home.id, roleId: (home.roles as Record<string, string>).agency_admin!, name: 'ZZTEST Operator', email, password: PASS });
    if (place.startsWith('no')) await db.query(`delete from membership where user_id = $1`, [userId]);
    await db.query(`insert into platform_admin (user_id, role) values ($1, 'admin')`, [userId]);
    await db.query(`update agency set settings = settings #- '{platform,kind}' where id = $1`, [real]);

    const first = jar(); expect((await send(first, 'POST', '/api/auth/sign-in/email', { email, password: PASS })).s).toBe(200);
    const before = await send(first, 'GET', '/api/console/me'); expect([before.s, before.b.twoStep?.missing]).toEqual([200, null]);
    await db.query(`update agency set settings = jsonb_set(coalesce(settings, '{}'), '{platform}', '{"kind":"production"}') where id = $1`, [real]);

    // The console still answers who they are, with what is missing; its pages wait.
    const asked = await send(first, 'GET', '/api/console/me'); expect(asked.b.twoStep.missing, JSON.stringify(asked.b)).toContain('two-step verification');
    expect((await send(first, 'GET', '/api/console/operators')).s).toBe(403);
    // A passkey is offered, and named, only to somebody with a place in an agency.
    expect([asked.b.twoStep.passkeys, asked.b.twoStep.missing.includes('passkey')]).toEqual(place.startsWith('no') ? [false, false] : [true, true]);
    const on = await send(first, 'POST', '/api/auth/two-factor/enable', { password: PASS }); expect(on.s, JSON.stringify(on.b)).toBe(200);
    const { createOTP } = await import('@better-auth/utils/otp'); const { base32 } = await import('@better-auth/utils/base32');
    const secret = new TextDecoder().decode(base32.decode(new URL(on.b.totpURI).searchParams.get('secret')!)); const code = () => createOTP(secret, { period: 30, digits: 6 }).totp();
    expect((await send(first, 'POST', '/api/auth/two-factor/verify-totp', { code: await code() })).s).toBe(200);
    // "Continue to the console" lets them in, without signing out.
    const after = await send(first, 'GET', '/api/console/me'); expect(after.b.twoStep.missing, JSON.stringify(after.b)).toBeNull();
    expect((await send(first, 'GET', '/api/console/operators')).s).toBe(200);

    // The next sign-in asks for the code and lets them in.
    const next = jar(); const again = await send(next, 'POST', '/api/auth/sign-in/email', { email, password: PASS }); expect(again.b.twoFactorRedirect, JSON.stringify(again.b)).toBe(true);
    expect((await send(next, 'POST', '/api/auth/two-factor/verify-totp', { code: await code() })).s).toBe(200);
    expect((await send(next, 'GET', '/api/console/me')).b.twoStep.missing).toBeNull();
    expect((await send(next, 'GET', '/api/console/operators')).s).toBe(200);
    // What opens the console opens our own sales too: the app needs no passkey there. As an agency, our sales open to nobody.
    if (!place.startsWith('no')) {
      const aside = await db.query<{ id: string }>(`update agency set settings = settings #- '{platform,company}' where settings->'platform'->>'company' = 'true' returning id`);
      await db.query(`update agency set settings = jsonb_set(coalesce(settings, '{}'), '{platform}', '{"kind":"production","company":true}') where id = $1`, [home.id]);
      const open = await send(next, 'POST', '/api/console/sales/open', {}); expect([open.s, open.b.id], JSON.stringify(open.b)).toEqual([200, home.id]);
      const ours = await send(next, 'GET', `/api/meta?agency=${home.id}`); expect(ours.s, JSON.stringify(ours.b)).toBe(200);
      expect((await send(next, 'GET', '/api/meta')).s).toBe(403);
      await db.query(`update agency set settings = settings #- '{platform,kind}' #- '{platform,company}' where id = $1`, [home.id]);
      for (const a of aside) await db.query(`update agency set settings = jsonb_set(settings, '{platform,company}', 'true') where id = $1`, [a.id]);
    }
  }, 60_000);
});
