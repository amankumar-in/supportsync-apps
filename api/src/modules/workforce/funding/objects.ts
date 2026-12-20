// Funding record types: grants an agency has won, their budgets, deliverables and required measures, the
// services that count toward or are charged to a grant, and the "possible duplicate funding" review list.
// Funders are Organizations and the pipeline of grants being pursued is the Opportunity type "Grant".
// The product never writes a grant application: every term here is typed by a person from the award documents.
import { badRequest, forbidden } from '../../../lib/errors.js';
import type { Ctx } from '../../../lib/context.js';
import { defineObject, definePicklist } from '../../../platform/registry.js';
import type { HookContext, RecordRow } from '../../../platform/types.js';
import { area, bool, date, datetime, json, money, num, pick, ref, text, user } from '../../../objects/helpers.js';
import { DUPLICATE_FUNDING_MESSAGE } from './rules.js';

export const SYSTEM_WRITE = Symbol.for('supportsync.system_write');
export const isSystemWrite = (next: Record<string, unknown>) => (next as Record<symbol, unknown>)[SYSTEM_WRITE] === true;
export const sys = (input: Record<string, unknown>): Record<string, unknown> => ({ ...input, [SYSTEM_WRITE]: true });

const c = (value: string, label: string, color?: string, closed?: boolean) => ({ value, label, color, closed });
/** Trainees never see grants (requirement WORK-357). Applied to lists, search, totals, exports and direct links. */
export const notForTrainees = (ctx: Ctx) => (ctx.role.key === 'trainee' ? 'false' : null);

/** Save hooks do not carry the person's permissions, so the special permission is read from their role here. */
export async function requirePermission(ctx: HookContext, permission: string, message: string): Promise<void> {
  if (ctx.userId === 'system-automation') return;
  const rows = await ctx.query(`select 1 from membership m join role r on r.id = m.role_id where m.agency_id = $1 and m.user_id = $2 and m.status = 'active' and $3 = any(r.permissions) limit 1`, [ctx.agencyId, ctx.userId, permission]);
  if (!rows.length) throw forbidden(message);
}
const MANAGE_MESSAGE = 'Your role does not allow you to change grants. Ask an administrator for the “Manage grants, budgets and deliverables” permission.';

definePicklist('funder_type', 'Funder type', [c('federal', 'Federal'), c('federal_pass_through', 'Federal pass-through'), c('state', 'State'), c('county', 'County'), c('foundation', 'Foundation'), c('corporate', 'Corporate'), c('individual', 'Individual donor'), c('other', 'Other')]);
definePicklist('grant_status', 'Grant status', [c('draft', 'Draft', 'default'), c('active', 'Active', 'green'), c('closing', 'Closing', 'orange'), c('closed', 'Closed', 'default', true), c('declined', 'Declined', 'default', true), c('withdrawn', 'Withdrawn', 'default', true)], true);
definePicklist('grant_duty_type', 'Deliverable type', [c('report', 'Report'), c('target', 'Target'), c('milestone', 'Milestone'), c('training', 'Training'), c('financial', 'Financial'), c('other', 'Other')]);
definePicklist('grant_duty_status', 'Deliverable status', [c('open', 'Open', 'blue'), c('completed', 'Completed', 'green', true), c('waived', 'Waived', 'default', true)], true);
definePicklist('grant_recurrence', 'Repeats', [c('none', 'Does not repeat'), c('monthly', 'Every month'), c('quarterly', 'Every quarter'), c('twice_yearly', 'Twice a year'), c('yearly', 'Every year')], true);
definePicklist('grant_allocation_kind', 'How the service relates to the grant', [c('counts_toward', 'Counts toward (reported to the funder)', 'blue'), c('charged_to', 'Charged to (cost charged to the grant)', 'gold')], true);
definePicklist('funding_flag_level', 'Flag level', [c('watch', 'Watch', 'gold'), c('review', 'Review', 'red')], true);
definePicklist('funding_flag_status', 'Flag status', [c('open', 'Open', 'red'), c('resolved', 'Resolved', 'green', true), c('cleared', 'No longer applies', 'default', true)], true);
definePicklist('funding_flag_resolution', 'Resolution', [c('allowed_by_terms', 'Allowed by the grant terms'), c('remove_from_grant', 'Remove from the grant count'), c('not_same_service', 'Not the same service'), c('escalate', 'Escalate to the Agency Admin')], true);
definePicklist('funding_source_type', 'Funding source type', [c('medi_cal_plan', 'Medi-Cal plan'), c('grant', 'Grant'), c('agency_unfunded', 'Agency unfunded'), c('other', 'Other')], true);
definePicklist('grant_document_status', 'Document status', [c('needed', 'Needed', 'default'), c('in_progress', 'Being prepared', 'blue'), c('ready', 'Ready', 'cyan'), c('submitted', 'Sent to the funder', 'green', true), c('not_needed', 'Not needed', 'default', true)]);
definePicklist('grant_measure_source', 'Where the figure comes from', [c('typed', 'Typed by a person'), c('report', 'A saved report')], true);
definePicklist('grant_spend_source', 'How it was entered', [c('manual', 'Typed by a person'), c('import', 'Imported from a file')], true);

