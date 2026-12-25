// Transitional care and pregnancy support, worked through steps. A stay that changes the member's care setting is screened by a
// person, gets the state's clocks for its path, a log of contacts where attempts never count, a discharge plan, two separate
// medication reconciliations and a reviewed closing. A pregnancy has its own record and clocks (section F.5).
// Precedents: PointClickCare Care Transitions and Epic Compass Rose (one page per transition, outreach log, deadline per contact);
// research TCS steps TC01 to TC15 and maternal steps MT01 to MT10. No payment is inferred from any of this.
import { isEcmType } from '../casework/program-rules.js';
import { z } from 'zod';
import { query } from '../../db/client.js';
import { inAgency } from '../../db/scope.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { assertCan } from '../../lib/context.js';
import { badRequest, fieldError } from '../../lib/errors.js';
import { area, bool, date, datetime, pick, text, user } from '../../objects/helpers.js';
import { defineAction } from '../../platform/actions.js';
import { getRecord, onRecordEvent } from '../../platform/engine.js';
import type { FieldDef, RecordRow } from '../../platform/types.js';
import { ruleFor, ruleNumber } from '../programs/rules.js';
import { listSteps, takeStep, type Ask, type Step } from '../compliance/flow.js';
import { notify as notifyFrom, systemCtx } from '../workflow/store.js';
import { closeTask, createTask, notify, settingsOf, supervisorOf, sysCreate, sysUpdate, todayOf } from './common.js';
import { addDays, ageOn, dayIn, toDay } from './rules.js';
import { stateNumber } from '../../lib/state-values.js';
import {
  BIRTH_SUPPORTS, CRITERIA, firstLiveContact, firstVisit, LIVE, LIVE_METHODS, MATERNAL_CRITERIA, movesVisit, PREGNANCY, pregnancyClocks, QUALIFYING, screenPregnancy, screenStay, settled, STAY_SUPPORTS, stayClocks, TCS_SOURCE, thirdTrimester, withinYear,
  type Clock, type ContactRow, type Path, type PregnancyClock, type Support, type SupportLine, type SupportStatus,
} from './tcs-rules.js';

const STAY = 'transition_event'; const PREG = 'pregnancy';
type Kind = typeof STAY | typeof PREG;
export const carePath = (kind: Kind, id: string) => (kind === STAY ? `/clinical/hospital-follow-ups/${id}` : `/clinical/pregnancies/${id}`);
const key = (kind: Kind, id: string, step: string) => `${kind === STAY ? 'transition' : 'pregnancy'}:${id}:${step}`;
export const qualifies = (r: Record<string, unknown>) => QUALIFYING.includes(String(r.type));
const isOpen = (r: Record<string, unknown>) => r.status !== 'closed';
const pathOf = (r: Record<string, unknown>) => ((r.care_path as Path | null) ?? 'review');
const TREATED_ELSEWHERE = ['ed_visit', ...QUALIFYING];
/** The day the follow-up counts from: the discharge for a stay, the day it happened for any other transition. */
export const eventDay = (t: Record<string, unknown>): string | null => toDay(t.discharge_date) ?? (TREATED_ELSEWHERE.includes(String(t.type)) ? null : toDay(t.admit_date));
const lines = (r: Record<string, unknown>) => (r.supports as SupportLine[] | null) ?? [];
const works = (ctx: Ctx, kind: Kind) => ctx.can(`${kind}.edit`);

const contactsOf = async (ctx: Ctx, kind: Kind, id: string): Promise<Array<ContactRow & { id: string; details: string | null; booked_for: string | null; provider_name: string | null; staff: string | null; note_id: string | null; entered_in_error: boolean | null; error_reason: string | null }>> =>
  query(`select c.id, c.purpose, c.outcome, c.method, to_char(c.happened_on, 'YYYY-MM-DD') as "on", c.provider_role, c.provider_name, c.details, to_char(c.booked_for, 'YYYY-MM-DD') as booked_for, c.note_id, c.entered_in_error, c.error_reason, u.name as staff
    from o_transition_contact c left join "user" u on u.id = c.staff_id where c.agency_id = $1 and c.${kind === STAY ? 'transition_event_id' : 'pregnancy_id'} = $2 and c.deleted_at is null order by c.happened_on desc, c.created_at desc`, [ctx.agency.id, id]);

/** Puts a task in front of the owner, or moves its date when the deadline moved. */
async function ask(ctx: Ctx, kind: Kind, r: RecordRow, step: string, subject: string, due: string | null, extra: { priority?: string; type?: string; description?: string } = {}): Promise<void> {
  const task = await createTask(ctx, { subject, due_date: due, assignee_id: (r.owner_user_id as string | null) ?? ctx.user.id, member_id: String(r.member_id), episode_id: (r.episode_id as string | null) ?? null, priority: extra.priority ?? 'high', type: extra.type ?? 'follow_up', description: extra.description ?? String(r.number), source: kind === STAY ? 'Transition of care' : 'Pregnancy support', source_key: key(kind, r.id, step) });
  if (due && toDay(task.due_date) !== due) await sysUpdate(ctx, 'task', task.id, { due_date: due }, 'The deadline changed');
}
const done = (ctx: Ctx, kind: Kind, id: string, step: string) => closeTask(ctx, key(kind, id, step));
/** The review of the care plan is one task for the case. When a later transition joined it, closing this one leaves it open for that transition (R-1026). */
async function passOn(ctx: Ctx, id: string, source: string): Promise<boolean> {
  const [held] = await query<{ id: string; episode_id: string | null }>(`select id, episode_id from o_task where agency_id = $1 and source_key = $2 and deleted_at is null and status not in ('done','cancelled') limit 1`, [ctx.agency.id, source]);
  if (!held?.episode_id) return false;
  const about = String((await getRecord(ctx, 'task', held.id, { system: true })).description ?? '');
  const others = await query<{ id: string; number: string }>(`select id, number from o_transition_event where agency_id = $1 and episode_id = $2 and id <> $3 and deleted_at is null and coalesce(status, 'open') = 'open' order by created_at desc`, [ctx.agency.id, held.episode_id, id]);
  const next = others.find((o) => about.includes(`Transition ${o.number}.`)); if (!next) return false;
  await query(`update o_task set source_key = $3 where agency_id = $1 and id = $2`, [ctx.agency.id, held.id, key(STAY, next.id, 'care_plan')]);
  return true;
}
async function doneAll(ctx: Ctx, kind: Kind, id: string): Promise<void> {
  const rows = await query<{ source_key: string }>(`select distinct source_key from o_task where agency_id = $1 and starts_with(source_key, $2) and deleted_at is null and status not in ('done','cancelled')`, [ctx.agency.id, key(kind, id, '')]);
  for (const r of rows) {
    if (kind === STAY && r.source_key === key(kind, id, 'care_plan') && await passOn(ctx, id, r.source_key)) continue;
    await closeTask(ctx, r.source_key);
  }
}

