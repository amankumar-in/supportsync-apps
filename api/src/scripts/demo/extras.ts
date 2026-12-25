// What the first filling left thin: long and half-written notes, lab reports over time, a full health record for one
// member, a staff chat with a file and answers, things waiting for approval, and notices read and unread. Made by the
// app's own steps, for the first care manager's member who also uses the member website.
/* eslint-disable @typescript-eslint/no-explicit-any */
import { at, attempt, day, goNow, goTo, make, ok, paper, state, upload, who, workday } from './lib.js';
import { book } from './members.js';

const LONG = [
  'Met at home for the monthly visit. The member answered the door, was dressed and alert, and offered a seat at the kitchen table. We reviewed what has changed since the last visit.',
  'Housing: the lease renewal letter arrived on Monday. Rent goes up by 40 dollars in February. The member is worried about covering it. We read the letter together and listed the income for the month. We agreed that I will ask the county about the utility assistance program, which would free about the same amount.',
  'Health: the member reports taking the blood pressure tablet most mornings and forgetting it about twice a week. The pill organizer from last month is in use for the morning doses. Home readings written on the calendar ranged from 128 over 82 to 146 over 92. No headaches, no chest pain, no dizziness. The clinic visit on the 6th is still planned and a ride is booked.',
  'Food: the refrigerator had milk, eggs and vegetables. The CalFresh card was used last week. The member asked about a food pantry closer to the bus line; I gave the address and hours of the one on Orcutt Road.',
  'Mood: the member described sleeping better, about six hours, and walking to the park twice a week with a neighbor. Said the holidays are hard and that a daughter will visit on Sunday. No thoughts of self-harm were raised or expressed when asked.',
  'Care plan: we looked at the three goals. Keeping the home is on track. Taking medication every day is partly met. Getting to appointments is met this month. The member wants to keep all three and add nothing new for now.',
].join('\n\n');

