// What the report library reads of care and front desk work besides record types: the plan's own forms that each case still owes, the copay of each visit with what was
// collected for it, and every diagnosis on a charge with its position. Each is a view with the columns that every record type has, so filters, groups, exports and
// schedules work on it. Nobody writes to it.
import '../billing/report-sources.js';
import { registerDdl } from '../../platform/ddl.js';
import type { FieldDef, ObjectDef } from '../../platform/types.js';

const field = (key: string, label: string, type: FieldDef['type'], more: Partial<FieldDef> = {}): FieldDef => ({ key, label, type, readOnly: true, ...more });
const link = (key: string, label: string, ref: string) => field(key, label, 'lookup', { ref });

// The dates are the ones of the case, which the plan's own published timing sets (casework/due-dates.ts). A case whose plan publishes none has no date and is not listed.
// A form counts once it was sent, and after a renewal only one that was sent since the decision.
const owed = (kind: string, name: string, due: string, more: string) => `select md5(e.id::text || '${kind}')::uuid as id, e.agency_id, e.deleted_at, e.created_at, e.updated_at, e.created_by, e.owner_id, '{}'::jsonb as custom,
     e.id as episode_id, e.member_id, e.program_id, e.payer_id, e.site_id, e.care_manager_id, e.stage, '${name}'::text as form, ${due} as due_on, f.id as plan_form_id, f.status as form_status, f.sent_on
   from o_episode e
   left join lateral (select d.decision_on from o_authorization d where d.agency_id = e.agency_id and d.episode_id = e.id and d.deleted_at is null and d.status in ('approved', 'partial', 'expired') and coalesce(d.type, 'initial') <> 'outreach' order by d.decision_on desc nulls last limit 1) a on true
   left join lateral (select p.id, p.status, case when p.status in ('sent', 'acknowledged') then agency_day(p.agency_id, p.sent_at) end as sent_on from o_plan_form p
     where p.agency_id = e.agency_id and p.episode_id = e.id and p.form_kind = '${kind}' and p.deleted_at is null and p.status not in ('superseded', 'voided') and (p.sent_at is null or a.decision_on is null or agency_day(p.agency_id, p.sent_at) >= a.decision_on)
     order by p.sent_at desc nulls last, p.created_at desc limit 1) f on true
   where ${due} is not null ${more}`;
registerDdl(
  `create or replace view o_plan_form_due with (security_invoker = true) as
   ${owed('assessment', 'Assessment', 'e.assessment_due', `and e.stage in ('outreach', 'enrolled')`)} union all ${owed('care_plan', 'Care plan', 'e.care_plan_due', `and e.stage in ('outreach', 'enrolled')`)} union all ${owed('discontinuation', 'Discontinuation', 'e.planned_end_date', `and e.stage = 'closing'`)}`,
  // What the front desk took for the copay of the same visit. A receipt that was voided is no payment.
  `create or replace view o_copay with (security_invoker = true) as select l.id, l.agency_id, l.deleted_at, l.created_at, l.updated_at, l.created_by, l.owner_id, '{}'::jsonb as custom, l.id as service_line_id, l.member_id, l.payer_id, l.program_id, l.site_id, l.rendering_user_id,
     l.service_date, l.copay_due as due, coalesce(r.amount, 0) as collected, greatest(l.copay_due - coalesce(r.amount, 0), 0) as missing, r.received_on as collected_on, r.received_by as collected_by, r.method
   from o_service_line l left join lateral (select sum(x.amount) as amount, max(x.received_on) as received_on, (array_agg(x.received_by order by x.received_on desc, x.created_at desc))[1] as received_by, (array_agg(x.method order by x.received_on desc, x.created_at desc))[1] as method
     from o_member_receipt x where x.agency_id = l.agency_id and x.event_id = l.calendar_event_id and x.payment_for = 'copay' and x.status <> 'voided' and x.deleted_at is null) r on true where l.copay_due > 0 and l.voided_at is null`,
  // A diagnosis that is closed on the charge (restricted_diagnoses) is not in the list for anybody.
  `create or replace view o_charge_diagnosis with (security_invoker = true) as select md5(l.id::text || d.position)::uuid as id, l.agency_id, l.deleted_at, l.created_at, l.updated_at, l.created_by, l.owner_id, '{}'::jsonb as custom, l.id as service_line_id, l.member_id, l.payer_id, l.program_id, l.site_id, l.rendering_user_id,
     l.service_date, l.service_code, l.status, l.units, d.code, left(d.code, 3) as category, d.position::numeric as position from o_service_line l cross join lateral (values (1, l.diagnosis_1), (2, l.diagnosis_2), (3, l.diagnosis_3), (4, l.diagnosis_4)) d(position, code)
   where d.code <> '' and not (d.code = any(coalesce(l.restricted_diagnoses, '{}'))) and l.voided_at is null`,
);

