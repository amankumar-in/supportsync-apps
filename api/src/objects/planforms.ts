// Plan forms: a health plan's own fillable forms (referral, assessment, care plan, discontinuation), completed here on
// the plan's PDF. One record per form per version. The rules are in modules/planforms; records change only through it.
import { badRequest } from '../lib/errors.js';
import { definePicklist, defineObject } from '../platform/registry.js';
import { takeInternal } from '../modules/planforms/internal.js';
import { area, date, datetime, json, num, pick, ref, text, user } from './helpers.js';

const c = (value: string, label: string, color?: string, closed?: boolean) => ({ value, label, color, closed });

// Locked: the software acts on these values.
definePicklist('plan_form_status', 'Plan form status', [
  c('draft', 'Draft', 'default'), c('finalized', 'Final', 'blue'), c('sent', 'Submitted', 'gold'),
  c('acknowledged', 'Acknowledged', 'green', true), c('rejected', 'Rejected by the plan', 'red'), c('superseded', 'Superseded', 'default', true), c('cancelled', 'Canceled', 'default', true),
], true);
definePicklist('plan_form_review', 'Review', [c('pending', 'Pending review', 'gold'), c('approved', 'Approved', 'green'), c('returned', 'Returned for changes', 'orange')], true);
definePicklist('assessment_source', 'Comprehensive assessment', [c('plan_form', 'On the plan’s own assessment form'), c('agency_form', 'On the agency’s own assessment form')], true);
definePicklist('billing_readiness', 'Billing readiness', [c('ready', 'Ready', 'green'), c('not_ready', 'Not ready', 'orange')], true);
definePicklist('plan_form_route', 'Submission method', [
  c('portal', 'Plan’s provider portal'), c('secure_email', 'Secure email'), c('fax', 'Fax'), c('phone', 'Phone'), c('mail', 'Mail'), c('in_person', 'Handed over in person'),
], true);
definePicklist('plan_form_set', 'Plan form set', [c('cencal_ecm', 'CenCal Health: Enhanced Care Management forms'), c('none', 'None')], true);

defineObject({
  key: 'plan_form', label: 'Plan form', plural: 'Plan forms', group: 'care', icon: 'file-protect', numberPrefix: 'PF', phi: true, stageField: 'status', dateField: 'sent_at',
  description: 'Plan form',
  nameTemplate: '{number} {form_title}',
  fields: [
    text('form_set', 'Form set', { readOnly: true }), text('form_id', 'Form', { readOnly: true }), text('form_title', 'Form title', { readOnly: true, searchable: true }), text('form_number', 'Form number', { readOnly: true }), text('form_kind', 'Form kind', { readOnly: true }),
    ref('member_id', 'Member', 'member', { readOnly: true }), ref('referral_id', 'Referral', 'referral', { readOnly: true }), ref('episode_id', 'Episode', 'episode', { readOnly: true }),
    ref('payer_id', 'Payer', 'payer', { readOnly: true }), ref('authorization_id', 'Authorization', 'authorization', { readOnly: true }),
    num('version', 'Version', { readOnly: true, default: 1 }), pick('status', 'Status', 'plan_form_status', { default: 'draft', required: true, readOnly: true }),
    json('entries', 'Staff entries', { readOnly: true }), json('record_values', 'Record values', { readOnly: true }), text('blank_sha256', 'Blank form hash', { readOnly: true }),
    datetime('finalized_at', 'Finalized date', { readOnly: true }), user('finalized_by', 'Finalized by', { readOnly: true }), text('attestation', 'Attestation', { readOnly: true }),
    ref('final_document_id', 'Final document', 'document', { readOnly: true }), text('final_sha256', 'Final document hash', { readOnly: true }), text('signed_how', 'Signature method', { readOnly: true }),
    pick('review_status', 'Review status', 'plan_form_review', { readOnly: true }), user('review_requested_by', 'Submitted for review by', { readOnly: true }), user('reviewed_by', 'Reviewed by', { readOnly: true }), datetime('reviewed_at', 'Review date', { readOnly: true }), area('review_comment', 'Reviewer comments', { readOnly: true }), area('unanswered_reason', 'Reason questions were left blank', { readOnly: true }),
    ref('correction_of_id', 'Corrects', 'plan_form', { readOnly: true }), area('correction_reason', 'Correction reason', { readOnly: true }),
    datetime('sent_at', 'Date submitted', { readOnly: true }), user('sent_by', 'Submitted by', { readOnly: true }), pick('sent_via', 'Submission method', 'plan_form_route', { readOnly: true }), text('sent_reference', 'Confirmation number', { readOnly: true }),
    date('acknowledge_by', 'Acknowledgment due', { readOnly: true }), datetime('acknowledged_at', 'Acknowledgment date', { readOnly: true }), text('ack_reference', 'Acknowledgment reference', { readOnly: true }), user('acknowledged_by', 'Acknowledgment recorded by', { readOnly: true }),
    datetime('rejected_at', 'Rejection date', { readOnly: true }), user('rejected_by', 'Rejection recorded by', { readOnly: true }), area('reject_reason', 'Plan’s reason', { readOnly: true }),
    pick('billing_status', 'Billing readiness', 'billing_readiness', { readOnly: true }), user('billing_by', 'Billing readiness recorded by', { readOnly: true }), datetime('billing_at', 'Billing readiness date', { readOnly: true }), area('billing_note', 'Billing comments', { readOnly: true }),
  ],
  sections: [
    { key: 'main', label: 'Form', columns: 3, fields: ['number', 'form_title', 'form_number', 'version', 'status', 'member_id', 'referral_id', 'episode_id', 'payer_id', 'authorization_id'] },
    { key: 'final', label: 'Final document', columns: 3, fields: ['review_status', 'review_requested_by', 'reviewed_by', 'reviewed_at', 'review_comment', 'unanswered_reason', 'finalized_at', 'finalized_by', 'signed_how', 'attestation', 'final_document_id', 'final_sha256', 'correction_of_id', 'correction_reason'] },
    { key: 'sent', label: 'Submission', columns: 3, fields: ['sent_at', 'sent_by', 'sent_via', 'sent_reference', 'acknowledge_by', 'acknowledged_at', 'ack_reference', 'acknowledged_by', 'rejected_at', 'rejected_by', 'reject_reason'] },
    { key: 'billing', label: 'Billing readiness', columns: 3, fields: ['billing_status', 'billing_by', 'billing_at', 'billing_note'] },
  ],
  listColumns: ['number', 'form_title', 'member_id', 'version', 'status', 'finalized_at', 'sent_at', 'acknowledge_by', 'acknowledged_at'],
  defaultSort: { field: 'created_at', dir: 'desc' },
  hooks: {
    beforeSave: (_ctx, next) => {
      if (!takeInternal(next)) throw badRequest('Plan forms are completed on the form itself. Open the form to change it.');
    },
  },
});
