// Each member walks the real path, step by step, on the day it happened: referral, intake, eligibility, acceptance,
// outreach, consent, authorization, first visit, assessment, care plan, follow-up visits, closing.
/* eslint-disable @typescript-eslint/no-explicit-any */
import { act, at, attempt, call, day, find, goTo, ok, paper, patch, upload, who, workday } from './lib.js';
import { people, type Spec } from './people.js';
import { CARE_MANAGERS, things } from './setup.js';

export interface Member extends Spec { cm: string; arrived: number; id?: string; ref?: string; episode?: string; lost?: boolean }
export interface Event { when: Date; order: number; run: () => Promise<void> }
export const members: Member[] = [];
export const events: Event[] = [];
/** Adds a step on a day. */
export const on = (offset: number, hour: number, run: () => Promise<void>, minute = 0) => { events.push({ when: at(offset, hour, minute), order: events.length, run }); };
export async function runEvents() {
  events.sort((a, b) => a.when.getTime() - b.when.getTime() || a.order - b.order);
  for (const e of events) { goTo(e.when); await e.run(); }
  events.length = 0;
}

const phone = (m: Spec) => `805555${String(120 + m.n).padStart(4, '0')}`;
const phoneShown = (m: Spec) => `(805) 555-${String(120 + m.n).padStart(4, '0')}`;
const cin = (m: Spec) => `9${String(1000000 + m.n * 7919).padStart(7, '0')}${'ABCDEFGH'[m.n % 8]}`;
/** A step of one member: when an earlier one was refused, the later ones are left out. */
const step = (m: Member, offset: number, hour: number, name: string, run: () => Promise<unknown>, minute = (m.n * 7) % 55) =>
  on(offset, hour, async () => { if (m.lost) return; const done = await attempt(`${name} ${m.first} ${m.last}`, async () => { await run(); return true; }); if (!done && ['referral', 'intake', 'accept'].includes(name)) m.lost = true; }, minute);

/** The first working day after `from`, at most today (offset 0). */
const after = (from: number, days: number) => Math.min(0, workday(Math.min(0, from + days), -1) > from ? workday(Math.min(0, from + days), -1) : workday(Math.min(0, from + days), 1));

const ARRIVED: Record<Spec['stage'], [number, number]> = { active: [-68, -40], closed: [-72, -66], plan_review: [-32, -24], assessment: [-22, -12], accepted: [-10, -5], outreach: [-18, -6], unreached: [-34, -24], new: [-2, 0], review: [-6, -3], waiting: [-9, -5], declined: [-30, -10] };

export function planMembers() {
  const seen: Record<string, number> = {};
  for (const spec of people()) {
    const [from, to] = ARRIVED[spec.stage]; const k = (seen[spec.stage] = (seen[spec.stage] ?? 0) + 1);
    const m: Member = { ...spec, cm: CARE_MANAGERS[spec.n % 3]!, arrived: workday(from + ((k * 5) % (to - from + 1))) };
    members.push(m); planOne(m);
  }
}