type Grant = { id: string; status: string; name: string };
async function grantOf(ctx: HookContext, id: unknown): Promise<Grant | null> {
  if (typeof id !== 'string' || !id) return null;
  const rows = await ctx.query<Grant>(`select id, status, name from o_grant where id = $1 and agency_id = $2 and deleted_at is null`, [id, ctx.agencyId]);
  return rows[0] ?? null;
}
/** Everything under a closed grant is read-only; nothing can be added to a grant that was declined or withdrawn. */
async function guardGrant(ctx: HookContext, next: Record<string, unknown>, existing: RecordRow | null, what: string) {
  if (isSystemWrite(next)) return;
  await requirePermission(ctx, 'grants.manage', MANAGE_MESSAGE);
  if (existing && next.grant_id !== undefined && next.grant_id !== existing.grant_id) throw badRequest(`A ${what} cannot be moved to another grant.`);
  const grant = await grantOf(ctx, next.grant_id ?? existing?.grant_id);
  if (!grant) return;
  if (grant.status === 'closed') throw badRequest('This grant is closed. Its records are kept as they were and cannot be changed.');
  if (!existing && ['declined', 'withdrawn'].includes(grant.status)) throw badRequest('This grant was declined or withdrawn, so nothing can be added to it.');
}
const blockDeleteWhenClosed = async (ctx: HookContext, existing: RecordRow) => {
  const grant = await grantOf(ctx, existing.grant_id);
  if (grant?.status === 'closed') throw badRequest('This grant is closed. Its records are kept as they were.');
};
const notNegative = (next: Record<string, unknown>, key: string, label: string) => {
  if (next[key] !== undefined && next[key] !== null && next[key] !== '' && Number(next[key]) < 0) throw badRequest(`${label} cannot be less than zero.`);
};

