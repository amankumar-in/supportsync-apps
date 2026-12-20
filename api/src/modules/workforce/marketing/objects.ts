// Marketing record types: posts, the content library, approved public facts and consents to use a story or photo.
// These records are kept strictly apart from member records: none of them links to a member, and a consent holds
// only a request number, its status, where it may be used, its expiry and where the signed authorization is filed.
// The product never creates, funds or reports on paid advertising.
import { badRequest } from '../../../lib/errors.js';
import { registerDdl } from '../../../platform/ddl.js';
import { defineObject, definePicklist } from '../../../platform/registry.js';
import { area, bool, date, datetime, json, multi, num, pick, ref, text, url, user } from '../../../objects/helpers.js';
import { isSystemWrite, notForTrainees, requirePermission } from '../funding/objects.js';
import { AUDIENCES, AUDIENCE_LABELS, editClearsApproval, scanIdentifiers } from './rules.js';

const c = (value: string, label: string, color?: string, closed?: boolean) => ({ value, label, color, closed });
const MANAGE_MESSAGE = 'Your role does not allow you to change marketing content. Ask an administrator for the “Manage the brand profile, content library and posts” permission.';

registerDdl(
  // Each save of the brand profile is a new version; posts record the version they were written under.
  `create table if not exists marketing_brand (
     id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, version integer not null, profile jsonb not null default '{}',
     note text, saved_by text, saved_by_name text, saved_at timestamptz not null, unique (agency_id, version))`,
  // The marketing file store. It is separate from member documents and holds marketing images only.
  `create table if not exists marketing_file (
     id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, asset_id uuid not null, name text not null, mime text not null,
     size integer not null, sha256 text not null, bytes bytea not null, uploaded_by text, created_at timestamptz not null)`,
  `create index if not exists marketing_file_asset_idx on marketing_file (agency_id, asset_id)`,
);

definePicklist('marketing_audience', 'Audience', AUDIENCES.map((a) => c(a, AUDIENCE_LABELS[a])), true);
definePicklist('marketing_channel', 'Where it appears', ['Facebook', 'Instagram', 'LinkedIn', 'Google Business Profile', 'Email newsletter', 'Website', 'Flyer or print', 'Other']);
definePicklist('marketing_post_status', 'Post status', [c('draft', 'Draft', 'default'), c('needs_changes', 'Needs changes', 'orange'), c('counsel_review', 'Needs counsel review', 'gold'), c('pending_approval', 'Waiting for approval', 'blue'), c('approved', 'Approved', 'green'), c('published', 'Published', 'cyan', true), c('withdrawn', 'Withdrawn', 'default', true)], true);
definePicklist('marketing_content_type', 'Kind of content', ['Hiring', 'How to refer', 'Event', 'Awareness day', 'Staff spotlight', 'Resource tip', 'Plain-language explainer', 'About the agency', 'Other']);
definePicklist('marketing_asset_kind', 'Kind', [c('text', 'Text'), c('image', 'Image'), c('template', 'Post template')], true);
definePicklist('marketing_item_status', 'Status', [c('draft', 'Draft', 'default'), c('approved', 'Approved', 'green'), c('retired', 'Retired', 'default', true)], true);
definePicklist('marketing_consent_kind', 'Kind of consent', [c('client_story', 'Client story authorization'), c('staff_media', 'Staff photo or name consent')], true);
definePicklist('marketing_consent_status', 'Consent status', [c('requested', 'Requested', 'blue'), c('signed', 'Signed', 'green'), c('revoked', 'Revoked', 'red', true), c('expired', 'Expired', 'default', true)], true);
definePicklist('marketing_language', 'Language', [c('english', 'English'), c('spanish', 'Spanish')]);

const mustBeClean = (next: Record<string, unknown>, keys: string[]) => {
  const hits = scanIdentifiers(keys.map((k) => String(next[k] ?? '')).join('\n'));
  if (hits.length) throw badRequest(`This text may identify a person the agency serves (${[...new Set(hits.map((h) => h.kind))].join(', ')}). Remove it before saving.`);
};

