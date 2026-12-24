// Makes the demonstration agency ready for a visitor who looks around alone: ordinary (invented) names in place of the
// test marks, visits on the calendar for the next two weeks, new referrals to decide, and one member, Lucia Barrera, with
// the complete path from a hospital referral to a paid claim.
// Everything is made up. It deletes nothing and touches only the demonstration agency, never one with real records.
// Safe to run again: records are made once; visits and due dates move along with the day it is run.
// SEED_MEMBER_PASSWORD (at least 12 characters) also gives Lucia a sign-in to the member website.
// Usage: tsx --env-file-if-exists=.env src/scripts/seed-client-tour.ts   (node dist/scripts/seed-client-tour.js on a server)
import '../db/as-script.js';
import '../objects/index.js';
import '../objects/clinical.js';
import '../modules/workforce/objects-people.js';
import '../modules/billing/index.js';
import { pool, query } from '../db/client.js';
import { runMigrations } from '../db/migrate.js';
import { addDays, agencyToday } from '../lib/agency-date.js';
import { setClockOffset } from '../lib/clock.js';
import type { AgencyRow, Ctx } from '../lib/context.js';
import * as claims from '../modules/billing/claims.js';
import { importEdi } from '../modules/billing/inbound.js';
import { recordDeposit } from '../modules/billing/posting.js';
import { addRoute, approvedRoute, approveRoute, ONBOARDING, saveRoute, setOnboardingStep } from '../modules/billing/route-register.js';
import { saveBillingSettings } from '../modules/billing/store.js';
import * as plans from '../modules/clinical/careplans.js';
import { completeResponse, signResponse, startResponse } from '../modules/clinical/forms.js';
import { noteContentHash } from '../modules/clinical/rules.js';
import { isFictionalOnly } from '../modules/platform-console/tenant-info.js';
import { createEvent, ScheduleConflict } from '../modules/scheduling/actions.js';
import { fromLocal } from '../modules/scheduling/tz.js';
import { isBusinessDay } from '../modules/workflow/calendar.js';
import { agencySetup } from '../modules/workflow/store.js';
import { syncObjectTables } from '../platform/ddl.js';
import { createRecord, updateRecord } from '../platform/engine.js';

const SYSTEM = Symbol.for('supportsync.system_write');
await runMigrations();
await syncObjectTables();
const slug = process.env.SEED_AGENCY_SLUG ?? 'demo-agency';
const [agency] = await query<AgencyRow>(`select * from agency where slug = $1`, [slug]);
if (!agency || !isFictionalOnly(agency)) { console.log(`No demonstration agency ${slug} here; nothing was written.`); await pool.end(); process.exit(0); }
const id = agency.id;

/** A staff member of the demonstration agency, with their own role. */
async function staff(role: string): Promise<Ctx> {
  const [m] = await query<{ id: string; user_id: string; name: string; email: string; role_id: string; role: string; record_access: Ctx['role']['record_access']; permissions: string[] }>(
    `select m.id, m.user_id, u.name, u.email, r.id as role_id, r.name as role, r.record_access, r.permissions from membership m join "user" u on u.id = m.user_id join role r on r.id = m.role_id
      where m.agency_id = $1 and r.key = $2 and m.status = 'active' and u.email like '%@demo.supportsync.test' order by m.created_at limit 1`, [id, role]);
  if (!m) throw new Error(`The demonstration agency has no ${role}; run the demo seed first.`);
  const permissions = new Set(m.permissions);
  return { user: { id: m.user_id, name: m.name, email: m.email }, agency: agency!, membership: { id: m.id, role_id: m.role_id, team_id: null, title: null, credentials: null, preferences: {} }, role: { id: m.role_id, key: role, name: m.role, record_access: m.record_access }, permissions, can: (p) => permissions.has(p), ip: 'seed', userAgent: 'seed' };
}
const admin = await staff('agency_admin'); const manager = await staff('care_manager'); const clinician = await staff('clinician'); const supervisor = await staff('supervisor'); const biller = await staff('billing_specialist'); const intake = await staff('intake_coordinator');
const make = (object: string, data: Record<string, unknown>, by = admin) => createRecord(by, object, { ...data, [SYSTEM]: true }, { system: true });
const today = agencyToday(admin);

