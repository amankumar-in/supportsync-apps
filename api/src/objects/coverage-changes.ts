// An open question about a member's coverage: what a payer, the plan's file or the member said that does not match the record.
// Nothing on the coverage changes until a person decides here (modules/eligibility/reviews.ts).
import { defineObject, definePicklist as list } from '../platform/registry.js';
import { area, date, datetime, json, multi, pick, ref, text, user } from './helpers.js';

const c = (value: string, label: string, color?: string, closed?: boolean) => ({ value, label, color, closed });
list('coverage_change_status', 'Status', [c('open', 'Open', 'gold'), c('resolved', 'Resolved', 'green', true)], true);
list('coverage_change_kind', 'Change', [
  c('lost_coverage', 'Coverage ended', 'red'), c('not_active', 'Not active', 'red'), c('not_found', 'Member not found', 'red'), c('unclear', 'Answer unclear', 'gold'), c('conflict', 'State and plan disagree', 'red'), c('plan_changed', 'Plan changed', 'orange'), c('managed_care_plan_changed', 'Managed care plan changed', 'orange'),
  c('coverage_end_date', 'End date added', 'orange'), c('regained_coverage', 'Coverage active again', 'blue'), c('new_other_coverage', 'Other coverage found', 'orange'), c('other_coverage_ended', 'Other coverage ended'), c('medicare_started', 'Medicare started', 'orange'), c('medicare_ended', 'Medicare ended', 'orange'), c('medicare_advantage', 'Medicare Advantage plan', 'orange'),
  c('dsnp', 'Dual eligible special needs plan', 'orange'), c('share_of_cost', 'Share of cost', 'orange'), c('aid_code_changed', 'Aid code changed'), c('pcp_changed', 'Primary care provider changed'), c('details', 'Details differ', 'blue'), c('member_reported', 'Reported by the member', 'blue'), c('plan_file_ended', 'Ended in the plan’s file', 'orange'), c('not_verified', 'Not verified', 'gold'),
], true);
list('coverage_change_outcome', 'Outcome', [c('confirmed', 'Change confirmed'), c('payer_error', 'Payer error, no change'), c('no_change', 'Record already right'), c('recheck', 'Checked again'), c('verified', 'Coverage verified')], true);
list('coverage_change_source', 'Source', [c('payer', 'Payer’s answer'), c('portal', 'Checked by hand'), c('plan_file', 'Health plan file'), c('member', 'Member'), c('intake', 'Intake')], true);

defineObject({
  key: 'coverage_change', label: 'Coverage change', plural: 'Coverage changes', group: 'care', icon: 'swap', numberPrefix: 'CC', phi: true, noClone: true, dateField: 'found_on', route: '/eligibility?tab=changes',
  description: 'Coverage changes waiting for a decision', nameTemplate: '{number}',
  fields: [
    ref('member_id', 'Member', 'member', { required: true, readOnly: true }), ref('coverage_id', 'Coverage', 'coverage', { readOnly: true }), ref('payer_id', 'Payer', 'payer', { readOnly: true }), ref('episode_id', 'Episode', 'episode', { readOnly: true }), ref('eligibility_check_id', 'Eligibility check', 'eligibility_check', { readOnly: true }),
    pick('status', 'Status', 'coverage_change_status', { default: 'open', readOnly: true }), multi('kinds', 'Change', 'coverage_change_kind', { readOnly: true }), pick('source', 'Source', 'coverage_change_source', { readOnly: true }), date('found_on', 'Found on', { readOnly: true }), date('service_date', 'Date asked about', { readOnly: true }), date('ended_on', 'Coverage end the source gives', { readOnly: true }),
    area('summary', 'What changed', { readOnly: true }), json('proposals', 'Details that differ', { readOnly: true }), user('owner_user_id', 'Owner'), user('backup_user_id', 'Backup'), datetime('escalated_at', 'Escalated', { readOnly: true }),
    pick('outcome', 'Outcome', 'coverage_change_outcome', { readOnly: true }), area('outcome_note', 'Note', { readOnly: true }), date('resolved_on', 'Resolved on', { readOnly: true }), user('resolved_by', 'Resolved by', { readOnly: true }), ref('new_coverage_id', 'New coverage', 'coverage', { readOnly: true }), text('new_plan_name', 'Plan the source names', { readOnly: true }), json('steps', 'Step history', { readOnly: true }),
  ],
  sections: [
    { key: 'main', label: 'Coverage change', columns: 3, fields: ['number', 'member_id', 'coverage_id', 'payer_id', 'episode_id', 'status', 'kinds', 'source', 'found_on', 'service_date', 'ended_on', 'new_plan_name', 'eligibility_check_id', 'summary', 'owner_user_id', 'backup_user_id'] },
    { key: 'result', label: 'Decision', columns: 3, fields: ['outcome', 'resolved_on', 'resolved_by', 'new_coverage_id', 'outcome_note'] },
  ],
  listColumns: ['number', 'member_id', 'kinds', 'payer_id', 'found_on', 'owner_user_id', 'status', 'outcome'], defaultSort: { field: 'found_on', dir: 'desc' }, hooks: { beforeSave: () => {} },
});