export async function extras() {
  const q = async <T>(sql: string, values: unknown[] = []) => (await import('../../db/client.js')).query<T>(sql, values);
  // The member: of the first care manager, with website access, the earliest one.
  const [m] = await q<{ id: string; first: string; last: string; episode: string }>(`select m.id, m.first_name as first, m.last_name as last, (select e.id from o_episode e where e.member_id = m.id and e.deleted_at is null order by e.created_at desc limit 1) as episode
    from o_member m join portal_account a on a.member_id = m.id and a.status = 'active' where m.agency_id = $1 and m.care_manager_id = $2 order by m.created_at, m.id limit 1`, [state.agency, who.care_manager!.id]);
  if (!m) throw new Error('No member with website access.');
  const member = { ...m, cm: 'care_manager', n: 1 } as any;
  const mine = (object: string, data: Record<string, unknown>, as = 'nurse') => attempt(object, () => make(as, object, { member_id: m.id, ...data }));

  for (const [offset, hour, sign] of [[workday(-3), 10, true], [workday(-1), 14, false]] as const) await attempt(sign ? 'long note' : 'half-written note', async () => {
    goTo(at(offset, hour));
    const id = await book(member, offset, hour, 'home', 'Home visit');
    for (const action of ['confirm', 'check_in', 'complete']) await ok('care_manager', 'POST', `/api/calendar/events/${id}/status`, { action });
    const n = await ok('care_manager', 'POST', `/api/calendar/events/${id}/note`, {}); const note = n.id ?? n.note?.id ?? n.note_id;
    const patch = sign ? { start_time: `${hour}:00`, end_time: `${hour}:50`, core_services: ['coordination'], narrative: LONG, plan: '1. Ask the county about utility assistance by Friday.\n2. Confirm the ride for the clinic visit.\n3. Bring a second pill organizer for evening doses.', diagnosis_code: 'Z59.00' }
      : { start_time: `${hour}:00`, narrative: 'Stopped by to drop off the pantry list. Member was on the phone with the landlord about the' };
    await ok('care_manager', 'PATCH', `/api/clinical/notes/${note}/draft`, { patch });
    if (sign) await ok('care_manager', 'POST', `/api/clinical/notes/${note}/sign`, {});
  });

  // Three reports of the same tests, two months apart, some outside their range.
  const TESTS: Array<[string, string, string, number, number]> = [['Hemoglobin A1c', '%', '4.0-5.6', 4, 5.6], ['Glucose, fasting', 'mg/dL', '70-99', 70, 99], ['LDL cholesterol', 'mg/dL', '0-99', 0, 99], ['Creatinine', 'mg/dL', '0.6-1.3', 0.6, 1.3], ['Potassium', 'mmol/L', '3.5-5.1', 3.5, 5.1]];
  for (const [offset, values] of [[-70, [8.4, 168, 142, 1.0, 3.3]], [-40, [7.6, 131, 118, 1.1, 4.2]], [-8, [6.9, 104, 96, 0.9, 4.4]]] as Array<[number, number[]]>) await attempt('lab report', async () => {
    const d = workday(offset); goTo(at(d, 8));
    const { record } = await ok('nurse', 'POST', '/api/orders', { member_id: m.id, type: 'lab', items: TESTS.map(([name, unit, reference_range]) => ({ name, unit, reference_range })), ordered_by: who.prescriber!.id, ordered_on: day(d), responsible_id: who.nurse!.id });
    await ok('prescriber', 'POST', `/api/orders/${record.id}/steps/sign`, {});
    goTo(at(d, 15));
    await ok('nurse', 'POST', `/api/orders/${record.id}/results`, { status: 'final', collected_on: day(d), resulted_on: day(d), lab_name: 'Central Coast Clinical Laboratory', lines: TESTS.map(([test_name, unit, reference_range, low, high], i) => ({ test_name, unit, reference_range, value: String(values[i]), flag: values[i]! > high ? 'high' : values[i]! < low ? 'low' : 'normal' })) });
    await ok('prescriber', 'POST', `/api/orders/${record.id}/review`, { release: true, comment: 'Reviewed.', member_comment: offset > -10 ? 'Your sugar is coming down. Keep taking your medicine each day.' : null });
  });

  goTo(at(workday(-6), 11));
  for (const a of [{ allergen: 'Penicillin', type: 'medication', reaction: 'Hives', severity: 'moderate' }, { allergen: 'Peanuts', type: 'food', reaction: 'Swollen lips', severity: 'severe' }]) await mine('allergy', a);
  for (const [code, description, kind, primary] of [['E11.9', 'Type 2 diabetes mellitus without complications', 'diagnosis', true], ['I10', 'Essential (primary) hypertension', 'diagnosis', false], ['F33.1', 'Major depressive disorder, recurrent, moderate', 'diagnosis', false], ['Z59.811', 'Housing instability, housed, with risk of homelessness', 'social_need', false]] as const) await mine('diagnosis', { code, description, kind, is_primary: primary, onset_date: '2023-04-10' });
  for (const [name, dose, frequency, indication] of [['Metformin 500 mg tablet', '1 tablet', 'Twice a day with food', 'Diabetes'], ['Lisinopril 10 mg tablet', '1 tablet', 'Every morning', 'Blood pressure'], ['Sertraline 50 mg tablet', '1 tablet', 'Every morning', 'Mood'], ['Atorvastatin 20 mg tablet', '1 tablet', 'At bedtime', 'Cholesterol']] as const) await mine('medication', { name, dose, frequency, indication, route: 'by_mouth', source: 'bottle', status: 'active', start_date: '2025-02-03', prescriber: 'Dr. Elena Ruiz', pharmacy: 'Main Street Pharmacy' });
  for (const [offset, systolic, diastolic, pulse, weight_lb] of [[-70, 152, 96, 88, 214], [-40, 144, 90, 82, 210], [-8, 132, 84, 76, 207]] as const) { goTo(at(workday(offset), 9)); await mine('vital_sign', { taken_at: at(workday(offset), 9).toISOString(), height_in: 67, weight_lb, systolic, diastolic, pulse, respirations: 16, temperature_f: 98.4, oxygen_saturation: 97 }); }
  for (const [vaccine, given, status] of [['Influenza, seasonal', '2026-10-06', 'reported'], ['COVID-19', '2026-09-18', 'reported'], ['Tdap', '2021-05-12', 'reported'], ['Hepatitis B', '', 'due']] as const) await mine('immunization', { vaccine, status, ...(given ? { given_on: given } : {}) });

  // A staff channel with a talk, a file and answers.
  await attempt('staff chat', async () => {
    goTo(at(workday(-2), 9));
    const channel = await ok('supervisor', 'POST', '/api/chat/channels', { name: 'care-team', topic: 'Visits, coverage and questions of the day', memberIds: ['care_manager', 'care_manager2', 'care_manager3', 'nurse', 'intake', 'admin'].map((k) => who[k]!.id) });
    const id = channel.id ?? channel.channel?.id;
    const say = async (as: string, body: string, more: Record<string, unknown> = {}) => { const r = await ok(as, 'POST', `/api/chat/channels/${id}/messages`, { body, ...more }); return r.id ?? r.message?.id; };
    const first = await say('supervisor', 'Holiday week: who can cover home visits on Thursday afternoon?');
    await say('care_manager', 'I can take two after 1 pm.', { parentId: first });
    await say('care_manager2', 'I can do one in Orcutt at 3.', { parentId: first });
    const sheet = await upload('supervisor', { category: 'other' }, 'holiday-coverage.pdf', await paper('Holiday coverage', ['Thursday afternoon: Jessica Tran, two visits', 'Thursday 3 pm: one visit in Orcutt', 'Friday: office closed']), 'application/pdf');
    await say('supervisor', 'Here is the coverage sheet.', { attachments: [{ id: sheet.id, name: 'holiday-coverage.pdf', mime: 'application/pdf' }] });
    goTo(at(workday(-1), 10));
    const ask = await say('nurse', 'The pharmacy on Main Street is closed on Friday. Please ask members to pick up refills by Thursday.');
    await say('care_manager3', 'Thanks, I will call mine today.', { parentId: ask });
    goTo(at(workday(0), 8));
    await say('intake', `@${who.care_manager!.name} a new referral came in from the health plan, can you take it?`);
    await say('care_manager', 'Yes, I will call this morning.');
  });

  // Care plans waiting in review go to the approvals inbox.
  await attempt('approval processes', () => ok('admin', 'POST', '/api/approvals/starter', {}));
  goTo(at(workday(-1), 11));
  const plans = await q<{ id: string; cm: string }>(`select p.id, m.care_manager_id as cm from o_care_plan p join o_member m on m.id = p.member_id where p.agency_id = $1 and p.status = 'in_review' and p.deleted_at is null limit 3`, [state.agency]);
  for (const p of plans) await attempt('plan approval', () => ok(Object.values(who).find((x) => x.id === p.cm)?.key ?? 'care_manager', 'POST', '/api/approvals/requests', { process: 'care_plan_approval', recordId: p.id, comment: 'Ready for your review.' }));
  // Some notices have been read, the newest have not.
  goNow();
  await attempt('notices read', async () => {
    for (const key of ['care_manager', 'supervisor', 'admin']) {
      const older = await q<{ id: string }>(`select id from notification where agency_id = $1 and user_id = $2 order by created_at desc offset 3`, [state.agency, who[key]!.id]);
      if (older.length) await ok(key, 'POST', '/api/notifications/read', { ids: older.map((x) => x.id) });
    }
  });
  return m;
}
