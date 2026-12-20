// Communications: conversations (the shared inbox), team queues, message templates and broadcasts.
// The messages themselves, staff chat and the delivery queue live in tables owned by
// modules/messaging (they are not edited as ordinary records).
import { badRequest } from '../lib/errors.js';
import { defineObject, definePicklist as list } from '../platform/registry.js';
import { area, bool, datetime, json, num, pick, ref, tags, text, user } from './helpers.js';

const c = (value: string, label: string, color?: string, closed?: boolean) => ({ value, label, color, closed });

// Locked: the inbox views, the sending rules and the delivery queue depend on these values.
list('conversation_status', 'Conversation status', [c('open', 'Open', 'blue'), c('pending', 'Waiting on member', 'gold'), c('closed', 'Closed', 'default', true)], true);
list('message_channel', 'Message channel', [c('secure', 'Secure message', 'green'), c('sms', 'Text message', 'blue'), c('email', 'Email', 'purple'), c('note', 'Internal note', 'gold')], true);
list('message_purpose', 'Message purpose', [
  c('operational', 'Operational notice', 'blue'), c('action_prompt', 'Action prompt', 'cyan'), c('secure_prompt', 'Secure message prompt', 'green'), c('sensitive', 'Sensitive', 'red'),
], true);
list('template_channel', 'Template channel', [c('any', 'Any channel'), c('secure', 'Secure message'), c('sms', 'Text message'), c('email', 'Email')], true);
list('template_scope', 'Who can use it', [c('team', 'Everyone at the agency'), c('personal', 'Only me')], true);
list('queue_assignment', 'How new conversations are given out', [c('manual', 'Someone picks them up'), c('round_robin', 'Take turns'), c('least_busy', 'Whoever has the fewest open')], true);
list('broadcast_status', 'Broadcast status', [c('draft', 'Draft', 'default'), c('scheduled', 'Scheduled', 'gold'), c('sending', 'Sending', 'blue'), c('sent', 'Sent', 'green', true), c('cancelled', 'Cancelled', 'default', true)], true);
list('broadcast_audience', 'Broadcast audience', [c('member', 'Members'), c('contact', 'Contacts'), c('lead', 'Leads')], true);
// Agencies can change these.
list('conversation_category', 'Conversation category', ['Appointment', 'Documents', 'Benefits and coverage', 'Billing', 'Care question', 'Referral', 'Other']);
list('template_folder', 'Template folder', ['Appointments', 'Outreach', 'Documents', 'Follow-up', 'Partners', 'General']);

defineObject({
  key: 'message_queue', label: 'Team inbox', plural: 'Team inboxes', group: 'messaging', icon: 'inbox', hidden: true, nameField: 'name',
  description: 'A shared queue of conversations that a group of staff answer together, with its own response target.',
  fields: [
    text('name', 'Name', { required: true, searchable: true }), area('description', 'What comes here'),
    json('member_ids', 'People who answer'), pick('assignment_method', 'How new conversations are given out', 'queue_assignment', { default: 'manual' }),
    num('first_response_minutes', 'First response target (minutes)', { min: 1, max: 43200, help: 'How long a new message may wait for a first reply. Leave empty for no target. This is your agency’s own target, not a rule from a health plan.' }),
    num('max_open_per_person', 'Most open conversations per person', { min: 1, max: 500 }),
    multiCategories(), bool('is_default', 'New conversations come here when no rule matches'), bool('active', 'In use', { default: true }),
    text('rr_last_user_id', 'Last person given a conversation', { readOnly: true }),
  ],
  sections: [{ key: 'main', label: 'Team inbox', columns: 2, fields: ['name', 'description', 'assignment_method', 'first_response_minutes', 'max_open_per_person', 'categories', 'is_default', 'active'] }],
  listColumns: ['name', 'assignment_method', 'first_response_minutes', 'is_default', 'active'],
});

function multiCategories() {
  return { key: 'categories', label: 'Categories sent here', type: 'multipicklist' as const, picklist: 'conversation_category' };
}

defineObject({
  key: 'conversation', label: 'Conversation', plural: 'Conversations', group: 'messaging', icon: 'message', hidden: true, phi: true, nameField: 'subject', dateField: 'last_message_at',
  description: 'One thread of messages with a member, a helper or an outside contact, across secure messages, texts, email and internal notes.',
  fields: [
    text('subject', 'Subject', { required: true, searchable: true, maxLength: 200 }),
    pick('status', 'Status', 'conversation_status', { default: 'open', required: true }), pick('priority', 'Priority', 'priority', { default: 'normal' }),
    pick('category', 'Category', 'conversation_category'), pick('channel', 'Latest channel', 'message_channel', { readOnly: true }),
    user('assignee_id', 'Assigned to'), ref('queue_id', 'Team inbox', 'message_queue'), tags('tags', 'Tags'),
    ref('member_id', 'Member', 'member'), text('linked_object', 'Linked record type', { readOnly: true }), text('linked_id', 'Linked record', { readOnly: true }), text('linked_name', 'Linked to', { readOnly: true }),
    text('external_address', 'Phone or email (not matched to a person)', { readOnly: true }),
    bool('sensitive', 'Sensitive', { help: 'Hides the message preview in lists and limits outside wording to "Please call us".' }), bool('replies_off', 'Replies turned off'),
    datetime('snoozed_until', 'Snoozed until'), datetime('last_message_at', 'Last message', { readOnly: true }), datetime('last_inbound_at', 'Last message from them', { readOnly: true }),
    text('last_preview', 'Preview', { readOnly: true }), datetime('waiting_since', 'Waiting since', { readOnly: true }),
    datetime('first_response_due_at', 'First reply due', { readOnly: true }), datetime('first_responded_at', 'First reply sent', { readOnly: true }),
    datetime('closed_at', 'Closed', { readOnly: true }), text('merged_into_id', 'Merged into', { readOnly: true }), num('message_count', 'Messages', { readOnly: true }),
  ],
  sections: [
    { key: 'main', label: 'Conversation', columns: 2, fields: ['subject', 'status', 'priority', 'category', 'assignee_id', 'queue_id', 'tags', 'member_id', 'linked_name', 'sensitive', 'replies_off', 'snoozed_until'] },
    { key: 'timing', label: 'Timing', columns: 2, fields: ['last_message_at', 'last_inbound_at', 'waiting_since', 'first_response_due_at', 'first_responded_at', 'closed_at'] },
  ],
  listColumns: ['subject', 'status', 'priority', 'assignee_id', 'queue_id', 'member_id', 'last_message_at'],
  defaultSort: { field: 'last_message_at', dir: 'desc' },
});