// ---------------------------------------------------------------- 1. Ordinary names
const PLAN = 'Coastline Community Health Plan';
/** Test people whose name was a test word, and the invented name each gets. Every other test mark is only taken off. */
const RENAMED: Array<[first: string, last: string, newFirst: string, newLast: string]> = [
  ['ZZTEST Vera', 'Visits92616', 'Vera', 'Castellan'], ['ZZTEST Bruno', 'Selfpay', 'Bruno', 'Keller'], ['Marisol', 'Quintero', 'Noemi', 'Salcedo'],
];
/** Words that only a test would use. They run in this order, before the mark itself is taken off. */
const WORDS: Array<[from: string, to: string]> = [
  ['ZZTEST video check-in', 'Video check-in'], ['ZZTEST workforce visit [0-9]+', 'Office visit'], ['ZZTEST board visit', 'Office visit'], ['ZZTEST visit', 'Home visit'], ['ZZTEST walk [0-9]+', 'Program materials'],
  ['ZZTEST row check', 'Spring open house'], ['ZZTEST reviewer call', 'Call'], ['Visits92616', 'Castellan'], ['ZZTEST walk-(in|through)( finished)?', 'Moved with the member'], ['ZZTEST Community Health Plan', PLAN], ['ZZTEST COMMUNITY HEALTH PLAN', PLAN.toUpperCase()],
  ['ZZTEST Plan', 'Coastline'], ['ZZTEST plan ECM', 'Coastline ECM'], ['ZZTEST Private Plan', 'Shoreline Private Plan'], ['PAT ZZTESTPCP', 'PAT MORROW'], ['ZZTEST, MEMBER', 'MEMBER'],
  ['zztest[-.]', ''], ['ZZ(TEST|REVIEW)[ _:]+', ''], ['ZZA-', 'A-'], ['ZZ(TEST|REVIEW)-', ''], ['ZZTESTEFT', 'EFT'],
];
/** What people read on screen. Sent files, their raw text, signed copies and the audit history stay as they were written. */
const COLUMNS: Record<string, string[]> = {
  activity: ['subject'], ai_draft: ['content'], assistant_conversation: ['title'], assistant_message: ['shown'], case_closing: ['decision_reason'], doc_version: ['name'], exchange_event: ['summary'], exchange_file_row: ['candidates', 'member_label', 'values', 'extras'], exchange_plan_value: ['value'],
  invitation: ['name', 'email'], msg_message: ['author_name'], msg_participant: ['name'], msg_thread_link: ['name'], notification: ['title', 'body'], portal_event: ['actor_name'], portal_message: ['author_name'], portal_todo: ['responded_name'], wf_event: ['detail'], wf_step: ['note', 'evidence'],
  o_authorization: ['continue_note', 'request_reference', 'plan_reference'], o_billing_batch: ['transport_reference'], o_billing_change: ['source_reference'], o_billing_transaction: ['reference'], o_calendar: ['name'], o_calendar_event: ['title', 'cancel_note', 'conflict_override_reason'], o_care_plan_goal: ['goal'],
  o_care_team_member: ['name', 'organization_name'], o_claim_submission: ['portal_confirmation'], o_consent: ['document_ref', 'signer_name'], o_conversation: ['subject'], o_coverage: ['plan_name'], o_document: ['name'], o_document_folder: ['name'], o_edi_file: ['file_name'],
  o_eligibility_check: ['pcp', 'benefits', 'parsed', 'summary'], o_exchange_file: ['file_name', 'changes'], o_exclusion_screening: ['evidence'], o_funding_source: ['name'], o_lead: ['first_name'], o_marketing_post: ['title'], o_medicare_enrollment: ['mac_name'], o_medication: ['prescriber'],
  o_member: ['first_name', 'last_name', 'email', 'mailing_street'], o_member_contact: ['first_name', 'last_name'], o_organization: ['name'], o_outreach_attempt: ['comment'], o_outside_record: ['person_name', 'sender', 'person'], o_overpayment_case: ['notes'], o_payer: ['name', 'short_name'],
  o_payer_contract: ['name', 'confirmation_reference'], o_payment_method: ['consent_how'], o_processor_transaction: ['refund_reason'], o_program: ['name'], o_rate: ['contract_clause'], o_referral: ['person_first_name', 'reason', 'referrer_email', 'referrer_name'], o_referral_out: ['organization_name'],
  o_remittance: ['deposit_reference', 'payer_name_on_file', 'payment_reference'], o_remittance_line: ['patient_name'], o_schedule_resource: ['name'], o_staff_credential: ['identifier', 'name'], o_staff_profile: ['display_name', 'external_organization'], o_task: ['subject', 'description'],
  o_task_queue: ['name'], o_task_template: ['name', 'subject'], o_till_count: ['explanation'], o_transition_event: ['facility', 'source_detail'], o_work_item: ['action_taken', 'appeal_reference'], o_training_course: ['title'],
};
const TYPES = new Map((await query<{ k: string; t: string }>(`select table_name || '.' || column_name as k, data_type as t from information_schema.columns where table_schema = 'public'`)).map((r) => [r.k, r.t]));
let renamed = 0;
/** One replacement over the listed columns, inside this agency only. */
async function reword(from: string, to: string, only?: { member: string }): Promise<void> {
  for (const [table, columns] of Object.entries(COLUMNS)) for (const column of columns) {
    const type = TYPES.get(`${table}.${column}`); if (!type || !TYPES.has(`${table}.agency_id`) || (only && !TYPES.has(`${table}.member_id`))) continue;
    const cast = type === 'jsonb' ? '::jsonb' : '';
    renamed += (await query(`update ${table} set "${column}" = regexp_replace("${column}"::text, $2, $3, 'g')${cast} where agency_id = $1 and "${column}"::text ~ $2${only ? ' and member_id = $4' : ''} returning 1`, [id, from, to, ...(only ? [only.member] : [])])).length;
  }
}
for (const [first, last, newFirst, newLast] of RENAMED) {
  // Renamed on an earlier run: the name now belongs to somebody else.
  if ((await query(`select 1 from o_member where agency_id = $1 and first_name = $2 and last_name = $3`, [id, newFirst, newLast])).length) continue;
  const [m] = await query<{ id: string }>(`select id from o_member where agency_id = $1 and first_name = $2 and last_name = $3 and deleted_at is null`, [id, first, last]); if (!m) continue;
  await query(`update o_member set first_name = $2, last_name = $3 where id = $1`, [m.id, newFirst, newLast]);
  await query(`update o_referral set person_first_name = $2, person_last_name = $3 where member_id = $1 and person_last_name = $4`, [m.id, newFirst, newLast, last]);
  await reword(`${first} ${last}`, `${newFirst} ${newLast}`, { member: m.id }); await reword(`${last}, ${first}`, `${newLast}, ${newFirst}`, { member: m.id });
}
for (const [from, to] of WORDS) await reword(from, to);
await query(`update agency set settings = replace(replace(settings::text, 'ZZREVIEW Waiting', 'Waiting'), 'ZZTEST Owner', 'Agency owner')::jsonb where id = $1`, [id]);
// Test staff become ordinary colleagues. They have no known password, so nobody signs in as them.
const COLLEAGUES = ['Dana Whitlock', 'Miguel Arroyo', 'Tess Lindgren', 'Omar Baptiste', 'Noor Rahimi', 'Peter Vance', 'Lena Oduya', 'Hugo Marsh'];
const testers = await query<{ id: string }>(`select u.id from "user" u join membership m on m.user_id = u.id where m.agency_id = $1 and u.name ~ '^ZZ(TEST|REVIEW)' order by u.created_at`, [id]);
for (const [i, u] of testers.entries()) {
  const name = COLLEAGUES[i % COLLEAGUES.length]!; const email = `${name.toLowerCase().replace(/\W+/g, '.')}${i >= COLLEAGUES.length ? i : ''}@demo.supportsync.test`;
  await query(`update "user" set name = $2, email = $3 where id = $1`, [u.id, name, email]);
  await query(`update o_staff_profile set display_name = $3 where agency_id = $1 and user_id = $2`, [id, u.id, name]);
}
await query(`update "user" u set name = regexp_replace(u.name, '^ZZ(TEST|REVIEW) (.*?)(Visits[0-9]+)?$', '\\2') from portal_account p where p.user_id = u.id and p.agency_id = $1 and u.name ~ '^ZZ'`, [id]).catch(() => undefined);
// Notes that said only that a test ran get the sentence a care manager would write, and the signature hash that goes with it.
const TEST_NOTES: Array<[RegExp, string]> = [
  [/^ZZTEST[^:]*: called the member( about their housing application)?\.?$/, 'Called the member. Confirmed that the housing application is in and that the pay stubs still have to be sent. Agreed to speak again next week.'],
  [/^ZZTEST: first ECM visit/, 'First ECM visit at home. Reviewed recent emergency visits, set up a follow-up with the primary care doctor, and agreed on first goals.'],
];
for (const n of await query<Record<string, unknown> & { id: string; narrative: string }>(`select * from o_note where agency_id = $1 and narrative ~ 'ZZTEST' and deleted_at is null and not exists (select 1 from o_service_line l where l.id = o_note.service_line_id and l.claim_id is not null and (select c.status from o_claim c where c.id = l.claim_id) <> 'draft')`, [id])) {
  const words = TEST_NOTES.find(([test]) => test.test(n.narrative))?.[1] ?? n.narrative.replace(/ZZTEST[ :]*/g, '');
  await query(`update o_note set narrative = $2, content_hash = case when content_hash is null then null else $3 end, words_hash = null where id = $1`, [n.id, words, noteContentHash({ ...n, narrative: words })]);
}

