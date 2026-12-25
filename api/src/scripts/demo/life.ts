// The rest of a working agency: eligibility each month, claims and payments, this week's appointments, messages,
// tasks, partners, compliance and the other lists that would otherwise be empty.
/* eslint-disable @typescript-eslint/no-explicit-any */
import { act, at, attempt, call, day, find, goTo, make, ok, patch, Refused, state, who, workday } from './lib.js';
import { book, members, on } from './members.js';
import { CARE_MANAGERS, things } from './setup.js';

const step = (offset: number, hour: number, name: string, run: () => Promise<unknown>, minute = 0) => on(offset, hour, async () => { await attempt(name, run); }, minute);
const enrolled = () => members.filter((m) => m.episode && !m.lost);
const active = () => enrolled().filter((m) => ['active', 'plan_review', 'assessment', 'closed'].includes(m.stage));


// ---------- Eligibility and billing ----------

function verify(offset: number) {
  step(offset, 7, 'eligibility run', async () => {
    for (const m of members.filter((x) => x.id && x.stage !== 'declined')) {
      // A few were not checked this time: their charges wait, as they would.
      if (offset > -5 && m.n % 17 === 0) continue;
      await attempt(`eligibility ${m.first} ${m.last}`, () => ok('intake', 'POST', '/api/eligibility/manual', { memberId: m.id, payerId: things.payer.id, serviceDate: day(offset), result: 'active', source: 'portal', checkedOn: day(offset), coverageStart: `${day(offset).slice(0, 4)}-01-01`, evidenceNote: 'Plan portal shows active coverage.', evidenceReference: `PORTAL-${3000 + m.n}-${-offset}` }));
    }
    await attempt('charge recheck', () => ok('billing', 'POST', '/api/billing/charges/recheck', {}));
  });
}

const sent: Array<{ claims: any[] }> = [];
/** Builds claims for the services up to a day, has a second person approve them, and sends the batch. */
function billRun(offset: number, through: number, how: 'send' | 'approve' | 'draft') {
  step(offset, 9, 'bill run', async () => {
    await attempt('charge recheck', () => ok('billing', 'POST', '/api/billing/charges/recheck', {}));
    const built = await ok('billing', 'POST', '/api/billing/claims/build', { through: day(through), payerId: things.payer.id });
    const claims: any[] = built.claims ?? [];
    if (!claims.length) throw new Error(`nothing to bill through ${day(through)}: ${JSON.stringify(built).slice(0, 400)}`);
    if (how === 'draft') return;
    const approved: any[] = [];
    for (const [i, c] of claims.entries()) {
      // Some are left for the approver, as on any day.
      if (how === 'approve' && i % 2) continue;
      await attempt('claim approve', async () => { await ok('admin', 'POST', `/api/billing/claims/${c.id}/approve`, { acknowledgeWarnings: true, reason: 'Warnings checked against the note.' }); approved.push(c); });
    }
    if (how !== 'send' || !approved.length) return;
    const batch = await ok('billing', 'POST', '/api/billing/batches', { claimIds: approved.map((c) => c.id) });
    await ok('billing', 'POST', `/api/billing/batches/${batch.id ?? batch.batch?.id}/transmit`, {});
    sent.push({ claims: approved });
  });
}

