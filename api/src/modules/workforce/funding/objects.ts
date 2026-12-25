// Funding record types: grants an agency has won, their budgets, deliverables and required measures, the
// services that count toward or are charged to a grant, and the "possible duplicate funding" review list.
// Funders are Organizations and the pipeline of grants being pursued is the Opportunity type "Grant".
// The product never writes a grant application: every term here is typed by a person from the award documents.
import { An } from '../../../lib/words.js';
import { isTrainee } from '../../../platform/staff-roles.js';
import { registerDdl } from '../../../platform/ddl.js';
import { badRequest, forbidden } from '../../../lib/errors.js';
import { fieldError } from '../../../platform/actions.js';
import type { Ctx } from '../../../lib/context.js';
import { defineObject, definePicklist } from '../../../platform/registry.js';
import type { HookContext, RecordRow } from '../../../platform/types.js';
import { area, bool, date, datetime, json, money, num, pick, ref, text, user } from '../../../objects/helpers.js';
import { awardProblem } from './award-room.js';
import { DUPLICATE_FUNDING_MESSAGE, FLAG_RESOLUTIONS, RESOLUTION_WORDS } from './rules.js';

export const SYSTEM_WRITE = Symbol.for('supportsync.system_write');
export const isSystemWrite = (next: Record<string, unknown>) => (next as Record<symbol, unknown>)[SYSTEM_WRITE] === true;
export const sys = (input: Record<string, unknown>): Record<string, unknown> => ({ ...input, [SYSTEM_WRITE]: true });

const c = (value: string, label: string, color?: string, closed?: boolean) => ({ value, label, color, closed });
/** Trainees never see grants (requirement WORK-357). Applied to lists, search, totals, exports and direct links. */
export const notForTrainees = (ctx: Ctx) => (isTrainee(ctx) ? 'false' : null);

/** Save hooks do not carry the person's permissions, so the special permission is read from their role here. */
export async function requirePermission(ctx: HookContext, permission: string, message: string): Promise<void> {
  if (ctx.userId === 'system-automation') return;
  const rows = await ctx.query(`select 1 from membership m join role r on r.id = m.role_id where m.agency_id = $1 and m.user_id = $2 and m.status = 'active' and $3 = any(held_permissions(m.agency_id, m.user_id)) limit 1`, [ctx.agencyId, ctx.userId, permission]);
  if (!rows.length) throw forbidden(message);
}
const MANAGE_MESSAGE = 'Your role does not allow you to change grants. Ask an administrator for the “Manage grants and deliverables” permission.';

definePicklist('funder_type', 'Funder type', [c('federal', 'Federal'), c('federal_pass_through', 'Federal pass-through'), c('state', 'State'), c('county', 'County'), c('foundation', 'Foundation'), c('corporate', 'Corporate'), c('individual', 'Individual donor'), c('other', 'Other')]);
definePicklist('grant_status', 'Grant status', [c('draft', 'Draft', 'default'), c('active', 'Active', 'green'), c('closing', 'Closing', 'orange'), c('closed', 'Closed', 'default', true), c('declined', 'Declined', 'default', true), c('withdrawn', 'Withdrawn', 'default', true)], true);
definePicklist('grant_duty_type', 'Deliverable type', [c('report', 'Report'), c('target', 'Target'), c('milestone', 'Milestone'), c('training', 'Training'), c('financial', 'Financial'), c('other', 'Other')]);
definePicklist('grant_duty_status', 'Deliverable status', [c('open', 'Open', 'blue'), c('completed', 'Completed', 'green', true), c('waived', 'Waived', 'default', true)], true);
definePicklist('grant_recurrence', 'Recurrence', [c('none', 'Does not repeat'), c('monthly', 'Every month'), c('quarterly', 'Every quarter'), c('twice_yearly', 'Twice a year'), c('yearly', 'Every year')], true);
definePicklist('grant_allocation_kind', 'Relation', [c('counts_toward', 'Counts toward (reported to the funder)', 'blue'), c('charged_to', 'Charged to (cost charged to the grant)', 'gold')], true);
definePicklist('funding_flag_level', 'Flag level', [c('watch', 'Watch', 'gold'), c('review', 'Review', 'red')], true);
definePicklist('funding_flag_status', 'Flag status', [c('open', 'To review', 'red'), c('proposed', 'Waiting for a second person', 'gold'), c('approved', 'Claim to void', 'gold'), c('resolved', 'Resolved', 'green', true), c('cleared', 'Cleared', 'default', true)], true);
definePicklist('funding_flag_resolution', 'Outcome', FLAG_RESOLUTIONS.map((v) => c(v, RESOLUTION_WORDS[v])), true);
definePicklist('funding_source_type', 'Funding source type', [c('medi_cal_plan', 'Medi-Cal plan'), c('grant', 'Grant'), c('agency_unfunded', 'Agency unfunded'), c('other', 'Other')], true);
definePicklist('grant_document_status', 'Document status', [c('needed', 'Needed', 'default'), c('in_progress', 'In progress', 'blue'), c('ready', 'Ready', 'cyan'), c('submitted', 'Submitted', 'green', true), c('not_needed', 'Not needed', 'default', true)]);
definePicklist('grant_measure_source', 'Value source', [c('typed', 'Manual'), c('report', 'Report')], true);
definePicklist('grant_spend_source', 'Source', [c('manual', 'Manual'), c('import', 'Import')], true);

