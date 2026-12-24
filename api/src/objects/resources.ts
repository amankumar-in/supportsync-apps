// The agency's own directory of community programs. Precedents: findhelp (search by need and ZIP code, "suggest an edit"), 211 (AIRS taxonomy: what a listing must say), Google Maps (list beside a map).
import { fieldError } from '../lib/errors.js';
import { now } from '../lib/clock.js';
import { dayIn, zoneOf } from '../lib/agency-date.js';
import { SYSTEM_WRITE } from './clinical.js';
import { defineObject, definePicklist } from '../platform/registry.js';
import { address, addressKeys, area, bool, date, datetime, email, json, multi, num, phone, pick, ref, tags, text, url, user } from './helpers.js';

const c = (value: string, label: string, color?: string, closed?: boolean) => ({ value, label, color, closed });
definePicklist('resource_accepting', 'New clients', [c('yes', 'Accepting new clients', 'green'), c('waitlist', 'Waiting list', 'gold'), c('no', 'Not accepting new clients', 'red'), c('unknown', 'Not known', 'default')], true);
definePicklist('resource_cost', 'Cost', [c('free', 'Free'), c('sliding', 'Sliding scale'), c('medi_cal', 'Covered by Medi-Cal'), c('insurance', 'Insurance'), c('fee', 'Fee'), c('unknown', 'Not known')]);
definePicklist('resource_share_method', 'Method', [c('text', 'Text message'), c('email', 'Email'), c('print', 'Printed'), c('told', 'Told in person or by phone')], true);
definePicklist('resource_status', 'Status', [c('active', 'Active', 'green'), c('closed', 'Closed', 'default', true)], true);
definePicklist('resource_group', 'Population served', [c('adults', 'Adults'), c('seniors', 'Older adults'), c('children', 'Children'), c('youth', 'Youth'), c('families', 'Families'), c('pregnant', 'Pregnant people and new parents'), c('unhoused', 'People without housing'), c('veterans', 'Veterans'), c('disability', 'People with disabilities'), c('immigrants', 'Immigrants'), c('survivors', 'Survivors of violence'), c('reentry', 'People leaving custody')]);
definePicklist('resource_suggestion_kind', 'Suggestion', [c('edit', 'Change details'), c('outdated', 'Out of date'), c('closed', 'Program closed')], true);
definePicklist('resource_suggestion_status', 'Status', [c('pending', 'To review', 'gold'), c('accepted', 'Accepted', 'green', true), c('declined', 'Declined', 'default', true)], true);

defineObject({
  key: 'need_category', label: 'Need category', plural: 'Need categories', group: 'crm', icon: 'appstore', writePermission: 'resources.manage',
  description: 'Needs that directory listings and outgoing referrals are sorted by',
  nameField: 'name',
  fields: [
    text('name', 'Name', { required: true, searchable: true, maxLength: 80, unique: true }), text('name_es', 'Name in Spanish', { maxLength: 80 }), text('code', 'Code', { readOnly: true }),
    multi('services', 'Referral services', 'referral_out_service', { help: 'Services on outgoing referrals that meet this need.' }),
    json('answers', 'Screening answers'), json('required_fields', 'Required on a referral'), num('position', 'Order', { min: 1, max: 999 }), pick('status', 'Status', 'active_status', { default: 'active' }),
  ],
  sections: [{ key: 'main', label: 'Need category', columns: 2, fields: ['name', 'name_es', 'services', 'position', 'status'] }],
  listColumns: ['name', 'services', 'position', 'status'], defaultSort: { field: 'position', dir: 'asc' },
});