// ----- What the record already shows -----
async function shown(ctx: Ctx, memberId: string, r: Record<string, unknown> | null): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  const [cases, pregnancies] = await Promise.all([
    query<{ number: string; type: string; populations: string[] | null }>(`select e.number, p.type, e.populations from o_episode e join o_program p on p.id = e.program_id where e.agency_id = $1 and e.member_id = $2 and e.deleted_at is null and coalesce(e.stage, '') <> 'closed'`, [ctx.agency.id, memberId]),
    query<{ number: string; ended_on: string | null }>(`select number, to_char(ended_on, 'YYYY-MM-DD') as ended_on from o_pregnancy where agency_id = $1 and member_id = $2 and deleted_at is null and coalesce(status, 'open') = 'open'`, [ctx.agency.id, memberId]),
  ]);
  const managed = cases.find((c) => (isEcmType(c.type) || c.type === 'ccm')); if (managed) out.ecm_ccm = `Case ${managed.number} is open in ${isEcmType(managed.type) ? 'ECM' : 'Complex Care Management'}.`;
  const has = (...keys: string[]) => cases.find((c) => (c.populations ?? []).some((p) => keys.includes(p)));
  if (has('smi_sud_adult', 'smi_sud_child')) out.bh_need = `Case ${has('smi_sud_adult', 'smi_sud_child')!.number} names serious mental health or substance use needs.`;
  if (has('nf_transition')) out.snf = `Case ${has('nf_transition')!.number} names a nursing facility transition.`;
  if (has('ccs')) out.cshcn = `Case ${has('ccs')!.number} names California Children’s Services.`;
  if (r?.type === 'snf') out.snf = 'This is a skilled nursing stay.';
  const pregnant = pregnancies.find((p) => !p.ended_on || withinYear(p.ended_on, todayOf(ctx)));
  if (pregnant) out.pregnancy = `Pregnancy record ${pregnant.number} is open.`; else if (has('birth_equity')) out.pregnancy = `Case ${has('birth_equity')!.number} names birth equity.`;
  return out;
}
/** The same facts for the pregnancy screen, whose questions reach back further. */
async function shownPregnancy(ctx: Ctx, memberId: string): Promise<Record<string, string>> {
  const s = await shown(ctx, memberId, null); const out: Record<string, string> = {};
  if (s.ecm_ccm) out.general = s.ecm_ccm; if (s.bh_need) out.bh_claims = s.bh_need;
  const [auth] = await query<{ number: string }>(`select a.number from o_authorization a join o_episode e on e.id = a.episode_id join o_program p on p.id = e.program_id where a.agency_id = $1 and a.member_id = $2 and a.deleted_at is null and p.type = 'cs' and a.status in ('approved', 'partial') and (a.end_date is null or a.end_date >= $3::date) limit 1`, [ctx.agency.id, memberId, todayOf(ctx)]);
  if (auth) out.cs_auth = `Authorization ${auth.number} is current.`;
  const stay = (await query<{ number: string; screen_answers: Record<string, unknown> | null }>(`select number, screen_answers from o_transition_event where agency_id = $1 and member_id = $2 and deleted_at is null and type in ('hospital_admission', 'psychiatric_admission') and screen_answers is not null`, [ctx.agency.id, memberId])).find((x) => x.screen_answers?.pregnancy === 'yes' && x.screen_answers.delivery === 'no');
  if (stay) out.admission = `Transition ${stay.number} was not for the delivery.`;
  return out;
}

// ----- Clocks -----
export function clocksOf(r: Record<string, unknown>, today: string, agencyDays: number, movedTo: string | null = null): Clock[] {
  const contactOn = toDay(r.follow_up_done_on); const discharge = eventDay(r);
  if (!qualifies(r)) {
    const due = toDay(r.follow_up_due) ?? (discharge ? addDays(discharge, agencyDays) : null);
    return [{ key: 'contact', label: 'Follow-up contact', from: discharge, days: agencyDays, due, done: contactOn, required: false, note: 'Agency goal', state: contactOn ? (due && contactOn > due ? 'met_late' : 'met') : !due ? 'waiting' : today > due ? 'late' : 'due' }];
  }
  const all = stayClocks({ path: pathOf(r), discharge, contactOn, visitOn: toDay(r.pcp_visit_on), closedOn: toDay(r.closed_on), movedTo, agencyContactDays: agencyDays, today });
  // On the pregnancy pathway the visits are on the pregnancy record, and a moderate one has its contact there too.
  if (pathOf(r) === 'maternal_high') return all.filter((c) => c.key !== 'visit');
  if (pathOf(r) === 'maternal_moderate') return all.filter((c) => c.key !== 'visit').map((c) => (c.key === 'contact' ? { ...c, days: agencyDays, due: discharge ? addDays(discharge, agencyDays) : null, required: false, note: 'Agency goal. The state’s contact clock is on the pregnancy record.' } : c));
  return all;
}

/** Sets the deadlines a stay should have now, keeps the owner's tasks on the same dates, and links repeat transitions. */
export async function refreshStay(ctx: Ctx, id: string): Promise<void> {
  const r = await getRecord(ctx, STAY, id, { system: true }); if (!isOpen(r)) return;
  const today = todayOf(ctx); const discharge = eventDay(r); const patch: Record<string, unknown> = {};
  if (qualifies(r)) {
    if (!r.care_path) { patch.care_path = 'review'; r.care_path = 'review'; }
    const clocks = clocksOf(r, today, settingsOf(ctx).transitionFollowUpDays);
    patch.follow_up_due = clocks.find((c) => c.key === 'contact')?.due ?? null; patch.visit_due = clocks.find((c) => c.key === 'visit')?.due ?? null;
    r.follow_up_due = patch.follow_up_due; r.visit_due = patch.visit_due;
    if (!r.screened_on) await ask(ctx, STAY, r, 'screen', 'Screen the transition for risk', today, { type: 'to_do', description: `${String(r.number)}. Until it is screened, the high-risk deadlines apply.` });
  }
  const changed = Object.fromEntries(Object.entries(patch).filter(([k, v]) => (toDay(v) ?? v ?? null) !== (toDay(r[k]) ?? r[k] ?? null) || k === 'care_path' || k.endsWith('_due')));
  if (Object.keys(changed).length) await sysUpdate(ctx, STAY, id, changed, 'Deadlines set');
  if (!discharge || !TREATED_ELSEWHERE.includes(String(r.type))) return;
  if (!r.follow_up_done_on) await ask(ctx, STAY, r, 'follow_up', 'Follow up with the member after discharge', toDay(r.follow_up_due) ?? discharge, { description: `${String(r.number)}. Speak with the member, review the discharge instructions and confirm the next appointment. An attempt or a voicemail does not count.` });
  if (!r.medication_reconciliation_id && !r.licensed_med_review_on) await ask(ctx, STAY, r, 'med_rec', 'Review the member’s medications after discharge', toDay(r.follow_up_due) ?? discharge, { type: 'to_do', description: `${String(r.number)}. Compare the discharge medication list with what the member is taking.` });
  if (!qualifies(r)) return;
  if (r.visit_due && !r.pcp_visit_on && !r.visit_moved_to_id) await ask(ctx, STAY, r, 'visit', 'Confirm the provider visit after discharge took place', String(toDay(r.visit_due)), { description: `${String(r.number)}. A booked visit does not count until it is completed.` });
  else await done(ctx, STAY, id, 'visit');
  if (pathOf(r) === 'lower' && !r.pcp_visit_on) await ask(ctx, STAY, r, 'checkpoint', 'Check on the provider visit after discharge', addDays(discharge, stateNumber('tcs_checkpoint_days', discharge)), { priority: 'normal' }); else await done(ctx, STAY, id, 'checkpoint');
  if (!r.summary_received_on) await ask(ctx, STAY, r, 'summary', 'Get the discharge summary', addDays(discharge, stateNumber('tcs_support_days', discharge)), { priority: 'normal', type: 'to_do' });
  await ask(ctx, STAY, r, 'close', 'Review the transition for closing', addDays(discharge, stateNumber('tcs_support_days', discharge)), { priority: 'normal', type: 'to_do' });
}

