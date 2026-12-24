// What the report library reads of billing and grants besides record types: money of payers on no charge, disputes and appeals, the costs of a grant, and the days between a claim and
// its money. Each is a view with the columns that every record type has, so filters, groups, exports and schedules work on it. Nobody writes to it.
// Precedents: revenue cycle analytics (credit balances, appeal success, payer turnaround) and the cost ledger of a grant that an auditor asks for.
import { isTraineeRole } from '../../platform/trainee-grants.js';
import './denials.js'; import './payer-credit.js'; // they make denial_step and payer_credit, which two views below read
import { registerDdl } from '../../platform/ddl.js';
import type { FieldDef, ObjectDef } from '../../platform/types.js';

const field = (key: string, label: string, type: FieldDef['type'], more: Partial<FieldDef> = {}): FieldDef => ({ key, label, type, readOnly: true, ...more });
const link = (key: string, label: string, ref: string) => field(key, label, 'lookup', { ref });
const money = (key: string, label: string) => field(key, label, 'currency', { seenWith: 'rate.view' });

registerDdl(
  // An appeal or dispute stands on its follow-up item. It is seen with its member, like the claim.
  `create or replace view o_payer_appeal with (security_invoker = true) as select s.id, s.agency_id, null::timestamptz as deleted_at, s.created_at, s.created_at as updated_at, s.created_by, s.created_by as owner_id, '{}'::jsonb as custom,
     s.work_item_id, s.claim_id, s.payer_id, c.member_id, case s.kind when 'dispute' then 'Payment dispute' when 'appeal' then 'Appeal' else 'Request to reconsider' end as kind, s.level::numeric as level, s.sent_on, s.sent_late,
     case s.decision when 'overturned_full' then 'Overturned in full' when 'overturned_part' then 'Overturned in part' when 'upheld' then 'Upheld' when 'withdrawn' then 'Withdrawn by the agency' else 'Waiting' end as decision,
     s.decision_on, s.decision_due, (s.decision_on - s.sent_on)::numeric as days, s.amount_overturned as amount from denial_step s left join o_claim c on c.id = s.claim_id`,
  `create or replace view o_payer_balance with (security_invoker = true) as select c.id, c.agency_id, null::timestamptz as deleted_at, c.created_at, c.created_at as updated_at, c.created_by, c.created_by as owner_id, '{}'::jsonb as custom,
     c.number, c.payer_id, c.remittance_id, c.received_on, c.reference, c.comment, c.amount, c.left_amount from payer_credit c`,
  // The services and expenses of a grant. The amounts of a service of a tagged case or note count, but the line does not say which service it is.
  `create or replace view o_grant_cost with (security_invoker = true) as
   select e.id, e.agency_id, e.deleted_at, e.created_at, e.updated_at, e.created_by, e.owner_id, '{}'::jsonb as custom, e.grant_id, e.budget_line_id, 'Expense'::text as kind, e.spent_on as cost_on, e.amount, null::numeric as units, null::numeric as payer_paid,
          null::uuid as service_line_id, e.description, e.reference, e.entered_by as recorded_by from o_grant_expense e
   union all
   select a.id, a.agency_id, a.deleted_at, a.created_at, a.updated_at, a.created_by, a.owner_id, '{}'::jsonb, a.grant_id, a.budget_line_id, case a.kind when 'charged_to' then 'Service charged to the grant' else 'Service counted for the grant' end, a.service_date,
          case when a.kind = 'charged_to' then a.amount end, l.units, l.paid,
          case when (l.episode_id is null or exists (select 1 from o_episode x where x.id = l.episode_id)) and (l.note_id is null or exists (select 1 from o_note x where x.id = l.note_id)) then l.id end, null, null, a.allocated_by
     from o_grant_allocation a left join o_service_line l on l.id = a.service_line_id where a.removed_at is null`,
);

