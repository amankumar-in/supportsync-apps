// Creates a demonstration agency with fictional people and records. Safe to run again: it stops if the agency exists.
// Sign-in details are read from SEED_ADMIN_EMAIL / SEED_ADMIN_PASSWORD (env), never written in the repository.
import '../objects/index.js';
import { randomBytes } from 'node:crypto';
import { pool, query } from '../db/client.js';
import { runMigrations } from '../db/migrate.js';
import { addUserToAgency, createAgency } from '../lib/agencies.js';
import type { Ctx } from '../lib/context.js';
import { syncObjectTables } from '../platform/ddl.js';
import { createRecord } from '../platform/engine.js';
import { validateRegistry } from '../platform/registry.js';

validateRegistry();
await runMigrations();
await syncObjectTables();

const slug = process.env.SEED_AGENCY_SLUG ?? 'demo-agency';
const existing = await query(`select 1 from agency where slug = $1`, [slug]);
if (existing.length) {
  console.log(`Agency ${slug} already exists; nothing to do.`);
  await pool.end();
  process.exit(0);
}

const email = process.env.SEED_ADMIN_EMAIL ?? 'admin@demo.supportsync.test';
const password = process.env.SEED_ADMIN_PASSWORD ?? randomBytes(12).toString('base64url');
const agency = await createAgency({ name: process.env.SEED_AGENCY_NAME ?? 'Harbor Community Care (demo)', slug, legalName: 'Harbor Community Care Services (fictional)' });
const adminId = await addUserToAgency({ agencyId: agency.id, roleId: agency.roles.agency_admin!, name: 'Avery Admin', email, password, title: 'Agency administrator' });
const staff = [
  ['Sam Supervisor', 'supervisor', 'Program supervisor', 'LCSW'], ['Casey Caremanager', 'care_manager', 'Lead care manager', 'CHW'], ['Jordan Intake', 'intake_coordinator', 'Intake coordinator', ''],
  ['Riley Clinician', 'clinician', 'Clinician', 'LMFT'], ['Blake Biller', 'billing_specialist', 'Billing specialist', 'CPC'], ['Pat Privacy', 'privacy_officer', 'Privacy officer', ''],
] as const;
const ids: Record<string, string> = { agency_admin: adminId };
for (const [name, role, title, credentials] of staff) {
  ids[role] = await addUserToAgency({ agencyId: agency.id, roleId: agency.roles[role]!, name, email: `${role}@demo.supportsync.test`, password, title, credentials });
}
// Staff type decides the ECM code and modifier: a license of a listed clinical type is clinical, a certification without a license is not.
await query(`update membership set preferences = preferences || jsonb_build_object('staff_classification', case when credentials in ('LCSW', 'LMFT') then 'clinical' else 'non_clinical' end)
  where agency_id = $1 and credentials in ('LCSW', 'LMFT', 'CHW') and coalesce(preferences->>'staff_classification', '') = ''`, [agency.id]);

const [agencyRow] = await query<Ctx['agency']>(`select * from agency where id = $1`, [agency.id]);
const ctx: Ctx = {
  user: { id: adminId, name: 'Avery Admin', email }, agency: agencyRow!, membership: { id: '', role_id: agency.roles.agency_admin!, team_id: null, title: null, credentials: null, preferences: {} },
  role: { id: agency.roles.agency_admin!, key: 'agency_admin', name: 'Agency Admin', record_access: 'all' }, permissions: new Set(), can: () => true, ip: 'seed', userAgent: 'seed',
};
const make = (object: string, data: Record<string, unknown>) => createRecord(ctx, object, data, { system: true });

const cencalOrg = await make('organization', { name: 'CenCal Health', type: 'managed_care_plan', relationships: ['payer', 'referral_source'], tier: 'a_top_partner', city: 'Santa Barbara', state: 'CA', county: 'santa_barbara', website: 'https://www.cencalhealth.org' });
const hospital = await make('organization', { name: 'Marian Regional Medical Center (fictional contact data)', type: 'hospital', relationships: ['referral_source'], tier: 'b_active', city: 'Santa Maria', state: 'CA', county: 'santa_barbara' });
const shelter = await make('organization', { name: 'Good Harbor Shelter (fictional)', type: 'shelter', relationships: ['referral_source', 'referral_partner'], tier: 'b_active', city: 'Santa Maria', state: 'CA', county: 'santa_barbara' });
const planner = await make('contact', { first_name: 'Dana', last_name: 'Discharge', job_title: 'Discharge planner', role: 'discharge_planner', organization_id: hospital.id, email: 'dana.discharge@example.test', is_primary: true });
await make('contact', { first_name: 'Morgan', last_name: 'Relations', job_title: 'Provider relations representative', role: 'provider_relations', organization_id: cencalOrg.id, email: 'morgan.relations@example.test' });