/** Facts of a listing that a staff member may suggest to change. */
export const LISTING_FACTS = ['name', 'needs', 'description', 'eligibility', 'groups', 'documents_needed', 'hours', 'hours_note', 'phone', 'email', 'website', 'street', 'unit', 'city', 'state', 'zip', 'county', 'service_area', 'languages', 'cost', 'cost_note', 'accepting', 'how_to_apply'] as const;
defineObject({
  key: 'resource', label: 'Directory listing', plural: 'Directory listings', group: 'crm', icon: 'environment', writePermission: 'resources.manage', route: '/directory', dateField: 'verified_on',
  description: 'Community programs members can be sent to',
  nameField: 'name',
  fields: [
    text('name', 'Program name', { required: true, searchable: true, maxLength: 200 }), ref('organization_id', 'Organization', 'organization'), json('needs', 'Needs', { listOf: 'need_category', required: true }),
    area('description', 'Services offered', { required: true, searchable: true, maxLength: 4000 }), area('eligibility', 'Eligibility requirements', { searchable: true, maxLength: 2000 }), multi('groups', 'Population served', 'resource_group'), area('documents_needed', 'Documents to bring', { maxLength: 2000 }), area('how_to_apply', 'How to apply', { maxLength: 2000 }),
    json('hours', 'Hours'), text('hours_note', 'Notes on hours', { maxLength: 300 }), phone('phone', 'Phone'), email('email', 'Email'), url('website', 'Website'),
    ...address(), pick('county', 'County', 'county_ca'), text('service_area', 'Area served', { maxLength: 300, searchable: true }), num('latitude', 'Latitude', { decimals: 6, min: -90, max: 90, readOnly: true }), num('longitude', 'Longitude', { decimals: 6, min: -180, max: 180, readOnly: true }), bool('confidential_address', 'Address is confidential', { help: 'Only the city is shown, for example for a shelter.' }), text('private_address', 'Confidential address', { maxLength: 300, seenWith: 'resources.manage' }),
    multi('languages', 'Languages', 'language'), pick('cost', 'Cost', 'resource_cost', { default: 'unknown' }), text('cost_note', 'Notes on cost', { maxLength: 300 }), pick('accepting', 'New clients', 'resource_accepting', { default: 'unknown', required: true }),
    json('translations', 'Translations'), text('source', 'Source', { readOnly: true }), datetime('loaded_at', 'Loaded', { readOnly: true }), text('source_key', 'Source ID', { readOnly: true }),
    date('verified_on', 'Last verified', { readOnly: true }), user('verified_by', 'Verified by', { readOnly: true }), text('verified_how', 'Verified how', { readOnly: true }), bool('flagged', 'Flagged', { readOnly: true }),
    pick('status', 'Status', 'resource_status', { default: 'active' }), area('staff_notes', 'Staff notes', { help: 'Never shown to members.' }), tags('tags', 'Tags'),
  ],
  sections: [
    { key: 'main', label: 'Program', columns: 2, fields: ['name', 'organization_id', 'needs', 'accepting', 'description', 'how_to_apply'] },
    { key: 'who', label: 'Eligibility', columns: 2, fields: ['groups', 'eligibility', 'documents_needed', 'languages', 'cost', 'cost_note'] },
    { key: 'where', label: 'Location and hours', columns: 2, fields: [...addressKeys(), 'county', 'service_area', 'confidential_address', 'private_address', 'hours', 'hours_note'] },
    { key: 'reach', label: 'Contact details', columns: 2, fields: ['phone', 'email', 'website'] },
    { key: 'state', label: 'Listing', columns: 2, fields: ['status', 'verified_on', 'verified_by', 'verified_how', 'source', 'loaded_at', 'staff_notes', 'tags'] },
  ],
  listColumns: ['name', 'needs', 'city', 'phone', 'accepting', 'verified_on', 'status'], defaultSort: { field: 'name', dir: 'asc' },
  related: [{ object: 'referral_out', field: 'resource_id', label: 'Referrals to this program' }],
  hooks: {
    beforeSave: async (ctx, next, existing) => {
      const value = (k: string) => (next[k] !== undefined ? next[k] : existing?.[k]); delete (next as Record<symbol, unknown>)[SYSTEM_WRITE];
      if (!Array.isArray(value('needs')) || !(value('needs') as unknown[]).length) throw fieldError('needs', 'Needs is required.');
      const { hoursProblem } = await import('../modules/resources/hours.js'); const bad = hoursProblem(value('hours')); if (bad) throw fieldError('hours', bad);
      // The street and the ZIP code of a confidential place are kept apart, whichever way they arrive: no list, search, file or map has them.
      if (value('confidential_address') === true) {
        const said = (k: string) => String(value(k) ?? '').trim(); const street = [said('street'), said('unit')].filter(Boolean).join(' ');
        if (street || said('zip')) { if (!next.private_address && (street || !existing?.private_address)) next.private_address = [street, said('city'), [said('state'), said('zip')].filter(Boolean).join(' ')].filter(Boolean).join(', '); next.street = null; next.unit = null; next.zip = null; }
      }
      if (next.zip !== undefined || (!existing && !next.latitude)) { const { placeOf } = await import('../modules/resources/places.js'); const at = placeOf(value('zip') as string | null); next.latitude = at?.lat ?? null; next.longitude = at?.lon ?? null; }
      // A person who enters a listing has just learned its facts: that is its first verification. One from a file is verified by nobody yet.
      if (!existing && !next.source) { next.verified_on = dayIn(await zoneOf(ctx.query, ctx.agencyId), now()); next.verified_by = ctx.userId; next.source = 'Entered by staff'; }
    },
  },
});

