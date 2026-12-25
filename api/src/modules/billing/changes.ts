// Billing setup change requests (BILL-002, BILL-018, BILL-275, BILL-278): a change to a rate, contract terms, the
// billing provider or a payer's route is staged with a source document and an effective date, shows the unbilled
// charges it would affect, and applies only when a second person approves it. A rate change applies by date of service:
// the old rate ends the day before and a new one starts, so charges already submitted keep the price they went out with.
import { z } from 'zod';
import { atOnce, query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import { assertCan, type Ctx } from '../../lib/context.js';
import { badRequest, fieldError, forbidden, needs } from '../../lib/errors.js';
import { usDay } from '../../lib/words.js';
import { PROTECTED, protectedChanges } from '../../objects/setup-guard.js';
import { createRecord, getRecord, updateRecord } from '../../platform/engine.js';
import type { RecordRow } from '../../platform/types.js';
import { defineAction } from './access.js';
import { needSecond } from './second-person.js';
import { billingSettings, create, EXCEPTION_OFF, get, isoDate, logBilling, rows, saveBillingSettings, today, twoPeopleRequired, update, type Row } from './store.js';

const SYSTEM = Symbol.for('supportsync.system_write');
/** Records priced by date of service: a change from a later date ends the old row the day before and starts a new one. */
const DATED = ['rate', 'fee_schedule_item'];
const NAMES: Record<string, string> = { rate: 'rate', fee_schedule_item: 'fee schedule charge', payer_contract: 'contract terms', billing_provider: 'billing provider', payer: 'payer route' };
/** Where the form of each record type asks for the source of a change, so that a refusal points there. */
const SOURCE_FIELD: Record<string, string> = { rate: 'contract_clause', payer: 'change_source', billing_provider: 'change_source' };
const addDays = (date: string, days: number) => { const d = new Date(`${date}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10); };

export interface ChangeInput { object: string; recordId?: string | null; action: 'create' | 'update' | 'delete'; values?: Row; effectiveDate?: string | null; sourceReference?: string | null; sourceDocumentId?: string | null }

/** Open unbilled charges the change would touch, for the approver to see before deciding. */
async function impactOf(ctx: Ctx, object: string, record: Row | null, values: Row, effective: string): Promise<Row> {
  let contractId: string | null = null; let payerId: string | null = null;
  if (object === 'rate') contractId = String(values.contract_id ?? record?.contract_id ?? '') || null;
  if (object === 'payer_contract') contractId = String(record?.id ?? '') || null;
  if (object === 'payer') payerId = String(record?.id ?? '') || null;
  if (object === 'fee_schedule_item') {
    const code = values.service_code ?? record?.service_code ?? null;
    const [f] = await query<{ open: number; claims: number }>(
      `select count(*) filter (where claim_id is null and status in ('ready', 'held', 'encounter_only'))::int as open, count(*) filter (where claim_id is not null and status = 'on_claim')::int as claims
         from o_service_line where agency_id = $1 and deleted_at is null and service_date >= $2 and ($3::text is null or service_code = $3)`, [ctx.agency.id, effective, code]);
    return { open: f?.open ?? 0, onClaims: f?.claims ?? 0, note: 'Only if the agency bills from its own fee schedule. Submitted charges keep their original values.' };
  }
  if (!contractId && !payerId) return { open: 0, onClaims: 0, note: object === 'billing_provider' ? 'Every claim not yet approved uses the new details.' : null };
  const where = contractId ? 'contract_id = $2' : 'payer_id = $2';
  const [r] = await query<{ open: number; claims: number }>(
    `select count(*) filter (where claim_id is null and status in ('ready', 'held', 'encounter_only'))::int as open, count(*) filter (where claim_id is not null and status = 'on_claim')::int as claims
       from o_service_line where agency_id = $1 and deleted_at is null and ${where} and service_date >= $3${object === 'rate' && (values.service_code ?? record?.service_code) ? ' and service_code = $4' : ''}`,
    [ctx.agency.id, contractId ?? payerId, effective, ...(object === 'rate' && (values.service_code ?? record?.service_code) ? [values.service_code ?? record?.service_code] : [])],
  );
  return { open: r?.open ?? 0, onClaims: r?.claims ?? 0, note: 'Charges already submitted keep the values they were sent with.' };
}

function describe(object: string, action: string, record: Row | null, values: Row): string {
  const what = DATED.includes(object) ? `${values.service_code ?? record?.service_code ?? values.revenue_code ?? record?.revenue_code ?? ''} ${[values.modifier_1 ?? record?.modifier_1, values.modifier_2 ?? record?.modifier_2].filter(Boolean).join(' ')}`.trim() : String(record?.name ?? record?.legal_name ?? values.name ?? values.legal_name ?? '');
  const verb = action === 'create' ? 'New' : action === 'delete' ? 'End' : 'Change';
  return `${verb} ${NAMES[object] ?? object}${what ? `: ${what}` : ''}${DATED.includes(object) && values.amount !== undefined ? ` at $${Number(values.amount).toFixed(2)}` : ''}`.slice(0, 250);
}

/** Stages a change. Fails if it changes nothing under change control. */
export async function requestChange(ctx: Ctx, input: ChangeInput): Promise<RecordRow> {
  if (!PROTECTED[input.object]) throw badRequest('This record doesn\'t require change approval.');
  const source = (input.sourceReference ?? '').trim();
  if (!source && !input.sourceDocumentId) throw fieldError(input.action === 'delete' ? '_source' : SOURCE_FIELD[input.object] ?? '_source', 'Name the source document and page for this change (for example “Contract amendment 2, page 4”), or attach the document.');
  const record = input.recordId ? await getRecord(ctx, input.object, input.recordId, { system: true }) : null;
  const values = { ...(input.values ?? {}) };
  for (const k of Object.keys(values)) if (k.startsWith('_')) delete values[k];
  if (input.action === 'update' && record && !protectedChanges(input.object, values, record).length) throw badRequest('No changes were made to records that require approval.');
  const effective = input.effectiveDate ?? (DATED.includes(input.object) ? String(values.effective_from ?? record?.effective_from ?? today(ctx)).slice(0, 10) : today(ctx));
  if (DATED.includes(input.object) && input.action !== 'delete') {
    const ends = values.effective_to !== undefined ? values.effective_to : record?.effective_to;
    if (ends && effective > String(ends).slice(0, 10)) throw fieldError('effective_to', `The change takes effect on ${usDay(effective)}, after this rate ends on ${usDay(String(ends).slice(0, 10))}. Add a new rate for the later period instead, or move the end date.`);
  }
  await needSecond(ctx, 'setup_change');
  const before: Row = {};
  if (record) for (const k of Object.keys(values)) before[k] = record[k] ?? null;
  // The contract a rate belongs to, so that the contract's page can say what waits there.
  if (record?.contract_id) before.contract_id = record.contract_id;
  return create(ctx, 'billing_change', {
    object_key: input.object, record_id: record?.id ?? null, action: input.action, summary: describe(input.object, input.action, record, values), before: record ? before : null, after: values,
    effective_date: effective, source_reference: source || null, source_document_id: input.sourceDocumentId ?? null, impact: await impactOf(ctx, input.object, record, values, effective),
    status: 'pending', requested_by: ctx.user.id, owner_id: ctx.user.id,
  });
}

/** A second person approves: the change is applied as the system, and the request records who and when. A change that is refused halfway leaves the old rate as it was. */
export const approveChange = (ctx: Ctx, changeId: string, note?: string | null): Promise<RecordRow> => atOnce(() => apply(ctx, changeId, note));
async function apply(ctx: Ctx, changeId: string, note?: string | null): Promise<RecordRow> {
  const change = await get(ctx, 'billing_change', changeId);
  if (change.status !== 'pending') throw badRequest('This change was already approved or denied.');
  if (change.requested_by === ctx.user.id && twoPeopleRequired(ctx)) throw forbidden('You asked for this change, so someone else must approve it.');
  const object = String(change.object_key);
  const values = { ...((change.after ?? {}) as Row), [SYSTEM]: true };
  const effective = isoDate(change.effective_date) ?? today(ctx);
  let applied: RecordRow | null = null;
  if (change.action === 'create') {
    if (object === 'rate') await endComesFirst(ctx, values);
    applied = await createRecord(ctx, object, values, { system: true });
  } else if (change.action === 'delete') {
    const record = await getRecord(ctx, object, String(change.record_id), { system: true });
    // A rate is ended, never removed, so charges priced with it keep their history.
    applied = DATED.includes(object) ? await updateRecord(ctx, object, record.id, { effective_to: addDays(effective, -1) < String(record.effective_from ?? '') ? String(record.effective_from) : addDays(effective, -1), [SYSTEM]: true }, { system: true, reason: `Ended by change ${change.number}` }) : null;
    if (!DATED.includes(object)) throw badRequest('Only rates and fee schedule rows can be ended through a change request.');
  } else {
    const record = await getRecord(ctx, object, String(change.record_id), { system: true });
    const pricing = ['amount', 'charge_amount', 'payment_basis', 'service_code', 'revenue_code', 'modifier_1', 'modifier_2', 'modifier_3', 'modifier_4', 'staff_classification', 'telehealth', 'outreach', 'service_group'];
    const startsLater = DATED.includes(object) && String(record.effective_from ?? '') < effective && Object.keys(change.after ?? {}).some((k) => pricing.includes(k));
    if (startsLater) {
      // By date of service: the old rate stops the day before; a new rate with the change starts on the effective date.
      await updateRecord(ctx, object, record.id, { effective_to: addDays(effective, -1), [SYSTEM]: true }, { system: true, reason: `Replaced from ${usDay(effective)} by change ${change.number}` });
      const copy: Row = {};
      const keys = object === 'rate' ? ['contract_id', 'service_code', 'revenue_code', 'modifier_1', 'modifier_2', 'modifier_3', 'modifier_4', 'description', 'staff_classification', 'telehealth', 'outreach', 'payment_basis', 'amount', 'charge_amount', 'max_units_per_day', 'max_units_per_month', 'effective_to', 'contract_clause', 'service_group'] : ['service_code', 'modifier_1', 'modifier_2', 'modifier_3', 'modifier_4', 'description', 'amount', 'effective_to'];
      for (const k of keys) copy[k] = record[k] ?? null;
      applied = await createRecord(ctx, object, { ...copy, ...(change.after as Row), effective_from: effective, [SYSTEM]: true }, { system: true });
    } else {
      applied = await updateRecord(ctx, object, record.id, values, { system: true, reason: `Change ${change.number}` });
    }
  }
  const saved = await update(ctx, 'billing_change', changeId, { status: 'applied', decided_by: ctx.user.id, decided_at: now().toISOString(), decision_note: note?.slice(0, 500) ?? null, applied_record_id: applied?.id ?? null });
  // Charges sent before the change keep their price; a person decides about them (BILL-019).
  await (await import('./retro-changes.js')).listSentCharges(ctx, saved);
  await logBilling(ctx, `Applied billing setup change ${change.number}: ${change.summary}`, 'billing_change', changeId);
  return saved;
}

/** A new rate that starts where an old one is to end: while the end of the old rate still waits, approving the new one says so and leads to that change. */
async function endComesFirst(ctx: Ctx, values: Row): Promise<void> {
  const from = String(values.effective_from ?? '').slice(0, 10); if (!from || !values.contract_id) return;
  const same = ['service_code', 'revenue_code', 'modifier_1', 'modifier_2', 'modifier_3', 'modifier_4', 'staff_classification', 'payment_basis', 'service_group'];
  for (const end of await rows(ctx, 'billing_change', `t.status = 'pending' and t.object_key = 'rate' and t.action = 'update' and t.record_id is not null`)) {
    const after = (end.after ?? {}) as Row; if (String(after.effective_to ?? '').slice(0, 10) !== addDays(from, -1)) continue;
    const old = await getRecord(ctx, 'rate', String(end.record_id), { system: true });
    if (old.contract_id !== values.contract_id || same.some((k) => String(old[k] ?? '') !== String(values[k] ?? '')) || (old.telehealth === true) !== (values.telehealth === true) || (old.outreach === true) !== (values.outreach === true)) continue;
    throw needs(`This rate starts on ${usDay(from)}, and the rate before it has no end yet. Approve ${end.number} first: it ends the old rate on ${usDay(addDays(from, -1))}.`, { to: `/billing/setup/changes/${end.id}`, label: `Open ${end.number}`, may: 'billing.approve_setup' });
  }
}

export async function rejectChange(ctx: Ctx, changeId: string, note: string): Promise<RecordRow> {
  const change = await get(ctx, 'billing_change', changeId);
  if (change.status !== 'pending') throw badRequest('This change was already approved or denied.');
  const withdrawing = change.requested_by === ctx.user.id;
  return update(ctx, 'billing_change', changeId, { status: withdrawing ? 'withdrawn' : 'rejected', decided_by: ctx.user.id, decided_at: now().toISOString(), decision_note: note.slice(0, 500) });
}

export async function pendingCount(ctx: Ctx): Promise<number> {
  return (await rows(ctx, 'billing_change', `t.status = 'pending'`)).length;
}

// ---------- The single-person exception (BILL-275) ----------
// A very small agency may let one person ask for and approve write-offs, refunds, setup changes and month reopening.
// Turning that on needs two people: one asks with a reason, a different person approves. Anyone may turn it off.

export async function requestSinglePersonException(ctx: Ctx, reason: string) {
  const current = billingSettings(ctx).singlePersonException;
  if (current.status === 'on') throw badRequest('The single-person exception is already on.');
  await needSecond(ctx, 'exception');
  return saveBillingSettings(ctx, { singlePersonException: { ...EXCEPTION_OFF, status: 'requested', reason: reason.trim().slice(0, 500), requestedBy: ctx.user.id, requestedByName: ctx.user.name, requestedAt: now().toISOString() } });
}

export async function approveSinglePersonException(ctx: Ctx) {
  const current = billingSettings(ctx).singlePersonException;
  if (current.status !== 'requested') throw badRequest('No one has asked to turn on the single-person exception.');
  if (current.requestedBy === ctx.user.id) throw forbidden('You asked for the exception, so someone else must approve it.');
  const saved = await saveBillingSettings(ctx, { singlePersonException: { ...current, status: 'on', approvedBy: ctx.user.id, approvedByName: ctx.user.name, approvedAt: now().toISOString() } });
  await logBilling(ctx, `Single-person exception turned on: asked by ${current.requestedByName ?? 'someone'}, approved by ${ctx.user.name}. Reason: ${current.reason ?? ''}`.slice(0, 500), 'agency', ctx.agency.id);
  return saved;
}

export async function turnOffSinglePersonException(ctx: Ctx) {
  const current = billingSettings(ctx).singlePersonException;
  if (current.status === 'off') return billingSettings(ctx);
  const saved = await saveBillingSettings(ctx, { singlePersonException: EXCEPTION_OFF });
  if (current.status === 'on') await logBilling(ctx, `Single-person exception turned off by ${ctx.user.name}. Two people are needed again.`, 'agency', ctx.agency.id);
  return saved;
}

/** The rates of a contract for a new period, all of them or none: each ends the day before and starts again with the same amounts. */
defineAction({
  name: 'copy_contract_rates', title: 'Copy rates to a new period', effect: 'change', permission: ['rate.create'],
  description: 'Ends every rate of a contract that is in effect on the day before a new period and starts it again with the same amounts. Each one waits for a second person. When one rate is refused, none is copied.',
  input: z.object({ contract_id: z.uuid('Contract is required.').describe('The payer contract.'), day: z.iso.date('First day of the new period is required.').describe('First day of the new period.'), source: z.string().trim().min(1, 'Source document and page is required.').max(200).describe('Source document and page, such as an amendment to the contract.') }),
  run: async (ctx, i) => {
    assertCan(ctx, 'rate.edit'); await getRecord(ctx, 'payer_contract', i.contract_id, { audit: false }); const last = addDays(i.day, -1);
    const current = await rows(ctx, 'rate', `t.contract_id = $2 and t.effective_from <= $3::date and (t.effective_to is null or t.effective_to >= $3::date)`, [i.contract_id, last], 'order by t.service_code, t.modifier_1'); if (!current.length) throw fieldError('day', 'No rate is in effect before that day.');
    // A second copy to the same day would start every rate twice: refused while the first one waits and after it was approved.
    const there = await rows(ctx, 'rate', `t.contract_id = $2 and t.effective_from = $3::date`, [i.contract_id, i.day]); if (there.length) throw fieldError('day', `Rates of this contract already start on ${usDay(i.day)}. Choose another day, or change those rates.`);
    const waits = (await rows(ctx, 'billing_change', `t.status = 'pending' and t.object_key = 'rate' and t.action = 'create'`)).filter((c) => { const after = (c.after ?? {}) as Row; return after.contract_id === i.contract_id && String(after.effective_from ?? '').slice(0, 10) === i.day; });
    if (waits.length) throw fieldError('day', `${waits.length === 1 ? 'A rate' : `${waits.length} rates`} of this contract for the period from ${usDay(i.day)} already ${waits.length === 1 ? 'waits' : 'wait'} for approval. Approve or withdraw ${waits.length === 1 ? 'it' : 'them'} first.`);
    const same = ['contract_id', 'service_code', 'revenue_code', 'modifier_1', 'modifier_2', 'modifier_3', 'modifier_4', 'description', 'service_group', 'staff_classification', 'payment_basis', 'amount', 'charge_amount', 'max_units_per_day', 'max_units_per_month', 'telehealth', 'outreach'];
    await atOnce(async () => {
      for (const r of current) {
        const to = isoDate(r.effective_to); const goesOn = !to || to >= i.day; const from = { sourceReference: i.source, effectiveDate: i.day };
        if (to !== last) await requestChange(ctx, { ...from, effectiveDate: last, object: 'rate', recordId: String(r.id), action: 'update', values: { effective_to: last } });
        await requestChange(ctx, { ...from, object: 'rate', action: 'create', values: { ...Object.fromEntries(same.map((k) => [k, r[k] ?? null])), telehealth: r.telehealth === true, outreach: r.outreach === true, effective_from: i.day, effective_to: goesOn ? to : null, contract_clause: i.source } });
      }
    });
    return { copied: current.length };
  },
});
