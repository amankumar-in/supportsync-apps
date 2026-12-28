// The fictional records a demonstration agency starts with: partners, a plan contract, members at every stage of care,
// leads and a week of appointments. Dates are counted from today, so a demo made in any month looks current.
import { query, queryAs } from '../../../db/client.js';
import { addDays, agencyToday } from '../../../lib/agency-date.js';
import { now } from '../../../lib/clock.js';
import type { Ctx } from '../../../lib/context.js';
import { createRecord, updateRecord } from '../../../platform/engine.js';

/** Fictional staff to give the records to. They have no password, so nobody can sign in as them. */
const STAFF = [
  ['ZZTEST Sam Supervisor', 'supervisor', 'Program supervisor', 'LCSW', 'clinical'], ['ZZTEST Casey Caremanager', 'care_manager', 'Lead care manager', 'CHW', 'non_clinical'], ['ZZTEST Jordan Intake', 'intake_coordinator', 'Intake coordinator', null, null],
  ['ZZTEST Riley Clinician', 'clinician', 'Clinician', 'LMFT', 'clinical'], ['ZZTEST Blake Biller', 'billing_specialist', 'Billing specialist', 'CPC', null], ['ZZTEST Pat Privacy', 'privacy_officer', 'Privacy officer', null, null],
] as const;

export async function addDemoStaff(agencyId: string, roles: Record<string, string>): Promise<Record<string, string>> {
  const { auth } = await import('../../../auth/auth.js');
  const { ensureProfiles } = await import('../../workforce/identity.js');
  const ids: Record<string, string> = {};
  for (const [name, role] of STAFF) {
    const email = `${role}.${agencyId.slice(0, 8)}@demo.invalid`;
    let [user] = await queryAs<{ id: string }>('sign-in', `select id from "user" where email = $1`, [email]);
    user ??= { id: (await (await auth.$context).internalAdapter.createUser({ name, email, emailVerified: false }, { method: 'email-password' })).id };
    await query(`insert into membership (agency_id, user_id, role_id, status, created_at, updated_at) values ($1,$2,$3,'active',$4,$4) on conflict (agency_id, user_id) do nothing`, [agencyId, user.id, roles[role], now()]);
    ids[role] = user.id;
  }
  await ensureProfiles(agencyId);
  for (const [, role, title, credentials, kind] of STAFF) await query(`update o_staff_profile set job_title = $3, credential_suffix = $4, staff_classification = coalesce($5, staff_classification) where agency_id = $1 and user_id = $2`, [agencyId, ids[role], title, credentials, kind]);
  return ids;
}

/** Fictional staff with everything clearance asks for on file. Safe to run again. */
export async function clearDemoStaff(ctx: Ctx, userIds: string[]): Promise<void> {
  const today = agencyToday(ctx); const system = { system: true, skipHooks: true, incomplete: true };
  const put = (object: string, data: Record<string, unknown>) => createRecord(ctx, object, data, system);
  let [course] = await query<{ id: string }>(`select id from o_training_course where agency_id = $1 and category = 'hipaa_privacy_and_security' and deleted_at is null limit 1`, [ctx.agency.id]);
  course ??= { id: String((await put('training_course', { title: 'ZZTEST HIPAA privacy and security', category: 'hipaa_privacy_and_security', status: 'active' })).id) };
  for (const userId of userIds) {
    if ((await query(`select 1 from o_staff_credential where agency_id = $1 and user_id = $2 and type = 'background_check' and deleted_at is null`, [ctx.agency.id, userId])).length) continue;
    for (const [type, name] of [['background_check', 'Background check'], ['fingerprint_clearance', 'Fingerprint clearance'], ['tb_test', 'TB test'], ['professional_license', 'ZZTEST license'], ['confidentiality_agreement', 'Confidentiality agreement']] as const) {
      await put('staff_credential', { subject: 'staff', user_id: userId, type, name, verification_status: 'verified', expiry_date: addDays(today, 300), ...(type === 'background_check' ? { cleared_to_start: true } : {}) });
    }
    for (const list of ['oig_leie', 'sam', 'medi_cal_suspended']) await put('exclusion_screening', { user_id: userId, list, checked_on: today, result: 'clear' });
    await put('training_completion', { user_id: userId, course_id: course.id, completed_on: today, status: 'verified' });
  }
}