type Grant = { id: string; status: string; name: string };
async function grantOf(ctx: HookContext, id: unknown): Promise<Grant | null> {
  if (typeof id !== 'string' || !id) return null;
  const rows = await ctx.query<Grant>(`select id, status, name from o_grant where id = $1 and agency_id = $2 and deleted_at is null`, [id, ctx.agencyId]);
  return rows[0] ?? null;
}
/** Everything under a closed grant is read-only; nothing can be added to a grant that was declined or withdrawn. */
async function guardGrant(ctx: HookContext, next: Record<string, unknown>, existing: RecordRow | null, what: string, permission = 'grants.manage') {
  if (isSystemWrite(next)) return;
  await requirePermission(ctx, permission, permission === 'grants.budget' ? 'Your role does not allow you to change grant budgets.' : MANAGE_MESSAGE);
  if (existing && next.grant_id !== undefined && next.grant_id !== existing.grant_id) throw badRequest(`${An(what)} can’t be moved to another grant.`);
  const grant = await grantOf(ctx, next.grant_id ?? existing?.grant_id);
  if (!grant) return;
  if (grant.status === 'closed') throw badRequest('This grant is closed. Its records are read-only.');
  if (!existing && ['declined', 'withdrawn'].includes(grant.status)) throw badRequest('This grant is declined or withdrawn. You can’t add records to it.');
}
const blockDeleteWhenClosed = async (ctx: HookContext, existing: RecordRow) => {
  const grant = await grantOf(ctx, existing.grant_id);
  if (grant?.status === 'closed') throw badRequest('This grant is closed. Its records are read-only.');
};
const notNegative = (next: Record<string, unknown>, key: string, label: string) => {
  if (next[key] !== undefined && next[key] !== null && next[key] !== '' && Number(next[key]) < 0) throw badRequest(`${label} can’t be less than zero.`);
};

