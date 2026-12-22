// Health record basics: chart summary, ICD-10 lookup and import, medication reconciliation,
// hospital stays and the follow-up after them, and the e-prescribing connection (not connected).
import { count } from '../../lib/words.js';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { assertCan } from '../../lib/context.js';
import { badRequest, HttpError } from '../../lib/errors.js';
import { createRecord, getRecord, listRecords, onRecordEvent, updateRecord } from '../../platform/engine.js';
import { closeTask, createTask, logEvent, settingsOf, signerOf, sysUpdate, todayOf, visibleTo } from './common.js';
import { icd10Release, icd10Seed, parseIcd10OrderFile } from './icd10-seed.js';
import './transitions.js';
import { ageOn, bmiCategory, consentStatus, toDay, transitionFollowUp, type ConsentFacts } from './rules.js';

type Row = Record<string, unknown>;

// ----- ICD-10 -----
let icdTable: Promise<void> | null = null;
/** Imported codes are kept per agency in a plain reference table (not a record type: it holds tens of thousands of rows). */
const ensureIcdTable = () => (icdTable ??= query(`create table if not exists ref_icd10 (
  agency_id uuid not null references agency(id) on delete cascade, code text not null, description text not null, short_description text,
  billable boolean not null default true, release text, imported_at timestamptz not null default now(), primary key (agency_id, code))`).then(() => undefined));

export async function icd10Status(ctx: Ctx) {
  await ensureIcdTable();
  const rows = await query<{ count: number; release: string | null; imported_at: string | null }>(`select count(*)::int as count, max(release) as release, max(imported_at) as imported_at from ref_icd10 where agency_id = $1`, [ctx.agency.id]);
  const imported = rows[0]?.count ?? 0;
  return {
    fullSetLoaded: imported > 0, importedCodes: imported, release: imported ? rows[0]!.release : icd10Release, importedAt: rows[0]?.imported_at ?? null, starterCodes: icd10Seed.length,
    message: imported ? `The agency’s ICD-10-CM code set is loaded (${count(imported.toLocaleString('en-US'), 'code')}).` : 'ICD-10-CM codes come from the National Library of Medicine search.',
  };
}

/**
 * The National Library of Medicine's public ICD-10-CM search (Clinical Table Search Service), which holds the whole
 * current code set. Only the words typed in the diagnosis box are sent: no member, agency or user. Null when it cannot be reached.
 */
async function searchNlm(term: string, limit: number): Promise<Array<{ code: string; description: string; billable: boolean }> | null> {
  if (process.env.NODE_ENV === 'test' || process.env.ICD10_ONLINE === 'false') return null;
  try {
    const url = `https://clinicaltables.nlm.nih.gov/api/icd10cm/v3/search?sf=code,name&df=code,name&maxList=${Math.min(limit, 100)}&terms=${encodeURIComponent(term.slice(0, 80))}`;
    const response = await fetch(url, { signal: AbortSignal.timeout(4000) });
    if (!response.ok) return null;
    const body = await response.json() as [number, string[], unknown, Array<[string, string]>];
    return Array.isArray(body?.[3]) ? body[3].filter((r) => Array.isArray(r) && r.length > 1).map(([code, description]) => ({ code: String(code), description: String(description), billable: true })) : null;
  } catch { return null; }
}