defineObject({
  key: 'grant', label: 'Grant', plural: 'Grants', group: 'workforce', icon: 'gift', numberPrefix: 'GR', stageField: 'status', dateField: 'period_end', route: '/funding',
  description: 'Funding the agency has been awarded: the funder, the period, the amount, the conditions and what must be delivered.',
  nameField: 'name',
  rowFilter: notForTrainees,
  fields: [
    text('name', 'Grant name', { required: true, searchable: true }), ref('funder_id', 'Funder', 'organization', { required: true }), pick('funder_type', 'Funder type', 'funder_type'),
    text('grant_number', 'Grant or award number', { searchable: true }), pick('status', 'Status', 'grant_status', { default: 'draft', readOnly: true }),
    date('period_start', 'Period starts', { required: true }), date('period_end', 'Period ends', { required: true }), money('award_amount', 'Award amount'),
    ref('contact_id', 'Funder contact', 'contact'), user('manager_id', 'Grant manager', { default: '$me' }), ref('program_id', 'Program', 'program'), ref('opportunity_id', 'Came from opportunity', 'opportunity'),
    area('restrictions', 'Restrictions and conditions', { help: 'What the money may and may not be used for, in the words of the award documents.' }), text('restrictions_source', 'Where the award says this', { help: 'Document and page or clause.' }),
    bool('allows_payer_overlap', 'Terms allow services paid by a health plan to count toward totals', { help: 'Only tick this when the award documents say so. Services whose cost is charged to the grant are still flagged.' }),
    text('overlap_clause', 'Clause that allows it', { visibleWhen: { field: 'allows_payer_overlap', in: [true] } }),
    date('retention_end', 'Funder requires records kept until'), area('notes', 'Notes'),
    ref('funding_source_id', 'Funding source', 'funding_source', { readOnly: true }), datetime('activated_at', 'Activated', { readOnly: true }), user('activated_by', 'Activated by', { readOnly: true }),
    datetime('closed_at', 'Closed', { readOnly: true }), user('closed_by', 'Closed by', { readOnly: true }), text('status_reason', 'Reason for the last status change', { readOnly: true }),
  ],
  sections: [
    { key: 'main', label: 'Grant', columns: 2, fields: ['number', 'name', 'funder_id', 'funder_type', 'grant_number', 'status', 'period_start', 'period_end', 'award_amount', 'manager_id', 'contact_id', 'program_id', 'opportunity_id'] },
    { key: 'terms', label: 'Terms', columns: 2, fields: ['restrictions', 'restrictions_source', 'allows_payer_overlap', 'overlap_clause', 'retention_end'] },
    { key: 'notes', label: 'Notes', columns: 1, fields: ['notes'] },
    { key: 'trail', label: 'History', columns: 3, collapsed: true, fields: ['funding_source_id', 'activated_at', 'activated_by', 'closed_at', 'closed_by', 'status_reason'] },
  ],
  listColumns: ['number', 'name', 'funder_id', 'funder_type', 'status', 'period_start', 'period_end', 'award_amount', 'manager_id'],
  related: [
    { object: 'grant_budget_line', field: 'grant_id', label: 'Budget lines' }, { object: 'grant_deliverable', field: 'grant_id', label: 'Deliverables' }, { object: 'grant_expense', field: 'grant_id', label: 'Spending' },
    { object: 'grant_measure', field: 'grant_id', label: 'Required measures' }, { object: 'grant_allocation', field: 'grant_id', label: 'Services' }, { object: 'funding_flag', field: 'grant_id', label: 'Possible duplicate funding' },
    { object: 'grant_document_item', field: 'grant_id', label: 'Documents' },
  ],
  defaultSort: { field: 'period_end', dir: 'desc' },
  hooks: {
    beforeSave: async (ctx, next, existing) => {
      if (isSystemWrite(next)) return;
      await requirePermission(ctx, 'grants.manage', MANAGE_MESSAGE);
      if (existing?.status === 'closed') throw badRequest('This grant is closed. It is kept as it was and cannot be changed.');
      const start = String(next.period_start ?? existing?.period_start ?? '').slice(0, 10);
      const end = String(next.period_end ?? existing?.period_end ?? '').slice(0, 10);
      if (start && end && end < start) throw badRequest('The grant period cannot end before it starts.');
      notNegative(next, 'award_amount', 'The award amount');
      const allows = next.allows_payer_overlap ?? existing?.allows_payer_overlap;
      const clause = next.overlap_clause !== undefined ? next.overlap_clause : existing?.overlap_clause;
      if (allows === true && !String(clause ?? '').trim()) throw badRequest('Name the clause of the award documents that allows services paid by a health plan to count toward totals.');
    },
    beforeDelete: (_ctx, existing) => { if (existing.status !== 'draft') throw badRequest('Only a draft grant can be deleted. Withdraw or close this one instead, so its history is kept.'); },
  },
});

defineObject({
  key: 'grant_budget_line', label: 'Budget line', plural: 'Budget lines', group: 'workforce', icon: 'calculator', hidden: true,
  description: 'One line of a grant’s approved budget, typed from the award documents.',
  nameTemplate: '{code} {name}',
  rowFilter: notForTrainees,
  fields: [
    ref('grant_id', 'Grant', 'grant', { required: true }), text('code', 'Line code', { maxLength: 30, searchable: true, help: 'A short code such as PERS or 5100. Spending files are matched by this code.' }), text('name', 'Budget line', { required: true, searchable: true }),
    money('budgeted', 'Budgeted', { required: true }), text('source_clause', 'Where the award says this', { help: 'Document and page or clause.' }), area('notes', 'Notes'), num('position', 'Order'),
  ],
  sections: [{ key: 'main', label: 'Budget line', columns: 2, fields: ['grant_id', 'code', 'name', 'budgeted', 'source_clause', 'position', 'notes'] }],
  listColumns: ['code', 'name', 'budgeted', 'source_clause', 'grant_id'],
  defaultSort: { field: 'position', dir: 'asc' },
  hooks: {
    beforeSave: async (ctx, next, existing) => {
      await guardGrant(ctx, next, existing, 'budget line');
      notNegative(next, 'budgeted', 'The budgeted amount');
      const code = next.code !== undefined ? String(next.code ?? '').trim() : null;
      if (code) {
        const grantId = next.grant_id ?? existing?.grant_id;
        const dup = await ctx.query(`select 1 from o_grant_budget_line where agency_id = $1 and grant_id = $2 and deleted_at is null and lower(code) = lower($3) and id <> $4 limit 1`, [ctx.agencyId, grantId, code, existing?.id ?? '00000000-0000-0000-0000-000000000000']);
        if (dup.length) throw badRequest(`Another budget line of this grant already uses the code "${code}".`);
      }
    },
    beforeDelete: async (ctx, existing) => {
      await blockDeleteWhenClosed(ctx, existing);
      const used = await ctx.query(`select 1 from o_grant_expense where agency_id = $1 and budget_line_id = $2 and deleted_at is null limit 1`, [ctx.agencyId, existing.id]);
      if (used.length) throw badRequest('Spending is recorded against this budget line. Move or delete that spending first.');
    },
  },
});