defineObject({
  key: 'grant', label: 'Grant', plural: 'Grants', group: 'workforce', icon: 'gift', numberPrefix: 'GR', stageField: 'status', dateField: 'period_end', route: '/funding',
  description: 'Awarded grants',
  nameField: 'name',
  rowFilter: notForTrainees,
  fields: [
    text('name', 'Grant name', { required: true, searchable: true }), ref('funder_id', 'Funder', 'organization', { required: true }), pick('funder_type', 'Funder type', 'funder_type'),
    text('grant_number', 'Award number', { searchable: true }), pick('status', 'Status', 'grant_status', { default: 'draft', readOnly: true }),
    date('period_start', 'Period start', { required: true }), date('period_end', 'Period end', { required: true }), money('award_amount', 'Award amount'),
    ref('contact_id', 'Funder contact', 'contact'), user('manager_id', 'Grant manager', { default: '$me' }), ref('program_id', 'Program', 'program'), ref('opportunity_id', 'Opportunity', 'opportunity'),
    area('restrictions', 'Restrictions', { }), text('restrictions_source', 'Restrictions source', { }),
    bool('allows_payer_overlap', 'Payer overlap allowed', { help: 'Select only when the award documents allow it.' }),
    text('overlap_clause', 'Overlap clause', { visibleWhen: { field: 'allows_payer_overlap', in: [true] } }),
    date('retention_end', 'Record retention end date'), area('notes', 'Notes'),
    ref('funding_source_id', 'Funding source', 'funding_source', { readOnly: true }), datetime('activated_at', 'Activation date', { readOnly: true }), user('activated_by', 'Activated by', { readOnly: true }),
    datetime('closed_at', 'Closed date', { readOnly: true }), user('closed_by', 'Closed by', { readOnly: true }), text('status_reason', 'Status reason', { readOnly: true }),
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
      if (existing?.status === 'closed') throw badRequest('This grant is closed. Its records are read-only.');
      const start = String(next.period_start ?? existing?.period_start ?? '').slice(0, 10);
      const end = String(next.period_end ?? existing?.period_end ?? '').slice(0, 10);
      if (start && end && end < start) throw badRequest('Period end can’t be before period start.');
      notNegative(next, 'award_amount', 'The award amount');
      const allows = next.allows_payer_overlap ?? existing?.allows_payer_overlap;
      const clause = next.overlap_clause !== undefined ? next.overlap_clause : existing?.overlap_clause;
      if (allows === true && !String(clause ?? '').trim()) throw badRequest('Overlap clause is required when payer overlap is allowed.');
    },
    beforeDelete: (_ctx, existing) => { if (existing.status !== 'draft') throw badRequest('Only a draft grant can be deleted. Withdraw or close this grant instead.'); },
  },
});

defineObject({
  key: 'grant_budget_line', label: 'Budget line', plural: 'Budget lines', group: 'workforce', icon: 'calculator', hidden: true,
  description: 'Grant budget line',
  nameTemplate: '{code} {name}',
  rowFilter: notForTrainees,
  fields: [
    ref('grant_id', 'Grant', 'grant', { required: true }), text('code', 'Code', { maxLength: 30, searchable: true }), text('name', 'Name', { required: true, searchable: true }),
    money('budgeted', 'Budgeted', { required: true }), text('source_clause', 'Source clause', { }), area('notes', 'Notes'), num('position', 'Order'),
  ],
  sections: [{ key: 'main', label: 'Budget line', columns: 2, fields: ['grant_id', 'code', 'name', 'budgeted', 'source_clause', 'position', 'notes'] }],
  listColumns: ['code', 'name', 'budgeted', 'source_clause', 'grant_id'],
  defaultSort: { field: 'position', dir: 'asc' },
  hooks: {
    beforeSave: async (ctx, next, existing) => {
      await guardGrant(ctx, next, existing, 'budget line', 'grants.budget');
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
  key: 'grant_expense', label: 'Spending entry', plural: 'Spending', items: 'Spending entries', group: 'workforce', icon: 'dollar', hidden: true, dateField: 'spent_on',
  description: 'Grant spending',
  nameTemplate: '{description}',
  rowFilter: notForTrainees,
  fields: [
    ref('grant_id', 'Grant', 'grant', { required: true }), ref('budget_line_id', 'Budget line', 'grant_budget_line', { required: true }), date('spent_on', 'Date', { required: true, default: '$today' }),
    money('amount', 'Amount', { required: true, help: 'Use a minus sign for a refund or correction.' }), text('description', 'Description', { required: true, searchable: true }), text('vendor', 'Vendor'),
    text('period', 'Period', { }), text('reference', 'Reference'), pick('source', 'Source', 'grant_spend_source', { default: 'manual', readOnly: true }),
    user('entered_by', 'Entered by', { default: '$me', readOnly: true }), text('import_batch', 'Import batch', { readOnly: true }),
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
        if (!line.length) throw badRequest('Select a budget line of this grant.');
        // Checked when the money part of an entry is new or changed; an older entry keeps its other details open to change.
        if (!existing || ['spent_on', 'amount', 'budget_line_id'].some((k) => next[k] !== undefined && String(next[k] ?? '') !== String(existing[k] ?? ''))) {
          const problem = await awardProblem(ctx.query, ctx.agencyId, String(grantId), { date: String(next.spent_on ?? existing?.spent_on ?? '').slice(0, 10) || null, amount: Number(next.amount ?? existing?.amount ?? 0), budgetLineId: String(lineId), except: existing?.id });
          if (problem) throw fieldError(problem.field === 'date' ? 'spent_on' : problem.field, problem.message);
        }
      }
    },
    beforeDelete: blockDeleteWhenClosed,
  },
});