// ---------------------------------------------------------------- 2. Lucia Barrera, from referral to paid claim
const [payer] = await query<{ id: string }>(`select id from o_payer where agency_id = $1 and payer_id = 'ZZTEST1' and deleted_at is null`, [id]);
const [ecm] = await query<{ id: string }>(`select id from o_program where agency_id = $1 and type = 'ecm' and deleted_at is null order by created_at limit 1`, [id]);
const [cencal] = await query<{ id: string }>(`select id from o_payer where agency_id = $1 and name = 'CenCal Health' and deleted_at is null order by created_at limit 1`, [id]);
const [hospital] = await query<{ id: string }>(`select id from o_organization where agency_id = $1 and type = 'hospital' and deleted_at is null order by created_at limit 1`, [id]);
if (!payer || !ecm || !cencal) { console.log('Run the demo and billing seeds first; names were tidied, nothing else was added.'); await pool.end(); process.exit(0); }

// How the plan wants staff without an NPI reported; without a rule their charges wait.
if (!(await query(`select 1 from o_payer_coding_rule where agency_id = $1 and payer_id = $2 and kind = 'no_npi' and deleted_at is null`, [id, payer.id])).length) await make('payer_coding_rule', { payer_id: payer.id, kind: 'no_npi', report_as: 'billing_only', effective_from: '2026-01-01', status: 'agency_policy', source: 'Demo billing policy (fictional)' });

