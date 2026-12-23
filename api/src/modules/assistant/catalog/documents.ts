// Assistant catalog: document routes (/api/documents).
import { route, skip } from '../catalog.js';

route('GET /api/documents/overview', 'get_document_overview', 'Get document folders and limits', 'read', 'Returns folders with counts, storage use, tags, settings and whether fax is connected.');
route('GET /api/documents', 'list_documents', 'List documents', 'read', 'Lists or searches documents.', { fields: { folder: 'folder id', member: 'member id', object: 'record type', record: 'record id', view: 'folder, all, trash, recent, starred, mine or expiring' } });
route('GET /api/documents/:id', 'get_document', 'Get a document\'s details', 'read', 'Returns a document\'s details, versions, links, signature requests and sends, not the file itself. id: the document.');
route('PATCH /api/documents/:id', 'update_document_details', 'Change a document\'s details', 'change', 'Renames, moves, categorizes, tags, marks sensitive or changes the owner of a document. id: the document.', { fields: { folder_id: 'id of the folder', member_id: 'id of the member', owner_id: 'user id of the owner' } });
route('DELETE /api/documents/:id', 'trash_document', 'Move a document to trash', 'change', 'Moves a document to the trash, from which it can be restored. id: the document.');
route('POST /api/documents/:id/restore', 'restore_document', 'Restore a document from trash', 'change', 'Brings a trashed document back. id: the document.');
route('POST /api/documents/:id/versions/:version/restore', 'restore_document_version', 'Restore an earlier file version', 'change', 'Makes an earlier version of a file the current one. id: the document. version: the version number.');
route('GET /api/documents/:id/activity', 'get_document_activity', 'Get a document\'s history', 'read', 'Lists who opened, changed and sent a document. id: the document.');
route('POST /api/documents/:id/links', 'link_document_to_record', 'Attach a document to a record', 'change', 'Links a document to a record. id: the document.', { fields: { object: 'record type', record_id: 'id of the record' } });
route('DELETE /api/documents/:id/links/:object/:record', 'unlink_document_from_record', 'Detach a document from a record', 'change', 'Removes a link between a document and a record. id: the document. object: the record type. record: the record id.');
route('POST /api/documents/bulk', 'bulk_update_documents', 'Change many documents at once', 'final', 'Moves, tags, categorizes, stars, trashes or restores up to 200 documents.', { fields: { ids: 'document ids', action: 'move, tag, untag, category, trash, restore, star or unstar' } });
route('GET /api/documents/record/:object/:id', 'list_record_documents', 'List a record\'s documents', 'read', 'Lists the documents on a record, and for a member the required-document checklist. object: the record type. id: the record.');

route('POST /api/documents/folders', 'create_document_folder', 'Create a document folder', 'final', 'Creates a folder.', { fields: { parent_id: 'id of the parent folder' } });
route('PATCH /api/documents/folders/:id', 'update_document_folder', 'Change a document folder', 'final', 'Renames, moves, colors, or stars a folder. id: the folder.');
route('DELETE /api/documents/folders/:id', 'delete_document_folder', 'Delete an empty folder', 'change', 'Deletes a folder that has no files or folders in it. id: the folder.');
route('PUT /api/documents/settings', 'update_document_settings', 'Change document and signing settings', 'change', 'Changes signing expiry, reminders, expiry notices, storage limit and whether verbal consent is allowed. Needs the permission to customize setup.', { fields: { verbal_consent_reference: 'where plan acceptance of verbal consent is written down' } });
route('POST /api/documents/starter', 'add_starter_document_templates', 'Add starter document templates', 'change', 'Adds the built-in starter folders and templates.');