defineObject({
  key: 'message_template', label: 'Message template', plural: 'Message templates', group: 'messaging', icon: 'snippets', hidden: true, nameField: 'name',
  description: 'Saved replies with merge fields. Each template can have a version per language; the member’s written language picks the version.',
  fields: [
    text('name', 'Name', { required: true, searchable: true, maxLength: 120 }), pick('channel', 'Channel', 'template_channel', { default: 'any', required: true }),
    pick('purpose', 'Purpose', 'message_purpose', { default: 'operational', required: true, help: 'Decides what may be said outside the secure inbox. Secure message prompts and sensitive messages never carry details.' }),
    pick('language', 'Language', 'language', { default: 'english', required: true }), ref('variant_of_id', 'Language version of', 'message_template'),
    pick('folder', 'Folder', 'template_folder'), pick('scope', 'Who can use it', 'template_scope', { default: 'team' }),
    text('subject', 'Email subject', { maxLength: 200 }), area('body', 'Message', { required: true, searchable: true }),
    text('shortcut', 'Shortcut', { maxLength: 30, help: 'Type / and this word in the reply box to insert the template.' }),
    bool('approved', 'Approved for sending outside the secure inbox', { default: false, readOnly: true, help: 'Texts and emails that leave the secure inbox use approved templates.' }), user('approved_by', 'Approved by', { readOnly: true }),
    bool('active', 'In use', { default: true }), num('use_count', 'Times used', { readOnly: true }),
  ],
  sections: [{ key: 'main', label: 'Template', columns: 2, fields: ['name', 'channel', 'purpose', 'language', 'variant_of_id', 'folder', 'scope', 'shortcut', 'subject', 'body', 'approved', 'active'] }],
  listColumns: ['name', 'channel', 'purpose', 'language', 'folder', 'approved', 'active'],
  hooks: {
    beforeSave: (_ctx, next, existing) => {
      // New wording has not been approved: changing the message or its purpose withdraws the approval.
      if (existing?.approved === true && ((next.body !== undefined && next.body !== existing.body) || (next.purpose !== undefined && next.purpose !== existing.purpose) || (next.subject !== undefined && (next.subject ?? null) !== (existing.subject ?? null)))) {
        next.approved = false; next.approved_by = null;
      }
      const body = String(next.body ?? existing?.body ?? '');
      if ((next.channel ?? existing?.channel) === 'sms' && body.length > 600) throw badRequest('Text message templates can be at most 600 characters.');
      if (['secure_prompt', 'sensitive'].includes(String(next.purpose ?? existing?.purpose)) && /\{\{\s*(member|record)\.(?!first_name|preferred_name)/.test(body)) {
        throw badRequest('This kind of template cannot include details about the person. Use only their first name, your agency name and the link.');
      }
    },
  },
});

defineObject({
  key: 'broadcast', label: 'Broadcast', plural: 'Broadcasts', group: 'messaging', icon: 'notification', hidden: true, nameField: 'name', stageField: 'status',
  description: 'One templated message sent to a filtered list of members or contacts. Every person is checked against the sending rules first.',
  fields: [
    text('name', 'Name', { required: true, searchable: true }), pick('status', 'Status', 'broadcast_status', { default: 'draft', required: true }),
    pick('audience', 'Send to', 'broadcast_audience', { default: 'member', required: true }), pick('channel', 'Channel', 'message_channel', { default: 'sms', required: true }),
    ref('template_id', 'Template', 'message_template', { required: true }), json('filters', 'Who is included'), text('filter_match', 'Match'),
    num('throttle_per_minute', 'Messages per minute', { min: 1, max: 600, default: 30 }), datetime('scheduled_at', 'Send at'),
    datetime('started_at', 'Started', { readOnly: true }), datetime('finished_at', 'Finished', { readOnly: true }),
    num('total_count', 'People', { readOnly: true }), num('sent_count', 'Sent', { readOnly: true }), num('skipped_count', 'Skipped', { readOnly: true }), num('failed_count', 'Failed', { readOnly: true }),
  ],
  sections: [{ key: 'main', label: 'Broadcast', columns: 2, fields: ['name', 'status', 'audience', 'channel', 'template_id', 'throttle_per_minute', 'scheduled_at', 'total_count', 'sent_count', 'skipped_count', 'failed_count'] }],
  listColumns: ['name', 'status', 'audience', 'channel', 'total_count', 'sent_count', 'skipped_count', 'created_at'],
  defaultSort: { field: 'created_at', dir: 'desc' },
});
