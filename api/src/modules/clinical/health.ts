// Health record basics: chart summary, ICD-10 lookup and import, medication reconciliation, and
// hospital stays and the follow-up after them. Prescribing is in modules/rx.
import { chartWarnings } from '../meds/rules.js';
import { assertMedicationsAccepted, byHand } from '../meds/safety.js';
import { keptItems, type RecItem } from './reconciliation-items.js';
import { count } from '../../lib/words.js';
import { query } from '../../db/client.js';
import type { RecordRow } from '../../platform/types.js';
import { dayIn } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { assertCan } from '../../lib/context.js';
import { badRequest } from '../../lib/errors.js';
import { createRecord, getRecord, listRecords, onRecordEvent, openSql, recordHistory, updateRecord } from '../../platform/engine.js';
import { closeTask, createTask, logEvent, settingsOf, signerOf, sysUpdate, todayOf, visibleTo } from './common.js';
import { codeOn, codeProblem, ensureCodes, RELEASE, searchCodes } from './icd10.js';
import { noMedications, noneReported, sectionsFor, vitalsView } from './health-record.js';
import './transitions.js';
import { clocksOf, eventDay, qualifies } from './tcs.js';
import type { Clock } from './tcs-rules.js';
import { ageOn, bmiCategory, consentStatus, toDay, transitionFollowUp, type ConsentFacts } from './rules.js';
import { ALLERGY_RANK } from './allergy-words.js';

type Row = Record<string, unknown>;

// ----- ICD-10 -----
/** The diagnosis code set every agency uses (icd10.ts). */
export async function icd10Status(_ctx: Ctx) {
  const codes = await ensureCodes();
  return { release: RELEASE, codes };
}
export async function searchIcd10(ctx: Ctx, q: string, limit = 25) {
  if (q.trim().length < 2) return { results: [] };
  const { hiddenCodes, DIAGNOSES } = await import('../billing/code-dates.js'); const hidden = await hiddenCodes(ctx.agency.id, DIAGNOSES);
  return { results: (await searchCodes(q, todayOf(ctx), Math.min(limit, 100) + hidden.size)).filter((c) => !hidden.has(c.code)).slice(0, Math.min(limit, 100)) };
}
/** Looks a code up as of today: whether it exists, may be billed, and if not, why. */
export async function checkIcd10(ctx: Ctx, code: string): Promise<{ code: string; known: boolean; billable: boolean; description: string | null; problem: string | null }> {
  const today = todayOf(ctx); const found = await codeOn(code, today);
  return { code: code.trim().toUpperCase(), known: Boolean(found), billable: found?.billable === true, description: found?.description ?? null, problem: await codeProblem(code, today) };
}

/** For the hold and each safety flag now on the member: the newest change that added it. */
async function whoWarned(ctx: Ctx, member: RecordRow): Promise<Record<string, { by: string | null; on: string }>> {
  const now = [...((member.safety_flags ?? []) as string[]), ...(member.safety_hold ? ['hold'] : [])]; const found: Record<string, { by: string | null; on: string }> = {};
  if (!now.length) return found;
  // A new record keeps the values themselves, a change keeps what stood before and after.
  const side = (c: unknown, k: 'from' | 'to') => (c && typeof c === 'object' && !Array.isArray(c) && ('from' in c || 'to' in c) ? (c as { from?: unknown; to?: unknown })[k] : k === 'to' ? c : null);
  for (const e of await recordHistory(ctx, 'member', member.id) as unknown as Array<{ at: string | Date; user_name: string | null; changes: Record<string, unknown> | null }>) {
    for (const key of now) {
      if (found[key]) continue;
      const change = e.changes?.[key === 'hold' ? 'safety_hold' : 'safety_flags']; if (change === undefined) continue;
      const has = (v: unknown) => (key === 'hold' ? v === true : Array.isArray(v) && v.includes(key));
      if (has(side(change, 'to')) && !has(side(change, 'from'))) found[key] = { by: e.user_name, on: dayIn(ctx.agency.timezone, new Date(e.at)) };
    }
  }
  return found;
}