/** The day `d` of the month `back` months before this one. */
const dayOf = (back: number, d: number) => { const [y, m] = today.split('-').map(Number) as [number, number]; const at = new Date(Date.UTC(y, m - 1 - back, d)); return at.toISOString().slice(0, 10); };
/** The same, moved off a weekend, because the office is closed then. */
const month = (back: number, d: number) => { const day = dayOf(back, d); const w = new Date(`${day}T12:00:00Z`).getUTCDay(); return w === 0 || w === 6 ? addDays(day, d > 2 ? (w === 6 ? -1 : -2) : (w === 6 ? 2 : 1)) : day; };
const monthEnd = (back: number) => dayOf(back - 1, 0);
/** What follows is written as if it were noon on that day, so histories read in the right order. */
const on = (day: string) => setClockOffset(Date.parse(`${day}T19:00:00Z`) - Date.now());
const person = async (first: string, last: string) => (await query<{ id: string }>(`select id from o_member where agency_id = $1 and first_name = $2 and last_name = $3 and deleted_at is null`, [id, first, last]))[0];
/** A signed note. A note for a contact that can be billed becomes a charge by itself. */
const signed = async (by: Ctx, about: { member_id: string; episode_id: string }, date: string, n: { minutes: number; method: string; place: string; type?: string; text: string; plan?: string }) => {
  on(date);
  const note = await make('note', { ...about, program_id: ecm.id, type: n.type ?? 'care_coordination', service_date: date, duration_minutes: n.minutes, contact_method: n.method, place_of_service: n.place, billable: true, diagnosis_code: 'Z59.819', author_id: by.user.id, status: 'signed', signed_by: by.user.id, signer_name: by.user.name, signed_at: `${date}T21:00:00Z`, narrative: n.text, plan: n.plan ?? null }, by);
  const [row] = await query<Record<string, unknown>>(`select * from o_note where id = $1`, [note.id]);
  await query(`update o_note set content_hash = $2 where id = $1`, [note.id, noteContentHash(row!)]);
  return note.id;
};
let story = 'already there';
if (!(await person('Lucia', 'Barrera'))) {
  on(month(3, 20));
  const member = await make('member', { first_name: 'Lucia', last_name: 'Barrera', date_of_birth: '1968-06-11', sex_at_birth: 'F', cin: '97000021L', status: 'active', phone: '(805) 555-0142', email: 'lucia.barrera@example.org', street: '218 Demo Lane', city: 'Santa Maria', state: 'CA', zip: '93454', county: 'santa_barbara', spoken_language: 'spanish', written_language: 'spanish', housing_status: 'at_risk_of_losing_housing', care_manager_id: manager.user.id, ok_text: true, ok_voicemail: true,
    about: 'Lives with her grandson Mateo, 9. Prefers calls after 3 PM. Diabetes and high blood pressure.' });
  await make('coverage', { member_id: member.id, payer_id: payer.id, plan_name: PLAN, member_number_text: '97000021L', rank: 1, effective_date: `${month(3, 1).slice(0, 4)}-01-01`, county: 'santa_barbara', status: 'active', last_verified_on: today, last_verified_result: 'Active' });
  await make('member_contact', { member_id: member.id, first_name: 'Rosario', last_name: 'Barrera', relationship: 'sibling', phone: '(805) 555-0143' }).catch(() => undefined);
  const referral = await make('referral', { program_id: ecm.id, payer_id: payer.id, member_id: member.id, status: 'converted', origin: 'hospital', arrived_by: 'Fax', referral_type: 'community', referrer_name: 'Dana Discharge', referrer_relationship: 'Discharge planner', referrer_phone: '(805) 555-0190', source_organization_id: hospital?.id ?? null,
    received_at: `${month(3, 20)}T17:20:00Z`, referral_date: month(3, 20), person_first_name: 'Lucia', person_last_name: 'Barrera', person_dob: '1968-06-11', person_cin: '97000021L', person_phone: '(805) 555-0142', person_address: '218 Demo Lane, Santa Maria, CA 93454', member_aware: 'yes', person_language: 'spanish', populations: ['avoidable_utilization'], reason: 'Third emergency visit in four months for high blood sugar. Lives with a grandchild, behind on rent, no regular doctor.', owner_id: intake.user.id }, intake);
  const episode = await make('episode', { member_id: member.id, program_id: ecm.id, payer_id: payer.id, referral_id: referral.id, stage: 'enrolled', engagement_status: 'accepted', engagement_status_date: month(3, 26), outreach_started_on: month(3, 22), enrolled_on: month(3, 26), benefit_start: month(3, 26), populations: ['avoidable_utilization'], care_manager_id: manager.user.id, backup_care_manager_id: clinician.user.id, supervisor_id: supervisor.user.id, assessment_done: month(2, 4), care_plan_due: month(1, 20) });
  const about = { member_id: member.id, episode_id: episode.id };
  on(month(3, 22)); await make('outreach_attempt', { ...about, method: 'phone', outcome: 'left_message', duration_minutes: 5, staff_id: manager.user.id, comment: 'Left a message in Spanish with a callback number.' }, manager);
  on(month(3, 26)); await make('outreach_attempt', { ...about, method: 'in_person', outcome: 'reached', place_of_service: '12', duration_minutes: 30, staff_id: manager.user.id, comment: 'Met her at home. She wants help with the rent and with her diabetes, and agreed to take part.' }, manager);
  await make('authorization', { ...about, payer_id: payer.id, program_id: ecm.id, type: 'initial', status: 'approved', plan_reference: 'W7000021', start_date: month(3, 26), end_date: addDays(month(3, 26), 182), units_authorized: 120, diagnosis_code: 'Z59.819' });
  // A check answers for its own date and the covered days before it.
  for (const day of [monthEnd(3), monthEnd(2), monthEnd(1), today]) { on(day); await make('eligibility_check', { member_id: member.id, payer_id: payer.id, service_date: day, coverage_start: `${day.slice(0, 4)}-01-01`, coverage_end: `${day.slice(0, 4)}-12-31`, active: true, status: 'active', run_at: `${day}T16:00:00Z`, headline: 'Active' }); }

  await signed(clinician, about, month(2, 4), { minutes: 60, method: 'in_person', place: '12', text: 'Home visit for the comprehensive assessment. Lucia checks her blood sugar once or twice a week, because test strips run out before the end of the month. Morning readings on her meter were between 210 and 260. She takes metformin but often skips the evening dose when she works late. She has gone to the emergency room three times since June with high blood sugar. She has no regular doctor. She is two months behind on rent and is afraid of losing the apartment. She sleeps poorly and says she worries about her grandson Mateo, who lives with her.', plan: 'Find a primary care doctor who speaks Spanish. Ask the pharmacy about a larger supply of strips. Start an application for rent help.' });
  await signed(manager, about, month(2, 17), { minutes: 25, method: 'phone', place: '10', text: 'Phone call. Booked a first visit with a primary care clinic for the following week, with a Spanish-speaking doctor. Called the pharmacy together: strips are now filled for 90 days. Lucia gathered her lease and two pay stubs for the rent help application.', plan: 'Go with her to the first clinic visit. Send in the application for rent help.' });
  on(month(2, 4));
  const assessment = await startResponse(clinician, { formKey: 'ecm_comprehensive_assessment', memberId: member.id, episodeId: episode.id });
  const needs = Object.fromEntries((assessment.definition.pages.flatMap((p) => p.sections.flatMap((x) => x.fields))).filter((f) => f.key.endsWith('_need')).map((f) => [f.key, ['physical_need', 'housing_need', 'food_need', 'medications_need', 'social_need', 'income_need'].includes(f.key) ? 'yes' : 'no']));
  await completeResponse(clinician, assessment.response.id, { ...(assessment.response.answers as object), ...needs, assessment_date: month(2, 4), assessment_type: 'initial', method: 'in_person', location: 'Home', language_used: 'spanish',
    member_priorities: '“I want to stay in my apartment and be well enough to take Mateo to school.”', physical_conditions: 'Type 2 diabetes and high blood pressure. Takes metformin, often misses the evening dose.', er_past_6_months: 'yes', er_detail: 'Three visits since June for high blood sugar.', pain_today: 2,
    substances: ['none'], takes_medications: 'yes', medication_trouble: 'yes', medication_detail: 'Test strips run out before the end of the month.', memory_concerns: 'no', serious_illness: 'no', suicide_thoughts: 'no',
    housing_situation: 'own_or_rent_at_risk_of_losing_it', housing_detail: 'Two months behind on rent.', food_worry: 'sometimes', calfresh: 'no', transport_means: ['bus'], missed_care: 'yes', income_sources: ['work'], benefits_help: 'yes', isolation: 'sometimes', is_caregiver: 'yes', falls: 'no', feels_safe: 'yes', abuse_concern: 'no', ltss_before: 'yes', ltss_before_on: month(3, 24), ltss_before_where: 'Health plan nurse, by phone. Copy with the hospital referral.',
    physical_summary: 'High morning readings and no regular doctor. Wants a doctor who speaks Spanish.', medications_summary: 'Misses evening doses on work days. Wants strips that last the month.', housing_summary: 'Behind on rent. Wants to keep the apartment.', food_summary: 'Money for food runs short late in the month. Open to CalFresh.', income_summary: 'Works part time in the evenings. Wants help with the rent help form.', social_summary: 'Her sister Rosario lives nearby and can help with Mateo.',
    strengths: 'Close to her sister, reliable at work, keeps good records once she has a routine.', member_goals: '“Get my sugar down and catch up on the rent.”', barriers: 'Late work shifts, no car, no regular doctor.', assessor_summary: 'High emergency use linked to diabetes without regular care, and a real risk of losing her home. Wants to take part and has family nearby.', follow_up: 'Primary care visit, 90-day supply of strips, rent help application.',
    dental_trouble: 'no', mh_hospital_past_year: 'no', overdose_history: 'no', dementia_diagnosis: 'no', advance_directive: 'no', housing_program: 'no', utilities_trouble: 'yes', legal_matters: ['none'], ihss: 'no', has_caregiver: 'no',
    adl: Object.fromEntries(['bathing', 'dressing', 'eating', 'using_the_toilet', 'moving_from_bed_to_chair', 'walking', 'preparing_meals', 'managing_money', 'taking_medications', 'shopping', 'housework', 'using_the_phone', 'getting_to_places'].map((k) => [k, k === 'taking_medications' ? 1 : 0])),
  } as never, [{ field: 'pcp_last_visit', state: 'not_asked', reason: 'She does not remember the year.' }, { field: 'dental_last_visit', state: 'not_asked', reason: 'She does not remember the year.' }, { field: 'weapons_access', state: 'declined' }] as never);
  await signResponse(clinician, assessment.response.id);
  // The plan of care: written by the care manager, approved by the supervisor.
  on(month(2, 20));
  const plan = await make('care_plan', { ...about, status: 'draft', author_id: manager.user.id, start_date: month(2, 20), member_participated: true, member_words: '“I want to stay in my apartment and be well enough to take Mateo to school.”', domains: Object.fromEntries(['mental_health', 'dementia', 'substance_use', 'ltss', 'oral_health', 'palliative'].map((d) => [d, 'no_need'])) }, manager);
  const GOALS: Array<[string, string, string, number, string[], string, string[], string]> = [
    ['physical_developmental', 'Keep morning blood sugar under 150 on most days', 'in_progress', 50, ['Check blood sugar every morning and write it down', 'See the primary care doctor every three months'], '“I feel better on the days I check it.”', ['health_promotion', 'coordination'], 'High morning readings, no regular doctor'],
    ['housing', 'Catch up on rent and stay in the apartment', 'in_progress', 60, ['Send in the application for rent help', 'Agree on a payment plan with the landlord'], '“This is Mateo’s home too.”', ['community_referral'], 'Two months behind on rent'],
    ['community_social', 'Have someone to call before going to the emergency room', 'in_progress', 40, ['Save the nurse advice line in her phone', 'Ask her sister Rosario to be the backup for Mateo'], '“I went because I did not know who to call.”', ['family_supports'], 'Three emergency visits since June'],
  ];
  for (const [domain, goal, status, progress, actions, words, services, found] of GOALS) {
    const g = await make('care_plan_goal', { care_plan_id: plan.id, member_id: member.id, domain, goal, status, progress_pct: progress, member_words: words, core_services: services, found_in: [{ label: found }], start_date: month(2, 20), target_date: addDays(today, 75) }, manager);
    for (const description of actions) await make('care_plan_intervention', { care_plan_id: plan.id, goal_id: g.id, member_id: member.id, description, responsible_type: 'staff', status: 'planned', start_date: month(2, 20) }, manager);
  }
  await plans.submitCarePlan(manager, plan.id, supervisor.user.id).then(() => plans.approveCarePlan(supervisor, plan.id)).then(() => plans.recordSummaryShared(manager, plan.id, 'Reviewed together in person')).catch((e: Error) => console.log(`The care plan stays a draft: ${e.message}`));

  await signed(manager, about, month(1, 9), { minutes: 45, method: 'in_person', place: '11', text: 'Went with Lucia to her first visit at the clinic. The doctor raised the metformin dose and ordered an eye exam. A1c was 9.8. Lucia asked good questions and wrote down the answers. The rent help application was accepted and covers one month. The landlord agreed to a payment plan for the rest.', plan: 'Book the eye exam. Check in by phone in two weeks about the new dose.' });
  on(month(1, 9));
  for (const [name, dose, instructions] of [['metformin', '1000 mg', 'Twice a day with food'], ['lisinopril', '10 mg', 'Once a day']] as const) await make('medication', { member_id: member.id, name, dose, status: 'active', source: 'member', notes: instructions }, manager);
  await make('allergy', { member_id: member.id, allergen: 'Penicillin', type: 'medication', reaction: 'Rash', severity: 'mild', status: 'active' }, manager);
  await signed(manager, about, month(1, 23), { minutes: 20, method: 'phone', place: '10', text: 'Phone call. Morning readings are now between 140 and 180. No emergency visits since the last call. She had an upset stomach in the first week on the new dose, and it has passed. The first rent payment under the plan was made on time.', plan: 'Home visit next month. Bring the list of foods from the clinic.' });
  await signed(manager, about, month(0, Math.min(3, Number(today.slice(8)))), { minutes: 35, method: 'in_person', place: '12', text: 'Home visit. Readings on the meter were between 125 and 165 for the last ten days. Lucia has not been to the emergency room since the program began. The eye exam is still not booked, because the clinic did not call back. She has missed two evening doses this week when she worked late. Mateo’s school asked for a new vaccine record.', plan: 'Call the eye clinic with her. Try a phone alarm for the evening dose. Help with the vaccine record.' });
  setClockOffset(0);

  // Two claims: the first is paid, the second is with the plan. This month's visit is ready to bill.
  const [before] = await query<AgencyRow>(`select * from agency where id = $1`, [id]); const edi = ((before!.settings?.billing ?? {}) as { edi?: Record<string, unknown> }).edi ?? {};
  await saveBillingSettings(admin, { edi: { ...edi, senderId: 'ZZTESTSENDER', usageIndicator: 'P' } } as never);
  [admin, biller].forEach((c) => { c.agency = { ...before!, settings: { ...before!.settings, billing: { ...(before!.settings?.billing as object), edi: { ...edi, senderId: 'ZZTESTSENDER', usageIndicator: 'P' } } } } as AgencyRow; });
  // Claims leave only by an approved route: the administrator prepares it, the biller approves it.
  if (!(await approvedRoute(admin, payer.id, 'claims_out'))) {
    const [open] = await query<{ id: string }>(`select id from o_billing_route where agency_id = $1 and payer_id = $2 and transaction = 'claims_out' and status = 'draft' and deleted_at is null order by created_at limit 1`, [id, payer.id]);
    const route = open?.id ?? String((await addRoute(admin, { payer_id: payer.id, transaction: 'claims_out', route_type: 'direct_edi' })).id);
    await saveRoute(admin, route, { route_type: 'direct_edi', owner_user_id: biller.user.id, backup_user_id: admin.user.id, enrollment_evidence: 'Enrollment letter (fictional)', agreement_reference: 'Agreement 1 (fictional)', test_evidence: 'Test file accepted (fictional)', payer_identifiers: 'ZZTESTPLAN' });
    for (const step of ONBOARDING) await setOnboardingStep(admin, route, { key: step.key, done: true, on: month(3, 15), reference: 'On file (fictional)' });
    await approveRoute(biller, route);
  }
  const stamp = (day: string) => day.replace(/-/g, '');
  for (const [k, back] of [2, 1].entries()) {
    const sent = month(back - 1, 3) > today ? today : month(back - 1, 3); on(sent);
    const built = (await claims.buildClaims(admin, { payerId: payer.id, memberId: member.id, through: monthEnd(back) })).claims;
    if (!built.length) { console.log(`No charge was ready for ${monthEnd(back).slice(0, 7)}.`); continue; }
    for (const c of built) await claims.approveClaim(biller, c.id, { acknowledgeWarnings: true, reason: 'Warnings checked against the signed notes' });
    const batch = await claims.createBatch(biller, { claimIds: built.map((c) => c.id) }); await claims.transmitBatch(biller, batch.id, { reference: `UPLOAD-${stamp(sent)}` });
    const subs = await query<{ set_control: string }>(`select set_control from o_claim_submission where batch_record_id = $1`, [batch.id]);
    const control = String(910 + k * 10 + (Number(stamp(today).slice(-3)) % 7)).padStart(9, '0');
    const env = (kind: string, version: string, body: string[], n: number) => [`ISA*00*          *00*          *ZZ*ZZTESTPLAN     *ZZ*ZZTESTSENDER   *${stamp(sent).slice(2)}*0900*^*00501*${String(Number(control) + n).padStart(9, '0')}*0*P*:~`, `GS*${kind}*ZZTESTPLAN*ZZTESTSENDER*${stamp(sent)}*0900*${Number(control) + n}*X*${version}~`, ...body, `GE*1*${Number(control) + n}~`, `IEA*1*${String(Number(control) + n).padStart(9, '0')}~`].join('\n');
    await importEdi(admin, env('FA', '005010X231A1', ['ST*999*0001*005010X231A1~', `AK1*HC*${batch.group_control}*005010X222A1~`, ...subs.flatMap((s) => [`AK2*837*${s.set_control}*005010X222A1~`, 'IK5*A~']), `AK9*A*${subs.length}*${subs.length}*${subs.length}~`, `SE*${3 + subs.length * 2}*0001~`], 0));
    if (back !== 2) continue;
    const paidOn = month(1, 24); on(paidOn); const body: string[] = []; let total = 0;
    for (const c of built) {
      const [claim] = await query<{ number: string }>(`select number from o_claim where id = $1`, [c.id]); let sum = 0;
      const lines = await query<{ number: string; charge: number; units: number; service_code: string; modifier_1: string | null; modifier_2: string | null; service_date: string }>(`select number, charge::float, units::float, service_code, modifier_1, modifier_2, service_date::text from o_service_line where claim_id = $1 order by service_date`, [c.id]);
      const svc = lines.flatMap((l) => { sum += l.charge; return [`SVC*${['HC', l.service_code, l.modifier_1, l.modifier_2].filter(Boolean).join(':')}*${l.charge}*${l.charge}**${l.units}~`, `DTM*472*${stamp(l.service_date)}~`, `REF*6R*${l.number}~`]; });
      total += sum; body.push(`CLP*${claim!.number}*1*${sum}*${sum}*0*MC*PCN2100*11*1~`, 'NM1*QC*1*BARRERA*LUCIA****MI*97000021L~', ...svc);
    }
    const remit = await importEdi(admin, env('HP', '005010X221A1', ['ST*835*0001~', `BPR*I*${total}*C*ACH*CCP*01*999999992*DA*123456*1953865941**01*999988880*DA*98765*${stamp(paidOn)}~`, 'TRN*1*EFT0021*1953865941~', `DTM*405*${stamp(paidOn)}~`, `N1*PR*${PLAN.toUpperCase()}~`, 'REF*2U*ZZTEST1~', 'N1*PE*HARBOR COMMUNITY CARE SERVICES*XX*1234567893~', 'LX*1~', ...body, `SE*${body.length + 10}*0001~`], 1), { fileName: 'coastline-payment.txt' });
    const remitId = (remit.summary.remittances as Array<{ remittanceId: string }> | undefined)?.[0]?.remittanceId; if (remitId) await recordDeposit(admin, remitId, { date: addDays(paidOn, 1), amount: total, reference: 'BANK-0021' });
  }
  setClockOffset(0);
  await saveBillingSettings(admin, { edi } as never);
  await query(`update o_task set status = 'done', completed_at = coalesce(completed_at, $2) where member_id = $1 and status = 'open'`, [member.id, new Date()]);
  await make('task', { subject: 'Call the eye clinic with Lucia', type: 'call', priority: 'high', due_date: addDays(today, 1), assignee_id: admin.user.id, ...about });
  await make('task', { subject: 'Help Lucia with Mateo’s vaccine record', type: 'follow_up', priority: 'normal', due_date: addDays(today, 4), assignee_id: manager.user.id, ...about }).catch(() => undefined);
  story = 'added';
}
setClockOffset(0);

