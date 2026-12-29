// Documents and e-signature: files and folders, what each program requires, letter and form
// templates, signature requests, and the ledger of everything sent outside the agency.
// File contents, versions, signers and the signing trail live in the documents module's own tables.
import { roleOffersSql } from '../modules/setup/offered.js';
import { copyClause } from '../modules/documents/copy-access.js';
import { todayAt } from '../lib/agency-date.js';
import { now } from '../lib/clock.js';
import { badRequest, conflict, fieldError, fieldErrors } from '../lib/errors.js';
import { takeInternal } from '../modules/documents/internal.js';
import { signableFields, signableProblem } from '../modules/documents/signable.js';
import { checkMapping } from '../modules/documents/pdf.js';
import { parseTemplate } from '../modules/documents/template.js';
import { checkQuestions } from '../modules/consents/standard.js';
import '../modules/consents/tables.js';
import '../modules/documents/tables.js';
import { refuseLeaving } from '../platform/holds.js';
import { defineObject, definePicklist } from '../platform/registry.js';
import { area, bool, date, datetime, json, num, pick, ref, tags, text, user } from './helpers.js';

const c = (value: string, label: string, color?: string, closed?: boolean) => ({ value, label, color, closed });
/** A change to any of these makes a new version of a template. */
const TEMPLATE_VERSIONED = ['body', 'font_size', 'summary', 'what_it_means', 'check_question', 'check_options', 'check_answer', 'verbal_allowed', 'verbal_script', 'signer_roles', 'placed_fields', 'signing_message', 'blank_document_id', 'mapping', 'flatten_on_finalize', 'questions'];
/** The words a lawyer or translator read. Changing one withdraws their review. */
const REVIEWED = ['body', 'summary', 'what_it_means', 'check_question', 'check_options', 'check_answer', 'verbal_script'];

// Agencies change this list to match how they file things.
definePicklist('consent_basis', 'Consent basis', [
  { value: 'own_adult', label: 'Own consent, adult' }, { value: 'own_minor', label: 'Own consent, service a minor may consent to' }, { value: 'own_emancipated', label: 'Own consent, emancipated minor' },
  { value: 'parent_guardian', label: 'Parent or guardian' }, { value: 'conservator', label: 'Conservator' }, { value: 'court_order', label: 'Court order' }, { value: 'health_care_agent', label: 'Health care agent or representative' },
], true);
definePicklist('document_category', 'Document category', [
  c('consent', 'Consent', 'green'), c('release', 'Release of information', 'green'), c('id', 'Identification', 'blue'), c('insurance', 'Insurance card', 'blue'),
  c('referral', 'Referral', 'purple'), c('authorization', 'Authorization', 'purple'), c('plan_form', 'Plan form', 'purple'), c('order_form', 'Order form', 'gold'), c('baa', 'Business associate agreement', 'gold'),
  c('assessment', 'Assessment', 'cyan'), c('care_plan', 'Care plan', 'cyan'), c('clinical', 'Clinical record', 'cyan'),
  c('billing', 'Billing', 'gold'), c('correspondence', 'Letters and correspondence', 'default'), c('legal', 'Legal and court papers', 'red'),
  c('policy', 'Policy or procedure', 'default'), c('template', 'Template', 'default'), c('other', 'Other', 'default'),
  // A paper sent for signature that nobody gave a category: not a consent, and signed with the same proof as one.
  c('to_sign', 'Other paper to sign', 'default'),
]);
// Locked: the software sets and reads these.
definePicklist('document_kind', 'Document type', [
  c('file', 'Uploaded file'), c('generated', 'Made from a template'), c('form_draft', 'Form draft (not checked yet)', 'orange'), c('form_final', 'Finished form', 'green'),
  c('manual_item', 'Form completed by hand'), c('copy_sheet', 'Copy sheet'), c('paper_signature', 'Paper signature scan', 'green'), c('evidence', 'Proof'), c('lab_report', 'Lab or imaging report'),
  c('signed', 'Signed copy', 'green'), c('blank', 'Blank form'), c('record_copy', 'Copy of a finished record', 'green'),
], true);
definePicklist('document_template_kind', 'Template type', [
  c('letter', 'Letter'), c('packet', 'Packet (several pages)'), c('signable', 'Document to sign'), c('pdf_form', 'PDF form to fill in'),
], true);
// Letters the product starts for the user: the text comes from the agency's active letter in the member's written language.
definePicklist('letter_use', 'Letter', [
  c('grievance_received', 'Grievance received'), c('grievance_result', 'Grievance result'), c('grievance_to_plan', 'Grievance sent to the health plan'), c('appeal_received', 'Appeal received'), c('appeal_result', 'Appeal result'),
], true);
definePicklist('document_template_status', 'Template status', [c('draft', 'Draft', 'default'), c('active', 'Active', 'green'), c('retired', 'Retired', 'default', true)], true);
definePicklist('signature_status', 'Signature status', [
  c('draft', 'Draft', 'default'), c('sent', 'Sent', 'blue'), c('viewed', 'Opened', 'blue'), c('partly_signed', 'Partly signed', 'orange'),
  c('completed', 'Completed', 'green', true), c('declined', 'Declined', 'red', true), c('expired', 'Expired', 'default', true), c('voided', 'Voided', 'default', true),
], true);
definePicklist('signing_order', 'Signing order', [c('sequential', 'One after another, in order'), c('parallel', 'Everyone at the same time')], true);
definePicklist('signer_identity_check', 'Identity check', [
  c('none', 'Private link only'), c('dob_phone', 'Date of birth and last 4 digits of their phone'), c('code', 'A one-time code sent to them'), c('phone_code', 'A one-time code by phone call'), c('access_code', 'An access code from the sender'), c('sso', 'Sign-in with an outside account'), c('id_check', 'Government ID check'),
], true);
definePicklist('send_route', 'Submission method', [
  c('portal', 'Uploaded to a portal'), c('secure_email', 'Secure email'), c('fax', 'Fax'), c('mail', 'Mail'), c('sftp', 'Secure file transfer (SFTP)'), c('hand', 'Hand delivery'), c('other', 'Other'),
], true);
definePicklist('send_status', 'Status', [
  c('sent', 'Sent', 'blue'), c('acknowledged', 'Acknowledged', 'cyan'), c('accepted', 'Accepted', 'green', true),
  c('rejected', 'Rejected', 'red', true), c('failed', 'Failed', 'orange', true),
], true);