/** A new high-risk discharge: the manager stays the same within 30 days, and within 7 days the provider visit counts from the later one. */
async function linkRepeat(ctx: Ctx, r: RecordRow): Promise<void> {
  const discharge = toDay(r.discharge_date); if (!discharge || !qualifies(r) || !['high', 'review'].includes(pathOf(r))) return;
  const earlier = await query<{ id: string; number: string; discharge: string; pcp_visit_on: string | null; care_path: string | null }>(
    `select id, number, to_char(discharge_date, 'YYYY-MM-DD') as discharge, pcp_visit_on, care_path from o_transition_event where agency_id = $1 and member_id = $2 and id <> $3 and deleted_at is null and coalesce(status, 'open') = 'open' and type = any($4) and discharge_date is not null and discharge_date <= $5::date and discharge_date >= $5::date - 30 order by discharge_date desc`,
    [ctx.agency.id, r.member_id, r.id, QUALIFYING, discharge]);
  if (earlier[0] && r.prior_transition_id !== earlier[0].id) await sysUpdate(ctx, STAY, r.id, { prior_transition_id: earlier[0].id }, 'Earlier transition linked');
  for (const e of earlier) if (movesVisit(e.discharge, discharge) && !e.pcp_visit_on && ['high', 'review'].includes(e.care_path ?? 'review')) {
    await sysUpdate(ctx, STAY, e.id, { visit_moved_to_id: r.id }, `The provider visit is counted from the discharge on ${String(r.number)}`); await done(ctx, STAY, e.id, 'visit');
  }
}
/** Who should lead a transition nobody was named for: the lead of a recent high-risk one, else the care manager. */
export async function leadFor(ctx: Ctx, r: Record<string, unknown>): Promise<string | null> {
  const from = toDay(r.admit_date) ?? todayOf(ctx);
  const [prior] = await query<{ owner_user_id: string }>(
    `select t.owner_user_id from o_transition_event t join membership m on m.agency_id = t.agency_id and m.user_id = t.owner_user_id and m.status = 'active'
      where t.agency_id = $1 and t.member_id = $2 and t.id <> $3 and t.deleted_at is null and t.type = any($4) and coalesce(t.care_path, 'review') in ('high', 'review') and coalesce(t.discharge_date, t.admit_date) between $5::date - 30 and $5::date order by coalesce(t.discharge_date, t.admit_date) desc limit 1`,
    [ctx.agency.id, r.member_id, r.id, QUALIFYING, from]);
  return prior?.owner_user_id ?? null;
}

onRecordEvent(async (event) => {
  if (event.object !== STAY || event.type !== 'updated') return;
  if (!['discharge_date', 'type', 'care_path', 'admit_date'].some((k) => k in event.changes)) return;
  await linkRepeat(event.ctx, await getRecord(event.ctx, STAY, String(event.record.id), { system: true }));
  await refreshStay(event.ctx, String(event.record.id));
});
/** Called once the new transition has its owner (transitions.ts), so the tasks go to the right person. */
export async function startStay(ctx: Ctx, id: string): Promise<void> {
  const r = await getRecord(ctx, STAY, id, { system: true }); await linkRepeat(ctx, r); await refreshStay(ctx, id);
  if (qualifies(r)) await askRescreen(ctx, String(r.member_id), 'A hospital or facility stay was recorded.');
}

// ----- Steps shared by a stay and a pregnancy -----
type S = null;
const contactAsks = (today: string): Ask[] => [
  only(pick('outcome', 'Outcome', 'transition_contact_outcome', { required: true }), CONTACT_OUTCOMES), pick('method', 'Contact method', 'transition_contact_method', { required: true }),
  { ...date('happened_on', 'Date', { required: true, max: 0 }), initial: today }, { ...area('details', 'Details'), rows: 3 },
];
const CONTACT_OUTCOMES = ['member', 'representative', 'someone_else', 'voicemail', 'message', 'no_answer', 'declined'];
async function saveContact(ctx: Ctx, kind: Kind, r: RecordRow, purpose: 'member' | 'visit', v: Record<string, unknown>, noteId: string | null = null): Promise<RecordRow> {
  const on = String(v.happened_on); const from = kind === STAY ? toDay(r.admit_date) : toDay(r.identified_on);
  if (from && on < from) throw badRequest(kind === STAY ? 'Date: enter a day on or after the event.' : 'Date: enter a day on or after the pregnancy was identified.');
  if (purpose === 'member' && !CONTACT_OUTCOMES.includes(String(v.outcome))) throw badRequest('Outcome: choose what happened with the contact.');
  if (LIVE.includes(String(v.outcome)) && !LIVE_METHODS.includes(String(v.method))) throw badRequest('Contact method: choose in person, phone or video for a conversation.');
  // The same rule as for outreach: a voicemail left without the member's yes is recorded with the reason.
  if (v.outcome === 'voicemail' && !String(v.details ?? '').trim()) { const [m] = await query<{ ok: boolean | null }>(`select ok_voicemail as ok from o_member where agency_id = $1 and id = $2`, [ctx.agency.id, r.member_id]); if (m?.ok !== true) throw fieldError('details', 'The member hasn’t agreed to voicemail. Enter why one was left.'); }
  return sysCreate(ctx, 'transition_contact', { member_id: r.member_id, [kind === STAY ? 'transition_event_id' : 'pregnancy_id']: r.id, purpose, happened_on: on, outcome: v.outcome, method: v.method ?? null, booked_for: v.booked_for ?? null, provider_name: v.provider_name ?? null, provider_role: v.provider_role ?? null, note_id: noteId, staff_id: ctx.user.id, details: v.details ?? null });
}
/** Reads the log again and sets what it proves. A correction can take a completed clock back. */
async function readLog(ctx: Ctx, kind: Kind, r: RecordRow): Promise<Record<string, unknown>> {
  const rows = (await contactsOf(ctx, kind, r.id)).filter((c) => !c.entered_in_error); const today = todayOf(ctx);
  if (kind === PREG) {
    const on = r.ended_on ? firstLiveContact(rows, toDay(r.ended_on)) : null; if (on) await done(ctx, PREG, r.id, 'contact');
    return { contact_on: on };
  }
  const since = eventDay(r); const contact = since ? firstLiveContact(rows, since) : null; const visit = since ? firstVisit(rows, since, pathOf(r) === 'lower') : null;
  const visitRow = rows.find((c) => c.purpose === 'visit' && c.outcome === 'completed' && c.on === visit);
  if (contact) await done(ctx, STAY, r.id, 'follow_up'); if (visit) { await done(ctx, STAY, r.id, 'visit'); await done(ctx, STAY, r.id, 'checkpoint'); await done(ctx, STAY, r.id, 'booked'); }
  const booked = rows.filter((c) => c.outcome === 'booked' && c.booked_for).map((c) => c.booked_for!).sort().at(-1);
  if (!visit && booked) await ask(ctx, STAY, r, 'booked', 'Ask whether the booked provider visit took place', addDays(booked, 1));
  const how = rows.find((c) => c.purpose === 'member' && c.on === contact && LIVE.includes(c.outcome));
  return { follow_up_done_on: contact, follow_up_how: how ? ({ in_person: 'In person', phone: 'Phone', video: 'Video' } as Record<string, string>)[String(how.method)] ?? null : null, follow_up_note_id: how?.note_id ?? null, pcp_visit_on: visit, visit_provider: visitRow?.provider_name ?? null };
}
/** Takes an entry out of the count without deleting it. */
defineAction({
  name: 'correct_transition_contact', title: 'Correct a transition contact', effect: 'change', permission: ['transition_contact.view'], description: 'Marks a logged contact or provider visit as entered in error, with a reason. It stays in the log and no longer counts toward a deadline.',
  input: z.object({ contact_id: z.uuid().describe('The logged contact.'), reason: z.string().trim().min(3, 'Reason is required.').max(500).describe('Why it is wrong.') }),
  run: async (ctx, i) => {
    const c = await getRecord(ctx, 'transition_contact', i.contact_id); const kind: Kind = c.pregnancy_id ? PREG : STAY; assertCan(ctx, `${kind}.edit`);
    const r = await getRecord(ctx, kind, String(c.pregnancy_id ?? c.transition_event_id)); if (!isOpen(r)) throw badRequest('This record is closed. Reopen it first.');
    if (c.entered_in_error) throw badRequest('This entry is already marked as entered in error.');
    await sysUpdate(ctx, 'transition_contact', c.id, { entered_in_error: true, error_reason: i.reason }, i.reason);
    const saved = await sysUpdate(ctx, kind, r.id, await readLog(ctx, kind, r), 'Contact log corrected'); if (kind === STAY) await refreshStay(ctx, r.id);
    return { id: saved.id };
  },
});
defineAction({
  name: 'use_note_as_transition_contact', title: 'Use a note as the contact', effect: 'change', permission: ['note.view'], description: 'Counts a signed note of a conversation with the member as the live contact after a transition or after a pregnancy ended.',
  input: z.object({ record_type: z.enum([STAY, PREG]).describe('What the contact belongs to.'), record_id: z.uuid().describe('The transition or the pregnancy.'), note_id: z.uuid().describe('The signed note.') }),
  run: async (ctx, i) => {
    assertCan(ctx, `${i.record_type}.edit`); const r = await getRecord(ctx, i.record_type, i.record_id); if (!isOpen(r)) throw badRequest('This record is closed. Reopen it first.');
    const found = (await notesFor(ctx, i.record_type, r)).find((n) => n.id === i.note_id); if (!found) throw badRequest('Choose a signed note of an in-person, phone or video conversation with this member after the discharge.');
    await saveContact(ctx, i.record_type, r, 'member', { outcome: 'member', method: found.method, happened_on: found.on, details: `Note ${found.number}` }, found.id);
    await sysUpdate(ctx, i.record_type, r.id, await readLog(ctx, i.record_type, r), `Contact taken from note ${found.number}`); return { id: r.id };
  },
});
/** Signed notes that show a conversation with the member since the clock started, offered as evidence. */
async function notesFor(ctx: Ctx, kind: Kind, r: RecordRow) {
  const since = kind === STAY ? eventDay(r) : toDay(r.ended_on); if (!since || !ctx.can('note.view')) return [];
  const rows = await query<{ id: string; number: string; on: string; method: string; author: string | null }>(
    `select n.id, n.number, to_char(n.service_date, 'YYYY-MM-DD') as "on", n.contact_method as method, u.name as author from o_note n left join "user" u on u.id = n.author_id
      where n.agency_id = $1 and n.member_id = $2 and n.deleted_at is null and n.signed_at is not null and n.service_date >= $3::date and coalesce(n.encounter_status, 'completed') = 'completed' and n.member_present is not false ${ctx.can('phi.sensitive') ? '' : 'and n.sensitive is not true'}
        and not exists (select 1 from o_transition_contact c where c.note_id = n.id and c.deleted_at is null and c.entered_in_error is not true and c.${kind === STAY ? 'transition_event_id' : 'pregnancy_id'} = $4) order by n.service_date limit 5`, [ctx.agency.id, r.member_id, since, r.id]);
  const live: Record<string, string> = { in_person: 'in_person', street: 'in_person', phone: 'phone', video: 'video' };
  return rows.filter((n) => live[n.method]).map((n) => ({ ...n, method: live[n.method]! }));
}