route('GET /api/documents/merge-fields', 'list_merge_fields', 'List template merge fields', 'read', 'Lists the fields and formats a letter template can use.', { fields: { object: 'record type' } });
route('POST /api/documents/templates/preview', 'get_template_text_preview', 'Preview template wording', 'read', 'Fills a letter template\'s wording for a member or record without saving.', { fields: { body: 'template wording with merge fields' } });
route('GET /api/documents/templates/:id/versions', 'list_document_template_versions', 'List template versions', 'read', 'Lists earlier versions of a document template. id: the template.');
route('POST /api/documents/templates/:id/versions/:version/restore', 'restore_document_template_version', 'Restore an earlier template version', 'change', 'Brings back an earlier wording as a new version. id: the template. version: the version number.');
route('POST /api/documents/templates/:id/generate', 'generate_letter', 'Make a letter from a template', 'draft', 'Creates a letter document for a member or record from a template. It is not sent. id: the template.');
route('GET /api/documents/forms/:id/controls', 'list_pdf_form_boxes', 'List a PDF form\'s boxes', 'read', 'Lists the fillable boxes of a PDF form template. id: the template.');
route('PUT /api/documents/templates/:id/mapping', 'save_pdf_form_mapping', 'Save PDF form field mapping', 'change', 'Saves which data fills each box of a PDF form template. id: the template.', { fields: { mapping: 'one entry per box' } });
route('POST /api/documents/templates/:id/drafts', 'create_filled_form_draft', 'Fill a PDF form as a draft', 'draft', 'Fills a PDF form template for a member or record as a draft a person checks. id: the template.');
route('GET /api/documents/drafts', 'list_filled_form_drafts', 'List filled form drafts', 'read', 'Lists filled PDF form drafts.', { fields: { member: 'member id', template: 'template id' } });
route('GET /api/documents/drafts/:id', 'get_filled_form_draft', 'Get a filled form draft', 'read', 'Returns a draft with its values and blanks. id: the draft.');
route('POST /api/documents/drafts/:id/revise', 'revise_filled_form_draft', 'Correct a filled form draft', 'draft', 'Makes a new draft with typed corrections. Leave attest and unattest out: attesting is for the reviewer on the screen. id: the draft.', { fields: { entries: 'box name to value' } });
route('POST /api/documents/drafts/:id/reject', 'reject_filled_form_draft', 'Reject a filled form draft', 'change', 'Rejects a draft with a reason. id: the draft.');

route('GET /api/documents/fax/status', 'get_fax_status', 'Check whether fax is connected', 'read', 'Says whether documents can be faxed from here.');
route('GET /api/documents/sends', 'list_document_sends', 'List documents sent', 'read', 'Lists the record of documents sent to plans and others, with acknowledgements.', { fields: { document: 'document id', member: 'member id' } });
route('POST /api/documents/sends', 'send_or_record_document_send', 'Fax a document or record sending', 'final', 'Records that a document was sent; with transmit true and route fax it faxes it. The record cannot be deleted.', { fields: { document_id: 'id of the document', destination: 'who it went to', destination_detail: 'fax number or address', transmit: 'true to fax it now' } });
route('PATCH /api/documents/sends/:id', 'record_document_send_result', 'Record what came back', 'change', 'Records the acknowledgement, acceptance or rejection of a send. id: the send record.', { fields: { ack_reference: 'confirmation number', ack_date: 'YYYY-MM-DD' } });

skip('file upload', 'POST /api/documents/upload', 'POST /api/documents/verify', 'POST /api/documents/:id/versions');
skip('file download', 'GET /api/documents/:id/content', 'POST /api/documents/zip', 'POST /api/documents/templates/preview-pdf');
skip('the person confirms their own review on the screen', 'POST /api/documents/drafts/:id/finalize');
skip('file upload in parts, the file stays with the person', 'POST /api/documents/uploads', 'GET /api/documents/uploads/:id', 'PUT /api/documents/uploads/:id', 'POST /api/documents/uploads/:id/finish', 'DELETE /api/documents/uploads/:id', 'POST /api/documents/scan', 'POST /api/documents/intake/test');
skip('pictures of pages made in the browser', 'GET /api/documents/:id/thumbnail', 'PUT /api/documents/:id/thumbnail', 'POST /api/documents/:id/redact');
skip('file contents shown on screen', 'GET /api/documents/:id/view', 'GET /api/documents/cover-sheet');