defineObject({
  key: 'document_folder', label: 'Folder', plural: 'Folders', group: 'documents', icon: 'folder', hidden: true, route: '/documents',
  description: 'Agency folders',
  nameField: 'name',
  fields: [
    text('name', 'Folder name', { required: true, searchable: true, maxLength: 120 }), ref('parent_id', 'Parent folder', 'document_folder'), area('description', 'Description'),
    text('color', 'Color'), bool('starred', 'Starred'), bool('restricted', 'Limited access', { readOnly: true }),
    // The earlier way of limiting a folder. Start-up moves what is here into sharing (modules/documents/sharing.ts); nothing writes it now.
    json('allowed_roles', 'Allowed roles', { readOnly: true }), json('allowed_users', 'Allowed users', { readOnly: true, listOf: 'user' }),
    num('position', 'Order'),
  ],
  sections: [{ key: 'main', label: 'Folder', columns: 2, fields: ['name', 'parent_id', 'description', 'color', 'restricted'] }],
  listColumns: ['name', 'parent_id', 'description', 'updated_at'],
  hooks: {
    async beforeSave(ctx, next, existing) {
      if (existing && next.parent_id !== undefined) await refuseLeaving(ctx.agencyId, existing.parent_id as string | null, (next.parent_id as string | null) ?? null);
      if (typeof next.name === 'string') next.name = next.name.replace(/[\\/]/g, '-').trim();
      const parent = next.parent_id === undefined ? existing?.parent_id : next.parent_id;
      if (parent && existing) {
        // A folder cannot be moved inside itself or inside one of its own subfolders.
        let cursor: unknown = parent;
        for (let depth = 0; cursor && depth < 50; depth++) {
          if (cursor === existing.id) throw badRequest('A folder cannot be moved inside itself.');
          const rows = await ctx.query<{ parent_id: string | null }>(`select parent_id from o_document_folder where id = $1 and agency_id = $2`, [cursor, ctx.agencyId]);
          cursor = rows[0]?.parent_id ?? null;
        }
      }
    },
  },
});