defineAction({
  name: 'update_transition_support', title: 'Update a support', effect: 'change', permission: ['transition_event.view'], description: 'Sets where one service or support stands on a transition or pregnancy checklist, with a note on what was done.',
  input: z.object({
    record_type: z.enum([STAY, PREG]).describe('The record the checklist belongs to.'), record_id: z.uuid().describe('The transition or the pregnancy.'), support: z.string().max(40).describe('The key of the support on the checklist.'),
    status: z.enum(['needed', 'offered', 'arranged', 'received', 'declined', 'unavailable', 'alternative', 'not_needed']).describe('Where it stands.'), detail: z.string().trim().max(500).optional().describe('What was done, who provides it, or why it is not needed.'), referral_id: z.uuid().nullish().describe('The outgoing referral for it, when there is one.'),
  }),
  run: async (ctx, i) => {
    assertCan(ctx, `${i.record_type}.edit`); const r = await getRecord(ctx, i.record_type, i.record_id); if (!isOpen(r)) throw badRequest('This record is closed. Reopen it first.');
    const item = supportsFor(i.record_type, r).find((s) => s.key === i.support); if (!item) throw badRequest('This support is not on the checklist.');
    if (i.status === 'received' && !i.detail) throw badRequest('Details are required. Enter what the member received and when.');
    if (['unavailable', 'alternative'].includes(i.status) && !i.detail) throw badRequest(i.status === 'unavailable' ? 'Details is required: say who was asked and why it is not available.' : 'Details is required: say what the member uses instead.');
    if (i.referral_id && (await getRecord(ctx, 'referral_out', i.referral_id)).member_id !== r.member_id) throw badRequest('Referral: choose one for this member.');
    const line: SupportLine = { key: i.support, status: i.status, detail: i.detail || null, on: todayOf(ctx), by: ctx.user.name, referral_id: i.referral_id ?? null };
    await sysUpdate(ctx, i.record_type, r.id, { supports: [...lines(r).filter((l) => l.key !== i.support), line] }, `${item.label}: ${WORDS[i.status]}`); return { id: r.id };
  },
});
const WORDS: Record<SupportStatus, string> = { needed: 'needed', offered: 'offered', arranged: 'referred', unavailable: 'not available', alternative: 'an alternative is used', received: 'received', declined: 'declined by the member', not_needed: 'not needed' };
/** Infant topics wait until a person has confirmed they apply, so nobody is asked about a baby after a loss. */
export const supportsFor = (kind: Kind, r: Record<string, unknown>): Support[] => (kind === PREG ? BIRTH_SUPPORTS.filter((s) => s.group !== 'infant' || r.infant_support === true) : STAY_SUPPORTS.filter((s) => !s.stays || r.type === s.stays || (r.screen_answers as Record<string, unknown> | null)?.snf === 'yes'));

// ----- Closing -----
function openPoints(kind: Kind, r: Record<string, unknown>): string[] {
  const list = supportsFor(kind, r); const have = lines(r); const out: string[] = [];
  if (kind === STAY) {
    // What a facility leaves behind is asked only after a stay in one: a move or a new health plan has no discharge.
    if (!QUALIFYING.includes(String(r.type))) return r.follow_up_done_on || r.type === 'death' ? [] : ['No contact with the member yet'];
    if (!r.follow_up_done_on && pathOf(r) !== 'lower') out.push('No contact with the member yet');
    if (['high', 'review', 'lower'].includes(pathOf(r)) && !r.pcp_visit_on && !r.visit_moved_to_id) out.push('No completed provider visit');
    if (!r.screened_on) out.push('Not screened for risk'); if (!r.summary_received_on) out.push('No discharge summary'); if (!r.licensed_med_review_on) out.push('No licensed medication reconciliation after discharge');
  } else { if (r.ended_on && !r.contact_on) out.push('No contact with the member after the pregnancy ended'); if (r.rescreen_due) out.push('Waiting for rescreening'); }
  const unsettled = list.filter((s) => { const l = have.find((x) => x.key === s.key); return kind === PREG ? !settled(l) : l && !settled(l); });
  if (unsettled.length) out.push(unsettled.length > 4 ? `${unsettled.length} supports still open` : `Supports still open: ${unsettled.map((s) => s.label).join('; ')}`);
  if (kind === STAY && !have.length) out.push('Services and supports not reviewed');
  return out;
}
const closeSteps = (kind: Kind, ready: (r: RecordRow, ctx: Ctx) => boolean): Step<S>[] => [
  { key: 'close', label: kind === STAY ? 'Close transition' : 'Close pregnancy support', primary: true, open: (r, ctx) => isOpen(r) && works(ctx, kind) && ready(r, ctx) && (!openPoints(kind, r).length || ctx.can('notes.cosign')),
    asks: (r) => { const left = openPoints(kind, r); return [{ ...area('note', left.length ? 'Why it can close with these items open' : 'Closing note', { required: left.length > 0, help: left.length ? `${left.join('. ')}.` : undefined }), rows: 4 }]; },
    run: async (ctx, r, v) => { await doneAll(ctx, kind, r.id); return { patch: { status: 'closed', closed_on: todayOf(ctx), closed_by: ctx.user.id, closing_note: v.note ?? null }, note: v.note as string | null }; } },
  { key: 'end_early', label: 'End support early', danger: true, open: (r, ctx) => isOpen(r) && works(ctx, kind) && !ready(r, ctx),
    asks: () => [pick('why', 'Reason', 'transition_early_end', { required: true }), { ...area('note', 'What happened', { required: true }), rows: 3 }],
    run: async (ctx, r, v) => { await doneAll(ctx, kind, r.id); return { patch: { status: 'closed', closed_on: todayOf(ctx), closed_by: ctx.user.id, closing_note: v.note }, note: String(v.note) }; } },
  { key: 'reopen', label: 'Reopen', open: (r, ctx) => !isOpen(r) && works(ctx, kind), asks: () => [{ ...area('why', 'Reason', { required: true }), rows: 3 }],
    run: async (_ctx, _r, v) => ({ patch: { status: 'open', closed_on: null, closed_by: null }, note: String(v.why) }) },
];

