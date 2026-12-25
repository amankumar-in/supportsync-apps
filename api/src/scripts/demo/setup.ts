// The agency itself: its people in every role, their credentials, programs, the health plan and what billing needs.
/* eslint-disable @typescript-eslint/no-explicit-any */
import { act, at, day, goTo, make, ok, patch, attempt, state, who, find } from './lib.js';

/** [sign-in name, role, person, job title, credential letters, classification] */
const STAFF: Array<[string, string, string, string, string, 'clinical' | 'non_clinical' | null]> = [
  ['admin', 'agency_admin', 'Dana Whitfield', 'Agency administrator', '', 'non_clinical'],
  ['supervisor', 'supervisor', 'Marisol Ibarra', 'Program supervisor', 'LCSW', 'clinical'],
  ['care_manager', 'care_manager', 'Jessica Tran', 'Lead care manager', 'CHW', 'non_clinical'],
  ['care_manager2', 'care_manager', 'Andre Coleman', 'Lead care manager', 'CHW', 'non_clinical'],
  ['care_manager3', 'care_manager', 'Lucia Ortega', 'Lead care manager', 'CHW', 'non_clinical'],
  ['intake', 'intake_coordinator', 'Priya Raman', 'Intake coordinator', '', null],
  ['clinician', 'clinician', 'Nathan Feld', 'Behavioral health clinician', 'LMFT', 'clinical'],
  ['nurse', 'nurse', 'Grace Mendoza', 'Nurse care manager', 'RN', 'clinical'],
  ['prescriber', 'prescriber', 'Samuel Achebe', 'Nurse practitioner', 'NP', 'clinical'],
  ['billing', 'billing_specialist', 'Kevin Park', 'Billing specialist', 'CPC', null],
  ['privacy', 'privacy_officer', 'Elaine Sutter', 'Privacy officer', '', null],
  ['safety', 'safety_administrator', 'Omar Haddad', 'Safety administrator', '', null],
  ['director', 'executive_director', 'Helen Castellanos', 'Executive director', '', null],
  ['grants', 'grants_manager', 'Victor Lindgren', 'Grants manager', '', null],
  ['outreach', 'outreach_marketing', 'Renee Baptiste', 'Community relations', '', null],
  ['trainee', 'trainee', 'Tyler Nguyen', 'Care manager in training', '', 'non_clinical'],
  ['auditor', 'auditor', 'Joan Prescott', 'Outside auditor', '', null],
];
export const STAFF_KEYS = STAFF.map((s) => s[0]);
export const CARE_MANAGERS = ['care_manager', 'care_manager2', 'care_manager3'];

export const things: Record<string, any> = {};
const SYSTEM = Symbol.for('supportsync.system_write');

/** A credential on file and looked up by a second person, which is what makes it count. */
async function credential(of: string, data: Record<string, unknown>) {
  const made = await make('admin', 'staff_credential', data);
  // The administrator needs no clearance, and nobody else here may look theirs up.
  if (of !== 'admin') await ok('admin', 'POST', `/api/workforce/credentials/${made.id}/verify`, { verified: true, source: 'Original seen and checked with the issuer' });
}