defineObject({
  key: 'document', taggable: true, unsealed: ['error_object', 'error_record_id'], label: 'Document', kept: true, plural: 'Documents', group: 'documents', icon: 'file', numberPrefix: 'DOC', phi: true, route: '/documents',
  description: 'Agency documents',
  nameField: 'name',
  fields: [
    text('name', 'Name', { required: true, searchable: true, maxLength: 200 }), ref('folder_id', 'Folder', 'document_folder'), pick('category', 'Category', 'document_category'),
    area('description', 'Description', { searchable: true }), tags('tags', 'Tags'), bool('sensitive', 'Sensitive', { help: 'Only users with sensitive-record access can find or open it.' }),
    date('document_date', 'Document date'), date('expires_on', 'Expiration date', { }),
    ref('member_id', 'Member', 'member'), bool('starred', 'Starred'),
    pick('kind', 'Kind', 'document_kind', { readOnly: true }), text('mime', 'File type', { readOnly: true }), text('extension', 'File extension', { readOnly: true }),
    num('size', 'Size (bytes)', { readOnly: true }), text('sha256', 'SHA-256 hash', { readOnly: true }), num('version', 'Version', { readOnly: true }),
    text('current_version_id', 'Current version', { readOnly: true }), num('pages', 'Pages', { readOnly: true }),
    bool('locked', 'Locked', { readOnly: true, help: 'Signed copies and finished forms can\'t be changed.' }),
    text('lock_reason', 'Lock reason', { readOnly: true }), text('source', 'Source', { readOnly: true }),
    text('signature_status', 'Signature status', { readOnly: true }), ref('superseded_by_id', 'Superseded by', 'document', { readOnly: true }),
    text('trashed_from_folder', 'Original folder', { readOnly: true }),
    // Set once and never taken off (modules/documents/said-alone.ts): closed to parents and helpers, also when the record behind the paper is gone.
    bool('said_alone', 'Holds what the member said in private', { readOnly: true }),
    // The paper of a record entered in error stays with it: out of the chart and the Trash, open only from that record (modules/clinical/entered-in-error.ts).
    datetime('error_at', 'Entered in error on', { readOnly: true }), text('error_object', 'Kind of record entered in error', { readOnly: true }), text('error_record_id', 'Record entered in error', { readOnly: true }),
  ],
  sections: [
    { key: 'main', label: 'Document', columns: 2, fields: ['number', 'name', 'folder_id', 'category', 'member_id', 'description', 'tags', 'sensitive', 'document_date', 'expires_on', 'owner_id'] },
    { key: 'file', label: 'File', columns: 3, fields: ['kind', 'mime', 'size', 'version', 'pages', 'sha256', 'locked', 'lock_reason', 'source', 'signature_status', 'superseded_by_id'] },
  ],
  listColumns: ['name', 'category', 'member_id', 'folder_id', 'size', 'version', 'expires_on', 'owner_id', 'updated_at'],
  defaultSort: { field: 'updated_at', dir: 'desc' },
  // A fixed copy of a record is seen by the people who may open that record.
  rowFilter: (ctx, p) => copyClause(ctx, 't', p),
  hooks: {
    async beforeDelete(ctx, raw) {
      if (raw.locked) throw badRequest('Signed copies and finished forms cannot be deleted.');
      await (await import('../modules/documents/signed-papers.js')).refuseSigned(ctx, raw.id, 'delete');
    },
    async beforeSave(ctx, next, existing) {
      const own = takeInternal(next);
      if (existing && next.folder_id !== undefined) await refuseLeaving(ctx.agencyId, existing.folder_id as string | null, (next.folder_id as string | null) ?? null);
      if (!existing && !own) throw badRequest('To add a document, upload a file on the Documents page.');
      if (typeof next.name === 'string') next.name = next.name.replace(/[\u0000-\u001f\\/]/g, '-').trim().slice(0, 200); // eslint-disable-line no-control-regex
      if (existing?.member_id && !own && !ctx.system && next.member_id !== undefined && (next.member_id ?? null) !== existing.member_id) await (await import('../modules/documents/signed-papers.js')).refuseSigned(ctx, existing.id, 'move to another member');
      if (existing?.locked && !own) {
        const allowed = new Set(['folder_id', 'tags', 'starred', 'description', 'owner_id']);
        const blocked = Object.keys(next).filter((key) => !allowed.has(key) && JSON.stringify(next[key] ?? null) !== JSON.stringify(existing[key] ?? null));
        if (blocked.length) throw badRequest('This signed or finished copy can’t be changed. You can move, tag, or describe it, but not rename or recategorize it.');
      }
    },
  },
});