// ----- Steps of a stay -----
const answersAsk = (list: Array<{ key: string; label: string }>, r: RecordRow, record: Record<string, string>, fixed: Record<string, string> = {}): Ask[] => {
  const had = (r.screen_answers ?? {}) as Record<string, string>;
  return list.map((c) => ({ ...pick(c.key, c.label, 'yes_no_unknown', { required: true, help: record[c.key] }), initial: had[c.key] ?? (record[c.key] ? 'yes' : fixed[c.key]) }));
};
const inStay = (r: RecordRow, ctx: Ctx) => isOpen(r) && qualifies(r) && works(ctx, STAY);
const afterDischarge = (r: RecordRow, ctx: Ctx) => isOpen(r) && works(ctx, STAY) && Boolean(eventDay(r));
const checkedDate = (v: unknown, from: string | null, label: string) => { if (v && from && String(v) < from) throw badRequest(`${label}: enter a day on or after the event.`); return v ?? null; };

export const staySteps: Step<S>[] = [
  { key: 'screen', label: 'Screen for risk', primary: (r) => !r.screened_on, open: inStay,
    asks: async (r, ctx) => {
      const record = await shown(ctx, String(r.member_id), r); const member = await getRecord(ctx, 'member', String(r.member_id)); const dob = toDay(member.date_of_birth);
      return [...answersAsk([PREGNANCY], r, record), { ...pick('delivery', 'This stay was for the delivery', 'yes_no_unknown', { required: true, visibleWhen: { field: 'pregnancy', in: ['yes'] } }), initial: ((r.screen_answers ?? {}) as Record<string, string>).delivery },
        ...answersAsk(CRITERIA, r, record, dob && ageOn(dob, todayOf(ctx)) >= 21 ? { cshcn: 'no' } : {}).map((a) => ({ ...a, visibleWhen: { field: 'pregnancy', in: ['no', 'unknown'] } })), { ...area('note', 'Note'), rows: 3 }];
    },
    run: async (ctx, r, v) => {
      const record = await shown(ctx, String(r.member_id), r); const { note, ...answers } = v; const verdict = screenStay(answers, record); let path = verdict.path;
      if (['high', 'maternal_high'].includes(pathOf(r)) && r.screened_on && path !== 'high' && answers.pregnancy !== 'yes' && !note) throw badRequest('Note is required when a high-risk transition is moved to another path.');
      let go: string | undefined;
      if (answers.pregnancy === 'yes') {
        const [had] = await query<{ id: string; care_path: Path | null; ended_on: string | null }>(`select id, care_path, ended_on from o_pregnancy where agency_id = $1 and member_id = $2 and deleted_at is null and coalesce(status, 'open') = 'open' limit 1`, [ctx.agency.id, r.member_id]);
        const id = had?.id ?? (await sysCreate(ctx, PREG, { member_id: r.member_id, episode_id: r.episode_id ?? null, identified_on: todayOf(ctx), source: 'staff', owner_user_id: r.owner_user_id ?? ctx.user.id, backup_user_id: r.backup_user_id ?? null, care_path: 'review' })).id;
        // An admission that is not for the delivery is itself a reason for high intensity.
        path = answers.delivery === 'no' || had?.care_path === 'maternal_high' ? 'maternal_high' : (had?.care_path ?? 'review'); go = carePath(PREG, id);
        if (answers.delivery === 'no') await sysUpdate(ctx, PREG, id, { later_discharge_on: toDay(r.discharge_date) ?? null, rescreen_due: todayOf(ctx), rescreen_why: `${String(r.number)} was not for the delivery` }, 'Unrelated stay');
        await refreshPregnancy(ctx, id);
      }
      await done(ctx, STAY, r.id, 'screen'); if (path === 'review') await ask(ctx, STAY, { ...r }, 'answers', 'Find the missing answers of the risk screen', addDays(todayOf(ctx), 1), { type: 'to_do' }); else await done(ctx, STAY, r.id, 'answers');
      const said = [verdict.reasons.length ? `Reasons: ${verdict.reasons.join('; ')}` : '', verdict.open.length ? `Not known: ${verdict.open.join('; ')}` : '', verdict.conflicts.length ? `The record says otherwise: ${verdict.conflicts.join(' ')}` : '', note ? String(note) : ''].filter(Boolean).join('. ');
      return { patch: { care_path: path, screen_answers: answers, screened_by: ctx.user.id, screened_on: todayOf(ctx), screen_note: said || null }, note: said || null, go };
    } },
  { key: 'acknowledge', label: 'Acknowledge', primary: true, open: (r, ctx) => isOpen(r) && works(ctx, STAY) && !r.acknowledged_at, run: async (ctx) => ({ patch: { acknowledged_at: now().toISOString(), acknowledged_by: ctx.user.id } }) },
  { key: 'contact', label: 'Record contact', primary: (r) => Boolean(eventDay(r)) && !r.follow_up_done_on, open: (r, ctx) => isOpen(r) && works(ctx, STAY), asks: (_r, ctx) => contactAsks(todayOf(ctx)),
    run: async (ctx, r, v) => { await saveContact(ctx, STAY, r, 'member', v); return { patch: await readLog(ctx, STAY, r), note: (v.details as string | null) ?? null }; } },
  { key: 'visit', label: 'Record provider visit', primary: (r) => Boolean(r.follow_up_done_on) && !r.pcp_visit_on, open: (r, ctx) => afterDischarge(r, ctx) && TREATED_ELSEWHERE.includes(String(r.type)),
    asks: (_r, ctx) => [only(pick('outcome', 'Outcome', 'transition_contact_outcome', { required: true }), ['completed', 'booked', 'missed', 'cancelled']), { ...date('happened_on', 'Date of the visit', { required: true, max: 0, visibleWhen: { field: 'outcome', in: ['completed', 'missed', 'cancelled'] } }), initial: todayOf(ctx) }, date('booked_for', 'Visit date', { required: true, visibleWhen: { field: 'outcome', in: ['booked'] } }),
      text('provider_name', 'Provider name', { required: true, maxLength: 200 }), pick('provider_role', 'Provider', 'visit_provider_role', { required: true }), { ...area('details', 'Details'), rows: 3 }],
    run: async (ctx, r, v) => {
      if (!['completed', 'booked', 'missed', 'cancelled'].includes(String(v.outcome))) throw badRequest('Outcome: choose what happened with the visit.');
      const from = eventDay(r)!; if (v.outcome === 'booked') { if (String(v.booked_for) < todayOf(ctx)) throw badRequest('Visit date: choose today or a later day.'); v.happened_on = todayOf(ctx); } else if (String(v.happened_on) < from) throw badRequest('Date of the visit: enter a day on or after the discharge.');
      await saveContact(ctx, STAY, r, 'visit', v); if (['missed', 'cancelled'].includes(String(v.outcome))) await ask(ctx, STAY, r, 'rebook', 'Book the provider visit again', addDays(todayOf(ctx), 1), { type: 'call' }); else await done(ctx, STAY, r.id, 'rebook');
      const patch = await readLog(ctx, STAY, r); return { patch, note: v.outcome === 'completed' && !patch.pcp_visit_on ? 'The visit does not meet the lower-risk requirement: it needs a physician who can prescribe or an advanced practice provider' : (v.details as string | null) ?? null };
    } },
  { key: 'notice', label: 'Record notification times', open: inStay, asks: (r) => [{ ...datetime('plan_aware_at', 'Plan notified of the event', { max: 0 }), initial: r.plan_aware_at }, { ...datetime('manager_told_at', 'Care manager notified', { max: 0 }), initial: r.manager_told_at }, { ...bool('direct_notice', 'Notice came directly from the facility'), initial: r.direct_notice }],
    run: async (_ctx, _r, v) => { if (v.plan_aware_at && v.manager_told_at && String(v.manager_told_at) < String(v.plan_aware_at)) throw badRequest('Care manager notified: enter a time after the plan was notified.'); return { patch: v }; } },
  { key: 'assess', label: 'Record discharge risk assessment', open: inStay,
    asks: (r, ctx) => [{ ...date('assessed_on', 'Assessment date', { required: true, max: 0 }), initial: r.assessed_on ?? todayOf(ctx) }, { ...area('destination', 'Destination and support', { required: true }), initial: r.destination }, { ...area('safety_barriers', 'Home safety'), initial: r.safety_barriers }, { ...area('medical_barriers', 'Medical needs'), initial: r.medical_barriers }, { ...area('social_barriers', 'Social barriers'), initial: r.social_barriers }, { ...text('assessment_shared_with', 'Assessment shared with'), initial: r.assessment_shared_with }],
    run: async (ctx, r, v) => ({ patch: { ...v, assessed_on: checkedDate(v.assessed_on, toDay(r.admit_date), 'Assessment date'), assessed_by: ctx.user.id } }) },
  { key: 'plan', label: 'Update discharge plan', open: inStay,
    asks: (r) => ([date('summary_requested_on', 'Discharge summary requested', { max: 0 }), date('summary_received_on', 'Discharge summary received', { max: 0 }), text('plan_language', 'Language of the discharge plan'), pick('plan_accepted', 'Member agrees with the discharge plan', 'yes_no_unknown'), pick('plan_understood', 'Member explained the plan back', 'yes_no_unknown'),
      date('pcp_sent_on', 'Sent to primary care', { max: 0 }), date('pcp_received_on', 'Primary care confirmed receipt', { max: 0 }), date('facility_sent_on', 'Sent to the next facility', { max: 0 }), date('facility_received_on', 'Next facility confirmed receipt', { max: 0 })] as FieldDef[]).map((f) => ({ ...f, initial: r[f.key] })),
    run: async (ctx, r, v) => {
      for (const [a, b, label] of [['summary_requested_on', 'summary_received_on', 'Discharge summary received'], ['pcp_sent_on', 'pcp_received_on', 'Primary care confirmed receipt'], ['facility_sent_on', 'facility_received_on', 'Next facility confirmed receipt']] as const) if (v[a] && v[b] && String(v[b]) < String(v[a])) throw badRequest(`${label}: enter a day on or after it was sent or requested.`);
      if (v.summary_received_on) await done(ctx, STAY, r.id, 'summary'); return { patch: { ...v, discharge_papers_received: Boolean(v.summary_received_on) } };
    } },
  { key: 'facility_meds', label: 'Record facility medication reconciliation', open: (r, ctx) => inStay(r, ctx) && !r.facility_med_review_on, asks: () => [date('on', 'Date', { required: true, max: 0 }), text('by', 'Completed by', { required: true, maxLength: 200, help: 'Name and license, as the discharge papers show it.' })],
    run: async (_ctx, r, v) => ({ patch: { facility_med_review_on: checkedDate(v.on, toDay(r.admit_date), 'Date'), facility_med_review_by: v.by } }) },
  { key: 'licensed_meds', label: 'Record licensed medication reconciliation', open: (r, ctx) => afterDischarge(r, ctx) && qualifies(r) && !r.licensed_med_review_on, asks: () => [date('on', 'Date', { required: true, max: 0 }), text('by', 'Completed by', { required: true, maxLength: 200, help: 'Name and license of the person who did it. Recording it here doesn’t mean you attest to it.' }), text('barriers', 'Problems found', { maxLength: 500 })],
    run: async (ctx, r, v) => { checkedDate(v.on, eventDay(r), 'Date'); await done(ctx, STAY, r.id, 'med_rec'); return { patch: { licensed_med_review_on: v.on, licensed_med_review_by: v.by, med_barriers: v.barriers ?? null } }; } },
  { key: 'team', label: 'Record care team contact given', open: (r, ctx) => inStay(r, ctx) && !r.team_told_on, asks: (_r, ctx) => [{ ...date('on', 'Date', { required: true, max: 0 }), initial: todayOf(ctx) }, text('how', 'Delivery method', { required: true, maxLength: 200 })],
    run: async (_ctx, r, v) => ({ patch: { team_told_on: checkedDate(v.on, toDay(r.admit_date), 'Date'), team_told_how: v.how } }) },
  ...closeSteps(STAY, (r, ctx) => { const from = eventDay(r); if (!from) return false; return qualifies(r) ? todayOf(ctx) >= addDays(from, stateNumber('tcs_support_days', from)) : Boolean(r.follow_up_done_on) || !TREATED_ELSEWHERE.includes(String(r.type)); }),
];
/** Leaves only the choices that fit this step. */
function only(f: Ask, values: string[]): Ask { return { ...f, choices: values } as Ask; }