// ---------------------------------------------------------------- 3. A member whose care plan still has to be written, and new referrals
if (!(await person('Raymond', 'Tillery'))) {
  const back = (n: number) => addDays(today, -n); on(back(34));
  const member = await make('member', { first_name: 'Raymond', last_name: 'Tillery', date_of_birth: '1959-02-08', sex_at_birth: 'M', cin: '97000022R', status: 'active', phone: '(805) 555-0144', street: '41 Demo Court', city: 'Lompoc', state: 'CA', zip: '93436', county: 'santa_barbara', spoken_language: 'english', written_language: 'english', housing_status: 'shelter', care_manager_id: manager.user.id, about: 'Stays at a shelter in Lompoc. Uses a walker. Best reached in the morning.' });
  await make('coverage', { member_id: member.id, payer_id: payer.id, plan_name: PLAN, member_number_text: '97000022R', rank: 1, effective_date: `${back(34).slice(0, 4)}-01-01`, county: 'santa_barbara', status: 'active', last_verified_on: today, last_verified_result: 'Active' });
  const episode = await make('episode', { member_id: member.id, program_id: ecm.id, payer_id: payer.id, stage: 'enrolled', engagement_status: 'accepted', engagement_status_date: back(30), enrolled_on: back(30), benefit_start: back(30), populations: ['homeless_adult'], care_manager_id: manager.user.id, backup_care_manager_id: clinician.user.id, supervisor_id: supervisor.user.id, assessment_done: back(20), care_plan_due: addDays(today, 30) });
  const about = { member_id: member.id, episode_id: episode.id };
  await make('authorization', { ...about, payer_id: payer.id, program_id: ecm.id, type: 'initial', status: 'approved', plan_reference: 'W7000022', start_date: back(30), end_date: addDays(back(30), 182), units_authorized: 120, diagnosis_code: 'Z59.01' });
  await signed(clinician, about, back(20), { minutes: 55, method: 'in_person', place: '04', text: 'Assessment at the shelter. Raymond had a fall in October and uses a walker. His knee hurts on stairs. He has heart failure and weighs himself only when the shelter nurse reminds him. He takes four medicines and keeps them in a plastic bag without labels. He would like his own room by spring. He has a housing voucher interview coming up but lost his ID card.', plan: 'Ask the pharmacy for a weekly pill box. Replace the ID card. Ask his doctor about physical therapy.' });
  await signed(manager, about, back(11), { minutes: 30, method: 'phone', place: '10', text: 'Phone call. The pharmacy will fill a weekly pill box starting Monday. Raymond gained four pounds in three days and his ankles are swollen. Called his doctor’s office together, and they will see him tomorrow morning. The form for a new ID card is filled in and needs a fee waiver.', plan: 'Drive him to the visit tomorrow. Get the fee waiver signed at the shelter.' });
  await signed(manager, about, back(4), { minutes: 40, method: 'in_person', place: '04', text: 'Visit at the shelter. The doctor changed his water pill and the swelling is down. He now weighs himself every morning and writes it on a card. The ID card is on its way. The voucher interview is next month. He feels lonely in the evenings and would like to play chess with someone.', plan: 'Prepare for the voucher interview. Ask about physical therapy again. Look for a chess group at the senior center.' });
  setClockOffset(0);
}
const NEW: Array<[string, string, string, string, string, string]> = [
  ['Denise', 'Okonjo', '1974-09-30', 'english', 'smi_sud_adult', 'Leaving the hospital tomorrow. No place to stay and no follow-up visit booked.'],
  ['Victor', 'Salgado', '1951-04-17', 'spanish', 'ltc_risk', 'Lives alone, two falls since summer, daughter asks for help at home.'],
  ['Hannah', 'Pruitt', '1995-12-02', 'english', 'birth_equity', 'Seven months pregnant, sleeping at a friend’s, missed her last two clinic visits.'],
];
for (const [i, [first, last, dob, language, group, reason]] of NEW.entries()) {
  if ((await query(`select 1 from o_referral where agency_id = $1 and person_first_name = $2 and person_last_name = $3`, [id, first, last])).length) continue;
  await make('referral', { program_id: ecm.id, payer_id: cencal.id, status: 'new', origin: 'hospital', arrived_by: 'Fax', referral_type: 'community', referrer_name: 'Dana Discharge', referrer_relationship: 'Discharge planner', referrer_phone: '(805) 555-0190', source_organization_id: hospital?.id ?? null, received_at: new Date(Date.now() - (i + 1) * 3_600_000).toISOString(), referral_date: today, person_first_name: first, person_last_name: last, person_dob: dob, person_language: language, person_phone: `(805) 555-015${i}`, person_cin: `9700003${i}N`, member_aware: 'yes', populations: [group], reason, owner_id: null }, intake);
}