defineObject({
  key: 'document_requirement', label: 'Required document', plural: 'Required documents', group: 'documents', icon: 'file-done',
  description: 'Required documents by program',
  nameField: 'label',
  fields: [
    text('label', 'Requirement', { required: true, searchable: true, placeholder: 'Signed consent to participate' }), pick('category', 'Category', 'document_category', { required: true }),
    ref('program_id', 'Program', 'program', { }), pick('service_key', 'Only for the service', 'plan_service', { help: 'For a document that only one service asks for.' }),
    bool('must_be_current', 'Must be current', { default: true }), bool('must_be_signed', 'Must be signed'),
    bool('active', 'Active', { default: true }), area('help', 'Staff note'), num('position', 'Order'),
  ],
  sections: [{ key: 'main', label: 'Required document', columns: 2, fields: ['label', 'category', 'program_id', 'service_key', 'must_be_current', 'must_be_signed', 'active', 'position', 'help'] }],
  listColumns: ['label', 'category', 'program_id', 'service_key', 'must_be_current', 'must_be_signed', 'active'],
  defaultSort: { field: 'position', dir: 'asc' },
});

defineObject({
  key: 'document_template', label: 'Document template', plural: 'Document templates', group: 'documents', icon: 'snippets', route: '/documents/templates',
  description: 'Letters, packets, signature documents and PDF forms',
  nameField: 'name', stageField: 'status',
  fields: [
    text('name', 'Template name', { required: true, searchable: true }), pick('kind', 'Kind', 'document_template_kind', { required: true, default: 'letter' }),
    pick('status', 'Status', 'document_template_status', { required: true, default: 'draft' }), pick('category', 'Default category', 'document_category'),
    text('folder', 'Folder', { maxLength: 80, searchable: true }), text('language', 'Language', { default: 'English' }), pick('letter_use', 'Used for', 'letter_use', { visibleWhen: { field: 'kind', in: ['letter'] } }), area('description', 'Description'),
    { key: 'body', label: 'Text', type: 'textarea' },
    num('font_size', 'Font size (pt)', { default: 11, min: 9, max: 18 }),
    area('summary', 'Summary'), area('what_it_means', 'Meaning of signature'),
    text('check_question', 'Comprehension question'), json('check_options', 'Answer options'), text('check_answer', 'Correct answer'),
    bool('verbal_allowed', 'Verbal consent allowed'), area('verbal_script', 'Verbal consent script'),
    json('signer_roles', 'Signer roles'), json('placed_fields', 'Placed fields'), area('signing_message', 'Message to signers'),
    text('lawyer_approval', 'Lawyer approval reference', { maxLength: 300 }), text('translator_review', 'Translator review', { maxLength: 300 }), datetime('approved_at', 'Approved', { readOnly: true }), user('approved_by', 'Approved by', { readOnly: true }),
    pick('consent_type', 'Consent type', 'consent_type'), num('valid_months', 'Ends after (months)', { min: 1, max: 120 }), json('questions', 'Questions for the signer'), area('wording_source', 'Wording source'),
    ref('blank_document_id', 'Blank form', 'document'), text('blank_sha256', 'Blank form hash', { readOnly: true }),
    json('mapping', 'Form mapping'), num('mapping_version', 'Mapping version', { readOnly: true }), bool('flatten_on_finalize', 'Flatten on finalize', { default: true }),
    json('program_ids', 'Programs', { listOf: 'program', help: 'Empty offers it for every program.' }), json('role_ids', 'Roles', { listOf: 'role', help: 'Empty offers it to every role.' }),
    num('version', 'Version', { readOnly: true }), num('times_used', 'Use count', { readOnly: true }),
  ],
  rowFilter: (ctx, p) => roleOffersSql(ctx, p),
  sections: [
    { key: 'main', label: 'Template', columns: 2, fields: ['name', 'kind', 'status', 'folder', 'category', 'language', 'letter_use', 'program_ids', 'role_ids', 'version', 'times_used', 'description'] },
    { key: 'text', label: 'Text', columns: 1, fields: ['body', 'font_size'] },
    { key: 'sign', label: 'Signing', columns: 2, fields: ['summary', 'what_it_means', 'verbal_allowed', 'verbal_script'] },
    { key: 'consent', label: 'Consent', columns: 2, fields: ['consent_type', 'valid_months', 'wording_source'] },
    { key: 'form', label: 'PDF form', columns: 2, fields: ['blank_document_id', 'blank_sha256', 'mapping_version', 'flatten_on_finalize'] },
  ],
  listColumns: ['name', 'folder', 'kind', 'status', 'category', 'language', 'version', 'approved_at', 'times_used', 'updated_at'],
  hooks: {
    async beforeSave(ctx, next, existing) {
      takeInternal(next);
      const value = (key: string) => (next[key] === undefined ? existing?.[key] : next[key]);
      if (typeof next.body === 'string' && next.body.trim()) parseTemplate(next.body);
      if (next.mapping !== undefined && next.mapping !== null) next.mapping = checkMapping(next.mapping);
      if (next.questions !== undefined && next.questions !== null) next.questions = checkQuestions(next.questions);
      if (next.blank_document_id !== undefined && next.blank_document_id !== (existing?.blank_document_id ?? null)) {
        if (next.blank_document_id) {
          const [blank] = await ctx.query<{ sha256: string; mime: string }>(`select sha256, mime from o_document where id = $1 and agency_id = $2 and deleted_at is null`, [next.blank_document_id, ctx.agencyId]);
          if (!blank || blank.mime !== 'application/pdf') throw badRequest('The blank form must be a PDF file in Documents.');
          next.blank_sha256 = blank.sha256;
        } else next.blank_sha256 = null;
      }
      const kind = String(value('kind') ?? 'letter');
      if (value('status') === 'active') {
        // A letter with a field that does not exist or a blank nobody filled in is not put in use (modules/documents/template-check.ts). What the product itself saves is not asked again.
        if (!ctx.system && (next.body !== undefined || next.status !== undefined || next.kind !== undefined)) await (await import('../modules/documents/template-check.js')).refuseFaults(ctx.agencyId, { kind, consent_type: value('consent_type'), body: value('body') });
        if (kind === 'pdf_form' ? !value('blank_document_id') || !Array.isArray(value('mapping')) || !(value('mapping') as unknown[]).length : !String(value('body') ?? '').trim() && !(kind === 'signable' && value('blank_document_id'))) {
          if (kind === 'pdf_form') throw badRequest('Add the blank form and its mapping before putting this template in use.');
          throw fieldError('body', 'Write the text before putting this template in use.');
        }
      }
      const changed = (keys: string[]) => keys.some((key) => next[key] !== undefined && JSON.stringify(next[key] ?? null) !== JSON.stringify(existing?.[key] ?? null));
      // A document to sign is put in use only when it is complete (FORM-188, FORM-189). Consent forms are held to this when their words are approved.
      if (kind === 'signable' && !value('consent_type') && value('status') === 'active' && existing?.status !== 'active') {
        const facts = { title: String(value('name') ?? ''), body: value('body') as string, file: Boolean(value('blank_document_id')), summary: value('summary') as string, what_it_means: value('what_it_means') as string, font_size: Number(value('font_size') ?? 11), release: value('category') === 'release' };
        const problem = signableProblem(facts);
        if (problem) throw fieldErrors(problem, signableFields(facts));
      }
      if (existing && (changed(REVIEWED) || changed(['language'])) && next.approved_at === undefined) { next.approved_at = null; next.approved_by = null; }
      if (existing && changed(REVIEWED)) for (const key of ['lawyer_approval', 'translator_review']) if (next[key] === undefined || next[key] === existing[key]) next[key] = null;
      if (!existing) {
        next.version = 1;
        next.mapping_version = Array.isArray(next.mapping) && next.mapping.length ? 1 : 0;
        next.times_used = 0;
      } else {
        if (changed(TEMPLATE_VERSIONED)) next.version = Number(existing.version ?? 1) + 1;
        if (changed(['mapping', 'blank_document_id'])) next.mapping_version = Number(existing.mapping_version ?? 0) + 1;
      }
    },
    async afterSave(ctx, saved, existing) {
      if (existing && saved.version === existing.version) return;
      const snapshot = Object.fromEntries(['name', 'kind', 'language', 'category', ...TEMPLATE_VERSIONED, 'blank_sha256', 'mapping_version'].map((key) => [key, saved[key] ?? null]));
      await ctx.query(`insert into doc_template_version (agency_id, template_id, version, snapshot, created_by, created_at) values ($1,$2,$3,$4,$5,$6) on conflict (template_id, version) do nothing`,
        [ctx.agencyId, saved.id, saved.version ?? 1, JSON.stringify(snapshot), ctx.userId, now()]);
    },
  },
});