// ----- Chart summary -----
export async function chartSummary(ctx: Ctx, memberId: string) {
  const member = await getRecord(ctx, 'member', memberId, { audit: true });
  const today = todayOf(ctx);
  const settings = settingsOf(ctx);
  const can = (object: string) => ctx.can(`${object}.view`);
  const list = async (object: string, sort: { field: string; dir: 'asc' | 'desc' }, pageSize = 100, extra: Array<{ field: string; op: 'eq' | 'in'; value: unknown }> = []) =>
    can(object) ? visibleTo(ctx, (await listRecords(ctx, object, { filters: [{ field: 'member_id', op: 'eq', value: memberId }, ...extra], sort: [sort], pageSize })).records) : [];
  const [diagnoses, medications, allergies, vitals, immunizations, transitions, labs, consents, responses, histories] = await Promise.all([
    list('diagnosis', { field: 'onset_date', dir: 'desc' }), list('medication', { field: 'name', dir: 'asc' }), list('allergy', { field: 'allergen', dir: 'asc' }),
    list('vital_sign', { field: 'taken_at', dir: 'desc' }, 60), list('immunization', { field: 'given_on', dir: 'desc' }), list('transition_event', { field: 'admit_date', dir: 'desc' }, 20),
    list('lab_result', { field: 'collected_on', dir: 'desc' }, 20), list('consent', { field: 'signed_on', dir: 'desc' }), list('form_response', { field: 'administered_on', dir: 'desc' }, 30), list('health_history', { field: 'happened_on', dir: 'desc' }),
  ]);
  const [asked, none, sections, readings] = await Promise.all([noneReported(ctx, memberId), can('medication') ? noMedications(ctx, memberId) : null, sectionsFor(ctx, memberId), vitalsView(ctx, member, vitals)]);
  const dob = toDay(member.date_of_birth); const nka = allergies.find((a) => a.no_known_allergies && a.status === 'active');
  const age = dob ? ageOn(dob, today) : null;
  const latest = vitals[0] ?? null;
  const flags = new Map<string, { flag: string; severity: string | undefined; from: string; on: unknown }>();
  for (const r of responses) if (r.status !== 'draft' && !r.practice_mode) for (const flag of (r.flags ?? []) as string[]) if (!flags.has(flag)) flags.set(flag, { flag, severity: (r.alerts as Array<{ flag?: string; severity?: string }> | null)?.find((a) => a.flag === flag)?.severity, from: String(r.form_name), on: r.administered_on });
  return {
    member: { id: member.id, name: member._name, date_of_birth: member.date_of_birth, age },
    problems: { active: diagnoses.filter((d) => d.status === 'active'), resolved: diagnoses.filter((d) => d.status !== 'active'), primary: diagnoses.find((d) => d.is_primary && d.status === 'active') ?? null },
    // A line that meets an allergy on the chart today is marked, also when the allergy was recorded after it.
    medications: { active: medications.filter((m) => ['active', 'on_hold'].includes(String(m.status))).map((m) => ({ ...m, allergy_warning: chartWarnings(String(m.name), allergies.filter((a) => a.status === 'active' && !a.no_known_allergies) as never, [])[0]?.text ?? null })), stopped: medications.filter((m) => m.status === 'stopped'), none: medications.some((m) => ['active', 'on_hold'].includes(String(m.status))) ? null : none },
    allergies: { list: allergies.filter((a) => a.status === 'active' && !a.no_known_allergies).sort((a, b) => worstFirst(ALLERGY_RANK, a.severity, b.severity)), noKnownAllergies: Boolean(nka), byHand: byHand(allergies.filter((a) => a.status === 'active') as never), reviewed: nka ? { by: (nka.reviewed_by ?? nka.created_by ?? null) as string | null, on: nka.reviewed_on ? toDay(nka.reviewed_on) : dayIn(ctx.agency.timezone, new Date(nka.created_at as string)) } : null, recorded: allergies.length > 0 },
    vitals: { latest: latest ? { ...latest, bmi_category: bmiCategory(latest.bmi as number | null, age) } : null, recent: vitals, ...readings }, sections,
    none: asked, immunizations, histories,
    transitions: transitions.map((t) => ({ ...t, follow_up: transitionFollowUp({ discharge_date: eventDay(t), follow_up_done_on: toDay(t.follow_up_done_on) }, today, settings.transitionFollowUpDays) })),
    labs: labs.filter((l) => !l.replaced_by_id),
    consents: consents.map((c) => ({ id: c.id, number: c.number, type: c.type, signed_on: c.signed_on, expires_on: c.expires_on, status: consentStatus(c as unknown as ConsentFacts, today, settings.consentReminderDays) })),
    screenings: responses.filter((r) => r.status !== 'draft').map((r) => ({ id: r.id, number: r.number, form_key: r.form_key, form_name: r.form_name, administered_on: r.administered_on, total_score: r.total_score, score_band: r.score_band, outcome: r.outcome, practice_mode: r.practice_mode })),
    flags: [...flags.values()].sort((a, b) => worstFirst(WARNING_RANK, a.severity, b.severity)),
    // Who put each safety warning there and on which day, read from the record's history.
    warnings: await whoWarned(ctx, member),
    icd10: await icd10Status(ctx),
  };
}

