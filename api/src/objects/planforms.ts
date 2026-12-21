// Plan forms: a health plan's own fillable forms (referral, assessment, care plan, discontinuation), completed here on
// the plan's PDF. One record per form per version. The rules are in modules/planforms; records change only through it.
import { badRequest } from '../lib/errors.js';
import { definePicklist, defineObject } from '../platform/registry.js';
import { takeInternal } from '../modules/planforms/internal.js';
import { area, date, datetime, json, num, pick, ref, text, user } from './helpers.js';

const c = (value: string, label: string, color?: string, closed?: boolean) => ({ value, label, color, closed });

// Locked: the software acts on these values.
definePicklist('plan_form_status', 'Plan form status', [
  c('draft', 'Draft', 'default'), c('finalized', 'Final, not sent', 'blue'), c('sent', 'Sent, waiting for confirmation', 'gold'),
  c('acknowledged', 'Plan confirmed receipt', 'green', true), c('superseded', 'Replaced by a correction', 'default', true), c('cancelled', 'Cancelled', 'default', true),
], true);
definePicklist('plan_form_review', 'Review', [c('pending', 'Waiting for review', 'gold'), c('approved', 'Approved', 'green'), c('returned', 'Returned for changes', 'orange')], true);
definePicklist('assessment_source', 'Comprehensive assessment', [c('plan_form', 'On the plan’s own assessment form'), c('agency_form', 'On the agency’s own assessment form')], true);
definePicklist('plan_form_route', 'Sent through', [
  c('portal', 'Plan’s provider portal'), c('secure_email', 'Secure email'), c('fax', 'Fax'), c('phone', 'Phone'), c('mail', 'Mail'), c('in_person', 'Handed over in person'),
], true);
definePicklist('plan_form_set', 'Plan form set', [c('cencal_ecm', 'CenCal Health: Enhanced Care Management forms'), c('none', 'None')], true);

defineObject({
  key: 'plan_form', label: 'Plan form', plural: 'Plan forms', group: 'care', icon: 'file-protect', numberPrefix: 'PF', phi: true, stageField: 'status', dateField: 'sent_at',
  description: 'A health plan’s own form for a member, completed on the plan’s PDF: drafted from verified records, finalized by a person, sent and confirmed.',
  nameTemplate: '{number} {form_title}',
  fields: [
    text('form_set', 'Form set', { readOnly: true }), text('form_id', 'Form', { readOnly: true }), text('form_title', 'Form title', { readOnly: true, searchable: true }), text('form_number', 'Printed form number', { readOnly: true }), text('form_kind', 'Kind of form', { readOnly: true }),
    ref('member_id', 'Member', 'member', { readOnly: true }), ref('referral_id', 'Referral', 'referral', { readOnly: true }), ref('episode_id', 'Episode', 'episode', { readOnly: true }),
    ref('payer_id', 'Payer', 'payer', { readOnly: true }), ref('authorization_id', 'Authorization', 'authorization', { readOnly: true }),
    num('version', 'Version', { readOnly: true, default: 1 }), pick('status', 'Status', 'plan_form_status', { default: 'draft', required: true, readOnly: true }),
    json('entries', 'What staff entered', { readOnly: true }), json('record_values', 'What came from records', { readOnly: true }), text('blank_sha256', 'Blank form fingerprint', { readOnly: true }),
    datetime('finalized_at', 'Finalized', { readOnly: true }), user('finalized_by', 'Finalized by', { readOnly: true }), text('attestation', 'Statement at finalizing', { readOnly: true }),
    ref('final_document_id', 'Final copy', 'document', { readOnly: true }), text('final_sha256', 'Final copy fingerprint', { readOnly: true }), text('signed_how', 'How it was signed', { readOnly: true }),
    pick('review_status', 'Review', 'plan_form_review', { readOnly: true }), user('review_requested_by', 'Sent for review by', { readOnly: true }), user('reviewed_by', 'Reviewed by', { readOnly: true }), datetime('reviewed_at', 'Reviewed', { readOnly: true }), area('review_comment', 'Reviewer’s comment', { readOnly: true }),
    ref('correction_of_id', 'Corrects', 'plan_form', { readOnly: true }), area('correction_reason', 'Reason for the correction', { readOnly: true }),
    datetime('sent_at', 'Sent', { readOnly: true }), user('sent_by', 'Sent by', { readOnly: true }), pick('sent_via', 'Sent through', 'plan_form_route', { readOnly: true }), text('sent_reference', 'Confirmation or reference from sending', { readOnly: true }),
    date('acknowledge_by', 'Confirmation expected by', { readOnly: true }), datetime('acknowledged_at', 'Plan confirmed receipt', { readOnly: true }), text('ack_reference', 'Plan’s confirmation reference', { readOnly: true }), user('acknowledged_by', 'Confirmation recorded by', { readOnly: true }),
  ],
  sections: [
    { key: 'main', label: 'Form', columns: 3, fields: ['number', 'form_title', 'form_number', 'version', 'status', 'member_id', 'referral_id', 'episode_id', 'payer_id', 'authorization_id'] },
    { key: 'final', label: 'Final copy', columns: 3, fields: ['review_status', 'review_requested_by', 'reviewed_by', 'reviewed_at', 'review_comment', 'finalized_at', 'finalized_by', 'signed_how', 'attestation', 'final_document_id', 'final_sha256', 'correction_of_id', 'correction_reason'] },
    { key: 'sent', label: 'Sending', columns: 3, fields: ['sent_at', 'sent_by', 'sent_via', 'sent_reference', 'acknowledge_by', 'acknowledged_at', 'ack_reference', 'acknowledged_by'] },
  ],
  listColumns: ['number', 'form_title', 'member_id', 'version', 'status', 'finalized_at', 'sent_at', 'acknowledge_by', 'acknowledged_at'],
  defaultSort: { field: 'created_at', dir: 'desc' },
  hooks: {
    beforeSave: (_ctx, next) => {
      if (!takeInternal(next)) throw badRequest('Plan forms are completed on the form itself. Open the form to change it.');
    },
  },
});
