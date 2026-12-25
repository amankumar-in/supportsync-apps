// Drafts for work around the case: the follow-up after a hospital stay, the letter for a denied claim, and the handoff when a case closes.
import { SEAT_OUT } from '../platform-console/usage.js';
import { holdsSql } from '../../platform/by-role.js';
import { ifMissing } from '../../lib/errors.js';
import { z } from 'zod';
import { query } from '../../db/client.js';
import type { Ctx } from '../../lib/context.js';
import { now } from '../../lib/clock.js';
import { count } from '../../lib/words.js';
import { getRecord } from '../../platform/engine.js';
import { goalFacts, medicineFacts, named, noteFacts, recordFacts, stayFact, taskFacts } from './facts.js';
import { draftKind, type Found } from './drafts.js';
import { generate } from './generate.js';
import { memberFor, newNumbers, notesOf, planOf } from './write.js';

type Row = Record<string, any>; const text = (n: number) => z.string().trim().min(1).max(n); const numbers = (t: string, data: unknown) => { const bad = newNumbers(t, data); return bad.length ? [`These numbers are not in the data: ${bad.join(', ')}.`] : []; };
const goalsOf = (reader: Ctx, memberId: string) => planOf(reader, memberId);

// ---------- After a hospital stay ----------

const Stay = z.object({ ask: z.array(text(220)).min(1).max(6), medicines: z.array(text(220)).max(5) });
draftKind('stay', {
  find: async (agency) => query<Found>(
    `select t.id::text || ':' || t.discharge_date::text as material, coalesce(t.owner_user_id, m.care_manager_id) as owner_id, t.member_id, 'transition_event' as record_type, t.id::text as record_id from o_transition_event t join o_member m on m.id = t.member_id
      where t.agency_id = $1 and t.deleted_at is null and t.discharge_date is not null and t.discharge_date > $2::timestamptz::date - 14 and t.follow_up_done_on is null and m.date_of_death is null and coalesce(t.owner_user_id, m.care_manager_id) is not null order by t.discharge_date desc limit 10`, [agency.id, now()]),
  still: async (d) => (await query(`select 1 from o_transition_event where id::text = $1 and deleted_at is null and follow_up_done_on is null`, [d.record_id])).length > 0,
  make: async (reader, f) => {
    const t = await getRecord(reader, 'transition_event', f.record_id); const { member, pronouns } = await memberFor(reader, f.member_id); const notes = await notesOf(reader, f.member_id!, { limit: 3 }); const L = ((await named(reader, 'transition_event', [t]))[0]!._labels ?? {}) as Row;
    const medicines = reader.can('medication.view') ? await query<Row>(`select name, dose, frequency, source, last_verified_on from o_medication where agency_id = $1 and member_id = $2 and deleted_at is null and not coalesce(sensitive, false) and coalesce(status, 'active') = 'active' limit 25`, [reader.agency.id, f.member_id]) : [];
    const data = { member: { first_name: member?.first_name, pronouns: member?.pronouns }, stay: { type: L.type ?? t.type, facility: t.facility, admitted: t.admit_date, discharged: t.discharge_date, reason: t.reason }, medicine_list_in_the_chart: medicines.map(({ name, dose, frequency }) => ({ name, dose, frequency })), care_plan_goals: await goalsOf(reader, f.member_id!), last_notes: notes.map(({ id: _i, ...n }) => n) };
    const r = await generate(reader, { kind: 'draft_stay', material: { data, pronouns }, schema: Stay, task: 'Prepare the follow-up call after this hospital stay. Write what the care manager should ask, each as one short plain question the member can answer, fitted to this member’s stay, goals and notes: how they are, the discharge papers, the follow-up visit, help at home, a way to get there. Then questions about medicines: compare what they take now with the list in the chart, by name. Ask only. Give no advice and suggest no change of a medicine or dose.', form: '{"ask": ["at most six questions"], "medicines": ["at most five questions about medicines"]}', check: (v) => numbers([...v.ask, ...v.medicines].join(' '), data) });
    return { title: 'Hospital follow-up call', made_from: `Discharge recorded${notes.length ? `, last ${count(notes.length, 'note')}` : ''}`, content: { sections: [{ label: 'Questions for the call', items: r.ask }, ...(r.medicines.length ? [{ label: 'Medicines', items: r.medicines }] : [])], facts: [stayFact(t), ...goalFacts(data.care_plan_goals), ...medicineFacts(medicines), ...noteFacts(notes)] } };
  },
});

// ---------- A denied claim ----------