// Where a list is shortened on screen, the most serious is never what gets cut.
const WARNING_RANK = ['critical', 'high', 'moderate', 'low'];
function worstFirst(order: string[], a: unknown, b: unknown) { const at = (v: unknown) => { const i = order.indexOf(String(v)); return i < 0 ? order.length : i; }; return at(a) - at(b); }

// ----- Medication reconciliation -----

/** Starts a medication review with the member's current list, one line per medication, each waiting for a decision. */
export async function startReconciliation(ctx: Ctx, input: { memberId: string; transitionEventId?: string | null }) {
  assertCan(ctx, 'medication_reconciliation.create');
  const meds = await listRecords(ctx, 'medication', { filters: [{ field: 'member_id', op: 'eq', value: input.memberId }, { field: 'status', op: 'in', value: ['active', 'on_hold'] }], pageSize: 200 });
  const items: RecItem[] = visibleTo(ctx, meds.records).map((m) => ({ medication_id: m.id, name: String(m.name), dose: m.dose as string | null, route: m.route as string | null, frequency: m.frequency as string | null, prescriber: m.prescriber as string | null, action: null, note: null }));
  const record = await createRecord(ctx, 'medication_reconciliation', { member_id: input.memberId, transition_event_id: input.transitionEventId ?? null, items: await keptItems(ctx, input.memberId, items) });
  return { reconciliation: { ...record, items } };
}

/** Finishes the review: each decision is applied to the medication list, and anything that needs the prescriber becomes a task. */
export async function completeReconciliation(ctx: Ctx, id: string, input: { items: RecItem[]; sources?: string[]; discrepancies?: string | null; actions?: string | null; prescriberNotified?: boolean; memberHasList?: boolean }) {
  assertCan(ctx, 'medication_reconciliation.edit');
  const rec = await getRecord(ctx, 'medication_reconciliation', id);
  if (rec.completed_at) throw badRequest('This medication review is already completed.');
  const undecided = input.items.filter((i) => !['continue', 'change', 'stop', 'new', 'clarify'].includes(String(i.action)));
  if (undecided.length) throw badRequest(`Choose what happens with each medication (${undecided.map((i) => i.name).slice(0, 5).join(', ')}).`);
  const today = todayOf(ctx);
  const memberId = String(rec.member_id);
  await assertMedicationsAccepted(ctx, memberId, input.items.filter((i) => i.action === 'new').map((i) => i.name ?? ''));
  for (const item of input.items) {
    if (item.action === 'new') {
      if (!item.name?.trim()) throw badRequest('Enter the new medication’s name.');
      const created = await createRecord(ctx, 'medication', { member_id: memberId, name: item.name.trim(), dose: item.new_dose ?? item.dose ?? null, route: item.route ?? null, frequency: item.new_frequency ?? item.frequency ?? null, prescriber: item.prescriber ?? null, start_date: today, source: rec.transition_event_id ? 'discharge_summary' : 'member', last_verified_on: today, notes: item.note ?? null });
      item.medication_id = created.id;
    } else if (item.medication_id) {
      const patch: Row = { last_verified_on: today };
      if (item.action === 'stop') { patch.status = 'stopped'; patch.stop_date = today; patch.stop_reason = item.note ?? 'Stopped at medication review'; }
      if (item.action === 'change') { if (item.new_dose) patch.dose = item.new_dose; if (item.new_frequency) patch.frequency = item.new_frequency; }
      await updateRecord(ctx, 'medication', item.medication_id, patch, { reason: 'Medication review' });
    }
  }
  const clarify = input.items.filter((i) => i.action === 'clarify');
  if (clarify.length) {
    await createTask(ctx, { subject: 'Medication review: ask the prescriber about differences found', description: 'Open the medication review for the list of medications to ask about.', member_id: memberId, priority: 'high', type: 'call', source: 'Medication review', source_key: `med_rec:${id}:clarify` });
  }
  const signer = signerOf(ctx);
  const saved = await sysUpdate(ctx, 'medication_reconciliation', id, {
    items: await keptItems(ctx, memberId, input.items), sources: input.sources ?? rec.sources ?? [], discrepancies: input.discrepancies ?? rec.discrepancies ?? null, actions: input.actions ?? rec.actions ?? null,
    prescriber_notified: input.prescriberNotified ?? false, prescriber_notified_on: input.prescriberNotified ? today : null, member_has_list: input.memberHasList ?? false,
    completed_at: now().toISOString(), completed_by_name: `${signer.name}${signer.credentials ? `, ${signer.credentials}` : ''}`,
  });
  if (rec.transition_event_id) {
    await sysUpdate(ctx, 'transition_event', String(rec.transition_event_id), { medication_reconciliation_id: id });
    await closeTask(ctx, `transition:${rec.transition_event_id}:med_rec`);
    // Reviewed by clinical staff, it is also the licensed reconciliation after the discharge. Other staff only record it.
    const transition = await getRecord(ctx, 'transition_event', String(rec.transition_event_id), { system: true });
    if (!transition.licensed_med_review_on && eventDay(transition) && (await query<{ c: string | null }>(`select staff_classification as c from staff_account where agency_id = $1 and user_id = $2`, [ctx.agency.id, ctx.user.id]))[0]?.c === 'clinical') await sysUpdate(ctx, 'transition_event', transition.id, { licensed_med_review_on: today, licensed_med_review_by: `${signer.name}${signer.credentials ? `, ${signer.credentials}` : ''}` });
  }
  return { reconciliation: { ...saved, items: input.items }, needsPrescriber: clarify.length };
}

