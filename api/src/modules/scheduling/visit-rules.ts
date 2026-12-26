// What an appointment needs and what follows from it: papers still outstanding, who pays, missed-visit follow-up, and the
// link from a visit to its charge. The agency's own amounts and limits come from Scheduling rules; none is assumed.
import { openTags } from '../../db/scope.js';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { AgencyRow, Ctx } from '../../lib/context.js';
import { dayIn } from '../../lib/agency-date.js';
import { count } from '../../lib/words.js';
import { fieldError } from '../../platform/actions.js';
import { picklistOptions } from '../../platform/engine.js';
import { schedulingSettings } from './access.js';
import type { RosterEntry } from './event-rules.js';
import { TABLE, type EventRow } from './events.js';

type Row = Record<string, any>;
const day = (agency: AgencyRow, at: Date) => dayIn(agency.timezone, at);

// ---------- Who pays ----------

/** Self-pay and a copay are refused at booking for anyone who cannot be billed, so nobody is told an amount that will never be due. */
export async function assertVisitBilling(ctx: Ctx, row: Row): Promise<void> {
  if (row.kind !== 'appointment' || !row.member_id) return;
  const payers = [row.payer_id, row.payer_2_id, row.payer_3_id].filter(Boolean);
  if (new Set(payers).size !== payers.length) throw fieldError(row.payer_3_id && row.payer_3_id !== row.payer_2_id && row.payer_3_id !== row.payer_id ? 'payer_2_id' : row.payer_3_id ? 'payer_3_id' : 'payer_2_id', 'Each payer can be listed once.');
  if (!row.self_pay && !(Number(row.copay ?? 0) > 0)) return;
  const field = row.self_pay ? 'self_pay' : 'copay';
  if (row.self_pay && Number(row.copay ?? 0) > 0) throw fieldError('copay', 'A self-pay visit is billed to the member in full, so it has no copay.');
  const { whyNotMemberBillable } = await import('../billing/member-billing.js');
  const start = row.start_at instanceof Date ? row.start_at : new Date(String(row.start_at));
  for (const payerId of row.self_pay && !payers.length ? [null] : payers.length ? payers : [null]) {
    const why = await whyNotMemberBillable(ctx, { memberId: String(row.member_id), date: day(ctx.agency, start), payerId, programId: row.program_id ?? null, line: { service_code: row.service_code, modifier_1: null, episode_id: row.episode_id }, ...(row.self_pay && !payerId ? { financialClass: 'self_pay' as const } : {}) });
    if (why) throw fieldError(field, why.message);
  }
}

/** The member's payers on a day, in the order of their rank. */
export async function payersOn(ctx: Ctx, memberId: string, on: string): Promise<string[]> {
  const found = await query<{ payer_id: string }>(
    `select c.payer_id from o_coverage c where c.agency_id = $1 and c.member_id = $2 and c.deleted_at is null and coalesce(c.status, 'active') = 'active' and c.payer_id is not null
        and (c.effective_date is null or c.effective_date <= $3::date) and (c.end_date is null or c.end_date >= $3::date) order by c.rank nulls last, c.created_at`, [ctx.agency.id, memberId, on]);
  return [...new Set(found.map((f) => f.payer_id))].slice(0, 3);
}

/** The appointment a note was written from, with the person's own roster line in a group. */
export async function visitOfNote(agencyId: string, noteId: string): Promise<{ event: EventRow; entry: RosterEntry | null } | null> {
  const [event] = await openTags('billing', () => query<EventRow>(`select * from ${TABLE} where agency_id = $1 and deleted_at is null and (note_id = $2 or roster @> $3::jsonb or id::text = (select appointment_id from o_note where id = $2 and agency_id = $1)) order by (note_id = $2) desc nulls last limit 1`, [agencyId, noteId, JSON.stringify([{ note_id: noteId }])]));
  return event ? { event, entry: (event.roster ?? []).find((e) => e.note_id === noteId) ?? null } : null;
}

export const ABSENT = ['absent', 'no_show', 'excused'];
export const cameToSession = (e: Pick<RosterEntry, 'status' | 'attendance'>) => e.status === 'enrolled' && Boolean(e.attendance) && !ABSENT.includes(String(e.attendance));

/** Why a group participant's charge waits: the agency asks for a signature or an identity check, and this person has neither. */
export async function evidenceMissing(agency: AgencyRow, noteId: string | null | undefined): Promise<string | null> {
  if (!noteId || !schedulingSettings(agency).participation_evidence_required) return null;
  const visit = await visitOfNote(agency.id, noteId);
  if (!visit?.entry || !cameToSession(visit.entry) || visit.entry.evidence) return null;
  return `The group session on ${day(agency, visit.event.start_at)} has no signature or identity check for this member.`;
}

// ---------- What is outstanding ----------

export interface Need { kind: 'consent' | 'form' | 'evidence'; key: string; label: string; done: boolean; to: string | null }

