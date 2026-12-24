// The look-up of a Medicare number and inquiries of one service type, against a real database with the simulator as the payer. Every person and number is made up.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';

const url = process.env.TEST_DATABASE_URL; const SSN = '219-09-9999'; const DIGITS = SSN.replace(/-/g, '');

describe.skipIf(!url)('Medicare number look-up and one service type per inquiry', () => {
  let ctx: Ctx; let engine: typeof import('../../src/platform/engine.js'); let db: typeof import('../../src/db/client.js'); let finder: typeof import('../../src/modules/eligibility/medicare-number.js'); let service: typeof import('../../src/modules/eligibility/service.js'); let files: typeof import('../../src/modules/eligibility/batch-files.js'); let medicare = ''; let plan = '';
  const make = (object: string, data: Record<string, unknown>) => engine.createRecord(ctx, object, data, { system: true });
  const person = (last: string) => make('member', { first_name: 'Alma', last_name: last, date_of_birth: '1950-03-21', status: 'active' });
  const settings = (eligibility: Record<string, unknown>) => { ctx.agency.settings = { ...ctx.agency.settings, eligibility }; };
  const act = async (name: string, input: unknown) => (await import('../../src/platform/actions.js')).runAction(ctx, name, input);

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', ELIGIBILITY_TRANSPORT: 'simulator', ELIGIBILITY_RETRY_MS: '1', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); engine = await import('../../src/platform/engine.js'); service = await import('../../src/modules/eligibility/service.js'); finder = await import('../../src/modules/eligibility/medicare-number.js'); files = await import('../../src/modules/eligibility/batch-files.js');
    const { runMigrations } = await import('../../src/db/migrate.js'); const { syncObjectTables } = await import('../../src/platform/ddl.js'); const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); await runMigrations(); await syncObjectTables();
    const slug = `zztest-mbi-${Date.now()}`; const agency = await createAgency({ name: 'ZZTEST Number Agency', slug, legalName: 'ZZTEST Number Care', npi: '1234567893' });
    const adminId = await addUserToAgency({ agencyId: agency.id, roleId: agency.roles.agency_admin!, name: 'Avery Admin', email: `admin@${slug}.test`, password: 'violet-Harbor-lamp-1!' });
    const [row] = await db.query<Ctx['agency']>('select * from agency where id = $1', [agency.id]);
    ctx = { user: { id: adminId, name: 'Avery Admin', email: `admin@${slug}.test` }, agency: row!, membership: { id: '', role_id: agency.roles.agency_admin!, team_id: null, title: null, credentials: null, preferences: {} }, role: { id: agency.roles.agency_admin!, key: 'agency_admin', name: 'Agency Admin', record_access: 'all' }, permissions: new Set(), can: () => true, ip: 'test', userAgent: 'test' };
    medicare = (await make('payer', { name: 'Medicare Part B', type: 'medicare_b', status: 'active', payer_id: 'CMS', eligibility_payer_id: 'CMS', edi_receiver_id: 'CMS', eligibility_search: 'id_dob' })).id;
    plan = (await make('payer', { name: 'ZZTEST One Type Plan', type: 'medi_cal_mcp', status: 'active', payer_id: '99999', eligibility_payer_id: '99999', edi_receiver_id: '999999999', eligibility_one_type: true })).id;
    await make('billing_provider', { legal_name: 'ZZTEST Number Care', npi: '1234567893', is_default: true });
  }, 120_000);
  afterAll(async () => { await db?.pool.end(); });

  it('is off until an administrator turns it on', async () => {
    const m = await person('Zztestoff'); settings({}); expect(await finder.finderPayer(ctx)).toBeNull();
    await expect(finder.findMedicareNumber(ctx, { member_id: m.id, ssn: SSN })).rejects.toThrow(/turned off/);
    settings({ medicareNumberLookup: true }); expect((await finder.finderPayer(ctx))?.id).toBe(medicare);
  });

  it('finds the number, keeps the Social Security number nowhere, and saves the number only when asked', async () => {
    const m = await person('Zztestfound'); const coverage = await make('coverage', { member_id: m.id, payer_id: medicare, effective_date: '2020-01-01', rank: 1, status: 'active' });
    const r = await finder.findMedicareNumber(ctx, { member_id: m.id, ssn: SSN }); expect(r).toMatchObject({ found: true, mbi: '1EG4TE5MK21', has_medicare_coverage: true });
    const [check] = await db.query<Record<string, unknown>>('select * from o_eligibility_check where id = $1', [r.check_id]); const all = JSON.stringify(check);
    expect(check!.run_reason).toBe('medicare_number'); expect(String(check!.request_x12)).toContain('REF*SY*REMOVED'); expect(all).not.toContain(DIGITS); expect(all).not.toContain(SSN);
    const trail = await db.query<Record<string, unknown>>('select * from audit_log where agency_id = $1 and record_id = $2', [ctx.agency.id, m.id]); expect(trail.filter((t) => t.action === 'medicare_number_lookup')).toHaveLength(1); expect(JSON.stringify(trail)).not.toMatch(/219-?09-?9999/);
    expect((await engine.getRecord(ctx, 'member', m.id, { system: true })).mbi ?? null).toBeNull();
    expect(await act('use_medicare_number', { check_id: r.check_id })).toMatchObject({ coverages: 1 });
    expect((await engine.getRecord(ctx, 'member', m.id, { system: true })).mbi).toBe('1EG4TE5MK21'); expect((await engine.getRecord(ctx, 'coverage', coverage.id, { system: true })).member_number_text).toBe('1EG4TE5MK21');
  });

  it('says when Medicare does not know the person, and refuses what is no Social Security number', async () => {
    const m = await person('Zztestnotfound'); const r = await finder.findMedicareNumber(ctx, { member_id: m.id, ssn: SSN }); expect(r.found).toBe(false); expect(r).not.toHaveProperty('mbi');
    await expect(act('use_medicare_number', { check_id: r.check_id })).rejects.toThrow(/found no Medicare number/);
    await expect(finder.findMedicareNumber(ctx, { member_id: m.id, ssn: '000-12-3456' })).rejects.toThrow(/valid 9-digit/);
  });

  it('asks a payer that takes one service type once for each, and shows the answers in one check', async () => {
    const m = await make('member', { first_name: 'Alex', last_name: 'Zztesttypes', date_of_birth: '1980-01-15', status: 'active', cin: '91234575A' }); await make('coverage', { member_id: m.id, payer_id: plan, member_number_text: '91234575A', effective_date: '2026-01-01', rank: 1, status: 'active' });
    const r = await service.runCheck(ctx, { memberId: m.id, payerId: plan, serviceTypes: ['98', '30', 'MH'] }, { sleep: async () => undefined }); const sent = String(r.check.request_x12);
    expect(sent.match(/EQ\*/g)).toHaveLength(3); expect(sent.match(/ISA\*/g)).toHaveLength(3); expect(sent.indexOf('EQ*30')).toBeLessThan(sent.indexOf('EQ*98'));
    expect(r.summary?.status).toBe('active'); expect(r.summary?.serviceTypes.map((t) => t.code)).toEqual(expect.arrayContaining(['30', '98', 'MH'])); expect(r.summary?.unanswered).toBeUndefined();
  });

  it('asks nothing more about a person the payer does not know, and a file asks about one type', async () => {
    const m = await make('member', { first_name: 'Alex', last_name: 'Zztestnotfound', date_of_birth: '1980-01-15', status: 'active', cin: '91234574A' }); await make('coverage', { member_id: m.id, payer_id: plan, member_number_text: '91234574A', effective_date: '2026-01-01', rank: 1, status: 'active' });
    const r = await service.runCheck(ctx, { memberId: m.id, payerId: plan, serviceTypes: ['30', '98'] }, { sleep: async () => undefined }); expect(String(r.check.request_x12).match(/ISA\*/g)).toHaveLength(1); expect(r.check.status).toBe('not_found');
    expect(files.fileTypes({ eligibility_one_type: true }, ['98', '30'])).toEqual({ asked: ['30'], left: ['98'] }); expect(files.fileTypes({}, ['98', '30']).left).toEqual([]);
  });

  it('approves real-time checks and batch files of the state route apart', async () => {
    const { routeTakes, waitingWays, approvalGaps } = await import('../../src/modules/billing/route-register.js'); const route = { transaction: 'eligibility', route_type: 'direct_edi', status: 'approved', approved_ways: ['real_time'], onboarding: { state_test_real_time: { done: true }, state_test_batch: { done: true } } } as never;
    expect(routeTakes(route, 'real_time', 'medi_cal_ffs')).toBe(true); expect(routeTakes(route, 'batch', 'medi_cal_ffs')).toBe(false); expect(waitingWays(route, 'medi_cal_ffs')).toEqual(['batch']); expect(routeTakes(route, 'batch', 'medi_cal_mcp')).toBe(true);
    expect(approvalGaps({ transaction: 'eligibility', route_type: 'direct_edi', onboarding: {} } as never, false, 'medi_cal_ffs').join(' ')).toMatch(/real-time or batch/);
  });
});