function planOne(m: Member) {
  const a = m.arrived; const fromPlan = m.n % 2 === 0;
  step(m, a, 9, 'referral', async () => {
    const r = await ok('intake', 'POST', '/api/o/referral', { direction: 'in', status: 'new', origin: fromPlan ? 'plan_assignment_file' : ['hospital', 'community_partner', 'self_or_family', 'provider'][m.n % 4], program_id: things.ecm.id, payer_id: things.payer.id,
      received_at: (await import('../../lib/clock.js')).now().toISOString(), referral_date: day(a), person_first_name: m.first, person_last_name: m.last, person_dob: m.dob, person_cin: cin(m), person_phone: phone(m), person_address: `${m.street}, ${m.city}, CA ${m.zip}`, person_language: m.language,
      populations: [m.population], referrer_phone: '8055550190', referrer_name: fromPlan ? 'Paul Anders' : 'Monica Reyes', reason: m.reason, member_aware: 'yes', arrived_by: fromPlan ? 'Electronic file' : 'Fax', referral_type: fromPlan ? 'plan' : 'community',
      referrer_relationship: fromPlan ? 'Health plan' : 'Discharge planner', source_organization_id: fromPlan ? things.cencalOrg.id : [things.hospital.id, things.shelter.id, things.clinic.id][m.n % 3] });
    m.ref = (r.record ?? r).id;
  });
  if (m.stage === 'new') return;
  step(m, a, 11, 'intake', async () => {
    await ok('intake', 'POST', `/api/intake/referrals/${m.ref}/claim`, {});
    if (m.stage === 'waiting') { await ok('intake', 'POST', `/api/intake/referrals/${m.ref}/request-information`, { what: 'A current phone number and the discharge summary.', dueDate: day(a + 7) }); return; }
    const linked = await ok('intake', 'POST', `/api/intake/referrals/${m.ref}/member`, { create: true }); m.id = linked.member_id;
    await patch('intake', 'member', m.id!, { sex_at_birth: m.sex, street: m.street, city: m.city, state: 'CA', zip: m.zip, county: m.city === 'San Luis Obispo' ? 'san_luis_obispo' : 'santa_barbara', housing_status: m.housing, spoken_language: m.language, written_language: m.language, ok_voicemail: true, ok_text: m.n % 4 !== 0 });
    await ok('intake', 'POST', '/api/eligibility/manual', { memberId: m.id, payerId: things.payer.id, serviceDate: day(a), result: 'active', source: 'portal', checkedOn: day(a), coverageStart: `${day(0).slice(0, 4)}-01-01`, planName: 'CenCal Health Medi-Cal', evidenceNote: 'Plan portal shows active coverage.', evidenceReference: `PORTAL-${1000 + m.n}` });
  });
  if (m.stage === 'waiting' || m.stage === 'review') return;
  if (m.stage === 'declined') { step(m, after(a, 3), 14, 'decline', () => ok('intake', 'POST', `/api/intake/referrals/${m.ref}/decline`, { reason: m.n % 2 ? 'Already enrolled in care management with another provider.' : 'Lives outside the counties the program serves.', outcome: 'declined' })); return; }
  const accepted = after(a, 1);
  step(m, accepted, 10, 'accept', async () => {
    await ok('intake', 'POST', `/api/intake/referrals/${m.ref}/accept`, { otherProgram: 'no', careManagerId: who[m.cm]!.id });
    m.episode = (await ok(m.cm, 'GET', `/api/members/${m.id}/case`)).episode.id;
  });
  if (m.stage === 'accepted') { if (m.n % 2) step(m, after(accepted, 1), 11, 'outreach', () => contact(m, 'phone', 'left_message', 'Left a message with my number and asked for a call back.')); return; }
  if (m.stage === 'unreached') {
    for (const [i, [method, outcome, note]] of ([['phone', 'left_message', 'Left a message.'], ['phone', 'no_answer', 'No answer.'], ['in_person', 'no_answer', 'Went to the address. Nobody was home, left a card.'], ['mail', 'other', 'Sent the welcome letter.']] as const).entries())
      step(m, after(accepted, 1 + i * 5), 13, 'outreach', () => contact(m, method, outcome, note));
    return;
  }
  step(m, after(accepted, 1), 11, 'outreach', () => contact(m, 'phone', 'left_message', 'Left a message with my number.'));
  if (m.stage === 'outreach') { step(m, after(accepted, 4), 15, 'outreach', () => contact(m, 'phone', m.n % 2 ? 'reached' : 'no_answer', m.n % 2 ? 'Talked briefly. Asked me to call again next week.' : 'No answer.')); return; }
  const agreed = after(accepted, 3);
  step(m, agreed, 10, 'contact', () => contact(m, 'phone', 'reached', 'Explained Enhanced Care Management. Member agreed to join and to a home visit.', 'yes'));
  step(m, agreed, 14, 'populations', () => patch('supervisor', 'episode', m.episode!, { populations_confirmed: [m.population], populations_evidence: 'Referral notes and recent plan records', backup_care_manager_id: who[CARE_MANAGERS[(m.n + 1) % 3]!]!.id }));
  const visit = after(agreed, 2);
  step(m, visit, 9, 'consent', async () => {
    const doc = await upload(m.cm, { member_id: m.id!, category: 'consent' }, `Consent form ${m.last} ${m.first}.pdf`, await paper('Consent to share information (ASCMI)', [`Member: ${m.first} ${m.last}`, `Signed on paper: ${day(visit)}`, 'Sample document with a fictional person.']), 'application/pdf');
    await ok(m.cm, 'POST', '/api/clinical/consents', { member_id: m.id, episode_id: m.episode, type: 'ascmi_ab133', criteria: { managed_care: true, bh_services: false, ji_prerelease: false }, choices: { SUD_PART2: 'Yes', HOUSING: 'Yes' }, contact_choice: 'Text only', contact_phone: phone(m), signers: ['member'], determined_by: who[m.cm]!.id, method: 'written', document_id: doc.id, signed_on: day(visit) });
  });
  step(m, visit, 10, 'authorization', async () => {
    await ok(m.cm, 'POST', `/api/members/${m.id}/authorization/request`, { route: 'portal', reference: `REQ-${2000 + m.n}`, unitsRequested: 144, overrideReason: 'The plan takes this request without the referral form.' });
  });
  step(m, visit, 13, 'visit', () => homeVisit(m, visit, 13, ['coordination'], 'First home visit. Went through the program, current medicines and what matters most to the member right now.', 'Book a clinic appointment and gather housing papers.'));
  if (!(m.stage === 'assessment' && m.n % 2)) step(m, after(visit, 2), 11, 'decision', async () => {
    const auth = await ok(m.cm, 'GET', `/api/members/${m.id}/authorization`);
    await ok(m.cm, 'POST', `/api/authorizations/${auth.current.id}/decision`, { decision: 'approved', decisionOn: day(after(visit, 2)), planReference: `W${1000100 + m.n}`, startDate: day(visit), endDate: day(visit + (m.n % 9 === 0 ? 72 : 364)), unitsAuthorized: 144, evidenceSource: 'portal' });
  });
  step(m, after(visit, 2), 15, 'enroll', () => act(m.cm, 'confirm_enrollment', { episode_id: m.episode }));
  if (m.stage === 'assessment') { step(m, after(visit, 3), 10, 'assessment draft', () => assessment(m, false)); return; }
  const assessed = after(visit, 4);
  step(m, assessed, 10, 'assessment', () => assessment(m, true));
  step(m, after(assessed, 1), 14, 'care plan', () => carePlan(m));
  if (m.stage === 'plan_review') return;
  // Follow-up contacts, every week or two until now.
  const NOTES: Array<[string, string]> = [['Met at home. Reviewed the care plan steps and refilled the pill organizer together.', 'Call the pharmacy about the refill.'], ['Phone check-in about transportation to the clinic. Ride booked for next week.', 'Confirm the ride the day before.'],
    ['Helped complete the housing application and collected pay stubs.', 'Submit the application.'], ['Went with the member to the primary care visit. Doctor adjusted blood pressure medicine.', 'Check readings in one week.'], ['Reviewed food resources and signed up for CalFresh.', 'Follow up on the CalFresh interview.']];
  for (let d = after(assessed, 8), i = 0; d <= -1 && i < 8; d = after(d, 9 + (m.n % 5)), i++) {
    const [text, plan] = NOTES[(m.n + i) % NOTES.length]!;
    step(m, d, 9 + (m.n % 6), 'follow-up', () => homeVisit(m, d, 9 + (m.n % 6), [i % 2 ? 'coordination' : 'health_promotion'], text, plan, i % 3 === 1 ? 'phone' : 'home'));
  }
  if (m.stage === 'closed') {
    step(m, -6, 16, 'closing', () => ok(m.cm, 'POST', `/api/episodes/${m.episode}/closing`, {}));
  }
}