defineObject({
  key: 'grant_expense', label: 'Spending entry', plural: 'Spending', group: 'workforce', icon: 'dollar', hidden: true, dateField: 'spent_on',
  description: 'Money spent against a grant budget line. Entered by a person or imported from the agency’s accounting file.',
  nameTemplate: '{description}',
  rowFilter: notForTrainees,
  fields: [
    ref('grant_id', 'Grant', 'grant', { required: true }), ref('budget_line_id', 'Budget line', 'grant_budget_line', { required: true }), date('spent_on', 'Date', { required: true, default: '$today' }),
    money('amount', 'Amount', { required: true, help: 'Use a minus sign for a refund or correction.' }), text('description', 'What it was for', { required: true, searchable: true }), text('vendor', 'Paid to'),
    text('period', 'Period', { help: 'For example 2026-Q4 or March 2027.' }), text('reference', 'Accounting reference'), pick('source', 'How it was entered', 'grant_spend_source', { default: 'manual', readOnly: true }),
    user('entered_by', 'Entered by', { default: '$me', readOnly: true }), text('import_batch', 'Import', { readOnly: true }),
  ],
  sections: [{ key: 'main', label: 'Spending', columns: 2, fields: ['grant_id', 'budget_line_id', 'spent_on', 'amount', 'description', 'vendor', 'period', 'reference', 'source', 'entered_by'] }],
  listColumns: ['spent_on', 'budget_line_id', 'description', 'vendor', 'amount', 'period', 'entered_by'],
  defaultSort: { field: 'spent_on', dir: 'desc' },
  hooks: {
    beforeSave: async (ctx, next, existing) => {
      await guardGrant(ctx, next, existing, 'spending entry');
      const lineId = next.budget_line_id ?? existing?.budget_line_id;
      const grantId = next.grant_id ?? existing?.grant_id;
      if (lineId && grantId) {
        const line = await ctx.query(`select 1 from o_grant_budget_line where id = $1 and agency_id = $2 and grant_id = $3 and deleted_at is null`, [lineId, ctx.agencyId, grantId]);
        if (!line.length) throw badRequest('Choose a budget line of this grant.');
      }
    },
    beforeDelete: blockDeleteWhenClosed,
  },
});