defineObject({
  key: 'grant_deliverable', label: 'Deliverable', plural: 'Deliverables', group: 'workforce', icon: 'flag', hidden: true, stageField: 'status', dateField: 'due_date',
  description: 'Grant deliverable',
  nameField: 'title',
  rowFilter: notForTrainees,
  fields: [
    ref('grant_id', 'Grant', 'grant', { required: true }), text('title', 'Title', { required: true, searchable: true }), pick('type', 'Type', 'grant_duty_type', { required: true, default: 'report' }),
    date('due_date', 'Due date', { required: true }), user('assignee_id', 'Owner', { required: true, default: '$me' }),
    pick('recurrence', 'Recurrence', 'grant_recurrence', { default: 'none' }), text('source_clause', 'Source clause', { }), area('details', 'Requirements'),
    num('target_value', 'Target', { visibleWhen: { field: 'type', in: ['target'] } }), num('current_value', 'Current value', { visibleWhen: { field: 'type', in: ['target'] } }),
    text('measure_definition', 'Measure definition', { visibleWhen: { field: 'type', in: ['target'] } }), date('value_as_of', 'Value date', { visibleWhen: { field: 'type', in: ['target'] } }),
    pick('status', 'Status', 'grant_duty_status', { default: 'open', readOnly: true }), date('original_due_date', 'Original due date', { readOnly: true }),
    text('extension_reason', 'Extension reason', { readOnly: true }), text('extension_approval', 'Extension approval', { readOnly: true }),
    date('delivered_on', 'Delivery date', { readOnly: true }), text('delivery_method', 'Delivery method', { readOnly: true }), area('evidence', 'Evidence', { readOnly: true }),
    ref('evidence_document_id', 'Evidence document', 'document', { readOnly: true }), user('completed_by', 'Completed by', { readOnly: true }), datetime('completed_at', 'Completed', { readOnly: true }), num('reminded_days', 'Last reminder, days before', { readOnly: true }), text('waived_reason', 'Waiver reason', { readOnly: true }),
    ref('task_id', 'Task', 'task', { readOnly: true }), ref('previous_id', 'Previous period', 'grant_deliverable', { readOnly: true }), json('history', 'History', { readOnly: true }),
    bool('needs_correction', 'Needs a correction', { readOnly: true, help: 'A service in this report changed after the report was sent.' }), json('corrections', 'Corrections', { readOnly: true }), date('corrected_on', 'Correction sent', { readOnly: true }), text('correction_method', 'Correction delivery method', { readOnly: true }),
  ],
  sections: [
    { key: 'main', label: 'Deliverable', columns: 2, fields: ['grant_id', 'title', 'type', 'due_date', 'assignee_id', 'recurrence', 'source_clause', 'details'] },
    { key: 'target', label: 'Target', columns: 2, fields: ['target_value', 'current_value', 'measure_definition', 'value_as_of'] },
    { key: 'done', label: 'Completion', columns: 2, fields: ['status', 'delivered_on', 'delivery_method', 'evidence', 'evidence_document_id', 'completed_by', 'waived_reason', 'needs_correction', 'corrected_on', 'correction_method', 'original_due_date', 'extension_reason', 'extension_approval', 'task_id'] },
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
        if (locked.length || (next.due_date !== undefined && day(next.due_date) !== day(existing.due_date))) throw badRequest('This deliverable is completed or waived. Reopen it before changing it.');
      }
      if (existing && next.due_date !== undefined && day(next.due_date) !== day(existing.due_date)) {
        throw badRequest('To change a due date, use Change due date. The reason and the funder’s approval are saved with the original date.');
      }
    },
    beforeDelete: async (ctx, existing) => {
      await blockDeleteWhenClosed(ctx, existing);
      if (existing.status !== 'open') throw badRequest('A completed or waived deliverable can’t be deleted.');
    },
  },
});