// ----- Transitions -----
const STAYS = ['ed_visit', 'hospital_admission', 'psychiatric_admission', 'snf', 'residential_treatment'];
export async function acknowledgeTransition(ctx: Ctx, id: string) {
  assertCan(ctx, 'transition_event.edit');
  const event = await getRecord(ctx, 'transition_event', id);
  if (event.acknowledged_at) return { event };
  return { event: await sysUpdate(ctx, 'transition_event', id, { acknowledged_at: now().toISOString(), acknowledged_by: ctx.user.id }) };
}

export async function transitionWorklist(ctx: Ctx, options: { mine?: boolean; days?: number } = {}) {
  assertCan(ctx, 'transition_event.view');
  const today = todayOf(ctx);
  const settings = settingsOf(ctx);
  const params: unknown[] = [ctx.agency.id, options.days ?? 90, today];
  const mine = options.mine ? `and (t.owner_user_id = $${params.push(ctx.user.id)} or t.backup_user_id = $${params.length})` : '';
  const allowed = `(t.owner_user_id = $${params.push(ctx.user.id)} or t.backup_user_id = $${params.length} or ${openSql(ctx, 'transition_event', 't.id', (v) => `$${params.push(v)}`)})`;
  const rows = await query<Row>(
    `select t.id, t.number, t.type, t.facility, t.admit_date, t.discharge_date, t.follow_up_due, t.follow_up_done_on, t.acknowledged_at, t.readmission, t.owner_user_id, u.name as owner_name,
            t.medication_reconciliation_id, t.member_id, m.first_name, m.last_name, t.episode_id, coalesce(t.status, 'open') as status, t.care_path, t.screened_on, t.pcp_visit_on, t.visit_due, t.visit_moved_to_id, t.closed_on, t.licensed_med_review_on
       from o_transition_event t join o_member m on m.id = t.member_id left join "user" u on u.id = t.owner_user_id
      where t.agency_id = $1 and t.deleted_at is null and (coalesce(t.status, 'open') = 'open' or t.closed_on >= ($3::date - $2::int)) ${mine} and ${allowed}
      order by t.discharge_date desc nulls first, t.admit_date desc limit 500`, params);
  const events = rows.map((r) => ({ ...r, qualifies: qualifies(r), clocks: r.status === 'closed' ? [] : clocksOf(r, today, settings.transitionFollowUpDays, r.visit_moved_to_id ? 'a later transition' : null), follow_up: transitionFollowUp({ discharge_date: eventDay(r), follow_up_done_on: toDay(r.follow_up_done_on) }, today, settings.transitionFollowUpDays) }) as Row & { qualifies: boolean; clocks: Clock[]; follow_up: ReturnType<typeof transitionFollowUp> });
  const open = events.filter((e) => e.status !== 'closed'); const late = (e: (typeof events)[number]) => e.clocks.some((c) => c.state === 'late' && c.key !== 'support');
  return {
    followUpDays: settings.transitionFollowUpDays, events,
    counts: { open: open.length, stillAdmitted: open.filter((e) => !eventDay(e)).length, toScreen: open.filter((e) => e.qualifies && !e.screened_on).length, overdue: open.filter(late).length, notAcknowledged: open.filter((e) => !e.acknowledged_at).length },
  };
}
