// What the appointment decided about payment reaches the charge its note makes: self-pay, the copay and the referring provider.
import { openTags } from '../../db/scope.js';
import { query } from '../../db/client.js';
import type { AgencyRow, Ctx } from '../../lib/context.js';
import { HttpError, badRequest, conflict, forbidden } from '../../lib/errors.js';
import { evidenceMissing, missedFee, visitOfNote } from '../scheduling/visit-rules.js';
import { loadEventRow } from '../scheduling/events.js';
import { systemCtxFor } from '../workflow/store.js';
import { billingSettings, create, get, isoDate, logBilling, n, today, update } from './store.js';
import { dayIn } from '../../lib/agency-date.js';

/** Who decides open billing questions: the follow-up owner in Billing setup, else a billing specialist, else an administrator. */
export async function billingOwner(ctx: Ctx): Promise<string | null> {
  const set = (billingSettings(ctx).followUpOwnerId as string | null) ?? null;
  if (set) return set;
  const [found] = await query<{ user_id: string }>(`select m.user_id from membership m join role r on r.id = m.role_id where m.agency_id = $1 and m.status = 'active' and r.key in ('billing_specialist', 'agency_admin') order by (r.key = 'billing_specialist') desc, m.created_at limit 1`, [ctx.agency.id]);
  return found?.user_id ?? null;
}

/** Run once, when a note's charge is made. What cannot be done is a task for billing, never dropped. */
export async function applyVisit(ctx: Ctx, noteId: string, lineId: string): Promise<void> {
  const visit = await visitOfNote(ctx.agency.id, noteId);
  if (!visit) return;
  const { event } = visit; const sys = systemCtxFor(ctx.agency);
  await update(ctx, 'service_line', lineId, { calendar_event_id: event.id, ...(event.referring_provider_id ? { referring_provider_id: event.referring_provider_id } : {}) });
  if (visit.entry || !(event.self_pay || n(event.copay) > 0)) return;
  const { markSelfPay, setCopay } = await import('./member-billing.js');
  try {
    if (event.self_pay) await markSelfPay(sys, lineId, { financialClass: 'self_pay', reason: 'Booked as a self-pay visit' });
    else await setCopay(sys, lineId, n(event.copay));
  } catch (error) {
    if (!(error instanceof HttpError)) throw error;
    const line = await get(sys, 'service_line', lineId);
    const { createTask } = await import('../clinical/common.js');
    await createTask(sys, { subject: `Decide who pays for charge ${line.number}`, description: `The visit was booked as ${event.self_pay ? 'self-pay' : `having a copay of $${n(event.copay).toFixed(2)}`}, and the charge could not follow it: ${error.message}`, assignee_id: await billingOwner(ctx), due_date: today(ctx), member_id: String(line.member_id), source: 'Billing', source_key: `visit_payment:${lineId}:decide` });
    await logBilling(ctx, `Charge ${line.number}: ${error.message}`, 'service_line', lineId);
  }
}

/** Charges of these notes, looked at again after a signature or identity check was recorded or removed. */
export async function recheckNotes(agency: AgencyRow, noteIds: string[]): Promise<void> {
  if (!noteIds.length) return;
  const lines = await query<{ id: string }>(`select id from o_service_line where agency_id = $1 and deleted_at is null and note_id = any($2::uuid[]) and claim_id is null and status in ('ready', 'held', 'encounter_only')`, [agency.id, noteIds]);
  const { recheckLine } = await import('./lines.js');
  for (const l of lines) await recheckLine(systemCtxFor(agency), l.id);
}

export { evidenceMissing };

/** Charges the agency's own fee for a missed visit to a member who can be billed. A person decides it each time. */
export async function chargeMissedVisit(ctx: Ctx, eventId: string) {
  if (!ctx.can('billing.post')) throw forbidden('Your role does not allow you to bill members.');
  const event = await openTags('billing', () => loadEventRow(ctx.agency.id, eventId));
  if (!event || !event.member_id) throw badRequest('Choose a missed appointment with a member.');
  const fee = await missedFee(ctx, event);
  if (!fee) throw conflict('No fee can be charged for this appointment.');
  const date = dayIn(ctx.agency.timezone, event.start_at);
  // Everything the member-billing rules check (Medi-Cal, Medicare notice, the agency's switch) is checked again by markSelfPay.
  const line = await create(ctx, 'service_line', { member_id: event.member_id, episode_id: event.episode_id, program_id: event.program_id, service_date: date, units: 1, charge: fee.amount, status: 'held', hold_detail: 'Being checked.', charge_label: event.status === 'no_show' ? 'Missed appointment fee' : 'Late cancellation fee', calendar_event_id: event.id, paid: 0, adjusted: 0, owner_id: null });
  const { markSelfPay } = await import('./member-billing.js');
  try { return { charge: await markSelfPay(ctx, line.id, { financialClass: 'self_pay', amount: fee.amount, reason: String(line.charge_label) }), date: isoDate(line.service_date) }; }
  catch (error) { await update(ctx, 'service_line', line.id, { status: 'non_billable', non_billable_reason: error instanceof HttpError ? error.message.slice(0, 250) : 'The fee could not be charged.' }); throw error; }
}
