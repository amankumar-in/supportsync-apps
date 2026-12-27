// The two members whose website the camera opens: Rosa with a realistic amount on file (a case, visits past and coming, a care plan, messages, to-dos, a form, a paper to sign,
// the health record, shared documents) and Nora, who has just joined and has nothing yet. Only for the pictures: it runs beside the demonstration agency of the check (look.yml copies it
// into api/src/scripts there) and is no part of the app. Everything is made through the running server's own routes, signed in as the demonstration staff and as the member, so each record
// is what real use would leave. Everything is invented. A step that the app refuses is told in the log and the rest goes on.
/* eslint-disable @typescript-eslint/no-explicit-any */
import '../db/as-script.js';
import '../objects/index.js';
import '../objects/clinical.js';
import '../modules/workforce/objects-people.js';
import '../modules/billing/index.js';
import '../platform/sensitive.js';
import { createHmac } from 'node:crypto';
import { PDFDocument, StandardFonts } from '@cantoo/pdf-lib';
import { pool, query } from '../db/client.js';
import { addDays, dayIn } from '../lib/agency-date.js';
import { now } from '../lib/clock.js';

async function fill(agencyId: string, memberId: string, login: { email: string; password: string }): Promise<void> {
  const [agency] = await query<{ timezone: string }>(`select timezone from agency where id = $1`, [agencyId]);
  const staffPassword = process.env.SEED_ADMIN_PASSWORD;
  if (!agency || !staffPassword) return;
  const server = `http://127.0.0.1:${process.env.PORT ?? 4310}`;
  const origin = (process.env.WEB_ORIGINS ?? '').split(',')[0]!.trim();
  const zone = agency.timezone;
  const today = dayIn(zone, now());
  const weekend = (d: string) => [0, 6].includes(new Date(`${d}T12:00:00Z`).getUTCDay());
  /** A working day, `n` days from today, moved off a weekend away from today. */
  const day = (n: number) => { let d = addDays(today, n); while (weekend(d)) d = addDays(d, n < 0 ? -1 : 1); return d; };
  /** An hour of the agency's day as a moment (California). */
  const at = (date: string, hour: number, minute = 0) => {
    for (const offset of [8, 7]) { const t = new Date(`${date}T00:00:00Z`); t.setUTCHours(hour + offset, minute); if (Number(new Intl.DateTimeFormat('en-US', { timeZone: zone, hour: 'numeric', hourCycle: 'h23' }).format(t)) === hour) return t; }
    return new Date(`${date}T${String(hour + 8).padStart(2, '0')}:00:00Z`);
  };

  type Who = { id: string; name: string; email: string; headers: Record<string, string>; password: string };
  // Sign-ins are limited to a few at a time, so a refused one waits and tries again.
  const signIn = async (email: string, password: string, extra: Record<string, string> = {}): Promise<Record<string, string>> => {
    for (let tries = 0; ; tries++) {
      const r = await fetch(`${server}/api/auth/sign-in/email`, { method: 'POST', headers: { 'content-type': 'application/json', origin }, body: JSON.stringify({ email, password }) });
      if (r.ok) return { cookie: r.headers.getSetCookie().map((c) => c.split(';')[0]).join('; '), origin, ...extra };
      if (r.status !== 429 || tries >= 6) throw new Error(`${email} cannot sign in: ${r.status} ${(await r.text()).slice(0, 200)}`);
      await new Promise((done) => setTimeout(done, 15_000));
    }
  };
  const staffRows = await query<{ id: string; name: string; email: string; role: string }>(`select u.id, u.name, u.email, r.key as role from membership m join "user" u on u.id = m.user_id join role r on r.id = m.role_id where m.agency_id = $1 and u.email like '%@demo.supportsync.test' and u.email not like 'new_hire%'`, [agencyId]);
  const who: Record<string, Who> = {};
  for (const s of staffRows) {
    if (!['care_manager', 'intake_coordinator', 'supervisor', 'clinician'].includes(s.role)) continue;
    try { who[s.role] = { ...s, password: staffPassword, headers: await signIn(s.email, staffPassword, { 'x-agency-id': agencyId }) }; } catch (error) { console.log(`Rosa: ${(error as Error).message}`); }
  }
  if (!who.care_manager || !who.intake_coordinator || !who.supervisor) { console.log('Rosa: the demonstration staff cannot sign in; nothing was added.'); return; }
  const member: Who = { id: '', name: 'Rosa Delgado', ...login, headers: await signIn(login.email, login.password) };
  who.member = member;

  async function call(as: string, method: string, url: string, body?: unknown, extra: Record<string, string> = {}): Promise<{ s: number; b: any }> {
    const p = who[as] ?? who.care_manager!;
    let proved = false; let reasoned = false;
    for (;;) {
      const form = body instanceof FormData;
      const r = await fetch(`${server}${url}`, { method, headers: { ...p.headers, ...extra, ...(body === undefined || form ? {} : { 'content-type': 'application/json' }) }, ...(body === undefined ? {} : { body: form ? body : JSON.stringify(body) }) });
      const text = await r.text(); let b: any; try { b = JSON.parse(text); } catch { b = text; }
      if (b?.code === 'identity_needed' && !proved) { proved = true; await fetch(`${server}/api/security/signing/check`, { method: 'POST', headers: { ...p.headers, 'content-type': 'application/json' }, body: JSON.stringify({ secret: p.password }) }); continue; }
      if (b?.code === 'opening_reason' && !reasoned) { reasoned = true; extra = { ...extra, 'x-restricted-open': encodeURIComponent(JSON.stringify({ reason: 'treatment' })) }; continue; }
      return { s: r.status, b };
    }
  }
  const ok = async (as: string, method: string, url: string, body?: unknown): Promise<any> => {
    const r = await call(as, method, url, body);
    if (r.s >= 300) throw new Error(`${method} ${url}: ${r.s} ${JSON.stringify(r.b).slice(0, 500)}`);
    return r.b;
  };
  const act = (as: string, name: string, input: unknown) => ok(as, 'POST', `/api/actions/${name}`, input);
  const make = async (as: string, object: string, data: Record<string, unknown>): Promise<any> => { const r = await ok(as, 'POST', `/api/o/${object}`, data); return r.record ?? r; };
  const failed: string[] = [];
  async function step<T>(name: string, run: () => Promise<T>): Promise<T | undefined> {
    try { return await run(); } catch (error) { failed.push(name); console.log(`Rosa, ${name}: ${(error as Error).message}`); return undefined; }
  }
  const paper = async (title: string, lines: string[]): Promise<Uint8Array> => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([612, 792]);
    const font = await doc.embedFont(StandardFonts.Helvetica); const bold = await doc.embedFont(StandardFonts.HelveticaBold);
    page.drawText('Harbor Community Care (demo)', { x: 56, y: 736, size: 11, font });
    page.drawText(title, { x: 56, y: 704, size: 18, font: bold });
    lines.forEach((line, i) => page.drawText(line, { x: 56, y: 668 - i * 20, size: 11, font }));
    return doc.save();
  };
  const upload = async (as: string, category: string, name: string, title: string, lines: string[]): Promise<any> => {
    const form = new FormData();
    form.set('member_id', memberId); form.set('category', category);
    form.set('file', new Blob([(await paper(title, lines)) as unknown as ArrayBuffer], { type: 'application/pdf' }), name);
    const r = await ok(as, 'POST', '/api/documents/upload', form);
    const doc = r.results?.[0]?.document;
    if (!doc) throw new Error(`upload refused: ${JSON.stringify(r).slice(0, 200)}`);
    return doc;
  };

  const cm = who.care_manager.id;
  const { createRecord, updateRecord } = await import('../platform/engine.js');
  const ctx = await (await import('../modules/workflow/store.js')).systemCtx(agencyId);
  const SYSTEM = Symbol.for('supportsync.system_write');
  const put = async (object: string, data: Record<string, unknown>) => await createRecord(ctx, object, { ...data, [SYSTEM]: true }, { system: true }) as { id: string };
  const [program] = await query<{ id: string }>(`select id from o_program where agency_id = $1 and type = 'ecm' and deleted_at is null order by created_at limit 1`, [agencyId]);
  const [payer] = await query<{ id: string }>(`select id from o_payer where agency_id = $1 and name = 'CenCal Health' and deleted_at is null limit 1`, [agencyId]);
  if (!program || !payer) { console.log('Rosa: the demonstration program or plan is missing; nothing was added.'); return; }
  const CIN = '90147258D';

  // The case: referral, eligibility, acceptance, consent, authorization, enrollment.
  let [episode] = await query<{ id: string }>(`select id from o_episode where agency_id = $1 and member_id = $2 and deleted_at is null limit 1`, [agencyId, memberId]);
  if (!episode) await step('referral', async () => {
    const [hospital] = await query<{ id: string }>(`select id from o_organization where agency_id = $1 and type = 'hospital' and deleted_at is null order by created_at limit 1`, [agencyId]);
    let [referral] = await query<{ id: string }>(`select id from o_referral where agency_id = $1 and member_id = $2 and deleted_at is null limit 1`, [agencyId, memberId]);
    if (!referral) {
    referral = await make('intake_coordinator', 'referral', { source_organization_id: hospital?.id, direction: 'in', status: 'new', origin: 'community_partner', program_id: program.id, payer_id: payer.id, received_at: now().toISOString(), referral_date: day(-40), person_first_name: 'Rosa', person_last_name: 'Delgado', person_dob: '1968-03-14', person_cin: CIN, person_phone: '8055550147', person_address: '214 West Orange Street, Santa Maria, CA 93458', person_language: 'english', populations: ['avoidable_utilization'], referrer_phone: '8055550190', referrer_name: 'Dana Discharge', reason: 'Two hospital stays since summer. Diabetes and high blood pressure; needs help with appointments and keeping the apartment.', member_aware: 'yes', arrived_by: 'Fax', referral_type: 'community', referrer_relationship: 'Discharge planner' }) as { id: string };
    await ok('intake_coordinator', 'POST', `/api/intake/referrals/${referral.id}/claim`, {});
    await ok('intake_coordinator', 'POST', `/api/intake/referrals/${referral.id}/member`, { memberId });
    }
    await step('eligibility', () => ok('intake_coordinator', 'POST', '/api/eligibility/manual', { memberId, payerId: payer.id, serviceDate: today, result: 'active', source: 'portal', checkedOn: today, coverageStart: `${today.slice(0, 4)}-01-01`, planName: 'CenCal Health Medi-Cal', evidenceNote: 'Plan portal shows active coverage.', evidenceReference: 'PORTAL-4471' }));
    await ok('intake_coordinator', 'POST', `/api/intake/referrals/${referral!.id}/accept`, { otherProgram: 'no', careManagerId: cm });
  });
  [episode] = await query<{ id: string }>(`select id from o_episode where agency_id = $1 and member_id = $2 and deleted_at is null limit 1`, [agencyId, memberId]);
  if (!episode) { console.log('Rosa: no case could be opened; the rest is left for the next start.'); return; }
  const episodeId = episode.id;

  await step('first contact', () => ok('care_manager', 'POST', `/api/members/${memberId}/contact`, { method: 'phone', outcome: 'reached', minutes: 15, comment: 'Explained Enhanced Care Management. Member agreed to join and to a home visit.', agreed: 'yes' }));
  await step('consent', async () => {
    const doc = await upload('care_manager', 'consent', 'Consent to share information.pdf', 'Consent to share information', ['Member: Rosa Delgado', `Signed on paper: ${day(-30)}`, 'Sample document with an invented person.']);
    await ok('care_manager', 'POST', '/api/clinical/consents', { member_id: memberId, episode_id: episodeId, type: 'ascmi_ab133', criteria: { managed_care: true, bh_services: false, ji_prerelease: false }, choices: { SUD_PART2: 'Yes', HOUSING: 'Yes' }, contact_choice: 'Text only', contact_phone: '8055550147', signers: ['member'], determined_by: cm, method: 'written', document_id: doc.id, signed_on: day(-30) });
    await step('share consent copy', () => ok('care_manager', 'PUT', `/api/members/${memberId}/portal/documents/${doc.id}`));
  });
  await step('authorization', async () => {
    await ok('care_manager', 'POST', `/api/members/${memberId}/authorization/request`, { route: 'portal', reference: 'REQ-4471', unitsRequested: 144, overrideReason: 'The plan takes this request without the referral form.' });
    const auth = await ok('care_manager', 'GET', `/api/members/${memberId}/authorization`);
    await ok('care_manager', 'POST', `/api/authorizations/${auth.current.id}/decision`, { decision: 'approved', decisionOn: today, planReference: 'W1000471', startDate: day(-28), endDate: day(330), unitsAuthorized: 144, evidenceSource: 'portal' });
  });

  // Visits: past ones with their notes, and coming ones.
  const book = async (date: string, hour: number, where: 'member_home' | 'phone' | 'telehealth' | 'site', title: string, minutes: number, minute = 0): Promise<string> => {
    const start = at(date, hour, minute);
    const site = where === 'site' ? (await query<{ id: string }>(`select id from o_site where agency_id = $1 and deleted_at is null order by created_at limit 1`, [agencyId]))[0] : undefined;
    const kind = { member_home: 'Home visit', phone: 'Phone check-in', telehealth: 'Video visit', site: 'Care plan meeting' }[where];
    const [type] = await query<{ id: string }>(`select id from o_appointment_type where agency_id = $1 and name = $2 and deleted_at is null limit 1`, [agencyId, kind]);
    const body = { event: { title, kind: 'appointment', ...(type ? { appointment_type_id: type.id } : {}), member_id: memberId, episode_id: episodeId, staff_id: cm, start_at: start.toISOString(), end_at: new Date(start.getTime() + minutes * 60_000).toISOString(), timezone: zone, status: 'scheduled', location_type: where, ...(site ? { site_id: site.id } : {}) }, override_reason: 'Time agreed with the member.' };
    let r = await call('care_manager', 'POST', '/api/calendar/events', body);
    if (r.s === 403) r = await call('supervisor', 'POST', '/api/calendar/events', body);
    if (r.s >= 300) throw new Error(`${r.s} ${JSON.stringify(r.b).slice(0, 300)}`);
    return r.b.id ?? r.b.event.id;
  };
  const NOTES: Array<[number, 'member_home' | 'phone', string, string, string]> = [
    [-24, 'member_home', 'Home visit', 'Met at home. Went through the program, current medicines and what matters most right now: staying out of the hospital and keeping the apartment.', 'Book the primary care visit and gather housing papers.'],
    [-13, 'phone', 'Phone check-in', 'Phone check-in. Ride to the clinic booked. Member takes the morning medicines most days.', 'Confirm the ride the day before.'],
    [-5, 'member_home', 'Home visit', 'Filled the pill organizer together and finished the utility assistance application.', 'Send the application and check blood pressure readings next visit.'],
  ];
  for (const [offset, where, title, narrative, plan] of NOTES) await step(`visit ${title}`, async () => {
    const id = await book(day(offset), 10, where, title, where === 'phone' ? 30 : 45);
    for (const action of ['confirm', 'check_in', 'complete']) await ok('care_manager', 'POST', `/api/calendar/events/${id}/status`, { action });
    const n = await ok('care_manager', 'POST', `/api/calendar/events/${id}/note`, {});
    const note = n.id ?? n.note?.id ?? n.note_id;
    await ok('care_manager', 'PATCH', `/api/clinical/notes/${note}/draft`, { patch: { start_time: '10:00', end_time: where === 'phone' ? '10:25' : '10:40', core_services: ['coordination'], narrative, plan, diagnosis_code: 'Z59.00' } });
    await ok('care_manager', 'POST', `/api/clinical/notes/${note}/sign`, {});
  });
  await step('enrollment', () => act('care_manager', 'confirm_enrollment', { episode_id: episodeId }));
  const AHEAD: Array<[number, number, 'member_home' | 'phone' | 'telehealth' | 'site', string, number]> = [
    [2, 10, 'member_home', 'Home visit', 45], [6, 14, 'phone', 'Phone check-in', 30], [10, 11, 'site', 'Care plan review', 45], [17, 9, 'telehealth', 'Video check-in', 30], [31, 10, 'member_home', 'Home visit', 45],
  ];
  for (const [offset, hour, where, title, minutes] of AHEAD) await step(`coming ${title}`, () => book(day(offset), hour, where, title, minutes, 30));

  // The care plan, approved and shared with the member. CenCal asks for its own assessment form first, which a person fills
  // by hand, so the plan is put on the chart directly, as the other demonstration records are.
  await step('care plan', async () => {
    if ((await query(`select 1 from o_care_plan where agency_id = $1 and member_id = $2 and deleted_at is null`, [agencyId, memberId])).length) return;
    const about = { member_id: memberId, episode_id: episodeId };
    const plan = await put('care_plan', { ...about, author_id: cm, start_date: day(-20), review_cycle_months: 6, review_due: day(160), summary: 'We are working on three things: staying out of the hospital, understanding your medicines and getting to your appointments.', member_words: 'I want to stay well and keep my apartment.', strengths: 'You keep your appointments when a ride is arranged, and your daughter is close by.', member_participated: true, participation_method: 'in_person', participation_date: day(-20) });
    const goals: Array<[string, string, string, number, number, Array<[string, string, string, number]>]> = [
      ['physical_developmental', 'Keep blood sugar and blood pressure in a healthy range', 'I want to stay out of the hospital.', 45, 75, [['member', 'Check your blood pressure and write it down', 'Every morning', 7], ['staff', 'Book the next primary care visit', 'Once', 12]]],
      ['medications', 'Take every medicine as prescribed', 'I want to understand what I take and why.', 60, 60, [['member', 'Fill the pill organizer on Sundays', 'Every week', 6], ['staff', 'Go over the medicine list together', 'Each home visit', 10]]],
      ['transportation', 'Get to every appointment', 'I want to get there without asking a neighbor.', 75, 45, [['staff', 'Arrange a ride before each clinic visit', 'Each visit', 9], ['member', 'Tell your care manager about new appointments', 'As they come', 30]]],
    ];
    for (const [i, [domain, goal, words, progress, target, steps]] of goals.entries()) {
      const g = await put('care_plan_goal', { care_plan_id: plan.id, member_id: memberId, domain, goal, member_words: words, status: 'in_progress', progress_pct: progress, start_date: day(-20), target_date: day(target), position: i + 1 });
      for (const [j, [by, description, frequency, due]] of steps.entries()) await put('care_plan_intervention', { care_plan_id: plan.id, goal_id: g.id, member_id: memberId, description, frequency, responsible_type: by, ...(by === 'staff' ? { responsible_user_id: cm } : {}), start_date: day(-20), due_date: day(due), status: 'in_progress', position: j + 1 });
    }
    const at = now();
    await updateRecord(ctx, 'care_plan', plan.id, { status: 'active', submitted_at: at, submitted_by: cm, approved_at: at, approved_by: who.supervisor!.id, approver_name: who.supervisor!.name, summary_shared_at: at, summary_shared_how: 'Gone through together at the home visit', [SYSTEM]: true } as Record<string, unknown>, { system: true });
  });
  await step('care team', () => make('care_manager', 'care_team_member', { member_id: memberId, episode_id: episodeId, kind: 'outside', name: 'Dr. Elena Ruiz', role: 'primary_care_provider', organization_name: 'Orcutt Family Health Clinic', phone: '8055550163', sharing_basis: 'treatment' }));

  // Health record.
  /** A health record entry is made by whoever of these the app lets. */
  const chartOk = async (method: string, url: string, body: unknown): Promise<any> => {
    let r = { s: 0, b: null as any };
    for (const as of ['care_manager', 'clinician', 'supervisor']) { if (!who[as]) continue; r = await call(as, method, url, body); if (r.s < 300) return r.b; }
    throw new Error(`${method} ${url}: ${r.s} ${JSON.stringify(r.b).slice(0, 300)}`);
  };
  const enter = async (object: string, data: Record<string, unknown>) => chartOk('POST', `/api/o/${object}`, data);
  for (const a of [{ allergen: 'Penicillin', type: 'medication', reaction: 'Hives', severity: 'moderate' }, { allergen: 'Peanuts', type: 'food', reaction: 'Swollen lips', severity: 'severe' }]) await step('allergy', () => enter('allergy', { member_id: memberId, ...a }));
  for (const [code, description, primary] of [['E11.9', 'Type 2 diabetes mellitus without complications', true], ['I10', 'Essential (primary) hypertension', false], ['E78.5', 'Hyperlipidemia, unspecified', false]] as const) await step('diagnosis', () => enter('diagnosis', { member_id: memberId, code, description, kind: 'diagnosis', is_primary: primary, onset_date: '2023-04-10' }));
  for (const [name, dose, frequency, indication] of [['Metformin 500 mg tablet', '1 tablet', 'Twice a day with food', 'Diabetes'], ['Lisinopril 10 mg tablet', '1 tablet', 'Every morning', 'Blood pressure'], ['Atorvastatin 20 mg tablet', '1 tablet', 'At bedtime', 'Cholesterol']] as const) await step('medication', () => enter('medication', { member_id: memberId, name, dose, frequency, indication, route: 'by_mouth', source: 'bottle', status: 'active', start_date: '2025-02-03', prescriber: 'Dr. Elena Ruiz', pharmacy: 'Main Street Pharmacy' }));
  for (const [vaccine, given] of [['Influenza, seasonal', '2026-10-06'], ['COVID-19', '2026-09-18'], ['Tdap', '2021-05-12']] as const) await step('immunization', () => enter('immunization', { member_id: memberId, vaccine, status: 'reported', given_on: given }));
  await step('lab results', async () => {
    const tests: Array<[string, string, string, string, string]> = [['Hemoglobin A1c', '%', '4.0-5.6', '6.9', 'high'], ['Glucose, fasting', 'mg/dL', '70-99', '104', 'high'], ['LDL cholesterol', 'mg/dL', '0-99', '96', 'normal'], ['Creatinine', 'mg/dL', '0.6-1.3', '0.9', 'normal']];
    const { record } = await chartOk('POST', '/api/orders', { member_id: memberId, type: 'lab', items: tests.map(([name, unit, reference_range]) => ({ name, unit, reference_range })), ordering_name: 'Dr. Elena Ruiz', ordered_on: day(-9), responsible_id: cm });
    await chartOk('POST', `/api/orders/${record.id}/results`, { status: 'final', collected_on: day(-9), resulted_on: day(-8), lab_name: 'Central Coast Clinical Laboratory', lines: tests.map(([test_name, unit, reference_range, value, flag]) => ({ test_name, unit, reference_range, value, flag })) });
    await chartOk('POST', `/api/orders/${record.id}/review`, { release: true, comment: 'Reviewed.', outside_provider: 'Dr. Elena Ruiz', member_comment: 'Your sugar is coming down. Keep taking your medicine each day.' });
  });

  // Shared documents, besides the consent.
  for (const [category, name, title, lines] of [
    ['other', 'Welcome to your care team.pdf', 'Welcome to your care team', ['Your care manager helps you with appointments, rides,', 'medicines and paperwork.', 'Call (805) 555-0100 on weekdays from 8 to 5.']],
    ['other', 'Ride to the clinic.pdf', 'Your ride to the clinic', ['Ask your care manager at least two working days before a visit.', 'The driver calls when they arrive.']],
  ] as Array<[string, string, string, string[]]>) await step('shared document', async () => {
    const doc = await upload('care_manager', category, name, title, lines);
    await ok('care_manager', 'PUT', `/api/members/${memberId}/portal/documents/${doc.id}`);
  });

  // Something to sign and a form to fill in. An agency has its starter forms from the server's start; a copy made after it gets them here.
  await step('starter forms', async () => {
    await (await import('../modules/consents/forms.js')).ensureStarterConsentForms(agencyId);
    await (await import('../modules/clinical/forms.js')).seedStandardForms(ctx);
  });
  await step('paper to sign', async () => {
    const [form] = await query<{ id: string }>(`select id from o_document_template where agency_id = $1 and consent_type = 'telehealth_video' and deleted_at is null limit 1`, [agencyId]);
    await act('care_manager', 'send_consents', { member_id: memberId, forms: [form?.id ?? ''], delivery: 'send', language: 'english' });
  });
  await step('form to fill in', async () => {
    const forms = await query<{ id: string }>(`select id from o_form_definition where agency_id = $1 and deleted_at is null and published_version is not null and who_may_fill::text ilike '%member%' order by key limit 1`, [agencyId]);
    if (!forms[0]) throw new Error('no published form a member may fill in');
    await act('care_manager', 'assign_forms', { member_id: memberId, form_id: forms[0].id, episode_id: episodeId, due_date: day(7), send: 'portal' });
  });

  // Messages both ways.
  for (const [subject, out, back, again] of [
    ['Your visit this week', 'Hi Rosa, just confirming our home visit. Does 10:30 still work for you?', 'Yes, 10:30 is good. Thank you.', 'Great. Please have your pill bottles out so we can fill the organizer.'],
    ['Ride to the clinic', 'I booked your ride for the clinic visit. The driver will call when they arrive.', 'Thank you so much. What time should I be ready?', 'Please be ready by 9:15.'],
  ]) await step('messages', async () => {
    const thread = await ok('care_manager', 'POST', '/api/messaging/threads', { memberId, subject, person: { object: 'member', id: memberId }, message: { channel: 'secure', body: out } });
    if (!thread.id) throw new Error(`message refused: ${JSON.stringify(thread.result?.reasons)}`);
    await ok('member', 'POST', '/api/portal/messages', { body: back, thread_id: thread.id });
    await ok('care_manager', 'POST', `/api/messaging/threads/${thread.id}/messages`, { channel: 'secure', body: again });
  });

  // To-dos.
  for (const todo of [
    { kind: 'upload', title: 'Send a photo of your ID', detail: 'We need it for the utility assistance application.', due_on: day(5) },
    { kind: 'answer', title: 'Your blood pressure this week', question: 'What were your last two readings?', due_on: day(4) },
    { kind: 'rsvp', title: 'Diabetes self-management class', question: 'Will you come to the class at our Santa Maria office?', due_on: day(8) },
    { kind: 'review', title: 'Read before your clinic visit', detail: 'Write down the questions you want to ask the doctor and bring your pill bottles.', due_on: day(9) },
  ]) await step(`to-do ${todo.title}`, () => ok('care_manager', 'POST', `/api/members/${memberId}/portal/todos`, todo));

  console.log(`Rosa has her records now${failed.length ? `; ${failed.length} step(s) refused: ${failed.join(', ')}` : ''}.`);
}