async function contact(m: Member, method: string, outcome: string, comment: string, agreed?: 'yes') {
  await ok(m.cm, 'POST', `/api/members/${m.id}/contact`, { method, outcome, minutes: outcome === 'reached' ? 15 : 4, comment, ...(agreed ? { agreed } : {}) });
}

const slots = new Map<string, number>();
/** A free start for this care manager on that day, so no two visits of one person overlap. */
export function slot(cm: string, offset: number, hour: number): [number, number] { const key = `${cm}|${offset}`; const taken = slots.get(key) ?? 0; slots.set(key, taken + 1); const h = 8 + ((hour - 8 + taken) % 9); return [h, Math.floor(taken / 9) * 15]; }

export async function book(m: Member, offset: number, hour: number, where: 'home' | 'phone', title: string): Promise<string> {
  for (let attempts = 0; ; attempts++) {
  const [h, min] = slot(m.cm, offset, hour);
  const start = at(offset, h, min);
  const r = await call(attempts < 3 ? m.cm : 'supervisor', 'POST', '/api/calendar/events', { event: { title, kind: 'appointment', member_id: m.id, episode_id: m.episode, staff_id: who[m.cm]!.id, start_at: start.toISOString(), end_at: new Date(start.getTime() + (where === 'home' ? 45 : 30) * 60_000).toISOString(), timezone: 'America/Los_Angeles', status: 'scheduled', location_type: where === 'home' ? 'member_home' : 'phone' }, override_reason: 'Time agreed with the member.' });
  if (r.s < 300) return r.b.id ?? r.b.event.id;
  if (attempts >= 6) throw new Error(`${r.s} ${JSON.stringify(r.b).slice(0, 300)}`);
  }
}