defineObject({
  key: 'marketing_post', label: 'Post', plural: 'Posts', group: 'crm', icon: 'notification', numberPrefix: 'POST', stageField: 'status', dateField: 'scheduled_at', route: '/marketing',
  description: 'A post for the agency’s own channels. It is checked, approved by a named person, then posted by a person. Nothing is published automatically.',
  nameField: 'title',
  rowFilter: notForTrainees,
  fields: [
    text('title', 'Working title', { required: true, searchable: true, maxLength: 160 }), area('body', 'Post text', { searchable: true }), pick('audience', 'Audience', 'marketing_audience', { required: true }),
    multi('channels', 'Where it will appear', 'marketing_channel'), pick('language', 'Language', 'marketing_language', { default: 'english' }), pick('content_type', 'Kind of content', 'marketing_content_type'),
    datetime('scheduled_at', 'Planned for'), ref('campaign_id', 'Campaign or event', 'campaign'), ref('asset_id', 'Image from the library', 'marketing_asset'), text('image_name', 'Image', { help: 'The file name of the image that goes with this post.' }),
    text('image_alt', 'Image description', { help: 'A short description for people who use a screen reader.' }),
    bool('is_client_story', 'This is a client story'), bool('shows_real_person', 'Names or shows a real person'), ref('consent_id', 'Authorization or consent', 'marketing_consent'),
    bool('uses_partner_logo', 'Uses a health plan or county logo'), bool('logo_permission_on_file', 'Written permission for the logo is on file', { visibleWhen: { field: 'uses_partner_logo', in: [true] } }),
    bool('machine_translated', 'Machine translated (draft for human review)'), area('internal_notes', 'Notes for the team'),
    pick('status', 'Status', 'marketing_post_status', { default: 'draft', readOnly: true }), user('drafted_by', 'Written by', { default: '$me', readOnly: true }), num('brand_version', 'Brand profile version', { readOnly: true }),
    json('findings', 'Check findings', { readOnly: true }), datetime('checked_at', 'Last checked', { readOnly: true }), text('checked_hash', 'Checked content', { readOnly: true }), text('checker_version', 'Check rules version', { readOnly: true }),
    user('submitted_by', 'Sent for approval by', { readOnly: true }), datetime('submitted_at', 'Sent for approval', { readOnly: true }), text('changes_requested', 'Changes asked for', { readOnly: true }),
    user('approved_by', 'Approved by', { readOnly: true }), datetime('approved_at', 'Approved', { readOnly: true }), text('approval_hash', 'Approved content fingerprint', { readOnly: true }),
    datetime('published_at', 'Published', { readOnly: true }), user('published_by', 'Marked published by', { readOnly: true }), url('published_link', 'Link to the post', { readOnly: true }), text('publish_note', 'How it was published', { readOnly: true }),
    datetime('withdrawn_at', 'Withdrawn', { readOnly: true }), text('withdrawn_reason', 'Why it was withdrawn', { readOnly: true }), json('history', 'History', { readOnly: true }),
  ],
  sections: [
    { key: 'main', label: 'Post', columns: 2, fields: ['number', 'title', 'audience', 'channels', 'language', 'content_type', 'scheduled_at', 'campaign_id', 'body'] },
    { key: 'image', label: 'Image and people', columns: 2, fields: ['asset_id', 'image_name', 'image_alt', 'is_client_story', 'shows_real_person', 'consent_id', 'uses_partner_logo', 'logo_permission_on_file', 'machine_translated'] },
    { key: 'status', label: 'Check and approval', columns: 3, fields: ['status', 'drafted_by', 'checked_at', 'submitted_by', 'submitted_at', 'changes_requested', 'approved_by', 'approved_at', 'published_at', 'published_by', 'published_link', 'publish_note', 'withdrawn_at', 'withdrawn_reason'] },
    { key: 'notes', label: 'Notes', columns: 1, fields: ['internal_notes'] },
  ],
  listColumns: ['number', 'title', 'audience', 'channels', 'status', 'scheduled_at', 'drafted_by', 'approved_by'],
  defaultSort: { field: 'scheduled_at', dir: 'desc' },
  hooks: {
    beforeSave: async (ctx, next, existing) => {
      if (isSystemWrite(next)) return;
      await requirePermission(ctx, 'marketing.manage', MANAGE_MESSAGE);
      if (existing && ['published', 'withdrawn'].includes(String(existing.status)) && editClearsApproval(existing, next)) throw badRequest('This post was published or withdrawn and is kept as it was. Copy it to make a new one.');
      if (next.is_client_story === true || (next.is_client_story === undefined && existing?.is_client_story === true)) next.shows_real_person = true;
      // Any change to the words, the image or where it goes sends an approved or waiting post back to draft.
      if (existing && ['approved', 'pending_approval', 'counsel_review'].includes(String(existing.status)) && editClearsApproval(existing, next)) {
        next.status = 'draft'; next.approved_by = null; next.approved_at = null; next.approval_hash = null; next.submitted_by = null; next.submitted_at = null;
      }
    },
    beforeDelete: (_ctx, existing) => { if (['published', 'withdrawn', 'approved'].includes(String(existing.status))) throw badRequest('An approved or published post is kept with its approval. Withdraw it instead.'); },
  },
});