/** The plan's payment file for a run: most paid in full, some denied, one paid short, some not answered yet. */
function pay(offset: number, run: number, answered: (i: number) => boolean, control: number) {
  step(offset, 11, 'remittance', async () => {
    const claims = sent[run]?.claims ?? []; if (!claims.length) throw new Error('no claims were sent');
    const body: string[] = []; let total = 0; let n = 0;
    for (const [i, c] of claims.entries()) {
      if (!answered(i)) continue;
      const claim = (await ok('billing', 'GET', `/api/o/claim/${c.id}`)); const record = claim.record ?? claim;
      const lines = await find('billing', 'service_line', 'claim_id', c.id);
      const denied = i % 9 === 4; const short = i % 11 === 6;
      const billed = lines.reduce((s: number, l: any) => s + Number(l.charge ?? 0), 0);
      const paid = denied ? 0 : short ? Math.round(billed * 60) / 100 : billed; total += paid; n++;
      body.push(`CLP*${record.number}*${denied ? 4 : 1}*${billed}*${paid}*0*MC*PCN-${control}-${i}*11*1~`);
      for (const l of lines) {
        const charge = Number(l.charge ?? 0); const linePaid = denied ? 0 : short ? Math.round(charge * 60) / 100 : charge;
        body.push(`SVC*HC:${[l.service_code, l.modifier_1, l.modifier_2].filter(Boolean).join(':')}*${charge}*${linePaid}**${l.units}~`, `DTM*472*${String(l.service_date).slice(0, 10).replace(/-/g, '')}~`);
        if (charge > linePaid) body.push(`CAS*CO*${denied ? 197 : 45}*${Math.round((charge - linePaid) * 100) / 100}~`);
        body.push(`REF*6R*${l.number}~`);
      }
    }
    const d = day(offset).replace(/-/g, '');
    const file = [`ISA*00*          *00*          *ZZ*953865941      *ZZ*HARBORCARE     *${d.slice(2)}*0900*^*00501*${String(control).padStart(9, '0')}*0*T*:~`, `GS*HP*953865941*HARBORCARE*${d}*0900*${control}*X*005010X221A1~`, 'ST*835*0001~', `BPR*I*${Math.round(total * 100) / 100}*C*ACH*CCP*01*999999992*DA*123456*1953865941**01*999988880*DA*98765*${d}~`, `TRN*1*EFT-${control}*1953865941~`, `DTM*405*${d}~`, 'N1*PR*CENCAL HEALTH~', 'REF*2U*95386~', 'N1*PE*HARBOR COMMUNITY CARE*XX*1234567893~', 'LX*1~', ...body, 'SE*0*0001~', `GE*1*${control}~`, `IEA*1*${String(control).padStart(9, '0')}~`].join('\n');
    if (!n) return;
    await ok('billing', 'POST', '/api/billing/edi/import', { content: file, fileName: `cencal-${d}.835`, payerId: things.payer.id, post: true });
  });
}

function billing() {
  verify(workday(-38)); billRun(workday(-36), -40, 'send');
  pay(workday(-22), 0, (i) => i % 13 !== 12, 101);
  verify(workday(-18)); billRun(workday(-16), -20, 'send');
  pay(workday(-4), 1, (i) => i % 3 !== 2, 102);
  verify(workday(-6)); billRun(workday(-3), -9, 'approve');
  verify(workday(-1)); billRun(0, -3, 'draft');
}

// ---------- This week and the next two ----------

async function eventStatus(cm: string, id: string, action: string) { await ok(cm, 'POST', `/api/calendar/events/${id}/status`, { action }); }

function appointments() {
  // The past week also had what did not happen.
  for (const [k, offset] of [-6, -4, -3, -2, -1].entries()) {
    step(workday(offset), 15, 'missed visit', async () => { const m = active()[k * 3]!; const id = await book(m, workday(offset), 15, 'home', 'Home visit'); await eventStatus(m.cm, id, 'no_show'); });
    step(workday(offset), 16, 'canceled visit', async () => { const m = active()[k * 3 + 1]!; const id = await book(m, workday(offset), 16, 'home', 'Home visit'); await ok(m.cm, 'POST', `/api/calendar/events/${id}/cancel`, { reason: 'member_request', cancelled_by: 'member' }); }, 20);
  }
  step(0, 7, 'booking ahead', async () => {
    let i = 0;
    for (const offset of [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14]) {
      if ([0, 6].includes(new Date(`${day(offset)}T12:00:00Z`).getUTCDay())) continue;
      const many = offset < 3 ? 9 : 6;
      for (let k = 0; k < many; k++, i++) {
        const list = active().filter((m) => m.stage !== 'closed'); const m = list[i % list.length]!;
        const phone = i % 4 === 3;
        await attempt('appointment ahead', async () => {
          const id = await book(m, offset, 9 + (k % 7), phone ? 'phone' : 'home', phone ? 'Phone check-in' : ['Home visit', 'Care plan review', 'Clinic visit together', 'Housing appointment'][i % 4]!);
          if (i % 3 === 0) await eventStatus(m.cm, id, 'confirm');
        });
      }
    }
    // The administrator's own day.
    for (const [offset, hour, title] of [[0, 10, 'Leadership huddle'], [0, 14, 'CenCal provider call'], [1, 11, 'Billing review'], [4, 9, 'All-staff meeting']] as const) {
      await attempt('own event', () => ok('admin', 'POST', '/api/calendar/events', { event: { title, kind: 'event', staff_id: who.admin!.id, start_at: at(workday(offset, 1), hour).toISOString(), end_at: at(workday(offset, 1), hour + 1).toISOString(), timezone: 'America/Los_Angeles', status: 'scheduled' } }));
    }
    for (const [n, title] of [[2, 'Diabetes self-management group'], [9, 'Tenant skills group']] as const) await attempt('group session', () => make('clinician', 'group_session', { title, session_date: day(workday(n, 1)) }));
  });
}