const ecm = await make('program', { name: 'Enhanced Care Management', code: 'ECM', type: 'ecm', status: 'active', capacity: 150, caseload_target: 35, manager_id: ids.supervisor });
await make('program', { name: 'Community Supports: Housing Navigation', code: 'CS-HN', type: 'cs', status: 'active', capacity: 60, manager_id: ids.supervisor });
const site = await make('site', { name: 'Santa Maria Office', city: 'Santa Maria', state: 'CA', zip: '93454', county: 'santa_barbara', place_of_service: '11', status: 'active' });
const cencal = await make('payer', { name: 'CenCal Health', short_name: 'CenCal', type: 'medi_cal_mcp', status: 'active', organization_id: cencalOrg.id, payer_id: '95386', eligibility_payer_id: '95386', edi_receiver_id: '953865941', claim_route: 'edi_837p', counties: ['santa_barbara', 'san_luis_obispo'], requires_auth_ecm: true, notes: 'Identifiers from CenCal’s public companion guide and the Stedi payer list. Confirm against the agency’s signed contract before real use.' });
await make('payer', { name: 'Medicare Part B (Noridian JE)', short_name: 'Medicare', type: 'medicare_b', status: 'active', claim_route: 'edi_837p', timely_filing_days: 365 });
const provider = await make('billing_provider', { legal_name: 'Harbor Community Care Services (fictional)', npi: '1234567893', taxonomy: '251B00000X', city: 'Santa Maria', state: 'CA', zip: '93454-0001', is_default: true });
const contract = await make('payer_contract', { name: 'CenCal ECM (demo terms, not confirmed)', payer_id: cencal.id, program_id: ecm.id, billing_provider_id: provider.id, effective_from: '2026-01-01', unit_rule: 'per_15_any', filing_rule: 'months_after_service_month', filing_months: 6, reduction_tiers: [{ through: 9, reduce_percent: 25 }, { through: 12, reduce_percent: 50 }], auth_required: true, claim_form: '837p', terms_confirmed: false, default_diagnosis: 'Z71.89' });
const rates: Array<[string, string, string | null, string, string, boolean, boolean, number]> = [
  ['G9008', 'U1', null, 'ECM in person, clinical staff', 'clinical', false, false, 0], ['G9008', 'U1', 'GQ', 'ECM phone or telehealth, clinical staff', 'clinical', true, false, 0],
  ['G9008', 'U8', null, 'Outreach attempt in person, clinical staff', 'clinical', false, true, 0], ['G9008', 'U8', 'GQ', 'Outreach attempt by phone, clinical staff', 'clinical', true, true, 0],
  ['G9012', 'U2', null, 'ECM in person, non-clinical staff', 'non_clinical', false, false, 0], ['G9012', 'U2', 'GQ', 'ECM phone or telehealth, non-clinical staff', 'non_clinical', true, false, 0],
  ['G9012', 'U8', null, 'Outreach attempt in person, non-clinical staff', 'non_clinical', false, true, 0], ['G9012', 'U8', 'GQ', 'Outreach attempt by phone, non-clinical staff', 'non_clinical', true, true, 0],
];
for (const [code, m1, m2, description, cls, telehealth, outreach, amount] of rates) {
  await make('rate', { [Symbol.for('supportsync.system_write')]: true, contract_id: contract.id, service_code: code, modifier_1: m1, modifier_2: m2, description, staff_classification: cls, payment_basis: 'per_unit', amount, effective_from: '2026-01-01', telehealth, outreach, contract_clause: 'Rate not on file: enter the contract rate' });
}

