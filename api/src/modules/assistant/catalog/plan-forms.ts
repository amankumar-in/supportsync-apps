// Assistant catalog: the health plan's own forms (/api/plan-forms).
import { route, skip } from '../catalog.js';

route('GET /api/plan-forms/options', 'list_plan_form_options', 'List plan forms for a case', 'read', 'Lists the health plan\'s forms that apply to a member, referral or case and versions already started.', { fields: { memberId: 'id of the member', referralId: 'id of the referral', episodeId: 'id of the episode', kind: 'comma-separated form kinds' } });
route('POST /api/plan-forms', 'start_plan_form', 'Start a plan form', 'draft', 'Starts a health plan form filled from the records, or returns the open one.', { fields: { formId: 'form id from list_plan_form_options', memberId: 'id of the member', referralId: 'id of the referral', episodeId: 'id of the episode' } });
route('GET /api/plan-forms/statement', 'get_plan_form_statement', 'Get the finalizing statement', 'read', 'Returns the statement a person confirms when finalizing a plan form.');
route('PUT /api/plan-forms/:id/entries', 'save_plan_form_entries', 'Fill in a plan form', 'draft', 'Saves typed text and checkboxes on a draft plan form. id: the plan form.', { fields: { text: 'box name from get_plan_form_boxes to text', checks: 'box name to the value of the choice' } });
route('POST /api/plan-forms/:id/bring-in-care-plan', 'bring_care_plan_into_form', 'Bring the care plan into a form', 'draft', 'Copies care plan goals into a draft care plan form. id: the plan form.');
route('POST /api/plan-forms/:id/review/request', 'request_plan_form_review', 'Send an assessment form for review', 'change', 'Sends a draft assessment form to a reviewer. Unanswered questions need a reason. id: the plan form.', { fields: { reviewerId: 'user id of the reviewer' } });
route('POST /api/plan-forms/:id/review/withdraw', 'withdraw_plan_form_review', 'Withdraw a plan form review', 'change', 'Takes a form back from review. id: the plan form.');
route('POST /api/plan-forms/:id/review/decide', 'review_plan_form', 'Approve or return a plan form', 'final', 'The reviewer approves or returns a form waiting for review. id: the plan form.');
route('POST /api/plan-forms/:id/correct', 'correct_plan_form', 'Start a correction of a plan form', 'draft', 'Creates a new draft version of a finalized or sent form, with the reason. id: the plan form.');
route('POST /api/plan-forms/:id/send', 'record_plan_form_sent', 'Record a plan form as sent', 'final', 'Records that a finalized form was sent to the plan; it does not transmit it. It can be recorded once per version. id: the plan form.', { fields: { via: 'portal, secure_email, fax, phone, mail or in_person', sentAt: 'ISO date and time' } });
route('POST /api/plan-forms/:id/acknowledge', 'record_plan_form_confirmation', 'Record the plan\'s confirmation', 'final', 'Records the plan\'s confirmation reference for a sent form. id: the plan form.', { fields: { at: 'ISO date and time' } });
route('POST /api/plan-forms/:id/reject', 'record_plan_form_rejection', 'Record the plan’s rejection', 'final', 'Records that the plan rejected a sent form. That version cannot be sent again. id: the plan form.', { fields: { reason: 'what the plan said', at: 'ISO date and time' } });
route('POST /api/plan-forms/:id/billing-readiness', 'record_assessment_billing_readiness', 'Record billing readiness', 'change', 'Records whether an assessment is ready for billing. It changes neither clinical approval nor plan acceptance. id: the plan form.', { fields: { status: 'ready or not_ready', note: 'what is missing' } });
route('POST /api/plan-forms/:id/cancel', 'cancel_plan_form', 'Cancel a plan form', 'final', 'Cancels a plan form, with a reason. id: the plan form.');
route('POST /api/plan-forms/holds/:id/clear', 'clear_plan_form_hold', 'Clear a hold on a form', 'final', 'Records how the cause of a hold was resolved; it must no longer be there. id: the hold.', { fields: { how: 'how it was resolved' } });

skip('the person signs on the screen', 'POST /api/plan-forms/:id/finalize', 'POST /api/plan-forms/:id/signing');
skip('get_plan_form_boxes gives the same boxes without their place on the page', 'GET /api/plan-forms/:id');
skip('file upload', 'POST /api/plan-forms/blanks', 'POST /api/plan-forms/own-blanks');
skip('file download', 'GET /api/plan-forms/:id/blank', 'GET /api/plan-forms/:id/pdf', 'GET /api/plan-forms/own-blanks/:id/file');
