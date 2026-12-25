// The whole billing path against a real database: a signed note becomes a charge, the charge is
// checked and held or released, claims are built, approved by a second person, batched into an 837P,
// acknowledged (999, 277CA), paid (835), corrected, voided and written off.
// Runs only when TEST_DATABASE_URL points at a throwaway Postgres database:
//   createdb supportsync_test_billing && TEST_DATABASE_URL=postgres://localhost:5432/supportsync_test_billing npm test
// Every person, number and amount here is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';
import type { RecordRow } from '../../src/platform/types.js';
import { ack277, ack999, counted } from './samples.js';

const url = process.env.TEST_DATABASE_URL;
const SYSTEM = Symbol.for('supportsync.system_write');

describe.skipIf(!url)('billing with a database', () => {
  let engine: typeof import('../../src/platform/engine.js');
  let db: typeof import('../../src/db/client.js');
  let lines: typeof import('../../src/modules/billing/lines.js');
  let claims: typeof import('../../src/modules/billing/claims.js');
  let posting: typeof import('../../src/modules/billing/posting.js');
  let inbound: typeof import('../../src/modules/billing/inbound.js');
  let reports: typeof import('../../src/modules/billing/reports.js');
  let edi: typeof import('../../src/modules/billing/edi837.js');
  let denials: typeof import('../../src/modules/billing/denials.js');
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
  let adminEmail = '';
  const rateIds: Record<string, string> = {};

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
  /** Somebody confirmed that the phone and email on file are this member's. */
  const confirmed = async (id: string) => { const m = await read('member', id); for (const [channel, address] of [['sms', m.phone], ['email', m.email]]) if (address) await sql(`insert into msg_address (agency_id, channel, address, person_object, person_id, verified_at, created_at) values ($1, $2, $3, 'member', $4, now(), now()) on conflict do nothing`, [ctx.agency.id, channel, address, id]);
    // They also signed that texts may be about payments.
    if (m.phone) await (await import('../../src/modules/messaging/agreements.js')).addAgreement(ctx.agency.id, { object: 'member', id, memberId: id }, { channel: 'sms', address: String(m.phone), basis: 'written', topics: ['billing'], how: 'website', agreedOn: '2026-01-01', by: null }); };
  const n2 = (v: unknown) => Number(v ?? 0);
  const findings = (line: RecordRow) => ((line.check_results as any)?.findings ?? []).filter((f: any) => f.level === 'hold' || f.level === 'refuse').map((f: any) => f.code);
  /** A sent, accepted claim with one charge of $75. */
  const sentClaim = async (over: Record<string, unknown> = {}) => {
    const m = await member();
    const { line } = await signedNote(m.member.id, over);
    const built = await claims.buildClaims(ctx, { lineIds: [line!.id] });
    const claim = built.claims[0]!;
    await claims.approveClaim(approver, claim.id, { acknowledgeWarnings: true, reason: 'ZZTEST: warnings checked against the note' });
    const batch = await claims.createBatch(approver, { claimIds: [claim.id] });
    await claims.transmitBatch(approver, batch.id);
    return { ...m, lineId: line!.id, claimId: claim.id, batch, number: String(claim.number), lineNumber: String(line!.number) };
  };
  const remit = (trace: string, total: number, body: string[], plb: string[] = []) => counted([
    'ISA*00*          *00*          *ZZ*953865941      *ZZ*ZZTESTSENDER   *261218*0900*^*00501*000000101*0*T*:~', 'GS*HP*953865941*ZZTESTSENDER*20261218*0900*101*X*005010X221A1~', 'ST*835*0001~',
    `BPR*I*${total}*C*ACH*CCP*01*999999992*DA*123456*1953865941**01*999988880*DA*98765*20261218~`, `TRN*1*${trace}*1953865941~`, 'DTM*405*20261217~', 'N1*PR*ZZTEST HEALTH PLAN~', 'REF*2U*95386~', 'N1*PE*ZZTEST COMMUNITY CARE*XX*1234567893~', 'LX*1~',
    ...body, ...plb, 'SE*0*0001~', 'GE*1*101~', 'IEA*1*000000101~',
  ].join('\n'));

  beforeAll(async () => {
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
    posting = await import('../../src/modules/billing/posting.js');
    inbound = await import('../../src/modules/billing/inbound.js');
    reports = await import('../../src/modules/billing/reports.js');
    edi = await import('../../src/modules/billing/edi837.js');
    denials = await import('../../src/modules/billing/denials.js');
    const { runMigrations } = await import('../../src/db/migrate.js');
    const { syncObjectTables } = await import('../../src/platform/ddl.js');
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js');
    await runMigrations();
    await syncObjectTables();
    const slug = `zztest-billing-${Date.now()}`;
    const agency = await createAgency({ name: 'ZZTEST Billing Agency', slug, legalName: 'ZZTEST Community Care Services', npi: '1234567893' });
    const person = (name: string, role: string) => addUserToAgency({ agencyId: agency.id, roleId: agency.roles[role]!, name, email: `${name.toLowerCase().replace(/\s+/g, '.')}@${slug}.test`, password: 'violet-Harbor-lamp-1!' });
    const adminId = await person('Avery Admin', 'agency_admin');
    adminEmail = `avery.admin@${slug}.test`;
    const billerId = await person('Blake Biller', 'billing_specialist');
    await person('Drew Decider', 'agency_admin'); // Somebody else who may decide what takes two people.
    clinicianId = await person('Riley Clinician', 'clinician');
    chwId = await person('Casey Caremanager', 'care_manager');
    await db.query(`update o_staff_profile set npi = '1245319599', staff_classification = 'clinical', taxonomy_code = '101YM0800X' where agency_id = $1 and user_id = $2`, [agency.id, clinicianId]);
    await db.query(`update o_staff_profile set staff_classification = 'non_clinical' where agency_id = $1 and user_id = $2`, [agency.id, chwId]);
    await db.query(`update agency set settings = settings || $2::jsonb where id = $1`, [agency.id, JSON.stringify({ billing: { eligibilityWindow: 'same_month', autoPost: true, edi: { senderId: 'ZZTESTSENDER', usageIndicator: 'P' } } })]);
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
      const r = await make('rate', { contract_id: contract.id, service_code: code, modifier_1: m1, modifier_2: m2, staff_classification: cls, payment_basis: 'per_unit', amount: code === 'G9012' && m1 === 'U8' && !m2 ? 0 : 25, effective_from: '2026-01-01', telehealth, outreach, contract_clause: 'Fictional rate for tests' });
      rateIds[[code, m1, m2].filter(Boolean).join(' ')] = r.id;
    }
    // Both payers have an approved electronic route for claims, as an agency sending production files does.
    await useRoute(payer.id, 'direct_edi'); await useRoute(payer2.id, 'direct_edi');
  }, 180_000);

  afterAll(async () => { await db?.pool.end(); });

  it('creates the charge when a billable note is signed: code, modifiers, units, price and authorization', async () => {
    const m = await member();
    const { note, line } = await signedNote(m.member.id);
    expect(line).not.toBeNull();
    expect(line).toMatchObject({ service_code: 'G9008', modifier_1: 'U1', modifier_2: null, units: 3, minutes: 38, charge: 75, expected: 75, balance: 75, status: 'ready', check_status: 'accepted', staff_classification: 'clinical', rendering_npi: '1245319599', diagnosis_1: 'Z59.00', place_of_service: '12', filing_deadline: '2027-05-31', auth_counted: true, is_outreach: false, telehealth: false });
    expect(line!.payer_id).toBe(payer.id);
    expect(line!.contract_id).toBe(contract.id);
    expect(line!.authorization_id).toBe(m.authorization!.id);
    expect(String(line!.unit_rule_used)).toContain('38 minutes at 15 minutes per unit, any part counts: 3 units');
    expect((await read('authorization', m.authorization!.id)).units_used).toBe(3);
    expect((await read('note', note.id)).service_line_id).toBe(line!.id);
    expect(await lines.captureFromNote(ctx, note.id)).toMatchObject({ created: false, reason: 'This note already has a charge.' });
    expect((await sql(`select count(*)::int as n from o_service_code where agency_id = $1`, [ctx.agency.id]))[0]!.n).toBe(51);
  });

  it('applies a payer\'s telehealth rule: modifier 93 and the place of service for audio only, 95 for video', async () => {
    const m = await member();
    // The rules are in force for two days only, so no other test's charges are touched.
    const phone = await signedNote(m.member.id, { type: 'outreach', contact_method: 'phone', author_id: chwId, signed_by: chwId, place_of_service: '10', duration_minutes: 9, start_time: null, end_time: null, service_date: '2026-10-06' });
    expect([phone.line!.modifier_1, phone.line!.modifier_2, phone.line!.modifier_3]).not.toContain('93');
    const payerId = phone.line!.payer_id;
    await make('payer_coding_rule', { payer_id: payerId, kind: 'telehealth_audio', place_of_service: '02', modifiers: '93', effective_from: '2026-10-06', effective_to: '2026-10-07', source: 'ZZTEST payer manual, telehealth section' });
    await make('payer_coding_rule', { payer_id: payerId, kind: 'telehealth_video', place_of_service: '10', modifiers: '95', effective_from: '2026-10-06', effective_to: '2026-10-07', source: 'ZZTEST payer manual, telehealth section' });
    const audio = await lines.recheckLine(ctx, phone.line!.id);
    expect([audio.modifier_1, audio.modifier_2, audio.modifier_3]).toContain('93');
    expect(audio.place_of_service).toBe('02');
    expect(Number(audio.minutes)).toBe(9);
    const video = await signedNote(m.member.id, { type: 'outreach', contact_method: 'video', author_id: chwId, signed_by: chwId, place_of_service: '02', duration_minutes: 12, start_time: null, end_time: null, service_date: '2026-10-07' });
    const coded = await read('service_line', video.line!.id);
    expect([coded.modifier_1, coded.modifier_2, coded.modifier_3]).toContain('95');
    expect([coded.modifier_1, coded.modifier_2, coded.modifier_3]).not.toContain('93');
    expect(coded.place_of_service).toBe('10');
    // Outside the rule's dates nothing is added.
    const later = await signedNote(m.member.id, { type: 'outreach', contact_method: 'phone', author_id: chwId, signed_by: chwId, place_of_service: '02', duration_minutes: 5, start_time: null, end_time: null, service_date: '2026-10-09' });
    expect([later.line!.modifier_1, later.line!.modifier_2, later.line!.modifier_3]).not.toContain('93');
  });

  it('holds a charge when the rendering provider\'s credential expired under a blocking rule or their payer enrollment is not active, and fills the supervisor of record', async () => {
    const m = await member();
    const { saveWorkforceSettings } = await import('../../src/modules/workforce/settings.js');
    const codesOf = (l: Record<string, unknown>) => ((l.check_results as { findings?: Array<{ code: string; level: string }> } | null)?.findings ?? []).map((f) => `${f.code}:${f.level}`);
    const first = await signedNote(m.member.id, { type: 'outreach', contact_method: 'phone', author_id: chwId, signed_by: chwId, place_of_service: '02', duration_minutes: 6, start_time: null, end_time: null, service_date: '2026-09-15' });
    expect(codesOf(first.line!).join(' ')).not.toMatch(/provider_/);
    expect(first.line!.supervising_user_id ?? null).toBeNull();
    // An essential credential that expired before the date of service: a warning until the agency sets a blocking rule.
    const cred = await make('staff_credential', { subject: 'staff', user_id: chwId, type: 'certification', name: 'ZZTEST CHW certificate', expiry_date: '2026-09-01', essential: true });
    expect(codesOf(await lines.recheckLine(ctx, first.line!.id))).toContain('provider_credential_warning:warning');
    await saveWorkforceSettings(ctx.agency.id, { credentialRules: { certification: 'block_both' } });
    const held = await lines.recheckLine(ctx, first.line!.id);
    expect(codesOf(held)).toContain('provider_credential_expired:hold');
    expect(held).toMatchObject({ status: 'held', hold_reason: 'provider_credential_expired' });
    await engine.updateRecord(ctx, 'staff_credential', String(cred.id), { expiry_date: '2028-01-01' });
    await saveWorkforceSettings(ctx.agency.id, { credentialRules: {} });
    expect(codesOf(await lines.recheckLine(ctx, first.line!.id)).join(' ')).not.toMatch(/provider_credential/);
    // Payer enrollment on file but not approved: held. Approved and effective: released.
    const enrollment = await make('payer_enrollment', { kind: 'individual', user_id: chwId, payer_id: first.line!.payer_id, status: 'submitted', submitted_date: '2026-09-01' });
    expect(codesOf(await lines.recheckLine(ctx, first.line!.id))).toContain('provider_not_enrolled:hold');
    await engine.updateRecord(ctx, 'payer_enrollment', String(enrollment.id), { status: 'approved', decision_date: '2026-09-10', effective_date: '2026-09-10' });
    expect(codesOf(await lines.recheckLine(ctx, first.line!.id)).join(' ')).not.toMatch(/provider_not_enrolled/);
    await engine.deleteRecord(ctx, 'payer_enrollment', String(enrollment.id));
    // A person under supervision: the supervisor of record on the date goes on the charge.
    const { supervisorOfRecord } = await import('../../src/modules/billing/lines.js');
    expect(await supervisorOfRecord(ctx.agency.id, chwId, '2026-09-20')).toBeNull();
  });

  it('needs no outreach number where the plan has confirmed that work may start first, and takes that back with the confirmation', async () => {
    const plan = await make('payer', { name: 'ZZTEST Outreach Plan', type: 'medi_cal_mcp', status: 'active', payer_id: 'ZZ078', claim_route: 'edi_837p' });
    const contract = await make('payer_contract', { name: 'ZZTEST outreach contract', payer_id: plan.id, program_id: program.id, billing_provider_id: provider.id, effective_from: '2026-01-01', unit_rule: 'per_15_any', auth_required: true, auth_exempt_outreach: false, claim_form: '837p', terms_confirmed: true, filing_rule: 'months_after_service_month', filing_months: 6 });
    await make('rate', { contract_id: contract.id, service_code: 'G9008', modifier_1: 'U8', staff_classification: 'clinical', payment_basis: 'per_unit', amount: 20, effective_from: '2026-01-01', telehealth: false, outreach: true, contract_clause: 'Fictional rate for tests' });
    const m = await make('member', { first_name: 'Alma', last_name: 'Zzteststream', date_of_birth: '1961-03-14', status: 'active', cin: '97800001A' });
    await make('episode', { member_id: m.id, program_id: program.id, stage: 'outreach' });
    await make('coverage', { member_id: m.id, payer_id: plan.id, member_number_text: '97800001A', effective_date: '2026-01-01', rank: 1, status: 'active', last_verified_on: '2026-11-01', last_verified_result: 'Active' });
    const line = (await signedNote(m.id, { service_date: '2026-10-30', type: 'outreach' })).line!;
    expect(line).toMatchObject({ is_outreach: true, status: 'held' }); expect(line.auth_release ?? null).toBeNull();
    const arrangement = await make('streamlined_arrangement', { payer_id: plan.id, provider_type: 'ZZTEST community provider', days: 30, effective_from: '2026-01-01', confirmed_on: '2026-02-01', evidence: 'ZZTEST contract section 4' });
    expect(await lines.recheckLine(ctx, line.id)).toMatchObject({ auth_release: 'Streamlined, no authorization required' });
    expect((await read('service_line', line.id)).hold_reasons ?? []).not.toContain('authorization_missing');
    await engine.updateRecord(ctx, 'streamlined_arrangement', arrangement.id, { effective_to: '2026-10-01' }, { system: true });
    expect((await lines.recheckLine(ctx, line.id)).auth_release ?? null).toBeNull();
  });

  it('pays the month\'s services once, whether or not the member was also reached by outreach that month', async () => {
    const plan = await make('payer', { name: 'ZZTEST Monthly Plan', type: 'medi_cal_mcp', status: 'active', payer_id: 'ZZ077', claim_route: 'edi_837p' });
    const monthly = await make('payer_contract', { name: 'ZZTEST monthly contract', payer_id: plan.id, program_id: program.id, billing_provider_id: provider.id, effective_from: '2026-01-01', unit_rule: 'per_15_any', auth_required: false, claim_form: '837p', terms_confirmed: true, filing_rule: 'months_after_service_month', filing_months: 6 });
    const price = (m1: string, outreach: boolean, amount: number) => make('rate', { contract_id: monthly.id, service_code: 'G9008', modifier_1: m1, staff_classification: 'clinical', payment_basis: 'case_rate_month', amount, effective_from: '2026-01-01', telehealth: false, outreach, contract_clause: 'Fictional rate for tests' });
    await price('U1', false, 400); await price('U8', true, 150);
    const m = await make('member', { first_name: 'Alma', last_name: 'Zztestmonthly', date_of_birth: '1961-03-14', status: 'active', cin: '97700001A' });
    await make('coverage', { member_id: m.id, payer_id: plan.id, member_number_text: '97700001A', effective_date: '2026-01-01', rank: 1, status: 'active' });
    const on = async (date: string, over: Record<string, unknown> = {}) => (await signedNote(m.id, { service_date: date, ...over })).line!;
    expect(await on('2026-10-30', { type: 'outreach' })).toMatchObject({ is_outreach: true, expected: 150, encounter_only: false });
    // The last day of October: outreach that month does not use up the payment for services, and a second service adds nothing.
    const paid = await on('2026-10-31'); expect(paid).toMatchObject({ is_outreach: false, expected: 400, encounter_only: false });
    expect(await on('2026-10-29')).toMatchObject({ is_outreach: false, expected: 0, encounter_only: true, case_rate_line_id: paid.id });
    // A new month pays again.
    expect(await on('2026-11-01')).toMatchObject({ is_outreach: false, expected: 400, encounter_only: false });
  });

  it('codes a phone outreach attempt by non-clinical staff as G9012 U8 GQ and holds it while the rate is zero', async () => {
    const m = await member();
    const { line } = await signedNote(m.member.id, { type: 'outreach', contact_method: 'phone', author_id: chwId, signed_by: chwId, place_of_service: '02', duration_minutes: 7, start_time: null, end_time: null });
    expect(line).toMatchObject({ service_code: 'G9012', modifier_1: 'U8', modifier_2: 'GQ', units: 1, charge: 25, status: 'ready', rendering_npi: null, is_outreach: true, telehealth: true, staff_classification: 'non_clinical' });
    const inPerson = await signedNote(m.member.id, { type: 'outreach', contact_method: 'in_person', author_id: chwId, signed_by: chwId, service_date: '2026-11-04', start_time: null, end_time: null });
    expect(inPerson.line).toMatchObject({ service_code: 'G9012', modifier_1: 'U8', modifier_2: null, status: 'held', hold_reason: 'rate_not_set', charge: null });
    expect(findings(inPerson.line!)).toEqual(['rate_not_set']);
    // Entering the rate releases the hold without anyone touching the charge.
    await engine.updateRecord(ctx, 'rate', rateIds['G9012 U8']!, { amount: 20, [SYSTEM]: true }, { system: true });
    expect(await read('service_line', inPerson.line!.id)).toMatchObject({ status: 'ready', hold_reason: null, charge: 60, expected: 60 });
    await engine.updateRecord(ctx, 'rate', rateIds['G9012 U8']!, { amount: 0, [SYSTEM]: true }, { system: true });
  });

  it('makes a charge from an outreach attempt that counts toward billing, reached or not, and codes a signer without a staff type once it is set', async () => {
    const m = await member();
    const attempt = await make('outreach_attempt', { member_id: m.member.id, attempted_at: '2026-11-05T17:30:00Z', method: 'phone', outcome: 'no_answer', duration_minutes: 5, staff_id: chwId, billable: true, place_of_service: '02' });
    const [row] = await sql(`select id from o_service_line where outreach_attempt_id = $1`, [attempt.id]);
    expect(await read('service_line', row!.id)).toMatchObject({ service_code: 'G9012', modifier_1: 'U8', modifier_2: 'GQ', units: 1, is_outreach: true, telehealth: true, service_date: '2026-11-05' });
    // An individual attempt marked as not counting needs a reason.
    await expect(make('outreach_attempt', { member_id: m.member.id, attempted_at: '2026-11-06T17:00:00Z', method: 'mail', outcome: 'no_answer', staff_id: chwId, billable: false })).rejects.toThrow(/Enter why this attempt doesn’t count toward billing/);
    const notBillable = await make('outreach_attempt', { member_id: m.member.id, attempted_at: '2026-11-06T17:30:00Z', method: 'mail', outcome: 'no_answer', staff_id: chwId, billable: false, not_billable_reason: 'entered_in_error' });
    expect(await sql(`select id from o_service_line where outreach_attempt_id = $1`, [notBillable.id])).toEqual([]);
    const mass = await make('outreach_attempt', { member_id: m.member.id, attempted_at: '2026-11-06T18:30:00Z', method: 'mass', outcome: 'no_answer', staff_id: chwId });
    expect(await read('outreach_attempt', mass.id)).toMatchObject({ billable: false, not_billable_reason: 'mass_communication_not_outreach' });
    expect(await sql(`select id from o_service_line where outreach_attempt_id = $1`, [mass.id])).toEqual([]);

    // A signer with no staff type: the charge is kept on hold with no code, then coded once the type is set.
    const { line } = await signedNote(m.member.id, { author_id: ctx.user.id, signed_by: ctx.user.id, service_date: '2026-11-07' });
    expect(line).toMatchObject({ service_code: null, status: 'held', staff_classification: null });
    expect(findings(line!)).toEqual(expect.arrayContaining(['no_code', 'missing_staff_classification']));
    await sql(`update o_staff_profile set staff_classification = 'clinical' where agency_id = $1 and user_id = $2`, [ctx.agency.id, ctx.user.id]);
    expect(await lines.recheckLine(ctx, line!.id)).toMatchObject({ service_code: 'G9008', modifier_1: 'U1', staff_classification: 'clinical' });
    await sql(`update o_staff_profile set staff_classification = null where agency_id = $1 and user_id = $2`, [ctx.agency.id, ctx.user.id]);
  });

  it('holds a charge while the member has an unmet share of cost, until a person records that it was met', async () => {
    const m = await member();
    await engine.updateRecord(ctx, 'coverage', m.coverage.id, { share_of_cost: 250 }, { system: true });
    const { line } = await signedNote(m.member.id, { service_date: '2026-11-10' });
    expect(line).toMatchObject({ status: 'held' });
    expect(findings(line!)).toContain('share_of_cost_unmet');
    const accepted = await lines.overrideCheck(approver, line!.id, 'share_of_cost_unmet', 'Share of cost certified met on 2026-11-08 (county letter)');
    expect(accepted.status).toBe('ready');
  });

  it('holds a trainee’s charge until a billing specialist applies the agency’s trainee rule', async () => {
    const m = await member();
    const roleBefore = (await sql(`select role_id from membership where agency_id = $1 and user_id = $2`, [ctx.agency.id, chwId]))[0]!.role_id;
    await sql(`update membership set role_id = (select id from role where agency_id = $1 and key = 'trainee') where agency_id = $1 and user_id = $2`, [ctx.agency.id, chwId]);
    try {
      const { line } = await signedNote(m.member.id, { type: 'outreach', contact_method: 'phone', author_id: chwId, signed_by: chwId, place_of_service: '02', duration_minutes: 7, start_time: null, end_time: null, service_date: '2026-11-12' });
      expect(line).toMatchObject({ status: 'held' });
      expect(findings(line!)).toContain('trainee_review');
      const released = await lines.overrideCheck(approver, line!.id, 'trainee_review', 'Agency trainee rule 2026-1: co-signed by supervisor');
      expect(findings(released)).not.toContain('trainee_review');
    } finally {
      await sql(`update membership set role_id = $3 where agency_id = $1 and user_id = $2`, [ctx.agency.id, chwId, roleBefore]);
    }
  });

  it('approves a claim with warnings only when each warning has its own reason', async () => {
    const m = await member();
    const { line } = await signedNote(m.member.id, { service_date: '2026-11-14' });
    const claim = (await claims.buildClaims(ctx, { lineIds: [line!.id] })).claims[0]!;
    await sql(`update o_billing_provider set taxonomy = null where id = $1`, [provider.id]);
    try {
      await expect(claims.approveClaim(approver, claim.id, { acknowledgeWarnings: true })).rejects.toThrow('Give a reason for accepting each warning');
      await expect(claims.approveClaim(approver, claim.id, { acknowledgeWarnings: true, reasons: { other_code: 'not this one' } })).rejects.toThrow('no taxonomy code');
      const approved = await claims.approveClaim(approver, claim.id, { acknowledgeWarnings: true, reasons: { billing_provider_taxonomy: 'ZZTEST plan does not require taxonomy (companion guide p. 12)' } });
      expect((approved.warnings_acknowledged as any).warnings).toEqual([expect.objectContaining({ code: 'billing_provider_taxonomy', reason: 'ZZTEST plan does not require taxonomy (companion guide p. 12)' })]);
    } finally {
      await sql(`update o_billing_provider set taxonomy = '251B00000X' where id = $1`, [provider.id]);
    }
  });

  it('bills the agency fee schedule as the charge, keeps the contract rate as the expected payment, and changes it only with approval', async () => {
    const changes = await import('../../src/modules/billing/changes.js');
    const store = await import('../../src/modules/billing/store.js');
    await expect(engine.createRecord(ctx, 'fee_schedule_item', { service_code: 'G9008', modifier_1: 'U1', amount: 40, effective_from: '2026-01-01' })).rejects.toThrow('second person');
    const asked = await changes.requestChange(ctx, { object: 'fee_schedule_item', action: 'create', values: { service_code: 'G9008', modifier_1: 'U1', amount: 40, effective_from: '2026-01-01' }, sourceReference: 'ZZTEST fee schedule 2026, page 1' });
    await changes.approveChange(approver, asked.id);
    await store.saveBillingSettings(ctx, { chargePolicy: 'fee_schedule' });
    try {
      const m = await member();
      const { line } = await signedNote(m.member.id, { service_date: '2026-11-20' });
      expect(line).toMatchObject({ service_code: 'G9008', modifier_1: 'U1', units: 3, charge: 120, expected: 75, charge_source: 'fee_schedule' });
      // End to end: the claim and its 837P bill the fee schedule charge; the payer pays the contract rate and writes down the rest.
      const claim = (await claims.buildClaims(ctx, { lineIds: [line!.id] })).claims[0]!;
      expect(claim).toMatchObject({ total_charge: 120, total_expected: 75 });
      await claims.approveClaim(approver, claim.id, { acknowledgeWarnings: true, reason: 'ZZTEST: warnings checked against the note' });
      const batch = await claims.createBatch(approver, { claimIds: [claim.id] });
      expect(String(batch.file_content)).toContain(`CLM*${claim.number}*120*`);
      await claims.transmitBatch(approver, batch.id);
      await inbound.importEdi(ctx, remit('EFT-FEE', 75, [`CLP*${claim.number}*1*120*75*0*MC*PCN-FEE*11*1~`, 'SVC*HC:G9008:U1*120*75**3~', 'DTM*472*20261120~', 'CAS*CO*45*45~', `REF*6R*${line!.number}~`]));
      expect(await read('service_line', line!.id)).toMatchObject({ status: 'paid', paid: 75, adjusted: 45, balance: 0 });
      expect(await sql(`select id from o_work_item where service_line_id = $1`, [line!.id])).toEqual([]);
      const ledgerView = await posting.memberLedger(ctx, m.member.id);
      expect(ledgerView.balance).toBe(ledgerView.accountBalance);
      // A code with no fee schedule row keeps the contract's charge, with a warning to add it.
      const { line: phone } = await signedNote(m.member.id, { service_date: '2026-11-21', contact_method: 'phone', place_of_service: '02', duration_minutes: 20, start_time: null, end_time: null });
      expect(phone).toMatchObject({ modifier_2: 'GQ', charge_source: 'fee_schedule_missing', charge: 50 });
      expect(((phone!.check_results as any).findings ?? []).map((f: any) => f.code)).toContain('fee_schedule_missing');
    } finally {
      await store.saveBillingSettings(ctx, { chargePolicy: 'contract' });
    }
  });

  it('holds for unverified coverage and releases when an eligibility check is recorded', async () => {
    const m = await member({ verified: false });
    const { line } = await signedNote(m.member.id);
    expect(line).toMatchObject({ status: 'held', hold_reason: 'coverage_not_verified' });
    await make('eligibility_check', { member_id: m.member.id, payer_id: payer.id, coverage_id: m.coverage.id, service_date: '2026-11-20', active: true, status: 'active', coverage_start: '2026-01-01', run_at: '2026-11-20T17:00:00Z' });
    expect(await read('service_line', line!.id)).toMatchObject({ status: 'ready', hold_reason: null });
    await make('eligibility_check', { member_id: m.member.id, payer_id: payer.id, coverage_id: m.coverage.id, service_date: '2026-11-25', active: false, status: 'inactive', run_at: '2026-11-25T17:00:00Z' });
    expect(await read('service_line', line!.id)).toMatchObject({ status: 'held', hold_reason: 'coverage_inactive_on_date_of_service' });
  });

  it('holds for no authorization, outside dates and used-up units, and keeps the units ledger right', async () => {
    const none = await member({ auth: false });
    expect((await signedNote(none.member.id)).line).toMatchObject({ status: 'held', hold_reason: 'no_authorization', auth_counted: false });

    const m = await member({ units: 4 });
    const first = (await signedNote(m.member.id)).line!;
    expect(first).toMatchObject({ status: 'ready', units: 3 });
    const second = (await signedNote(m.member.id, { service_date: '2026-11-05' })).line!;
    expect(second).toMatchObject({ status: 'held', hold_reason: 'authorization_units_used_up', auth_counted: false });
    expect(String(second.hold_detail)).toContain('covers 4 units. Other charges use 3 and this one needs 3');
    expect((await read('authorization', m.authorization!.id)).units_used).toBe(3);
    // Units used in the prior system count against the approval, for the check as well as for the total.
    await engine.updateRecord(ctx, 'authorization', m.authorization!.id, { units_authorized: 10, units_used_prior: 5 }, { system: true }); await lines.recheckLine(ctx, second.id); expect(await read('service_line', second.id)).toMatchObject({ status: 'held', hold_reason: 'authorization_units_used_up' }); await engine.updateRecord(ctx, 'authorization', m.authorization!.id, { units_used_prior: 0 }, { system: true }); await lines.recheckLine(ctx, second.id);
    expect(await read('service_line', second.id)).toMatchObject({ status: 'ready', auth_counted: true });
    expect((await read('authorization', m.authorization!.id)).units_used).toBe(6);
    // Marking a charge not billable gives its units back.
    await lines.setNonBillable(ctx, second.id, 'Entered twice by mistake');
    expect((await read('authorization', m.authorization!.id)).units_used).toBe(3);
    const ledger = async () => (await (await import('../../src/modules/casework/auth-history.js')).authHistory(ctx, m.authorization!.id));
    // The units are a ledger: what counted stays, and a reversing line takes it back.
    await expect.poll(async () => (await ledger()).units.filter((u) => u.line_id === second.id).map((u) => [u.units, u.reason])).toEqual([[-3, 'Charge made non-billable'], [3, 'Counted']]);
    await engine.updateRecord(ctx, 'authorization', m.authorization!.id, { end_date: '2026-10-31' }, { system: true });
    expect(await read('service_line', first.id)).toMatchObject({ status: 'held', hold_reason: 'outside_authorization_dates', auth_counted: false });
    expect((await read('authorization', m.authorization!.id)).units_used).toBe(0);
    await expect.poll(async () => (await ledger()).units.reduce((sum, u) => sum + u.units, 0)).toBe(0);
    const versions = (await ledger()).versions; expect(versions.length).toBeGreaterThan(2); expect(versions[0]!.values.end_date).not.toEqual(versions[1]!.values.end_date);
  });

  it('holds the second of two identical charges until a person confirms they were separate contacts', async () => {
    const m = await member();
    const first = (await signedNote(m.member.id)).line!;
    const second = (await signedNote(m.member.id, { start_time: '14:00', end_time: '14:38' })).line!;
    expect(first.status).toBe('ready');
    expect(second).toMatchObject({ status: 'held', hold_reason: 'possible_duplicate' });
    expect(String(second.hold_detail)).toContain(String(first.number));
    await expect(lines.overrideCheck(ctx, second.id, 'missing_diagnosis', 'not allowed')).rejects.toThrow('can’t be accepted manually');
    expect(await lines.overrideCheck(ctx, second.id, 'possible_duplicate', 'Two separate visits, morning and afternoon')).toMatchObject({ status: 'ready' });
    expect((await lines.recheckLine(ctx, first.id)).status).toBe('ready');
  });

  it('refuses a code that is not in the code library and holds a note without a diagnosis or classification', async () => {
    const m = await member();
    await expect(lines.createCharge(ctx, { member_id: m.member.id, service_date: '2026-11-03', service_code: 'G0506', units: 1 })).rejects.toThrow('not in the code library');
    await expect(lines.createCharge(ctx, { member_id: m.member.id, service_date: '2026-11-03', service_code: 'G9008', modifiers: ['U2'], units: 1 })).rejects.toThrow('a valid combination');
    await sql(`update o_authorization set diagnosis_code = null where id = $1`, [m.authorization!.id]);
    const [biller] = await sql(`select user_id from membership where agency_id = $1 and user_id = $2`, [ctx.agency.id, approver.user.id]);
    const { line } = await signedNote(m.member.id, { diagnosis_code: null, author_id: biller!.user_id, signed_by: biller!.user_id, service_code: 'G9008', modifiers: 'U1' });
    expect(line).toMatchObject({ status: 'held', service_code: 'G9008', modifier_1: 'U1' });
    expect(findings(line!)).toEqual(['missing_staff_classification', 'missing_diagnosis']);
    expect(line!.hold_reasons).toEqual(['missing_staff_classification', 'missing_diagnosis']);
  });

  it('holds a service that overlaps another program at the same time', async () => {
    const m = await member();
    const other = await make('program', { name: 'ZZTEST Other Program', code: `OTH${Date.now() % 100000}`, type: 'other', status: 'active' });
    await signedNote(m.member.id);
    const overlapping = await lines.createCharge(ctx, { member_id: m.member.id, service_date: '2026-11-03', service_code: 'G9008', modifiers: ['U1', 'GQ'], units: 1, charge: 25, payer_id: payer.id, program_id: other.id, diagnoses: ['Z59.00'], rendering_user_id: clinicianId, start_time: '09:30', end_time: '10:00' });
    expect(findings(overlapping)).toContain('possible_overlap');
  });

  it('builds a claim per member and month, checks it, and needs a second person to approve', async () => {
    const m = await member();
    const a = (await signedNote(m.member.id)).line!;
    const b = (await signedNote(m.member.id, { service_date: '2026-11-10', contact_method: 'phone', place_of_service: '02', duration_minutes: 20, start_time: null, end_time: null })).line!;
    await make('eligibility_check', { member_id: m.member.id, payer_id: payer.id, coverage_id: m.coverage.id, service_date: '2026-12-01', active: true, status: 'active', run_at: '2026-12-01T17:00:00Z' });
    const c = (await signedNote(m.member.id, { service_date: '2026-12-01' })).line!;
    const built = await claims.buildClaims(ctx, { memberId: m.member.id });
    // The verification of November was on file before the first check: the check of December does not take it away.
    expect(built.claims).toHaveLength(2);
    const november = built.claims.find((x) => x.claim_period === '2026-11')!;
    expect(november).toMatchObject({ status: 'draft', total_charge: 125, line_count: 2, service_from: '2026-11-03', service_to: '2026-11-10', frequency: '1', scrub_passed: true, diagnosis_codes: 'Z59.00', authorization_number: m.authorization!.plan_reference, prepared_by: ctx.user.id, filing_deadline: '2027-05-31' });
    expect((await read('service_line', a.id))).toMatchObject({ status: 'on_claim', claim_id: november.id });
    expect((await read('service_line', c.id)).claim_id).not.toBe(november.id);
    await expect(engine.updateRecord(ctx, 'service_line', b.id, { units: 9 }, { system: true })).rejects.toThrow('This charge is on a claim');

    await expect(claims.approveClaim(ctx, november.id, { acknowledgeWarnings: true, reason: 'ZZTEST: warnings checked against the note' })).rejects.toThrow(/than the requester must approve|someone else must approve/);
    const approved = await claims.approveClaim(approver, november.id, { acknowledgeWarnings: true, reason: 'ZZTEST: warnings checked against the note' });
    expect(approved).toMatchObject({ status: 'approved', approved_by: approver.user.id });
    const doc = approved.snapshot as any;
    expect(doc.lines.map((l: any) => [l.code, l.modifiers.join(' '), l.units, l.charge, l.pointers])).toEqual([['G9008', 'U1', 3, 75, [1]], ['G9008', 'U1 GQ', 2, 50, [1]]]);
    expect(doc.rendering).toMatchObject({ lastName: 'Clinician', firstName: 'Riley', npi: '1245319599', taxonomy: '101YM0800X' });
    expect(doc.billingProvider.taxId).toBe('123456789');
    await expect(claims.correctLine(ctx, a.id, { units: 2 }, 'typo')).rejects.toThrow('Start a replacement claim');

    // One batch, one stored file, sent once.
    const batch = await claims.createBatch(approver, { claimIds: [november.id] });
    expect(batch).toMatchObject({ status: 'prepared', claim_count: 1, total_charge: 125, usage_indicator: 'Production' });
    const text = String(batch.file_content);
    expect(edi.validate837P(text)).toMatchObject({ ok: true, errors: [] });
    expect(text).toContain(`CLM*${november.number}*125***12:B:1*Y*A*Y*Y~`);
    expect(text).toContain(`REF*G1*${m.authorization!.plan_reference}~`);
    expect(text).toContain('HI*ABK:Z5900~');
    expect(text).toContain('SV1*HC:G9008:U1:GQ*50*UN*2*02**1~');
    expect(text).toContain(`REF*6R*${a.number}~`);
    expect(text).toContain('NM1*82*1*CLINICIAN*RILEY****XX*1245319599~');
    expect(text).toContain('*P*:~');
    const [submission] = await sql(`select * from o_claim_submission where claim_id = $1`, [november.id]);
    expect(submission).toMatchObject({ status: 'drafted', file_content: text, file_sha256: batch.file_sha256, group_control: batch.group_control });
    const { createHash } = await import('node:crypto');
    expect(createHash('sha256').update(text, 'utf8').digest('hex')).toBe(batch.file_sha256);
    expect((await claims.createBatch(approver, { claimIds: [november.id] })).id).toBe(batch.id);
    await expect(claims.createBatch(approver, { claimIds: [november.id], idempotencyKey: 'a-different-key' })).rejects.toThrow('never sent twice');

    const sent = await claims.transmitBatch(approver, batch.id);
    expect(sent.batch.status).toBe('transmitted');
    expect(await read('claim', november.id)).toMatchObject({ status: 'submitted', submitted_by: approver.user.id, batch_id: batch.number });
    await expect(claims.transmitBatch(approver, batch.id)).rejects.toThrow('already sent');

    // 999: the file was readable. 277CA: the payer took the claim in and gave it a number.
    const ack = await inbound.importEdi(ctx, ack999(String(batch.group_control), [String(submission!.set_control), '9999']));
    expect(ack.kind).toBe('999');
    expect(ack.summary.results).toMatchObject([{ claimId: november.id, accepted: true }]);
    expect((await sql(`select status, ack_999_result from o_claim_submission where id = $1`, [submission!.id]))[0]).toEqual({ status: 'received', ack_999_result: 'Accepted' });
    expect((await read('claim', november.id)).status).toBe('submitted');
    await expect(inbound.importEdi(ctx, ack999(String(batch.group_control), [String(submission!.set_control), '9999']))).rejects.toThrow('already imported');
    const ca = await inbound.importEdi(ctx, ack277([String(november.number), 'CLM-NOPE']));
    expect(ca.summary.results[0]).toMatchObject({ accepted: true, payerClaimNumber: 'PCN0001' });
    expect(ca.summary.exceptions.join(' ')).toContain('CLM-NOPE');
    expect(await read('claim', november.id)).toMatchObject({ status: 'accepted', payer_claim_number: 'PCN0001' });
  });

  it('a refused envelope (TA1) frees the claims for a new batch, and tells the biller', async () => {
    const s = await sentClaim(); const [submission] = await sql(`select * from o_claim_submission where claim_id = $1`, [s.claimId]); const icn = String(submission!.interchange_control).padStart(9, '0');
    const isa = `ISA*00*          *00*          *ZZ*953865941      *ZZ*ZZTESTSENDER   *261210*1200*^*00501*000000077*0*P*:~`; const ta1 = (code: string, note: string, n: string) => `${isa.replace('000000077', n)}TA1*${icn}*261210*1200*${code}*${note}~IEA*0*${n}~`;
    expect((await inbound.importEdi(ctx, ta1('A', '000', '000000076'))).summary).toMatchObject({ accepted: 1, rejected: 0 }); expect((await read('claim', s.claimId)).status).toBe('submitted');
    const r = await inbound.importEdi(ctx, ta1('R', '006', '000000077')); expect(r.kind).toBe('ta1'); expect(r.summary.results[0].message).toBe('Envelope rejected: The sender ID is not valid'); expect(await read('claim', s.claimId)).toMatchObject({ status: 'approved', batch_id: null });
    expect(await read('billing_batch', s.batch.id)).toMatchObject({ status: 'rejected', ack_ta1_result: 'Envelope rejected: The sender ID is not valid' }); expect((await sql(`select 1 from o_task where agency_id = $1 and source_key = $2 and status = 'open'`, [ctx.agency.id, `billing_batch:${s.batch.id}:failed`])).length).toBe(1);
    expect((await claims.createBatch(approver, { claimIds: [s.claimId] })).id).not.toBe(s.batch.id);
  });

  it('turns a 999 or 277CA rejection into a rejected claim with follow-up, and lets it be corrected and sent again', async () => {
    const s = await sentClaim();
    const [submission] = await sql(`select * from o_claim_submission where claim_id = $1`, [s.claimId]);
    await inbound.importEdi(ctx, ack999(String(submission!.group_control), ['9998', String(submission!.set_control)]));
    expect((await read('claim', s.claimId)).status).toBe('rejected');
    const [item] = await sql(`select * from o_work_item where claim_id = $1`, [s.claimId]);
    expect(item).toMatchObject({ type: 'rejection', status: 'open', amount: 75, payer_reason_codes: 'NM1:8' });
    expect(String(item!.payer_reason_text)).toContain('could not read');
    expect((await sql(`select errors from o_claim_submission where id = $1`, [submission!.id]))[0]!.errors).not.toMatch(/NM1|segment/);
    const draft = await claims.returnToDraft(approver, s.claimId, 'Fix the member ID');
    expect(draft).toMatchObject({ status: 'draft', snapshot: null });
    // Nothing was corrected, so it does not go again as it was, unless the payer fixed its own side.
    await expect(claims.approveClaim(approver, s.claimId, { acknowledgeWarnings: true, reason: 'ZZTEST: warnings checked against the note' })).rejects.toThrow('Nothing on this claim changed');
    await claims.approveClaim(approver, s.claimId, { acknowledgeWarnings: true, reason: 'ZZTEST: warnings checked against the note', payerFixed: 'ZZTEST: the plan loaded the member ID' });
    const again = await claims.createBatch(approver, { claimIds: [s.claimId] });
    expect(again.id).not.toBe(s.batch.id);
    expect(again.file_sha256).not.toBe(s.batch.file_sha256);

    const t = await sentClaim();
    await inbound.importEdi(ctx, ack277(['CLM-NOPE2', t.number]));
    expect((await read('claim', t.claimId)).status).toBe('rejected');
    const [item2] = await sql(`select * from o_work_item where claim_id = $1`, [t.claimId]);
    expect(item2).toMatchObject({ type: 'rejection', payer_reason_codes: 'A7:164:IL, A7:507' });
  });

  it('posts an 835: paid in full, underpaid, denied, a reversal and provider-level adjustments', async () => {
    const paid = await sentClaim();
    const under = await sentClaim();
    const denied = await sentClaim();
    const earlier = await sentClaim();
    // The reversal takes back a payment posted from an earlier remittance.
    await inbound.importEdi(ctx, remit('EFT-EARLIER', 75, [`CLP*${earlier.number}*1*75*75*0*MC*PCN-E*11*1~`, 'SVC*HC:G9008:U1*75*75**3~', 'DTM*472*20261103~', `REF*6R*${earlier.lineNumber}~`]));
    expect(await read('service_line', earlier.lineId)).toMatchObject({ status: 'paid', paid: 75, balance: 0 });
    expect(await read('claim', earlier.claimId)).toMatchObject({ status: 'closed', total_paid: 75, balance: 0, payer_claim_number: 'PCN-E', paid_on: '2026-12-18' });

    const text = remit('EFT-MAIN', 55, [
      `CLP*${paid.number}*1*75*75*0*MC*PCN-P*11*1~`, 'SVC*HC:G9008:U1*75*75**3~', 'DTM*472*20261103~', `REF*6R*${paid.lineNumber}~`, 'AMT*B6*75~',
      `CLP*${under.number}*1*75*60*0*MC*PCN-U*11*1~`, 'SVC*HC:G9008:U1*75*60**3~', 'DTM*472*20261103~', 'CAS*CO*45*15~', `REF*6R*${under.lineNumber}~`,
      `CLP*${denied.number}*4*75*0*0*MC*PCN-D*11*1~`, 'SVC*HC:G9008:U1*75*0**3~', 'DTM*472*20261103~', 'CAS*CO*197*75~', 'LQ*HE*N54~',
      `CLP*${earlier.number}*22*-75*-75**MC*PCN-E*11*1~`, 'SVC*HC:G9008:U1*-75*-75**-3~', 'DTM*472*20261103~', `REF*6R*${earlier.lineNumber}~`,
      'CLP*CLM-UNKNOWN*1*40*40*0*MC*PCN-X*11*1~', 'SVC*HC:G9012:U2*40*40**1~', 'DTM*472*20261103~',
    ], ['PLB*1234567893*20261231*WO:PCN-OLD*30*L6:INT1*-10~']);
    // 75 + 60 + 0 - 75 + 40 = 100 on claims; less (30 - 10) = 80. The file says 55, so it does not add up and nothing posts.
    const unbalanced = await inbound.importEdi(ctx, text);
    expect(unbalanced.summary.remittances[0]).toMatchObject({ balanced: false, posted: 0 });
    expect((await read('service_line', paid.lineId)).status).toBe('on_claim');
    await expect(inbound.importEdi(ctx, text)).rejects.toThrow('already imported');

    const result = await inbound.importEdi(ctx, text.replace('BPR*I*55*', 'BPR*I*80*').replace('EFT-MAIN', 'EFT-MAIN2'));
    const summary = result.summary.remittances[0];
    expect(summary).toMatchObject({ balanced: true, claims: 5, unmatched: 1, posted: 4, denials: 1, underpayments: 1 });
    const remittance = await read('remittance', summary.remittanceId);
    expect(remittance).toMatchObject({ source: '835', total_paid: 80, claims_paid: 100, provider_adjustment_total: 20, posted: 60, unposted: 40, payment_reference: 'EFT-MAIN2', payment_method: 'electronic_funds_transfer', status: 'posting', balanced: true });

    expect(await read('service_line', paid.lineId)).toMatchObject({ status: 'paid', paid: 75, adjusted: 0, balance: 0, result: 'paid', allowed: 75 });
    expect(await read('claim', paid.claimId)).toMatchObject({ status: 'closed', total_paid: 75, balance: 0, payer_claim_number: 'PCN-P' });

    expect(await read('service_line', under.lineId)).toMatchObject({ status: 'paid', paid: 60, adjusted: 15, balance: 0, result: 'underpaid' });
    const [underItem] = await sql(`select * from o_work_item where claim_id = $1`, [under.claimId]);
    expect(underItem).toMatchObject({ type: 'underpayment', amount: 15, payer_reason_codes: 'CO-45', root_cause: 'payer_error', notice_on: '2026-12-17', deadline: '2027-06-15' });
    // Made on the 17th, paid on the 18th, loaded today: last days count from the remittance date, and the day received is the day it came in.
    expect(String((underItem as any).received_on).slice(0, 10)).toBe((await import('../../src/lib/agency-date.js')).agencyToday(ctx));
    // Closed as it stands, nothing was recovered: the 60 came in before the follow-up began.
    const followUp = await import('../../src/modules/billing/denials.js');
    expect(await followUp.close(ctx, underItem!.id as string, { outcome: 'partially_paid', cause: 'plan_processing_error' })).toMatchObject({ status: 'resolved', recovered: 0 });
    await followUp.reopen(ctx, underItem!.id as string, 'ZZTEST the payer pays the rest');

    expect(await read('service_line', denied.lineId)).toMatchObject({ status: 'denied', paid: 0, adjusted: 0, balance: 75, result: 'denied' });
    expect(await read('claim', denied.claimId)).toMatchObject({ status: 'adjudicated', balance: 75, payer_claim_number: 'PCN-D' });
    const [denialItem] = await sql(`select * from o_work_item where claim_id = $1`, [denied.claimId]);
    expect(denialItem).toMatchObject({ type: 'denial', status: 'open', amount: 75, payer_reason_codes: 'CO-197 | N54', root_cause: 'authorization', service_line_id: denied.lineId });
    expect(String(denialItem!.payer_reason_text)).toContain('Precertification/authorization');
    expect(String(denialItem!.suggestion)).toContain('authorization');
    expect((await sql(`select type, amount::float, group_code, reason_code from o_billing_transaction where service_line_id = $1`, [denied.lineId]))).toEqual([{ type: 'denial', amount: 75, group_code: 'CO', reason_code: '197' }]);

    expect(await read('service_line', earlier.lineId)).toMatchObject({ status: 'on_claim', paid: 0, balance: 75, result: 'reversed' });
    expect(await read('claim', earlier.claimId)).toMatchObject({ status: 'adjudicated', total_paid: 0, balance: 75 });
    expect((await sql(`select amount::float from o_billing_transaction where service_line_id = $1 and type = 'payment' order by created_at`, [earlier.lineId])).map((r) => r.amount)).toEqual([75, -75]);

    const plb = await sql(`select type, amount::float, reason_code from o_billing_transaction where remittance_id = $1 and claim_id is null order by amount`, [remittance.id]);
    expect(plb).toEqual([{ type: 'recoupment', amount: -30, reason_code: 'WO' }, { type: 'interest', amount: 10, reason_code: 'L6' }]);
    const [recoup] = await sql(`select status, amount::float, recouped::float from o_overpayment_case where remittance_id = $1`, [remittance.id]);
    expect(recoup).toEqual({ status: 'recouped', amount: 30, recouped: 30 });
    const unmatched = await sql(`select * from o_remittance_line where remittance_id = $1 and claim_id is null`, [remittance.id]);
    expect(unmatched).toHaveLength(1);
    expect(unmatched[0]).toMatchObject({ posted: false, claim_number_on_file: 'CLM-UNKNOWN' });
    expect(String(unmatched[0]!.match_note)).toContain('No claim on record matches');

    // A person matches the stray line, it posts, and the deposit reconciles.
    const stray = await sentClaim({ author_id: chwId, signed_by: chwId, duration_minutes: 15, start_time: null, end_time: null });
    await posting.matchRemittanceLine(ctx, unmatched[0]!.id, stray.claimId, stray.lineId);
    const posted = await posting.postRemittance(ctx, remittance.id);
    expect(posted).toMatchObject({ posted: 1, unmatched: 0 });
    expect(posted.remittance).toMatchObject({ posted: 100, unposted: 0 });
    expect(await read('service_line', stray.lineId)).toMatchObject({ paid: 40, result: 'overpaid' });
    expect((await posting.recordDeposit(ctx, remittance.id, { date: '2026-12-19', amount: 70 })).status).toBe('variance');
    expect((await posting.recordDeposit(ctx, remittance.id, { date: '2026-12-19', amount: 80, reference: 'BANK-1' })).status).toBe('reconciled');

    // Reversing a posted line leaves both entries in the ledger and restores the balance.
    const [paidLine] = await sql(`select id from o_remittance_line where remittance_id = $1 and service_line_id = $2`, [remittance.id, paid.lineId]);
    await posting.reverseRemittanceLine(ctx, paidLine!.id, 'Posted to the wrong claim');
    expect(await read('service_line', paid.lineId)).toMatchObject({ paid: 0, balance: 75, status: 'on_claim' });
    expect((await sql(`select amount::float from o_billing_transaction where service_line_id = $1 order by created_at`, [paid.lineId])).map((r) => r.amount)).toEqual([75, -75]);
  });

  it('replaces a sent claim (frequency 7) and voids one (frequency 8), keeping the originals', async () => {
    const s = await sentClaim();
    await engine.updateRecord(ctx, 'claim', s.claimId, { payer_claim_number: 'PCN-ORIG' }, { system: true });
    const replacement = await claims.replaceClaim(approver, s.claimId, 'Units were wrong');
    expect(replacement).toMatchObject({ frequency: '7', status: 'draft', original_claim_id: s.claimId, total_charge: 75, scrub_passed: true });
    const original = await read('claim', s.claimId);
    expect(original.status).toBe('superseded');
    expect((original.snapshot as any).lines[0].units).toBe(3);
    await claims.correctLine(approver, s.lineId, { units: 2, charge: 50 }, 'Units were wrong');
    expect(await read('claim', replacement.id)).toMatchObject({ total_charge: 50 });
    const diff = (await claims.claimDetail(ctx, replacement.id)).difference!;
    expect(diff.against.id).toBe(s.claimId);
    expect(diff.changes).toEqual(expect.arrayContaining([
      { line: null, field: 'totalCharge', label: 'Total charge', before: '$75.00', after: '$50.00' },
      { line: 1, field: 'units', label: 'Units', before: '3', after: '2' },
      { line: 1, field: 'charge', label: 'Charge', before: '$75.00', after: '$50.00' },
    ]));
    expect(diff.changes.filter((c) => !['totalCharge', 'units', 'charge'].includes(c.field))).toEqual([]);
    const form = await claims.correctionForm(ctx, replacement.id) as any;
    expect(form['Claim being corrected']).toMatchObject({ 'Type of correction': 'Replace the claim with the corrected one', 'Our claim number': s.number });
    expect(form['What to correct']).toEqual(expect.arrayContaining([{ Where: 'Line 1', What: 'Units', Was: '3', Now: '2' }]));
    expect(form['Corrected lines']).toEqual([expect.objectContaining({ Line: 1, Units: 2, Charge: '$50.00' })]);
    await expect(claims.correctionForm(ctx, s.claimId)).rejects.toThrow('Only a replacement or a void');
    // Units typed by hand that the contract's rule does not give wait until billing confirms them.
    await expect(claims.approveClaim(ctx, replacement.id, { acknowledgeWarnings: true, reason: 'ZZTEST' })).rejects.toThrow('is on hold');
    const [typed] = await sql(`select id from o_service_line where claim_id = $1 and deleted_at is null`, [replacement.id]); await claims.acceptCheck(ctx, typed!.id, 'units_changed', 'ZZTEST: checked against the note');
    await claims.approveClaim(ctx, replacement.id, { acknowledgeWarnings: true, reason: 'ZZTEST: warnings checked against the note' });
    const batch = await claims.createBatch(ctx, { claimIds: [replacement.id] });
    expect(String(batch.file_content)).toContain(`CLM*${replacement.number}*50***12:B:7*Y*A*Y*Y~`);
    expect(String(batch.file_content)).toContain('REF*F8*PCN-ORIG~');
    expect((await read('claim', s.claimId)).snapshot).toMatchObject({ totalCharge: 75 });

    const v = await sentClaim();
    await expect(claims.voidClaim(approver, v.claimId, 'Billing system error').then((r) => claims.approveClaim(ctx, r.voidClaim!.id, { acknowledgeWarnings: true, reason: 'ZZTEST: warnings checked against the note' }))).rejects.toThrow('payer’s claim number of the original');
    const p = await sentClaim();
    await inbound.importEdi(ctx, remit('EFT-VOID', 75, [`CLP*${p.number}*1*75*75*0*MC*PCN-V*11*1~`, 'SVC*HC:G9008:U1*75*75**3~', 'DTM*472*20261103~', `REF*6R*${p.lineNumber}~`]));
    expect((await read('authorization', p.authorization!.id)).units_used).toBe(3);
    const voided = await claims.voidClaim(approver, p.claimId, 'Service was not delivered');
    expect(voided.claim).toMatchObject({ status: 'voided', void_reason: 'Service was not delivered' });
    expect(voided.voidClaim).toMatchObject({ frequency: '8', status: 'draft', original_claim_id: p.claimId, total_charge: 75, scrub_passed: true });
    expect(voided.overpayment).toMatchObject({ status: 'open', amount: 75, claim_id: p.claimId });
    expect(Math.round((Date.parse(String(voided.overpayment!.return_by)) - Date.parse(String(voided.overpayment!.identified_on))) / 86400000)).toBe(60);
    expect(await read('service_line', p.lineId)).toMatchObject({ status: 'non_billable', auth_counted: false });
    expect((await read('authorization', p.authorization!.id)).units_used).toBe(0);
    await claims.approveClaim(ctx, voided.voidClaim!.id, { acknowledgeWarnings: true, reason: 'ZZTEST: warnings checked against the note' });
    const voidBatch = await claims.createBatch(ctx, { claimIds: [voided.voidClaim!.id] });
    expect(String(voidBatch.file_content)).toContain(`CLM*${voided.voidClaim!.number}*75***12:B:8*Y*A*Y*Y~`);
    expect(String(voidBatch.file_content)).toContain('REF*F8*PCN-V~');

    // A claim that was never sent is simply cancelled and its charges go back to the queue.
    const m = await member();
    const { line } = await signedNote(m.member.id);
    const draft = (await claims.buildClaims(ctx, { lineIds: [line!.id] })).claims[0]!;
    const cancelled = await claims.voidClaim(ctx, draft.id, 'Built by mistake');
    expect(cancelled).toMatchObject({ voidClaim: null, claim: { status: 'voided' } });
    expect(await read('service_line', line!.id)).toMatchObject({ status: 'ready', claim_id: null });
  });

  it('posts the payer’s reversal of a corrected claim against the original and closes the follow-up the payment answers', async () => {
    const s = await sentClaim();
    // First answer: underpaid (60 of 75), which opens an underpayment follow-up item on the original claim.
    await inbound.importEdi(ctx, remit('EFT-CORR-1', 60, [`CLP*${s.number}*1*75*60*0*MC*PCN-C1*11*1~`, 'SVC*HC:G9008:U1*75*60**3~', 'DTM*472*20261103~', 'CAS*CO*45*15~', `REF*6R*${s.lineNumber}~`]));
    expect(await read('service_line', s.lineId)).toMatchObject({ paid: 60, adjusted: 15, balance: 0, result: 'underpaid' });
    const [item] = await sql(`select id, status from o_work_item where claim_id = $1 and type = 'underpayment'`, [s.claimId]);
    expect(item!.status).toBe('open');

    // The agency corrects the claim and sends a replacement.
    const replacement = await claims.replaceClaim(approver, s.claimId, 'Payer applied the wrong rate');
    expect((await sql(`select status, action_taken from o_work_item where id = $1`, [item!.id]))[0]).toMatchObject({ status: 'working', action_taken: expect.stringContaining(`${replacement.number} replaces ${s.number}: Payer applied the wrong rate`) });
    await claims.approveClaim(ctx, replacement.id, { acknowledgeWarnings: true, reason: 'ZZTEST: warnings checked against the note' });
    const batch = await claims.createBatch(ctx, { claimIds: [replacement.id] });
    await claims.transmitBatch(ctx, batch.id);
    expect((await sql(`select status from o_work_item where id = $1`, [item!.id]))[0]!.status).toBe('resubmitted');

    // The payer takes back its first payment on the original (status 22) and pays the corrected claim in full.
    const result = await inbound.importEdi(ctx, remit('EFT-CORR-2', 15, [
      `CLP*${s.number}*22*-75*-60**MC*PCN-C1*11*1~`, 'SVC*HC:G9008:U1*-75*-60**-3~', 'DTM*472*20261103~', 'CAS*CO*45*-15~', `REF*6R*${s.lineNumber}~`,
      `CLP*${replacement.number}*1*75*75*0*MC*PCN-C2*11*7~`, 'SVC*HC:G9008:U1*75*75**3~', 'DTM*472*20261103~', `REF*6R*${s.lineNumber}~`,
    ]));
    expect(result.summary.remittances[0]).toMatchObject({ balanced: true, unmatched: 0, posted: 2 });
    expect(await read('service_line', s.lineId)).toMatchObject({ status: 'paid', paid: 75, adjusted: 0, balance: 0, claim_id: replacement.id });
    expect(await read('claim', replacement.id)).toMatchObject({ status: 'closed', total_paid: 75, balance: 0 });
    // The original stays as sent, with its payment and the reversal both on its ledger and nothing left open.
    expect(await read('claim', s.claimId)).toMatchObject({ status: 'superseded', total_charge: 75, total_paid: 0, total_adjusted: 0, balance: 0 });
    const ledger = await sql(`select claim_id, type, amount::float from o_billing_transaction where service_line_id = $1 order by created_at`, [s.lineId]);
    expect(ledger.map((r) => [r.claim_id === s.claimId ? 'original' : 'replacement', r.type, r.amount])).toEqual([
      ['original', 'payment', 60], ['original', 'adjustment', 15], ['original', 'payment', -60], ['original', 'adjustment', -15], ['replacement', 'payment', 75],
    ]);
    const [closed] = await sql(`select status, outcome from o_work_item where id = $1`, [item!.id]);
    expect(closed).toMatchObject({ status: 'resolved', outcome: `Paid on corrected claim ${replacement.number}` });
    // The member's account ledger runs from the charge through every entry to the same balance as the charges.
    const ledgerView = await posting.memberLedger(ctx, s.member.id);
    expect(ledgerView.lines.map((l) => [l.type, l.balance])).toEqual([['charge', 75], ['payment', 15], ['adjustment', 0], ['payment', 60], ['adjustment', 75], ['payment', 0]]);
    expect(ledgerView.balance).toBe(ledgerView.accountBalance);
    // The claim page lists the original's charges even though they moved to the replacement.
    expect((await claims.claimDetail(ctx, s.claimId)).lines.map((l) => l.id)).toEqual([s.lineId]);
  });

  it('sends test files only to a payer whose route is in test mode, even when the agency sends production files', async () => {
    const m = await member();
    const { line } = await signedNote(m.member.id, { service_date: '2026-11-18' });
    const claim = (await claims.buildClaims(ctx, { lineIds: [line!.id] })).claims[0]!;
    await claims.approveClaim(approver, claim.id, { acknowledgeWarnings: true, reason: 'ZZTEST: warnings checked against the note' });
    await sql(`update o_payer set edi_test_mode = true where id = $1`, [payer.id]);
    try {
      const batch = await claims.createBatch(approver, { claimIds: [claim.id] });
      expect(batch.usage_indicator).toBe('Test');
      expect(String(batch.file_content)).toMatch(/\*T\*:~/);
      await claims.transmitBatch(approver, batch.id);
      expect((await read('claim', claim.id)).status).toBe('approved');
    } finally {
      await sql(`update o_payer set edi_test_mode = false where id = $1`, [payer.id]);
    }
  });

  it('keeps a clearinghouse acknowledgment apart from the payer’s', async () => {
    const s = await sentClaim();
    const ack = (source: string) => counted(['ISA*00*          *00*          *ZZ*953865941      *ZZ*ZZTESTSENDER   *261218*0900*^*00501*000000301*0*T*:~', 'GS*HN*953865941*ZZTESTSENDER*20261218*0900*301*X*005010X214~', 'ST*277*0001*005010X214~', 'BHT*0085*08*ZZ1*20261218*0900*TH~',
      'HL*1**20*1~', source, 'TRN*1*ZZBATCH~', 'DTP*050*D8*20261218~', 'DTP*009*D8*20261218~', 'HL*2*1*21*1~', 'NM1*41*2*ZZTEST COMMUNITY CARE*****46*ZZTESTSENDER~', 'TRN*2*ZZ1~', 'STC*A1:19*20261218*WQ*75~', 'QTY*90*1~', 'AMT*YU*75~',
      'HL*3*2*19*1~', 'NM1*85*2*ZZTEST COMMUNITY CARE*****XX*1234567893~', 'HL*4*3*PT~', 'NM1*QC*1*ZZTEST*ALMA****MI*90000001A~', `TRN*2*${s.number}~`, 'STC*A2:20*20261218*WQ*75~', 'DTP*472*RD8*20261103-20261103~',
      'SE*19*0001~', 'GE*1*301~', 'IEA*1*000000301~'].join('\n'));
    const before = (await read('claim', s.claimId)).status;
    await inbound.importEdi(ctx, ack('NM1*AY*2*ZZTEST CLEARINGHOUSE*****46*ZZCH01~'));
    const [sub] = await sql(`select clearinghouse_ack_result, ack_277_at from o_claim_submission where claim_id = $1`, [s.claimId]);
    expect(sub).toMatchObject({ clearinghouse_ack_result: 'Accepted by ZZTEST CLEARINGHOUSE', ack_277_at: null });
    expect((await read('claim', s.claimId)).status).toBe(before);
    await inbound.importEdi(ctx, ack('NM1*PR*2*ZZTEST HEALTH PLAN*****PI*95386~').replace(/000000301/g, '000000302').replace('*301*', '*302*').replace('GE*1*301', 'GE*1*302'));
    expect((await read('claim', s.claimId)).status).toBe('accepted');
  });

  it('closes a rejection when the corrected claim is accepted for processing', async () => {
    const s = await sentClaim();
    const [sub] = await sql(`select set_control, group_control from o_claim_submission where claim_id = $1`, [s.claimId]);
    const ack = (accepted: boolean, control: string) => counted(['ISA*00*          *00*          *ZZ*953865941      *ZZ*ZZTESTSENDER   *261218*0900*^*00501*000000201*0*T*:~', 'GS*HN*953865941*ZZTESTSENDER*20261218*0900*201*X*005010X214~', 'ST*277*0001*005010X214~', 'BHT*0085*08*ZZ1*20261218*0900*TH~',
      'HL*1**20*1~', 'NM1*PR*2*ZZTEST HEALTH PLAN*****PI*95386~', 'TRN*1*ZZBATCH~', 'DTP*050*D8*20261218~', 'DTP*009*D8*20261218~', 'HL*2*1*21*1~', 'NM1*41*2*ZZTEST COMMUNITY CARE*****46*ZZTESTSENDER~', 'TRN*2*ZZ1~', 'STC*A1:19*20261218*WQ*75~', 'QTY*90*1~', 'AMT*YU*75~',
      'HL*3*2*19*1~', 'NM1*85*2*ZZTEST COMMUNITY CARE*****XX*1234567893~', 'HL*4*3*PT~', 'NM1*QC*1*ZZTEST*ALMA****MI*90000001A~', `TRN*2*${s.number}~`, accepted ? `STC*A2:20*20261218*WQ*75~` : 'STC*A7:164*20261218*U*75~', `REF*1K*${control}~`, 'DTP*472*RD8*20261103-20261103~',
      'SE*20*0001~', 'GE*1*201~', 'IEA*1*000000201~'].join('\n'));
    await inbound.importEdi(ctx, ack(false, 'PCN-R0'));
    expect((await read('claim', s.claimId)).status).toBe('rejected');
    const [rej] = await sql(`select id, status from o_work_item where claim_id = $1 and type = 'rejection'`, [s.claimId]);
    expect(rej!.status).toBe('open');
    await claims.returnToDraft(approver, s.claimId, 'Fix the member ID');
    await claims.approveClaim(approver, s.claimId, { acknowledgeWarnings: true, reason: 'ZZTEST: warnings checked against the note', payerFixed: 'ZZTEST: the plan loaded the member ID' });
    const batch = await claims.createBatch(approver, { claimIds: [s.claimId] });
    await claims.transmitBatch(approver, batch.id);
    await inbound.importEdi(ctx, ack(true, 'PCN-R1').replace(/000000201/g, '000000202').replace('*201*X*', '*202*X*').replace('GE*1*201', 'GE*1*202'));
    expect((await read('claim', s.claimId)).status).toBe('accepted');
    const [after] = await sql(`select status, outcome from o_work_item where id = $1`, [rej!.id]);
    expect(after).toMatchObject({ status: 'resolved' });
    void sub;
  });

  it('asks the payer for claim status (276) and stores the 277 answer: received, then paid', async () => {
    const statusMod = await import('../../src/modules/billing/status-inquiry.js');
    const s = await sentClaim();
    const first = await statusMod.inquireStatus(ctx, [s.claimId]);
    expect(first.results[0]).toMatchObject({ tone: 'waiting' });
    const [inq] = await sql(`select category, request_x12, response_x12 from o_claim_status_inquiry where claim_id = $1`, [s.claimId]);
    expect(inq!.category).toBe('A1');
    expect(String(inq!.request_x12)).toContain('ST*276*');
    expect(String(inq!.request_x12)).toContain(`TRN*1*${s.number}~`);
    await inbound.importEdi(ctx, remit('EFT-STATUS', 75, [`CLP*${s.number}*1*75*75*0*MC*PCN-ST*11*1~`, 'SVC*HC:G9008:U1*75*75**3~', 'DTM*472*20261103~', `REF*6R*${s.lineNumber}~`]));
    const second = await statusMod.inquireStatus(ctx, [s.claimId]);
    expect(second.results[0]).toMatchObject({ tone: 'paid' });
    expect(second.results[0]!.summary).toContain('Paid $75.00');
    expect((await read('claim', s.claimId)).last_status).toContain('Paid $75.00');
    await expect(statusMod.inquireStatus(ctx, [(await claims.buildClaims(ctx, { lineIds: [(await signedNote((await member()).member.id)).line!.id] })).claims[0]!.id])).rejects.toThrow('has not been sent');
  });

  it('sends an authorization request (278) and records the plan’s answer: approved, modified or denied', async () => {
    const authMod = await import('../../src/modules/billing/auth-request.js');
    const m = await member({ auth: false });
    const day = new Date().toISOString().slice(0, 10);
    const end = new Date(Date.now() + 90 * 86400000).toISOString().slice(0, 10);
    const draft = await make('authorization', { member_id: m.member.id, payer_id: payer.id, program_id: program.id, status: 'draft', service_code: 'G9008', diagnosis_code: 'Z59.00' });
    const ok = await authMod.requestAuthorization(ctx, { authorizationId: draft.id, units: 60, startDate: day, endDate: end });
    expect(ok.authorization).toMatchObject({ status: 'approved', units_authorized: 60, start_date: day, end_date: end });
    expect(String(ok.authorization.plan_reference)).toMatch(/^W\d{7}$/);
    expect(String(ok.request.request_x12)).toContain('ST*278*');
    const big = await make('authorization', { member_id: m.member.id, payer_id: payer.id, status: 'draft', diagnosis_code: 'Z59.00' });
    expect((await authMod.requestAuthorization(ctx, { authorizationId: big.id, units: 200, startDate: day, endDate: end })).authorization).toMatchObject({ status: 'partial', units_authorized: 120 });
    const none = await make('authorization', { member_id: m.member.id, payer_id: payer.id, status: 'draft' });
    expect((await authMod.requestAuthorization(ctx, { authorizationId: none.id, units: 10, startDate: day, endDate: end })).authorization).toMatchObject({ status: 'denied' });
  });

  it('matches bank deposits to remittances by trace number, then by a unique amount, and leaves the rest for a person', async () => {
    const dep = await import('../../src/modules/billing/deposits.js');
    const a = await sentClaim(); const b = await sentClaim();
    const ra = await inbound.importEdi(ctx, remit('EFTDEPOSIT-A1', 75, [`CLP*${a.number}*1*75*75*0*MC*PCN-DA*11*1~`, 'SVC*HC:G9008:U1*75*75**3~', 'DTM*472*20261103~', `REF*6R*${a.lineNumber}~`]));
    const rb = await inbound.importEdi(ctx, remit('EFTDEPOSIT-B2', 75, [`CLP*${b.number}*1*75*75*0*MC*PCN-DB*11*1~`, 'SVC*HC:G9008:U1*75*75**3~', 'DTM*472*20261103~', `REF*6R*${b.lineNumber}~`]));
    const csv = ['Date,Description,Amount,Reference', '12/19/2026,"ACH CREDIT ZZTEST HEALTH PLAN TRN EFTDEPOSIT-A1",75.00,', '12/19/2026,"ACH CREDIT UNKNOWN",75.00,', '12/20/2026,"Card purchase",-12.00,'].join('\n');
    const lines = dep.parseBankCsv(csv);
    expect(lines).toHaveLength(2);
    const result = await dep.importBankLines(ctx, lines, 'Bank file test.csv');
    expect(result).toMatchObject({ added: 2, matched: 1 });
    expect((await read('remittance', ra.summary.remittances[0].remittanceId)).status).toBe('reconciled');
    const waiting = result.deposits.find((d) => d.status === 'unmatched')!;
    await dep.matchDeposit(ctx, waiting.id, { remittanceId: rb.summary.remittances[0].remittanceId });
    expect((await read('remittance', rb.summary.remittances[0].remittanceId)).status).toBe('reconciled');
    expect((await dep.importBankLines(ctx, lines, 'again'))).toMatchObject({ added: 0, skipped: 2 });
    await dep.unmatchDeposit(ctx, waiting.id);
    expect((await read('remittance', rb.summary.remittances[0].remittanceId))).toMatchObject({ status: 'posted', deposit_amount: null });
  });

  it('saves a charge entered by hand without a charge batch, and keeps the batches already made', async () => {
    const m = await member(); const batch = await lines.openChargeBatch(ctx);
    const one = await lines.createCharge(ctx, { member_id: m.member.id, service_date: '2026-11-12', service_code: 'G9008', modifiers: ['U1'], minutes: 30, rendering_user_id: clinicianId, diagnoses: ['Z59.00'] });
    expect(one.charge_batch_id ?? null).toBeNull();
    await engine.updateRecord(ctx, 'service_line', String(one.id), { charge_batch_id: batch.id, [SYSTEM]: true }, { system: true });
    const counted = await lines.recountChargeBatch(ctx, String(batch.id));
    expect(counted).toMatchObject({ charge_count: 1, charge_total: n2(one.charge) });
    await expect(lines.closeChargeBatch(ctx, String(batch.id), { controlCount: 2, controlTotal: 0 })).rejects.toThrow('doesn\'t match');
    expect(await lines.closeChargeBatch(ctx, String(batch.id), { controlCount: 1, controlTotal: n2(one.charge) })).toMatchObject({ matches: true, batch: { status: 'closed' } });
    expect((await lines.reopenChargeBatch(ctx, String(batch.id), 'Found one more form')).status).toBe('open');
  });

  it('tags claims, marks them worked, splits a draft by date and combines same-day lines', async () => {
    const m = await member();
    const a = (await signedNote(m.member.id, { service_date: '2026-11-03' })).line!;
    const b = (await signedNote(m.member.id, { service_date: '2026-11-03', start_time: '13:00', end_time: '13:38' })).line!;
    const c = (await signedNote(m.member.id, { service_date: '2026-11-05' })).line!;
    for (const l of [a, b]) await lines.overrideCheck(approver, l.id, 'possible_duplicate', 'Two separate visits that day');
    const draft = (await claims.buildClaims(ctx, { lineIds: [a.id, b.id, c.id] })).claims[0]!;
    expect(draft.line_count).toBe(3);
    await claims.tagClaims(ctx, [draft.id], ['needs_review', 'high_dollar'], []);
    await claims.tagClaims(ctx, [draft.id], [], ['high_dollar']);
    expect((await read('claim', draft.id)).tags).toEqual(['needs_review']);
    expect((await claims.markWorked(ctx, [draft.id], true))[0]).toMatchObject({ worked: true, worked_by: ctx.user.id });
    const split = await claims.splitClaim(ctx, draft.id, { by: 'date' });
    expect(split.claims).toHaveLength(2);
    expect(split.claims[0]).toMatchObject({ line_count: 2 });
    expect(split.claims[1]).toMatchObject({ line_count: 1, status: 'draft' });
    expect((await read('service_line', c.id)).claim_id).toBe(split.claims[1]!.id);
    const combined = await claims.combineLines(ctx, draft.id);
    expect(combined).toMatchObject({ combined: 1, claim: { line_count: 1 } });
    expect(await read('service_line', a.id)).toMatchObject({ units: 6, claim_id: draft.id });
    expect(await read('service_line', b.id)).toMatchObject({ status: 'non_billable', claim_id: null });
    await expect(claims.splitClaim(ctx, draft.id, { by: 'date' })).rejects.toThrow('one line');
  });

  it('starts eligibility checks for everyone with unbilled charges, one batch per service month', async () => {
    const elig = await import('../../src/modules/billing/eligibility-batch.js');
    const m = await member();
    await signedNote(m.member.id, { service_date: '2026-10-07' });
    await signedNote(m.member.id, { service_date: '2026-11-21' });
    const r = await elig.startUnbilledEligibility(ctx, { from: '2026-10-01', to: '2026-11-30' });
    expect(r.members).toBeGreaterThan(0);
    expect(r.batches.map((b) => String(b.title)).some((t) => t.includes('2026-10'))).toBe(true);
    expect(r.batches.map((b) => String(b.title)).some((t) => t.includes('2026-11'))).toBe(true);
    await expect(elig.startUnbilledEligibility(ctx, { from: '2020-01-01', to: '2020-01-31' })).rejects.toThrow('No unbilled charges');
  });

  it('keeps a test file as a test: the claim stays approved and goes out later in a production file', async () => {
    const store = await import('../../src/modules/billing/store.js');
    const m = await member();
    const { line } = await signedNote(m.member.id);
    const claim = (await claims.buildClaims(ctx, { lineIds: [line!.id] })).claims[0]!;
    await claims.approveClaim(approver, claim.id, { acknowledgeWarnings: true, reason: 'ZZTEST: warnings checked against the note' });
    await store.saveBillingSettings(approver, { edi: { usageIndicator: 'T' } } as never);
    ctx.agency.settings = approver.agency.settings;
    try {
      const testBatch = await claims.createBatch(approver, { claimIds: [claim.id] });
      expect(String(testBatch.file_content)).toContain('*T*:~');
      const sent = await claims.transmitBatch(approver, testBatch.id);
      expect(sent.batch.status).toBe('test_sent');
      expect(await read('claim', claim.id)).toMatchObject({ status: 'approved', batch_id: null, submitted_at: null });
      const [sub] = await sql(`select status from o_claim_submission where batch_record_id = $1`, [testBatch.id]);
      expect(sub!.status).toBe('test');
    } finally {
      await store.saveBillingSettings(approver, { edi: { usageIndicator: 'P' } } as never);
      ctx.agency.settings = approver.agency.settings;
    }
    const prod = await claims.createBatch(approver, { claimIds: [claim.id] });
    expect(String(prod.file_content)).toContain('*P*:~');
    await claims.transmitBatch(approver, prod.id);
    expect((await read('claim', claim.id)).status).toBe('submitted');
  });

  it('review fixes: outreach counts by default, corrected units reprice, file-by dates follow the rule, agreed members are not outreach', async () => {
    const m = await member();
    const attempt = await make('outreach_attempt', { member_id: m.member.id, attempted_at: '2026-11-08T17:30:00Z', method: 'phone', outcome: 'no_answer', staff_id: chwId, place_of_service: '02' });
    expect(attempt.billable).toBe(true);
    expect((await sql(`select id from o_service_line where outreach_attempt_id = $1`, [attempt.id])).length).toBe(1);
    const mass = await make('outreach_attempt', { member_id: m.member.id, attempted_at: '2026-11-08T18:30:00Z', method: 'mass', outcome: 'no_answer', staff_id: chwId });
    expect(await sql(`select id from o_service_line where outreach_attempt_id = $1`, [mass.id])).toEqual([]);

    // Units corrected on a draft claim: the charge and expected payment follow the rate (25 per unit here).
    const { line } = await signedNote(m.member.id, { service_date: '2026-11-09' });
    expect(line).toMatchObject({ units: 3, charge: 75 });
    const draft = (await claims.buildClaims(ctx, { lineIds: [line!.id] })).claims[0]!;
    const fixed = await claims.correctLine(ctx, line!.id, { units: 1 }, 'One unit, not three');
    expect(fixed).toMatchObject({ units: 1, charge: 25, expected: 25 });
    expect(await read('claim', draft.id)).toMatchObject({ total_charge: 25 });

    // A contract's filing rule changes: stored file-by dates on unpaid charges and their claims follow.
    await engine.updateRecord(ctx, 'payer_contract', contract.id, { filing_months: 12, [SYSTEM]: true }, { system: true });
    expect(await read('service_line', line!.id)).toMatchObject({ filing_deadline: '2027-11-30' });
    expect(await read('claim', draft.id)).toMatchObject({ filing_deadline: '2027-11-30' });
    await engine.updateRecord(ctx, 'payer_contract', contract.id, { filing_months: 6, [SYSTEM]: true }, { system: true });

    // A care-coordination note on an episode the member accepted is a service, not outreach, even before the stage moves.
    const ep = await make('episode', { member_id: m.member.id, program_id: program.id, payer_id: payer.id, stage: 'outreach', engagement_status: 'accepted', engagement_status_date: '2026-11-01' });
    const service = await signedNote(m.member.id, { episode_id: ep.id, service_date: '2026-11-10' });
    expect(service.line).toMatchObject({ is_outreach: false, service_code: 'G9008', modifier_1: 'U1' });
  });

  it('changes a rate only through a change request with a source, approved by a second person, by date of service', async () => {
    const changes = await import('../../src/modules/billing/changes.js');
    await expect(engine.updateRecord(ctx, 'rate', rateIds['G9008 U1']!, { amount: 30 })).rejects.toThrow('second person');
    await expect(changes.requestChange(ctx, { object: 'rate', recordId: rateIds['G9008 U1']!, action: 'update', values: { amount: 30 } })).rejects.toThrow('source document');
    const change = await changes.requestChange(ctx, { object: 'rate', recordId: rateIds['G9008 U1']!, action: 'update', values: { amount: 30 }, effectiveDate: '2027-01-01', sourceReference: 'ZZTEST amendment 1, page 2' });
    expect(change).toMatchObject({ status: 'pending', effective_date: '2027-01-01' });
    await expect(changes.approveChange(ctx, change.id)).rejects.toThrow(/someone else/i);
    const applied = await changes.approveChange(approver, change.id, 'Matches the amendment');
    expect(applied).toMatchObject({ status: 'applied', decided_by: approver.user.id });
    expect(await read('rate', rateIds['G9008 U1']!)).toMatchObject({ amount: 25, effective_to: '2026-12-31' });
    const [next] = await sql(`select amount::float, effective_from::text from o_rate where id = $1`, [applied.applied_record_id]);
    expect(next).toEqual({ amount: 30, effective_from: '2027-01-01' });
  });

  it('writes off a balance only after a second person approves', async () => {
    const s = await sentClaim();
    await inbound.importEdi(ctx, remit('EFT-WO', 0, [`CLP*${s.number}*4*75*0*0*MC*PCN-W*11*1~`, 'SVC*HC:G9008:U1*75*0**3~', 'DTM*472*20261103~', 'CAS*CO*29*75~', `REF*6R*${s.lineNumber}~`]));
    expect((await sql(`select root_cause from o_work_item where claim_id = $1`, [s.claimId]))[0]!.root_cause).toBe('timely_filing');
    await expect(posting.requestWriteOff(ctx, { claimId: s.claimId, amount: 500, reason: 'timely_filing' })).rejects.toThrow('no more than the balance');
    const [request] = await posting.requestWriteOff(ctx, { claimId: s.claimId, reason: 'timely_filing', notes: 'No proof of timely submission' });
    expect(request).toMatchObject({ type: 'write_off', status: 'pending_approval', amount: 75, requested_by: ctx.user.id, write_off_reason: 'timely_filing' });
    expect((await read('service_line', s.lineId)).balance).toBe(75);
    await expect(posting.decideWriteOff(ctx, request!.id, true)).rejects.toThrow(/than the requester must approve|someone else must approve/);
    expect(await posting.decideWriteOff(approver, request!.id, true)).toMatchObject({ status: 'posted', approved_by: approver.user.id });
    expect(await read('service_line', s.lineId)).toMatchObject({ status: 'written_off', written_off: 75, balance: 0 });
    expect(await read('claim', s.claimId)).toMatchObject({ status: 'closed', written_off: 75, balance: 0 });
    expect((await sql(`select status from o_work_item where claim_id = $1`, [s.claimId]))[0]!.status).toBe('written_off');
    await expect(engine.updateRecord(ctx, 'billing_transaction', request!.id, { amount: 1 }, { system: true })).rejects.toThrow('Ledger entries cannot be changed');
  });

  it('works a denial to an outcome: last days from the contract, dated disputes and appeals, and a close the ledger supports', async () => {
    const cal = await import('../../src/modules/workflow/calendar.js');
    const { today } = await import('../../src/modules/billing/store.js');
    const now = today(ctx);
    // The contract's own rules; nothing is assumed where it has none.
    await engine.updateRecord(ctx, 'payer_contract', contract.id, { dispute_months: 6, appeal_days: 90, dispute_ack_business_days: 15, dispute_decision_business_days: 45, expected_payment_days: 30, [SYSTEM]: true }, { system: true });
    const play = await make('denial_playbook', { reason_code: 'co-197', payer_id: payer.id, category: 'authorization', action: 'ZZTEST: check the authorization number against the plan’s notice, then send a corrected claim.' });
    expect(play.reason_code).toBe('197');
    const s = await sentClaim();
    await inbound.importEdi(ctx, remit('EFT-DN1', 0, [`CLP*${s.number}*4*75*0*0*MC*PCN-D1*11*1~`, 'SVC*HC:G9008:U1*75*0**3~', 'DTM*472*20261103~', 'CAS*CO*197*75~', `REF*6R*${s.lineNumber}~`]));
    const [found] = await sql(`select id, to_char(notice_on, 'YYYY-MM-DD') as received, to_char(deadline, 'YYYY-MM-DD') as deadline, deadline_basis, suggestion, root_cause from o_work_item where claim_id = $1`, [s.claimId]);
    expect(found).toMatchObject({ root_cause: 'authorization', deadline: cal.addCalendarDays(found!.received, 30) });
    expect(found!.suggestion).toContain('ZZTEST: check the authorization number');
    expect(found!.deadline_basis).toContain('Send a corrected claim');
    const itemId = found!.id as string;
    let v = await denials.view(ctx, itemId);
    expect(v.ways.map((w) => [w.key, w.deadline])).toEqual([['correct', cal.addCalendarDays(found!.received, 30)], ['dispute', cal.addMonths(found!.received, 6)], ['appeal', cal.addCalendarDays(found!.received, 90)]]);
    expect(v.playbook[0]).toMatchObject({ code: '197', payerSpecific: true });
    expect(v).toMatchObject({ balance: 75, paid: 0 });
    // It cannot be closed as something the ledger does not show.
    await expect(denials.close(ctx, itemId, { outcome: 'paid', cause: 'authorization_number' })).rejects.toThrow('still owed');
    await expect(denials.close(ctx, itemId, { outcome: 'upheld_written_off', cause: 'authorization_number' })).rejects.toThrow('No approved write-off');
    await expect(engine.updateRecord(ctx, 'work_item', itemId, { status: 'resolved' })).rejects.toThrow('Close with an outcome');
    // A dispute is sent: the payer's acknowledgment and decision are due in business days.
    await expect(denials.recordStep(ctx, itemId, { kind: 'dispute', sentOn: cal.addCalendarDays(now, 1) })).rejects.toThrow('future');
    const sent = await denials.recordStep(ctx, itemId, { kind: 'dispute', sentOn: now, method: 'Provider portal', reference: 'ZZ-DSP-1' });
    const { calendar } = await (await import('../../src/modules/workflow/store.js')).agencySetup(ctx.agency.id);
    expect(sent.step).toMatchObject({ kind: 'dispute', level: 1, sent_late: false, ack_due: cal.addBusinessDays(now, 15, calendar), decision_due: cal.addBusinessDays(now, 45, calendar) });
    expect(sent.item).toMatchObject({ status: 'appealed', appeal_reference: 'ZZ-DSP-1', deadline: null });
    await expect(denials.recordStep(ctx, itemId, { kind: 'appeal', sentOn: now })).rejects.toThrow('hasn\'t decided the previous');
    await expect(denials.close(ctx, itemId, { outcome: 'paid', cause: 'other' })).rejects.toThrow('still waiting for the payer');
    expect(await denials.recordAcknowledgment(ctx, sent.step.id, now)).toMatchObject({ acknowledged_on: now });
    // Upheld: the last day to appeal counts from that decision.
    await expect(denials.recordDecision(ctx, sent.step.id, { decision: 'overturned_part', on: now })).rejects.toThrow('amount the payer agreed to pay');
    const upheld = await denials.recordDecision(ctx, sent.step.id, { decision: 'upheld', on: now, note: 'ZZTEST letter of the 22nd' });
    expect(String(upheld.item.deadline).slice(0, 10)).toBe(cal.addCalendarDays(now, 90));
    expect(upheld.item).toMatchObject({ status: 'working' });
    // An appeal overturns part of it. That is a promise to pay, not a payment: the item stays open.
    const appeal = await denials.recordStep(ctx, itemId, { kind: 'appeal', sentOn: now, reference: 'ZZ-APL-1' });
    expect(appeal.step.level).toBe(1);
    await expect(denials.recordDecision(ctx, appeal.step.id, { decision: 'overturned_part', on: now, amount: 500 })).rejects.toThrow('cannot be more than the amount at stake');
    const won = await denials.recordDecision(ctx, appeal.step.id, { decision: 'overturned_part', on: now, amount: 50 });
    expect(won.item).toMatchObject({ status: 'working', overturned: 50, deadline: null });
    expect(String(won.item.follow_up_on).slice(0, 10)).toBe(cal.addCalendarDays(now, 30));
    await expect(denials.close(ctx, itemId, { outcome: 'partially_paid', cause: 'authorization_number' })).rejects.toThrow('No payment is posted');
    // The note's author is asked for an amendment; billing changes no note.
    await expect(denials.askForAmendment(ctx, itemId, 'short')).rejects.toThrow('Describe what the note’s author needs to change');
    const asked = await denials.askForAmendment(ctx, itemId, 'ZZTEST: the place of service on the note should be the member’s home.');
    expect(asked.task).toMatchObject({ assignee_id: clinicianId, priority: 'high', source: 'billing_follow_up' });
    expect(String(asked.task.subject)).toContain('Add an amendment to note');
    // The rest is written off with a second person's approval, and the item closes itself as upheld.
    await expect(posting.requestWriteOff(ctx, { claimId: s.claimId, reason: 'denial_upheld' })).rejects.toThrow('Enter the reason for writing off');
    const [wo] = await posting.requestWriteOff(ctx, { claimId: s.claimId, reason: 'denial_upheld', notes: 'ZZTEST upheld at appeal' });
    await posting.decideWriteOff(approver, wo!.id, true);
    expect(await read('work_item', itemId)).toMatchObject({ status: 'written_off', outcome_code: 'upheld_written_off', close_cause: 'authorization_missing' });
    // Undone only by a reversing entry: both stay in the ledger, the balance comes back and the item opens again.
    await expect(posting.reverseWriteOff(approver, wo!.id, 'no')).rejects.toThrow('Reason is required');
    const back = await posting.reverseWriteOff(approver, wo!.id, 'ZZTEST the plan reprocessed the claim');
    expect(back).toMatchObject({ type: 'write_off', amount: -75, reverses_id: wo!.id });
    await expect(posting.reverseWriteOff(approver, wo!.id, 'ZZTEST again')).rejects.toThrow('already reversed');
    expect(await read('service_line', s.lineId)).toMatchObject({ balance: 75, written_off: 0 });
    expect(await read('work_item', itemId)).toMatchObject({ status: 'working', outcome_code: null, close_cause: null });
    // Withdrawn needs its reason; then it can be reopened with one.
    await expect(denials.close(ctx, itemId, { outcome: 'withdrawn', cause: 'authorization_number' })).rejects.toThrow('Reason is required');
    await expect(denials.close(ctx, itemId, { outcome: 'withdrawn', reason: 'ZZTEST the claim is being voided' })).rejects.toThrow('Choose the root cause');
    expect(await denials.close(ctx, itemId, { outcome: 'withdrawn', cause: 'authorization_number', reason: 'ZZTEST the claim is being voided' })).toMatchObject({ status: 'resolved', outcome_code: 'withdrawn', close_cause: 'authorization_number' });
    expect(await denials.reopen(ctx, itemId, 'ZZTEST closed by mistake')).toMatchObject({ status: 'working', outcome_code: null });
    v = await denials.view(ctx, itemId);
    expect(v.steps.map((x) => [x.kind, x.decision])).toEqual([['dispute', 'upheld'], ['appeal', 'overturned_part']]);
  });

  it('warns before a last day, when a payer is late and daily for an overpayment; an overpayment returns only with an approved notice and proof', async () => {
    const cal = await import('../../src/modules/workflow/calendar.js');
    const { today } = await import('../../src/modules/billing/store.js');
    const now = today(ctx);
    const s = await sentClaim();
    await inbound.importEdi(ctx, remit('EFT-DN2', 0, [`CLP*${s.number}*4*75*0*0*MC*PCN-D2*11*1~`, 'SVC*HC:G9008:U1*75*0**3~', 'DTM*472*20261103~', 'CAS*CO*16*75~', `REF*6R*${s.lineNumber}~`]));
    const [item] = await sql(`select id, number, assignee_id from o_work_item where claim_id = $1`, [s.claimId]);
    await sql(`update o_work_item set deadline = $2::date + 10, deadline_alert_stage = 0 where id = $1`, [item!.id, now]);
    await sql(`update o_work_item set deadline_alert_stage = 9 where agency_id = $1 and id <> $2`, [ctx.agency.id, item!.id]);
    const count = async (title: string) => (await sql(`select count(*)::int as n from notification where agency_id = $1 and title like $2`, [ctx.agency.id, `%${title}%`]))[0]!.n as number;
    expect((await denials.runAlerts(ctx)).deadlines).toBe(1);
    expect(await count(`Follow-up ${item!.number}: 10 days left to act`)).toBeGreaterThanOrEqual(1);
    expect((await denials.runAlerts(ctx)).deadlines).toBe(0);
    await sql(`update o_work_item set deadline = $2::date + 2 where id = $1`, [item!.id, now]);
    expect((await denials.runAlerts(ctx)).deadlines).toBe(1);
    await sql(`update o_work_item set deadline = $2::date - 1 where id = $1`, [item!.id, now]);
    expect((await denials.runAlerts(ctx)).deadlines).toBe(1);
    expect(await count(`Follow-up ${item!.number}: the last day to act has passed`)).toBeGreaterThanOrEqual(1);
    expect((await denials.runAlerts(ctx)).deadlines).toBe(0);
    // A payer that is later than the contract's day count: the owner is told once.
    const step = await denials.recordStep(ctx, item!.id, { kind: 'dispute', sentOn: cal.addCalendarDays(now, -100) });
    expect(step.step.decision_due! < now).toBe(true);
    expect((await denials.runAlerts(ctx)).payerLate).toBe(1);
    expect((await denials.runAlerts(ctx)).payerLate).toBe(0);
    // An overpayment close to its return date: a reminder each day, not twice in a day.
    const ovp = await make('overpayment_case', { amount: 25, recouped: 10, claim_id: s.claimId, service_line_id: s.lineId, payer_id: payer.id, status: 'confirmed', assignee_id: ctx.user.id, identified_on: cal.addCalendarDays(now, -55) });
    expect((await denials.runAlerts(ctx)).overpayments).toBeGreaterThanOrEqual(1);
    expect((await denials.runAlerts(ctx)).overpayments).toBe(0);
    await sql(`update o_overpayment_case set last_alert_on = $2::date - 1 where id = $1`, [ovp.id, now]);
    expect((await denials.runAlerts(ctx)).overpayments).toBe(1);
    // The notice must be complete and approved, and a second person approves the return, before the money is recorded as back.
    await denials.saveNoticeChecklist(ctx, ovp.id, ['claim_number', 'service_date', 'not_a_real_item']);
    await expect(denials.approveNotice(approver, ovp.id)).rejects.toThrow('The notice is not complete');
    await denials.saveNoticeChecklist(ctx, ovp.id, denials.NOTICE_ITEMS.map((i) => i.key));
    await expect(denials.approveNotice(approver, ovp.id)).rejects.toThrow('Write the reason');
    await engine.updateRecord(ctx, 'overpayment_case', ovp.id, { reason_sent: 'ZZTEST the plan paid this service twice.' });
    await expect(denials.recordReturn(ctx, ovp.id, { method: 'Check', on: now, proof: 'ZZTEST check 2002' })).rejects.toThrow('notice to the payer has not been approved');
    expect(await denials.approveNotice(approver, ovp.id)).toMatchObject({ notice_approved_by: approver.user.id });
    await expect(denials.recordReturn(ctx, ovp.id, { method: 'Check', on: now, proof: 'ZZTEST check 2002' })).rejects.toThrow('second person to approve returning');
    await posting.approveOverpaymentReturn(approver, ovp.id);
    expect(await denials.recordReturn(ctx, ovp.id, { method: 'Check', on: now, proof: 'ZZTEST check 2002' })).toMatchObject({ status: 'repaid', proof: 'ZZTEST check 2002' });
    const [entry] = await sql(`select type, amount::float as amount, status from o_billing_transaction where service_line_id = $1 and type = 'refund' and reference = 'ZZTEST check 2002'`, [s.lineId]);
    // The payer had taken 10 back already, so only the rest is sent.
    expect(entry).toMatchObject({ type: 'refund', amount: -15, status: 'posted' });
    // Changing the checklist after approval takes the approval away (on a case still open).
    const other = await make('overpayment_case', { amount: 5, claim_id: s.claimId, payer_id: payer.id, status: 'open', reason_sent: 'ZZTEST', notice_checklist: denials.NOTICE_ITEMS.map((i) => i.key) });
    await denials.approveNotice(approver, other.id);
    expect(await denials.saveNoticeChecklist(ctx, other.id, ['claim_number'])).toMatchObject({ notice_approved_by: null });
  });

  it('rebills many claims in one action, each row on its own: corrected, fixed after rejection, void, and a row that cannot be done', async () => {
    const a = await sentClaim(); const b = await sentClaim(); const c = await sentClaim();
    // The payer's number for the first claim comes from its remittance; the second has none yet.
    await sql(`update o_claim set payer_claim_number = 'PCN-RB-A' where id = $1`, [a.claimId]);
    const results = await claims.rebillMany(approver, [
      { claimId: a.claimId, type: 'corrected', sendBy: 'paper' },
      { claimId: b.claimId, type: 'corrected' },
      { claimId: b.claimId, type: 'resend' },
      { claimId: c.claimId, type: 'void', payerClaimNumber: 'PCN-RB-C' },
    ], 'ZZTEST: the place of service was wrong on these');
    expect(results.map((r) => r.ok)).toEqual([true, false, false, true]);
    expect(results[1]!.message).toContain('Enter the payer’s claim number');
    expect(results[2]!.message).toContain('Only an approved claim that has not been sent, or a rejected claim');
    const replacement = await read('claim', results[0]!.newClaimId);
    expect(replacement).toMatchObject({ frequency: '7', original_claim_id: a.claimId, status: 'draft', send_by: 'paper' });
    expect(await read('claim', a.claimId)).toMatchObject({ status: 'superseded' });
    expect(await read('claim', b.claimId)).toMatchObject({ status: 'submitted' });
    expect(await read('claim', c.claimId)).toMatchObject({ payer_claim_number: 'PCN-RB-C' });
    expect(await read('claim', results[3]!.newClaimId)).toMatchObject({ frequency: '8', original_claim_id: c.claimId });
  });

  it('needs two people for refunds and overpayment returns, and for turning on the single-person exception', async () => {
    const changes = await import('../../src/modules/billing/changes.js');
    const s = await sentClaim();
    // Returning an overpayment: approved by one person, recorded as returned by another.
    const ovp = await make('overpayment_case', { amount: 25, claim_id: s.claimId, payer_id: payer.id, status: 'confirmed', assignee_id: ctx.user.id });
    await expect(engine.updateRecord(ctx, 'overpayment_case', ovp.id, { status: 'repaid' })).rejects.toThrow('second person to approve');
    await expect(posting.approveOverpaymentReturn(ctx, ovp.id)).rejects.toThrow(/than the requester must approve|someone else must approve/);
    await posting.approveOverpaymentReturn(approver, ovp.id);
    await expect(engine.updateRecord(approver, 'overpayment_case', ovp.id, { status: 'repaid' })).rejects.toThrow('someone else must record');
    await expect(engine.updateRecord(ctx, 'overpayment_case', ovp.id, { status: 'repaid', returned_on: '2026-12-02' })).rejects.toThrow('the reason given to the payer, how it was returned, proof of the return');
    expect(await engine.updateRecord(ctx, 'overpayment_case', ovp.id, { status: 'repaid', returned_on: '2026-12-02', reason_sent: 'ZZTEST paid twice', return_method: 'Check', proof: 'ZZTEST check 1001' })).toMatchObject({ status: 'repaid', approved_by: approver.user.id });
    // The single-person exception needs two people to turn on; once on, one person may decide their own request.
    await changes.requestSinglePersonException(ctx, 'ZZTEST: one biller on staff until March');
    await expect(changes.approveSinglePersonException(ctx)).rejects.toThrow(/than the requester must approve|someone else must approve/);
    expect((await changes.approveSinglePersonException(approver)).singlePersonException).toMatchObject({ status: 'on', requestedBy: ctx.user.id, approvedBy: approver.user.id });
    try {
      const [own] = await posting.requestWriteOff(ctx, { claimId: s.claimId, amount: 1, reason: 'small_balance', notes: 'ZZTEST below the cost of collecting' });
      expect(await posting.decideWriteOff(ctx, own!.id, false, 'ZZTEST not needed')).toMatchObject({ status: 'rejected' });
    } finally {
      expect((await changes.turnOffSinglePersonException(ctx)).singlePersonException.status).toBe('off');
    }
  });

  it('builds the claim to the next payer with the first payer’s decision', async () => {
    const s = await sentClaim();
    await make('coverage', { member_id: s.member.id, payer_id: payer2.id, member_number_text: 'ZZ2-0001', effective_date: '2026-01-01', rank: 2, status: 'active' });
    await inbound.importEdi(ctx, remit('EFT-COB', 50, [`CLP*${s.number}*1*75*50*15*MC*PCN-C*11*1~`, 'SVC*HC:G9008:U1*75*50**3~', 'DTM*472*20261103~', 'CAS*CO*45*10~', 'CAS*PR*2*15~', `REF*6R*${s.lineNumber}~`]));
    expect(await read('service_line', s.lineId)).toMatchObject({ paid: 50, adjusted: 10, patient_responsibility: 15, balance: 15 });
    const [secondary] = await sql(`select id from o_claim where primary_claim_id = $1`, [s.claimId]);
    expect(secondary).toBeTruthy();
    const claim = await read('claim', secondary!.id);
    expect(claim).toMatchObject({ status: 'draft', payer_id: payer2.id, payer_rank: 2, total_charge: 75, balance: 15 });
    const preview = await claims.preview837(ctx, claim.id);
    expect(preview.errors).toEqual([]);
    expect(preview.text).toContain('SBR*S*18*******CI~');
    expect(preview.text).toContain('SBR*P*18*******MC~');
    expect(preview.text).toContain('AMT*D*50~');
    expect(preview.text).toContain('NM1*PR*2*ZZTEST HEALTH PLAN*****PI*95386~');
    expect(preview.text).toContain('SVD*95386*50*HC:G9008:U1**3~\nCAS*CO*45*10~\nCAS*PR*2*15~\nDTP*573*D8*20261218~');
    expect(await claims.createSecondaryClaim(ctx, s.claimId)).toMatchObject({ id: claim.id });
    // The other plan left 15 to the member, who has Medi-Cal: it is shown as not billable and is no balance.
    const account = await (await import('../../src/modules/billing/member-billing.js')).memberAccount(ctx, s.member.id);
    expect(account).toMatchObject({ balance: 0, owes: 0 }); expect(account.not_billable).toMatchObject([{ amount: 15 }]);
  });

  it('holds a charge that passes the plan’s limit per day, week, month or amount, or is for another provider', async () => {
    const m = await member(); const id = m.authorization!.id; const set = (v: Record<string, unknown>) => engine.updateRecord(ctx, 'authorization', id, { max_per_day: null, max_per_week: null, max_per_month: null, amount_authorized: null, approved_provider: null, ...v }, { system: true });
    const first = (await signedNote(m.member.id, { service_date: '2026-11-03' })).line!; const second = (await signedNote(m.member.id, { service_date: '2026-11-05' })).line!; expect([first.status, second.status, second.units]).toEqual(['ready', 'ready', 3]);
    const check = async () => { const l = await lines.recheckLine(ctx, second.id); return [l.status, ...findings(l)]; };
    await set({ max_per_day: 2 }); expect(await check()).toEqual(['held', 'authorization_limit_day']); await set({ max_per_day: 3 }); expect(await check()).toEqual(['ready']);
    await set({ max_per_week: 5 }); expect(await check()).toEqual(['held', 'authorization_limit_week']); expect(String((await read('service_line', second.id)).hold_detail)).toContain('allows 5 units per week. Other charges in that week use 3 and this one needs 3'); expect((await read('authorization', id)).units_used).toBe(3);
    await set({ max_per_month: 5 }); expect(await check()).toEqual(['held', 'authorization_limit_month']); await set({ amount_authorized: 100 }); expect(await check()).toEqual(['held', 'authorization_limit_amount']);
    await set({ approved_provider: 'NPI 1999999984' }); expect(await check()).toEqual(['held', 'authorization_other_provider']); await set({ approved_provider: 'ZZTEST Someone Else' }); expect(await check()).toEqual(['ready']); await set({}); expect(await check()).toEqual(['ready']); expect((await read('authorization', id)).units_used).toBe(6);
  });

  it('makes a production file only when nothing says test', async () => {
    const [p] = await sql(`select * from o_payer where agency_id = $1 limit 1`, [ctx.agency.id]); expect(await claims.fileUsage(ctx, null)).toBe('T'); expect(await claims.fileUsage(ctx, { ...p!, edi_test_mode: true } as any)).toBe('T');
  });

  it('builds the claim to a third payer with both decisions before it', async () => {
    const s = await sentClaim(); const third = await make('payer', { name: 'ZZTEST Third Plan', payer_id: 'ZZ333', type: 'commercial', status: 'active' });
    await make('coverage', { member_id: s.member.id, payer_id: payer2.id, member_number_text: 'ZZ2-0003', effective_date: '2026-01-01', rank: 2, status: 'active' }); await make('coverage', { member_id: s.member.id, payer_id: third.id, member_number_text: 'ZZ3-0003', effective_date: '2026-01-01', rank: 3, status: 'active' });
    await inbound.importEdi(ctx, remit('EFT-COB3', 50, [`CLP*${s.number}*1*75*50*15*MC*PCN-C3*11*1~`, 'SVC*HC:G9008:U1*75*50**3~', 'DTM*472*20261103~', 'CAS*CO*45*10~', 'CAS*PR*2*15~', `REF*6R*${s.lineNumber}~`]));
    const [second] = await sql(`select id from o_claim where primary_claim_id = $1`, [s.claimId]); await expect(claims.createSecondaryClaim(ctx, second!.id)).rejects.toThrow('not decided');
    // The second payer paid 10 of the 15 that were left, on a remittance typed in by hand.
    await sql(`update o_claim set status = 'submitted' where id = $1`, [second!.id]); const paid = await posting.createManualRemittance(ctx, { payerId: payer2.id, paymentDate: '2026-12-10', totalPaid: 10, paymentReference: 'ZZTEST 2', post: true, lines: [{ claimId: second!.id, serviceLineId: s.lineId, paid: 10, adjustments: [{ group: 'PR', reason: '2', amount: 5 }] }] } as never); await posting.postRemittance(ctx, (paid as any).remittance?.id ?? (paid as any).id).catch(() => undefined);
    const last = (await sql(`select id from o_claim where primary_claim_id = $1`, [second!.id]))[0] ?? (await claims.createSecondaryClaim(ctx, second!.id))!; const text = (await claims.preview837(ctx, last.id)).text;
    expect(await read('claim', last.id)).toMatchObject({ payer_id: third.id, payer_rank: 3, balance: 5 }); expect(text).toContain('SBR*T*18'); expect(text.indexOf('SBR*P*18')).toBeLessThan(text.indexOf('SBR*S*18')); expect(text).toContain('SVD*95386*50*'); expect(text).toMatch(/SVD\*[^*]+\*10\*/);
  });

  it('holds payer money that is on no charge, applies it, moves it, and refunds it with a second person', async () => {
    await import('../../src/modules/billing/payer-credit.js'); const { runAction } = await import('../../src/platform/actions.js'); const act = (who: any, name: string, input: unknown) => runAction(who, name, input) as Promise<any>;
    const s = await sentClaim(); const held = await act(ctx, 'hold_payer_money', { payer_id: payer.id, amount: 100, received_on: '2026-12-01', kind: 'unidentified', reference: 'ZZTEST 900', comment: 'ZZTEST check without a claim number' }); expect(held.number).toMatch(/^CR-\d{6}$/);
    await expect(act(ctx, 'apply_payer_credit', { credit_id: held.id, charge_id: s.lineId, amount: 500, reason: 'ZZTEST too much' })).rejects.toThrow(/balance of this charge/); expect(await act(ctx, 'apply_payer_credit', { credit_id: held.id, charge_id: s.lineId, amount: 40, reason: 'ZZTEST the payer named the member' })).toEqual({ left: 60 }); expect(await read('service_line', s.lineId)).toMatchObject({ paid: 40, balance: 35 });
    const moved = await act(ctx, 'transfer_payer_credit', { credit_id: held.id, to_payer_id: payer2.id, amount: 10, reason: 'ZZTEST paid under the wrong name' }); await expect(act(ctx, 'apply_payer_credit', { credit_id: moved.id, charge_id: s.lineId, amount: 5, reason: 'ZZTEST other payer' })).rejects.toThrow(/another payer/);
    const ask = await act(ctx, 'request_payer_refund', { credit_id: held.id, amount: 50, reason: 'ZZTEST paid twice' }); await expect(act(ctx, 'request_payer_refund', { credit_id: held.id, amount: 1, reason: 'ZZTEST nothing left' })).rejects.toThrow(/\$0\.00 is left/); await expect(act(ctx, 'decide_payer_refund', { refund_id: ask.id, approve: true })).rejects.toThrow(/other than the requester/); await expect(act(ctx, 'record_payer_refund', { refund_id: ask.id, method: 'check', sent_on: '2026-12-02', proof: 'ZZTEST 77' })).rejects.toThrow(/not approved/);
    expect(await act(approver, 'decide_payer_refund', { refund_id: ask.id, approve: true })).toEqual({ status: 'approved' }); expect(await act(ctx, 'record_payer_refund', { refund_id: ask.id, method: 'check', sent_on: '2026-12-02', proof: 'ZZTEST 77' })).toEqual({ status: 'sent' }); expect((await act(ctx, 'list_payer_credits', {})).credits.map((c: any) => c.number)).not.toContain(held.number);
    // Part of a payment is taken off again, and the first entry stays.
    await expect(act(ctx, 'post_negative_payment', { claim_id: s.claimId, lines: [{ charge_id: s.lineId, amount: 41 }], reason: 'ZZTEST' })).rejects.toThrow(/paid \$40\.00/); expect(await act(ctx, 'post_negative_payment', { claim_id: s.claimId, lines: [{ charge_id: s.lineId, amount: 15 }], reason: 'ZZTEST the payer asked for it back' })).toEqual({ total: -15 }); expect(await read('service_line', s.lineId)).toMatchObject({ paid: 25, balance: 50 });
    // A Medi-Cal member never receives a balance.
    await expect(act(ctx, 'transfer_charge_balance', { charge_id: s.lineId, to: 'member', reason: 'ZZTEST' })).rejects.toThrow(/Medi-Cal/);
  });

  it('moves a takeback to the charge it belongs to', async () => {
    const { runAction } = await import('../../src/platform/actions.js'); const pay = async (x: any, n: string) => { await inbound.importEdi(ctx, remit(`EFT-TB${n}`, 75, [`CLP*${x.number}*1*75*75**MC*PCN-TB${n}*11*1~`, 'SVC*HC:G9008:U1*75*75**3~', 'DTM*472*20261103~', `REF*6R*${x.lineNumber}~`])); };
    const a = await sentClaim(); const b = await sentClaim(); await pay(a, 'A'); await pay(b, 'B'); await inbound.importEdi(ctx, remit('EFT-TBX', -75, [`CLP*${a.number}*22*-75*-75**MC*PCN-TBA*11*1~`, 'SVC*HC:G9008:U1*-75*-75**3~', 'DTM*472*20261103~', `REF*6R*${a.lineNumber}~`]));
    expect(await read('service_line', a.lineId)).toMatchObject({ paid: 0 }); const [r] = await sql(`select id from o_remittance_line where service_line_id = $1 and paid < 0`, [a.lineId]); const go = (amount: number) => runAction(ctx, 'move_payer_takeback', { remittance_line_id: r!.id, charge_id: b.lineId, amount, reason: 'ZZTEST wrong charge' });
    expect(await go(50)).toEqual({ left: 25 }); expect(await read('service_line', a.lineId)).toMatchObject({ paid: 50 }); expect(await read('service_line', b.lineId)).toMatchObject({ paid: 25 }); await expect(go(26)).rejects.toThrow(/\$25\.00 of this takeback/);
  });

  it('records a remittance typed in by hand, a portal submission and the paper and invoice outputs', async () => {
    const m = await member();
    const { line } = await signedNote(m.member.id);
    const claim = (await claims.buildClaims(ctx, { lineIds: [line!.id] })).claims[0]!;
    await expect(claims.recordManualSubmission(approver, claim.id, { route: 'portal' })).rejects.toThrow('Approve the claim');
    await claims.approveClaim(approver, claim.id, { acknowledgeWarnings: true, reason: 'ZZTEST: warnings checked against the note' });
    // The register's approved route for this payer is electronic, so a portal submission is refused until the route is a portal one.
    await expect(claims.recordManualSubmission(approver, claim.id, { route: 'portal', confirmation: 'ZZTEST 1' })).rejects.toThrow(/doesn’t cover this submission method/);
    await useRoute(payer.id, 'portal');
    await expect(claims.recordManualSubmission(approver, claim.id, { route: 'portal' })).rejects.toThrow('Proof is required');
    // Nothing is paid on a claim that never left.
    await expect(posting.createManualRemittance(ctx, { payerId: payer.id, paymentDate: '2026-12-10', totalPaid: 70, lines: [{ claimId: claim.id, paid: 70 }] })).rejects.toThrow('is not recorded as sent');
    const recorded = await claims.recordManualSubmission(approver, claim.id, { route: 'portal', payerClaimNumber: '2026123400001234', confirmation: 'Portal receipt 77' });
    expect(recorded.claim).toMatchObject({ status: 'submitted', payer_claim_number: '2026123400001234' });
    expect(recorded.submission).toMatchObject({ route: 'portal', status: 'received', transport: 'manual' });
    expect(JSON.parse(String(recorded.submission.file_content)).fields.find((f: any) => f.item === '1a').value).toBe(m.member.cin);
    await expect(claims.recordManualSubmission(approver, claim.id, { route: 'portal' })).rejects.toThrow('already sent');
    await useRoute(payer.id, 'direct_edi');
    const manual = await posting.createManualRemittance(ctx, { payerId: payer.id, paymentDate: '2026-12-10', paymentReference: 'CHECK 1001', paymentMethod: 'check', totalPaid: 70, lines: [{ claimId: claim.id, paid: 70, adjustments: [{ group: 'CO', reason: '45', amount: 5 }] }] });
    expect(manual.problems).toEqual([]);
    expect(manual.remittance).toMatchObject({ source: 'manual', total_paid: 70, posted: 70, unposted: 0, status: 'posted' });
    expect(await read('service_line', line!.id)).toMatchObject({ paid: 70, adjusted: 5, balance: 0, status: 'paid' });
  });

  it('stops postings into a closed month and reopens only with another person', async () => {
    const months = await import('../../src/modules/billing/month-end.js'); const { periodChecklist } = await import('../../src/modules/billing/month-checklist.js');
    for (const i of (await periodChecklist(ctx, '2026-01')).items.filter((x) => !x.done)) await act(ctx, 'accept_month_item', { period: '2026-01', item: i.key, note: 'Nothing was billed in January.' });
    const closed = await months.closePeriod(ctx, '2026-01');
    expect(closed).toMatchObject({ period: '2026-01', status: 'closed', closed_by: ctx.user.id });
    const s = await sentClaim();
    const r = await posting.createManualRemittance(ctx, { payerId: payer.id, paymentDate: '2026-01-15', totalPaid: 75, post: false, lines: [{ claimId: s.claimId, paid: 75 }] });
    await expect(posting.postRemittance(ctx, r.remittance.id, { postingDate: '2026-01-20' })).rejects.toThrow('January 2026 is closed');
    // The general record routes cannot be used to slip past the billing rules.
    await expect(engine.createRecord(ctx, 'billing_transaction', { type: 'payment', amount: 75, posted_on: '2026-12-01', claim_id: s.claimId })).rejects.toThrow('Ledger entries are made by posting');
    await expect(engine.updateRecord(ctx, 'service_line', s.lineId, { status: 'paid' })).rejects.toThrow('Scrubbing sets the charge status');
    await expect(engine.updateRecord(ctx, 'claim', s.claimId, { status: 'closed', __system: true })).rejects.toThrow('Use the claim’s actions');
    await expect(engine.updateRecord(ctx, 'remittance', r.remittance.id, { total_paid: 1 })).rejects.toThrow('can’t be edited directly');
    await expect(months.reopenPeriod(ctx, '2026-01', 'Late remittance')).rejects.toThrow('someone else must reopen');
    expect(await months.reopenPeriod(approver, '2026-01', 'Late remittance')).toMatchObject({ status: 'open' });
  });

  it('route register: an electronic route needs its evidence and a second person, holds no password, and a real file is refused without it', async () => {
    const register = await import('../../src/modules/billing/route-register.js');
    const plan = await make('payer', { name: 'ZZTEST Register Plan', short_name: 'RegPlan', type: 'medi_cal_mcp', status: 'active', payer_id: 'ZZREG', claim_route: 'edi_837p' });
    const all = (await register.listRoutes(ctx)).routes.filter((r: any) => r.payer_id === plan.id);
    // Every kind of transaction has an entry, none approved; claims follow the payer's own setting.
    expect(all.map((r: any) => r.transaction).sort()).toEqual([...register.TRANSACTIONS].sort());
    expect(all.every((r: any) => r.status === 'draft')).toBe(true);
    const out: any = all.find((r: any) => r.transaction === 'claims_out');
    expect(out.route_type).toBe('direct_edi');
    await expect(register.requireRoute(ctx, plan.id, 'claims_out')).rejects.toThrow(/There’s no approved route for RegPlan, Claims out/);
    await expect(register.approveRoute(approver, out.id)).rejects.toThrow(/Enrollment evidence is missing.*agreement.*Test evidence.*identifiers.*Onboarding step not done/s);
    await expect(register.saveRoute(ctx, out.id, { payer_identifiers: 'Submitter ZZ1, password: hunter2' })).rejects.toThrow(/Do not put a password/);
    await register.saveRoute(ctx, out.id, { owner_user_id: ctx.user.id, backup_user_id: approver.user.id, enrollment_evidence: 'ZZTEST letter', agreement_reference: 'ZZTEST TPA', test_evidence: 'ZZTEST test accepted', payer_identifiers: 'Submitter ZZ1' });
    await expect(register.setOnboardingStep(ctx, out.id, { key: 'agreement_signed', done: true })).rejects.toThrow(/where the proof/);
    for (const step of register.ONBOARDING) await register.setOnboardingStep(ctx, out.id, { key: step.key, done: true, on: '2026-02-01', reference: 'ZZTEST file' });
    // The person who prepared the evidence cannot approve it; another person can.
    await expect(register.approveRoute(ctx, out.id)).rejects.toThrow(/someone else must approve it/);
    expect(await register.approveRoute(approver, out.id)).toMatchObject({ status: 'approved' });
    expect((await register.requireRoute(ctx, plan.id, 'claims_out', ['direct_edi', 'clearinghouse'])).id).toBe(out.id);
    await expect(register.requireRoute(ctx, plan.id, 'claims_out', ['portal'])).rejects.toThrow(/doesn’t cover this submission method/);
    // Changing the evidence takes the approval off.
    expect(await register.saveRoute(ctx, out.id, { test_evidence: 'ZZTEST new test' })).toMatchObject({ status: 'draft' });
    // A portal route names people and needs no electronic evidence.
    const status: any = all.find((r: any) => r.transaction === 'claim_status');
    await expect(register.approveRoute(approver, status.id)).rejects.toThrow(/Name the owner.*people who use the payer/s);
    await register.saveRoute(ctx, status.id, { owner_user_id: ctx.user.id, backup_user_id: approver.user.id, portal_users: ['ZZTEST Blake Biller'] });
    expect(await register.approveRoute(ctx, status.id)).toMatchObject({ status: 'approved' });
    // Readiness: the test contract lacks a billing owner and backup, and says so.
    const ready = (await register.billingReadiness(ctx)).contracts.find((c) => c.contract_id === contract.id)!;
    expect(ready.missing.map((m) => m.item)).toContain('Billing owner and backup');
    expect(ready.missing.map((m) => m.item)).not.toContain('Route');
  });

  it('Community Supports: only the contracted service’s codes are offered, spent amounts are required, one unit option a day, no code for Transitional Rent, and a plan’s variation needs its confirmation', async () => {
    const mk = async (name: string) => make('program', { name, code: `CS${serial++}${Date.now() % 10000}`, type: 'cs', status: 'active' });
    const tenancy = await mk('Housing Tenancy and Sustaining Services');
    const deposits = await mk('Housing Deposits');
    const rent = await mk('Transitional Rent');
    const csContract = async (programId: string, rates: Array<[string, string, string, number]>) => {
      const c = await make('payer_contract', { name: `ZZTEST CS contract ${serial++}`, payer_id: payer.id, program_id: programId, billing_provider_id: provider.id, effective_from: '2026-01-01', unit_rule: 'per_15_any', auth_required: false, claim_form: '837p', terms_confirmed: true, filing_rule: 'months_after_service_month', filing_months: 6, claim_grouping: 'member_month', status: 'active' });
      for (const [code, m1, basis, amount] of rates) await make('rate', { contract_id: c.id, service_code: code, modifier_1: m1, payment_basis: basis, amount, effective_from: '2026-01-01', contract_clause: 'Fictional rate for tests' });
      return c;
    };
    await csContract(tenancy.id, [['T2040', 'U6', 'per_unit', 20], ['T2050', 'U6', 'per_diem', 90]]);
    await csContract(deposits.id, [['H0044', 'U2', 'per_unit', 1]]);
    await csContract(rent.id, []);
    // Offered: only the tenancy rows the contract has a rate for (T2041 and T2051 are in the table but not contracted), plus nothing from other services.
    const offered = await lines.codeOptions(ctx, { programId: tenancy.id, date: '2026-11-05' });
    expect(offered.restricted).toBe(true);
    expect(offered.options.map((o) => o.code).sort()).toEqual(['T2040', 'T2050']);
    expect((await lines.codeOptions(ctx, { programId: rent.id, date: '2026-11-05' })).note).toMatch(/published a procedure code for Transitional Rent/);
    expect((await lines.codeOptions(ctx, { programId: program.id, date: '2026-11-05' })).restricted).toBe(false);

    const note = (memberId: string, programId: string, over: Record<string, unknown>) => signedNote(memberId, { program_id: programId, service_date: '2026-11-05', ...over });
    const m = await member({ auth: false });
    // The 15-minute option, then the per-day option of the same service on the same day: the second is refused.
    const first = (await note(m.member.id, tenancy.id, { service_code: 'T2040', modifiers: 'U6', start_time: '09:00', end_time: '09:30', duration_minutes: 30 })).line!;
    expect(findings(first)).not.toContain('cs_both_options');
    const second = (await note(m.member.id, tenancy.id, { service_code: 'T2050', modifiers: 'U6', start_time: '13:00', end_time: '14:00', duration_minutes: 60 })).line!;
    expect(findings(second)).toContain('cs_both_options');
    expect(second.status).toBe('held');
    expect(findings(await lines.recheckLine(ctx, first.id))).not.toContain('cs_both_options');
    // A telehealth modifier on a Community Supports service is a warning, not a stop.
    const tele = await claims.correctLine(ctx, first.id, { modifier_2: 'GQ' }, 'ZZTEST: trying a telehealth modifier');
    expect(((tele.check_results as any).findings as any[]).find((f) => f.code === 'cs_telehealth_modifier')).toMatchObject({ level: 'warning' });

    // Housing deposits are billed for what was spent: no amount, no charge.
    const m2 = await member({ auth: false });
    const deposit = (await note(m2.member.id, deposits.id, { service_code: 'H0044', modifiers: 'U2' })).line!;
    expect(findings(deposit)).toContain('amount_missing');
    const withAmount = await claims.correctLine(ctx, deposit.id, { charge: 1850 }, 'ZZTEST: deposit paid to the landlord, receipt on file');
    expect(findings(withAmount)).not.toContain('amount_missing');
    expect(n2(withAmount.charge)).toBe(1850);

    // Transitional Rent: no published code, so the charge is kept and held with that reason.
    const m3 = await member({ auth: false });
    const rentLine = (await note(m3.member.id, rent.id, {})).line!;
    expect(rentLine).toMatchObject({ status: 'held', service_code: null, hold_reason: 'no_published_code' });

    // A plan's own variation: held until the plan and its written confirmation are recorded, and then only for that plan.
    await make('rate', { contract_id: (await sql(`select id from o_payer_contract where program_id = $1`, [deposits.id]))[0]!.id, service_code: 'H0044', modifier_1: 'U9', payment_basis: 'per_unit', amount: 1, effective_from: '2026-01-01', contract_clause: 'Fictional rate for tests' });
    const variation = await make('service_code', { code: 'H0044', modifier_1: 'U9', name: 'Housing Deposits', program_type: 'cs', unit_basis: 'per month', amount_required: true, status: 'active' });
    const m4 = await member({ auth: false });
    const varied = (await note(m4.member.id, deposits.id, { service_code: 'H0044', modifiers: 'U9' })).line!;
    expect(findings(varied)).toContain('plan_variation_unconfirmed');
    await engine.updateRecord(ctx, 'service_code', variation.id, { variation_payer_id: payer.id, variation_confirmation: 'ZZTEST plan letter, Documents DOC-1', variation_confirmed_on: '2026-10-01' });
    expect(findings(await lines.recheckLine(ctx, varied.id))).not.toContain('plan_variation_unconfirmed');
    await engine.updateRecord(ctx, 'service_code', variation.id, { variation_payer_id: payer2.id });
    expect(findings(await lines.recheckLine(ctx, varied.id))).toContain('plan_variation_other_payer');

    // A referral to a Community Supports provider is a referral, not a service: it makes no charge.
    const before = (await sql(`select count(*)::int as n from o_service_line where member_id = $1`, [m4.member.id]))[0]!.n;
    await make('referral_out', { member_id: m4.member.id, service: 'medically_tailored_meals', consent_basis: 'none', organization_name: 'ZZTEST Meals Provider' });
    expect((await sql(`select count(*)::int as n from o_service_line where member_id = $1`, [m4.member.id]))[0]!.n).toBe(before);
  });

  it('member billing: never for Medi-Cal, off until switched on, self-pay and copay, receipts with credit, void, and the till', async () => {
    const mb = await import('../../src/modules/billing/member-billing.js');
    // A Medi-Cal member: refused whatever the settings say, before and after member billing is on.
    const medi = await member({ auth: false });
    const mediLine = (await signedNote(medi.member.id, { service_date: '2026-11-18' })).line!;
    await expect(mb.markSelfPay(ctx, mediLine.id, { financialClass: 'self_pay', reason: 'ZZTEST' })).rejects.toThrow(/Medi-Cal/);
    await expect(mb.setCopay(ctx, mediLine.id, 10)).rejects.toThrow(/Medi-Cal/);
    await expect(mb.saveMemberBillingSettings(ctx, { on: true, classes: [] })).rejects.toThrow(/at least one kind/);
    await expect(mb.saveMemberBillingSettings(ctx, { statementCycleDays: 121 })).rejects.toThrow(/1 to 120/);

    // A member with a commercial plan and no Medi-Cal.
    serial += 1;
    const m = await make('member', { first_name: 'Bruno', last_name: `Zztest${serial}`, date_of_birth: '1970-05-02', sex_at_birth: 'M', status: 'active', street: '5 Sample Rd', city: 'Santa Maria', state: 'CA', zip: '93454', phone: '8055550142', ok_text: true });
    await make('coverage', { member_id: m.id, payer_id: payer2.id, member_number_text: `ZZ${serial}`, effective_date: '2026-01-01', rank: 1, status: 'active', last_verified_on: '2026-11-01', last_verified_result: 'Active' });
    const other = await make('program', { name: `ZZTEST Counseling ${serial}`, code: `CN${serial}${Date.now() % 10000}`, type: 'other', status: 'active' });
    const visit = async (dateOf: string) => (await signedNote(m.id, { program_id: other.id, service_date: dateOf, service_code: 'H0004', modifiers: null, author_id: chwId, signed_by: chwId })).line!;
    await make('service_code', { code: 'H0004', name: 'ZZTEST counseling', member_name: 'Counseling visit', program_type: 'other', unit_rule: 'per_15_any', status: 'active' });
    const a = await visit('2026-11-16');
    // Off: nothing can be billed to the member and no payment taken.
    await expect(mb.markSelfPay(ctx, a.id, { financialClass: 'self_pay', amount: 80, reason: 'ZZTEST no coverage for this service' })).rejects.toThrow(/Member billing is off/);
    await expect(mb.createReceipt(ctx, { memberId: m.id, amount: 20, method: 'cash' })).rejects.toThrow(/Member billing is off/);
    expect((await mb.memberAccounts(ctx)).on).toBe(false);
    // On for self-pay only: sliding fee and commercial cost sharing are still refused.
    await mb.saveMemberBillingSettings(ctx, { on: true, classes: ['self_pay'] });
    await expect(mb.markSelfPay(ctx, a.id, { financialClass: 'sliding_fee', amount: 30, reason: 'ZZTEST' })).rejects.toThrow(/does not bill members for sliding fee/);
    await expect(mb.setCopay(ctx, a.id, 15)).rejects.toThrow(/commercial plan cost sharing/);
    await expect(mb.markSelfPay(ctx, mediLine.id, { financialClass: 'self_pay', reason: 'ZZTEST' })).rejects.toThrow(/Medi-Cal/);
    // A plan covers the date and was not asked: only somebody who says so bills the member, and until then the charge stays as it was.
    const past = { financialClass: 'self_pay' as const, amount: 80, reason: 'ZZTEST the plan does not cover this service' };
    await expect(mb.markSelfPay(ctx, a.id, past)).rejects.toThrow(/no claim went to it/); expect((await read('service_line', a.id)).self_pay).not.toBe(true);
    const selfPay = await mb.markSelfPay(ctx, a.id, { ...past, anyway: true });
    expect(selfPay).toMatchObject({ status: 'member_bill', self_pay: true });
    expect(n2(selfPay.charge)).toBe(80);
    // A self-pay charge never reaches a claim.
    expect((await claims.buildClaims(ctx, { lineIds: [a.id] })).claims).toHaveLength(0);

    await mb.saveMemberBillingSettings(ctx, { classes: ['self_pay', 'sliding_fee', 'commercial_cost_sharing'] });
    const b = await visit('2026-11-17');
    expect(n2((await mb.setCopay(ctx, b.id, 15)).copay_due)).toBe(15);
    // What the appointment said about payment reaches the charge its note made; what cannot be done becomes a task.
    const { applyVisit } = await import('../../src/modules/billing/visit-link.js');
    const doctor = await make('contact', { first_name: 'ZZTEST Dana', last_name: 'Referrer', npi: '1234567893' });
    const cal = await make('calendar', { name: 'ZZTEST visits', type: 'team' });
    const booked = async (l: Record<string, any>, more: Record<string, unknown>) => { await engine.createRecord(ctx, 'calendar_event', { title: 'ZZTEST visit', kind: 'appointment', status: 'completed', calendar_id: cal.id, member_id: l.member_id, note_id: l.note_id, start_at: `${String(l.service_date).slice(0, 10)}T18:00:00Z`, end_at: `${String(l.service_date).slice(0, 10)}T19:00:00Z`, ...more }, { system: true }); await applyVisit(ctx, l.note_id, l.id); return read('service_line', l.id); };
    await mb.setCopay(ctx, b.id, 0);
    const billed = await booked(await read('service_line', b.id), { copay: 15, referring_provider_id: doctor.id }); expect(n2(billed.copay_due)).toBe(15); expect(billed.referring_provider_id).toBe(doctor.id);
    await booked(await read('service_line', mediLine.id), { copay: 10 }); expect((await read('service_line', mediLine.id)).copay_due ?? null).toBeNull();
    expect(await db.query(`select 1 from o_task where agency_id = $1 and source_key = $2`, [ctx.agency.id, `visit_payment:${mediLine.id}:decide`])).toHaveLength(1);
    let account = await mb.memberAccount(ctx, m.id);
    expect(account).toMatchObject({ owes: 95, unapplied_credit: 0, balance: 95 });

    // $100 in cash with no charges named: oldest first ($80 then $15), and $5 is held as credit.
    await expect(mb.createReceipt(ctx, { memberId: m.id, amount: 20, method: 'check' })).rejects.toThrow(/check number/);
    const receipt = await mb.createReceipt(ctx, { memberId: m.id, amount: 100, method: 'cash', receivedOn: '2026-11-18' });
    expect(receipt).toMatchObject({ status: 'open', number: expect.stringMatching(/^RCT-/) });
    expect((receipt.applied as any[]).map((x) => x.amount)).toEqual([80, 15]);
    expect(n2(receipt.unapplied)).toBe(5);
    account = await mb.memberAccount(ctx, m.id);
    expect(account).toMatchObject({ owes: 0, unapplied_credit: 5, balance: -5 });
    expect((await read('service_line', a.id)).status).toBe('paid');

    // Changed before it is given out: $90 instead, $80 to the first charge and $10 to the copay.
    const changed = await mb.updateReceipt(ctx, receipt.id, { amount: 90, apply: [{ lineId: a.id, amount: 80 }, { lineId: b.id, amount: 10 }] });
    expect(n2(changed.amount)).toBe(90);
    account = await mb.memberAccount(ctx, m.id);
    expect(account).toMatchObject({ owes: 5, unapplied_credit: 0 });
    await expect(mb.updateReceipt(ctx, receipt.id, { apply: [{ lineId: b.id, amount: 40 }] })).rejects.toThrow(/less than/);
    // A number nobody confirmed as the member's gets no text, and the receipt stays open.
    await expect(mb.issueReceipt(ctx, receipt.id, 'text')).rejects.toThrow(/^Not sent\. .*Print the receipt instead\.$/); expect((await read('member_receipt', receipt.id)).status).toBe('open');
    await confirmed(m.id);
    const issued = await mb.issueReceipt(ctx, receipt.id, 'text');
    expect(issued.status).toBe('issued');
    expect((await sql(`select body, channel from outbox_message where kind = 'payment_receipt' and member_id = $1`, [m.id]))[0]).toMatchObject({ channel: 'sms', body: expect.stringMatching(/^ZZTEST Billing Agency: We received \$90\.00 on Nov 18, 2026\. Receipt RCT-\d+\. Thank you\./) });
    // By email it also says what the payment was for and what is left, and still nothing about the care.
    await sql(`update o_member set ok_email = true, email = 'zztest-receipt@example.test' where id = $1`, [m.id]); await confirmed(m.id); await mb.issueReceipt(ctx, receipt.id, 'email');
    const [paper] = await sql(`select body from outbox_message where kind = 'payment_receipt' and channel = 'email' and member_id = $1`, [m.id]);
    expect(paper!.body).toMatch(/Amount paid: \$90\.00\s+Date: Nov 18, 2026\nPayment for: [A-Z][a-z ]+\nReceipt: RCT-\d+\nRemaining balance: \$5\.00/); expect(paper!.body).not.toMatch(/G9012|Counseling/); await sql(`update o_member set ok_email = false where id = $1`, [m.id]);
    await expect(mb.updateReceipt(ctx, receipt.id, { comment: 'late change' })).rejects.toThrow(/can't be changed/);

    // The payer covers the copay after all: the $10 moves to credit, then goes to the next charge.
    expect((await mb.detachPayment(ctx, b.id, 10, 'ZZTEST the plan paid in full')).credit).toBe(10);
    await mb.setCopay(ctx, b.id, 0);
    const c = await visit('2026-11-19');
    await mb.markSelfPay(ctx, c.id, { financialClass: 'sliding_fee', amount: 25, reason: 'ZZTEST sliding fee, income on file', anyway: true });
    await expect(mb.applyCredit(ctx, m.id, c.id, 30)).rejects.toThrow(/of credit/);
    expect((await mb.applyCredit(ctx, m.id, c.id, 10)).credit).toBe(0);
    expect(await mb.memberAccount(ctx, m.id)).toMatchObject({ owes: 15, unapplied_credit: 0 });

    // The till: today's cash and checks against the count; a difference must be explained.
    const day = (await mb.tillFor(ctx, {})).day;
    await mb.createReceipt(ctx, { memberId: m.id, amount: 10, method: 'cash', receivedOn: day });
    const check = await mb.createReceipt(ctx, { memberId: m.id, amount: 5, method: 'check', reference: 'ZZ1042', receivedOn: day });
    const till = await mb.tillFor(ctx, {});
    expect(till.expected).toMatchObject({ cash: 10, check: 5, money_order: 0 });
    await expect(mb.closeTill(ctx, { counted: { cash: 8, check: 5, money_order: 0 } })).rejects.toThrow(/2\.00 short/);
    // A voided receipt keeps its number, reverses its entries and leaves the till.
    const voided = await mb.voidReceipt(ctx, check.id, 'ZZTEST the check was returned to the member unsigned');
    expect(voided).toMatchObject({ status: 'voided', number: check.number });
    expect((await mb.tillFor(ctx, {})).expected.check).toBe(0);
    expect(await mb.memberAccount(ctx, m.id)).toMatchObject({ owes: 5, unapplied_credit: 0 });
    const closed = await mb.closeTill(ctx, { counted: { cash: 8, check: 0, money_order: 0 }, explanation: 'ZZTEST two dollars given as change in error' });
    expect(closed).toMatchObject({ status: 'closed' });
    expect(n2(closed.difference)).toBe(-2);
    await expect(mb.closeTill(ctx, { counted: { cash: 10, check: 0, money_order: 0 } })).rejects.toThrow(/already closed/);
    // A closed till takes no more cash for that day; a card payment is not in the till and still goes through. A second person reopens it.
    await expect(mb.createReceipt(ctx, { memberId: m.id, amount: 5, method: 'cash', receivedOn: day })).rejects.toThrow(/The till for .* is closed/);
    await expect(mb.reopenTill(ctx, closed.id, 'ZZTEST')).rejects.toThrow(/someone else must reopen/);
    expect((await mb.reopenTill({ ...approver, can: () => true } as Ctx, closed.id, 'ZZTEST a late cash payment came in')).status).toBe('open');
    const late = await mb.createReceipt(ctx, { memberId: m.id, amount: 5, method: 'cash', receivedOn: day });
    await mb.voidReceipt(ctx, late.id, 'ZZTEST entered twice');
    expect((await mb.closeTill(ctx, { counted: { cash: 10, check: 0, money_order: 0 } })).status).toBe('closed');
    // The ledger still balances: what the receipts took in equals what was posted to charges plus credit.
    const [sum] = await sql(`select coalesce(sum(amount), 0)::float as total from o_billing_transaction where member_id = $1 and status = 'posted' and type in ('patient_payment', 'member_credit')`, [m.id]);
    expect(sum!.total).toBe(100);
    const list = await mb.listReceipts(ctx, { memberId: m.id });
    expect(list).toMatchObject({ count: 2, total: 100 });
    // ----- Statements -----
    const stm = await import('../../src/modules/billing/statements.js');
    await mb.saveMemberBillingSettings(ctx, { statementCycleDays: 30, minimumBalance: 10, defaultMessage: 'ZZTEST default message', messages: { current: '', d31: 'ZZTEST over 30 days', d61: '', d91: '', d121: '' } as never, paymentOptions: 'ZZTEST pay at the office' });
    // The oldest bucket that has money and a message of its own wins; otherwise the default.
    expect(stm.messageFor(mb.memberBillingSettings(ctx), { current: 5, d31: 0, d61: 0, d91: 0, d121: 0 })).toBe('ZZTEST default message');
    expect(stm.messageFor(mb.memberBillingSettings(ctx), { current: 5, d31: 5, d61: 9, d91: 0, d121: 0 })).toBe('ZZTEST over 30 days');
    // Below the smallest balance ($5 owed, $10 minimum): no statement.
    let run = await stm.statementRun(ctx, { memberIds: [m.id] });
    expect(run.due).toHaveLength(0);
    expect(run.skipped[0]!.reason).toMatch(/below the smallest balance/);
    const d = await visit('2026-11-20');
    await mb.markSelfPay(ctx, d.id, { financialClass: 'self_pay', amount: 60, reason: 'ZZTEST not covered', anyway: true });
    const preview = await stm.buildStatement(ctx, m.id, {});
    expect(preview).toMatchObject({ owes: 65, balance: 65, payment_options: 'ZZTEST pay at the office' });
    expect(preview.mail_to!.lines[1]).toBe('5 Sample Rd');
    // The first charge is paid in full and still listed, because a payment shown on the statement went to it.
    expect(preview.charges.map((x) => x.you_owe).sort((x, y) => x - y)).toEqual([0, 5, 60]);
    expect(preview.payments.reduce((t, x) => t + x.amount, 0)).toBe(100);
    // The Medi-Cal member never appears in a run, whatever they were charged.
    run = await stm.statementRun(ctx, { make: true });
    expect(run.due.map((x) => x.member_id)).toEqual([m.id]);
    expect(run.skipped.map((x) => x.member_id)).not.toContain(medi.member.id);
    const made = (await stm.listStatements(ctx, { memberId: m.id })).statements[0]!;
    expect(made).toMatchObject({ status: 'ready', balance: 65, total_sent: 0 });
    // A second run the same day makes nothing new; sending by email is refused without consent, and never when the member said no.
    expect((await stm.statementRun(ctx, { memberIds: [m.id] })).skipped[0]!.reason).toMatch(/already made/);
    await expect(stm.deliverStatement(ctx, made.id, 'email')).rejects.toThrow(/not agreed to email/);
    await expect(stm.deliverStatement(ctx, made.id, 'fax', { fax: '555' })).rejects.toThrow(/area code/);
    const sent = await stm.deliverStatement(ctx, made.id, 'print');
    expect(sent.status).toBe('sent');
    expect((await stm.deliverStatement(ctx, made.id, 'fax', { fax: '805-555-0199' })).deliveries).toHaveLength(2);
    expect((await stm.listStatements(ctx, { memberId: m.id })).statements[0]).toMatchObject({ total_sent: 1, last_sent: expect.any(String) });
    // Inside the cycle nothing is due; a hold stops everything; a confidential address without a mailing address cannot be mailed.
    expect((await stm.statementRun(ctx, { memberIds: [m.id] })).skipped[0]!.reason).toMatch(/last statement was 0 days ago/);
    await expect(stm.setStatementChoices(ctx, m.id, { hold: true })).rejects.toThrow(/Enter why/);
    await stm.setStatementChoices(ctx, m.id, { hold: true, reason: 'ZZTEST safety: no mail to the home' });
    expect((await stm.statementRun(ctx, { memberIds: [m.id], ignoreCycle: true })).skipped[0]!.reason).toMatch(/held/);
    await expect(stm.deliverStatement(ctx, made.id, 'print')).rejects.toThrow(/held for this member/);
    await stm.setStatementChoices(ctx, m.id, { hold: false });
    await engine.updateRecord(ctx, 'member', m.id, { confidential_address: true }, { system: true });
    const hidden = await stm.buildStatement(ctx, m.id, {});
    expect(hidden.mail_to).toBeNull();
    expect(JSON.stringify(hidden)).not.toContain('5 Sample Rd');
    await engine.updateRecord(ctx, 'member', m.id, { mailing_street: 'PO Box 9', mailing_city: 'Santa Maria', mailing_state: 'CA', mailing_zip: '93456' }, { system: true });
    expect((await stm.buildStatement(ctx, m.id, {})).mail_to!.lines).toEqual([expect.stringContaining('Bruno'), 'PO Box 9', 'Santa Maria, CA 93456']);
    // The mail file carries a name, an address and a balance: nothing about the service.
    const again = (await stm.statementRun(ctx, { memberIds: [m.id], ignoreCycle: true, make: true })).due[0]!;
    const file = await stm.mailFile(ctx, [again.statement_id!]);
    expect(file).toMatchObject({ included: 1 });
    expect(file.csv).toContain('PO Box 9');
    expect(file.csv).not.toMatch(/G9012|Counseling/);
    // A superbill lists only the self-pay services, with codes and what the member paid.
    const bill = await stm.superbill(ctx, m.id, { from: '2026-11-01', to: '2026-11-30' });
    expect(bill.services.map((x) => x.number).sort()).toEqual([a.number, c.number, d.number].sort());
    // $80 on the first charge and $20 on the sliding-fee one ($10 from credit, $10 cash): the $100 the standing receipts took in.
    expect(bill.total_paid).toBe(100);
    expect((await stm.superbill(ctx, medi.member.id, { from: '2026-11-01', to: '2026-11-30' })).services).toHaveLength(0);
    // ----- Card and bank payments -----
    const pay = await import('../../src/modules/billing/processor.js');
    const balanceNow = async () => (await mb.memberAccount(ctx, m.id)).balance;
    // No processor: nothing can be started. A Medi-Cal member cannot keep a card on file even with the test processor on.
    await expect(pay.startPayment(ctx, { memberId: m.id, amount: 10, source: 'staff' })).rejects.toThrow(/No card processor is connected/);
    await mb.saveMemberBillingSettings(ctx, { processor: 'test' });
    await expect(pay.addMethod(ctx, { memberId: medi.member.id, consented: true, consentHow: 'ZZTEST' })).rejects.toThrow(/Medi-Cal/);
    await expect(pay.startPayment(ctx, { memberId: medi.member.id, amount: 10, source: 'staff' })).rejects.toThrow(/Medi-Cal/);
    const before = await balanceNow();
    expect(before).toBe(65);
    // A pay link: the page shows the amount only after the member's date of birth; a decline posts nothing; an approval posts a card receipt.
    const link = await pay.startPayment(ctx, { memberId: m.id, amount: 20, source: 'staff' });
    const token = String(link.transaction.link_token);
    const shown = await pay.publicPayment(token);
    expect({ agency: shown.agency, amount: shown.amount, status: shown.status, test: shown.test }).toMatchObject({ amount: null, status: 'pending', test: true }); expect(shown.needs_check).toBe(true);
    const declined = await pay.startPayment(ctx, { memberId: m.id, amount: 20, source: 'staff' });
    expect((await pay.completeLinkPayment(String(declined.transaction.link_token), { ok: false, reason: 'declined' })).status).toBe('failed');
    expect(await balanceNow()).toBe(65);
    expect((await pay.completeLinkPayment(token, { ok: true, label: 'Test card ending 4242' })).status).toBe('succeeded');
    expect(await balanceNow()).toBe(45);
    // The same answer arriving twice changes nothing.
    await pay.completeLinkPayment(token, { ok: true });
    expect(await balanceNow()).toBe(45);
    let log = await pay.paymentLog(ctx, { memberId: m.id });
    expect(log.totals).toMatchObject({ all: { count: 2, amount: 40 }, succeeded: { count: 1, amount: 20 }, failed: { count: 1, amount: 20 } });
    const paidRow = log.transactions.find((t) => t.status === 'succeeded')!;
    expect(paidRow).toMatchObject({ received: 20, posted: 20, to_apply: 0, method_label: 'Test card ending 4242' });
    expect((await mb.listReceipts(ctx, { memberId: m.id, method: 'card' })).receipts).toHaveLength(1);
    // Text-to-pay: the text carries the agency, the amount and the link, nothing else.
    await expect(pay.textPayLink(ctx, m.id, 5)).rejects.toThrow(/Payment links are off/); await mb.saveMemberBillingSettings(ctx, { payLinks: true, payLinkName: 'ZZTEST Services' });
    const pending = async () => (await sql(`select count(*)::int as n from o_processor_transaction where member_id = $1`, [m.id]))[0]!.n; const pages = await pending(); await sql(`update o_member set ok_text = false where id = $1`, [m.id]); await expect(pay.textPayLink(ctx, m.id, 5)).rejects.toThrow(/^Not sent\./); expect(await pending()).toBe(pages); await sql(`update o_member set ok_text = true where id = $1`, [m.id]);
    // A receipt already went to this member today. The link is an answer too, so the limit of one a day does not hold it.
    // The failed payments below all happen on one day here, so the limit is raised for them.
    await sql(`update agency set settings = jsonb_set(settings, '{messaging}', coalesce(settings->'messaging', '{}'::jsonb) || '{"capPerDay": 20, "capPerWeek": 50}'::jsonb) where id = $1`, [ctx.agency.id]);
    await confirmed(m.id); await pay.textPayLink(ctx, m.id, 5);
    const [sms] = await sql(`select body from outbox_message where kind = 'pay_link' and member_id = $1`, [m.id]);
    expect(sms!.body).toMatch(/securely here: http/); expect(sms!.body).not.toMatch(/\$/);
    expect(sms!.body).not.toMatch(/G9012|Counseling|visit|statement/i);
    // A refund: the person who asks cannot approve; once approved the money comes off the charge again.
    await expect(pay.requestRefund(ctx, paidRow.id, { amount: 25, reason: 'ZZTEST' })).rejects.toThrow(/Up to \$20\.00/);
    await pay.requestRefund(ctx, paidRow.id, { amount: 8, reason: 'ZZTEST charged twice by mistake' });
    await expect(pay.decideRefund({ ...ctx, can: () => true } as Ctx, paidRow.id, true)).rejects.toThrow(/someone else must approve/);
    const refunded = await pay.decideRefund({ ...approver, can: () => true } as Ctx, paidRow.id, true);
    expect(refunded).toMatchObject({ status: 'partly_refunded', refund_status: 'done', refund_reference: expect.stringMatching(/^test_rf_/) });
    expect(n2(refunded.refunded_amount)).toBe(8);
    expect(await balanceNow()).toBe(53);
    // A card on file needs the member's consent, and only a token and a label are kept.
    await expect(pay.addMethod(ctx, { memberId: m.id, consented: false, consentHow: 'ZZTEST' })).rejects.toThrow(/must agree/);
    const card = await pay.addMethod(ctx, { memberId: m.id, consented: true, consentHow: 'ZZTEST in person at the front desk' });
    expect(String(card.token)).toMatch(/^tok_test_/);
    const setup = await pay.memberPaymentSetup(ctx, m.id);
    expect(JSON.stringify(setup)).not.toContain(String(card.token));
    expect(setup.methods[0]).toMatchObject({ label: 'Test card ending 4242', status: 'active', consent_how: 'ZZTEST in person at the front desk' });
    // A plan: $30 in payments of $12 every week from today. Two full payments, then $6, then it is complete.
    const todayIs = (await mb.tillFor(ctx, {})).day;
    await expect(pay.createPlan(ctx, { memberId: m.id, methodId: card.id, total: 500, installment: 12, frequency: 'weekly', startDate: todayIs, consented: true })).rejects.toThrow(/cannot be more than that/);
    await expect(pay.createPlan(ctx, { memberId: m.id, methodId: card.id, total: 30, installment: 12, frequency: 'weekly', startDate: todayIs, consented: false })).rejects.toThrow(/must agree/);
    const plan = await pay.createPlan(ctx, { memberId: m.id, methodId: card.id, total: 30, installment: 12, frequency: 'weekly', startDate: todayIs, consented: true });
    expect(String(plan.consent_text)).toMatch(/\$12\.00 every week/);
    expect(await pay.runDuePlans(ctx)).toMatchObject({ taken: 1, failed: 0 });
    expect(await pay.runDuePlans(ctx)).toMatchObject({ taken: 0 });
    let planNow = await read('payment_plan', plan.id);
    expect(n2(planNow.paid)).toBe(12);
    expect(String(planNow.next_due) > todayIs).toBe(true);
    expect(await balanceNow()).toBe(41);
    // A failing card: tried, retried on the set days, then the plan is paused and the member and staff are told.
    await pay.endPlan(ctx, plan.id, 'ZZTEST switching card');
    const bad = await pay.addMethod(ctx, { memberId: m.id, consented: true, consentHow: 'ZZTEST by phone', decline: true });
    const failing = await pay.createPlan(ctx, { memberId: m.id, methodId: bad.id, total: 20, installment: 10, frequency: 'monthly', startDate: todayIs, consented: true });
    expect(await pay.runDuePlans(ctx)).toMatchObject({ taken: 0, failed: 1 });
    planNow = await read('payment_plan', failing.id);
    expect(planNow).toMatchObject({ status: 'active', failed_tries: 1 });
    expect(String(planNow.retry_on) > todayIs).toBe(true);
    // From here on by email: the member can pay on the website, so the last one offers it, with the number to call.
    await sql(`update o_member set ok_text = false, ok_email = true, email = 'zztest-autopay@example.test' where id = $1`, [m.id]); await confirmed(m.id); await sql(`update agency set phone = '+18055550123' where id = $1`, [ctx.agency.id]);
    await sql(`insert into portal_account (id, agency_id, user_id, kind, member_id, status, lang, created_at) values (gen_random_uuid(), $1, $2, 'member', $3, 'active', 'en', now())`, [ctx.agency.id, ctx.user.id, m.id]);
    for (let i = 0; i < pay.RETRY_DAYS.length; i++) { await sql(`update o_payment_plan set retry_on = $2 where id = $1`, [failing.id, todayIs]); await pay.runDuePlans(ctx); }
    planNow = await read('payment_plan', failing.id);
    expect(planNow).toMatchObject({ status: 'paused', failed_tries: pay.RETRY_DAYS.length + 1 });
    expect(await balanceNow()).toBe(41);
    const notices = await sql(`select body, channel from outbox_message where kind = 'autopay_failed' and member_id = $1 order by created_at`, [m.id]);
    expect(notices.at(-2)!.body).toMatch(/View your bills: http\S+\/my\S*bills/); expect(notices.at(-2)!.body).not.toMatch(/Pay online/); expect(notices.at(-1)!.body).toMatch(/Pay online: http\S+\/my\S*bills[\s\S]*call us at \(805\) 555-0123, and/);
    expect(notices).toHaveLength(pay.RETRY_DAYS.length + 1);
    expect(notices[0]!.body).not.toMatch(/\$|G9012|Counseling/);
    // Removing a card clears its token and ends its plan.
    const gone = await pay.removeMethod(ctx, bad.id, 'ZZTEST the member asked');
    expect(gone).toMatchObject({ status: 'inactive', token: null });
    expect((await read('payment_plan', failing.id)).status).toBe('cancelled');
    log = await pay.paymentLog(ctx, { memberId: m.id });
    expect(log.totals.failed.count).toBe(2 + pay.RETRY_DAYS.length);
    // The member portal: what they owe and their receipts, with no plan amounts and no rates.
    const portal = await import('../../src/modules/billing/portal-billing.js');
    const view = { agency: ctx.agency, member: { id: m.id }, viewer: { kind: 'member', memberId: m.id }, self: true, scopes: ['billing'], today: todayIs, ip: '', actorName: 'ZZTEST member' } as never;
    const mine = await portal.portalBilling(view);
    expect(mine).toMatchObject({ available: true, balance: 41 });
    expect(JSON.stringify(mine)).not.toMatch(/plan_paid|expected|rate/);
    await mb.saveMemberBillingSettings(ctx, { on: false, processor: 'none' });
    expect(await portal.portalBilling(view)).toEqual({ available: false });
  });

  it('Medicare Part B: the Medicare ID, enrollment, supervising provider, telehealth rule, ABN, filing limit and crossover', async () => {
    const mc = await import('../../src/modules/billing/medicare.js');
    // The Medicare ID: 11 characters in CMS's pattern; a Social Security number is never accepted.
    expect(mc.mbiProblem('1EG4-TE5-MK73')).toBeNull();
    expect(mc.mbiProblem('1eg4te5mk73')).toBeNull();
    expect(mc.mbiProblem('')).toBe('missing');
    expect(mc.mbiProblem('123-45-6789')).toBe('looks_like_ssn');
    expect(mc.mbiProblem('123456789A')).toBe('looks_like_ssn');
    expect(mc.mbiProblem('0EG4TE5MK73')).toBe('bad_format');
    expect(mc.mbiProblem('1SG4TE5MK73')).toBe('bad_format');

    const medicare = await make('payer', { name: 'ZZTEST Medicare Part B', type: 'medicare_b', status: 'active', payer_id: 'ZZMAC', claim_route: 'edi_837p' });
    const partB = await make('program', { name: `ZZTEST Counseling B ${serial++}`, code: `MB${serial}${Date.now() % 10000}`, type: 'other', status: 'active' });
    const mcContract = await make('payer_contract', { name: 'ZZTEST Medicare contract', payer_id: medicare.id, program_id: partB.id, billing_provider_id: provider.id, effective_from: '2026-01-01', unit_rule: 'per_15_any', auth_required: false, claim_form: '837p', terms_confirmed: true, claim_grouping: 'member_month', status: 'active' });
    // A new Medicare contract starts with 12 calendar months from the date of service.
    expect(mcContract).toMatchObject({ filing_rule: 'months_from_service', filing_months: 12 });
    const { filingStatus, filingTerms } = await import('../../src/modules/billing/deadlines.js');
    expect(filingStatus('2026-02-28', filingTerms(mcContract, medicare), '2026-03-01').deadline).toBe('2027-02-28');
    await make('rate', { contract_id: mcContract.id, service_code: 'G9012', modifier_1: 'U2', staff_classification: 'non_clinical', payment_basis: 'per_unit', amount: 30, effective_from: '2026-01-01', contract_clause: 'Fictional rate for tests' });

    serial += 1;
    const m = await make('member', { first_name: 'Dolores', last_name: `Zztest${serial}`, date_of_birth: '1950-02-03', sex_at_birth: 'F', status: 'active', street: '9 Sample St', city: 'Santa Maria', state: 'CA', zip: '93454' });
    const cov = await make('coverage', { member_id: m.id, payer_id: medicare.id, member_number_text: '123456789A', effective_date: '2026-01-01', rank: 1, status: 'active', last_verified_on: '2026-11-01', last_verified_result: 'Active' });
    const visit = async (over: Record<string, unknown> = {}) => (await signedNote(m.id, { program_id: partB.id, service_date: '2026-11-23', service_code: 'G9012', modifiers: 'U2', author_id: chwId, signed_by: chwId, ...over })).line!;
    const line = await visit();
    // Nothing is set up: the old-style ID, no agency enrollment, and a community health worker with no supervising provider.
    expect(findings(line)).toEqual(expect.arrayContaining(['mbi_is_ssn', 'medicare_agency_enrollment', 'supervisor_missing']));
    await engine.updateRecord(ctx, 'coverage', cov.id, { member_number_text: '1EG4TE5MK73' }, { system: true });
    await make('medicare_enrollment', { scope: 'agency', billing_provider_id: provider.id, npi: '1234567893', ptan: 'ZZ1234', mac_name: 'ZZTEST MAC', effective_from: '2026-01-01' });
    let now2 = await lines.recheckLine(ctx, line.id);
    expect(findings(now2)).not.toEqual(expect.arrayContaining(['mbi_is_ssn', 'medicare_agency_enrollment']));
    // A supervising provider who is not enrolled; then enrolled as a type that may not bill; then as one that may.
    await claims.correctLine(ctx, line.id, { supervising_user_id: clinicianId }, 'ZZTEST supervising provider');
    expect(findings(await read('service_line', line.id))).toContain('supervisor_not_enrolled');
    const enrollment = await make('medicare_enrollment', { scope: 'practitioner', user_id: clinicianId, practitioner_type: 'other', npi: '1234567893', ptan: 'ZZ5678', mac_name: 'ZZTEST MAC', effective_from: '2026-01-01' });
    expect(findings(await lines.recheckLine(ctx, line.id))).toContain('medicare_type_not_allowed');
    await engine.updateRecord(ctx, 'medicare_enrollment', enrollment.id, { practitioner_type: 'marriage_family_therapist' }, { system: true });
    now2 = await lines.recheckLine(ctx, line.id);
    expect(findings(now2)).not.toContain('medicare_type_not_allowed');
    // Marriage and family therapists may bill from 1 January 2024, not before.
    expect(await mc.mayBillDirectly(ctx, 'marriage_family_therapist', '2023-12-31')).toBe(false);
    expect(await mc.mayBillDirectly(ctx, 'marriage_family_therapist', '2024-01-01')).toBe(true);
    // The payer has not said how a supervised service is reported: held until it is set on the payer.
    expect(findings(now2)).toContain('incident_to_rule_missing');
    await engine.updateRecord(ctx, 'payer', medicare.id, { incident_to_reporting: 'rendering_plus_supervisor' }, { system: true });
    now2 = await lines.recheckLine(ctx, line.id);
    expect(now2.status).toBe('ready');
    // The claim names the supervising provider (NM1*DQ) with the enrolled NPI.
    await useRoute(medicare.id, 'direct_edi');
    const built = await claims.buildClaims(ctx, { lineIds: [line.id] });
    // The claim goes to the contractor of the place of service, with that contractor's IDs (BILL-293). Without one it stops.
    expect(((await read('claim', built.claims[0]!.id)) as any).scrub_results.errors.map((e: any) => e.code)).toContain('medicare_mac');
    const site = await make('site', { name: 'ZZTEST Goleta', state: 'CA', county: 'santa_barbara', status: 'active' }); await db.query(`update o_service_line set site_id = $2, place_of_service = '11' where id = $1`, [line.id, site.id]);
    const mac = { payer_id: medicare.id, state: 'CA', source: 'ZZTEST companion guide', source_date: '2026-01-01', effective_from: '2026-01-01' };
    await make('medicare_mac', { ...mac, name: 'ZZTEST MAC state', payer_identifier: 'ZZ01', receiver_id: 'ZZRSTATE' }); const south = await make('medicare_mac', { ...mac, name: 'ZZTEST MAC south', counties: ['santa_barbara'], payer_identifier: 'ZZ02', receiver_id: 'ZZRSOUTH' });
    await expect(engine.createRecord(ctx, 'medicare_mac', { ...mac, name: 'ZZTEST again', counties: ['santa_barbara'], payer_identifier: 'ZZ03', receiver_id: 'ZZ3' })).rejects.toThrow('already belongs to ZZTEST MAC south');
    const routed = await claims.scrub(ctx, built.claims[0]!.id); expect(routed.errors.map((e) => e.code)).not.toContain('medicare_mac'); expect(routed.claim.mac_name).toBe('ZZTEST MAC south');
    expect((await claims.preview837(ctx, built.claims[0]!.id)).text).toMatch(/ZZRSOUTH[\s\S]*NM1\*40\*2\*ZZTEST MAC SOUTH[\s\S]*NM1\*PR\*2\*ZZTEST MAC SOUTH\*+PI\*ZZ02/i);
    const store = await import('../../src/modules/billing/store.js'); const { macFor, servicePlace } = await import('../../src/modules/billing/medicare-mac.js'); const all = await store.rows(ctx, 'medicare_mac', 't.payer_id = $2', [medicare.id]);
    expect(servicePlace({ place_of_service: '12' }, { member: { state: 'CA', county: 'kern' } as never, site, provider: null })).toMatchObject({ from: 'member', county: 'kern' }); expect(macFor(all, { from: 'member', state: 'CA', county: 'kern' }, '2026-11-23')!.name).toBe('ZZTEST MAC state'); expect(macFor(all, { from: 'site', state: 'NV', county: null }, '2026-11-23')).toBeNull(); expect(macFor(all, { from: 'site', state: 'CA', county: 'santa_barbara' }, '2025-12-31')).toBeNull(); expect(south.id).toBeTruthy();
    const doc = await claims.buildClaimDoc(ctx, built.claims[0]!);
    expect(doc.supervising).toMatchObject({ npi: '1234567893', lastName: 'Clinician' });
    expect(doc.subscriber.memberId).toBe('1EG4TE5MK73');
    const { claimSegments } = await import('../../src/modules/billing/edi837.js');
    expect(claimSegments(doc, { senderId: 'ZZ', receiverId: 'ZZ', submitterName: 'ZZ', submitterId: 'ZZ', date: '2026-12-01', time: '0900' } as never, '0001').join('~')).toMatch(/NM1\*DQ\*1\*CLINICIAN\*RILEY\*+XX\*1234567893/);
    // A referring provider on the charge goes first in the claim's providers (NM1*DN) and into box 17.
    const doctor = await make('contact', { first_name: 'ZZTEST Dana', last_name: 'Referrer', npi: '1234567893' });
    await db.query(`update o_service_line set referring_provider_id = $2 where id = $1`, [line.id, doctor.id]);
    const referred = await claims.buildClaimDoc(ctx, built.claims[0]!);
    expect(claimSegments(referred, { senderId: 'ZZ', receiverId: 'ZZ', submitterName: 'ZZ', submitterId: 'ZZ', date: '2026-12-01', time: '0900' } as never, '0001').join('~')).toMatch(/NM1\*DN\*1\*REFERRER\*ZZTEST DANA\*+XX\*1234567893/);

    // Telehealth: no rule for the payer holds the charge; with a rule the place of service and modifier are applied from it.
    const tele = await visit({ service_date: '2026-11-24', contact_method: 'video', place_of_service: '02' });
    await claims.correctLine(ctx, tele.id, { supervising_user_id: clinicianId }, 'ZZTEST');
    expect(findings(await read('service_line', tele.id))).toContain('telehealth_rule_missing');
    await make('payer_coding_rule', { payer_id: medicare.id, kind: 'telehealth_video', place_of_service: '10', modifiers: '95', effective_from: '2026-01-01', source: 'ZZTEST payer bulletin, 2026-01-02' });
    const coded = await lines.recheckLine(ctx, tele.id);
    expect(findings(coded)).not.toContain('telehealth_rule_missing');
    expect(coded).toMatchObject({ place_of_service: '10' });
    expect([coded.modifier_1, coded.modifier_2]).toContain('95');

    // ABN: the modifier without a notice holds; a signed notice without the modifier holds; both together pass.
    const abnLine = await visit({ service_date: '2026-11-25' });
    await claims.correctLine(ctx, abnLine.id, { supervising_user_id: clinicianId, modifier_2: 'GA' }, 'ZZTEST');
    expect(findings(await read('service_line', abnLine.id))).toContain('abn_missing');
    await expect(make('abn_notice', { member_id: m.id, service_description: 'ZZTEST service', reason: 'ZZTEST frequency limit', option_chosen: '1', given_on: '2026-11-20', signed_on: '2026-11-19', signed_by: 'Member' })).rejects.toThrow(/before it was given/);
    await make('abn_notice', { member_id: m.id, service_code: 'G9012', service_description: 'ZZTEST service', reason: 'ZZTEST frequency limit', option_chosen: '1', given_on: '2026-11-20', signed_on: '2026-11-20', signed_by: 'Member', valid_until: '2026-12-31' });
    expect(findings(await lines.recheckLine(ctx, abnLine.id))).not.toContain('abn_missing');
    const other = await visit({ service_date: '2026-11-26' });
    await claims.correctLine(ctx, other.id, { supervising_user_id: clinicianId }, 'ZZTEST');
    expect(findings(await read('service_line', other.id))).toContain('abn_modifier_missing');

    // Medicare before Medi-Cal: a Medi-Cal charge for a member with Part B waits, unless a person records why Medicare is not billed.
    await make('coverage', { member_id: m.id, payer_id: payer.id, member_number_text: `9${String(serial).padStart(7, '0')}B`, effective_date: '2026-01-01', rank: 2, status: 'active', last_verified_on: '2026-11-01', last_verified_result: 'Active' });
    const general = await make('program', { name: `ZZTEST General ${serial++}`, code: `GN${serial}${Date.now() % 10000}`, type: 'other', status: 'active' });
    const mediLine = await lines.createCharge(ctx, { member_id: m.id, service_date: '2026-11-27', service_code: 'G9012', modifiers: ['U2'], payer_id: payer.id, program_id: general.id, place_of_service: '12', diagnoses: ['Z59.00'], charge: 25, rendering_user_id: chwId });
    expect(findings(mediLine)).toContain('bill_medicare_first');
    expect(findings(await lines.overrideCheck(approver, mediLine.id, 'bill_medicare_first', 'ZZTEST Medicare does not cover this service'))).not.toContain('bill_medicare_first');

    // Monthly codes (CHI): notes add minutes to the month; nothing is billable below 60; then the base code, then an add-on per 30.
    const monthly = await import('../../src/modules/billing/monthly-codes.js');
    expect(monthly.unitsFor(59, { baseMinutes: 60, addOnMinutes: 30 })).toEqual({ base: 0, addOn: 0, short: 1 });
    expect(monthly.unitsFor(60, { baseMinutes: 60, addOnMinutes: 30 })).toMatchObject({ base: 1, addOn: 0 });
    expect(monthly.unitsFor(125, { baseMinutes: 60, addOnMinutes: 30 })).toMatchObject({ base: 1, addOn: 2 });
    expect(await monthly.ensureMonthlyCodes(ctx)).toBe(6);
    for (const [code, amount] of [['G0019', 70], ['G0022', 40], ['G0023', 70]] as const) await make('rate', { contract_id: mcContract.id, service_code: code, payment_basis: 'per_unit', amount, effective_from: '2026-01-01', contract_clause: 'Fictional rate for tests' });
    serial += 1;
    const c = await make('member', { first_name: 'Ines', last_name: `Zztest${serial}`, date_of_birth: '1948-07-09', sex_at_birth: 'F', status: 'active', street: '3 Sample St', city: 'Santa Maria', state: 'CA', zip: '93454' });
    await make('coverage', { member_id: c.id, payer_id: medicare.id, member_number_text: '2FH5UF6NK84', effective_date: '2026-01-01', rank: 1, status: 'active', last_verified_on: '2026-10-01', last_verified_result: 'Active' });
    const chi = (day: string, minutes: number, start: string, end: string, code = 'G0019') => signedNote(c.id, { program_id: partB.id, service_date: day, service_code: code, modifiers: null, duration_minutes: minutes, start_time: start, end_time: end, author_id: chwId, signed_by: chwId });
    const first = await chi('2026-10-05', 40, '09:00', '09:40');
    expect(first.line).toBeNull();
    const monthLines = async () => sql(`select id, service_code, units::float as units, status, minutes::float as minutes, check_results from o_service_line where member_id = $1 and monthly_key = 'chi:2026-10' and status <> 'non_billable' order by service_code`, [c.id]);
    let rowsNow = await monthLines();
    expect(rowsNow).toHaveLength(1);
    expect(rowsNow[0]).toMatchObject({ service_code: 'G0019', minutes: 40, status: 'held' });
    const codesOf = (r: any) => (r.check_results?.findings ?? []).filter((f: any) => f.level === 'hold').map((f: any) => f.code);
    expect(codesOf(rowsNow[0])).toEqual(expect.arrayContaining(['monthly_time_short', 'initiating_visit_missing']));
    // The initiating visit by the billing practitioner, without consent yet; then consent.
    const init = await make('monthly_service_setup', { member_id: c.id, family: 'chi', practitioner_id: clinicianId, initiating_visit_on: '2026-10-01' });
    await chi('2026-10-12', 30, '10:00', '10:30');
    rowsNow = await monthLines();
    expect(rowsNow[0]).toMatchObject({ minutes: 70, units: 1 });
    expect(codesOf(rowsNow[0])).toEqual(['consent_missing']);
    await expect(engine.updateRecord(ctx, 'monthly_service_setup', init.id, { consent_on: '2026-10-01' })).rejects.toThrow(/Consent type is required/);
    await engine.updateRecord(ctx, 'monthly_service_setup', init.id, { consent_on: '2026-10-01', consent_form: 'verbal', consent_by: chwId });
    // 125 minutes: the base code once and the add-on twice. Time that overlaps a PIN note the same morning is not counted twice.
    await chi('2026-10-20', 55, '14:00', '14:55');
    await signedNote(c.id, { program_id: partB.id, service_date: '2026-10-22', service_code: 'G0023', modifiers: null, duration_minutes: 30, start_time: '09:00', end_time: '09:30', author_id: chwId, signed_by: chwId });
    await chi('2026-10-22', 20, '09:10', '09:30');
    const time = await monthly.monthTime(ctx, c.id, 'chi', '2026-10');
    expect(time).toMatchObject({ total: 125, base: 1, addOn: 2 });
    expect(time.leftOut[0]!.why).toMatch(/Overlaps/);
    rowsNow = await monthLines();
    expect(rowsNow.map((r) => [r.service_code, r.units, r.status])).toEqual([['G0019', 1, 'ready'], ['G0022', 2, 'ready']]);
    expect((await read('service_line', rowsNow[0]!.id)).supervising_user_id).toBe(clinicianId);

    // Crossover: Medicare's remittance says it forwarded the claim, so the next payer is not billed again.
    const claim = built.claims[0]!;
    await sql(`update o_claim set status = 'adjudicated', crossover_forwarded_on = '2026-12-01' where id = $1`, [claim.id]);
    await expect(claims.createSecondaryClaim(ctx, claim.id)).rejects.toThrow(/forwarded this claim to the next payer/);
  });

  it('code tables by edition: a new release takes effect on its date, earlier editions never change, and a licensed set needs its license', async () => {
    const sets = await import('../../src/modules/billing/code-sets.js');
    const builtIn = (await sets.searchCodes(ctx, 'carc', '45', '2026-12-01')).codes.find((c) => c.code === '45')!;
    expect(builtIn.description).toMatch(/exceeds fee schedule/i);
    // A preview loads nothing and says what would change; a bad line stops the load.
    const table = 'Code,Description,Start,End\n45,ZZTEST new wording for forty-five,,\nZZ9,not a reason code\n';
    const preview = await sets.loadEdition(ctx, { set: 'carc', edition: 'ZZTEST 2027 update', effectiveFrom: '2027-01-01', text: table }, { preview: true });
    expect(preview).toMatchObject({ loaded: false, rows: 1, reworded: 1 });
    expect(preview.problems.join(' ')).toMatch(/Line 3/);
    expect((await sets.loadEdition(ctx, { set: 'carc', edition: 'ZZTEST 2027 update', effectiveFrom: '2027-01-01', text: table })).loaded).toBe(false);
    const good = '45,ZZTEST new wording for forty-five\n97,"ZZTEST bundled, with a comma",1/1/2027,12/31/2027\n';
    expect(await sets.loadEdition(ctx, { set: 'carc', edition: 'ZZTEST 2027 update', effectiveFrom: '2027-01-01', source: 'ZZTEST release notes', text: good })).toMatchObject({ loaded: true, rows: 2 });
    await expect(sets.loadEdition(ctx, { set: 'carc', edition: 'zztest 2027 UPDATE', effectiveFrom: '2027-06-01', text: good })).rejects.toThrow(/never overwritten/);
    // The day before it takes effect the old wording stands; from that day the new one does.
    expect(sets.codeMeaning(ctx.agency.id, 'carc', '45', '2026-12-31')).toMatchObject({ edition: 'Built into SupportSync' });
    expect(sets.codeMeaning(ctx.agency.id, 'carc', '45', '2027-01-01')).toMatchObject({ description: 'ZZTEST new wording for forty-five', edition: 'ZZTEST 2027 update' });
    expect(sets.codeMeaning(ctx.agency.id, 'carc', '97', '2028-02-01')).toMatchObject({ ended: true });
    // A later edition leaves the earlier one as it was.
    await sets.loadEdition(ctx, { set: 'carc', edition: 'ZZTEST 2028 update', effectiveFrom: '2028-01-01', text: '45,ZZTEST wording of 2028\n' });
    expect(sets.codeMeaning(ctx.agency.id, 'carc', '45', '2027-06-01')!.description).toBe('ZZTEST new wording for forty-five');
    expect(sets.codeMeaning(ctx.agency.id, 'carc', '45', '2028-06-01')!.description).toBe('ZZTEST wording of 2028');
    // A code missing from the edition in force falls back to the built-in list, so nothing reads as blank.
    expect(sets.codeMeaning(ctx.agency.id, 'carc', '16', '2028-06-01')!.edition).toBe('Built into SupportSync');
    // For checking a claim the rule is stricter: a code the edition in force does not list is not accepted, and one that has ended is not either.
    expect(sets.codeInForce(ctx.agency.id, 'carc', '16', '2026-06-01')).toBe(true);
    expect(sets.codeInForce(ctx.agency.id, 'carc', '16', '2027-06-01')).toBe(false);
    expect(sets.codeInForce(ctx.agency.id, 'carc', '97', '2027-06-01')).toBe(true);
    expect(sets.codeInForce(ctx.agency.id, 'carc', '97', '2028-02-01')).toBe(false);
    // CPT is licensed: no license reference, no load.
    await expect(sets.loadEdition(ctx, { set: 'cpt', edition: 'ZZTEST CPT', effectiveFrom: '2027-01-01', text: '99213,ZZTEST office visit\n' })).rejects.toThrow(/licensed by the American Medical Association/);
    expect((await sets.loadEdition(ctx, { set: 'cpt', edition: 'ZZTEST CPT', effectiveFrom: '2027-01-01', licenseReference: 'ZZTEST licence 1', text: '99213,ZZTEST office visit\n' })).loaded).toBe(true);
    const list = await sets.listCodeSets(ctx);
    expect(list.sets.find((x) => x.key === 'carc')!.editions.map((e) => e.edition)).toEqual(['ZZTEST 2028 update', 'ZZTEST 2027 update']);
  });

  it('answers every report from the records above', async () => {
    const figures = await import('../../src/modules/billing/figures.js');
    const denials = await figures.denialRate(ctx, '2026-12-01', '2026-12-31');
    expect(denials.denied).toBeGreaterThanOrEqual(2);
    expect(denials.rate).toBeGreaterThan(0);

    const dar = await figures.daysInAr(ctx);
    expect(dar.outstanding).toBeGreaterThan(0);
    expect(dar.daysInAr).toBeGreaterThan(0);
    const clean = await figures.firstPass(ctx, '2020-01-01', '2030-01-01');
    expect(clean.sent).toBeGreaterThan(5);
    expect(clean.cleanClaimRate).toBeGreaterThan(0);
    expect(clean.cleanClaimRate).toBeLessThan(100);
    const holds = await reports.holdsByReason(ctx);
    expect(holds.byFirstReason.map((h) => h.reason)).toEqual(expect.arrayContaining(['no_authorization', 'setup_incomplete']));
    const { periodChecklist } = await import('../../src/modules/billing/month-checklist.js'); const { closePeriod } = await import('../../src/modules/billing/month-end.js'); const checklist = await periodChecklist(ctx, '2026-11');
    expect(checklist.items.map((i) => i.key)).toEqual(expect.arrayContaining(['held_charges', 'draft_claims', 'open_follow_up', 'unreconciled_remittances']));
    expect(checklist.ready).toBe(false);
    await expect(closePeriod(ctx, '2026-11')).rejects.toThrow('Some items are still open');
  });

  it('serves the billing routes to a signed-in member', async () => {
    await import('../../src/objects/documents.js').catch(() => undefined);
    await import('../../src/objects/messaging.js').catch(() => undefined);
    const { buildApp } = await import('../../src/app.js');
    const app = await buildApp();
    const signIn = await app.inject({ method: 'POST', url: '/api/auth/sign-in/email', payload: { email: adminEmail, password: 'violet-Harbor-lamp-1!' } });
    expect(signIn.statusCode).toBe(200);
    const cookie = [signIn.headers['set-cookie']].flat().map((c) => String(c).split(';')[0]).join('; ');
    const headers = { cookie, 'x-agency-id': ctx.agency.id };
    const call = async (method: 'GET' | 'POST' | 'PATCH', path: string, payload?: unknown) => { const r = await app.inject({ method, url: `/api/billing${path}`, headers, ...(payload === undefined ? {} : { payload: payload as object }) }); return { status: r.statusCode, body: r.headers['content-type']?.toString().includes('json') ? r.json() : r.body, headers: r.headers }; };

    expect((await app.inject({ method: 'GET', url: '/api/billing/settings' })).statusCode).toBe(401);
    const settings = await call('GET', '/settings');
    expect(settings.status).toBe(200);
    expect(settings.body.settings).toMatchObject({ separationOfDuty: true, edi: { senderId: 'ZZTESTSENDER', usageIndicator: 'P' } });
    expect(settings.body.transports.map((t: any) => [t.key, t.ok])).toEqual([['download', true], ['stedi', Boolean(process.env.STEDI_API_KEY)], ['sftp', false]]);
    expect((await call('PATCH', '/settings', { noResponseDays: 45, edi: { contactPhone: '8055550100' } })).body.settings).toMatchObject({ noResponseDays: 45, edi: { senderId: 'ZZTESTSENDER', contactPhone: '8055550100' } });
    expect((await call('PATCH', '/settings', { edi: { usageIndicator: 'X' } })).status).toBe(400);

    const carc = await call('GET', '/reference/carc?q=197');
    expect(carc.body.codes).toEqual([{ code: '197', description: 'Precertification/authorization/notification/pre-treatment absent.' }]);
    expect((await call('GET', '/reference/place-of-service')).body.count).toBeGreaterThan(40);
    expect((await call('POST', '/units/preview', { rule: 'per_15_rule_of_8', minutes: 38, rate: 25 })).body).toMatchObject({ units: 3, price: { charge: 75, expected: 75 } });
    expect((await call('GET', '/queue')).body.charges.held).toBeGreaterThan(0);

    const m = await member();
    const { line } = await signedNote(m.member.id);
    const built = await call('POST', '/claims/build', { lineIds: [line!.id] });
    expect(built.status).toBe(201);
    const claimId = built.body.claims[0].id;
    const detail = await call('GET', `/claims/${claimId}`);
    expect(detail.body).toMatchObject({ claim: { status: 'draft' }, document: { totalCharge: 75 }, lines: [{ id: line!.id }] });
    expect((await call('POST', `/claims/${claimId}/scrub`)).body.result).toMatchObject({ passed: true, errors: [] });
    const blocked = await call('POST', `/claims/${claimId}/approve`, { acknowledgeWarnings: true, reason: 'ZZTEST: warnings checked against the note' });
    expect(blocked).toMatchObject({ status: 403, body: { message: expect.stringMatching(/than the requester must approve|someone else must approve/) } });
    expect((await call('GET', `/claims/${claimId}/837`)).body).toMatchObject({ valid: true, errors: [] });
    expect((await call('GET', `/claims/${claimId}/cms1500`)).body.boxes.length).toBeGreaterThanOrEqual(33);
    expect((await call('GET', `/claims/${claimId}/worksheet`)).body.lines).toHaveLength(1);
    expect((await call('GET', `/claims/${claimId}/invoice`)).body).toMatchObject({ sent: false, 'Invoice Amount': '75.00' });
    expect((await call('GET', `/claims/${claimId}/filing`)).body.status).toMatchObject({ deadline: '2027-05-31' });

    await claims.approveClaim(approver, claimId, { acknowledgeWarnings: true, reason: 'ZZTEST: warnings checked against the note' });
    const batch = await call('POST', '/batches', { claimIds: [claimId] });
    expect(batch.status).toBe(201);
    expect(batch.body.batch.file_content).toBeUndefined();
    const file = await call('GET', `/batches/${batch.body.batch.id}/file`);
    expect(file.headers['content-disposition']).toContain('-837P.edi');
    expect(file.headers['x-file-sha256']).toBe(batch.body.batch.file_sha256);
    expect(String(file.body)).toMatch(/^ISA\*00\*/);
    expect((await call('POST', `/batches/${batch.body.batch.id}/transmit`, {})).body).toMatchObject({ batch: { status: 'transmitted' }, results: [{ ok: true }] });
    expect((await call('POST', `/batches/${batch.body.batch.id}/transmit`, {})).status).toBe(409);

    const number = detail.body.claim.number;
    const parsed = await call('POST', '/edi/parse', { content: remit('EFT-HTTP', 75, [`CLP*${number}*1*75*75*0*MC*PCN-H*11*1~`, 'SVC*HC:G9008:U1*75*75**3~', 'DTM*472*20261103~']) });
    expect(parsed.body).toMatchObject({ kind: '835', parsed: [{ balanced: true, payment: { amount: 75 } }] });
    const imported = await call('POST', '/edi/import', { content: remit('EFT-HTTP', 75, [`CLP*${number}*1*75*75*0*MC*PCN-H*11*1~`, 'SVC*HC:G9008:U1*75*75**3~', 'DTM*472*20261103~']), fileName: 'era.835' });
    expect(imported.status).toBe(201);
    expect(imported.body.summary.remittances[0]).toMatchObject({ posted: 1, unmatched: 0 });
    const remittance = await call('GET', `/remittances/${imported.body.summary.remittances[0].remittanceId}`);
    expect(remittance.body).toMatchObject({ hasFile: true, unmatched: [], lines: [{ paid: 75, claimStatusMeaning: 'Processed as Primary' }] });
    expect((await call('POST', '/edi/import', { content: 'ISA*00*not a real file at all~' })).status).toBe(400);

    for (const path of ['/write-offs/pending', `/members/${m.member.id}/balance`, `/members/${m.member.id}/statement`]) {
      expect([path, (await call('GET', path)).status]).toEqual([path, 200]);
    }
    expect((await call('POST', '/charges', { member_id: m.member.id, service_date: '2026-11-03', service_code: 'G0506', units: 1 })).body.message).toContain('not in the code library');
    expect((await call('POST', `/claims/${claimId}/void`, { reason: 'x' })).status).toBe(400);

    // Billing setup change control through the record routes: protected fields are staged, other fields save at once.
    const record = async (method: 'PATCH', path: string, payload: object) => { const r = await app.inject({ method, url: `/api/o/${path}`, headers, payload }); return { status: r.statusCode, body: r.json() }; };
    const noSource = await record('PATCH', `payer_contract/${contract.id}`, { correction_days: 77 });
    expect(noSource.status).toBe(400);
    expect(noSource.body.message).toContain('source document');
    // A refused save writes nothing at all and names the field, also when other fields of the same form could have been saved.
    for (const [path, plain, guarded, field] of [[`payer_contract/${contract.id}`, { notes: 'ZZTEST must not stay' }, { correction_days: 77 }, '_source'], [`payer/${payer.id}`, { notes: 'ZZTEST must not stay' }, { timely_filing_days: 77 }, 'change_source'], [`billing_provider/${provider.id}`, { phone: '8055550177' }, { taxonomy: '261QR0405X' }, 'change_source']] as const) {
      const [object, id] = path.split('/') as [string, string]; const before = await read(object, id); const refused = await record('PATCH', path, { ...plain, ...guarded });
      expect([path, refused.status, refused.body.fields?.[0]?.path]).toEqual([path, 400, field]);
      const after = await read(object, id); for (const k of [...Object.keys(plain), ...Object.keys(guarded)]) expect([path, k, after[k] ?? null]).toEqual([path, k, before[k] ?? null]);
    }
    const terms = await record('PATCH', `payer_contract/${contract.id}`, { correction_days: 77, notes: 'ZZTEST note saved at once', _source: 'ZZTEST contract, page 9', _effective_date: '2027-01-01' });
    expect(terms.status).toBe(202);
    expect(terms.body._pending).toContain('Sent for approval as change BC-');
    expect(await read('payer_contract', contract.id)).toMatchObject({ notes: 'ZZTEST note saved at once' });
    expect((await read('payer_contract', contract.id)).correction_days).not.toBe(77);
    const npi = await record('PATCH', `billing_provider/${provider.id}`, { npi: '1234567893', taxonomy: '261QR0405X', change_source: 'ZZTEST enrollment letter, page 1' });
    expect(npi.status).toBe(202);
    const [staged] = await sql(`select after, source_reference, effective_date::text from o_billing_change where record_id = $1 order by created_at desc limit 1`, [provider.id]);
    expect(staged).toMatchObject({ after: { taxonomy: '261QR0405X' }, source_reference: 'ZZTEST enrollment letter, page 1' });
    expect((await sql(`select change_source from o_billing_provider where id = $1`, [provider.id]))[0]!.change_source).toBeNull();
    const add = async (payload: object) => { const r = await app.inject({ method: 'POST', url: '/api/o/billing_provider', headers, payload }); return { status: r.statusCode, body: r.json() }; };
    const providerFields = { legal_name: 'ZZTEST Second Entity', npi: '1245319599', tax_id: '987654321', street: '1 Test Way', city: 'Santa Maria', state: 'CA', zip: '93454-0002' };
    expect((await add(providerFields)).status).toBe(400);
    const added = await add({ ...providerFields, change_source: 'ZZTEST IRS letter, page 1' });
    expect(added.status).toBe(201);
    expect(added.body).toMatchObject({ evidence_reference: 'ZZTEST IRS letter, page 1' });
    await app.close();
  }, 120_000);
  it('holds an ECM charge until the member is enrolled, releases it then, and counts money at stake once', async () => {
    const m = await member();
    const episode = await make('episode', { member_id: m.member.id, program_id: program.id, payer_id: payer.id, stage: 'outreach', engagement_status: 'accepted', engagement_status_date: '2026-11-01' });
    const { line } = await signedNote(m.member.id, { episode_id: episode.id });
    expect(await read('service_line', line!.id)).toMatchObject({ status: 'held', hold_reason: 'member_not_enrolled' });
    const total = (await reports.workQueues(ctx)).atStake;
    // Near its filing deadline as well as on hold: two queues, one charge.
    await sql(`update o_service_line set filing_deadline = service_date where id = $1`, [line!.id]);
    expect((await reports.workQueues(ctx)).atStake).toBeCloseTo(total, 2);
    await sql(`update o_episode set stage = 'enrolled', enrolled_on = '2026-11-01', benefit_start = '2026-11-01' where id = $1`, [episode.id]);
    await (await import('../../src/modules/billing/lines.js')).recheckLine(ctx, line!.id);
    expect((await read('service_line', line!.id)).hold_reason).not.toBe('member_not_enrolled');
  });
  it('one encounter makes one charge: a reached attempt written up in a signed note is billed on the note, and holds become one fixes to-do per person', async () => {
    const m = await member();
    // The in-person attempt reached her, the same morning the clinician wrote the contact up.
    const attempt = await make('outreach_attempt', { member_id: m.member.id, attempted_at: '2026-11-03T17:00:00Z', method: 'in_person', outcome: 'reached', staff_id: clinicianId, billable: true, place_of_service: '12' });
    const [attemptLine] = await sql(`select id from o_service_line where outreach_attempt_id = $1`, [attempt.id]);
    expect(attemptLine).toBeDefined();
    const { line } = await signedNote(m.member.id, { signed_at: '2026-11-03T19:00:00Z' });
    expect(line!.status).not.toBe('non_billable');
    expect(await read('service_line', attemptLine!.id)).toMatchObject({ status: 'non_billable' });
    expect(String((await read('service_line', attemptLine!.id)).non_billable_reason)).toMatch(/billed on note/);
    // A second contact later the same day is its own encounter.
    const separate = await make('outreach_attempt', { member_id: m.member.id, attempted_at: '2026-11-03T22:00:00Z', method: 'in_person', outcome: 'reached', staff_id: clinicianId, billable: true, place_of_service: '12' });
    expect(await sql(`select id from o_service_line where outreach_attempt_id = $1 and deleted_at is null`, [separate.id])).toHaveLength(1);
    // An attempt logged afterwards for the same written-up contact makes no charge at all.
    const late = await make('outreach_attempt', { member_id: m.member.id, attempted_at: '2026-11-03T17:05:00Z', method: 'in_person', outcome: 'reached', staff_id: clinicianId, billable: true, place_of_service: '12' });
    expect(await sql(`select id from o_service_line where outreach_attempt_id = $1`, [late.id])).toEqual([]);
    // Hold to-dos: one "Billing fixes" to-do per person, in words, never one per hold or a raw code.
    const fixes = await sql<{ subject: string }>(`select subject from o_task where agency_id = $1 and source = 'Billing' and status not in ('done','cancelled')`, [ctx.agency.id]);
    expect(fixes.filter((t) => /^Billing hold on/.test(t.subject))).toEqual([]);
    expect(fixes.every((t) => !/[a-z]+_[a-z_]+/.test(t.subject))).toBe(true);
    const owners = await sql<{ assignee_id: string; n: number }>(`select assignee_id, count(*)::int as n from o_task where agency_id = $1 and source = 'Billing' and subject like 'Billing fixes:%' and status not in ('done','cancelled') group by 1`, [ctx.agency.id]);
    expect(owners.every((o) => o.n === 1)).toBe(true);
    // Keep the report totals below as they were: this charge leaves the queues.
    await lines.setNonBillable(ctx, line!.id, 'Test record for the encounter rule');
  });

  it('institutional billing: revenue-coded charges become an 837I and UB-04, with standing values, checks, a replacement and a payment', async () => {
    const plan = await make('payer', { name: 'ZZTEST Facility Plan', type: 'commercial', status: 'active', payer_id: 'ZZ837', edi_receiver_id: '953865999', claim_route: 'edi_837p', correction_method: 'electronic_replacement' });
    await useRoute(plan.id, 'direct_edi');
    const agreement = await make('payer_contract', { name: 'ZZTEST facility contract', payer_id: plan.id, program_id: null, billing_provider_id: provider.id, effective_from: '2026-01-01', unit_rule: 'per_day', auth_required: false, claim_form: '837i', terms_confirmed: true, claim_grouping: 'member_month', facility_defaults: { bill_type: '861', admission_type: '3', point_of_origin: '1' } });
    expect((await read('payer_contract', agreement.id)).facility_defaults).toMatchObject({ bill_type: '0861' });
    await expect(make('payer_contract', { name: 'ZZTEST bad', payer_id: plan.id, effective_from: '2027-01-01', facility_defaults: { revenue_code: '90' } })).rejects.toThrow(/revenue code has 4 digits/i);
    await expect(make('rate', { contract_id: agreement.id, payment_basis: 'per_unit', amount: 10, effective_from: '2026-01-01' })).rejects.toThrow(/procedure code or a revenue code/);
    await make('rate', { contract_id: agreement.id, revenue_code: '1001', description: 'ZZTEST day', payment_basis: 'per_unit', amount: 300, effective_from: '2026-01-01' });
    const m = await make('member', { first_name: 'Alma', last_name: 'Zztestfacility', date_of_birth: '1961-03-14', sex_at_birth: 'F', status: 'active', street: '200 Sample Ave', city: 'Santa Maria', state: 'CA', zip: '93454' });
    await make('coverage', { member_id: m.id, payer_id: plan.id, member_number_text: 'ZZF1', effective_date: '2026-01-01', rank: 1, status: 'active', last_verified_on: '2026-11-01', last_verified_result: 'active' });
    const charge = await lines.createCharge(ctx, { member_id: m.id, service_date: '2026-11-03', revenue_code: '1001', units: 2, payer_id: plan.id, diagnoses: ['F32.9'], place_of_service: '11', rendering_user_id: clinicianId } as any);
    expect(charge).toMatchObject({ service_code: null, revenue_code: '1001' });
    // Two units on one day under a per-day rule wait for billing.
    expect(findings(charge as RecordRow)).toEqual(['units_changed']); expect(findings(await claims.acceptCheck(ctx, charge.id, 'units_changed', 'ZZTEST two stays') as RecordRow)).toEqual([]);
    expect(n2(charge.charge)).toBe(600);

    const claim = (await claims.buildClaims(ctx, { lineIds: [charge.id] })).claims[0]!;
    expect(claim.form).toBe('837i');
    const missing = (await claims.scrub(ctx, claim.id)).errors.map((e: any) => e.code);
    expect(missing).toEqual(expect.arrayContaining(['admission_date', 'discharge_status', 'attending_provider', 'admitting_diagnosis']));
    // Filled-in values show where they came from; an entry on the claim wins over them.
    const before = (await claims.facilityForm(ctx, claim))!;
    expect(before.sources).toMatchObject({ bill_type: 'contract', statement_from: 'charges', medical_record_number: 'member' });
    await claims.saveFacility(ctx, claim.id, { facility: { ...before.values, admission_date: '2026-11-03', admission_hour: '09', discharge_status: '30', admitting_diagnosis: 'F32.9', attending: { user_id: clinicianId }, occurrences: [{ code: '11', date: '2026-11-01' }] } });
    const saved = await read('claim', claim.id);
    expect(Object.keys(saved.facility as object)).not.toContain('bill_type');
    expect((saved.scrub_results as any).errors).toEqual([]);
    await claims.approveClaim(approver, claim.id, { acknowledgeWarnings: true, reason: 'ZZTEST checked' });
    await expect(claims.saveFacility(ctx, claim.id, { facility: { drg: '885' } })).rejects.toThrow(/draft/);
    const batch = await claims.createBatch(approver, { claimIds: [claim.id] });
    expect(String(batch.file_name)).toMatch(/-837I\.edi$/);
    expect(String(batch.file_content)).toContain('005010X223A2');
    expect(String(batch.file_content)).toContain('SV2*1001**600*UN*2~');
    await claims.transmitBatch(approver, batch.id);

    // The payer answers by revenue code (NU), and the payment finds its line.
    await inbound.importEdi(ctx, remit(`FAC${Date.now()}`, 600, [`CLP*${claim.number}*1*600*600**12*PCNFAC*86*1~`, 'NM1*QC*1*ZZTESTFACILITY*ALMA****MI*ZZF1~', 'SVC*NU:1001*600*600**2~', 'DTM*472*20261103~', 'AMT*B6*600~']).replace('REF*2U*95386~', 'REF*2U*ZZ837~'), { post: true } as any);
    expect(n2((await read('service_line', charge.id)).paid)).toBe(600);

    const next = await claims.replaceClaim(approver, claim.id, 'ZZTEST: wrong discharge status') as any;
    const replacement = next.claim ?? next;
    expect(replacement).toMatchObject({ form: '837i', frequency: '7' });
    expect((await claims.facilityForm(ctx, replacement))!.values.admission_date).toBe('2026-11-03');
    await expect(claims.saveFacility(ctx, replacement.id, { form: '837p' })).rejects.toThrow(/same billing type/);
    expect((await claims.preview837(ctx, replacement.id)).text).toContain('CLM*' + replacement.number + '*600***86:A:7*');
  });

  const act = async (who: Ctx, name: string, input: unknown = {}) => (await (await import('../../src/platform/actions.js')).runAction(who, name, input)) as any;

  it('posts a payment batch only when it balances, and a member with Medi-Cal cannot be in one', async () => {
    await import('../../src/modules/billing/payment-batches.js');
    const one = await sentClaim({ service_date: '2026-11-19' }); const two = await sentClaim({ service_date: '2026-11-20' });
    const b = await act(ctx, 'save_payment_batch', { name: 'Mail', deposit_date: '2026-12-15', control_total: 150, control_count: 2 }); const id = b.batch.id;
    await expect(act(ctx, 'add_batch_payment', { batch_id: id, kind: 'payer', payer_id: payer.id, amount: 75, method: 'check', payment_date: '2026-12-14' })).rejects.toMatchObject({ fields: [{ path: 'reference' }] });
    await expect(act(ctx, 'add_batch_payment', { batch_id: id, kind: 'member', member_id: one.member.id, amount: 75, method: 'cash', payment_date: '2026-12-14' })).rejects.toMatchObject({ fields: [{ path: 'member_id' }] });
    const add = (reference: string) => act(ctx, 'add_batch_payment', { batch_id: id, kind: 'payer', payer_id: payer.id, amount: 75, method: 'check', reference, payment_date: '2026-12-14' });
    await add('PB-1'); const full = await add('PB-2'); await expect(add('PB-2')).rejects.toThrow('already in a batch');
    expect(full.check).toMatchObject({ ok: false, entered: 150, checks: 2 }); await expect(act(ctx, 'post_payment_batch', { batch_id: id })).rejects.toThrow('add the claims it pays');
    const { attachToBatch } = await import('../../src/modules/billing/payment-batches.js');
    for (const [i, c] of [one, two].entries()) { const r = await posting.createManualRemittance(ctx, { payerId: payer.id, paymentDate: '2026-12-14', paymentReference: `PB-${i + 1}`, totalPaid: 75, post: false, lines: [{ claimId: c.claimId, paid: 75 }] }); await attachToBatch(ctx, full.items[i].id, r.remittance); }
    expect(n2((await read('service_line', one.lineId)).paid)).toBe(0);
    const posted = await act(ctx, 'post_payment_batch', { batch_id: id }); expect(posted.batch).toMatchObject({ status: 'posted' }); expect(n2((await read('service_line', one.lineId)).paid)).toBe(75); expect(n2((await read('service_line', two.lineId)).paid)).toBe(75);
    await expect(act(ctx, 'post_payment_batch', { batch_id: id })).rejects.toThrow('posted'); await expect(act(ctx, 'remove_batch_payment', { item_id: full.items[0].id })).rejects.toThrow('posted');
  });

  it('counts the same open balances in the list, the aging report and days in A/R: only what a payer has', async () => {
    await import('../../src/modules/billing/balances.js'); const figures = await import('../../src/modules/billing/figures.js'); const same = async () => { const list = await act(ctx, 'list_open_balances', { self_pay: false }); const aging = await figures.openBalance(ctx); const days = (await figures.daysInAr(ctx)).outstanding; expect(list.total).toBeCloseTo(aging, 2); expect(days).toBeCloseTo(aging, 2); return { list, total: aging }; };
    const one = await sentClaim({ service_date: '2026-11-19' }); const before = await same(); expect(before.list.balances.some((b: any) => b.id === one.lineId)).toBe(true);
    // Taken back to a draft, or turned back before processing: work for the biller, not money a payer has.
    for (const [status, sent] of [['draft', null], ['approved', null], ['rejected', '2026-11-20']]) { await sql(`update o_claim set status = $2, submitted_at = $3 where id = $1`, [one.claimId, status, sent]); const now = await same(); expect(now.total, String(status)).toBeCloseTo(before.total - 75, 2); expect(now.list.balances.some((b: any) => b.id === one.lineId), String(status)).toBe(false); }
    await sql(`update o_claim set status = 'submitted', submitted_at = '2026-11-20' where id = $1`, [one.claimId]); expect((await same()).total).toBeCloseTo(before.total, 2);
  });

  it('writes off many balances with one reason, only after another person approves the set', async () => {
    await import('../../src/modules/billing/balances.js');
    const claimsMade = [await sentClaim({ service_date: '2026-11-21' }), await sentClaim({ service_date: '2026-11-22' })]; const ids = claimsMade.map((c) => c.lineId);
    const open = (await act(ctx, 'list_open_balances', { payer_id: payer.id, max_balance: 80 })).balances.map((x: any) => x.id); expect(open).toEqual(expect.arrayContaining(ids));
    const asked = await act(ctx, 'request_write_offs', { service_line_ids: ids, reason: 'other', notes: 'ZZTEST small balances' }); expect(asked).toMatchObject({ requested: 2, total: 150 });
    expect((await act(ctx, 'list_open_balances', {})).balances.some((x: any) => ids.includes(x.id))).toBe(false);
    const requests = (await sql(`select id from o_billing_transaction where request_group = $1`, [asked.group])).map((r) => r.id);
    await expect(act(ctx, 'decide_write_offs', { ids: requests, approve: true })).rejects.toThrow(/someone else/i); expect(n2((await read('service_line', ids[0]!)).balance)).toBe(75);
    expect(await act(approver, 'decide_write_offs', { ids: requests, approve: true })).toMatchObject({ done: 2 }); expect(n2((await read('service_line', ids[0]!)).balance)).toBe(0);
  });

  it('puts accident, illness, hospital and screening details on the claim, the file and the form', async () => {
    await import('../../src/modules/billing/claim-extra.js'); const { cms1500 } = await import('../../src/modules/billing/forms.js');
    const m = await member(); const { line } = await signedNote(m.member.id, { service_date: '2026-11-24' }); const claim = (await claims.buildClaims(ctx, { lineIds: [line!.id] })).claims[0]!;
    const save = (more: object) => act(ctx, 'save_claim_information', { claim_id: claim.id, ...more });
    await expect(save({ accident_type: 'auto', accident_date: '2026-11-01' })).rejects.toMatchObject({ fields: [{ path: 'accident_state' }] }); await expect(save({ admitted_on: '2026-11-05', discharged_on: '2026-11-02' })).rejects.toMatchObject({ fields: [{ path: 'discharged_on' }] });
    await save({ accident_type: 'auto', accident_date: '2026-11-01', accident_state: 'CA', onset_date: '2026-11-01', unable_from: '2026-11-02', unable_to: '2026-11-09', admitted_on: '2026-11-02', discharged_on: '2026-11-04', referral_number: 'REF77', epsdt: true, epsdt_referral: 'ST', claim_note: 'Records sent' });
    const doc = await claims.buildClaimDoc(ctx, await read('claim', claim.id)); const text = edi.claimSegments(doc, { date: '2026-12-01', time: '0900' } as never, '0001').join('~');
    expect(text).toMatch(/CLM\*[^~]*\*Y\*A\*Y\*Y\*\*AA:::CA/); expect(text).toContain('DTP*431*D8*20261101~DTP*439*D8*20261101~DTP*314*RD8*20261102-20261109~DTP*435*D8*20261102~DTP*096*D8*20261104~REF*9F*REF77');
    expect(text.indexOf('NTE*ADD*Records sent')).toBeLessThan(text.indexOf('CRC*ZZ*Y*ST~HI*')); expect(text).toMatch(/SV1\*HC:[^~]*\*1(:\d)*\*\*\*\*Y~/);
    const form = cms1500(doc); const box = (k: string) => form.boxes.find((x) => x.box === k)?.value; expect([box('10b'), box('19'), form.lines[0]!['24H_epsdt']]).toEqual(['Yes (CA)', 'Records sent', 'ST']);
    await save({ accident_type: null, epsdt: false }); expect(edi.claimSegments(await claims.buildClaimDoc(ctx, await read('claim', claim.id)), { date: '2026-12-01', time: '0900' } as never, '0001').join('~')).not.toMatch(/AA:|CRC|DTP\*439/);
  });

  it('checks the members of upcoming appointments by itself, once a day, and not one checked this week', async () => {
    const svc = await import('../../src/modules/eligibility/service.js'); const a = await member({ verified: false }); const b = await member({ verified: false });
    const cal = await make('calendar', { name: 'ZZTEST elig', type: 'team' }); const at = new Date('2026-12-22T17:00:00Z');
    for (const [m, when] of [[a, '2026-12-23T18:00:00Z'], [b, '2026-12-28T18:00:00Z']] as const) await make('calendar_event', { title: 'ZZTEST', kind: 'appointment', status: 'scheduled', calendar_id: cal.id, member_id: m.member.id, start_at: when, end_at: new Date(Date.parse(when) + 3_600_000).toISOString() });
    const run = (d: Date) => svc.runAppointmentCheck(d, {}, { agencyIds: [ctx.agency.id], start: false });
    expect(await run(new Date('2026-12-22T11:00:00Z'))).toHaveLength(0);
    const [batch] = await run(at); const items = (await read('eligibility_batch', batch!)).items as any[]; expect(items.map((i) => i.member_id)).toEqual([a.member.id]); expect(await run(at)).toHaveLength(0);
  });

  it('puts the drug on the claim, holds a charge by hand and releases it', async () => {
    const { runAction } = await import('../../src/platform/actions.js'); await import('../../src/modules/billing/charge-extras.js'); const act = (name: string, input: unknown) => runAction(ctx, name, input) as Promise<any>;
    const m = await member(); const line = (await signedNote(m.member.id, { service_date: '2026-11-17' })).line!;
    await expect(act('set_charge_drug', { charge_id: line.id, ndc: '0002-6400-48', quantity: 1, unit: 'UN' })).rejects.toThrow('10 digits'); await expect(act('set_charge_drug', { charge_id: line.id, ndc: '00026-4000-48', unit: 'UN' })).rejects.toThrow('Quantity is required');
    expect((await act('set_charge_drug', { charge_id: line.id, ndc: '00026-4000-48', quantity: 2.5, unit: 'ML' })).charge).toMatchObject({ ndc: '00026400048', ndc_unit: 'ML' });
    const before = (await read('service_line', line.id)).status; await expect(act('hold_charge', { charge_id: line.id, reason: 'nope' })).rejects.toThrow('from the list');
    const held = (await act('hold_charge', { charge_id: line.id, reason: 'supervisor_review', note: 'ZZTEST invoice' })).charge; expect(held).toMatchObject({ status: 'held', hold_reason: 'supervisor_review' }); expect(held.hold_detail).toContain('ZZTEST invoice');
    const lines = await import('../../src/modules/billing/lines.js'); expect((await lines.recheckLine(ctx, line.id)).status).toBe('held');
    const free = (await act('release_charge', { charge_id: line.id })).charge; expect(free.status).toBe(before); expect(before).toBe('ready'); await expect(act('release_charge', { charge_id: line.id })).rejects.toThrow('isn’t on a manual hold');
    // The payer's own number for the agency goes on the claim only while its approved enrollment says so.
    const claims = await import('../../src/modules/billing/claims.js'); await make('payer_enrollment', { kind: 'group', payer_id: line.payer_id, status: 'approved', effective_date: '2026-01-01', provider_number: 'ZZP123', on_claims: true });
    const claim = (await sql(`insert into o_claim (agency_id, number, payer_id, member_id, status, frequency) values ($1, 'ZZCLM-DRUG', $2, $3, 'draft', '1') returning *`, [ctx.agency.id, line.payer_id, m.member.id]))[0]!; await sql(`update o_service_line set claim_id = $1 where id = $2`, [claim.id, line.id]);
    const doc = await claims.buildClaimDoc(ctx, claim); expect(doc.lines[0]!.drug).toEqual({ ndc: '00026400048', quantity: 2.5, unit: 'ML' }); expect(doc.billingProvider.payerProviderNumber).toBe('ZZP123');
    await expect(act('set_charge_drug', { charge_id: line.id, ndc: null })).rejects.toThrow('on a claim'); await sql(`update o_payer_enrollment set end_date = '2026-02-01' where provider_number = 'ZZP123'`, []); expect((await claims.buildClaimDoc(ctx, claim)).billingProvider.payerProviderNumber).toBeNull();
    await sql(`update o_service_line set claim_id = null where id = $1`, [line.id]); await sql(`delete from o_claim where id = $1`, [claim.id]); await sql(`delete from o_payer_enrollment where provider_number = 'ZZP123'`, []);
  }, 60_000);

  it('forecasts booked visits from the contract, saves nothing, and moves credit between members', async () => {
    const { runAction } = await import('../../src/platform/actions.js'); const act = (name: string, input: unknown) => runAction(ctx, name, input) as Promise<any>; const { addDays, agencyToday } = await import('../../src/lib/agency-date.js'); const day = addDays(agencyToday(ctx), 3);
    const a = await member(); const b = await member(); const cal = await make('calendar', { name: 'ZZTEST forecast', type: 'team' }); const at = (d: string, h: number) => new Date(`${d}T${String(h).padStart(2, '0')}:00:00Z`).toISOString();
    const visit = (over: Record<string, unknown>) => make('calendar_event', { title: 'ZZTEST', kind: 'appointment', status: 'scheduled', calendar_id: cal.id, member_id: a.member.id, staff_id: chwId, program_id: program.id, payer_id: payer.id, billable: true, start_at: at(day, 18), end_at: at(day, 19), ...over });
    await visit({}); await visit({ start_at: at(day, 20), end_at: at(day, 21), status: 'cancelled_by_member' }); await visit({ member_id: b.member.id, start_at: at(day, 21), end_at: at(day, 22), payer_id: payer2.id }); await visit({ member_id: b.member.id, start_at: at(day, 22), end_at: at(day, 23), billable: false });
    const count = async () => (await sql(`select count(*)::int as n from o_service_line where agency_id = $1`, [ctx.agency.id]))[0]!.n; const n = await count(); const r = await act('get_expected_charges', { days: 14 }); expect(await count()).toBe(n);
    const mine = r.visits.filter((v: any) => [a.member.id, b.member.id].includes(v.member_id)); expect(mine).toHaveLength(2); expect(mine[0]).toMatchObject({ code: 'G9012', missing: null }); expect(mine[0].charge).toBeGreaterThan(0); expect(mine[1]).toMatchObject({ missing: 'No contract', charge: null }); expect(r.weeks).toHaveLength(2);
    await act('transfer_member_credit', { from_member_id: a.member.id, to_member_id: b.member.id, amount: 5, reason: 'ZZTEST' }).then(() => { throw new Error('moved'); }, (e) => expect(e.message).toMatch(/0\.00 of credit/));
    await make('billing_transaction', { type: 'member_credit', status: 'posted', amount: 40, posted_on: agencyToday(ctx), member_id: a.member.id }); const t = await act('transfer_member_credit', { from_member_id: a.member.id, to_member_id: b.member.id, amount: 15, reason: 'ZZTEST paid for both' }); expect(t).toMatchObject({ from_credit: 25, to_credit: 15 });
    const entries = await sql(`select amount::float as amount, reason_text from o_billing_transaction where reference = $1 order by amount`, [t.reference]); expect(entries.map((e: any) => e.amount)).toEqual([-15, 15]); expect(JSON.stringify(entries)).not.toContain(String(a.member.last_name));
    await expect(act('transfer_member_credit', { from_member_id: a.member.id, to_member_id: a.member.id, amount: 1, reason: 'ZZTEST' })).rejects.toThrow('different member');
  }, 60_000);

  it('never gives a real agency an answer from a stand-in for the plan', async () => {
    const authMod = await import('../../src/modules/billing/auth-request.js'); const status = await import('../../src/modules/billing/status-inquiry.js'); const elig = await import('../../src/modules/eligibility/service.js'); const { isFictionalOnly } = await import('../../src/modules/platform-console/tenant-info.js');
    const settings = { ...(ctx.agency.settings as object), platform: { kind: 'production', baaReference: 'ZZTEST-BAA' } }; const real = { ...ctx, agency: { ...ctx.agency, settings } } as Ctx; expect(isFictionalOnly(real.agency)).toBe(false);
    const m = await member({ auth: false }); const draft = await make('authorization', { member_id: m.member.id, payer_id: payer.id, program_id: program.id, status: 'draft', diagnosis_code: 'Z59.00' }); const day = '2026-12-01';
    await expect(authMod.requestAuthorization(real, { authorizationId: draft.id, units: 60, startDate: day, endDate: '2027-05-31' })).rejects.toThrow('nothing was sent'); expect((await read('authorization', draft.id)).status).toBe('draft');
    const { claim } = await sentClaim() as any; if (claim) await expect(status.inquireStatus(real, [claim.id])).rejects.toThrow('nothing was sent');
    expect(elig.transportFor({ eligibility_transport: 'simulator' }, elig.eligibilitySettings(real))).toBe('manual'); expect(elig.transportFor({ eligibility_transport: 'simulator' }, elig.eligibilitySettings(ctx))).toBe('simulator');
  });

  it('sends an electronic batch only when everything allows it, and says simulated or stopped where nothing left', async () => {
    const { registerTransport } = await import('../../src/modules/billing/transports.js'); const { allowSending } = await import('../sending.js'); const left: string[] = []; registerTransport({ key: 'sftp', label: 'ZZTEST folder', ready: () => ({ ok: true, message: '' }), send: async (file: { name: string }) => { left.push(file.name); return { ok: true, message: 'Placed', reference: file.name }; } } as never);
    const was = (await sql(`select settings->'platform' as p from agency where id = $1`, [ctx.agency.id]))[0]!.p; const set = (p: unknown) => sql(`update agency set settings = jsonb_set(settings, '{platform}', $2::jsonb) where id = $1`, [ctx.agency.id, JSON.stringify(p)]);
    const m = await member(); const { line } = await signedNote(m.member.id); const claim = (await claims.buildClaims(ctx, { lineIds: [line!.id] })).claims[0]!; await claims.approveClaim(approver, claim.id, { acknowledgeWarnings: true, reason: 'ZZTEST: warnings checked against the note' }); const batch = async (key: string) => claims.createBatch(approver, { claimIds: [claim.id], transport: 'sftp', idempotencyKey: `zz-gate-${key}` });
    try {
      await set({ kind: 'demo' }); const one = await batch('1'); const sim = await claims.transmitBatch(approver, one.id); expect(sim.batch).toMatchObject({ status: 'simulated', sent_at: null }); expect(sim.results[0]).toMatchObject({ ok: false, message: expect.stringContaining('Simulated') }); expect(left).toEqual([]); expect(await read('claim', claim.id)).toMatchObject({ status: 'approved', batch_id: null }); expect((await sql(`select status, sent_at from o_claim_submission where batch_record_id = $1`, [one.id]))[0]).toMatchObject({ status: 'simulated', sent_at: null }); await expect(claims.transmitBatch(approver, one.id)).rejects.toThrow('simulated');
      await set({ kind: 'production', baaReference: 'ZZTEST' }); const two = await batch('2'); const stop = await claims.transmitBatch(approver, two.id); expect(stop.batch).toMatchObject({ status: 'stopped', error: expect.stringContaining('not switched on') }); expect(left).toEqual([]); expect(await read('claim', claim.id)).toMatchObject({ status: 'approved' });
      await allowSending(ctx.agency.id); expect((await claims.transmitBatch(approver, two.id)).batch.status).toMatch(/transmitted|test_sent/); expect(left).toHaveLength(1);
    } finally { if (was) await set(was); else await sql(`update agency set settings = settings - 'platform' where id = $1`, [ctx.agency.id]); }
  });

  it('knows the claims and balances an agency brought from its prior system, and keeps them apart from its own', async () => {
    const m = await member(); const kept = (o: string, data: Record<string, unknown>) => engine.createRecord(ctx, o, { ...data, [SYSTEM]: true }, { system: true, skipHooks: true } as never); await kept('legacy_claim', { member_id: m.member.id, payer_id: payer.id, claim_number: '5001', payer_claim_number: 'P-77', status: 'paid', service_date: '2026-11-03', service_code: 'G9008', modifiers: ['U1'], billed: 125, balance: 0, source_system: 'ZZTEST OldEHR' });
    const { line } = await signedNote(m.member.id); const again = await read('service_line', line!.id); expect(findings(again)).toContain('possible_duplicate'); expect(JSON.stringify(again.check_results)).toContain('payer claim P-77');
    const other = await signedNote((await member()).member.id); const [project] = await sql(`insert into mig_project (agency_id, name, source_system, source_zone, kind, cutover_on, lead_id, settings, billing, created_by_name, created_at, updated_at) values ($1,'ZZ','ZZTEST OldEHR','UTC','fictional','2026-12-01',$2,'{}',$3,'ZZ',now(),now()) returning id`, [ctx.agency.id, ctx.user.id, JSON.stringify({ bills_before: { [payer.id]: 'prior' } })]); try { const built = await claims.buildClaims(ctx, { lineIds: [other.line!.id] }); expect(built.claims).toEqual([]); expect(built.skipped[0]!.reason).toContain('billed in ZZTEST OldEHR'); } finally { await sql(`delete from mig_project where id = $1`, [project!.id]); }
    const { memberAccount } = await import('../../src/modules/billing/member-billing.js'); const before = await memberAccount(ctx, m.member.id); await kept('legacy_open_item', { type: 'balance', status: 'open', member_id: m.member.id, amount: 42.5, reference: 'OLD-9', service_date: '2026-10-01' }); const after = await memberAccount(ctx, m.member.id); expect(after.prior_balances).toEqual([expect.objectContaining({ amount: 42.5, reference: 'OLD-9' })]); expect([after.owes, after.balance, after.unapplied_credit]).toEqual([before.owes, before.balance, before.unapplied_credit]);
  });
});