defineObject({
  key: 'grant_measure', label: 'Required measure', plural: 'Required measures', group: 'workforce', icon: 'line-chart', hidden: true,
  description: 'Grant required measure',
  nameField: 'name',
  rowFilter: notForTrainees,
  fields: [
    ref('grant_id', 'Grant', 'grant', { required: true }), text('name', 'Measure', { required: true, searchable: true }), area('definition', 'Definition', { }),
    text('source_clause', 'Source clause'), text('unit', 'Unit', { }), num('target_value', 'Target'),
    pick('value_source', 'Value source', 'grant_measure_source', { default: 'typed' }), text('report_id', 'Saved report', { }), text('report_name', 'Report name', { readOnly: true }),
    num('current_value', 'Current value'), date('value_as_of', 'Value date'), area('notes', 'Notes'),
  ],
  sections: [{ key: 'main', label: 'Required measure', columns: 2, fields: ['grant_id', 'name', 'definition', 'source_clause', 'unit', 'target_value', 'value_source', 'current_value', 'value_as_of', 'notes'] }],
  listColumns: ['name', 'unit', 'target_value', 'current_value', 'value_as_of', 'value_source'],
  hooks: { beforeSave: (ctx, next, existing) => guardGrant(ctx, next, existing, 'measure'), beforeDelete: blockDeleteWhenClosed },
});

defineObject({
  key: 'grant_allocation', label: 'Grant service', plural: 'Grant services', group: 'workforce', icon: 'link', hidden: true, phi: true,
  description: 'Services linked to a grant',
  nameTemplate: '{kind}',
  rowFilter: notForTrainees,
  fields: [
    ref('grant_id', 'Grant', 'grant', { required: true }), ref('service_line_id', 'Charge', 'service_line', { required: true }), pick('kind', 'Relation', 'grant_allocation_kind', { required: true, default: 'counts_toward' }),
    money('amount', 'Amount charged', { visibleWhen: { field: 'kind', in: ['charged_to'] } }), ref('budget_line_id', 'Budget line', 'grant_budget_line'), text('note', 'Note'),
    date('service_date', 'Date of service', { readOnly: true }), user('allocated_by', 'Linked by', { default: '$me', readOnly: true }),
    datetime('removed_at', 'Removed date', { readOnly: true }), user('removed_by', 'Removed by', { readOnly: true }), text('removed_reason', 'Removal reason', { readOnly: true }),
  ],
  sections: [{ key: 'main', label: 'Grant service', columns: 2, fields: ['grant_id', 'service_line_id', 'kind', 'amount', 'budget_line_id', 'note', 'service_date', 'allocated_by', 'removed_at', 'removed_by', 'removed_reason'] }],
  listColumns: ['service_line_id', 'service_date', 'kind', 'amount', 'allocated_by', 'removed_at'],
  defaultSort: { field: 'service_date', dir: 'desc' },
  hooks: {
    beforeSave: (_ctx, next) => { if (!isSystemWrite(next)) throw badRequest('Link or remove services on the grant’s Services tab.'); },
    beforeDelete: () => { throw badRequest('Remove a service from the grant with a reason. It can’t be deleted.'); },
  },
});

