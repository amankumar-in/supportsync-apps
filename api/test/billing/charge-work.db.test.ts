// Working through charges against a real database: agency rules, holds on groups of charges, private services, services that share
// time, the edition of a code, charges entered by hand, steps on many charges, missing charges and the monthly staff review.
// Runs only when TEST_DATABASE_URL points at a throwaway Postgres database. Every person, number and amount here is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';
import type { RecordRow } from '../../src/platform/types.js';

const url = process.env.TEST_DATABASE_URL;
const SYSTEM = Symbol.for('supportsync.system_write');

describe.skipIf(!url)('working through charges', () => {
  let engine: typeof import('../../src/platform/engine.js');
  let db: typeof import('../../src/db/client.js');
  let lines: typeof import('../../src/modules/billing/lines.js');
  let claims: typeof import('../../src/modules/billing/claims.js');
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
    actions = await import('../../src/platform/actions.js');
    const { runMigrations } = await import('../../src/db/migrate.js');
    const { syncObjectTables } = await import('../../src/platform/ddl.js');
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js');
    await runMigrations();
    await syncObjectTables();
    const slug = `zztest-charges-${Date.now()}`;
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
  }, 180_000);

  afterAll(async () => { await db?.pool.end(); });

  const sameDay = (v: string) => sql(`update o_payer_contract set same_day_lines = $2 where id = $1`, [contract.id, v]);
  const act = <T = any>(who: Ctx, name: string, input: Record<string, unknown>): Promise<T> => actions.runAction(who, name, input) as Promise<T>;
  const codesOf = (l: RecordRow) => ((l.check_results as any)?.findings ?? []).map((f: any) => `${f.code}:${f.level}`) as string[];

  it('holds what a published rule names, keeps versions apart by date, and lets go when it ends', async () => {
    const m = await member(); const { line } = await signedNote(m.member.id); expect(line!.status).toBe('ready');
    const conditions = [{ field: 'member', op: 'is', values: ['x'] }]; await expect(act(ctx, 'save_charge_rule', { name: 'x', conditions, level: 'hold', message: 'Check it now.', owner: 'billing' })).rejects.toThrow();
    const rule = { name: 'ZZTEST long visits', conditions: [{ field: 'code', op: 'is', values: ['G9008'] }, { field: 'minutes', op: 'more_than', values: ['37'] }], level: 'hold', message: 'Attach the visit log.', owner: 'supervisor' };
    expect((await act(ctx, 'check_charge_rule', { conditions: rule.conditions, level: 'hold' })).counts.held).toBeGreaterThan(0);
    const saved = await act(ctx, 'save_charge_rule', { ...rule, hold_reason: 'agency_rule' }); expect((await read('service_line', line!.id)).status).toBe('ready');
    await expect(act(ctx, 'publish_charge_rule', { id: saved.id, effective_from: '2026-11-01' })).rejects.toThrow('Test this wording first.');
    const tried = await act(ctx, 'test_charge_rule', { id: saved.id }); expect(tried.counts.held).toBeGreaterThan(0); expect(tried.examples.length).toBeGreaterThan(0);
    await act(ctx, 'publish_charge_rule', { id: saved.id, effective_from: '2026-11-01' }); const held = await read('service_line', line!.id);
    expect(held).toMatchObject({ status: 'held', hold_reason: 'agency_rule' }); expect(held.held_at).toBeTruthy(); expect(codesOf(held)).toContain(`agency_rule:${saved.id}:hold`);
    await expect(act(ctx, 'save_charge_rule', rule)).rejects.toThrow('Another rule has this name.');
    await expect(lines.overrideCheck(approver, line!.id, `agency_rule:${saved.id}`, 'ZZTEST')).rejects.toThrow();
    expect(JSON.stringify(held.check_results)).toContain('ZZTEST long visits, version 1: Attach the visit log.');
    await expect(act(ctx, 'save_charge_rule', { ...rule, id: saved.id, level: 'warning' })).rejects.toThrow('published'); await expect(act(ctx, 'remove_charge_rule', { id: saved.id })).rejects.toThrow('ended');
    // The next version takes over on its own first day; the first one keeps the days before it.
    const next = await act(ctx, 'new_charge_rule_version', { id: saved.id }); await act(ctx, 'save_charge_rule', { ...rule, id: next.id, level: 'warning' }); await act(ctx, 'test_charge_rule', { id: next.id });
    await expect(act(ctx, 'publish_charge_rule', { id: next.id, effective_from: '2026-11-01' })).rejects.toThrow('Choose a later day'); await act(ctx, 'publish_charge_rule', { id: next.id, effective_from: '2026-11-02' });
    expect(codesOf(await read('service_line', line!.id))).toContain(`agency_rule:${next.id}:warning`); expect((await read('service_line', line!.id)).status).toBe('ready');
    expect((await act(ctx, 'get_charge_rules', {})).rules.find((r: any) => r.id === saved.id)).toMatchObject({ version: 1, effective_to: '2026-11-01', state: 'ended' });
    await act(ctx, 'end_charge_rule', { id: next.id, reason: 'ZZTEST entered by mistake' }); expect(codesOf(await read('service_line', line!.id)).join()).not.toContain('agency_rule');
  });

  it('holds every charge of a member until the hold is released, and new ones too', async () => {
    const m = await member(); const first = await signedNote(m.member.id);
    const placed = await act(ctx, 'place_group_hold', { scope: 'member', target: m.member.id, reason: 'waiting_for_answer', note: 'Plan asked to wait' }); expect(placed.held).toBe(1);
    await expect(act(ctx, 'place_group_hold', { scope: 'member', target: m.member.id, reason: 'waiting_for_answer' })).rejects.toThrow('already on hold');
    const second = await signedNote(m.member.id, { service_date: '2026-11-05' }); expect(second.line).toMatchObject({ status: 'held', hold_reason: 'waiting_for_answer' });
    expect((await act(ctx, 'get_group_holds', {})).holds.find((h: any) => h.id === placed.id)).toMatchObject({ charges: 2, amount: 150 });
    expect(await act(ctx, 'release_group_holds', { ids: [placed.id], reason: 'The plan answered' })).toEqual({ released: 1, charges: 2, ready: 2 }); expect((await read('service_line', first.line!.id)).status).toBe('ready');
    const old = await act(ctx, 'place_group_hold', { scope: 'member', target: m.member.id, reason: 'waiting_for_answer' }); await sql(`update billing_hold set until = '2020-01-01' where id = $1`, [old.id]);
    const { endPastHolds } = await import('../../src/modules/billing/agency-checks.js'); expect(await endPastHolds(ctx)).toBe(1); expect((await read('service_line', first.line!.id)).status).toBe('ready');
  });

  it('keeps a private service back until a person allowed to see it records why the payer may know', async () => {
    const m = await member(); const { line } = await signedNote(m.member.id, { sensitive: true, restriction_reason: 'part2', diagnosis_code: 'F11.20' });
    expect(line).toMatchObject({ status: 'held', hold_reason: 'sensitive_disclosure', restricted_diagnoses: ['F11.20'] });
    const said = JSON.stringify((line!.check_results as any).findings.find((f: any) => f.code === 'sensitive_disclosure')); expect(said).not.toMatch(/substance|part ?2|minor|F11/i);
    await expect(lines.overrideCheck(approver, line!.id, 'sensitive_disclosure', 'ZZTEST')).rejects.toThrow();
    const biller: Ctx = { ...approver, can: (p: string) => p !== 'phi.sensitive' }; await expect(act(biller, 'record_disclosure_basis', { charge_id: line!.id, basis: 'part2_payment_consent', detail: 'ZZTEST consent of 2026-10-01' })).rejects.toThrow();
    const { charge } = await act(ctx, 'record_disclosure_basis', { charge_id: line!.id, basis: 'part2_payment_consent', detail: 'ZZTEST consent of 2026-10-01' }); expect(findings(charge)).not.toContain('sensitive_disclosure');
  });

  it('holds both services that share time, whichever came first, and lets a review settle them', async () => {
    const m = await member(); const a = await signedNote(m.member.id, { start_time: '09:00', end_time: '09:38' }); expect(a.line!.status).toBe('ready');
    const b = await signedNote(m.member.id, { start_time: '09:30', end_time: '10:00', duration_minutes: 30, author_id: chwId, signed_by: chwId });
    expect(findings(b.line!)).toContain('possible_overlap'); expect(findings(await read('service_line', a.line!.id))).toContain('possible_overlap');
    const c = await signedNote(m.member.id, { service_date: '2026-11-06', start_time: '09:00', end_time: '09:30', duration_minutes: 30 }); const d = await signedNote(m.member.id, { service_date: '2026-11-06', start_time: '09:30', end_time: '10:00', duration_minutes: 30, author_id: chwId, signed_by: chwId });
    expect(codesOf(d.line!)).toContain('back_to_back:info'); expect(findings(d.line!)).not.toContain('possible_overlap'); expect(c.line!.status).toBe('ready');
    expect((await act(ctx, 'get_same_day_services', { charge_id: a.line!.id })).services).toHaveLength(2);
    await act(approver, 'resolve_overlap', { charge_id: b.line!.id, outcome: 'all_valid', reason: 'Two staff, two parts of the visit' });
    expect(findings(await read('service_line', a.line!.id))).not.toContain('possible_overlap'); expect(findings(await read('service_line', b.line!.id))).not.toContain('possible_overlap');
  });

  it('asks for a review when the code library does not cover the date of service', async () => {
    const m = await member(); const { line } = await signedNote(m.member.id); await sql(`update o_service_code set effective_from = '2026-12-01' where agency_id = $1 and code = 'G9008'`, [ctx.agency.id]);
    expect(await lines.recheckLine(ctx, line!.id)).toMatchObject({ status: 'held', hold_reason: 'edition_review' });
    expect((await lines.overrideCheck(approver, line!.id, 'edition_review', 'ZZTEST: same guidance applied in November')).status).toBe('ready');
    await sql(`update o_service_code set effective_from = null where agency_id = $1 and code = 'G9008'`, [ctx.agency.id]);
  });

  it('starts a charge with what is on file, keeps the chosen authorization, and carries last day and line note to the claim', async () => {
    const m = await member(); const second = await make('authorization', { member_id: m.member.id, payer_id: payer.id, program_id: program.id, status: 'approved', plan_reference: 'WSECOND', start_date: '2026-01-01', end_date: '2026-12-31', units_authorized: 10, diagnosis_code: 'Z59.01' });
    const start = await act(ctx, 'get_charge_defaults', { member_id: m.member.id, date: '2026-11-10' }); expect(start.authorizations).toHaveLength(2); expect(start.coverages[0]).toMatchObject({ payer: 'ZZTEST Health Plan' });
    expect(start.diagnoses.map((d: any) => [d.code, d.from_plan]).sort()).toEqual([['Z59.00', true], ['Z59.01', true]]); expect(start.diagnoses[0].source).toMatch(/^Authorization W/);
    const entry = { member_id: m.member.id, service_date: '2026-11-10', service_to: '2026-11-11', service_code: 'G9008', modifiers: ['U1'], units: 2, diagnoses: ['Z59.00'], place_of_service: '12', rendering_user_id: clinicianId, program_id: program.id, payer_id: payer.id, line_note: 'ZZTEST two short visits', authorization_id: String(second.id) };
    expect(await act(ctx, 'preview_charge', { ...entry, minutes: null })).toMatchObject({ units: 2, charge: 50, duplicates: [] });
    await expect(lines.createCharge(ctx, { ...entry, service_to: '2026-11-09' })).rejects.toThrow('The last date is before the first.');
    const line = await lines.createCharge(ctx, entry); expect(line).toMatchObject({ authorization_id: second.id, service_to: '2026-11-11', status: 'held', hold_reason: 'units_to_confirm' });
    expect(await act(ctx, 'accept_charge_checks', { charge_ids: [line.id], code: 'units_changed', reason: 'ZZTEST two visits in the log' })).toMatchObject({ done: 1, ready: 1 }); expect((await act(ctx, 'preview_charge', { ...entry, minutes: null })).duplicates).toHaveLength(1);
    const built = await claims.buildClaims(ctx, { lineIds: [line.id] }); const doc = await claims.buildClaimDoc(ctx, built.claims[0]!); const said = JSON.stringify(doc); expect(said).toContain('"serviceDateTo":"2026-11-11"'); expect(said).toContain('ZZTEST two short visits');
    const kept = await lines.createCharge(ctx, { ...entry, service_date: '2026-11-12', service_to: null, charge: 0, no_claim: true }); expect(kept).toMatchObject({ status: 'non_billable', non_billable_reason: 'Kept for the record, no claim', non_billable_by: ctx.user.id });
  });

  it('takes one step on many charges and says why it skipped one; an approval ends when the charge changes', async () => {
    const m = await member(); const a = await signedNote(m.member.id, { service_date: '2026-11-13' }); const b = await signedNote(m.member.id, { service_date: '2026-11-14' }); const ids = [a.line!.id, b.line!.id];
    expect(await act(ctx, 'hold_charges', { charge_ids: ids, reason: 'waiting_for_answer' })).toEqual({ done: 2, ready: 0, skipped: [] });
    expect((await act(ctx, 'approve_charges', { charge_ids: ids })).skipped.map((s: any) => s.reason)).toEqual(['This charge is on hold.', 'This charge is on hold.']);
    expect(await act(ctx, 'release_charges', { charge_ids: ids, reason: 'Answered' })).toMatchObject({ done: 2, ready: 2 }); expect(await act(ctx, 'approve_charges', { charge_ids: ids })).toMatchObject({ done: 2 }); expect((await read('service_line', ids[0])).approved_by).toBe(ctx.user.id);
    await lines.recheckLine(ctx, ids[1]!); expect((await read('service_line', ids[1])).approved_at).toBeTruthy();
    expect(await act(ctx, 'correct_charges', { charge_ids: ids, reason: 'Seen at the clinic', place_of_service: '11' })).toMatchObject({ done: 2 }); expect((await read('service_line', ids[0])).approved_at).toBeNull();
    const settings = await import('../../src/modules/billing/store.js'); await settings.saveBillingSettings(ctx, { chargeApproval: true } as never); const [row] = await sql(`select * from agency where id = $1`, [ctx.agency.id]); const strict: Ctx = { ...ctx, agency: row as Ctx['agency'] };
    expect((await claims.buildClaims(strict, { lineIds: ids })).claims).toHaveLength(0); await act(strict, 'approve_charges', { charge_ids: [ids[0]] }); expect((await claims.buildClaims(strict, { lineIds: ids })).claims).toHaveLength(1); await settings.saveBillingSettings(strict, { chargeApproval: false } as never); await settings.saveBillingSettings(ctx, { chargeApproval: false } as never);
    expect(await act(ctx, 'mark_charges_not_billable', { charge_ids: ids, reason: 'ZZTEST not a service' })).toMatchObject({ done: 1, skipped: [{ id: ids[0] }] });
    const { today } = settings; const list = await act(ctx, 'get_not_billable_decisions', { month: today(ctx).slice(0, 7) }); expect(list.decisions.find((d: any) => d.id === ids[1])).toMatchObject({ reason: 'ZZTEST not a service', person: 'Avery Admin' });
    expect(await act(ctx, 'restore_charges', { charge_ids: [ids[1]] })).toMatchObject({ done: 1, ready: 1 }); expect((await read('service_line', ids[1])).non_billable_by).toBeNull();
  });

  it('keeps the age of a hold through later checks and tells the supervisors once', async () => {
    const m = await member({ verified: false }); const { line } = await signedNote(m.member.id); expect(line!.status).toBe('held'); await sql(`update o_service_line set held_at = held_at - interval '20 days' where id = $1`, [line!.id]); await sql(`update billing_fix set created_at = created_at - interval '20 days' where line_id = $1`, [line!.id]);
    const before = (await read('service_line', line!.id)).held_at; await lines.recheckLine(ctx, line!.id); expect((await read('service_line', line!.id)).held_at).toEqual(before);
    const [fix] = await sql(`select created_at < now() - interval '19 days' as old from billing_fix where line_id = $1 limit 1`, [line!.id]); expect(fix!.old).toBe(true);
    const { escalateHolds } = await import('../../src/modules/billing/charge-work.js'); expect(await escalateHolds(ctx)).toBeGreaterThan(0); expect(await escalateHolds(ctx)).toBe(0); expect((await read('service_line', line!.id)).hold_escalated_at).toBeTruthy();
  });

  it('shows a writer how billing stands for each own service, with what to fix and no amount', async () => {
    const a = await member(); const b = await member({ verified: false }); const good = await signedNote(a.member.id, { service_date: '2026-11-24' }); const bad = await signedNote(b.member.id, { service_date: '2026-11-24' });
    const [author] = await sql(`select author_id from o_note where id = $1`, [good.note.id]); const writer = { ...ctx, user: { ...ctx.user, id: String(author!.author_id) } } as Ctx; const mine = await act(writer, 'list_my_services', { from: '2026-11-24', to: '2026-11-24' }); const of = (id: unknown) => mine.services.find((s: any) => s.id === id);
    expect(of(good.note.id)).toMatchObject({ mark: 'ready', fixes: [], reason: null }); expect(of(bad.note.id).mark).toBe('needs_fix'); expect(of(bad.note.id).fixes[0].message).toMatch(/^Coverage has not been verified/); expect(JSON.stringify(mine)).not.toMatch(/"(charge|amount|rate)"/);
    await expect(act(writer, 'list_my_services', { from: '2026-11-30', to: '2026-11-01' })).rejects.toThrow('after the last');
  });

  it('finds signed notes without a charge, and shows a supervisor what does not agree in a staff member’s month', async () => {
    const m = await member(); const { note, line } = await signedNote(m.member.id, { service_date: '2026-11-17' }); await sql(`update o_service_line set minutes = 60 where id = $1`, [line!.id]);
    const review = await act(ctx, 'get_staff_service_review', { month: '2026-11', user_id: clinicianId }); expect(review.services.find((s: any) => s.id === line!.id).mismatches).toContain('The charge has 60 minutes and the note 38.'); expect(JSON.stringify(review)).not.toContain('"charge"');
    await act(ctx, 'finish_staff_review', { month: '2026-11', user_id: clinicianId }); expect((await act(ctx, 'get_staff_service_review', { month: '2026-11', user_id: clinicianId })).review).toMatchObject({ by: 'Avery Admin' }); await expect(act(ctx, 'finish_staff_review', { month: '2026-11', user_id: ctx.user.id })).rejects.toThrow('Someone else');
    await sql(`update o_service_line set deleted_at = now() where id = $1`, [line!.id]); await sql(`update o_note set service_line_id = null where id = $1`, [note.id]);
    expect((await act(ctx, 'get_missing_charges', { from: '2026-11-01', to: '2026-11-30' })).notes.map((x: any) => x.id)).toContain(note.id);
  });

  it('shows dots for a restricted diagnosis to a biller, in fields and in words, and the code to people who may read it', async () => {
    const { hideRestricted, withoutDots, DOTS } = await import('../../src/modules/billing/restricted.js');
    const m = await member(); const { line } = await signedNote(m.member.id, { sensitive: true, restriction_reason: 'part2', diagnosis_code: 'F11.20' }); const { charge } = await act(ctx, 'record_disclosure_basis', { charge_id: line!.id, basis: 'part2_payment_consent', detail: 'ZZTEST consent of 2026-10-01' });
    const biller: Ctx = { ...approver, can: (p: string) => p !== 'phi.sensitive' }; const answer = { charge, note: 'Diagnosis F11.20, also written F1120, not F11.201' };
    const seen = await hideRestricted(async () => biller, '/api/billing/charges/x', answer); expect(seen.charge.diagnosis_1).toBe(DOTS); expect(seen.charge.restricted_diagnoses).toEqual([]); expect(seen.note).toBe(`Diagnosis ${DOTS}, also written ${DOTS}, not F11.201`); expect(await hideRestricted(async () => ctx, '/api/billing/charges/x', answer)).toBe(answer);
    const built = await claims.buildClaims(ctx, { lineIds: [line!.id] }); expect(JSON.stringify(await claims.buildClaimDoc(ctx, built.claims[0]!))).toContain('F11'); const claim = await read('claim', built.claims[0]!.id); expect(JSON.stringify(await hideRestricted(async () => biller, `/api/o/claim/${claim.id}`, claim))).not.toMatch(/F11\.?20/);
    expect(withoutDots({ diagnosis_1: DOTS, units: 2 })).toEqual({ units: 2 });
  });

  it('puts the same service twice in a day on one line when the contract says so', async () => {
    const m = await member(); const a = await signedNote(m.member.id, { service_date: '2026-11-18', start_time: '09:00', end_time: '09:30', duration_minutes: 30 }); const b = await signedNote(m.member.id, { service_date: '2026-11-18', start_time: '13:00', end_time: '13:30', duration_minutes: 30 });
    for (const l of [a, b]) if ((await read('service_line', l.line!.id)).status === 'held') await lines.overrideCheck(approver, l.line!.id, 'possible_duplicate', 'ZZTEST: morning and afternoon');
    await sameDay('combined'); const built = await claims.buildClaims(ctx, { lineIds: [a.line!.id, b.line!.id] }); await sameDay('separate'); expect(built.claims).toHaveLength(1);
    const doc = await claims.buildClaimDoc(ctx, await read('claim', built.claims[0]!.id)); expect(doc.lines.map((l) => l.units)).toEqual([4]);
  });

  it('lets two people change what pays for a service whose payment is being returned', async () => {
    const m = await member(); const { line } = await signedNote(m.member.id, { service_date: '2026-11-19' }); const [claim] = (await claims.buildClaims(ctx, { lineIds: [line!.id] })).claims;
    await import('../../src/modules/billing/service-funding.js'); const { sources } = await import('../../src/modules/time/funding.js'); let grant = (await sources(ctx)).find((s) => s.active && s.type !== 'medi_cal_plan')?.id; if (!grant) grant = String((await make('funding_source', { name: 'ZZTEST County grant', type: 'county', active: true, status: 'active' })).id);
    const change = { charge_id: line!.id, shares: [{ source_id: grant, percent: 100 }], reason: 'The county grant pays for this' };
    await expect(act(ctx, 'set_service_funding', change)).rejects.toThrow('open an overpayment'); await make('overpayment_case', { status: 'open', cause: 'paid_by_another_payer_or_grant', amount: 75, claim_id: claim!.id, member_id: m.member.id, payer_id: payer.id, identified_on: '2026-12-01' });
    expect(await act(ctx, 'set_service_funding', change)).toEqual({ applied: false }); await expect(act(ctx, 'decide_service_funding', { charge_id: line!.id, approve: true })).rejects.toThrow('someone else'); await act(approver, 'decide_service_funding', { charge_id: line!.id, approve: true });
    const after = await read('service_line', line!.id); expect((after.funding as any[])[0]).toMatchObject({ percent: 100, plan: false }); expect(after.claim_id).toBe(claim!.id);
  });
});