/** The consents and forms an appointment type asks for, and whether each is on file for this member. */
export async function visitNeeds(ctx: Ctx, row: EventRow, memberId: string): Promise<Need[]> {
  const [type] = row.appointment_type_id ? await query<{ required_consents: string[] | null; required_forms: string[] | null }>(`select required_consents, required_forms from o_appointment_type where agency_id = $1 and id = $2`, [ctx.agency.id, row.appointment_type_id]) : [];
  const out: Need[] = [];
  const consents = [...new Set([...(type?.required_consents ?? []), ...(row.location_type === 'telehealth' ? ['telehealth_video'] : row.location_type === 'phone' ? ['telehealth_audio'] : [])])];
  if (consents.length && ctx.can('consent.view')) {
    const { consentInForce } = await import('../clinical/consents.js');
    const names = await picklistOptions(ctx.agency.id, 'consent_type');
    for (const key of consents) out.push({ kind: 'consent', key, label: names.find((o) => o.value === key)?.label ?? key, done: Boolean(await consentInForce(ctx.agency.id, memberId, key, day(ctx.agency, now()))), to: `/o/member/${memberId}?tab=consents` });
  }
  const forms = Array.isArray(type?.required_forms) ? type!.required_forms : [];
  if (forms.length && ctx.can('form_response.view')) {
    const found = await query<{ id: string; name: string; response_id: string | null }>(
      `select f.id, f.name, (select r.id from o_form_response r where r.agency_id = $1 and r.form_id = f.id and r.member_id = $3 and r.deleted_at is null and r.status in ('completed', 'signed', 'amended') order by r.completed_at desc nulls last limit 1) as response_id
         from o_form_definition f where f.agency_id = $1 and f.id = any($2::uuid[]) and f.deleted_at is null order by f.name`, [ctx.agency.id, forms, memberId]);
    for (const f of found) out.push({ kind: 'form', key: f.id, label: f.name, done: Boolean(f.response_id), to: f.response_id ? `/forms/responses/${f.response_id}` : null });
  }
  return out;
}

// ---------- Missed visits ----------

/** Missed visits and late cancellations in the agency's own window; null when the agency has set no window. */
export async function missedVisits(agency: AgencyRow, memberId: string): Promise<{ missed: number; days: number; limit: number; reached: boolean } | null> {
  const { missed_alert_count: limit, missed_alert_days: days } = schedulingSettings(agency);
  if (!limit || !days) return null;
  const [row] = await query<{ missed: number }>(`select count(*)::int as missed from ${TABLE} where agency_id = $1 and deleted_at is null and kind = 'appointment' and member_id = $2 and (status = 'no_show' or (status = 'cancelled_by_member' and late_cancel is true)) and start_at > $3 and start_at <= $4`,
    [agency.id, memberId, new Date(now().getTime() - days * 86_400_000), now()]);
  return { missed: row!.missed, days, limit, reached: row!.missed >= limit };
}

/** After a no-show or late cancellation: one open task when the agency's limit is reached, and whether a fee may be charged. */
export async function afterMissedVisit(ctx: Ctx, row: EventRow, what: 'no_show' | 'late_cancel'): Promise<Record<string, unknown>> {
  if (!row.member_id) return {};
  const out: Record<string, unknown> = {};
  const missed = await missedVisits(ctx.agency, row.member_id);
  if (missed?.reached) {
    const { createTask } = await import('../clinical/common.js');
    const [m] = await query<{ care_manager_id: string | null }>(`select care_manager_id from o_member where agency_id = $1 and id = $2`, [ctx.agency.id, row.member_id]);
    const task = await createTask(ctx, { subject: 'Review repeated missed appointments', description: `${count(missed.missed, 'missed or late-canceled appointment')} in the last ${missed.days} days. Contact the member about barriers to attending.`, assignee_id: m?.care_manager_id ?? row.staff_id ?? ctx.user.id,
      due_date: day(ctx.agency, now()), member_id: row.member_id, episode_id: row.episode_id, priority: 'high', source: 'Calendar', source_key: `missed_visits:${row.member_id}:review` });
    out.missed_alert = { ...missed, task_id: task.id };
  }
  const fee = await missedFee(ctx, row, what);
  if (fee) out.missed_fee = fee;
  return out;
}

/** The fee that may be charged for this missed visit. None when the agency set none, or the member cannot be billed. */
export async function missedFee(ctx: Ctx, row: EventRow, what?: 'no_show' | 'late_cancel'): Promise<{ amount: number } | null> {
  const kind = what ?? (row.status === 'no_show' ? 'no_show' : row.late_cancel === true && row.status === 'cancelled_by_member' ? 'late_cancel' : null);
  const settings = schedulingSettings(ctx.agency);
  const amount = kind === 'no_show' ? settings.no_show_fee : kind === 'late_cancel' ? settings.late_cancel_fee : null;
  if (!amount || !row.member_id || !ctx.can('billing.post')) return null;
  const { whyNotMemberBillable } = await import('../billing/member-billing.js');
  if (await whyNotMemberBillable(ctx, { memberId: row.member_id, date: day(ctx.agency, row.start_at), payerId: (row.payer_id as string) ?? null, programId: row.program_id, financialClass: 'self_pay', line: { episode_id: row.episode_id } })) return null;
  const [charged] = await query(`select 1 from o_service_line where agency_id = $1 and deleted_at is null and calendar_event_id = $2 and voided_at is null limit 1`, [ctx.agency.id, row.id]);
  return charged ? null : { amount };
}

/** What a visit is called in a title, from where its appointment takes place: never from the note type, which the author can change. */
export type VisitKind = 'home visit' | 'phone visit' | 'video visit' | 'office visit' | 'visit';
const VISIT_KIND: Record<string, VisitKind> = { member_home: 'home visit', phone: 'phone visit', telehealth: 'video visit', video: 'video visit', site: 'office visit' };
export const visitKind = (locationType: unknown): VisitKind => VISIT_KIND[String(locationType ?? '')] ?? 'visit';