/** A visit that took place: in the calendar, its note written and signed. */
async function homeVisit(m: Member, offset: number, hour: number, services: string[], text: string, plan: string, where: 'home' | 'phone' = 'home') {
  const id = await book(m, offset, hour, where, where === 'home' ? 'Home visit' : 'Phone check-in');
  for (const action of ['confirm', 'check_in', 'complete']) await ok(m.cm, 'POST', `/api/calendar/events/${id}/status`, { action });
  const n = await ok(m.cm, 'POST', `/api/calendar/events/${id}/note`, {});
  const note = n.id ?? n.note?.id ?? n.note_id;
  const [h] = [hour];
  await ok(m.cm, 'PATCH', `/api/clinical/notes/${note}/draft`, { patch: { start_time: `${String(h).padStart(2, '0')}:00`, end_time: `${String(h).padStart(2, '0')}:${where === 'home' ? 40 : 20}`, core_services: services, narrative: text, plan, diagnosis_code: 'Z59.00' } });
  // Some of yesterday's notes are still to be signed, as on any real day.
  if (offset >= -1 && m.n % 3 === 0) return;
  await ok(m.cm, 'POST', `/api/clinical/notes/${note}/sign`, {});
}

const AREAS = ['physical', 'oral', 'behavioral', 'substance', 'medications', 'cognitive', 'palliative', 'food', 'transportation', 'income', 'legal', 'functional', 'social', 'caregiver', 'safety'];
async function assessment(m: Member, finish: boolean) {
  const r = await ok(m.cm, 'POST', '/api/clinical/responses', { formKey: 'ecm_comprehensive_assessment', memberId: m.id, episodeId: m.episode });
  if (!finish) return;
  const needs = new Set([['physical', 'medications'], ['food', 'income'], ['transportation', 'physical'], ['behavioral', 'social']][m.n % 4]!);
  const unstable = m.housing !== 'housed';
  const answers = { ...r.response.answers, assessment_type: 'initial', method: 'in_person', member_priorities: unstable ? 'A stable place to live and staying out of the hospital.' : 'Feeling well enough to get out and see family.', housing_situation: ({ unsheltered: 'outside_in_a_vehicle_or_a_place_not_meant_for_living', shelter: 'shelter', staying_with_others: 'staying_with_others', at_risk_of_losing_housing: 'own_or_rent_at_risk_of_losing_it' } as Record<string, string>)[m.housing] ?? 'own_or_rent_stable', housing_need: unstable ? 'yes' : 'no', ...(unstable ? { housing_summary: 'Staying in temporary places since autumn.' } : {}), ltss_before: 'yes', ltss_before_on: day(-200), ltss_before_where: 'Plan assessment on file', strengths: 'Keeps appointments when a ride is arranged.', member_goals: 'Manage my health and keep my home.', assessor_summary: m.reason,
    ...Object.fromEntries(AREAS.map((a) => [`${a}_need`, needs.has(a) ? 'yes' : 'no'])), ...Object.fromEntries([...needs].map((a) => [`${a}_summary`, 'Needs help arranging this.'])) };
  const url = `/api/clinical/responses/${r.response.id}/complete`;
  const first = await call(m.cm, 'POST', url, { answers });
  // An assessment leaves no question open without a word: the rest were not asked at this visit.
  if (first.s >= 300) await ok(m.cm, 'POST', url, { answers, unanswered: (first.b.fields ?? []).map((f: any) => ({ field: f.path, state: 'not_asked', reason: 'Left for the next visit.' })) });
  await ok(m.cm, 'POST', `/api/clinical/responses/${r.response.id}/sign`, {});
}

