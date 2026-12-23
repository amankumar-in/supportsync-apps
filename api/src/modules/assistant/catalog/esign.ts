// Assistant catalog: staff e-signature routes (/api/esign).
import { route, skip } from '../catalog.js';

route('GET /api/esign/inbox', 'get_signature_inbox', 'Get signature requests needing attention', 'read', 'Lists signature requests waiting on staff or signers.');
route('GET /api/esign/suggest', 'list_suggested_signers', 'Suggest signers for a member', 'read', 'Lists likely signers for a member.', { fields: { member: 'member id' } });
route('POST /api/esign/requests', 'create_signature_request', 'Set up a signature request', 'draft', 'Creates a signature request from a document or template. Nothing goes to signers until it is sent.', { fields: { document_id: 'id of the document', template_id: 'id of the template', record_id: 'id of the related record', signers: 'who signs: kind member, helper, staff or outside, with name' } });
route('GET /api/esign/requests/:id', 'get_signature_request', 'Get a signature request', 'read', 'Returns a signature request with its signers, fields and progress. id: the request.');
route('PUT /api/esign/requests/:id', 'update_signature_request', 'Change a signature request draft', 'draft', 'Changes signers, order, identity check, message, expiry and fields before sending. id: the request.');
route('POST /api/esign/requests/:id/send', 'send_signature_request', 'Send for signature', 'final', 'Sends the request to its signers. id: the request.', { contacts: true });
route('POST /api/esign/requests/:id/remind', 'remind_signers', 'Remind signers', 'final', 'Sends a reminder to signers who have not signed. id: the request.', { contacts: true });
route('GET /api/esign/requests/:id/verify', 'get_signed_document_check', 'Check a signed document', 'read', 'Verifies that the signed document and its record are unchanged. id: the request.');
route('POST /api/esign/requests/:id/void', 'cancel_signature_request', 'Cancel a signature request', 'final', 'Cancels a request with a reason; signing links stop working and it stays on file. id: the request.');

route('GET /api/esign/requests/:id/help', 'find_signature_field_places', 'Find places for signature fields', 'read', 'Says where a phrase appears in the document of a request, or where the PDF has its own boxes. id: the request.', { fields: { anchor: 'words to look for in the document' } });
route('PUT /api/esign/requests/:id/fields', 'correct_signature_fields', 'Correct the fields of a sent request', 'change', 'Moves or replaces the fields of people who have not signed yet. id: the request.');
route('POST /api/esign/requests/:id/signers/:signer/correct', 'correct_signature_recipient', 'Correct a recipient', 'final', 'Changes the email, phone, language or message of someone who has not signed and sends a new link. id: the request; signer: the recipient.', { contacts: true });
route('POST /api/esign/requests/:id/transfer', 'transfer_signature_request', 'Hand a signature request to another sender', 'change', 'Makes another staff member the sender of a request. id: the request.', { fields: { user_id: 'id of the staff member' } });
route('POST /api/esign/requests/:id/questions/:question/answer', 'answer_signer_question', 'Answer a signer’s question', 'final', 'Sends the answer to a question a signer asked. id: the request; question: the question.');
route('POST /api/esign/requests/:id/offers', 'save_signed_answers_to_record', 'Save signed answers to the record', 'change', 'Copies chosen answers from a completed request to the member’s record. id: the request.');
route('GET /api/esign/settings', 'get_signing_settings', 'Get signing settings', 'read', 'Says how long requests stay open, when reminders go out and whether verbal consent is allowed.');
route('PUT /api/esign/settings', 'update_signing_settings', 'Change signing settings', 'change', 'Changes expiry, reminders, verbal consent, signature meaning and the lawyer approval of the electronic records disclosure.');
route('POST /api/esign/bulk', 'send_template_to_many', 'Send a template to many people', 'final', 'Makes and sends a separate signature request to each person chosen.', { contacts: true, fields: { template_id: 'id of the template', member_ids: 'members to send to', group_id: 'a member group to send to' } });
route('GET /api/esign/templates/:id/link', 'get_open_signing_link', 'Get a template’s open signing link', 'read', 'Says whether a template has an open signing link. id: the template.');
route('DELETE /api/esign/templates/:id/link', 'turn_off_open_signing_link', 'Turn off an open signing link', 'change', 'Stops a template’s open signing link from working. id: the template.');
route('GET /api/esign/report', 'get_signing_report', 'Get the signing report', 'read', 'Counts signature requests by status and sender, with the time they took.', { fields: { from: 'YYYY-MM-DD', to: 'YYYY-MM-DD' } });
skip('makes a link anyone can open, shown only on the screen', 'POST /api/esign/templates/:id/link');
skip('the person’s own signature stays with them', 'GET /api/esign/my-signature', 'PUT /api/esign/my-signature', 'POST /api/esign/unlock');
skip('file download', 'GET /api/esign/report.csv');

skip('the person signs on the screen', 'POST /api/esign/requests/:id/signers/:signer/explained', 'POST /api/esign/requests/:id/signers/:signer/verbal');
skip('makes a signing link', 'POST /api/esign/requests/:id/my-link', 'POST /api/esign/requests/:id/signers/:signer/link', 'POST /api/esign/requests/:id/signers/:signer/in-person');
