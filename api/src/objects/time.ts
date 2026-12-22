// Staff time: clock entries, time cards per pay period, staff time by funding source, and mileage and expenses. Time cards
// (attendance) and staff time (what the hours were spent on) are separate records. Entries are written only by the clock and the
// time card actions, which keep every earlier value; nothing here holds a member's name.
// Precedent: BambooHR Time Tracking (clock, timesheet, approvals, payroll export), Harvest (weekly staff time grid) and
// BambooHR expense entry.
import type { Ctx } from '../lib/context.js';
import { badRequest } from '../lib/errors.js';
import { defineObject, definePicklist as list } from '../platform/registry.js';
import type { ObjectHooks } from '../platform/types.js';
import { isSystemWrite } from './clinical.js';
import { bool, date, datetime, money, num, pick, ref, text, user } from './helpers.js';

const c = (value: string, label: string, color?: string, closed?: boolean) => ({ value, label, color, closed });
list('time_kind', 'Time entry type', [c('work', 'Work'), c('meal', 'Meal period')], true);
list('time_source', 'Time entry source', [c('clock', 'Clock'), c('staff', 'Entered by the staff member'), c('manager', 'Entered by an approver')], true);
list('time_entry_status', 'Time entry status', [c('open', 'Running', 'blue'), c('closed', 'Complete', 'default'), c('void', 'Voided', 'default', true)], true);
list('time_place', 'Work location', [c('office', 'Office'), c('field', 'Field'), c('home', 'Home')]);
list('time_card_status', 'Time card status', [c('open', 'Open', 'default'), c('submitted', 'Submitted', 'gold'), c('returned', 'Returned', 'orange'), c('approved', 'Approved', 'green', true)], true);
list('staff_activity', 'Staff activity', [c('member_services', 'Member services'), c('outreach', 'Outreach'), c('documentation', 'Documentation'), c('travel', 'Travel'), c('training', 'Training'), c('supervision', 'Supervision'), c('meetings', 'Meetings'), c('administration', 'Administration'), c('other', 'Other')]);
list('staff_expense_type', 'Expense type', [c('mileage', 'Mileage'), c('parking', 'Parking and tolls'), c('transit', 'Transit and ride share'), c('lodging', 'Lodging'), c('meals', 'Meals'), c('supplies', 'Supplies'), c('training', 'Training and fees'), c('other', 'Other')]);
list('staff_expense_status', 'Expense status', [c('draft', 'Draft', 'default'), c('submitted', 'Submitted', 'gold'), c('returned', 'Returned', 'orange'), c('approved', 'Approved', 'green', true)], true);

/** People see their own rows, supervisors those of the people they supervise, and time managers everyone's. */
const ownOrTeam = (ctx: Ctx, param: (value: unknown) => string) => (ctx.can('time.manage') ? null
  : `(t.user_id = ${param(ctx.user.id)} or t.user_id in (select user_id from staff_account where agency_id = ${param(ctx.agency.id)} and supervisor_user_id = ${param(ctx.user.id)}))`);
const through = (where: string): ObjectHooks => ({
  beforeSave: (_ctx, next) => { if (!isSystemWrite(next)) throw badRequest(`Change this on ${where}.`); },
  beforeDelete: () => { throw badRequest(`This cannot be deleted. Change it on ${where}.`); },
});