// ----- Pregnancy -----
export async function refreshPregnancy(ctx: Ctx, id: string): Promise<void> {
  const r = await getRecord(ctx, PREG, id, { system: true }); if (!isOpen(r)) return; const today = todayOf(ctx);
  const clocks = pregnancyClocks(factsOf(r, today)); const by = (k: string) => clocks.find((c) => c.key === k)!;
  await sysUpdate(ctx, PREG, id, { care_path: r.care_path ?? 'review', contact_due: by('contact').due, support_until: by('support').due }, 'Deadlines set');
  if (!r.screened_on || r.rescreen_due) await ask(ctx, PREG, r, 'screen', `Screen the support level for ${String(r.number)}`, toDay(r.rescreen_due) ?? today, { type: 'to_do' });
  if (!r.started_on && by('start').due) await ask(ctx, PREG, r, 'start', `Start support for ${String(r.number)}`, by('start').due);
  if (r.ended_on && !r.contact_on) await ask(ctx, PREG, r, 'contact', `Contact the member about ${String(r.number)}`, by('contact').due);
  // The plan hears of the pregnancy within its own time. A rule nobody confirmed asks for the work without calling it late (PROG-199).
  if (r.plan_told_on) await done(ctx, PREG, id, 'plan'); else if (r.first_visit_on) { const n = await planNotice(ctx, r); if (n.applies) await ask(ctx, PREG, r, 'plan', n.days === null ? `Ask the plan for its notice deadline for ${String(r.number)}` : `Notify the plan about ${String(r.number)}`, n.confirmed ? n.due : null, { description: n.days === null ? 'Not yet researched: the plan’s deadline is not on file.' : `${n.days} days after the first prenatal visit${n.confirmed ? '' : '. The plan has not confirmed this deadline'}.` }); }
  if (by('support').due) await ask(ctx, PREG, r, 'close', `Review ${String(r.number)} and close it if it is finished`, by('support').due, { priority: 'normal', type: 'to_do' });
}
/** The plan's own time to hear of a pregnancy, from the rules of the member's program. */
async function planNotice(ctx: Ctx, r: Record<string, unknown>): Promise<{ applies: boolean; days: number | null; confirmed: boolean; due: string | null }> {
  const cases = await query<{ program_id: string; payer_id: string | null }>(`select program_id, payer_id from o_episode where agency_id = $1 and member_id = $2 and deleted_at is null and coalesce(stage, '') <> 'closed' and program_id is not null order by (id = $3::uuid) desc nulls last, created_at desc`, [ctx.agency.id, r.member_id, r.episode_id ?? null]);
  for (const c of cases) { const rule = await ruleFor(query, ctx.agency.id, c, 'pregnancy_notice_days', todayOf(ctx)); if (!rule) continue; const days = ruleNumber(rule); return { applies: true, days, confirmed: rule.confirmed, due: days !== null && r.first_visit_on ? addDays(toDay(r.first_visit_on)!, days) : null }; }
  return { applies: false, days: null, confirmed: false, due: null };
}
async function planClock(ctx: Ctx, r: Record<string, unknown>, today: string): Promise<PregnancyClock[]> {
  const n = await planNotice(ctx, r); if (!n.applies) return []; const told = toDay(r.plan_told_on); const late = Boolean(n.confirmed && n.due && (told ?? today) > n.due);
  return [{ key: 'plan', label: 'Plan notified of the pregnancy', due: n.due, done: told, state: told ? (late ? 'met_late' : 'met') : !n.due ? 'waiting' : late ? 'late' : 'due', required: n.confirmed, note: n.days === null ? 'Not yet researched: the plan’s deadline is not on file' : `${n.days} days after the first prenatal visit${n.confirmed ? '' : '. The plan has not confirmed this deadline'}${r.first_visit_on ? '' : '. Add the date of the first prenatal visit'}` }];
}
const factsOf = (r: Record<string, unknown>, today: string) => ({ path: pathOf(r), identifiedOn: toDay(r.identified_on)!, dueDate: toDay(r.due_date), endedOn: toDay(r.ended_on), contactOn: toDay(r.contact_on), closedOn: toDay(r.closed_on), laterDischarge: toDay(r.later_discharge_on), startedOn: toDay(r.started_on), today });
async function askRescreen(ctx: Ctx, memberId: string, why: string): Promise<void> {
  const [p] = await query<{ id: string }>(`select id from o_pregnancy where agency_id = $1 and member_id = $2 and deleted_at is null and coalesce(status, 'open') = 'open' and screened_on is not null and rescreen_due is null limit 1`, [ctx.agency.id, memberId]);
  if (!p) return; await sysUpdate(ctx, PREG, p.id, { rescreen_due: todayOf(ctx), rescreen_why: why }, why); await refreshPregnancy(ctx, p.id);
}
onRecordEvent(async (event) => {
  if (event.object === 'diagnosis' && event.type === 'created') await askRescreen(event.ctx, String(event.record.member_id), 'A new diagnosis was added.');
  if (event.object === 'referral' && event.type === 'created' && event.record.member_id) await askRescreen(event.ctx, String(event.record.member_id), 'A new referral came in.');
  if (event.object === 'referral_out' && event.type === 'created' && event.record.member_id) await askRescreen(event.ctx, String(event.record.member_id), 'The member was referred to another service.');
  if (event.object === 'episode' && event.type === 'updated' && 'acuity' in event.changes) await askRescreen(event.ctx, String(event.record.member_id), 'The acuity of the case changed.');
  if (event.object !== PREG || event.type === 'deleted') return;
  if (event.type === 'created' || ['due_date', 'care_path', 'ended_on', 'later_discharge_on', 'rescreen_due', 'first_visit_on', 'plan_told_on', 'episode_id'].some((k) => k in event.changes)) await refreshPregnancy(event.ctx, String(event.record.id));
  // Open stays of this pregnancy follow its intensity.
  if (event.type === 'updated' && 'care_path' in event.changes) for (const s of await query<{ id: string; care_path: string | null; screen_answers: Record<string, unknown> | null }>(`select id, care_path, screen_answers from o_transition_event where agency_id = $1 and member_id = $2 and deleted_at is null and coalesce(status, 'open') = 'open' and screen_answers is not null`, [event.ctx.agency.id, event.record.member_id]))
    if (s.screen_answers?.pregnancy === 'yes' && s.screen_answers.delivery !== 'no' && s.care_path !== event.record.care_path) await sysUpdate(event.ctx, STAY, s.id, { care_path: event.record.care_path }, 'Follows the pregnancy record');
});
const inPregnancy = (r: RecordRow, ctx: Ctx) => isOpen(r) && works(ctx, PREG);
export const pregnancySteps: Step<S>[] = [
  { key: 'screen', label: 'Screen support level', primary: (r) => !r.screened_on || Boolean(r.rescreen_due), open: inPregnancy, asks: async (r, ctx) => [...answersAsk(MATERNAL_CRITERIA, r, await shownPregnancy(ctx, String(r.member_id))), { ...area('note', 'Note'), rows: 3 }],
    run: async (ctx, r, v) => {
      const { note, ...answers } = v; const verdict = screenPregnancy(answers, await shownPregnancy(ctx, String(r.member_id)));
      if (pathOf(r) === 'maternal_high' && verdict.path !== 'maternal_high' && !note) throw badRequest('Note is required to lower the intensity.');
      // High intensity stays while answers are missing.
      const path = verdict.path === 'review' && pathOf(r) === 'maternal_high' ? 'maternal_high' : verdict.path; await done(ctx, PREG, r.id, 'screen');
      const said = [verdict.reasons.length ? `Reasons: ${verdict.reasons.join('; ')}` : '', verdict.open.length ? `Not known: ${verdict.open.join('; ')}` : '', verdict.conflicts.length ? `The record says otherwise: ${verdict.conflicts.join(' ')}` : '', note ? String(note) : ''].filter(Boolean).join('. ');
      return { patch: { care_path: path, screen_answers: answers, screened_by: ctx.user.id, screened_on: todayOf(ctx), screen_note: said || null, rescreen_due: path === 'review' ? addDays(todayOf(ctx), 1) : null, rescreen_why: path === 'review' ? 'Some answers are missing or do not match the record.' : null }, note: said || null };
    } },
  { key: 'start', label: 'Start support', primary: (r) => Boolean(r.screened_on) && !r.rescreen_due, open: (r, ctx) => inPregnancy(r, ctx) && !r.started_on, asks: (r, ctx) => [{ ...date('on', 'Start date', { required: true, max: 0 }), initial: todayOf(ctx) }, { ...user('lead', 'Lead', { required: true }), initial: r.owner_user_id }],
    run: async (ctx, r, v) => { if (String(v.on) < toDay(r.identified_on)!) throw badRequest('Start date: enter a day on or after the pregnancy was identified.'); await done(ctx, PREG, r.id, 'start'); if (v.lead !== r.owner_user_id) await notify(ctx, String(v.lead), 'You lead a support record', `Open ${String(r.number)} to see what is due.`, carePath(PREG, r.id)); return { patch: { started_on: v.on, owner_user_id: v.lead } }; } },
  { key: 'contact', label: 'Record contact', primary: (r) => Boolean(r.ended_on) && !r.contact_on, open: inPregnancy, asks: (_r, ctx) => contactAsks(todayOf(ctx)),
    run: async (ctx, r, v) => { await saveContact(ctx, PREG, r, 'member', v); return { patch: await readLog(ctx, PREG, r), note: (v.details as string | null) ?? null }; } },
  { key: 'plan', label: 'Record notice to plan', open: (r, ctx) => inPregnancy(r, ctx) && !r.plan_told_on, asks: (_r, ctx) => [{ ...date('on', 'Date the plan was notified', { required: true, max: 0 }), initial: todayOf(ctx) }, text('how', 'How the plan was notified', { required: true, maxLength: 200 })],
    run: async (ctx, r, v) => { await done(ctx, PREG, r.id, 'plan'); return { patch: { plan_told_on: v.on, plan_told_how: v.how }, note: String(v.how) }; } },
  { key: 'end', label: 'Record the end of the pregnancy', open: (r, ctx) => inPregnancy(r, ctx) && !r.ended_on, asks: () => [date('ended_on', 'Date the pregnancy ended', { required: true, max: 0 }), pick('outcome', 'Outcome', 'pregnancy_outcome', { required: true }), bool('infant_support', 'Infant support applies', { help: 'Check only after confirming privately that the infant is living and in the member’s care.', visibleWhen: { field: 'outcome', in: ['birth'] } })],
    run: async (ctx, r, v) => ({ patch: { ended_on: v.ended_on, outcome: v.outcome, infant_support: v.outcome === 'birth' && v.infant_support === true, rescreen_due: todayOf(ctx), rescreen_why: 'The pregnancy ended.' } }) },
  { key: 'infant', label: 'Change infant support', open: (r, ctx) => inPregnancy(r, ctx) && r.outcome === 'birth', asks: (r) => [{ ...bool('infant_support', 'Infant support applies', { help: 'Check only after confirming privately that the infant is living and in the member’s care.' }), initial: r.infant_support }], run: async (_ctx, _r, v) => ({ patch: { infant_support: v.infant_support === true } }) },
  ...closeSteps(PREG, (r, ctx) => { const until = pregnancyClocks(factsOf(r, todayOf(ctx))).find((c) => c.key === 'support')!.due; return Boolean(until && todayOf(ctx) >= until); }),
];