defineObject({
  key: 'grant_deliverable', label: 'Deliverable', plural: 'Deliverables', group: 'workforce', icon: 'flag', hidden: true, stageField: 'status', dateField: 'due_date',
  description: 'Something the grant requires by a date: a report, a target, a milestone. Each one becomes a task for its owner.',
  nameField: 'title',
  rowFilter: notForTrainees,
  fields: [
    ref('grant_id', 'Grant', 'grant', { required: true }), text('title', 'Deliverable', { required: true, searchable: true }), pick('type', 'Type', 'grant_duty_type', { required: true, default: 'report' }),
    date('due_date', 'Due date', { required: true, help: 'Typed from the award documents. The product never guesses a due date.' }), user('assignee_id', 'Owner', { required: true, default: '$me' }),
    pick('recurrence', 'Repeats', 'grant_recurrence', { default: 'none' }), text('source_clause', 'Where the award says this', { help: 'Document and page or clause.' }), area('details', 'What is required'),
    num('target_value', 'Target', { visibleWhen: { field: 'type', in: ['target'] } }), num('current_value', 'Count so far', { visibleWhen: { field: 'type', in: ['target'] }, help: 'The count to date, typed by a person. It is a count, not a forecast.' }),
    text('measure_definition', 'How the target is counted', { visibleWhen: { field: 'type', in: ['target'] } }), date('value_as_of', 'Count as of', { visibleWhen: { field: 'type', in: ['target'] } }),
    pick('status', 'Status', 'grant_duty_status', { default: 'open', readOnly: true }), date('original_due_date', 'Original due date', { readOnly: true }),
    text('extension_reason', 'Why the date changed', { readOnly: true }), text('extension_approval', 'Funder’s approval of the new date', { readOnly: true }),
    date('delivered_on', 'Delivered on', { readOnly: true }), text('delivery_method', 'How it was delivered', { readOnly: true }), area('evidence', 'Evidence', { readOnly: true }),
    ref('evidence_document_id', 'Evidence document', 'document', { readOnly: true }), user('completed_by', 'Completed by', { readOnly: true }), text('waived_reason', 'Why it was waived', { readOnly: true }),
    ref('task_id', 'Task', 'task', { readOnly: true }), ref('previous_id', 'Earlier period', 'grant_deliverable', { readOnly: true }), json('history', 'History', { readOnly: true }),
  ],
  sections: [
    { key: 'main', label: 'Deliverable', columns: 2, fields: ['grant_id', 'title', 'type', 'due_date', 'assignee_id', 'recurrence', 'source_clause', 'details'] },
    { key: 'target', label: 'Target', columns: 2, fields: ['target_value', 'current_value', 'measure_definition', 'value_as_of'] },
    { key: 'done', label: 'Completion', columns: 2, fields: ['status', 'delivered_on', 'delivery_method', 'evidence', 'evidence_document_id', 'completed_by', 'waived_reason', 'original_due_date', 'extension_reason', 'extension_approval', 'task_id'] },
  ],
  listColumns: ['title', 'type', 'due_date', 'assignee_id', 'status', 'grant_id'],
  defaultSort: { field: 'due_date', dir: 'asc' },
  hooks: {
    beforeSave: async (ctx, next, existing) => {
      await guardGrant(ctx, next, existing, 'deliverable');
      if (isSystemWrite(next)) return;
      const day = (v: unknown) => String(v ?? '').slice(0, 10);
      if (existing && existing.status !== 'open') {
        const locked = ['title', 'type', 'recurrence', 'target_value'].filter((k) => next[k] !== undefined && JSON.stringify(next[k] ?? null) !== JSON.stringify(existing[k] ?? null));
        if (locked.length || (next.due_date !== undefined && day(next.due_date) !== day(existing.due_date))) throw badRequest('This deliverable is finished. Reopen it before changing it.');
      }
      if (existing && next.due_date !== undefined && day(next.due_date) !== day(existing.due_date)) {
        throw badRequest('To change a due date, use “Change the due date” so the reason and the funder’s approval are kept with the original date.');
      }
    },
    beforeDelete: async (ctx, existing) => {
      await blockDeleteWhenClosed(ctx, existing);
      if (existing.status !== 'open') throw badRequest('A finished deliverable is kept as part of the grant’s history.');
    },
  },
});

defineObject({
  key: 'grant_measure', label: 'Required measure', plural: 'Required measures', group: 'workforce', icon: 'line-chart', hidden: true,
  description: 'A figure the funder asks for, with its definition as the award states it. The figure is typed by a person or read from a saved report.',
  nameField: 'name',
  rowFilter: notForTrainees,
  fields: [
    ref('grant_id', 'Grant', 'grant', { required: true }), text('name', 'Measure', { required: true, searchable: true }), area('definition', 'Definition', { help: 'How the funder defines it, in the award’s own words.' }),
    text('source_clause', 'Where the award says this'), text('unit', 'Unit', { help: 'For example people, visits, percent.' }), num('target_value', 'Target'),
    pick('value_source', 'Where the figure comes from', 'grant_measure_source', { default: 'typed' }), text('report_id', 'Saved report', { help: 'Chosen on the grant screen.' }), text('report_name', 'Report name', { readOnly: true }),
    num('current_value', 'Figure so far'), date('value_as_of', 'Figure as of'), area('notes', 'Notes'),
  ],
  sections: [{ key: 'main', label: 'Required measure', columns: 2, fields: ['grant_id', 'name', 'definition', 'source_clause', 'unit', 'target_value', 'value_source', 'current_value', 'value_as_of', 'notes'] }],
  listColumns: ['name', 'unit', 'target_value', 'current_value', 'value_as_of', 'value_source'],
  hooks: { beforeSave: (ctx, next, existing) => guardGrant(ctx, next, existing, 'measure'), beforeDelete: blockDeleteWhenClosed },
});