// ---------- Messages, tasks and the rest ----------

const TALK: Array<[string, string, string]> = [
  ['Your visit on Thursday', 'Hello, just confirming our visit. Does 10 in the morning still work for you?', 'Yes, 10 is good. Thank you.'],
  ['Ride to the clinic', 'I booked your ride for the clinic visit. The driver will call when they arrive.', 'Thank you so much. What time should I be ready?'],
  ['Housing papers', 'Could you send me a photo of your ID for the housing application?', 'I will find it tonight.'],
  ['Pharmacy refill', 'The pharmacy says your refill is ready for pickup.', 'I can go tomorrow afternoon.'],
];
/** How many days ago each conversation began, and the hour. */
export const talkDay = (k: number) => workday(-12 + k);
export const CONVERSATIONS = 14;
const hasAccess = new Set<string>();

/** A secure message is read on the member website, so the member first gets access: set up in person by the care manager, finished on the member's own phone. */
async function giveAccess(m: { id?: string; cm: string; first: string; last: string }) {
  if (hasAccess.has(m.id!)) return;
  const invite = await ok(m.cm, 'POST', `/api/members/${m.id}/portal/invites`, { kind: 'assisted', identity_method: 'known_to_staff' });
  const answer = await state.app.inject({ method: 'POST', url: `/api/portal/invite/${invite.path.split('/').pop()!.split('?')[0]}`, payload: { email: `${m.first}.${m.last}@example.test`.toLowerCase().replace(/[^a-z0-9.@-]/g, ''), password: state.password, accept_terms: true } });
  if (answer.statusCode >= 300) throw new Refused(`member website set-up: ${answer.statusCode} ${answer.body.slice(0, 300)}`);
  hasAccess.add(m.id!);
}

export async function converse(m: { id?: string; cm: string; first: string; last: string }, k: number) {
  const [subject, out, back] = TALK[k % TALK.length]!;
  await giveAccess(m);
  const thread = await ok(m.cm, 'POST', '/api/messaging/threads', { memberId: m.id, subject, person: { object: 'member', id: m.id }, message: { channel: 'secure', body: out } });
  // The app answers 200 and keeps no conversation when its rules refuse the first message.
  if (!thread.id) throw new Refused(`message refused: ${JSON.stringify(thread.result?.reasons)}`);
  if (k % 3 !== 2) await ok(m.cm, 'POST', '/api/messaging/dev/inbound', { threadId: thread.id, body: back, channel: 'secure' });
}

function messages() {
  for (let k = 0; k < CONVERSATIONS; k++) step(talkDay(k), 12, 'message', () => converse(active()[(k * 5 + 1) % active().length]!, k), k);
}