defineObject({
  key: 'signature_request', taggable: true, kept: true, unsealed: ['keys', 'related_object', 'related_id', 'source_sha256', 'signed_sha256', 'progress'], label: 'Signature request', plural: 'Signature requests', group: 'documents', icon: 'signature', numberPrefix: 'SIG', phi: true, route: '/documents/signing',
  description: 'Signature requests',
  nameField: 'title', stageField: 'status',
  fields: [
    text('title', 'Title', { required: true, searchable: true }), pick('status', 'Status', 'signature_status', { readOnly: true, default: 'draft' }),
    ref('document_id', 'Document', 'document', { readOnly: true }), ref('template_id', 'Template', 'document_template', { readOnly: true }), num('template_version', 'Template version', { readOnly: true }),
    ref('member_id', 'Member', 'member'), ref('episode_id', 'Episode', 'episode'), text('related_object', 'Record type', { readOnly: true }), text('related_id', 'Record', { readOnly: true }),
    pick('consent_basis', 'Consent basis', 'consent_basis', { readOnly: true }),
    json('child_treatment', 'Child gets substance use treatment', { readOnly: true, sensitive: true }),
    pick('order_mode', 'Signing order', 'signing_order', { default: 'sequential' }), pick('identity_check', 'Identity check', 'signer_identity_check', { default: 'none' }),
    area('message', 'Message'), datetime('expires_at', 'Expiration date'), num('remind_every_days', 'Reminder interval (days)', { min: 0, max: 30 }),
    date('needed_by', 'Needed by'), text('needed_reason', 'Why it is needed', { maxLength: 200 }),
    bool('require_explanation', 'Require explanation'), json('explanation', 'Explanation', { readOnly: true }), json('payload', 'Signed payload', { readOnly: true }), json('keys', 'Links', { readOnly: true, ownScreen: true }),
    bool('verbal_allowed', 'Verbal consent allowed'), pick('category', 'Signed copy category', 'document_category'),
    text('source_sha256', 'Source hash', { readOnly: true }), text('signed_sha256', 'Signed copy hash', { readOnly: true }),
    ref('signed_document_id', 'Signed copy', 'document', { readOnly: true }), text('progress', 'Progress', { readOnly: true }), datetime('error_at', 'Entered in error on', { readOnly: true }),
    datetime('sent_at', 'Date sent', { readOnly: true }), datetime('completed_at', 'Completion date', { readOnly: true }), datetime('voided_at', 'Void date', { readOnly: true }),
    text('void_reason', 'Void reason', { readOnly: true }), datetime('last_reminded_at', 'Last reminder date', { readOnly: true }),
    json('parts', 'Documents in the request', { readOnly: true }), num('first_reminder_days', 'First reminder (days)', { min: 0, max: 60 }), num('expiry_warning_days', 'Expiry warning (days before)', { min: 0, max: 60 }), bool('may_pass_on', 'Signer may pass it on'), datetime('expiry_warned_at', 'Expiry warning sent', { readOnly: true }),
  ],
  sections: [
    { key: 'main', label: 'Request', columns: 2, fields: ['number', 'title', 'status', 'progress', 'document_id', 'template_id', 'member_id', 'episode_id', 'owner_id', 'consent_basis'] },
    { key: 'how', label: 'Settings', columns: 2, fields: ['order_mode', 'identity_check', 'verbal_allowed', 'needed_by', 'needed_reason', 'expires_at', 'remind_every_days', 'message', 'category'] },
    { key: 'proof', label: 'Proof', columns: 2, fields: ['sent_at', 'completed_at', 'voided_at', 'void_reason', 'source_sha256', 'signed_sha256', 'signed_document_id'] },
  ],
  listColumns: ['number', 'title', 'status', 'progress', 'member_id', 'owner_id', 'sent_at', 'expires_at', 'completed_at'],
  defaultSort: { field: 'created_at', dir: 'desc' },
  hooks: {
    beforeSave(_ctx, next, existing) {
      const own = takeInternal(next);
      if (!existing && !own) throw badRequest('Start a signature request from a document or a template.');
      if (existing && !own && existing.status !== 'draft') {
        const allowed = new Set(['remind_every_days', 'owner_id', 'category', 'needed_by', 'needed_reason']);
        if (Object.keys(next).some((key) => !allowed.has(key) && JSON.stringify(next[key] ?? null) !== JSON.stringify(existing[key] ?? null))) throw badRequest('This request has been sent. To change it, void it and send a new one.');
      }
    },
  },
});