export async function searchIcd10(ctx: Ctx, q: string, limit = 25) {
  await ensureIcdTable();
  const term = q.trim();
  if (term.length < 2) return { results: [], source: 'none' };
  const like = `%${term.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  const rows = await query<Row>(
    `select code, description, billable from ref_icd10 where agency_id = $1 and (code ilike $2 or replace(code, '.', '') ilike $2 or description ilike $3) order by (code ilike $2) desc, billable desc, code limit $4`,
    [ctx.agency.id, `${term.replace(/[\\%_]/g, '')}%`, like, Math.min(limit, 100)],
  );
  if (rows.length) return { results: rows, source: 'imported' };
  const live = await searchNlm(term, limit);
  if (live) return { results: live, source: 'nlm' };
  const lower = term.toLowerCase(); const compact = lower.replace('.', '');
  const results = icd10Seed.filter(([code, description]) => code.toLowerCase().replace('.', '').startsWith(compact) || description.toLowerCase().includes(lower)).slice(0, limit).map(([code, description]) => ({ code, description, billable: true }));
  return { results, source: 'starter' };
}

/** Looks a code up. `known: null` means the full code set is not loaded, so the code could not be checked. */
export async function checkIcd10(ctx: Ctx, code: string): Promise<{ code: string; known: boolean | null; billable: boolean | null; description: string | null }> {
  await ensureIcdTable();
  const normal = code.trim().toUpperCase();
  const rows = await query<{ description: string; billable: boolean }>(`select description, billable from ref_icd10 where agency_id = $1 and code = $2`, [ctx.agency.id, normal]);
  if (rows[0]) return { code: normal, known: true, billable: rows[0].billable, description: rows[0].description };
  const seed = icd10Seed.find(([c]) => c === normal);
  if (seed) return { code: normal, known: true, billable: true, description: seed[1] };
  const online = (await searchNlm(normal, 20))?.find((r) => r.code.toUpperCase() === normal);
  if (online) return { code: normal, known: true, billable: true, description: online.description };
  const loaded = await query(`select 1 from ref_icd10 where agency_id = $1 limit 1`, [ctx.agency.id]);
  return { code: normal, known: loaded.length ? false : null, billable: null, description: null };
}

/** Replaces the agency's code set with the contents of a CMS ICD-10-CM order file. */
export async function importIcd10(ctx: Ctx, text: string, release: string) {
  assertCan(ctx, 'data.import');
  assertCan(ctx, 'setup.customize');
  await ensureIcdTable();
  const { rows, skipped } = parseIcd10OrderFile(text);
  if (rows.length < 1000) throw badRequest(`This does not look like the CMS ICD-10-CM order file (${count(rows.length, 'code')} were read). Use the file named icd10cm_order_<year>.txt from the CMS code-set download.`);
  const at = now();
  await query(`delete from ref_icd10 where agency_id = $1`, [ctx.agency.id]);
  for (let i = 0; i < rows.length; i += 5000) {
    const batch = rows.slice(i, i + 5000);
    await query(
      `insert into ref_icd10 (agency_id, code, description, short_description, billable, release, imported_at)
       select $1, c, d, s, b, $6, $7 from unnest($2::text[], $3::text[], $4::text[], $5::boolean[]) as t(c, d, s, b) on conflict (agency_id, code) do update set description = excluded.description, short_description = excluded.short_description, billable = excluded.billable, release = excluded.release, imported_at = excluded.imported_at`,
      [ctx.agency.id, batch.map((r) => r.code), batch.map((r) => r.description), batch.map((r) => r.short_description), batch.map((r) => r.billable), release.slice(0, 40), at],
    );
  }
  await logEvent(ctx, 'diagnosis', { id: ctx.agency.id }, 'import', `Imported ICD-10-CM ${release}: ${count(rows.length, 'code')}`);
  return { imported: rows.length, billable: rows.filter((r) => r.billable).length, skipped, release };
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
    list('vital_sign', { field: 'taken_at', dir: 'desc' }, 10), list('immunization', { field: 'given_on', dir: 'desc' }), list('transition_event', { field: 'admit_date', dir: 'desc' }, 20),
    list('lab_result', { field: 'collected_on', dir: 'desc' }, 20), list('consent', { field: 'signed_on', dir: 'desc' }), list('form_response', { field: 'administered_on', dir: 'desc' }, 30), list('health_history', { field: 'happened_on', dir: 'desc' }),
  ]);
  const dob = toDay(member.date_of_birth);
  const age = dob ? ageOn(dob, today) : null;
  const latest = vitals[0] ?? null;
  const flags = new Map<string, { flag: string; from: string; on: unknown }>();
  for (const r of responses) if (r.status !== 'draft' && !r.practice_mode) for (const flag of (r.flags ?? []) as string[]) if (!flags.has(flag)) flags.set(flag, { flag, from: String(r.form_name), on: r.administered_on });
  return {
    member: { id: member.id, name: member._name, date_of_birth: member.date_of_birth, age },
    problems: { active: diagnoses.filter((d) => d.status === 'active'), resolved: diagnoses.filter((d) => d.status !== 'active'), primary: diagnoses.find((d) => d.is_primary && d.status === 'active') ?? null },
    medications: { active: medications.filter((m) => ['active', 'on_hold'].includes(String(m.status))), stopped: medications.filter((m) => m.status === 'stopped') },
    allergies: { list: allergies.filter((a) => a.status === 'active' && !a.no_known_allergies), noKnownAllergies: allergies.some((a) => a.no_known_allergies && a.status === 'active'), recorded: allergies.length > 0 },
    vitals: { latest: latest ? { ...latest, bmi_category: bmiCategory(latest.bmi as number | null, age) } : null, recent: vitals },
    immunizations, histories,
    transitions: transitions.map((t) => ({ ...t, follow_up: transitionFollowUp({ discharge_date: eventDay(t), follow_up_done_on: toDay(t.follow_up_done_on) }, today, settings.transitionFollowUpDays) })),
    labs: labs.filter((l) => !l.replaced_by_id),
    consents: consents.map((c) => ({ id: c.id, number: c.number, type: c.type, signed_on: c.signed_on, expires_on: c.expires_on, status: consentStatus(c as unknown as ConsentFacts, today, settings.consentReminderDays) })),
    screenings: responses.filter((r) => r.status !== 'draft').map((r) => ({ id: r.id, number: r.number, form_key: r.form_key, form_name: r.form_name, administered_on: r.administered_on, total_score: r.total_score, score_band: r.score_band, outcome: r.outcome, practice_mode: r.practice_mode })),
    flags: [...flags.values()],
    icd10: await icd10Status(ctx),
  };
}

// ----- Medication reconciliation -----
interface RecItem { medication_id?: string | null; name: string; dose?: string | null; route?: string | null; frequency?: string | null; prescriber?: string | null; action?: string | null; note?: string | null; new_dose?: string | null; new_frequency?: string | null }

/** Starts a medication review with the member's current list, one line per medication, each waiting for a decision. */
export async function startReconciliation(ctx: Ctx, input: { memberId: string; transitionEventId?: string | null }) {
  assertCan(ctx, 'medication_reconciliation.create');
  const meds = await listRecords(ctx, 'medication', { filters: [{ field: 'member_id', op: 'eq', value: input.memberId }, { field: 'status', op: 'in', value: ['active', 'on_hold'] }], pageSize: 200 });
  const items: RecItem[] = visibleTo(ctx, meds.records).map((m) => ({ medication_id: m.id, name: String(m.name), dose: m.dose as string | null, route: m.route as string | null, frequency: m.frequency as string | null, prescriber: m.prescriber as string | null, action: null, note: null }));
  const record = await createRecord(ctx, 'medication_reconciliation', { member_id: input.memberId, transition_event_id: input.transitionEventId ?? null, items });
  return { reconciliation: record };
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
  for (const item of input.items) {
    if (item.action === 'new') {
      if (!item.name?.trim()) throw badRequest('Name the new medication.');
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
    items: input.items, sources: input.sources ?? rec.sources ?? [], discrepancies: input.discrepancies ?? rec.discrepancies ?? null, actions: input.actions ?? rec.actions ?? null,
    prescriber_notified: input.prescriberNotified ?? false, prescriber_notified_on: input.prescriberNotified ? today : null, member_has_list: input.memberHasList ?? false,
    completed_at: now().toISOString(), completed_by_name: `${signer.name}${signer.credentials ? `, ${signer.credentials}` : ''}`,
  });
  if (rec.transition_event_id) {
    await sysUpdate(ctx, 'transition_event', String(rec.transition_event_id), { medication_reconciliation_id: id });
    await closeTask(ctx, `transition:${rec.transition_event_id}:med_rec`);
  }
  return { reconciliation: saved, needsPrescriber: clarify.length };
}

// ----- Transitions -----
const STAYS = ['ed_visit', 'hospital_admission', 'psychiatric_admission', 'snf', 'residential_treatment'];
/** The day the follow-up counts from: the discharge for a stay, the day it happened for any other transition. */
const eventDay = (t: Record<string, unknown>): string | null => toDay(t.discharge_date) ?? (STAYS.includes(String(t.type)) ? null : toDay(t.admit_date));
/** Follow-up tasks after a discharge are created whichever screen or import recorded the event. */
onRecordEvent(async (event) => {
  if (event.object !== 'transition_event' || event.type === 'deleted') return;
  const record = event.record; const ctx = event.ctx;
  const discharge = toDay(record.discharge_date);
  const newlyDischarged = discharge && (event.type === 'created' || 'discharge_date' in event.changes);
  if (!newlyDischarged) return;
  const owner = (record.owner_user_id as string | null) ?? ctx.user.id;
  const base = { member_id: String(record.member_id), episode_id: (record.episode_id as string | null) ?? null, assignee_id: owner, source: 'Transition of care' };
  if (!record.follow_up_done_on) {
    await createTask(ctx, { ...base, subject: 'Follow up with the member after discharge', due_date: toDay(record.follow_up_due) ?? discharge, priority: 'high', type: 'follow_up', description: `Event ${record.number}. Contact the member, review the discharge instructions and confirm the next appointment.`, source_key: `transition:${record.id}:follow_up` });
  }
  if (!record.medication_reconciliation_id && ['hospital_admission', 'psychiatric_admission', 'snf', 'ed_visit', 'residential_treatment'].includes(String(record.type))) {
    await createTask(ctx, { ...base, subject: 'Review the member’s medications after discharge', due_date: toDay(record.follow_up_due) ?? discharge, priority: 'high', type: 'to_do', description: `Event ${record.number}. Compare the discharge medication list with what the member is taking.`, source_key: `transition:${record.id}:med_rec` });
  }
});

export async function acknowledgeTransition(ctx: Ctx, id: string) {
  assertCan(ctx, 'transition_event.edit');
  const event = await getRecord(ctx, 'transition_event', id);
  if (event.acknowledged_at) return { event };
  return { event: await sysUpdate(ctx, 'transition_event', id, { acknowledged_at: now().toISOString(), acknowledged_by: ctx.user.id }) };
}

export async function recordTransitionFollowUp(ctx: Ctx, id: string, input: { doneOn?: string; how?: string | null; noteId?: string | null; pcpVisitOn?: string | null }) {
  assertCan(ctx, 'transition_event.edit');
  const event = await getRecord(ctx, 'transition_event', id);
  if (!eventDay(event)) throw badRequest('Enter the discharge date first.');
  const doneOn = input.doneOn ?? todayOf(ctx);
  if (doneOn > todayOf(ctx)) throw badRequest('The follow-up date cannot be in the future.');
  const saved = await updateRecord(ctx, 'transition_event', id, { follow_up_done_on: doneOn, follow_up_how: input.how ?? null, follow_up_note_id: input.noteId ?? null, ...(input.pcpVisitOn ? { pcp_visit_on: input.pcpVisitOn } : {}) });
  await closeTask(ctx, `transition:${id}:follow_up`);
  const settings = settingsOf(ctx);
  return { event: saved, follow_up: transitionFollowUp({ discharge_date: eventDay(saved), follow_up_done_on: toDay(saved.follow_up_done_on) }, todayOf(ctx), settings.transitionFollowUpDays) };
}

export async function transitionWorklist(ctx: Ctx, options: { mine?: boolean; days?: number } = {}) {
  assertCan(ctx, 'transition_event.view');
  const today = todayOf(ctx);
  const settings = settingsOf(ctx);
  const params: unknown[] = [ctx.agency.id, options.days ?? 90, today];
  const mine = options.mine ? `and (t.owner_user_id = $${params.push(ctx.user.id)} or t.backup_user_id = $${params.length})` : '';
  const rows = await query<Row>(
    `select t.id, t.number, t.type, t.facility, t.admit_date, t.discharge_date, t.follow_up_due, t.follow_up_done_on, t.acknowledged_at, t.readmission, t.owner_user_id, u.name as owner_name,
            t.medication_reconciliation_id, t.member_id, m.first_name, m.last_name, t.episode_id
       from o_transition_event t join o_member m on m.id = t.member_id left join "user" u on u.id = t.owner_user_id
      where t.agency_id = $1 and t.deleted_at is null and (t.follow_up_done_on is null or t.discharge_date is null or t.discharge_date >= ($3::date - $2::int)) ${mine}
      order by t.discharge_date desc nulls first, t.admit_date desc limit 500`, params);
  const events = rows.map((r): Row & { follow_up: ReturnType<typeof transitionFollowUp> } => ({ ...r, follow_up: transitionFollowUp({ discharge_date: eventDay(r), follow_up_done_on: toDay(r.follow_up_done_on) }, today, settings.transitionFollowUpDays) }));
  const count = (status: string) => events.filter((e) => e.follow_up.status === status).length;
  return {
    followUpDays: settings.transitionFollowUpDays, events,
    counts: { stillAdmitted: count('not_discharged'), due: count('due'), overdue: count('overdue'), doneInTime: count('done_in_time'), doneLate: count('done_late'), notAcknowledged: events.filter((e) => !e.acknowledged_at).length },
  };
}

// ----- E-prescribing: an interface only. Nothing here sends, changes or cancels a prescription. -----
export interface ErxAdapter {
  key: string; name: string;
  status(ctx: Ctx): Promise<{ connected: boolean; message: string }>;
  /** Opens the prescriber's e-prescribing screen for a member (single sign-on). */
  launchUrl(ctx: Ctx, memberId: string): Promise<string>;
  /** Reads the member's medication history from the e-prescribing network. */
  medicationHistory(ctx: Ctx, memberId: string): Promise<never>;
}
const notConnected = () => new HttpError(501, 'not_connected', 'E-prescribing is not connected. SupportSync does not send prescriptions. The medication list here is a record of what the member takes.');
export const doseSpotAdapter: ErxAdapter = {
  key: 'dosespot', name: 'DoseSpot',
  status: async () => ({ connected: false, message: 'Not connected. A DoseSpot account, clinic keys and prescriber identity proofing are needed before prescriptions can be sent. Nothing is sent from SupportSync today.' }),
  launchUrl: async () => { throw notConnected(); },
  medicationHistory: async () => { throw notConnected(); },
};
export async function erxStatus(ctx: Ctx) {
  const status = await doseSpotAdapter.status(ctx);
  return { provider: doseSpotAdapter.name, ...status, capabilities: { sendPrescriptions: false, medicationHistory: false, controlledSubstances: false } };
}