const base = { hidden: true, sections: [], group: 'billing' } as const;
const APPEAL = {
  ...base, key: 'payer_appeal', label: 'Dispute or appeal', plural: 'Disputes and appeals', phi: true, nameField: 'kind', listColumns: ['kind', 'payer_id', 'sent_on', 'decision'], defaultSort: { field: 'sent_on', dir: 'desc' }, dateField: 'sent_on',
  fields: [link('payer_id', 'Payer', 'payer'), link('claim_id', 'Claim', 'claim'), link('work_item_id', 'Follow-up item', 'work_item'), link('member_id', 'Member', 'member'), field('kind', 'Type', 'text'), field('level', 'Level', 'number'), field('sent_on', 'Date sent', 'date'), field('sent_late', 'Sent late', 'boolean'),
    field('decision', 'Decision', 'text'), field('decision_on', 'Decision date', 'date'), field('decision_due', 'Decision due', 'date'), field('days', 'Days to decision', 'number'), money('amount', 'Amount overturned')],
} as unknown as ObjectDef;
const CREDIT = {
  ...base, key: 'payer_balance', label: 'Payer credit', plural: 'Payer credits', ownAccessRule: true, nameField: 'number', listColumns: ['number', 'payer_id', 'left_amount'], defaultSort: { field: 'received_on', dir: 'desc' }, dateField: 'received_on',
  fields: [field('number', 'Number', 'text'), link('payer_id', 'Payer', 'payer'), link('remittance_id', 'Remittance', 'remittance'), field('received_on', 'Date received', 'date'), field('reference', 'Reference', 'text'), field('comment', 'Comment', 'text'), money('amount', 'Amount'), money('left_amount', 'Left')],
} as unknown as ObjectDef;
const GRANT_COST = {
  ...base, key: 'grant_cost', label: 'Grant cost', plural: 'Grant costs', phi: true, ownAccessRule: true, nameField: 'kind', listColumns: ['grant_id', 'kind', 'cost_on', 'amount'], defaultSort: { field: 'cost_on', dir: 'desc' }, dateField: 'cost_on',
  rowFilter: (ctx: { role: { key: string; based_on?: string | null } }) => (isTraineeRole(ctx.role) ? 'false' : null),
  fields: [link('grant_id', 'Grant', 'grant'), link('budget_line_id', 'Budget line', 'grant_budget_line'), field('kind', 'Type', 'text'), field('cost_on', 'Date', 'date'), field('amount', 'Amount', 'currency'), field('units', 'Units', 'number'), money('payer_paid', 'Paid by a payer'),
    link('service_line_id', 'Charge', 'service_line'), field('description', 'Description', 'text'), field('reference', 'Reference', 'text'), field('recorded_by', 'Recorded by', 'user')],
} as unknown as ObjectDef;

/** The sources, with the permission that opens each. */
export const BILLING_SOURCES: Array<[string, { def: ObjectDef; permission: string }]> = [
  ['payer_appeal', { def: APPEAL, permission: 'claim.view' }], ['payer_balance', { def: CREDIT, permission: 'remittance.view' }], ['grant_cost', { def: GRANT_COST, permission: 'grant_allocation.view' }],
];

type Sql = (a: string) => string;
/** The day the payer says it has the claim: its acknowledgment (277CA), else the receipt of the file (999). Empty when neither came back. */
const receivedSql: Sql = (a) => `select agency_day(${a}.agency_id, min(coalesce(x.ack_277_at, x.ack_999_at))) from o_claim_submission x where x.claim_id = ${a}.id and x.deleted_at is null and x.status in ('received', 'accepted')`;
/** The first remittance that answered the claim; its day as in remittance-dates.ts, the earliest one known. */
const answered = (what: string): Sql => (a) => `select min(${what}) from o_remittance_line rl join o_remittance r on r.id = rl.remittance_id and r.deleted_at is null where rl.claim_id = ${a}.id and rl.deleted_at is null and rl.posted and rl.is_reversal is not true and rl.reversed is not true`;
/** What a report reads of a claim that is worked out: how long the payer took, and by when the contract says it pays. */
export const CLAIM_FACTS: Array<[key: string, label: string, type: FieldDef['type'], sql: Sql]> = [
  ['payer_received_on', 'Received by the payer', 'date', receivedSql], ['remitted_on', 'First remittance date', 'date', answered('least(r.issued_on, r.received_on, r.payment_date)')], ['deposited_on', 'First deposit date', 'date', answered('r.deposit_date')],
  ['payment_expected_by', 'Payment expected by', 'date', (a) => `select coalesce((${receivedSql(a)}), agency_day(${a}.agency_id, ${a}.submitted_at)) + k.expected_payment_days::int from o_payer_contract k where k.id = ${a}.contract_id and k.expected_payment_days > 0`],
];