function tasks() {
  const WORK: Array<[string, string, number]> = [
    ['care_manager', 'Call the pharmacy about a refill', 0], ['care_manager', 'Send the housing application', 1], ['care_manager', 'Book a ride to the clinic', -1], ['care_manager2', 'Collect pay stubs', 0], ['care_manager2', 'Follow up on the CalFresh interview', 3],
    ['care_manager3', 'Check blood pressure readings', 0], ['supervisor', 'Review care plans waiting for approval', 0], ['supervisor', 'Prepare the caseload review', 4], ['intake', 'Call new referrals', 0], ['intake', 'Ask for the discharge summary', -2],
    ['billing', 'Work the denied claims', 0], ['billing', 'Reconcile the bank deposit', 2], ['admin', 'Sign the plan data sharing renewal', 0], ['admin', 'Approve the December time cards', 1], ['admin', 'Update the after-hours phone message', -3],
    ['privacy', 'Review last month’s restricted record openings', 2], ['nurse', 'Medication review for a new member', 1], ['clinician', 'Complete a depression screening', 0],
  ];
  step(workday(-5), 8, 'tasks', async () => {
    for (const [i, [as, subject, due]] of WORK.entries()) {
      const mine = active().filter((m) => m.cm === as);
      await attempt('task', () => make(as === 'admin' ? 'admin' : 'supervisor', 'task', { subject, status: 'open', priority: i % 5 === 0 ? 'high' : 'normal', due_date: day(due), assignee_id: who[as]!.id, ...(mine.length ? { member_id: mine[i % mine.length]!.id, episode_id: mine[i % mine.length]!.episode } : {}) }));
    }
  });
}

function partners() {
  step(workday(-20), 10, 'partners', async () => {
    for (const [name, organization_id, type, stage, amount, close] of [['Community Supports contract 2027', things.cencalOrg.id, 'plan_contract', 'proposal', 240000, 55], ['Discharge referral partnership', things.hospital.id, 'referral_partnership', 'meeting', 0, 29], ['Shelter in-reach days', things.shelter.id, 'referral_partnership', 'negotiation', 0, 14], ['Clinic co-location', things.clinic.id, 'referral_partnership', 'identified', 0, 90]] as const) {
      await attempt('opportunity', () => make('outreach', 'opportunity', { name, organization_id, type, stage, ...(amount ? { amount } : {}), close_date: day(close), next_step: 'Follow up by phone' }));
    }
    for (const [i, [first_name, last_name, status, source]] of ([['Gina', 'Marsh', 'new', 'website_form'], ['Hector', 'Ruiz', 'attempting', 'phone_call'], ['Ivy', 'Chen', 'contacted', 'community_partner'], ['Jamal', 'Reed', 'qualified', 'outreach_event'], ['Kara', 'Dunn', 'new', 'self_referral'], ['Leon', 'Ortiz', 'contacted', 'walk_in']] as const).entries()) {
      await attempt('lead', () => make('intake', 'lead', { first_name, last_name, status, source, phone: `(805) 555-02${20 + i}`, consent_to_contact: true, owner_id: who.intake!.id }));
    }
    await attempt('campaign', () => make('outreach', 'campaign', { name: 'Winter shelter outreach', status: 'active' }));
  });
}

function compliance() {
  step(workday(-15), 13, 'grievance', async () => {
    const [a, b] = [active()[2]!, active()[7]!];
    await attempt('grievance one', () => make('privacy', 'grievance', { kind: 'grievance', priority: 'standard', member_id: a.id, received_on: day(workday(-15)), method: 'phone_call', own_words: 'Nobody called me back about my ride for two days.', category: 'access_to_services', status: 'received' }));
    await attempt('grievance two', () => make('privacy', 'grievance', { kind: 'grievance', priority: 'standard', member_id: b.id, received_on: day(workday(-15)), method: 'in_person', own_words: 'The visit was moved twice without asking me.', category: 'staff_conduct', status: 'received' }));
    await attempt('incident', () => make(a.cm, 'incident_report', { type: 'fall_or_injury', severity: 'minor', occurred_at: at(workday(-16), 14).toISOString(), place: 'member_s_home', member_id: a.id, description: 'The member slipped on the front step during a visit. No injury seen; advised to tell the doctor.', immediate_action: 'Helped the member up and checked in by phone that evening.', status: 'submitted' }));
    await attempt('incident two', () => make(b.cm, 'incident_report', { type: 'property_loss_or_damage', severity: 'minor', occurred_at: at(workday(-15), 11).toISOString(), place: 'community', description: 'A staff phone was left on a bus and returned the same day. It was locked.', immediate_action: 'Retrieved from the transit office.', status: 'submitted' }));
    await attempt('privacy incident', () => make('privacy', 'privacy_incident', { category: 'sent_to_the_wrong_person', what_happened: 'A fax cover with a member’s first name went to the wrong clinic extension. The clinic destroyed it.', stage: 'reported' }));
    await attempt('records request', () => make('privacy', 'records_request', { member_id: b.id, kind: 'copies', requester: 'member', received_on: day(workday(-15)), method: 'in_person', status: 'received' }));
    for (const [m, recipientName] of [[a, 'Coast Valley Medical Center'], [b, 'Good Harbor Shelter']] as const) {
      await attempt('disclosure', () => ok(m.cm, 'POST', '/api/clinical/disclosures', { memberId: m.id, episodeId: m.episode, recipientName, purpose: 'care_coordination', categories: ['general_medical'], description: 'Visit summary and current medicines shared for follow-up care.' }));
    }
  });
}

