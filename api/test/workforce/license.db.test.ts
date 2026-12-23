// The one answer to "does this person hold a valid license". Run: TEST_DATABASE_URL=postgres://localhost:5432/<test db> npx vitest run test/workforce/license.db.test.ts
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';

describe.skipIf(!process.env.TEST_DATABASE_URL)('license of a person', () => {
  let db: typeof import('../../src/db/client.js'); let ctx: Ctx; let who: string; let lib: typeof import('../../src/modules/workforce/license.js');
  const put = async (v: Record<string, unknown>) => { await db.query(`delete from o_staff_credential where agency_id = $1 and user_id = $2`, [ctx.agency.id, who]); const row = { subject: 'staff', user_id: who, type: 'professional_license', name: 'ZZTEST license', license_type: 'lcsw', license_standing: 'licensed', identifier: '12345', state: 'CA', expiry_date: '2099-01-31', verification_status: 'verified', ...v }; const keys = Object.keys(row); await db.query(`insert into o_staff_credential (agency_id, ${keys.join(', ')}) values ($1, ${keys.map((_, n) => `$${n + 2}`).join(', ')})`, [ctx.agency.id, ...Object.values(row)]); };
  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: process.env.TEST_DATABASE_URL, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' }); await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); await (await import('../../src/db/migrate.js')).runMigrations(); await (await import('../../src/platform/ddl.js')).syncObjectTables(); lib = await import('../../src/modules/workforce/license.js');
    const key = `zz-license-${process.hrtime.bigint()}`; const [agency] = await db.query<{ id: string; timezone: string }>(`insert into agency (name, slug) values ('ZZTEST license', $1) returning *`, [key]); ctx = { agency } as unknown as Ctx; who = key;
  });
  afterAll(async () => { await db.query(`delete from o_staff_credential where agency_id = $1`, [ctx.agency.id]); await db.query(`delete from agency where id = $1`, [ctx.agency.id]); await db.pool.end(); });

  it('counts a verified full license in force, and says why anything else does not', async () => {
    expect(await lib.licenseOf(ctx, who)).toEqual({ license: null, problem: 'No professional license is on the staff record.' });
    await put({}); expect(await lib.licenseOf(ctx, who, { types: ['lcsw'] })).toMatchObject({ problem: null, license: { type: 'lcsw', number: '12345', verified: true, expires_on: '2099-01-31', standing: 'licensed', full: true, in_force: true } });
    expect((await lib.licenseOf(ctx, who, { types: ['physician'] })).problem).toMatch(/not a license type that counts/); expect((await lib.licenseOf(ctx, who, { on: '2099-02-01' })).problem).toMatch(/expired on/);
    for (const [change, why] of [[{ verification_status: 'pending' }, /not been verified/], [{ expiry_date: '2020-01-01' }, /expired on/], [{ expiry_date: null }, /expiration date .* not on file/], [{ license_standing: null }, /standing .* not on file/], [{ license_type: null }, /license type .* not on file/], [{ issue_date: '2098-01-01' }, /starts on/]] as Array<[object, RegExp]>) { await put({ ...change }); expect(await lib.licenseOf(ctx, who)).toMatchObject({ license: null, problem: expect.stringMatching(why) }); }
  });
  it('never takes a registration, a waiver or a trainee for a full license, unless the caller accepts them', async () => {
    for (const standing of ['registered', 'waivered', 'clinical_trainee'] as const) { await put({ license_standing: standing }); expect((await lib.licenseOf(ctx, who)).problem).toMatch(/not a full license/); expect((await lib.licenseOf(ctx, who, { standings: ['licensed', standing] })).license).toMatchObject({ standing, full: false }); }
  });
});