export async function runCareStep(ctx: Ctx, kind: Kind, id: string, step: string, raw: Record<string, unknown>) {
  assertCan(ctx, `${kind}.edit`); const { go } = await takeStep(ctx, kind, kind === STAY ? staySteps : pregnancySteps, id, step, raw, null);
  if (kind === STAY) await refreshStay(ctx, id); else await refreshPregnancy(ctx, id);
  return { go: go ?? null, detail: await careDetail(ctx, kind, id) };
}

/** Everything the page of a transition or a pregnancy shows. */
export async function careDetail(ctx: Ctx, kind: Kind, id: string) {
  assertCan(ctx, `${kind}.view`); const r = await getRecord(ctx, kind, id); const today = todayOf(ctx); const stay = kind === STAY;
  const [contacts, steps, notes] = await Promise.all([contactsOf(ctx, kind, id), works(ctx, kind) ? listSteps(ctx, stay ? staySteps : pregnancySteps, r, null) : [], isOpen(r) && works(ctx, kind) ? notesFor(ctx, kind, r) : []]);
  const related = await query<{ id: string; number: string; type: string; on: string | null; status: string | null }>(`select id, number, type, to_char(coalesce(discharge_date, admit_date), 'YYYY-MM-DD') as "on", status from o_transition_event where agency_id = $1 and member_id = $2 and id <> $3 and deleted_at is null order by coalesce(discharge_date, admit_date) desc nulls last limit 5`, [ctx.agency.id, r.member_id, id]);
  const pregnancy = stay ? (await query<{ id: string; number: string }>(`select id, number from o_pregnancy where agency_id = $1 and member_id = $2 and deleted_at is null and coalesce(status, 'open') = 'open' limit 1`, [ctx.agency.id, r.member_id]))[0] : undefined;
  const mayPregnancy = pregnancy ? await getRecord(ctx, PREG, pregnancy.id).then(() => true, () => false) : false;
  const moved = r.visit_moved_to_id ? related.find((x) => x.id === r.visit_moved_to_id)?.number ?? 'a later transition' : null;
  const told = r.manager_told_at ?? r.acknowledged_at; const noticeDue = r.plan_aware_at ? new Date(new Date(String(r.plan_aware_at)).getTime() + stateNumber('tcs_notice_hours') * 3_600_000) : null;
  return {
    record: r, steps, can_edit: works(ctx, kind) && isOpen(r), contacts, notes, today, source: TCS_SOURCE, qualifies: !stay || qualifies(r), path: pathOf(r),
    clocks: stay ? clocksOf(r, today, settingsOf(ctx).transitionFollowUpDays, moved) : [...pregnancyClocks(factsOf(r, today)), ...(await planClock(ctx, r, today))],
    notice: stay && qualifies(r) && noticeDue && !r.direct_notice ? { due: noticeDue.toISOString(), done: told ? new Date(String(told)).toISOString() : null, late: told ? new Date(String(told)) > noticeDue : now() > noticeDue } : null,
    supports: supportsFor(kind, r).map((s) => ({ ...s, line: lines(r).find((l) => l.key === s.key) ?? null })), open_points: isOpen(r) ? openPoints(kind, r) : [],
    related, pregnancy: mayPregnancy ? pregnancy : null, third_trimester: !stay && r.due_date ? thirdTrimester(toDay(r.due_date)!) : null,
  };
}