export async function setUpAgency(): Promise<void> {
  const { createAgency, addUserToAgency } = await import('../../lib/agencies.js');
  const { query } = await import('../../db/client.js');
  const { inAgency } = await import('../../db/scope.js');
  const { createRecord } = await import('../../platform/engine.js');
  const { systemCtx } = await import('../../modules/workflow/store.js');
  goTo(at(-80, 9));
  const agency = await createAgency({ name: 'Harbor Community Care', slug: state.slug, legalName: 'Harbor Community Care Services', npi: '1234567893', timezone: 'America/Los_Angeles' });
  state.agency = agency.id;
  await inAgency(agency.id, async () => {
    await query(`update agency set phone = '8055550100', tax_id = '990000001', address = $2 where id = $1`, [agency.id, JSON.stringify({ street: '410 East Main Street', city: 'Santa Maria', state: 'CA', zip: '93454' })]);
    for (const [key, role, name, title, credentials] of STAFF) {
      const email = `${key}@harbor.example.test`;
      const id = await addUserToAgency({ agencyId: agency.id, roleId: agency.roles[role]!, name, email, password: state.password, title, credentials });
      who[key] = { key, id, name, email, role, headers: {}, used: 0 };
    }
  });
  const { ensureStarterAppointmentTypes } = await import('../../modules/scheduling/starter.js');
  const { across } = await import('../../db/scope.js');
  await across('start-up', ensureStarterAppointmentTypes);
  await inAgency(agency.id, async () => {
    await (await import('../../modules/clinical/plan-start.js')).ensurePlanLibrary(agency.id);
    await (await import('../../modules/consents/forms.js')).ensureStarterConsentForms(agency.id);
    await (await import('../../modules/resources/needs.js')).ensureNeeds(agency.id);
    await (await import('../../modules/workflow/seed.js')).seedWorkflowDefaults(agency.id);
  });

  // Plan, programs, contract and rates. Amounts are made up; the contract says so.
  await inAgency(agency.id, async () => {
    const ctx = await systemCtx(agency.id);
    const put = (object: string, data: Record<string, unknown>) => createRecord(ctx, object, { ...data, [SYSTEM]: true }, { system: true }) as Promise<any>;
    const year = `${day(0).slice(0, 4)}-01-01`;
    things.cencalOrg = await put('organization', { name: 'CenCal Health', type: 'managed_care_plan', relationships: ['payer', 'referral_source'], tier: 'a_top_partner', city: 'Santa Barbara', state: 'CA', county: 'santa_barbara' });
    things.site = await put('site', { name: 'Santa Maria Office', street: '410 East Main Street', city: 'Santa Maria', state: 'CA', zip: '93454', county: 'santa_barbara', place_of_service: '11', status: 'active' });
    things.site2 = await put('site', { name: 'Lompoc Office', street: '120 North H Street', city: 'Lompoc', state: 'CA', zip: '93436', county: 'santa_barbara', place_of_service: '11', status: 'active' });
    things.ecm = await put('program', { name: 'Enhanced Care Management', code: 'ECM', type: 'ecm', status: 'active', capacity: 150, caseload_target: 35, manager_id: who.supervisor!.id });
    things.housing = await put('program', { name: 'Housing Navigation', code: 'CS-HN', type: 'cs', status: 'active', capacity: 60, manager_id: who.supervisor!.id });
    things.payer = await put('payer', { name: 'CenCal Health', short_name: 'CenCal', type: 'medi_cal_mcp', status: 'active', organization_id: things.cencalOrg.id, payer_id: '95386', eligibility_payer_id: '95386', edi_receiver_id: '953865941', claim_route: 'edi_837p', assessment_source: 'agency_form', correction_method: 'electronic_replacement', counties: ['santa_barbara', 'san_luis_obispo'], requires_auth_ecm: true });
    await put('payer', { name: 'Medicare Part B (Noridian JE)', short_name: 'Medicare', type: 'medicare_b', status: 'active', claim_route: 'edi_837p', timely_filing_days: 365 });
    await put('payer_coding_rule', { payer_id: things.payer.id, kind: 'no_npi', report_as: 'billing_only', effective_from: year, status: 'agency_policy', source: 'Agency billing policy' });
    things.provider = await put('billing_provider', { legal_name: 'Harbor Community Care Services', npi: '1234567893', tax_id: '990000001', taxonomy: '251B00000X', street: '410 East Main Street', city: 'Santa Maria', state: 'CA', zip: '93454-0001', phone: '8055550100', is_default: true });
    things.contract = await put('payer_contract', { name: 'CenCal ECM 2026', payer_id: things.payer.id, program_id: things.ecm.id, billing_provider_id: things.provider.id, effective_from: year, unit_rule: 'per_15_any', filing_rule: 'months_after_service_month', filing_months: 6, auth_required: true, auth_exempt_outreach: true, claim_form: '837p', claim_grouping: 'member_month', terms_confirmed: true, correction_days: 30, dispute_days: 180, default_diagnosis: 'Z71.89', status: 'active' });
    for (const [code, m1, m2, cls, telehealth, outreach, amount] of [
      ['G9008', 'U1', null, 'clinical', false, false, 37.5], ['G9008', 'U1', 'GQ', 'clinical', true, false, 37.5], ['G9008', 'U8', null, 'clinical', false, true, 15], ['G9008', 'U8', 'GQ', 'clinical', true, true, 15],
      ['G9012', 'U2', null, 'non_clinical', false, false, 25], ['G9012', 'U2', 'GQ', 'non_clinical', true, false, 25], ['G9012', 'U8', null, 'non_clinical', false, true, 12.5], ['G9012', 'U8', 'GQ', 'non_clinical', true, true, 12.5],
    ] as const) await put('rate', { contract_id: things.contract.id, service_code: code, modifier_1: m1, modifier_2: m2, description: `${code} ${[m1, m2].filter(Boolean).join(' ')}`, staff_classification: cls, payment_basis: 'per_unit', amount, effective_from: year, telehealth, outreach, contract_clause: 'Sample rate. Enter the rate from the signed contract.' });
    await query(`update agency set settings = settings || $2::jsonb where id = $1`, [agency.id, JSON.stringify({ billing: { edi: { senderId: 'HARBORCARE', usageIndicator: 'P' } } })]);

    // Partners, their people, and what community relations works on.
    things.hospital = await put('organization', { name: 'Coast Valley Medical Center', type: 'hospital', relationships: ['referral_source'], tier: 'b_active', city: 'Santa Maria', state: 'CA', county: 'santa_barbara' });
    things.shelter = await put('organization', { name: 'Good Harbor Shelter', type: 'shelter', relationships: ['referral_source', 'referral_partner'], tier: 'b_active', city: 'Santa Maria', state: 'CA', county: 'santa_barbara' });
    things.clinic = await put('organization', { name: 'Orcutt Family Health Clinic', type: 'clinic_or_medical_group', relationships: ['referral_source', 'referral_partner'], tier: 'b_active', city: 'Orcutt', state: 'CA', county: 'santa_barbara' });
    things.planner = await put('contact', { first_name: 'Monica', last_name: 'Reyes', job_title: 'Discharge planner', role: 'discharge_planner', organization_id: things.hospital.id, email: 'monica.reyes@example.test', phone: '(805) 555-0190', is_primary: true });
    await put('contact', { first_name: 'Paul', last_name: 'Anders', job_title: 'Provider relations representative', role: 'provider_relations', organization_id: things.cencalOrg.id, email: 'paul.anders@example.test' });
    await put('contact', { first_name: 'Tanya', last_name: 'Brooks', job_title: 'Shelter case manager', organization_id: things.shelter.id, email: 'tanya.brooks@example.test', phone: '(805) 555-0191' });
  });

  // What clearance asks for, on file for everybody who works with members.
  goTo(at(-78, 10));
  const course = await attempt('training course', () => make('admin', 'training_course', { title: 'HIPAA privacy and security', category: 'hipaa_privacy_and_security', status: 'active' }));
  for (const [key, , , , credentials, classification] of STAFF) {
    const id = who[key]!.id;
    for (const [type, name] of [['background_check', 'Background check'], ['fingerprint_clearance', 'Fingerprint clearance'], ['tb_test', 'TB test'], ['confidentiality_agreement', 'Confidentiality agreement']] as const) {
      await attempt(`credential ${key} ${type}`, () => credential(key, { subject: 'staff', user_id: id, type, name, expiry_date: day(key === 'care_manager2' && type === 'tb_test' ? 18 : 300), ...(type === 'background_check' ? { cleared_to_start: true } : {}) }));
    }
    if (credentials) await attempt(`license ${key}`, () => credential(key, { subject: 'staff', user_id: id, type: ['CHW', 'CPC'].includes(credentials) ? 'certification' : 'professional_license', name: credentials === 'CHW' ? 'Community health worker certificate' : `${credentials} license`, ...(credentials === 'LMFT' ? { license_type: 'lmft' } : credentials === 'LCSW' ? { license_type: 'lcsw' } : credentials === 'RN' ? { license_type: 'rn' } : credentials === 'NP' ? { license_type: 'np' } : {}), license_standing: 'licensed', identifier: `${credentials}-${10000 + STAFF.findIndex((s) => s[0] === key)}`, issue_date: '2021-03-01', expiry_date: day(400) }));
    for (const list of ['oig_leie', 'sam', 'medi_cal_suspended']) await attempt(`screening ${key}`, () => make('admin', 'exclusion_screening', { user_id: id, list, checked_on: day(-20), result: 'clear' }));
    if (course) await attempt(`training ${key}`, () => ok('admin', 'POST', '/api/workforce/training/completions', { userId: id, courseId: course.id, completedOn: day(-100), proofType: 'certificate', certificateRef: `HIPAA-${id.slice(0, 6)}`, attest: true }));
    const [profile] = await find('admin', 'staff_profile', 'user_id', id);
    if (profile) await attempt(`profile ${key}`, () => patch('admin', 'staff_profile', profile.id, { ...(classification ? { staff_classification: classification } : {}), ...(key === 'admin' || key === 'director' ? {} : { supervisor_id: key === 'supervisor' ? who.director!.id : who.supervisor!.id }), ...(classification === 'non_clinical' && key.startsWith('care') ? { npi: ['1497758544', '1679576722', '1588667638'][CARE_MANAGERS.indexOf(key)] } : {}) }));
  }
  const { saveWorkforceSettings } = await import('../../modules/workforce/settings.js');
  await inAgency(agency.id, () => saveWorkforceSettings(agency.id, { clearance: { on: true } }));

  // The approved way claims go to the plan: one person prepares it and a second approves it.
  await attempt('claim route', async () => {
    const register = await import('../../modules/billing/route-register.js'); const { ctxForUser } = await import('../../modules/reports/store.js');
    await inAgency(agency.id, async () => {
      const one = (await ctxForUser(agency.id, who.admin!.id))!; const two = (await ctxForUser(agency.id, who.billing!.id))!;
      const route: any = (await register.listRoutes(one)).routes.find((r: any) => r.payer_id === things.payer.id && r.transaction === 'claims_out') ?? await register.addRoute(one, { payer_id: things.payer.id, transaction: 'claims_out', route_type: 'direct_edi' });
      await register.saveRoute(one, String(route.id), { route_type: 'direct_edi', owner_user_id: who.billing!.id, backup_user_id: who.admin!.id, enrollment_evidence: 'Enrollment letter on file', agreement_reference: 'Trading partner agreement HC-1', test_evidence: 'Test file accepted', payer_identifiers: 'Submitter HARBORCARE' } as never);
      for (const step of register.ONBOARDING) await register.setOnboardingStep(one, String(route.id), { key: step.key, done: true, on: day(-70), reference: 'On file' });
      await register.approveRoute(two, String(route.id));
    });
  });
  void act; void ok;
}