/** A member who has just joined: signed in once, nothing on file. */
async function joined(agencyId: string, person: Record<string, unknown> & { email: string }, password: string): Promise<void> {
  const { createRecord } = await import('../platform/engine.js'); const { systemCtx } = await import('../modules/workflow/store.js'); const { createInvite } = await import('../modules/portal/service.js');
  const [manager] = await query<{ id: string; name: string; email: string }>(`select u.id, u.name, u.email from membership m join "user" u on u.id = m.user_id where m.agency_id = $1 and u.email = 'care_manager@demo.supportsync.test'`, [agencyId]);
  const ctx = { ...await systemCtx(agencyId), user: manager! }; const member = await createRecord(ctx, 'member', { ...person, care_manager_id: manager!.id, status: 'active' }, { system: true }) as { id: string };
  const invite = await createInvite(ctx, member.id, { kind: 'assisted', identity_method: 'known_to_staff' }); const server = `http://127.0.0.1:${process.env.PORT ?? 4310}`; const origin = (process.env.WEB_ORIGINS ?? '').split(',')[0]!.trim();
  const post = (url: string, body: unknown, headers: Record<string, string> = {}) => fetch(`${server}${url}`, { method: 'POST', headers: { 'content-type': 'application/json', origin, ...headers }, body: JSON.stringify(body) });
  const made = await post(`/api/portal/invite/${invite.path.split('/').pop()!.split('?')[0]}`, { email: person.email, password, accept_terms: true }); if (!made.ok) throw new Error(`The sign-in of ${person.email} was not made: ${made.status}`);
  const signed = await post('/api/auth/sign-in/email', { email: person.email, password }); const cookie = signed.headers.getSetCookie().map((c) => c.split(';')[0]).join('; '); await post('/api/portal/contact-confirmed', {}, { cookie });
}

const password = createHmac('sha256', process.env.BETTER_AUTH_SECRET!).update('demo-member-sign-in').digest('base64url').slice(0, 18);
const [rosa] = await query<{ id: string; agency_id: string }>(`select id, agency_id from o_member where email = 'rosa.delgado@example.test' and deleted_at is null`);
if (!rosa) throw new Error('The demonstration agency has no Rosa Delgado.');
await joined(rosa.agency_id, { first_name: 'Nora', last_name: 'Whitfield', email: 'nora.whitfield@example.test', date_of_birth: '1979-08-02', sex_at_birth: 'female', street: '88 East Cook Street', city: 'Santa Maria', state: 'CA', zip: '93454', county: 'santa_barbara', phone: '8055550188', spoken_language: 'english', written_language: 'english', ok_voicemail: true }, password);
await fill(rosa.agency_id, rosa.id, { email: 'rosa.delgado@example.test', password });
await pool.end();