export async function loadDemoRecords(ctx: Ctx, ids: Record<string, string>): Promise<{ members: string[] }> {
  const today = agencyToday(ctx);
  const day = (n: number) => addDays(today, n);
  // Letters name a phone number to call. 555-01xx is kept for fictional use.
  await query(`update agency set phone = coalesce(phone, '8055550100') where id = $1`, [ctx.agency.id]);
  const yearStart = `${today.slice(0, 4)}-01-01`;
  const members: string[] = [];
  const make = (object: string, data: Record<string, unknown>) => createRecord(ctx, object, data, { system: true });
  // An agency that has programs and payers keeps them: a second one beside each would split its workflows, and a test copy would send it back to production.
  const own = await query<{ id: string }>(`select id from o_program where agency_id = $1 and deleted_at is null limit 1`, [ctx.agency.id]);
  const program = async (data: Record<string, unknown>) => { const [had] = await query<{ id: string }>(`select id from o_program where agency_id = $1 and deleted_at is null and type = $2 order by created_at limit 1`, [ctx.agency.id, data.type]); return had ?? make('program', data); };
  const payer = async (data: Record<string, unknown>) => { const [had] = await query<{ id: string }>(`select id from o_payer where agency_id = $1 and deleted_at is null and lower(name) = lower($2) limit 1`, [ctx.agency.id, data.name]); return had ? updateRecord(ctx, 'payer', had.id, { ...data, [Symbol.for('supportsync.system_write')]: true } as Record<string, unknown>, { system: true }) : make('payer', data); };

  const cencalOrg = await make('organization', { name: 'CenCal Health', type: 'managed_care_plan', relationships: ['payer', 'referral_source'], tier: 'a_top_partner', city: 'Santa Barbara', state: 'CA', county: 'santa_barbara', website: 'https://www.cencalhealth.org' });
  const hospital = await make('organization', { name: 'Marian Regional Medical Center (fictional contact data)', type: 'hospital', relationships: ['referral_source'], tier: 'b_active', city: 'Santa Maria', state: 'CA', county: 'santa_barbara' });
  const shelter = await make('organization', { name: 'Good Harbor Shelter (fictional)', type: 'shelter', relationships: ['referral_source', 'referral_partner'], tier: 'b_active', city: 'Santa Maria', state: 'CA', county: 'santa_barbara' });
  const planner = await make('contact', { first_name: 'Dana', last_name: 'Discharge', job_title: 'Discharge planner', role: 'discharge_planner', organization_id: hospital.id, email: 'dana.discharge@example.test', is_primary: true });
  await make('contact', { first_name: 'Morgan', last_name: 'Relations', job_title: 'Provider relations representative', role: 'provider_relations', organization_id: cencalOrg.id, email: 'morgan.relations@example.test' });

  const ecm = await program({ name: 'Enhanced Care Management', code: 'ECM', type: 'ecm', status: 'active', capacity: 150, caseload_target: 35, manager_id: ids.supervisor });
  const housing = own.length ? null : await program({ name: 'Community Supports: Housing Navigation', code: 'CS-HN', type: 'cs', status: 'active', capacity: 60, reserved_slots: 5, manager_id: ids.supervisor });
  const site = await make('site', { name: 'Santa Maria Office', city: 'Santa Maria', state: 'CA', zip: '93454', county: 'santa_barbara', place_of_service: '11', status: 'active' });
  const cencal = await payer({ name: 'CenCal Health', short_name: 'CenCal', type: 'medi_cal_mcp', status: 'active', organization_id: cencalOrg.id, payer_id: '95386', eligibility_payer_id: '95386', edi_receiver_id: '953865941', claim_route: 'edi_837p', counties: ['santa_barbara', 'san_luis_obispo'], requires_auth_ecm: true, notes: 'Identifiers from CenCal’s public companion guide and the Stedi payer list. Confirm against the agency’s signed contract before real use.' });
  await payer({ name: 'Medicare Part B (Noridian JE)', short_name: 'Medicare', type: 'medicare_b', status: 'active', claim_route: 'edi_837p', timely_filing_days: 365 });
  // How the plan wants staff without an NPI reported; without a rule their charges wait.
  await make('payer_coding_rule', { payer_id: cencal.id, kind: 'no_npi', report_as: 'billing_only', effective_from: yearStart, status: 'agency_policy', source: 'Demo billing policy (fictional)' });
  const provider = await make('billing_provider', { legal_name: 'Harbor Community Care Services (fictional)', npi: '1234567893', taxonomy: '251B00000X', city: 'Santa Maria', state: 'CA', zip: '93454-0001', is_default: true });
  const contract = await make('payer_contract', { name: 'CenCal ECM (demo terms, not confirmed)', payer_id: cencal.id, program_id: ecm.id, billing_provider_id: provider.id, effective_from: yearStart, unit_rule: 'per_15_any', filing_rule: 'months_after_service_month', filing_months: 6, reduction_tiers: [{ through: 9, reduce_percent: 25 }, { through: 12, reduce_percent: 50 }], auth_required: true, claim_form: '837p', terms_confirmed: false, default_diagnosis: 'Z71.89' });
  // Community Supports are given only under a contract that names the service, so the demo program gets one.
  if (housing) {
    const terms = await make('payer_contract', { name: 'CenCal Community Supports (demo terms, not confirmed)', payer_id: cencal.id, program_id: housing.id, billing_provider_id: provider.id, effective_from: yearStart, status: 'active' });
    await make('program_service', { service: 'housing_navigation', payer_id: cencal.id, mode: 'direct', counties: ['santa_barbara'], contract_id: terms.id, contract_evidence: 'Demo contract, exhibit A (fictional)', approval_reference: 'Demo approval 1 (fictional)', effective_from: yearStart });
  }
  const rates: Array<[string, string, string | null, string, string, boolean, boolean, number]> = [
    ['G9008', 'U1', null, 'ECM in person, clinical staff', 'clinical', false, false, 0], ['G9008', 'U1', 'GQ', 'ECM phone or telehealth, clinical staff', 'clinical', true, false, 0],
    ['G9008', 'U8', null, 'Outreach attempt in person, clinical staff', 'clinical', false, true, 0], ['G9008', 'U8', 'GQ', 'Outreach attempt by phone, clinical staff', 'clinical', true, true, 0],
    ['G9012', 'U2', null, 'ECM in person, non-clinical staff', 'non_clinical', false, false, 0], ['G9012', 'U2', 'GQ', 'ECM phone or telehealth, non-clinical staff', 'non_clinical', true, false, 0],
    ['G9012', 'U8', null, 'Outreach attempt in person, non-clinical staff', 'non_clinical', false, true, 0], ['G9012', 'U8', 'GQ', 'Outreach attempt by phone, non-clinical staff', 'non_clinical', true, true, 0],
  ];
  for (const [code, m1, m2, description, cls, telehealth, outreach, amount] of rates) {
    await make('rate', { [Symbol.for('supportsync.system_write')]: true, contract_id: contract.id, service_code: code, modifier_1: m1, modifier_2: m2, description, staff_classification: cls, payment_basis: 'per_unit', amount, effective_from: yearStart, telehealth, outreach, contract_clause: 'Rate not on file: enter the contract rate' });
  }

  // Fictional members. Names start with ZZTEST as in the research data so they can never be mistaken for real people.
  const people = [
    ['ZZTEST Alma', 'Rivera', '1961-03-14', '91234567A', 'spanish', 'unsheltered', 'homeless_adult'], ['ZZTEST Ben', 'Okafor', '1978-11-02', '92345678B', 'english', 'shelter', 'smi_sud_adult'],
    ['ZZTEST Carmen', 'Lopez', '1990-07-22', '93456789C', 'spanish', 'housed', 'avoidable_utilization'], ['ZZTEST Dao', 'Nguyen', '1955-01-30', '94567890D', 'vietnamese', 'housed', 'ltc_risk'],
    ['ZZTEST Eli', 'Brooks', '2011-09-09', '95678901E', 'english', 'staying_with_others', 'child_welfare'], ['ZZTEST Fatima', 'Haddad', '1987-05-18', '96789012F', 'arabic', 'at_risk_of_losing_housing', 'birth_equity'],
  ] as const;
  const stages = ['enrolled', 'enrolled', 'outreach', 'enrolled', 'referral', 'outreach'];
  for (const [i, [first, last, dob, cin, language, housing, pof]] of people.entries()) {
    const member = await make('member', { first_name: first, last_name: last, date_of_birth: dob, cin, status: stages[i] === 'enrolled' ? 'active' : 'prospect', spoken_language: language, written_language: language, housing_status: housing, phone: `(805) 555-01${10 + i}`, city: 'Santa Maria', state: 'CA', zip: '93454', county: 'santa_barbara', care_manager_id: ids.care_manager, site_id: site.id, ok_voicemail: i % 2 === 0, ok_text: true });
    members.push(member.id);
    await make('coverage', { member_id: member.id, payer_id: cencal.id, plan_name: 'CenCal Health Medi-Cal', member_number_text: cin, rank: 1, effective_date: yearStart, county: 'santa_barbara', status: 'active' });
    const referral = await make('referral', { program_id: ecm.id, payer_id: cencal.id, status: 'new', origin: i % 2 ? 'hospital' : 'plan_assignment_file',
      arrived_by: i % 2 ? 'Fax' : 'Electronic file', referral_type: i % 2 ? 'community' : 'plan', referrer_relationship: i % 2 ? 'Discharge planner' : null, referrer_phone: i % 2 ? '(805) 555-0190' : null, source_organization_id: i % 2 ? hospital.id : cencalOrg.id, source_contact_id: i % 2 ? planner.id : null, member_id: member.id, person_first_name: first, person_last_name: last, person_dob: dob, person_cin: cin, person_phone: `(805) 555-01${10 + i}`, person_language: language, referral_date: day(-50 + i), received_at: `${day(-50 + i)}T18:00:00Z`, member_aware: 'yes', populations: [pof], reason: 'Fictional referral for demonstration.', owner_id: ids.intake_coordinator });
    if (stages[i] !== 'referral') {
      const episode = await make('episode', { member_id: member.id, program_id: ecm.id, payer_id: cencal.id, site_id: site.id, referral_id: referral.id, stage: stages[i], populations: [pof], care_manager_id: ids.care_manager, supervisor_id: ids.supervisor, enrolled_on: stages[i] === 'enrolled' ? day(i - 45) : null, owner_id: ids.care_manager });
      // Accepted once its case is there: an accepted referral without one opens a case itself, and a member has one open case in a program.
      await updateRecord(ctx, 'referral', referral.id, { status: 'converted', episode_id: episode.id }, { system: true });
      await make('outreach_attempt', { member_id: member.id, episode_id: episode.id, method: 'phone', outcome: i % 2 ? 'left_message' : 'reached', duration_minutes: 8, staff_id: ids.care_manager, comment: 'Fictional outreach attempt.' });
      // The assessment of an enrolled case is asked for by its workflow, with the date that follows from the plan's decision.
      if (stages[i] === 'outreach') await make('task', { subject: `Call ${first} ${last} to arrange the first visit`, type: 'deadline', priority: 'high', due_date: day(i - 1), assignee_id: ids.care_manager, member_id: member.id, episode_id: episode.id });
      if (stages[i] === 'enrolled') await make('authorization', { member_id: member.id, episode_id: episode.id, payer_id: cencal.id, program_id: ecm.id, type: 'initial', status: 'approved', plan_reference: `W${1000000 + i}`, service_code: 'G9012', modifiers: 'U2', decision_on: day(i - 31), start_date: day(-45), end_date: day(319), units_authorized: 144, unit_type: '15 minutes' });
    }
  }
  // A care plan, visit notes, charges, a claim and a payment, so that every area has something to show (CONS-042). All fictional.
  const enrolled = await query<{ id: string; member_id: string }>(`select id, member_id from o_episode where agency_id = $1 and stage = 'enrolled' and member_id = any($2::uuid[]) and deleted_at is null order by created_at`, [ctx.agency.id, members]);
  for (const [n, e] of enrolled.entries()) {
    const about = { member_id: e.member_id, episode_id: e.id };
    const plan = await make('care_plan', { ...about, status: 'draft' });
    await make('care_plan_goal', { care_plan_id: plan.id, member_id: e.member_id, domain: 'housing', goal: 'ZZTEST goal: keep a safe place to sleep and hold a housing voucher interview.' });
    await make('note', { ...about, type: 'care_coordination', service_date: day(-7), status: 'draft', author_id: ids.care_manager, narrative: 'ZZTEST demo note: met with the member about housing paperwork and next steps.' });
    const charge = await make('service_line', { [Symbol.for('supportsync.system_write')]: true, ...about, payer_id: cencal.id, program_id: ecm.id, service_date: day(-14 - n), service_code: 'G9008', modifier_1: 'U1', units: 2, staff_id: ids.care_manager });
    if (n === 0) {
      const claim = await make('claim', { [Symbol.for('supportsync.system_write')]: true, member_id: e.member_id, payer_id: cencal.id, billing_provider_id: provider.id, contract_id: contract.id, service_from: day(-14), service_to: day(-14), status: 'draft' });
      await updateRecord(ctx, 'service_line', charge.id, { [Symbol.for('supportsync.system_write')]: true, claim_id: claim.id } as Record<string, unknown>, { system: true });
      await make('remittance', { [Symbol.for('supportsync.system_write')]: true, payer_id: cencal.id, payment_date: day(-2), total_paid: 0, trace_number: 'ZZTEST-DEMO' });
    }
  }
  for (const [first, last, status, source] of [['Gina', 'Marsh', 'new', 'website_form'], ['Hector', 'Ruiz', 'attempting', 'phone_call'], ['Ivy', 'Chen', 'contacted', 'community_partner'], ['Jamal', 'Reed', 'qualified', 'outreach_event']] as const) {
    await make('lead', { first_name: `ZZTEST ${first}`, last_name: last, status, source, interests: ['enhanced_care_management'], rating: 'normal', consent_to_contact: true, referred_by_org_id: shelter.id, owner_id: ids.intake_coordinator });
  }
  await make('opportunity', { name: 'CenCal Community Supports contract', organization_id: cencalOrg.id, type: 'plan_contract', stage: 'proposal', amount: 240000, probability: 50, close_date: day(55), next_step: 'Send readiness documents' });
  await make('opportunity', { name: 'Hospital discharge referral partnership', organization_id: hospital.id, contact_id: planner.id, type: 'referral_partnership', stage: 'meeting', probability: 60, close_date: day(29), next_step: 'Schedule in-service with discharge team' });
  return { members };
}

