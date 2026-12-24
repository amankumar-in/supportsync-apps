// The made-up billing agency the billing tests share: two payers with approved electronic routes, a contract with rates, staff with licenses,
// and helpers that make a member, a signed note and a claim. Every person, number and amount here is fictional.
import type { Ctx } from '../../src/lib/context.js';
import type { RecordRow } from '../../src/platform/types.js';

const SYSTEM = Symbol.for('supportsync.system_write');

export async function billingAgency(url: string) {
  let engine: typeof import('../../src/platform/engine.js');
  let db: typeof import('../../src/db/client.js');
  let lines: typeof import('../../src/modules/billing/lines.js');
  let claims: typeof import('../../src/modules/billing/claims.js');
  let posting: typeof import('../../src/modules/billing/posting.js');
  let actions: typeof import('../../src/platform/actions.js');
  let ctx: Ctx; let approver: Ctx;
  let clinicianId: string; let chwId: string;
  let payer: RecordRow; let payer2: RecordRow; let program: RecordRow; let contract: RecordRow; let provider: RecordRow;
  let serial = 0;
  /** Puts an approved route for claims on the register the way an agency does: one person prepares it, another approves it. */
  const useRoute = async (payerId: string, type: 'direct_edi' | 'portal' | 'paper' | 'invoice') => {
    const register = await import('../../src/modules/billing/route-register.js');
    const all = (await register.listRoutes(ctx)).routes.filter((r: any) => r.payer_id === payerId && r.transaction === 'claims_out');
    for (const r of all.filter((x: any) => x.status === 'approved' && x.route_type !== type)) await register.setRouteStatus(approver, r.id, 'suspended', 'ZZTEST: switching the route');
    let route: any = all.find((r: any) => r.route_type === type && r.status !== 'retired');
    if (route?.status === 'approved') return route;
    if (route?.status === 'suspended') await register.setRouteStatus(ctx, route.id, 'draft', '');
    if (!route) route = await register.addRoute(ctx, { payer_id: payerId, transaction: 'claims_out', route_type: type });
    await register.saveRoute(ctx, route.id, { owner_user_id: ctx.user.id, backup_user_id: approver.user.id, ...(type === 'portal' ? { portal_users: ['ZZTEST Blake Biller'] } : {}), ...(type === 'invoice' ? { acceptance_evidence: 'ZZTEST letter of the plan, 2026-01-04' } : {}),
      ...(type === 'direct_edi' ? { enrollment_evidence: 'ZZTEST enrollment letter, 2026-01-05', agreement_reference: 'ZZTEST TPA-1', test_evidence: 'ZZTEST test file accepted 2026-01-20', payer_identifiers: 'Submitter ZZTESTSENDER' } : {}) });
    if (type === 'direct_edi') for (const step of register.ONBOARDING) await register.setOnboardingStep(ctx, route.id, { key: step.key, done: true, on: '2026-01-20', reference: 'ZZTEST onboarding file' });
    return register.approveRoute(approver, route.id);
  };

  const make = (object: string, data: Record<string, unknown>) => engine.createRecord(ctx, object, { ...data, [SYSTEM]: true }, { system: true });
  const read = (object: string, id: unknown) => engine.getRecord(ctx, object, String(id), { system: true });
  const sql = <T = Record<string, any>>(text: string, params: unknown[] = []) => db.query<T>(text, params);

  /** A member with verified coverage and an approved authorization. */
  const member = async (options: { verified?: boolean; units?: number | null; auth?: boolean } = {}) => {
    serial += 1;
    const cin = `9${String(serial).padStart(7, '0')}A`;
    const m = await make('member', { first_name: 'Alma', last_name: `Zztest${serial}`, date_of_birth: '1961-03-14', sex_at_birth: 'F', status: 'active', cin, street: '200 Sample Ave', city: 'Santa Maria', state: 'CA', zip: '93454' });
    const coverage = await make('coverage', { member_id: m.id, payer_id: payer.id, member_number_text: cin, effective_date: '2026-01-01', rank: 1, status: 'active', ...(options.verified === false ? {} : { last_verified_on: '2026-11-01', last_verified_result: 'Active' }) });
    const authorization = options.auth === false ? null : await make('authorization', { member_id: m.id, payer_id: payer.id, program_id: program.id, status: 'approved', plan_reference: `W${String(1000000 + serial)}`, start_date: '2026-01-01', end_date: '2026-12-31', units_authorized: options.units === undefined ? 144 : options.units, diagnosis_code: 'Z59.00' });
    return { member: m, coverage, authorization };
  };
  /** A signed, billable note. Saving it is what creates the charge. */
  const signedNote = async (memberId: string, over: Record<string, unknown> = {}) => {
    const note = await make('note', { member_id: memberId, program_id: program.id, type: 'care_coordination', service_date: '2026-11-03', start_time: '09:00', end_time: '09:38', duration_minutes: 38, contact_method: 'in_person', place_of_service: '12', billable: true, diagnosis_code: 'Z59.00', author_id: clinicianId, status: 'signed', signed_by: clinicianId, signed_at: '2026-11-03T18:00:00Z', [SYSTEM]: true, ...over });
    const [row] = await sql(`select id from o_service_line where note_id = $1 and deleted_at is null`, [note.id]);
    return { note, line: row ? await read('service_line', row.id) : null };
  };
  const n2 = (v: unknown) => Number(v ?? 0);
  const findings = (line: RecordRow) => ((line.check_results as any)?.findings ?? []).filter((f: any) => f.level === 'hold' || f.level === 'refuse').map((f: any) => f.code);
  Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
  await import('../../src/objects/index.js');
  // Record types other teams are still wiring into the index; notes depend on their dropdown lists.
  await import('../../src/objects/clinical.js').catch((error) => console.warn('clinical record types not loaded', String(error).slice(0, 200)));
  await import('../../src/objects/scheduling.js').catch(() => undefined);
  db = await import('../../src/db/client.js');
  engine = await import('../../src/platform/engine.js');
  await import('../../src/modules/billing/index.js');
  lines = await import('../../src/modules/billing/lines.js');
  claims = await import('../../src/modules/billing/claims.js');
  actions = await import('../../src/platform/actions.js');
  const { runMigrations } = await import('../../src/db/migrate.js');
  const { syncObjectTables } = await import('../../src/platform/ddl.js');
  const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js');
  await runMigrations();
  await syncObjectTables();
  const slug = `zztest-billing-${Date.now()}`;
  const agency = await createAgency({ name: 'ZZTEST Billing Agency', slug, legalName: 'ZZTEST Community Care Services', npi: '1234567893' });
  const person = (name: string, role: string) => addUserToAgency({ agencyId: agency.id, roleId: agency.roles[role]!, name, email: `${name.toLowerCase().replace(/\s+/g, '.')}@${slug}.test`, password: 'violet-Harbor-lamp-1!' });
  const adminId = await person('Avery Admin', 'agency_admin');
  const billerId = await person('Blake Biller', 'billing_specialist');
  await person('Drew Decider', 'agency_admin'); // Somebody else who may decide what takes two people.
  clinicianId = await person('Riley Clinician', 'clinician');
  chwId = await person('Casey Caremanager', 'care_manager');
  await db.query(`update o_staff_profile set npi = '1245319599', staff_classification = 'clinical', taxonomy_code = '101YM0800X' where agency_id = $1 and user_id = $2`, [agency.id, clinicianId]);
  await db.query(`update o_staff_profile set staff_classification = 'non_clinical' where agency_id = $1 and user_id = $2`, [agency.id, chwId]);
  await db.query(`update agency set settings = settings || $2::jsonb where id = $1`, [agency.id, JSON.stringify({ billing: { eligibilityWindow: 'same_month', edi: { senderId: 'ZZTESTSENDER', usageIndicator: 'P' } } })]);
  const [row] = await db.query<Ctx['agency']>(`select * from agency where id = $1`, [agency.id]);
  const base = { agency: row!, membership: { id: '', role_id: agency.roles.agency_admin!, team_id: null, title: null, credentials: null, preferences: {} }, role: { id: agency.roles.agency_admin!, key: 'agency_admin', name: 'Agency Admin', record_access: 'all' as const }, permissions: new Set<string>(), can: () => true, ip: 'test', userAgent: 'test' };
  ctx = { ...base, user: { id: adminId, name: 'Avery Admin', email: 'a@x.test' } };
  approver = { ...base, user: { id: billerId, name: 'Blake Biller', email: 'b@x.test' } };

  await import('../../src/modules/workforce/objects-people.js').catch(() => undefined);
  await syncObjectTables();
  // Staff types come from license and certification records (BILL-049).
  await engine.createRecord({ ...ctx }, 'staff_credential', { subject: 'staff', user_id: clinicianId, type: 'professional_license', name: 'LMFT license', identifier: 'ZZ-LMFT-1', issue_date: '2020-01-01', expiry_date: '2030-12-31', verification_status: 'verified', verified_on: '2026-01-02' }, { system: true });
  await engine.createRecord({ ...ctx }, 'staff_credential', { subject: 'staff', user_id: chwId, type: 'certification', name: 'Community health worker certificate', issue_date: '2020-01-01', expiry_date: '2030-12-31', verification_status: 'verified' }, { system: true });
  payer = await make('payer', { name: 'ZZTEST Health Plan', short_name: 'ZZPlan', type: 'medi_cal_mcp', status: 'active', payer_id: '95386', edi_receiver_id: '953865941', claim_route: 'edi_837p', correction_method: 'electronic_replacement' });
  payer2 = await make('payer', { name: 'ZZTEST Second Plan', type: 'commercial', status: 'active', payer_id: 'ZZ002', claim_route: 'edi_837p' });
  // Neither payer wants a rendering provider for staff without an NPI (BILL-005); without this rule their charges wait.
  for (const p of [payer, payer2]) await make('payer_coding_rule', { payer_id: p.id, kind: 'no_npi', report_as: 'billing_only', effective_from: '2020-01-01', status: 'agency_policy', source: 'ZZTEST billing policy 1' });
  program = await make('program', { name: 'Enhanced Care Management', code: `ECM${Date.now() % 100000}`, type: 'ecm', status: 'active' });
  provider = await make('billing_provider', { legal_name: 'ZZTEST Community Care Services', npi: '1234567893', tax_id: '123456789', taxonomy: '251B00000X', street: '100 Test Street', city: 'Santa Maria', state: 'CA', zip: '93454-1234', phone: '8055550100', is_default: true });
  contract = await make('payer_contract', {
    name: 'ZZTEST ECM contract', payer_id: payer.id, program_id: program.id, billing_provider_id: provider.id, effective_from: '2026-01-01', unit_rule: 'per_15_any', auth_required: true, claim_form: '837p', terms_confirmed: true,
    filing_rule: 'months_after_service_month', filing_months: 6, reduction_tiers: [{ through: 9, reduce_percent: 25 }, { through: 12, reduce_percent: 50 }], dispute_days: 180, correction_days: 30, claim_grouping: 'member_month',
  });
  const rows: Array<[string, string, string | null, string, boolean, boolean]> = [
    ['G9008', 'U1', null, 'clinical', false, false], ['G9008', 'U1', 'GQ', 'clinical', true, false], ['G9008', 'U8', null, 'clinical', false, true], ['G9008', 'U8', 'GQ', 'clinical', true, true],
    ['G9012', 'U2', null, 'non_clinical', false, false], ['G9012', 'U2', 'GQ', 'non_clinical', true, false], ['G9012', 'U8', null, 'non_clinical', false, true], ['G9012', 'U8', 'GQ', 'non_clinical', true, true],
  ];
  for (const [code, m1, m2, cls, telehealth, outreach] of rows) {
    await make('rate', { contract_id: contract.id, service_code: code, modifier_1: m1, modifier_2: m2, staff_classification: cls, payment_basis: 'per_unit', amount: code === 'G9012' && m1 === 'U8' && !m2 ? 0 : 25, effective_from: '2026-01-01', telehealth, outreach, contract_clause: 'Fictional rate for tests' });
  }
  // Both payers have an approved electronic route for claims, as an agency sending production files does.
  await useRoute(payer.id, 'direct_edi'); await useRoute(payer2.id, 'direct_edi');
  posting = await import('../../src/modules/billing/posting.js');
  const act = <T = any>(who: Ctx, name: string, input: Record<string, unknown>): Promise<T> => actions.runAction(who, name, input) as Promise<T>;
  /** An approved claim for one signed note. */
  const approvedClaim = async (over: Record<string, unknown> = {}) => {
    const m = await member(); const { line } = await signedNote(m.member.id, over); const claim = (await claims.buildClaims(ctx, { lineIds: [line!.id] })).claims[0]!;
    return { ...m, line: line!, claim: await claims.approveClaim(approver, claim.id, { acknowledgeWarnings: true, reason: 'ZZTEST: warnings checked against the note' }) };
  };
  return { engine, db, lines, claims, posting, ctx, approver, clinicianId, chwId, payer, payer2, program, contract, provider, useRoute, make, read, sql, member, signedNote, findings, act, approvedClaim, end: () => db.pool.end() };
}
