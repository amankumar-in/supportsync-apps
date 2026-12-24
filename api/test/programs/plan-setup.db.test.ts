// What a plan has not confirmed stays locked, and a route is only as far as its proof. Every person and plan answer is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const url = process.env.TEST_DATABASE_URL;
/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('health plan setup', () => {
  let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js'); let ctx: any; let cells: typeof import('../../src/modules/platform-console/readiness/cells.js'); let terms: typeof import('../../src/modules/platform-console/readiness/plan-terms.js'); let register: typeof import('../../src/modules/billing/route-register.js');
  const make = async (object: string, data: Record<string, unknown>): Promise<any> => engine.createRecord(ctx, object, data, { system: true, incomplete: true });
  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); await (await import('../../src/db/migrate.js')).runMigrations(); await (await (await import('../../src/app.js')).buildApp()).close(); engine = await import('../../src/platform/engine.js');
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const { ctxForUser } = await import('../../src/modules/reports/store.js'); const slug = `zztest-plans-${Date.now()}`; const agency = await createAgency({ name: 'ZZTEST Plans', slug, timezone: 'America/Los_Angeles' });
    ctx = await ctxForUser(agency.id, await addUserToAgency({ agencyId: agency.id, roleId: agency.roles.agency_admin!, name: 'Ada ZZTEST', email: `ada@${slug}.test`, password: 'violet-Harbor-lamp-1!' }));
    cells = await import('../../src/modules/platform-console/readiness/cells.js'); terms = await import('../../src/modules/platform-console/readiness/plan-terms.js'); register = await import('../../src/modules/billing/route-register.js');
  }, 180_000);
  afterAll(async () => { await db?.pool.end(); });

  it('opens a plan at once, lists what is not confirmed and what to do next', async () => {
    await cells.requestCell({ agencyId: ctx.agency.id, planId: 'P11', program: 'ECM' }, { user: ctx.user, ip: '' }); const [one] = await terms.setupCells(ctx.agency.id);
    expect(one).toMatchObject({ planId: 'P11', level: expect.any(Number), next: { who: 'agency', path: '/o/payer' } }); expect(one!.level).toBeLessThan(3); expect(one!.open).toHaveLength(9);
    const { loadQuestionnaire, setSelectedPlans } = await import('../../src/modules/platform-console/readiness/questionnaire.js'); expect((await loadQuestionnaire(ctx.agency.id)).selectedPlans).toEqual(['P11']);
    await expect(setSelectedPlans(ctx.agency.id, ['P06'], { id: ctx.user.id, name: ctx.user.name, via: 'agency', actor: { user: ctx.user, ip: '' } })).rejects.toThrow(/stays selected/);
    const payer = await make('payer', { name: 'Gold Coast Health Plan', type: 'medi_cal_mcp', status: 'active', form_copy: 'yes', ack_window_days: 3 }); await make('program', { name: 'ZZTEST ECM', type: 'ecm', status: 'active' });
    const of = async (key: string) => (await terms.cellTerms((await terms.setupCells(ctx.agency.id))[0]!)).terms.find((t) => t.key === key)!;
    expect(await of('filled_pdf')).toMatchObject({ value: 'Yes', confirmed: false }); expect(await of('ack_window')).toMatchObject({ value: '3 days', confirmed: false });
    await engine.updateRecord(ctx, 'payer', payer.id, { form_copy_ref: 'ZZTEST letter', ack_window_ref: 'ZZTEST manual' }, { system: true }); expect((await of('filled_pdf')).confirmed).toBe(true); expect((await of('ack_window')).confirmed).toBe(true);
    expect((await terms.setupTable(ctx.agency.id)).length).toBe(10);
  });
  it('uses the forms of one plan for another only with that plan’s written word', async () => {
    const { formSetFor } = await import('../../src/modules/planforms/maps.js');
    await expect(make('payer', { name: 'Kern Family Health Care', type: 'medi_cal_mcp', form_set: 'cencal_ecm' })).rejects.toThrow(/another health plan/);
    expect(formSetFor({ form_set: 'cencal_ecm' }, 'P17')).toBeNull(); expect(formSetFor({ form_set: 'cencal_ecm', form_set_ref: 'ZZTEST letter' }, 'P17')?.key).toBe('cencal_ecm'); expect(formSetFor({ form_set: 'cencal_ecm' }, 'P06')?.key).toBe('cencal_ecm');
  });
  it('moves a route only as its proof is recorded, and sends on an activated one alone', async () => {
    const payer = await make('payer', { name: 'ZZTEST Payer', type: 'medi_cal_mcp', status: 'active' }); let r: any = await register.addRoute(ctx, { payer_id: payer.id, transaction: 'claims_out', route_type: 'direct_edi' }); expect(r.stage).toBe('research');
    const tick = async (key: string) => { r = await register.setOnboardingStep(ctx, r.id, { key, done: true, reference: 'ZZTEST file' }); }; const save = async (v: Record<string, unknown>) => { r = await register.saveRoute(ctx, r.id, v); };
    await save({ enrollment_evidence: 'ZZTEST' }); expect(r.stage).toBe('evidence'); await save({ agreement_reference: 'ZZTEST' }); await tick('agreement_signed'); await tick('agent_authorized'); expect(r.stage).toBe('mapping');
    await save({ payer_identifiers: 'ZZTEST' }); await tick('identifiers_issued'); expect(r.stage).toBe('test'); await expect(register.requireRoute(ctx, payer.id, 'claims_out')).rejects.toThrow(/Test with made-up data/);
    await save({ test_evidence: 'ZZTEST' }); await tick('test_passed'); expect(r.stage).toBe('acceptance'); await expect(register.approveRoute(ctx, r.id)).rejects.toThrow(/cannot be approved yet/);
    const row = (await db.query<any>(`select stage, stage_log from o_billing_route where id = $1`, [r.id]))[0]; expect(row.stage).toBe('acceptance'); expect(row.stage_log.map((x: any) => x.stage)).toEqual(['evidence', 'mapping', 'test', 'acceptance']);
    await register.setRouteStatus(ctx, r.id, 'suspended', 'ZZTEST stop'); await expect(register.requireRoute(ctx, payer.id, 'claims_out')).rejects.toThrow(/is suspended/);
  });
});
