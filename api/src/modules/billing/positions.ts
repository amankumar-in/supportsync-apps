// Where a charge stands on its way to being paid, once for the revenue table and for the list a number opens. Every charge stands in exactly one place;
// "still open" lies across them, because a payer can owe money on a claim that was sent, denied or paid in part. `l` is the charge, `c` its claim.
import { programIdSql } from '../../platform/program-name.js';
import { registerListFilter } from '../../platform/engine.js';
import { now } from '../../lib/clock.js';
import { payerDaysSql } from './payer-rules.js';
import { WITH_PAYER } from './open-balance.js';

export interface Position { key: string; label: string; about: string }
export const POSITIONS: Position[] = [
  { key: 'non_billable', label: 'Not billable', about: 'Never billed: marked not billable, paid by another source, or voided.' },
  { key: 'held', label: 'On hold', about: 'Stopped by a check or by a person.' },
  { key: 'ready', label: 'Ready to bill', about: 'Passed checks, not yet on a claim.' },
  { key: 'draft', label: 'On a draft claim', about: 'On a claim not yet approved.' },
  { key: 'approved', label: 'Approved', about: 'On an approved claim that was not sent yet.' },
  { key: 'submitted', label: 'Submitted', about: 'On a claim that was submitted. The payer has not taken it in yet.' },
  { key: 'accepted', label: 'Accepted', about: 'Accepted by the payer; awaiting decision.' },
  { key: 'rejected', label: 'Rejected', about: 'The payer rejected the claim before processing it.' },
  { key: 'processed', label: 'Processed, not posted', about: 'The payer decided the claim. Nothing is posted for this charge yet.' },
  { key: 'paid', label: 'Paid', about: 'Paid, with nothing left open.' },
  { key: 'partially_paid', label: 'Partly paid', about: 'Partly paid, with a balance still open.' },
  { key: 'denied', label: 'Denied', about: 'The payer processed the charge and paid nothing.' },
  { key: 'written_off', label: 'Written off', about: 'Closed without payment, approved by a second person.' },
  { key: 'member_bill', label: 'Billed to the member', about: 'Self-pay, copays, and amounts on a member’s bill.' },
];
export const OUTSTANDING: Position = { key: 'outstanding', label: 'Still open with payers', about: 'What payers have on a claim and have not paid. These charges are also counted in their row above.' };

export const POSITION = `(case
  when l.voided_at is not null or l.status = 'non_billable' then 'non_billable'
  when l.status = 'held' then 'held'
  when l.status = 'written_off' then 'written_off'
  when l.status = 'member_bill' then 'member_bill'
  when l.status = 'denied' then 'denied'
  when l.status = 'paid' then case when coalesce(l.balance, 0) > 0.005 then 'partially_paid' else 'paid' end
  when c.id is null then 'ready'
  when coalesce(l.paid, 0) > 0.005 then 'partially_paid'
  when c.status in ('draft', 'approved', 'submitted', 'accepted', 'rejected') then c.status
  else 'processed' end)`;

// The same places as a filter of the charges list, so that a number and the list behind it cannot differ.
registerListFilter('position', {
  objects: ['service_line'], values: [...POSITIONS.map((p) => p.key), OUTSTANDING.key],
  sql: (keys, agency) => `t.id in (select l.id from o_service_line l left join o_claim c on c.id = l.claim_id where l.agency_id = ${agency} and l.deleted_at is null and (${POSITION} = any(${keys}) or ('outstanding' = any(${keys}) and ${WITH_PAYER})))`,
});
// Claims with a charge of a program: a claim to a second payer or a correction has the charges of the first one.
/** A sent batch with a claim the payer has not acknowledged: the figure on Billing home and the list behind it ask this one condition. */
export const unacknowledgedSql = (agency = '$1') => `t.status = 'transmitted' and exists (select 1 from o_claim_submission s join o_claim c on c.id = s.claim_id and c.agency_id = s.agency_id where s.agency_id = ${agency} and s.batch_record_id = t.id and s.deleted_at is null and s.status = 'transmitted' and s.ack_277_at is null and c.deleted_at is null and c.status = 'submitted')`;
registerListFilter('unacknowledged', { objects: ['billing_batch'], values: ['yes'], sql: (_, agency) => unacknowledgedSql(agency) });
/** Near the last day to file, and without an answer for too long: the payer's own days where a payer rule gives them, else the agency's number, which the list sends. */
const at = () => `'${now().toISOString()}'::timestamptz`;
registerListFilter('filing_near', { objects: ['service_line', 'claim'], numbers: true, sql: (days, agency) => `t.filing_deadline <= agency_day(${agency}, ${at()}) + ${payerDaysSql('filing_alert', 't.payer_id', `agency_day(${agency}, ${at()})`, `(${days})[1]`, agency)}` });
registerListFilter('no_answer', { objects: ['claim'], numbers: true, sql: (days, agency) => `t.submitted_at < ${at()} - make_interval(days => ${payerDaysSql('no_response', 't.payer_id', `agency_day(${agency}, ${at()})`, `(${days})[1]`, agency)})` });
registerListFilter('claim_program', { objects: ['claim'], sql: (ids, agency) => `exists (select 1 from o_service_line l where l.agency_id = ${agency} and l.deleted_at is null and l.claim_id = coalesce(t.primary_claim_id, t.id) and ${programIdSql('l.program_id', 'l.member_id')} = any(${ids}))` });