defineObject({
  key: 'funding_flag', label: 'Possible duplicate funding', plural: 'Possible duplicate funding', items: 'Possible duplicate funding flags', group: 'workforce', icon: 'warning', hidden: true, numberPrefix: 'FF', phi: true, stageField: 'status',
  description: `A service billed to a payer and also linked to a grant. The flag reads “${DUPLICATE_FUNDING_MESSAGE}” It doesn’t change anything by itself; a person reviews it.`,
  nameTemplate: '{number}',
  rowFilter: notForTrainees,
  fields: [
    ref('grant_id', 'Grant', 'grant', { readOnly: true }), ref('allocation_id', 'Grant allocation', 'grant_allocation', { readOnly: true }), ref('service_line_id', 'Charge', 'service_line', { readOnly: true }), ref('claim_id', 'Claim', 'claim', { readOnly: true }),
    pick('level', 'Level', 'funding_flag_level', { readOnly: true }), pick('status', 'Status', 'funding_flag_status', { default: 'open', readOnly: true }), text('message', 'Flag', { readOnly: true }), text('detail', 'Detail', { readOnly: true }),
    datetime('raised_at', 'Raised date', { readOnly: true }), pick('resolution', 'Resolution', 'funding_flag_resolution', { readOnly: true }), area('resolution_note', 'Reason', { readOnly: true }), text('clause', 'Grant clause', { readOnly: true }),
    user('resolved_by', 'Resolved by', { readOnly: true }), datetime('resolved_at', 'Resolved date', { readOnly: true }), json('history', 'History', { readOnly: true }),
    pick('proposed_resolution', 'Proposed outcome', 'funding_flag_resolution', { readOnly: true }), area('proposed_note', 'Reason for the proposal', { readOnly: true }), user('proposed_by', 'Proposed by', { readOnly: true }), datetime('proposed_at', 'Proposed date', { readOnly: true }), text('counsel_reference', 'Counsel reference', { readOnly: true }),
    ref('report_id', 'Report to the funder', 'grant_deliverable', { readOnly: true }), date('paid_on', 'Paid after the report', { readOnly: true }), ref('overpayment_id', 'Overpayment', 'overpayment_case', { readOnly: true }),
  ],
  sections: [{ key: 'main', label: 'Flag', columns: 2, fields: ['number', 'message', 'level', 'status', 'grant_id', 'service_line_id', 'claim_id', 'detail', 'raised_at', 'report_id', 'paid_on', 'proposed_resolution', 'proposed_note', 'proposed_by', 'proposed_at', 'resolution', 'resolution_note', 'counsel_reference', 'clause', 'resolved_by', 'resolved_at', 'overpayment_id'] }],
  listColumns: ['number', 'level', 'status', 'grant_id', 'service_line_id', 'claim_id', 'raised_at', 'resolution', 'resolved_by'],
  defaultSort: { field: 'raised_at', dir: 'desc' },
  hooks: {
    beforeSave: (_ctx, next) => { if (!isSystemWrite(next)) throw badRequest('Flags are raised automatically. Resolve them on the Duplicate funding screen.'); },
    beforeDelete: () => { throw badRequest('Flags can’t be deleted.'); },
  },
});

defineObject({
  key: 'funding_source', label: 'Funding source', plural: 'Funding sources', group: 'workforce', icon: 'bank', hidden: true,
  description: 'Funding source',
  nameField: 'name',
  rowFilter: notForTrainees,
  fields: [
    text('name', 'Funding source', { required: true, searchable: true }), pick('type', 'Type', 'funding_source_type', { required: true, default: 'other' }), ref('payer_id', 'Payer', 'payer', { visibleWhen: { field: 'type', in: ['medi_cal_plan'] } }),
    ref('grant_id', 'Grant', 'grant', { readOnly: true }), pick('cost_code', 'Cost code', 'wf_cost_code'), bool('active', 'Active', { default: true }), bool('system_created', 'System created', { readOnly: true }), text('notes', 'Notes'),
  ],
  sections: [{ key: 'main', label: 'Funding source', columns: 2, fields: ['name', 'type', 'payer_id', 'grant_id', 'cost_code', 'active', 'system_created', 'notes'] }],
  listColumns: ['name', 'type', 'payer_id', 'grant_id', 'cost_code', 'active'],
  defaultSort: { field: 'name', dir: 'asc' },
  hooks: {
    beforeSave: async (ctx, next, existing) => {
      if (isSystemWrite(next)) return;
      await requirePermission(ctx, 'funding.manage', 'Your role does not allow you to change funding sources.');
      if (!existing && next.type === 'medi_cal_plan') throw fieldError('type', 'The funding source of a health plan is added by itself when the plan is set up as a payer.');
      if (!existing && next.type === 'grant') throw badRequest('A grant’s funding source is created when the grant is activated.');
      const name = String(next.name ?? '').trim(); if (name && name.toLowerCase() !== String(existing?.name ?? '').trim().toLowerCase() && (await ctx.query(`select 1 from o_funding_source where agency_id = $1 and deleted_at is null and lower(btrim(name)) = lower($2) and ($3::uuid is null or id <> $3)`, [ctx.agencyId, name, existing?.id ?? null])).length) throw fieldError('name', `“${name}” is a funding source already.`);
      if (existing?.system_created && next.type !== undefined && next.type !== existing.type) throw badRequest('The type of this funding source can’t be changed.');
    },
    beforeDelete: async (ctx, existing) => {
      if (existing.system_created) throw badRequest('This funding source can’t be deleted. Mark it inactive instead.');
      // Whatever is coded to it keeps its source: time, expenses and the shares of a charge.
      const [used] = await ctx.query(`select 1 where exists (select 1 from o_staff_time where agency_id = $1 and funding_source_id = $2 and deleted_at is null) or exists (select 1 from o_staff_expense where agency_id = $1 and funding_source_id = $2 and deleted_at is null) or exists (select 1 from o_service_line where agency_id = $1 and funding @> jsonb_build_array(jsonb_build_object('source_id', $3::text)))`, [ctx.agencyId, existing.id, existing.id]);
      if (used) throw badRequest('Time, expenses or charges use this funding source, so it can’t be deleted. Mark it inactive instead.');
    },
  },
});