const FORM_DUE = {
  key: 'plan_form_due', label: 'Plan form to send', plural: 'Plan forms to send', group: 'care', hidden: true, sections: [], phi: true, nameField: 'form', listColumns: ['member_id', 'form', 'due_on', 'sent_on'], defaultSort: { field: 'due_on', dir: 'asc' }, dateField: 'due_on',
  fields: [link('member_id', 'Member', 'member'), link('episode_id', 'Episode', 'episode'), link('payer_id', 'Health plan', 'payer'), link('program_id', 'Program', 'program'), link('site_id', 'Site', 'site'), field('care_manager_id', 'Care manager', 'user'), field('stage', 'Stage', 'picklist', { picklist: 'episode_stage' }),
    field('form', 'Form', 'text'), field('due_on', 'Due date', 'date'), field('sent_on', 'Date sent', 'date'), link('plan_form_id', 'Plan form', 'plan_form'), field('form_status', 'Form status', 'picklist', { picklist: 'plan_form_status' })],
} as unknown as ObjectDef;
const COPAY = {
  key: 'copay', label: 'Copay', plural: 'Copays', group: 'billing', hidden: true, sections: [], phi: true, nameField: 'service_date', listColumns: ['member_id', 'service_date', 'due', 'collected'], defaultSort: { field: 'service_date', dir: 'desc' }, dateField: 'service_date',
  fields: [link('member_id', 'Member', 'member'), link('service_line_id', 'Charge', 'service_line'), link('payer_id', 'Payer', 'payer'), link('program_id', 'Program', 'program'), link('site_id', 'Site', 'site'), field('rendering_user_id', 'Rendering provider', 'user'), field('service_date', 'Service date', 'date'), field('due', 'Due', 'currency'),
    field('collected', 'Collected', 'currency'), field('missing', 'Not collected', 'currency'), field('collected_on', 'Date collected', 'date'), field('collected_by', 'Collected by', 'user'), field('method', 'Payment method', 'picklist', { picklist: 'receipt_method' })],
} as unknown as ObjectDef;
const DIAGNOSIS = {
  key: 'charge_diagnosis', label: 'Diagnosis on a charge', plural: 'Diagnoses on charges', group: 'billing', hidden: true, sections: [], phi: true, nameField: 'code', listColumns: ['code', 'position', 'service_date', 'member_id'], defaultSort: { field: 'service_date', dir: 'desc' }, dateField: 'service_date',
  fields: [link('member_id', 'Member', 'member'), link('service_line_id', 'Charge', 'service_line'), link('payer_id', 'Payer', 'payer'), link('program_id', 'Program', 'program'), link('site_id', 'Site', 'site'), field('rendering_user_id', 'Rendering provider', 'user'), field('service_date', 'Service date', 'date'), field('service_code', 'Service code', 'text'),
    field('status', 'Charge status', 'picklist', { picklist: 'line_status' }), field('units', 'Units', 'number'), field('code', 'Diagnosis', 'text', { format: 'icd10' }), field('category', 'Diagnosis category', 'text'), field('position', 'Position', 'number')],
} as unknown as ObjectDef;

/** The sources, with the permission that opens each. */
export const CARE_SOURCES: Array<[string, { def: ObjectDef; permission: string }]> = [['plan_form_due', { def: FORM_DUE, permission: 'plan_form.view' }], ['copay', { def: COPAY, permission: 'service_line.view' }], ['charge_diagnosis', { def: DIAGNOSIS, permission: 'service_line.view' }]];