const MEMBER_WORDS: Record<string, string> = {
  physical: 'I want a doctor I can go back to.', behavioral: 'I want to sleep and worry less.', housing: 'I want a place of my own that I can keep.', food: 'I do not want to run out of food before the month ends.',
  social: 'I want to see my family more.', medications: 'I want to understand what I take and why.', transportation: 'I want to get to my appointments without asking my neighbor.', income: 'I want my benefits to come through.',
};

let returned = false;
async function carePlan(m: Member) {
  const p = await act(m.cm, 'propose_care_plan', { episode_id: m.episode, from: 'assessment' });
  // An ECM goal is in the member's own words and answers something the assessment found: the finding it was proposed from.
  const answered = (g: any) => (g.found_in?.length ? g.found_in : (g.sources ?? []).filter((x: any) => x.kind !== 'template').map(({ label, quote, path }: any) => ({ label, quote, path })));
  const finding = (p.goals ?? []).map(answered).find((f: any[]) => f.length);
  const goals = (p.goals ?? []).map((all: any) => { const { key: _k, sources: _s, others: _o, ...g } = all; const found = answered(all); return { ...g, ...(found.length || finding ? { found_in: found.length ? found : finding } : {}) }; });
  const made = await act(m.cm, 'start_care_plan', { episode_id: m.episode, goals, no_need: (p.no_need ?? []).map((q: any) => q.domain), started_from: p.made_from });
  for (const g of await find(m.cm, 'care_plan_goal', 'care_plan_id', made.care_plan_id)) await patch(m.cm, 'care_plan_goal', g.id, { member_words: MEMBER_WORDS[g.domain] ?? 'I want to feel steadier day to day.' });
  const { now } = await import('../../lib/clock.js');
  await patch(m.cm, 'care_plan', made.care_plan_id, { member_participated: true, participation_method: 'in_person', participation_date: new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles' }).format(now()) });
  await ok(m.cm, 'POST', `/api/clinical/care-plans/${made.care_plan_id}/submit`, { reviewerId: who.supervisor!.id });
  if (m.stage === 'plan_review') return;
  // One goes back to its author, as happens.
  const back = !returned; returned = true;
  await ok('supervisor', 'POST', `/api/clinical/care-plans/${made.care_plan_id}/review`, back ? { decision: 'returned', comment: 'Please add a target date the member agrees with to the housing goal.' } : { decision: 'approved' });
  void phoneShown;
}