const Denial = z.object({ cause: text(600), do_first: z.array(text(220)).max(4), letter: text(3000) });
const Rejection = z.object({ cause: text(600), do_first: z.array(text(220)).min(1).max(4) });
/** Who works the denial: its assignee, else the agency's first billing specialist. */
const WORKER = `coalesce(w.assignee_id, (select m.user_id from membership m join role r on r.id = m.role_id where m.agency_id = w.agency_id and m.status = 'active' and not (${SEAT_OUT}) and ${holdsSql('m', 'billing_specialist')} order by (coalesce(r.based_on, r.key) = 'billing_specialist') desc, m.created_at limit 1))`;
draftKind('denial', {
  find: async (agency) => query<Found>(
    `select w.id::text as material, ${WORKER} as owner_id, w.member_id, 'work_item' as record_type, w.id::text as record_id from o_work_item w where w.agency_id = $1 and w.deleted_at is null and (w.type = 'denial' and w.remittance_line_id is not null or w.type = 'rejection' and coalesce(w.payer_reason_text, w.payer_reason_codes) is not null) and w.status = 'open' and ${WORKER} is not null and w.created_at > $2::timestamptz - interval '30 days' order by w.created_at desc limit 10`, [agency.id, now()]),
  still: async (d) => (await query(`select 1 from o_work_item where id::text = $1 and deleted_at is null and status not in ('resolved', 'written_off')`, [d.record_id])).length > 0,
  make: async (reader, f) => {
    const w = await getRecord(reader, 'work_item', f.record_id); const line = w.service_line_id ? await getRecord(reader, 'service_line', String(w.service_line_id)).catch(ifMissing(null)) : null; const L = (w._labels ?? {}) as Row; const { codeMeaning, primeCodeSets } = await import('../billing/code-sets.js'); await primeCodeSets(reader.agency.id);
    const codes = String(w.payer_reason_codes ?? '').split(/[\s|,;]+/).filter(Boolean).map((c) => ({ code: c, meaning: codeMeaning(reader.agency.id, 'carc', c.replace(/^[A-Z]{2}-?/, ''), String(w.received_on ?? '').slice(0, 10))?.description ?? codeMeaning(reader.agency.id, 'rarc', c, String(w.received_on ?? '').slice(0, 10))?.description ?? null }));
    const note = line?.note_id && reader.can('note.view') ? await getRecord(reader, 'note', String(line.note_id)).catch(ifMissing(null)) : null; const auth = line?.authorization_id ? await getRecord(reader, 'authorization', String(line.authorization_id)).catch(ifMissing(null)) : null;
    // The member is not named: the letter form puts the name and numbers in.
    const data = { payer: L.payer_id, payer_reason: w.payer_reason_text, codes, next_step_the_app_suggests: w.suggestion, amount: w.amount, received: w.received_on, service: line ? { date: line.service_date, code: line.service_code, units: line.units, minutes: line.minutes, charge: line.charge, holds_when_checked: line.hold_reasons } : null, note_on_file: note ? { status: note.status, signed: Boolean(note.signed_at), date: note.service_date, contact_method: note.contact_method, duration_minutes: note.duration_minutes } : null, authorization_on_file: auth ? { number: auth.plan_reference, status: auth.status, start: auth.start_date, end: auth.end_date, units: auth.units_authorized } : null };
    if (w.type === 'rejection') {
      // Rejected before the payer processed it: there is nothing to appeal, so the draft says what to correct and has no letter.
      const claim = w.claim_id ? await getRecord(reader, 'claim', String(w.claim_id)).catch(ifMissing(null)) : null; const seen = { ...data, claim: claim ? { status: claim.status, form: claim.form, frequency: claim.frequency_code, submitted: claim.submitted_at } : null };
      const why = await generate(reader, { kind: 'draft_rejection', material: { data: seen, pronouns: true }, schema: Rejection, task: 'A claim was rejected before the payer processed it. Say in plain words what the codes and the message mean for this claim, then what to check or correct before it is sent again, in the order to do it. Name the field or record when the message names it. Do not state a new value for anything. There is nothing to appeal.', form: '{"cause": "one to three sentences", "do_first": ["at most four short steps that start with a verb"]}', check: (v) => numbers(`${v.cause} ${v.do_first.join(' ')}`, seen) });
      return { title: `Rejected claim ${String(L.claim_id ?? w.number)}`, made_from: 'Rejection message and claim on file', content: { sections: [{ label: 'What the message says', text: why.cause }, { label: 'Next steps', items: why.do_first }], facts: [{ label: 'Rejection message', path: null, known: 'verified' as const }, ...(claim ? [{ label: 'Claim as it was sent', path: `/billing/claims/${String(claim.id)}`, known: 'verified' as const }] : []), ...recordFacts(line, note, auth)] } };
    }
    const r = await generate(reader, { kind: 'draft_denial', material: { data, pronouns: true }, schema: Denial, task: 'A payer denied this service. Say in plain words what the payer’s codes mean for this claim, then what to check or fix first (a claim that lacked or misstated something is usually corrected and sent again, not appealed), then the body of an appeal letter. The letter argues only from the facts here: what is on file and why it answers the payer’s reason. If nothing on file answers the reason, the letter says what is enclosed in square brackets for a person to complete. No greeting, no signature, no member name, no legal claim. Do not say that the service was medically necessary: a clinician decides that.', form: '{"cause": "two or three sentences", "do_first": ["at most four short steps"], "letter": "the body, two to four short paragraphs"}', check: (v) => numbers(`${v.cause} ${v.do_first.join(' ')} ${v.letter}`, data) });
    return { title: `Denied claim ${String(L.claim_id ?? w.number)}`, made_from: `Remittance received ${new Date(`${String(w.received_on).slice(0, 10)}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })}`, content: { sections: [{ label: 'What the payer says', text: r.cause }, ...(r.do_first.length ? [{ label: 'Check first', items: r.do_first }] : []), { label: 'Appeal letter', text: r.letter }], use: r.letter, facts: [{ label: 'Remittance of the payer', path: null, known: 'verified' as const }, ...recordFacts(line, note, auth)] } };
  },
});

// ---------- Closing a case ----------

const Closing = z.object({ text: text(1900) });
draftKind('closing', {
  find: async (agency) => query<Found>(
    `select c.id::text as material, coalesce(e.care_manager_id, c.created_by) as owner_id, c.member_id, 'case_closing' as record_type, c.episode_id::text as record_id from case_closing c join o_episode e on e.id = c.episode_id join o_member m on m.id = c.member_id where c.agency_id = $1 and c.status = 'in_progress' and coalesce(c.handoff_note, '') = '' and m.date_of_death is null and e.enrolled_on is not null order by c.created_at desc limit 10`, [agency.id]),
  still: async (d) => (await query(`select 1 from case_closing where id::text = $1 and status = 'in_progress' and coalesce(handoff_note, '') = ''`, [d.material])).length > 0,
  make: async (reader, f) => {
    const e = await getRecord(reader, 'episode', f.record_id); const { member, pronouns } = await memberFor(reader, f.member_id); const notes = await notesOf(reader, f.member_id!, { limit: 6 });
    const referrals = reader.can('referral_out.view') ? await query<Row>(`select service, organization_name, coalesce(loop_status, status) as loop_status, outcome from o_referral_out where agency_id = $1 and member_id = $2 and deleted_at is null order by created_at desc limit 8`, [reader.agency.id, f.member_id]) : []; const tasks = await query<Row>(`select subject, to_char(due_date, 'YYYY-MM-DD') as due from o_task where agency_id = $1 and episode_id = $2 and deleted_at is null and status in ('open', 'in_progress', 'waiting') order by due_date nulls last limit 10`, [reader.agency.id, f.record_id]);
    const data = { member: { first_name: member?.first_name, pronouns: member?.pronouns }, services_started: e.enrolled_on, care_plan_goals: await goalsOf(reader, f.member_id!), last_notes: notes.map(({ id: _i, ...n }) => n), referrals, open_tasks: tasks }; if (!notes.length && !data.care_plan_goals.length) return null;
    const r = await generate(reader, { kind: 'draft_closing', material: { data, pronouns }, schema: Closing, task: 'Write the handoff note for whoever supports this member after the case closes: what was worked on and where each goal stands, what is still open, and what the next person should know first. Six to ten plain sentences, in short paragraphs with an empty line between them: first what the next person should know, then one paragraph per goal, then what is still open. Do not state or guess the reason why services end: a person records it.', form: '{"text": "the note"}', check: (v) => numbers(v.text, data) });
    return { title: 'Handoff note for closing', made_from: `${data.care_plan_goals.length ? `${count(data.care_plan_goals.length, 'goal')}, ` : ''}last ${count(notes.length, 'note')}`, content: { sections: [{ label: 'Handoff note', text: r.text }], use: r.text, facts: [...goalFacts(data.care_plan_goals), ...noteFacts(notes), ...(referrals.length ? [{ label: count(referrals.length, 'outgoing referral'), path: null, known: 'staff_entered' as const }] : []), ...taskFacts(tasks)] } };
  },
});