defineObject({
  key: 'marketing_asset', label: 'Library item', plural: 'Content library', group: 'crm', icon: 'picture', hidden: true, stageField: 'status',
  description: 'Approved wording, images and post templates the agency may reuse. Kept apart from member documents.',
  nameField: 'name',
  rowFilter: notForTrainees,
  fields: [
    text('name', 'Name', { required: true, searchable: true }), pick('kind', 'Kind', 'marketing_asset_kind', { required: true, default: 'text' }), pick('content_type', 'Kind of content', 'marketing_content_type'), pick('audience', 'Audience', 'marketing_audience'),
    pick('language', 'Language', 'marketing_language', { default: 'english' }), area('body', 'Text', { searchable: true, visibleWhen: { field: 'kind', in: ['text', 'template'] } }),
    text('alt_text', 'Image description', { visibleWhen: { field: 'kind', in: ['image'] } }), num('width', 'Width (pixels)', { visibleWhen: { field: 'kind', in: ['image'] } }), num('height', 'Height (pixels)', { visibleWhen: { field: 'kind', in: ['image'] } }),
    text('file_name', 'File', { readOnly: true }), text('file_mime', 'File type', { readOnly: true }), num('file_size', 'File size (bytes)', { readOnly: true }), text('file_id', 'Stored file', { readOnly: true }),
    bool('right_to_use_confirmed', 'I confirm the agency has the right to use this', { help: 'Required for every image.' }), bool('is_stock_photo', 'Stock photo'), text('license_note', 'License or credit', { help: 'Where a stock photo came from and its license.' }),
    bool('shows_real_person', 'Shows a real person'), ref('consent_id', 'Consent', 'marketing_consent'), bool('ai_generated', 'AI-generated image'), bool('machine_translated', 'Machine translated (draft for human review)'),
    pick('status', 'Status', 'marketing_item_status', { default: 'draft', readOnly: true }), user('approved_by', 'Approved by', { readOnly: true }), date('approved_on', 'Approved on', { readOnly: true }),
    date('last_reviewed_on', 'Last reviewed'), user('reviewer_id', 'Reviewer'), area('compliance_notes', 'Notes for people using this'),
  ],
  sections: [
    { key: 'main', label: 'Library item', columns: 2, fields: ['name', 'kind', 'content_type', 'audience', 'language', 'body', 'alt_text', 'width', 'height', 'file_name', 'file_size'] },
    { key: 'rights', label: 'Rights and people', columns: 2, fields: ['right_to_use_confirmed', 'is_stock_photo', 'license_note', 'shows_real_person', 'consent_id', 'ai_generated', 'machine_translated'] },
    { key: 'review', label: 'Review', columns: 2, fields: ['status', 'approved_by', 'approved_on', 'last_reviewed_on', 'reviewer_id', 'compliance_notes'] },
  ],
  listColumns: ['name', 'kind', 'content_type', 'audience', 'language', 'status', 'last_reviewed_on'],
  defaultSort: { field: 'name', dir: 'asc' },
  hooks: {
    beforeSave: async (ctx, next, existing) => {
      if (isSystemWrite(next)) return;
      await requirePermission(ctx, 'marketing.manage', MANAGE_MESSAGE);
      const value = (key: string) => (next[key] !== undefined ? next[key] : existing?.[key]);
      mustBeClean(next, ['name', 'body', 'alt_text', 'compliance_notes']);
      if (value('kind') === 'image' && value('right_to_use_confirmed') !== true) throw badRequest('Confirm that the agency has the right to use this image.');
      if (value('is_stock_photo') === true && !String(value('license_note') ?? '').trim()) throw badRequest('A stock photo needs a note of its license or credit.');
      // Changing the words or the picture of an approved item sends it back to draft for a fresh approval.
      if (existing?.status === 'approved' && ['body', 'alt_text', 'shows_real_person', 'consent_id', 'kind'].some((k) => next[k] !== undefined && JSON.stringify(next[k] ?? null) !== JSON.stringify(existing[k] ?? null))) {
        next.status = 'draft'; next.approved_by = null; next.approved_on = null;
      }
    },
  },
});

