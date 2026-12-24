// An open question about a member's coverage: what a payer, the plan's file or the member said that does not match the record.
// Nothing on the coverage changes until a person decides here (modules/eligibility/reviews.ts).
import { badRequest } from '../lib/errors.js';
import { defineObject, definePicklist as list } from '../platform/registry.js';
import { area, date, datetime, json, multi, num, pick, ref, text, user } from './helpers.js';

const c = (value: string, label: string, color?: string, closed?: boolean) => ({ value, label, color, closed });
list('coverage_change_status', 'Status', [c('open', 'Open', 'gold'), c('resolved', 'Resolved', 'green', true)], true);
list('coverage_change_kind', 'Change', [
  c('lost_coverage', 'Coverage ended', 'red'), c('not_active', 'Inactive', 'red'), c('not_found', 'Member not found', 'red'), c('unclear', 'Answer unclear', 'gold'), c('conflict', 'State and plan disagree', 'red'), c('plan_changed', 'Plan changed', 'orange'), c('managed_care_plan_changed', 'Managed care plan changed', 'orange'),
  c('coverage_end_date', 'End date added', 'orange'), c('regained_coverage', 'Coverage active again', 'blue'), c('new_other_coverage', 'Other coverage found', 'orange'), c('other_coverage_ended', 'Other coverage ended'), c('medicare_started', 'Medicare started', 'orange'), c('medicare_ended', 'Medicare ended', 'orange'), c('medicare_advantage', 'Medicare Advantage plan', 'orange'),
  c('dsnp', 'Dual eligible special needs plan', 'orange'), c('share_of_cost', 'Share of cost', 'orange'), c('aid_code_changed', 'Aid code changed'), c('pcp_changed', 'Primary care provider changed'), c('details', 'Details differ', 'blue'), c('member_reported', 'Reported by the member', 'blue'), c('plan_file_ended', 'Ended in the plan’s file', 'orange'), c('plan_file_new', 'Coverage listed in the plan’s file', 'blue'), c('not_verified', 'Not verified', 'gold'),
], true);
list('coverage_change_outcome', 'Outcome', [c('confirmed', 'Change confirmed'), c('payer_error', 'Payer error, no change'), c('no_change', 'Record already right'), c('recheck', 'Checked again'), c('verified', 'Coverage verified')], true);
list('coverage_change_source', 'Source', [c('payer', 'Payer’s answer'), c('portal', 'Checked manually'), c('plan_file', 'Health plan file'), c('member', 'Member'), c('intake', 'Intake')], true);

defineObject({
  key: 'coverage_change', label: 'Coverage change', plural: 'Coverage changes', group: 'care', icon: 'swap', numberPrefix: 'CC', phi: true, noClone: true, dateField: 'found_on', route: '/eligibility?tab=changes',
  description: 'Coverage changes waiting for a decision', nameTemplate: '{number}',
  fields: [
    ref('member_id', 'Member', 'member', { required: true, readOnly: true }), ref('coverage_id', 'Coverage', 'coverage', { readOnly: true }), ref('payer_id', 'Payer', 'payer', { readOnly: true }), ref('episode_id', 'Episode', 'episode', { readOnly: true }), ref('eligibility_check_id', 'Eligibility check', 'eligibility_check', { readOnly: true }),
    pick('status', 'Status', 'coverage_change_status', { default: 'open', readOnly: true }), multi('kinds', 'Change', 'coverage_change_kind', { readOnly: true }), pick('source', 'Source', 'coverage_change_source', { readOnly: true }), date('found_on', 'Found on', { readOnly: true }), date('service_date', 'Date asked about', { readOnly: true }), date('ended_on', 'Coverage end the source gives', { readOnly: true }),
    area('summary', 'What changed', { readOnly: true }), json('proposals', 'Details that differ', { readOnly: true, sealed: 'whole' }), json('new_coverage', 'Coverage the file lists', { readOnly: true, sealed: 'whole' }), user('owner_user_id', 'Owner'), user('backup_user_id', 'Backup'), datetime('escalated_at', 'Escalated', { readOnly: true }),
    pick('outcome', 'Outcome', 'coverage_change_outcome', { readOnly: true }), area('outcome_note', 'Note', { readOnly: true }), date('resolved_on', 'Resolved on', { readOnly: true }), user('resolved_by', 'Resolved by', { readOnly: true }), ref('new_coverage_id', 'New coverage', 'coverage', { readOnly: true }), text('new_plan_name', 'Plan reported by source', { readOnly: true }), json('steps', 'Step history', { readOnly: true }),
  ],
  sections: [
    { key: 'main', label: 'Coverage change', columns: 3, fields: ['number', 'member_id', 'coverage_id', 'payer_id', 'episode_id', 'status', 'kinds', 'source', 'found_on', 'service_date', 'ended_on', 'new_plan_name', 'eligibility_check_id', 'summary', 'owner_user_id', 'backup_user_id'] },
    { key: 'result', label: 'Decision', columns: 3, fields: ['outcome', 'resolved_on', 'resolved_by', 'new_coverage_id', 'outcome_note'] },
  ],
  listColumns: ['number', 'member_id', 'kinds', 'payer_id', 'found_on', 'owner_user_id', 'status', 'outcome'], defaultSort: { field: 'found_on', dir: 'desc' }, hooks: { beforeSave: () => {} },
});