defineObject({
  key: 'grant_allocation', label: 'Grant service', plural: 'Grant services', group: 'workforce', icon: 'link', hidden: true, phi: true,
  description: 'A service linked to a grant. “Counts toward” means it is reported to the funder; “charged to” means its cost is charged to the grant.',
  nameTemplate: '{kind}',
  rowFilter: notForTrainees,
  fields: [
    ref('grant_id', 'Grant', 'grant', { required: true }), ref('service_line_id', 'Service', 'service_line', { required: true }), pick('kind', 'Relation', 'grant_allocation_kind', { required: true, default: 'counts_toward' }),
    money('amount', 'Amount charged to the grant', { visibleWhen: { field: 'kind', in: ['charged_to'] } }), ref('budget_line_id', 'Budget line', 'grant_budget_line'), text('note', 'Note'),
    date('service_date', 'Date of service', { readOnly: true }), user('allocated_by', 'Linked by', { default: '$me', readOnly: true }),
    datetime('removed_at', 'Removed', { readOnly: true }), user('removed_by', 'Removed by', { readOnly: true }), text('removed_reason', 'Why it was removed', { readOnly: true }),
  ],
  sections: [{ key: 'main', label: 'Grant service', columns: 2, fields: ['grant_id', 'service_line_id', 'kind', 'amount', 'budget_line_id', 'note', 'service_date', 'allocated_by', 'removed_at', 'removed_by', 'removed_reason'] }],
  listColumns: ['service_line_id', 'service_date', 'kind', 'amount', 'allocated_by', 'removed_at'],
  defaultSort: { field: 'service_date', dir: 'desc' },
  hooks: {
    beforeSave: (_ctx, next) => { if (!isSystemWrite(next)) throw badRequest('Link or remove services on the grant’s Services tab, so each one is checked for possible duplicate funding.'); },
    beforeDelete: () => { throw badRequest('A grant service is removed with a reason, not deleted, so its history is kept.'); },
  },
});

defineObject({
  key: 'funding_flag', label: 'Possible duplicate funding', plural: 'Possible duplicate funding', group: 'workforce', icon: 'warning', hidden: true, numberPrefix: 'FF', phi: true, stageField: 'status',
  description: `A service that is billed to a payer and also linked to a grant. The flag reads “${DUPLICATE_FUNDING_MESSAGE}” It changes nothing by itself: a person reviews it.`,
  nameTemplate: '{number}',
  rowFilter: notForTrainees,
  fields: [
    ref('grant_id', 'Grant', 'grant', { readOnly: true }), ref('allocation_id', 'Grant service', 'grant_allocation', { readOnly: true }), ref('service_line_id', 'Service', 'service_line', { readOnly: true }), ref('claim_id', 'Claim', 'claim', { readOnly: true }),
    pick('level', 'Level', 'funding_flag_level', { readOnly: true }), pick('status', 'Status', 'funding_flag_status', { default: 'open', readOnly: true }), text('message', 'Flag', { readOnly: true }), text('detail', 'What was found', { readOnly: true }),
    datetime('raised_at', 'Raised', { readOnly: true }), pick('resolution', 'Resolution', 'funding_flag_resolution', { readOnly: true }), area('resolution_note', 'Reason', { readOnly: true }), text('clause', 'Clause of the grant terms', { readOnly: true }),
    user('resolved_by', 'Resolved by', { readOnly: true }), datetime('resolved_at', 'Resolved', { readOnly: true }), json('history', 'History', { readOnly: true }),
  ],
  sections: [{ key: 'main', label: 'Flag', columns: 2, fields: ['number', 'message', 'level', 'status', 'grant_id', 'service_line_id', 'claim_id', 'detail', 'raised_at', 'resolution', 'resolution_note', 'clause', 'resolved_by', 'resolved_at'] }],
  listColumns: ['number', 'level', 'status', 'grant_id', 'service_line_id', 'claim_id', 'raised_at', 'resolution', 'resolved_by'],
  defaultSort: { field: 'raised_at', dir: 'desc' },
  hooks: {
    beforeSave: (_ctx, next) => { if (!isSystemWrite(next)) throw badRequest('Flags are raised by the product and resolved on the review screen, so the history cannot be edited.'); },
    beforeDelete: () => { throw badRequest('Flags are kept as part of the grant’s history.'); },
  },
});