defineObject({
  key: 'grant_document_item', label: 'Application document', plural: 'Application documents', group: 'workforce', icon: 'file-done', hidden: true, stageField: 'status', dateField: 'due_date',
  description: 'Grant application document',
  nameField: 'name',
  rowFilter: notForTrainees,
  fields: [
    text('name', 'Name', { required: true, searchable: true }), ref('opportunity_id', 'Grant opportunity', 'opportunity'), ref('grant_id', 'Grant', 'grant'),
    bool('required', 'Required', { default: true }), pick('status', 'Status', 'grant_document_status', { default: 'needed', required: true }), date('due_date', 'Due date'), user('assignee_id', 'Owner', { default: '$me' }),
    ref('document_id', 'Document', 'document', { help: 'Do not include member information.' }), text('funder_reference', 'Funder reference', { }), area('notes', 'Notes'), num('position', 'Order'),
  ],
  sections: [{ key: 'main', label: 'Application document', columns: 2, fields: ['name', 'opportunity_id', 'grant_id', 'required', 'status', 'due_date', 'assignee_id', 'document_id', 'funder_reference', 'notes'] }],
  listColumns: ['name', 'required', 'status', 'due_date', 'assignee_id', 'document_id'],
  defaultSort: { field: 'position', dir: 'asc' },
  hooks: {
    beforeSave: async (ctx, next, existing) => {
      if ((next.grant_id ?? existing?.grant_id)) await guardGrant(ctx, next, existing, 'document');
      else await requirePermission(ctx, 'grants.manage', MANAGE_MESSAGE);
      if (!existing && !next.opportunity_id && !next.grant_id) throw badRequest('Select a grant opportunity or a grant.');
    },
  },
});

// Flags decided under the earlier four answers take on today's outcomes. "Taken off the grant" stays. "Allowed by the grant terms" for a service that is only
// reported is "counted for reporting only". Every other answer says nothing certain about who pays, so it is open again for a person, with the old answer in its history.
registerDdl(
  `update o_funding_flag f set resolution = 'reporting_only' from o_grant_allocation a where a.id = f.allocation_id and f.status = 'resolved' and f.resolution = 'allowed_by_terms' and a.kind = 'counts_toward'`,
  `update o_funding_flag f set status = 'open', resolution = null, resolution_note = null, resolved_by = null, resolved_at = null,
      history = coalesce(f.history, '[]'::jsonb) || jsonb_build_array(jsonb_build_object('action', 'reopened', 'by_name', 'SupportSync', 'at', to_char(f.updated_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
        'detail', 'Earlier answer: ' || case f.resolution when 'allowed_by_terms' then 'allowed by the grant terms' when 'escalate' then 'escalated' else 'not the same service' end || '. ' || coalesce(f.resolution_note, '')))
    where f.status = 'resolved' and f.resolution in ('allowed_by_terms', 'not_same_service', 'escalate')`,
);