// ---------------------------------------------------------------- Lucia's own sign-in to the member website
// The password comes from the server's settings and is never written here. Without it no account is made. Nothing is sent to anybody.
const memberPassword = process.env.SEED_MEMBER_PASSWORD; const memberEmail = (process.env.SEED_MEMBER_EMAIL ?? 'lucia@demo.supportsync.test').toLowerCase(); let website = 'no SEED_MEMBER_PASSWORD, so no member sign-in was made';
if (memberPassword) {
  const lucia = (await person('Lucia', 'Barrera'))!; const { auth } = await import('../auth/auth.js'); const { portalSettings } = await import('../modules/portal/service.js'); const auths = await auth.$context;
  let [user] = await query<{ id: string }>(`select id from "user" where email = $1`, [memberEmail]);
  user ??= { id: (await auths.internalAdapter.createUser({ name: 'Lucia Barrera', email: memberEmail, emailVerified: true }, { method: 'email-password' })).id };
  const hash = await auths.password.hash(memberPassword); const [has] = await query(`select 1 from account where user_id = $1 and provider_id = 'credential'`, [user.id]);
  if (has) await query(`update account set password = $2 where user_id = $1 and provider_id = 'credential'`, [user.id, hash]); else await auths.internalAdapter.linkAccount({ userId: user.id, providerId: 'credential', accountId: user.id, password: hash });
  await query(`insert into portal_account (agency_id, user_id, kind, member_id, lang, enrolled_channel, identity_method, enrolled_by, enrolled_by_name, terms_version, terms_accepted_at, created_at, contact_confirmed_at) values ($1,$2,'member',$3,'en','in_person','known_to_staff',$4,$5,$6,$7,$7,$7) on conflict do nothing`,
    [id, user.id, lucia.id, manager.user.id, manager.user.name, portalSettings(agency).terms_version, new Date()]);
  await query(`update o_member set portal_enabled = true where id = $1`, [lucia.id]); website = `Lucia signs in to the member website as ${memberEmail}`;
}