function other() {
  step(workday(-8), 14, 'other lists', async () => {
    const list = active();
    for (const [i, service] of (['transportation', 'food_assistance', 'primary_care', 'dental', 'mental_health_services', 'legal_aid'] as const).entries()) {
      const m = list[i * 4]!; await attempt('outgoing referral', () => ok(m.cm, 'POST', '/api/clinical/referrals-out', { member_id: m.id, episode_id: m.episode, service, consent_basis: 'ascmi', organization_name: i % 2 ? 'Good Harbor Shelter' : 'Orcutt Family Health Clinic', reason: 'Member asked for help with this.' }));
    }
    await attempt('auditor', () => act('privacy', 'approve_auditor_access', { user_id: who.auditor!.id, organization: 'Central Coast Review Partners', purpose: 'Yearly review of Enhanced Care Management files asked for by the health plan.', program_ids: [things.ecm.id], from_on: day(-90), to_on: day(0), starts_on: day(-7), ends_on: day(30) }));
    for (let i = 0; i < 4; i++) { const m = list[i * 3 + 2]!; await attempt('waitlist', () => make('intake', 'waitlist_entry', { member_id: m.id, status: 'waiting' })); await attempt('recall', () => make(m.cm, 'recall', { member_id: m.id, due_date: day(i * 4 - 3), reason: 'Check in after the clinic visit', status: 'due' })); }
    await attempt('booking page', async () => {
      const types = (await find('admin', 'appointment_type', 'status', 'active')).filter((t: any) => /visit|check-in|meeting/i.test(t.name)).slice(0, 2);
      for (const t of types) await patch('admin', 'appointment_type', t.id, { online_bookable: true });
      await make('admin', 'booking_page', { name: 'Meet your care manager', slug: 'meet-care-manager', mode: 'request', assignment: 'one', active: true, staff_ids: [who.care_manager!.id], appointment_type_ids: types.map((t: any) => t.id) });
    });
    for (const [name, area, status] of [['Member privacy and confidentiality', 'privacy', 'active'], ['Home visit safety', 'safety', 'active'], ['Documentation timelines', 'quality', 'draft']] as const) await attempt('policy', () => make('admin', 'policy', { name, area, status, assignee_id: who.privacy!.id }));
    for (const [i, who2] of CARE_MANAGERS.entries()) await attempt('supervision', () => make('supervisor', 'supervision_session', { supervisor_id: who.supervisor!.id, supervisee_id: who[who2]!.id, session_date: day(workday(-3 - i * 7)) }));
    await attempt('time off', () => make('care_manager2', 'time_off_request', { user_id: who.care_manager2!.id, type: 'vacation', start_date: day(workday(12, 1)), end_date: day(workday(14, 1)) }));
    await attempt('agency contract', () => make('admin', 'agency_contract', { name: 'CenCal provider agreement', counterparty: 'CenCal Health', effective_date: `${day(0).slice(0, 4)}-01-01`, owner_id: who.director!.id }));
  });
}

export function planLife() {
  billing(); appointments(); messages(); tasks(); partners(); compliance(); other();
  void goTo; void state;
}
