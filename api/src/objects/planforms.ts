// Plan forms: a health plan's own fillable forms (referral, assessment, care plan, discontinuation), completed here on
// the plan's PDF. One record per form per version. The rules are in modules/planforms; records change only through it.
import { badRequest } from '../lib/errors.js';
import { definePicklist, defineObject } from '../platform/registry.js';
import { holdsPrivate } from '../modules/planforms/given-alone.js';
import { keepFormClosed } from '../modules/documents/said-alone.js';
import { takeInternal } from '../modules/planforms/internal.js';
import { area, bool, date, datetime, json, num, pick, ref, text, user } from './helpers.js';

const c = (value: string, label: string, color?: string, closed?: boolean) => ({ value, label, color, closed });

// Locked: the software acts on these values.
definePicklist('plan_form_status', 'Plan form status', [
  c('draft', 'Draft', 'default'), c('finalized', 'Final', 'blue'), c('sent', 'Submitted', 'gold'),
  c('acknowledged', 'Acknowledged', 'green', true), c('rejected', 'Rejected by the plan', 'red', true), c('superseded', 'Superseded', 'default', true), c('cancelled', 'Canceled', 'default', true),
], true);
definePicklist('plan_form_review', 'Review', [c('pending', 'Pending review', 'gold'), c('approved', 'Approved', 'green'), c('returned', 'Returned for changes', 'orange')], true);
definePicklist('assessment_source', 'Comprehensive assessment', [c('plan_form', 'On the plan’s own assessment form'), c('agency_form', 'On the agency’s own assessment form')], true);
definePicklist('plan_form_route', 'Submission method', [
  c('portal', 'Plan’s provider portal'), c('secure_email', 'Secure email'), c('fax', 'Fax'), c('phone', 'Phone'), c('mail', 'Mail'), c('in_person', 'Handed over in person'),
], true);
// The agency may add its own. A report counts rejections by it, which the plan’s own sentence cannot give.
definePicklist('plan_form_rejection', 'Rejection reason', [c('missing', 'Something is missing'), c('wrong_edition', 'Wrong form or edition'), c('member_details', 'Member details do not match'), c('coverage', 'Not a member of the plan'), c('criteria', 'Criteria not met'), c('signature', 'Signature missing or not accepted'), c('late', 'Sent too late'), c('duplicate', 'Already on file'), c('other', 'Other')]);
definePicklist('plan_form_answer', 'Plan answer', [c('accepted', 'Accepted', 'green'), c('rejected', 'Rejected', 'red'), c('no_answer', 'No answer', 'default')], true);
definePicklist('plan_form_final', 'Finished as', [c('signed', 'Signed'), c('attested', 'Attested complete')], true);
definePicklist('billing_readiness', 'Billing readiness', [c('ready', 'Ready', 'green'), c('not_ready', 'Not ready', 'orange')], true);
definePicklist('authority_covers', 'What a power of attorney covers', [c('health_care', 'Health care'), c('money', 'Money only'), c('both', 'Health care and money')], true);
definePicklist('plan_accepts', 'Plan’s answer', [c('unknown', 'Not confirmed'), c('yes', 'Yes', 'green'), c('conditions', 'Yes, with conditions', 'green'), c('no', 'No', 'red')], true);
definePicklist('plan_form_set', 'Plan form set', [c('cencal_ecm', 'CenCal Health: Enhanced Care Management forms'), c('none', 'None')], true);