defineObject({
  key: 'funding_source', label: 'Funding source', plural: 'Funding sources', group: 'workforce', icon: 'bank', hidden: true,
  description: 'Who pays for a piece of work: a health plan, a grant, or the agency itself. A grant’s funding source is created when the grant is activated.',
  nameField: 'name',
  rowFilter: notForTrainees,
  fields: [
    text('name', 'Funding source', { required: true, searchable: true }), pick('type', 'Type', 'funding_source_type', { required: true, default: 'other' }), ref('payer_id', 'Payer', 'payer', { visibleWhen: { field: 'type', in: ['medi_cal_plan'] } }),
    ref('grant_id', 'Grant', 'grant', { readOnly: true }), text('cost_code', 'Cost code'), bool('active', 'In use', { default: true }), bool('system_created', 'Created by the product', { readOnly: true }), text('notes', 'Notes'),
  ],
  sections: [{ key: 'main', label: 'Funding source', columns: 2, fields: ['name', 'type', 'payer_id', 'grant_id', 'cost_code', 'active', 'system_created', 'notes'] }],
  listColumns: ['name', 'type', 'payer_id', 'grant_id', 'cost_code', 'active'],
  defaultSort: { field: 'name', dir: 'asc' },
  hooks: {
    beforeSave: async (ctx, next, existing) => {
      if (isSystemWrite(next)) return;
      await requirePermission(ctx, 'grants.manage', MANAGE_MESSAGE);
      if (!existing && next.type === 'grant') throw badRequest('A grant’s funding source is created when the grant is activated.');
      if (existing?.system_created && next.type !== undefined && next.type !== existing.type) throw badRequest('The type of a funding source the product created cannot be changed.');
    },
    beforeDelete: (_ctx, existing) => { if (existing.system_created) throw badRequest('This funding source was created by the product and cannot be deleted. Mark it not in use instead.'); },
  },
});

defineObject({
  key: 'grant_document_item', label: 'Application document', plural: 'Application documents', group: 'workforce', icon: 'file-done', hidden: true, stageField: 'status', dateField: 'due_date',
  description: 'One item of the checklist of documents a funder asks for with an application or an award. Do not attach anything that names a member.',
  nameField: 'name',
  rowFilter: notForTrainees,
  fields: [
    text('name', 'Document', { required: true, searchable: true }), ref('opportunity_id', 'Grant opportunity', 'opportunity'), ref('grant_id', 'Grant', 'grant'),
    bool('required', 'Required by the funder', { default: true }), pick('status', 'Status', 'grant_document_status', { default: 'needed', required: true }), date('due_date', 'Needed by'), user('assignee_id', 'Who is preparing it', { default: '$me' }),
    ref('document_id', 'File', 'document', { help: 'Upload the file on the Documents page, then choose it here. Do not include member information.' }), text('funder_reference', 'Where the funder asks for it', { help: 'Section or page of the funder’s instructions.' }), area('notes', 'Notes'), num('position', 'Order'),
  ],
  sections: [{ key: 'main', label: 'Application document', columns: 2, fields: ['name', 'opportunity_id', 'grant_id', 'required', 'status', 'due_date', 'assignee_id', 'document_id', 'funder_reference', 'notes'] }],
  listColumns: ['name', 'required', 'status', 'due_date', 'assignee_id', 'document_id'],
  defaultSort: { field: 'position', dir: 'asc' },
  hooks: {
    beforeSave: async (ctx, next, existing) => {
      if ((next.grant_id ?? existing?.grant_id)) await guardGrant(ctx, next, existing, 'document');
      else await requirePermission(ctx, 'grants.manage', MANAGE_MESSAGE);
      if (!existing && !next.opportunity_id && !next.grant_id) throw badRequest('Link the document to a grant opportunity or to a grant.');
    },
  },
});