/** The pregnancy list: who is due for what. */
export async function pregnancyWorklist(ctx: Ctx) {
  assertCan(ctx, 'pregnancy.view'); const { listRecords } = await import('../../platform/engine.js'); const today = todayOf(ctx);
  const { records } = await listRecords(ctx, PREG, { sort: [{ field: 'created_at', dir: 'desc' }], pageSize: 500 });
  return { rows: records.map((r) => ({ ...r, clocks: pregnancyClocks(factsOf(r, today)) })) };
}

/** Deadlines that passed: the owner and the supervisor hear about each one once, and the day is kept on the record. */
export async function escalateMissed(): Promise<number> {
  let told = 0; const agencies = await query<{ id: string; timezone: string | null }>(`select id, timezone from agency`);
  for (const a of agencies) await inAgency(a.id, async () => {
    const today = dayIn(a.timezone, now());
    const late = await query<{ id: string; number: string; kind: Kind; clock: 'contact' | 'visit'; owner: string | null; episode_id: string | null; due: string }>(
      `select id, number, '${STAY}' as kind, 'contact' as clock, owner_user_id as owner, episode_id, to_char(follow_up_due, 'YYYY-MM-DD') as due from o_transition_event where agency_id = $1 and deleted_at is null and status = 'open' and care_path in ('high', 'review', 'maternal_high') and follow_up_done_on is null and contact_missed_on is null and discharge_date is not null and follow_up_due < $2::date
       union all select id, number, '${STAY}', 'visit', owner_user_id, episode_id, to_char(visit_due, 'YYYY-MM-DD') from o_transition_event where agency_id = $1 and deleted_at is null and status = 'open' and care_path in ('high', 'review', 'lower') and pcp_visit_on is null and visit_moved_to_id is null and visit_missed_on is null and visit_due < $2::date
       union all select id, number, '${PREG}', 'contact', owner_user_id, episode_id, to_char(contact_due, 'YYYY-MM-DD') from o_pregnancy where agency_id = $1 and deleted_at is null and status = 'open' and contact_on is null and contact_missed_on is null and contact_due < $2::date`, [a.id, today]);
    if (!late.length) return; const ctx = await systemCtx(a.id);
    for (const l of late) {
      await sysUpdate(ctx, l.kind, l.id, { [l.clock === 'visit' ? 'visit_missed_on' : 'contact_missed_on']: today }, l.clock === 'visit' ? 'The provider visit deadline passed' : 'The contact deadline passed');
      const people = new Set([l.owner, l.owner ? await supervisorOf(ctx, l.owner, l.episode_id) : null].filter((x): x is string => Boolean(x)));
      for (const p of people) await notifyFrom(a.id, p, { title: `${l.number}: ${l.clock === 'visit' ? 'the provider visit' : 'the live contact'} is overdue`, body: `It was due ${l.due.slice(5, 7)}/${l.due.slice(8, 10)}/${l.due.slice(0, 4)}. Keep trying, and record each attempt.`, link: carePath(l.kind, l.id), kind: 'action' });
      told += 1;
    }
  });
  return told;
}