// ---------------------------------------------------------------- 4. The next two weeks
const { calendar } = await agencySetup(id);
const types = await query<{ id: string; name: string }>(`select id, name from o_appointment_type where agency_id = $1 and deleted_at is null and status = 'active'`, [id]);
const type = (name: string) => types.find((t) => t.name === name)?.id ?? null;
const SLOTS: Array<[Ctx, number, number, string]> = [[admin, 9, 30, 'Office visit'], [admin, 14, 0, 'Phone check-in'], [manager, 9, 0, 'Home visit'], [manager, 11, 0, 'Phone check-in'], [manager, 15, 0, 'Community visit'], [clinician, 10, 0, 'Comprehensive assessment'], [supervisor, 13, 0, 'Care plan meeting']];
const cases = await query<{ member_id: string; id: string }>(`select e.member_id, e.id from o_episode e join o_member m on m.id = e.member_id where e.agency_id = $1 and e.stage in ('enrolled', 'outreach') and e.deleted_at is null and m.deleted_at is null order by m.last_name, m.first_name`, [id]);
// The administrator sees members too, so the calendar asks for a current license or certificate.
if (!(await query(`select 1 from o_staff_credential where agency_id = $1 and user_id = $2 and type = 'certification' and deleted_at is null`, [id, admin.user.id])).length) await make('staff_credential', { subject: 'staff', user_id: admin.user.id, type: 'certification', name: 'Community health worker certificate', identifier: 'CHW-2', issue_date: '2020-01-01', expiry_date: '2030-12-31', verification_status: 'verified' });
let visits = 0; let turn = 0; const problems = new Set<string>();
for (let n = 0; n < 15 && cases.length; n++) {
  const date = addDays(today, n); if (!isBusinessDay(date, calendar)) continue; const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  for (const [who, h, mi, name] of SLOTS) {
    const c = cases[turn++ % cases.length]!; const start = fromLocal({ y, m, d, h, mi, s: 0 }, agency.timezone); const end = new Date(start.getTime() + (name === 'Comprehensive assessment' ? 90 : name === 'Phone check-in' ? 30 : 60) * 60_000);
    if ((await query(`select 1 from o_calendar_event where agency_id = $1 and staff_id = $2 and deleted_at is null and status = 'scheduled' and start_at < $4 and end_at > $3`, [id, who.user.id, start.toISOString(), end.toISOString()])).length) continue;
    try { await createEvent(admin, { kind: 'appointment', title: name, member_id: c.member_id, episode_id: c.id, staff_id: who.user.id, appointment_type_id: type(name), start_at: start.toISOString(), end_at: end.toISOString() }); visits++; } catch (e) { problems.add(e instanceof ScheduleConflict ? e.warnings.map((w) => w.message).join(' ') : (e as Error).message); }
  }
}
// Open work that has long been late would make the first page a wall of red: a few stay late, the rest comes due over the next days.
const late = await query<{ id: string }>(`select id from o_task where agency_id = $1 and deleted_at is null and due_date < $2 and status not in ('done', 'completed', 'cancelled', 'canceled') order by due_date, created_at`, [id, today]);
for (const [i, t] of late.entries()) if (i >= 3) await query(`update o_task set due_date = $2 where id = $1`, [t.id, addDays(today, i % 8)]);

console.log(`Names tidied in ${renamed} places, ${testers.length} staff renamed. Lucia Barrera: ${story}. ${visits} visits added. ${Math.max(0, late.length - 3)} late tasks moved. ${website}.${problems.size ? ` Not booked: ${[...problems].join(' | ')}` : ''}`);
await pool.end(); process.exit(0);