defineObject({
  key: 'marketing_fact', label: 'Approved public fact', plural: 'Approved public facts', group: 'crm', icon: 'check-circle', hidden: true, stageField: 'status', dateField: 'expires_on',
  description: 'A statement the agency may say in public, with its source, who approved it and when it stops being current. Expired facts are not offered to posts.',
  nameField: 'statement',
  rowFilter: notForTrainees,
  fields: [
    text('statement', 'Statement', { required: true, searchable: true, maxLength: 400 }), text('source', 'Source', { required: true, help: 'Where the figure or statement comes from, with its period.' }), url('source_url', 'Link to the source'),
    pick('status', 'Status', 'marketing_item_status', { default: 'draft', readOnly: true }), user('approved_by', 'Approved by', { readOnly: true }), date('approved_on', 'Approved on', { readOnly: true }),
    date('expires_on', 'Stops being current on', { required: true }), bool('names_plan_or_county', 'Names a health plan or a county'),
    bool('permission_on_file', 'Written permission to name them is on file', { visibleWhen: { field: 'names_plan_or_county', in: [true] } }), text('permission_document', 'Where the permission is filed', { visibleWhen: { field: 'names_plan_or_county', in: [true] } }),
    area('notes', 'Notes'),
  ],
  sections: [{ key: 'main', label: 'Approved public fact', columns: 2, fields: ['statement', 'source', 'source_url', 'expires_on', 'status', 'approved_by', 'approved_on', 'names_plan_or_county', 'permission_on_file', 'permission_document', 'notes'] }],
  listColumns: ['statement', 'source', 'status', 'approved_by', 'expires_on', 'names_plan_or_county'],
  defaultSort: { field: 'expires_on', dir: 'asc' },
  hooks: {
    beforeSave: async (ctx, next, existing) => {
      if (isSystemWrite(next)) return;
      await requirePermission(ctx, 'marketing.manage', MANAGE_MESSAGE);
      mustBeClean(next, ['statement', 'source', 'notes']);
      if (existing?.status === 'approved' && next.statement !== undefined && next.statement !== existing.statement) { next.status = 'draft'; next.approved_by = null; next.approved_on = null; }
    },
  },
});

defineObject({
  key: 'marketing_consent', label: 'Story or photo consent', plural: 'Story and photo consents', group: 'crm', icon: 'safety-certificate', hidden: true, numberPrefix: 'MC', stageField: 'status', dateField: 'expires_on',
  description: 'Tracks a signed authorization to use a client story, or a staff member’s consent to appear in a post. It holds a request number, never a client’s name or details.',
  nameTemplate: '{number} {request_reference}',
  rowFilter: notForTrainees,
  fields: [
    pick('kind', 'Kind', 'marketing_consent_kind', { required: true, default: 'client_story' }),
    text('request_reference', 'Request number', { searchable: true, maxLength: 60, help: 'The number of the story request kept in the care area. Do not type the person’s name or any detail about them here.' }),
    user('staff_user_id', 'Staff member', { visibleWhen: { field: 'kind', in: ['staff_media'] } }),
    pick('status', 'Status', 'marketing_consent_status', { default: 'requested', readOnly: true }), multi('scope', 'May be used on', 'marketing_channel'), date('signed_on', 'Signed on'), date('expires_on', 'Expires on'),
    text('authorization_document', 'Where the signed authorization is filed', { help: 'A document number or location. The signed form itself stays out of the marketing area.' }),
    bool('name_may_be_used', 'The person’s name may be used'), bool('photo_may_be_used', 'A photo may be used'),
    date('revoked_on', 'Revoked on', { readOnly: true }), text('revoked_reason', 'Note on the revocation', { readOnly: true }), user('revoked_by', 'Recorded by', { readOnly: true }), text('notes', 'Notes', { help: 'No names and no health details.' }),
  ],
  sections: [{ key: 'main', label: 'Consent', columns: 2, fields: ['number', 'kind', 'request_reference', 'staff_user_id', 'status', 'scope', 'signed_on', 'expires_on', 'authorization_document', 'name_may_be_used', 'photo_may_be_used', 'revoked_on', 'revoked_reason', 'notes'] }],
  listColumns: ['number', 'kind', 'request_reference', 'staff_user_id', 'status', 'scope', 'signed_on', 'expires_on'],
  defaultSort: { field: 'expires_on', dir: 'asc' },
  hooks: {
    beforeSave: async (ctx, next, existing) => {
      if (isSystemWrite(next)) return;
      await requirePermission(ctx, 'marketing.manage', MANAGE_MESSAGE);
      const value = (key: string) => (next[key] !== undefined ? next[key] : existing?.[key]);
      mustBeClean(next, ['request_reference', 'notes', 'authorization_document']);
      if (existing?.status === 'revoked') throw badRequest('This consent was revoked and is kept as it was. Record a new one if the person signs again.');
      if (value('kind') === 'client_story' && !String(value('request_reference') ?? '').trim()) throw badRequest('Enter the story request number.');
      if (value('kind') === 'client_story' && value('staff_user_id')) next.staff_user_id = null;
      if (value('kind') === 'staff_media' && !value('staff_user_id')) throw badRequest('Choose the staff member.');
      const signed = String(value('signed_on') ?? '').slice(0, 10);
      const expires = String(value('expires_on') ?? '').slice(0, 10);
      if (signed && expires && expires < signed) throw badRequest('The consent cannot expire before it was signed.');
      // The status follows the facts: signed needs both the date and where the signed form is filed.
      next.status = signed && String(value('authorization_document') ?? '').trim() ? 'signed' : 'requested';
    },
    beforeDelete: (_ctx, existing) => { if (existing.status !== 'requested') throw badRequest('A signed or revoked consent is kept as a record.'); },
  },
});