defineObject({
  key: 'resource_suggestion', label: 'Listing suggestion', plural: 'Listing suggestions', group: 'crm', icon: 'edit', everyoneViews: true, hidden: true, kept: true, addOnly: true, stageField: 'status',
  description: 'Changes staff suggested for directory listings',
  nameTemplate: '{kind}',
  fields: [
    ref('resource_id', 'Directory listing', 'resource', { required: true }), pick('kind', 'Suggestion', 'resource_suggestion_kind', { required: true }), json('changes', 'Suggested values'), area('note', 'Comments', { maxLength: 1000 }),
    user('suggested_by', 'Suggested by', { readOnly: true }), pick('status', 'Status', 'resource_suggestion_status', { default: 'pending' }), user('decided_by', 'Decided by', { readOnly: true }), datetime('decided_at', 'Decision date', { readOnly: true }), text('decision_note', 'Reason', { readOnly: true }),
  ],
  sections: [{ key: 'main', label: 'Suggestion', columns: 2, fields: ['resource_id', 'kind', 'note', 'suggested_by', 'status', 'decided_by', 'decided_at', 'decision_note'] }],
  listColumns: ['resource_id', 'kind', 'note', 'suggested_by', 'status'], defaultSort: { field: 'created_at', dir: 'desc' },
});

defineObject({
  key: 'resource_list', label: 'Resource list', plural: 'Resource lists', group: 'crm', icon: 'unordered-list', writePermission: 'resources.manage', hidden: true,
  description: 'Chosen listings that all staff can open, for example food help in one part of the county',
  // A list that is not published yet is seen by those who make it.
  rowFilter: (ctx) => (ctx.can('resources.manage') ? null : '(t.published)'),
  nameField: 'name',
  fields: [text('name', 'Name', { required: true, searchable: true, maxLength: 120 }), area('description', 'Description', { maxLength: 500 }), json('items', 'Directory listings', { listOf: 'resource', required: true }), bool('published', 'Published to all staff', { default: false })],
  sections: [{ key: 'main', label: 'Resource list', columns: 1, fields: ['name', 'description', 'items', 'published'] }],
  listColumns: ['name', 'description', 'published'], defaultSort: { field: 'name', dir: 'asc' },
});

defineObject({
  key: 'resource_share', label: 'Shared resources', plural: 'Shared resources', group: 'care', icon: 'share-alt', phi: true, addOnly: true, kept: true, hidden: true, dateField: 'shared_at',
  description: 'Directory listings given to members',
  nameTemplate: '{summary}',
  fields: [
    ref('member_id', 'Member', 'member', { required: true }), ref('episode_id', 'Episode', 'episode'), json('items', 'Directory listings', { listOf: 'resource' }), text('summary', 'Shared', { searchable: true }), pick('method', 'Method', 'resource_share_method', { required: true }),
    pick('language', 'Language', 'language'), datetime('shared_at', 'Date', { readOnly: true }), user('shared_by', 'Shared by', { readOnly: true }), text('message_id', 'Message', { readOnly: true }),
  ],
  sections: [{ key: 'main', label: 'Shared resources', columns: 2, fields: ['member_id', 'summary', 'method', 'language', 'shared_at', 'shared_by'] }],
  listColumns: ['member_id', 'summary', 'method', 'shared_at', 'shared_by'], defaultSort: { field: 'shared_at', dir: 'desc' },
});