const OUTCOMES = new Set(['accepted', 'rejected']);

defineObject({
  key: 'document_send', label: 'Sent document', plural: 'Sent documents', group: 'documents', icon: 'send', numberPrefix: 'SND', phi: true, dateField: 'sent_at',
  description: 'Document transmissions',
  nameField: 'number', stageField: 'status',
  fields: [
    ref('document_id', 'Document', 'document', { required: true }), num('document_version', 'Version sent', { readOnly: true }), text('file_sha256', 'File hash', { readOnly: true }),
    ref('member_id', 'Member', 'member'), text('destination', 'Destination', { required: true, searchable: true, placeholder: 'CenCal Health provider portal' }),
    text('destination_detail', 'Destination detail'), pick('route', 'Submission method', 'send_route', { required: true }),
    pick('status', 'Result', 'send_status', { default: 'sent', required: true }), user('sent_by', 'Sent by', { default: '$me', required: true }), datetime('sent_at', 'Date sent', { default: '$now', required: true }),
    text('idempotency_key', 'Idempotency key', { readOnly: true }),
    ref('disclosure_id', 'Disclosure', 'disclosure', { readOnly: true }),
    text('ack_reference', 'Confirmation number'), date('ack_date', 'Confirmation date'), user('ack_recorded_by', 'Confirmation recorded by', { readOnly: true }),
    area('outcome_reason', 'Outcome reason'), ref('retry_of_id', 'Retry of', 'document_send'), area('retry_reason', 'Retry reason'),
    ref('proof_document_id', 'Proof', 'document', { readOnly: true }), area('note', 'Note', { }), num('pages', 'Pages', { readOnly: true }), text('transmission_ref', 'Transmission reference', { readOnly: true }),
  ],
  sections: [
    { key: 'main', label: 'Document', columns: 2, fields: ['number', 'document_id', 'document_version', 'member_id', 'destination', 'destination_detail', 'route', 'pages', 'sent_by', 'sent_at', 'note'] },
    { key: 'result', label: 'Result', columns: 2, fields: ['status', 'ack_reference', 'ack_date', 'ack_recorded_by', 'proof_document_id', 'outcome_reason'] },
    { key: 'again', label: 'Retry', columns: 2, fields: ['retry_of_id', 'retry_reason', 'file_sha256'] },
  ],
  listColumns: ['number', 'document_id', 'member_id', 'destination', 'route', 'status', 'sent_by', 'sent_at', 'ack_reference', 'ack_date'],
  defaultSort: { field: 'sent_at', dir: 'desc' },
  hooks: {
    async beforeSave(ctx, next, existing) {
      takeInternal(next);
      const normalize = (value: unknown) => String(value ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
      if (!existing) {
        const [doc] = await ctx.query<{ sha256: string; version: number; kind: string; member_id: string | null; name: string }>(
          `select sha256, version, kind, member_id, name from o_document where id = $1 and agency_id = $2 and deleted_at is null`, [next.document_id, ctx.agencyId]);
        if (!doc) throw badRequest('Choose the document that was sent.');
        if (doc.kind === 'form_draft') throw badRequest('This is a draft that no one has checked yet. Finish the form before sending it.');
        // A member's document leaves only with its disclosure on file (documents/sharing.ts, sendOutside).
        if (doc.member_id && !next.disclosure_id) throw badRequest('This is a member’s document. Record the send from the document with its recipient, purpose, and information shared, so the disclosure is logged.');
        if (!String(next.destination ?? '').trim()) throw badRequest('Enter where it was sent.');
        next.file_sha256 = doc.sha256;
        next.document_version = doc.version;
        next.member_id ??= doc.member_id;
        next.idempotency_key = `${doc.sha256}:${normalize(next.destination)}`;
        const earlier = await ctx.query<{ id: string; number: string; status: string; sent_at: string; destination: string }>(
          `select id, number, status, sent_at, destination from o_document_send where agency_id = $1 and file_sha256 = $2 and deleted_at is null order by sent_at desc`, [ctx.agencyId, doc.sha256]);
        // A file a destination rejected is never sent again as it is; a corrected version has a new fingerprint.
        const rejected = earlier.find((row) => row.status === 'rejected');
        if (rejected) throw conflict(`This exact file was rejected (${rejected.number}). It cannot be sent again as it is. Upload or make a corrected version and send that.`);
        const same = earlier.find((row) => normalize(row.destination) === normalize(next.destination) && row.status !== 'failed');
        if (same && !String(next.retry_reason ?? '').trim()) {
          throw conflict(`This exact file was already sent to ${same.destination} on ${new Date(same.sent_at).toLocaleDateString('en-US')} (${same.number}). To send it again, give a reason.`);
        }
        const failed = earlier.find((row) => normalize(row.destination) === normalize(next.destination));
        if (failed && !String(next.retry_reason ?? '').trim()) throw badRequest(`An earlier attempt to send this file failed (${failed.number}). Enter a reason to send it again.`);
        // A second try goes to the same receiver. Somebody else gets it as a send of its own, with its own check.
        const tried = next.retry_of_id ? earlier.find((row) => row.id === next.retry_of_id) : null;
        if (next.retry_of_id && normalize(tried?.destination) !== normalize(next.destination)) throw conflict(tried ? `${tried.number} went to ${tried.destination}. Trying it again cannot change the receiver. Record a new send instead.` : 'The earlier send is not of this file. Record a new send instead.');
        if (same || failed) next.retry_of_id ??= (same ?? failed)!.id;
        if (OUTCOMES.has(String(next.status)) && !String(next.ack_reference ?? '').trim()) throw badRequest('Record the confirmation number before recording that it was accepted or rejected.');
        if (String(next.ack_reference ?? '').trim()) { next.ack_recorded_by = ctx.userId; next.ack_date ??= await todayAt(ctx.query, ctx.agencyId); if (!next.status || next.status === 'sent') next.status = 'acknowledged'; }
        return;
      }
      // What was sent never changes afterwards; only what came back is added.
      for (const key of ['document_id', 'destination', 'route', 'sent_at', 'sent_by']) {
        if (next[key] !== undefined && normalize(next[key] instanceof Date ? next[key].toISOString() : next[key]) !== normalize(existing[key] instanceof Date ? (existing[key] as Date).toISOString() : existing[key])) {
          if (key === 'sent_at' && new Date(String(next[key])).getTime() === new Date(String(existing[key])).getTime()) continue;
          throw badRequest('You can’t edit the details of a recorded send. Record a new one instead.');
        }
      }
      const status = String(next.status ?? existing.status);
      const reference = String((next.ack_reference === undefined ? existing.ack_reference : next.ack_reference) ?? '').trim();
      if (['accepted', 'rejected'].includes(String(existing.status)) && status !== existing.status) throw badRequest('The result of this send is final. If it was recorded wrongly, add a note and tell your supervisor.');
      if ((OUTCOMES.has(status) || status === 'acknowledged') && !reference) throw badRequest('Enter the confirmation number you were given.');
      if ((status === 'rejected' || status === 'failed') && !String((next.outcome_reason === undefined ? existing.outcome_reason : next.outcome_reason) ?? '').trim()) throw badRequest('Rejection or failure reason is required.');
      if (next.ack_reference !== undefined && reference && reference !== String(existing.ack_reference ?? '')) {
        next.ack_recorded_by = ctx.userId;
        if (next.ack_date === undefined && !existing.ack_date) next.ack_date = await todayAt(ctx.query, ctx.agencyId);
        if (status === 'sent') next.status = 'acknowledged';
      }
    },
  },
});