// Fictional members. Names start with ZZTEST as in the research data so they can never be mistaken for real people.
const people = [
  ['ZZTEST Alma', 'Rivera', '1961-03-14', '91234567A', 'spanish', 'unsheltered', 'homeless_adult'], ['ZZTEST Ben', 'Okafor', '1978-11-02', '92345678B', 'english', 'shelter', 'smi_sud_adult'],
  ['ZZTEST Carmen', 'Lopez', '1990-07-22', '93456789C', 'spanish', 'housed', 'avoidable_utilization'], ['ZZTEST Dao', 'Nguyen', '1955-01-30', '94567890D', 'vietnamese', 'housed', 'ltc_risk'],
  ['ZZTEST Eli', 'Brooks', '2011-09-09', '95678901E', 'english', 'staying_with_others', 'child_welfare'], ['ZZTEST Fatima', 'Haddad', '1987-05-18', '96789012F', 'arabic', 'at_risk_of_losing_housing', 'birth_equity'],
] as const;
const stages = ['enrolled', 'enrolled', 'outreach', 'enrolled', 'referral', 'outreach'];
for (const [i, [first, last, dob, cin, language, housing, pof]] of people.entries()) {
  const member = await make('member', { first_name: first, last_name: last, date_of_birth: dob, cin, status: stages[i] === 'enrolled' ? 'active' : 'prospect', spoken_language: language, written_language: language, housing_status: housing, city: 'Santa Maria', state: 'CA', zip: '93454', county: 'santa_barbara', care_manager_id: ids.care_manager, site_id: site.id, ok_voicemail: i % 2 === 0, ok_text: true });
  await make('coverage', { member_id: member.id, payer_id: cencal.id, plan_name: 'CenCal Health Medi-Cal', member_number_text: cin, rank: 1, effective_date: '2026-01-01', county: 'santa_barbara', status: 'active' });
  const referral = await make('referral', { program_id: ecm.id, payer_id: cencal.id, status: stages[i] === 'referral' ? 'new' : 'converted', origin: i % 2 ? 'hospital' : 'plan_assignment_file', source_organization_id: i % 2 ? hospital.id : cencalOrg.id, source_contact_id: i % 2 ? planner.id : null, member_id: member.id, person_first_name: first, person_last_name: last, person_dob: dob, person_cin: cin, populations: [pof], reason: 'Fictional referral for demonstration.', owner_id: ids.intake_coordinator });
  if (stages[i] !== 'referral') {
    const episode = await make('episode', { member_id: member.id, program_id: ecm.id, payer_id: cencal.id, site_id: site.id, referral_id: referral.id, stage: stages[i], populations: [pof], care_manager_id: ids.care_manager, supervisor_id: ids.supervisor, enrolled_on: stages[i] === 'enrolled' ? '2026-11-0' + (i + 2) : null, owner_id: ids.care_manager });
    await make('outreach_attempt', { member_id: member.id, episode_id: episode.id, method: 'phone', outcome: i % 2 ? 'left_message' : 'reached', duration_minutes: 8, staff_id: ids.care_manager, comment: 'Fictional outreach attempt.' });
    await make('task', { subject: `Complete assessment for ${first} ${last}`, type: 'deadline', priority: 'high', due_date: '2026-12-2' + i, assignee_id: ids.care_manager, member_id: member.id, episode_id: episode.id });
    if (stages[i] === 'enrolled') await make('authorization', { member_id: member.id, episode_id: episode.id, payer_id: cencal.id, program_id: ecm.id, type: 'initial', status: 'approved', plan_reference: `W${1000000 + i}`, service_code: 'G9012', modifiers: 'U2', start_date: '2026-11-01', end_date: '2027-10-31', units_authorized: 144, unit_type: '15 minutes' });
  }
}
for (const [first, last, status, source] of [['Gina', 'Marsh', 'new', 'website_form'], ['Hector', 'Ruiz', 'attempting', 'phone_call'], ['Ivy', 'Chen', 'contacted', 'community_partner'], ['Jamal', 'Reed', 'qualified', 'outreach_event']] as const) {
  await make('lead', { first_name: `ZZTEST ${first}`, last_name: last, status, source, interests: ['enhanced_care_management'], rating: 'normal', consent_to_contact: true, referred_by_org_id: shelter.id, owner_id: ids.intake_coordinator });
}
await make('opportunity', { name: 'CenCal Community Supports contract', organization_id: cencalOrg.id, type: 'plan_contract', stage: 'proposal', amount: 240000, probability: 50, close_date: '2027-02-15', next_step: 'Send readiness documents' });
await make('opportunity', { name: 'Hospital discharge referral partnership', organization_id: hospital.id, contact_id: planner.id, type: 'referral_partnership', stage: 'meeting', probability: 60, close_date: '2027-01-20', next_step: 'Schedule in-service with discharge team' });

console.log(`Created agency "${agencyRow!.name}" with ${staff.length + 1} staff sign-ins.`);
console.log(`Admin sign-in: ${email}`);
if (!process.env.SEED_ADMIN_PASSWORD) console.log(`Generated password (shown once): ${password}`);
await pool.end();