// A signed service that no authorization covers. Only a person settles it (modules/casework/auth-use.ts).
defineObject({
  key: 'auth_flag', label: 'Service outside authorization', plural: 'Services outside authorization', group: 'care', icon: 'flag', numberPrefix: 'OA', phi: true, noClone: true, hidden: true, dateField: 'service_date', route: '/authorizations?show=outside',
  description: 'Services given without an authorization', nameTemplate: '{number}',
  fields: [
    ref('member_id', 'Member', 'member', { required: true, readOnly: true }), ref('payer_id', 'Payer', 'payer', { readOnly: true }), ref('episode_id', 'Episode', 'episode', { readOnly: true }), ref('service_line_id', 'Charge', 'service_line', { readOnly: true }), ref('note_id', 'Note', 'note', { readOnly: true }),
    date('service_date', 'Date of service', { readOnly: true }), pick('why', 'Reason', 'auth_flag_why', { readOnly: true }), pick('state', 'Status', 'auth_flag_state', { default: 'open', readOnly: true }), date('found_on', 'Found on', { readOnly: true }), ref('authorization_id', 'Linked authorization', 'authorization', { readOnly: true }),
    date('cleared_on', 'Settled on', { readOnly: true }), user('cleared_by', 'Settled by', { readOnly: true }), pick('basis', 'Basis', 'auth_flag_basis', { readOnly: true }), text('reason', 'Reference', { readOnly: true }),
  ],
  sections: [{ key: 'main', label: 'Service', columns: 3, fields: ['number', 'member_id', 'payer_id', 'episode_id', 'service_line_id', 'note_id', 'service_date', 'why', 'state', 'found_on', 'authorization_id', 'cleared_on', 'cleared_by', 'basis', 'reason'] }],
  listColumns: ['number', 'member_id', 'service_date', 'why', 'state', 'service_line_id', 'authorization_id', 'cleared_by'], defaultSort: { field: 'service_date', dir: 'desc' }, hooks: { beforeSave: () => {} },
});

// What lets an agency start ECM before the plan decides: only what the plan confirmed, with its evidence (ELIG-240).
defineObject({
  key: 'streamlined_arrangement', label: 'Streamlined arrangement', plural: 'Streamlined arrangements', group: 'setup', icon: 'thunderbolt',
  description: 'Plans that let this agency start ECM before they decide', nameTemplate: '{provider_type}',
  fields: [
    ref('payer_id', 'Health plan', 'payer', { required: true }), multi('populations', 'ECM populations of focus', 'ecm_population', { help: 'Leave empty when it covers every population.' }), text('provider_type', 'Provider type that qualifies', { required: true, maxLength: 200 }), num('days', 'Days the period lasts', { required: true, default: 30, min: 1, max: 90 }),
    date('effective_from', 'Effective from', { required: true }), date('effective_to', 'Effective to'), date('confirmed_on', 'Confirmed by the plan on'), text('evidence', 'Evidence', { help: 'The contract section, letter or email that confirms it.' }), ref('document_id', 'Document', 'document'),
  ],
  sections: [{ key: 'main', label: 'Arrangement', columns: 2, fields: ['payer_id', 'provider_type', 'populations', 'days', 'effective_from', 'effective_to', 'confirmed_on', 'evidence', 'document_id'] }],
  listColumns: ['payer_id', 'provider_type', 'populations', 'effective_from', 'effective_to', 'confirmed_on'],
  hooks: { beforeSave: (_ctx, next, existing) => {
    const v = (k: string) => (next[k] !== undefined ? next[k] : existing?.[k]);
    if (v('confirmed_on') && !v('evidence') && !v('document_id')) throw badRequest('Evidence is required. Record where the plan confirmed this arrangement.');
    if (v('effective_to') && String(v('effective_to')) < String(v('effective_from'))) throw badRequest('Effective to: enter a day on or after it begins.');
  } },
});