/** A week of visits for the care manager, once the agency has its appointment types. */
export async function loadDemoVisits(ctx: Ctx, ids: Record<string, string>, members: string[]): Promise<void> {
  const { createEvent } = await import('../../scheduling/actions.js');
  const { fromLocal } = await import('../../scheduling/tz.js');
  const types = await query<{ id: string; name: string }>(`select id, name from o_appointment_type where agency_id = $1 and deleted_at is null and status = 'active' order by position`, [ctx.agency.id]);
  if (!types.length || !ids.care_manager) return;
  const { isBusinessDay } = await import('../../workflow/calendar.js');
  const { agencySetup } = await import('../../workflow/store.js');
  const { calendar } = await agencySetup(ctx.agency.id);
  let date = agencyToday(ctx); let i = 0;
  while (i < members.length) {
    date = addDays(date, 1);
    if (!isBusinessDay(date, calendar)) continue;
    const [y, m, d] = date.split('-').map(Number) as [number, number, number];
    for (const h of [9, 13]) {
      if (i >= members.length) break;
      const start = fromLocal({ y, m, d, h, mi: 0, s: 0 }, ctx.agency.timezone);
      await createEvent(ctx, { kind: 'appointment', member_id: members[i], staff_id: ids.care_manager, appointment_type_id: types[i % types.length]!.id, start_at: start.toISOString() });
      i++;
    }
  }
}