defineObject({
  key: 'plan_form', taggable: true, label: 'Plan form', plural: 'Plan forms', group: 'care', icon: 'file-protect', numberPrefix: 'PF', phi: true, stageField: 'status', dateField: 'sent_at',
  description: 'Plan form',
  nameTemplate: '{number} {form_title}',
  fields: [
    text('form_set', 'Form set', { readOnly: true }), text('form_id', 'Form', { readOnly: true }), text('form_title', 'Form title', { readOnly: true, searchable: true }), text('form_number', 'Form number', { readOnly: true }), text('form_kind', 'Form kind', { readOnly: true }), text('choice_reason', 'Why this form', { readOnly: true, maxLength: 500 }),
    ref('member_id', 'Member', 'member', { readOnly: true }), ref('referral_id', 'Referral', 'referral', { readOnly: true }), ref('episode_id', 'Episode', 'episode', { readOnly: true }),
    ref('payer_id', 'Payer', 'payer', { readOnly: true }), ref('authorization_id', 'Authorization', 'authorization', { readOnly: true }),
    num('version', 'Version', { readOnly: true, default: 1 }), pick('status', 'Status', 'plan_form_status', { default: 'draft', required: true, readOnly: true }),
    json('entries', 'Staff entries', { readOnly: true, sealed: 'whole' }), json('record_values', 'Record values', { readOnly: true, sealed: 'whole' }), text('blank_sha256', 'Blank form hash', { readOnly: true }), text('form_map_id', 'Map', { readOnly: true }), num('form_map_version', 'Map version', { readOnly: true }),
    datetime('finalized_at', 'Finalized date', { readOnly: true }), user('finalized_by', 'Finalized by', { readOnly: true }), text('attestation', 'Attestation', { readOnly: true }),
    // Not known (a form from before this field, or one filled in outside the product) counts as yes for an assessment.
    bool('private_answers', 'Holds answers given in private', { readOnly: true }),
    ref('final_document_id', 'Final document', 'document', { readOnly: true }), text('final_sha256', 'Final document hash', { readOnly: true }), text('signed_how', 'Signature method', { readOnly: true }),
    pick('review_status', 'Review status', 'plan_form_review', { readOnly: true }), user('review_requested_by', 'Submitted for review by', { readOnly: true }), user('reviewed_by', 'Reviewed by', { readOnly: true }), datetime('reviewed_at', 'Review date', { readOnly: true }), area('review_comment', 'Reviewer comments', { readOnly: true }), area('unanswered_reason', 'Reason questions were left blank', { readOnly: true }),
    ref('correction_of_id', 'Corrects', 'plan_form', { readOnly: true }), area('correction_reason', 'Correction reason', { readOnly: true }),
    datetime('sent_at', 'Date submitted', { readOnly: true }), user('sent_by', 'Submitted by', { readOnly: true }), pick('sent_via', 'Submission method', 'plan_form_route', { readOnly: true }), text('sent_reference', 'Confirmation number', { readOnly: true }),
    date('acknowledge_by', 'Acknowledgment due', { readOnly: true }), datetime('acknowledged_at', 'Acknowledgment date', { readOnly: true }), text('ack_reference', 'Acknowledgment reference', { readOnly: true }), user('acknowledged_by', 'Acknowledgment recorded by', { readOnly: true }),
    // A form worked by hand (form_set by_hand): staff fill and sign the plan's own blank outside the product and upload it. The steps, each with its date, person and file, are in by_hand_steps.
    json('by_hand_steps', 'Manual steps', { readOnly: true }), ref('filled_document_id', 'Filled copy', 'document', { readOnly: true }), text('signer_name', 'Signed by', { readOnly: true }), text('signer_credential', 'Signer’s credential', { readOnly: true }), datetime('signed_at', 'Date signed', { readOnly: true }), pick('final_kind', 'Finished as', 'plan_form_final', { readOnly: true }), json('route_exception', 'Another way approved', { readOnly: true }), area('edition_reason', 'Reason the earlier edition was sent', { readOnly: true }), ref('proof_document_id', 'Proof of submission', 'document', { readOnly: true }),
    date('answer_by', 'Plan answer due', { readOnly: true }), pick('answer', 'Plan answer', 'plan_form_answer', { readOnly: true }), date('answered_on', 'Plan answer date', { readOnly: true }), text('answer_reference', 'Plan answer reference', { readOnly: true }), pick('rejection_reason', 'Rejection reason', 'plan_form_rejection', { readOnly: true }), area('answer_note', 'Plan answer details', { readOnly: true }), user('answered_by', 'Plan answer recorded by', { readOnly: true }),
    // Clinical approval, billing readiness and the plan's answer are three things; none is ever set from another (CLIN-098).
    pick('billing_status', 'Billing readiness', 'billing_readiness', { readOnly: true }), user('billing_by', 'Billing readiness recorded by', { readOnly: true }), datetime('billing_at', 'Billing readiness recorded', { readOnly: true }), area('billing_note', 'Billing comments', { readOnly: true }),
  ],
  sections: [
    { key: 'main', label: 'Form', columns: 3, fields: ['number', 'form_title', 'form_number', 'version', 'status', 'member_id', 'referral_id', 'episode_id', 'payer_id', 'authorization_id'] },
    { key: 'final', label: 'Final document', columns: 3, fields: ['review_status', 'review_requested_by', 'reviewed_by', 'reviewed_at', 'review_comment', 'unanswered_reason', 'finalized_at', 'finalized_by', 'final_kind', 'signer_name', 'signer_credential', 'signed_at', 'signed_how', 'attestation', 'filled_document_id', 'final_document_id', 'final_sha256', 'correction_of_id', 'correction_reason'] },
    { key: 'sent', label: 'Submission', columns: 3, fields: ['sent_at', 'sent_by', 'sent_via', 'sent_reference', 'acknowledge_by', 'acknowledged_at', 'ack_reference', 'acknowledged_by', 'proof_document_id', 'answer_by', 'answer', 'answered_on', 'answer_reference', 'answered_by', 'rejection_reason', 'answer_note', 'edition_reason'] },
    { key: 'billing', label: 'Billing readiness', columns: 3, fields: ['billing_status', 'billing_by', 'billing_at', 'billing_note'] },
  ],
  listColumns: ['number', 'form_title', 'member_id', 'version', 'status', 'final_kind', 'finalized_at', 'sent_at', 'acknowledge_by', 'acknowledged_at'],
  defaultSort: { field: 'created_at', dir: 'desc' },
  hooks: {
    beforeSave: (_ctx, next, existing) => {
      if (!takeInternal(next)) throw badRequest('Plan forms are completed on the form itself. Open the form to change it.');
      if (next.entries !== undefined) next.private_answers = holdsPrivate(next.blank_sha256 ?? existing?.blank_sha256, next.entries as Parameters<typeof holdsPrivate>[1]);
    },
    afterSave: (ctx, saved) => keepFormClosed(ctx.agencyId, saved.id),
  },
});