defineObject({
  key: 'time_entry', label: 'Time entry', plural: 'Time entries', group: 'workforce', icon: 'clock-circle', hidden: true, noClone: true, dateField: 'day', stageField: 'status', route: '/workforce/time', ownAccessRule: true,
  description: 'Clock entry', nameTemplate: '{day} {kind}',
  fields: [
    user('user_id', 'Staff member', { required: true }), date('day', 'Date', { required: true }), pick('kind', 'Type', 'time_kind', { required: true, default: 'work' }), datetime('start_at', 'Start', { required: true }), datetime('end_at', 'End'),
    pick('status', 'Status', 'time_entry_status', { default: 'open' }), pick('source', 'Source', 'time_source', { default: 'clock' }), pick('place', 'Work location', 'time_place'), ref('site_id', 'Site', 'site'), text('void_reason', 'Void reason'),
  ],
  sections: [{ key: 'main', label: 'Time entry', columns: 3, fields: ['user_id', 'day', 'kind', 'start_at', 'end_at', 'status', 'source', 'place', 'site_id', 'void_reason'] }],
  listColumns: ['user_id', 'day', 'kind', 'start_at', 'end_at', 'status', 'source'], defaultSort: { field: 'start_at', dir: 'desc' }, rowFilter: ownOrTeam, hooks: through('the time card'),
});
defineObject({
  key: 'time_card', label: 'Time card', plural: 'Time cards', group: 'workforce', icon: 'schedule', hidden: true, noClone: true, dateField: 'period_start', stageField: 'status', route: '/workforce/time', ownAccessRule: true,
  description: 'Time card', nameTemplate: '{period_start} to {period_end}',
  fields: [
    user('user_id', 'Staff member', { required: true }), date('period_start', 'Period start', { required: true }), date('period_end', 'Period end', { required: true }), pick('status', 'Status', 'time_card_status', { default: 'open' }),
    num('regular_minutes', 'Regular minutes'), num('overtime_minutes', 'Overtime minutes'), num('double_minutes', 'Double time minutes'), num('off_minutes', 'Time off and holiday minutes'), num('meal_premiums', 'Meal period premiums'),
    datetime('submitted_at', 'Submitted'), user('approved_by', 'Approved by'), datetime('approved_at', 'Approved'), text('return_note', 'Return note'), datetime('exported_at', 'Exported'), bool('reopened', 'Reopened after export'),
  ],
  sections: [{ key: 'main', label: 'Time card', columns: 3, fields: ['user_id', 'period_start', 'period_end', 'status', 'regular_minutes', 'overtime_minutes', 'double_minutes', 'off_minutes', 'meal_premiums', 'submitted_at', 'approved_by', 'approved_at', 'return_note', 'exported_at', 'reopened'] }],
  listColumns: ['user_id', 'period_start', 'period_end', 'status', 'regular_minutes', 'overtime_minutes', 'double_minutes', 'approved_by'], defaultSort: { field: 'period_start', dir: 'desc' }, rowFilter: ownOrTeam, hooks: through('the time card'),
});
defineObject({
  key: 'staff_time', label: 'Staff time', plural: 'Staff time', group: 'workforce', icon: 'pie-chart', hidden: true, noClone: true, dateField: 'date', route: '/workforce/time', ownAccessRule: true,
  description: 'Hours by activity and funding source', nameTemplate: '{date} {activity}',
  fields: [
    user('user_id', 'Staff member', { required: true }), date('date', 'Date', { required: true }), pick('activity', 'Activity', 'staff_activity', { required: true }), num('minutes', 'Minutes', { required: true }), ref('funding_source_id', 'Funding source', 'funding_source', { required: true }),
    ref('program_id', 'Program', 'program'), text('cost_code', 'Cost code', { maxLength: 40 }), text('note', 'Note', { maxLength: 300 }),
  ],
  sections: [{ key: 'main', label: 'Staff time', columns: 3, fields: ['user_id', 'date', 'activity', 'minutes', 'funding_source_id', 'program_id', 'cost_code', 'note'] }],
  listColumns: ['user_id', 'date', 'activity', 'minutes', 'funding_source_id', 'program_id', 'cost_code'], defaultSort: { field: 'date', dir: 'desc' }, rowFilter: ownOrTeam, hooks: through('Staff time'),
});
defineObject({
  key: 'staff_expense', label: 'Expense', plural: 'Expenses', group: 'workforce', icon: 'car', hidden: true, noClone: true, numberPrefix: 'EXP', dateField: 'date', stageField: 'status', route: '/workforce/expenses', ownAccessRule: true,
  description: 'Mileage and expenses', nameTemplate: '{number}',
  fields: [
    user('user_id', 'Staff member', { required: true }), pick('type', 'Type', 'staff_expense_type', { required: true }), date('date', 'Date', { required: true }), text('description', 'Purpose', { required: true, maxLength: 300 }), text('from_place', 'From', { maxLength: 200 }), text('to_place', 'To', { maxLength: 200 }),
    num('miles', 'Miles'), num('rate', 'Rate per mile'), money('amount', 'Amount', { required: true }), ref('funding_source_id', 'Funding source', 'funding_source', { required: true }), ref('program_id', 'Program', 'program'), text('cost_code', 'Cost code', { maxLength: 40 }),
    ref('calendar_event_id', 'Appointment', 'calendar_event'), ref('note_id', 'Note', 'note'), text('receipt_name', 'Receipt'), text('receipt_sha256', 'Receipt fingerprint'), text('receipt_mime', 'Receipt file type'), pick('status', 'Status', 'staff_expense_status', { default: 'draft' }),
    datetime('submitted_at', 'Submitted'), user('decided_by', 'Decided by'), datetime('decided_at', 'Decision date'), text('decision_note', 'Approver note'), ref('grant_expense_id', 'Grant spending entry', 'grant_expense'), datetime('exported_at', 'Exported'),
  ],
  sections: [{ key: 'main', label: 'Expense', columns: 3, fields: ['number', 'user_id', 'type', 'date', 'description', 'from_place', 'to_place', 'miles', 'rate', 'amount', 'funding_source_id', 'program_id', 'cost_code', 'calendar_event_id', 'note_id', 'receipt_name', 'status', 'submitted_at', 'decided_by', 'decided_at', 'decision_note', 'grant_expense_id', 'exported_at'] }],
  listColumns: ['number', 'user_id', 'type', 'date', 'description', 'miles', 'amount', 'status'], defaultSort: { field: 'date', dir: 'desc' }, rowFilter: ownOrTeam, hooks: through('Expenses'),
});
