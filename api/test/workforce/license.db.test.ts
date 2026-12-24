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
    expect((await lib.licenseOf(ctx, who, { types: ['physician'] })).problem).toMatch(/isn’t an accepted license type/); expect((await lib.licenseOf(ctx, who, { on: '2099-02-01' })).problem).toMatch(/expired on/);
    for (const [change, why] of [[{ verification_status: 'pending' }, /not been verified/], [{ expiry_date: '2020-01-01' }, /expired on/], [{ expiry_date: null }, /expiration date .* not on file/], [{ license_standing: null }, /standing .* not on file/], [{ license_type: null }, /license type .* not on file/], [{ issue_date: '2098-01-01' }, /starts on/]] as Array<[object, RegExp]>) { await put({ ...change }); expect(await lib.licenseOf(ctx, who)).toMatchObject({ license: null, problem: expect.stringMatching(why) }); }
  });
  it('says when a code lies outside the services of a license level, and nothing where no list was made', async () => {
    const { saveWorkforceSettings } = await import('../../src/modules/workforce/settings.js'); const ask = (code: string, on?: string) => lib.scopeWarning(ctx, who, code, on);
    await put({ license_type: 'lvn' }); expect(await ask('99211')).toBeNull(); await saveWorkforceSettings(ctx.agency.id, { scope: { lvn: ['99211', 'G9012'], none: ['G9012'] } });
    expect(await ask('g9012')).toBeNull(); expect(await ask('90837')).toMatch(/90837 is not among the services listed for .*Licensed Vocational Nurse/);
    // After the license ran out the person counts as somebody without one. A level that has no list is not limited, and a registration is a level of its own.
    expect(await ask('99211', '2099-02-01')).toMatch(/no license/); await put({ license_type: 'rn' }); expect(await ask('90837')).toBeNull();
    await saveWorkforceSettings(ctx.agency.id, { scope: { lcsw: ['90837'], 'lcsw:associate': ['G9012'] } }); await put({}); expect(await ask('90837')).toBeNull(); await put({ license_standing: 'registered' }); expect(await ask('90837')).toMatch(/registered or in training/);
    await put({ license_type: null }); expect(await ask('90837')).toMatch(/license type of ZZTEST license is not on file/);
    await saveWorkforceSettings(ctx.agency.id, { scope: {} });
  });
  it('is asked by billing too: the name says clinical, the license itself has to be valid on the day of service', async () => {
    const { staffFacts } = await import('../../src/modules/billing/store.js'); await db.queryAs('test', `insert into \"user\" (id, name, email, email_verified, created_at, updated_at) values ($1, 'ZZTEST Clinician', $2, true, now(), now())`, [who, `${who}@example.test`]);
    const [role] = await db.query<{ id: string }>(`insert into role (agency_id, key, name, permissions) values ($1, 'clinician', 'ZZTEST', '{}') returning id`, [ctx.agency.id]); await db.query(`insert into membership (agency_id, user_id, role_id, status) values ($1, $2, $3, 'active')`, [ctx.agency.id, who, role!.id]);
    const facts = async (v: object, day = '2026-05-01') => { await put({ name: 'ZZTEST LCSW license', ...v }); return staffFacts(ctx, who, day); };
    expect(await facts({})).toMatchObject({ classification: 'clinical', problem: null }); expect(await facts({}, '2099-02-01')).toMatchObject({ classification: null, problem: expect.stringMatching(/expired/) });
    expect(await facts({ expiry_date: null })).toMatchObject({ classification: null, problem: expect.stringMatching(/expiration date .* not on file/) }); expect(await facts({ verification_status: 'pending' })).toMatchObject({ classification: null, problem: expect.stringMatching(/not been verified/) });
  });
  it('never takes a registration, a waiver or a trainee for a full license, unless the caller accepts them', async () => {
    for (const standing of ['registered', 'waivered', 'clinical_trainee'] as const) { await put({ license_standing: standing }); expect((await lib.licenseOf(ctx, who)).problem).toMatch(/not a full license/); expect((await lib.licenseOf(ctx, who, { standings: ['licensed', standing] })).license).toMatchObject({ standing, full: false }); }
  });
});
