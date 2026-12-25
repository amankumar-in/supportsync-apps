// Communications: conversations (the shared inbox), team queues, message templates and broadcasts.
// The messages themselves, staff chat and the delivery queue live in tables owned by
// modules/messaging (they are not edited as ordinary records).
import { query } from '../db/client.js';
import { memberContentSql } from '../modules/messaging/member-content.js';
import { now } from '../lib/clock.js';
import { badRequest, fieldError } from '../lib/errors.js';
import { checkedHours } from '../modules/messaging/hours.js';
import { healthFieldProblem } from '../modules/messaging/wording.js';
import { defineObject, definePicklist as list } from '../platform/registry.js';
import { area, bool, datetime, email, json, num, pick, ref, tags, text, user } from './helpers.js';

const c = (value: string, label: string, color?: string, closed?: boolean) => ({ value, label, color, closed });

// Locked: the inbox views, the sending rules and the delivery queue depend on these values.
list('conversation_status', 'Conversation status', [c('open', 'Open', 'blue'), c('pending', 'Waiting for their reply', 'gold'), c('closed', 'Closed', 'default', true)], true);
list('message_channel', 'Message channel', [c('secure', 'Secure message', 'green'), c('sms', 'Text message', 'blue'), c('email', 'Email', 'purple'), c('note', 'Internal note', 'gold'), c('call', 'Call', 'cyan'), c('fax', 'Fax', 'geekblue'), c('voicemail', 'Voicemail', 'geekblue')], true);
list('message_purpose', 'Message purpose', [
  c('operational', 'Operational notice', 'blue'), c('action_prompt', 'Action prompt', 'cyan'), c('secure_prompt', 'Secure message prompt', 'green'), c('sensitive', 'Sensitive', 'red'),
], true);
list('template_channel', 'Template channel', [c('any', 'Any channel'), c('secure', 'Secure message'), c('sms', 'Text message'), c('email', 'Email'), c('todo', 'Member to-do'), c('push', 'Browser notification')], true);
list('todo_kind', 'To-do type', [c('answer', 'Question'), c('upload', 'Upload'), c('confirm', 'Confirmation'), c('rsvp', 'Yes or no'), c('review', 'Information to read')], true);
list('template_use', 'Automatic message', [
  c('appointment_reminder', 'Appointment reminder'), c('appointment_confirm', 'Request to confirm an appointment'), c('appointment_created', 'Appointment booked'), c('appointment_changed', 'Appointment changed'), c('appointment_cancelled', 'Appointment canceled'),
  c('appointment_offer', 'Time offered from the waitlist'), c('appointment_taken', 'Offered time taken'), c('appointment_accepted', 'Requested appointment booked'), c('appointment_proposed', 'Another time proposed'), c('appointment_declined', 'Requested time not available'),
  c('appointment_feedback', 'Question after a visit'), c('text_warning', 'Warning about unencrypted texts'),
  c('push_any', 'Every browser notification'), c('push_message', 'New message'), c('push_task', 'Task'), c('push_calendar', 'Reminder or arrival'), c('push_approval', 'Approval that waits'),
], true);
list('template_scope', 'Visibility', [c('team', 'Everyone at the agency'), c('group', 'One team'), c('personal', 'Private')], true);
list('queue_assignment', 'Assignment method', [c('manual', 'Manual'), c('round_robin', 'Round robin'), c('least_busy', 'Least busy')], true);
list('broadcast_status', 'Broadcast status', [c('draft', 'Draft', 'default'), c('scheduled', 'Scheduled', 'gold'), c('sending', 'Sending', 'blue'), c('sent', 'Sent', 'green', true), c('cancelled', 'Canceled', 'default', true)], true);
list('broadcast_audience', 'Broadcast audience', [c('member', 'Members'), c('contact', 'Contacts'), c('lead', 'Leads'), c('organization', 'Organizations')], true);
// Agencies can change these.
list('conversation_category', 'Conversation category', ['Appointment', 'Documents', 'Benefits and coverage', 'Billing', 'Care question', 'Referral', 'Other']);
list('template_folder', 'Template folder', ['Appointments', 'Outreach', 'Documents', 'Follow-up', 'Partners', 'General']);

defineObject({
  key: 'message_queue', label: 'Team inbox', plural: 'Team inboxes', group: 'messaging', icon: 'inbox', hidden: true, nameField: 'name',
  description: 'Shared team inbox',
  fields: [
    text('name', 'Name', { required: true, searchable: true, unique: true }), area('description', 'Description'),
    json('member_ids', 'Members'), json('role_access', 'Access by role'), pick('assignment_method', 'Assignment method', 'queue_assignment', { default: 'manual' }),
    num('first_response_minutes', 'First response target (minutes)', { min: 1, max: 43200 }),
    num('next_response_minutes', 'Next reply target (minutes)', { min: 1, max: 43200 }),
    num('max_open_per_person', 'Maximum open per user', { min: 1, max: 500 }),
    email('email_address', 'Email address', { help: 'Email to this address comes to this inbox, and answers go back to it.' }), area('email_signature', 'Email signature', { maxLength: 1000, help: 'Added to email from this inbox instead of the writer’s own signature.' }), text('from_name', 'Sender name', { maxLength: 60, help: 'Shown as the sender of email from this inbox.' }),
    json('office_hours', 'Office hours'), ref('after_hours_template_id', 'After-hours reply', 'message_template'),
    multiCategories(), bool('is_default', 'Default inbox'), bool('active', 'Active', { default: true }),
    text('rr_last_user_id', 'Last assigned user', { readOnly: true }),
  ],
  hooks: { beforeSave: async (ctx, next) => { if (next.office_hours !== undefined) next.office_hours = checkedHours(next.office_hours); if (next.after_hours_template_id) await (await import('../modules/messaging/after-hours.js')).checkTemplate(ctx.agencyId, String(next.after_hours_template_id)); } },
  sections: [{ key: 'main', label: 'Team inbox', columns: 2, fields: ['name', 'description', 'assignment_method', 'first_response_minutes', 'next_response_minutes', 'max_open_per_person', 'email_address', 'from_name', 'email_signature', 'categories', 'is_default', 'active'] }],
  listColumns: ['name', 'assignment_method', 'first_response_minutes', 'is_default', 'active'],
});

function multiCategories() {
  return { key: 'categories', label: 'Categories', type: 'multipicklist' as const, picklist: 'conversation_category' };
}

defineObject({
  key: 'conversation', taggable: true, rowFilter: memberContentSql, label: 'Conversation', plural: 'Conversations', group: 'messaging', icon: 'message', hidden: true, phi: true, nameField: 'subject', dateField: 'last_message_at',
  description: 'Conversation',
  fields: [
    text('subject', 'Subject', { required: true, searchable: true, maxLength: 200 }),
    pick('status', 'Status', 'conversation_status', { default: 'open', required: true }), pick('priority', 'Priority', 'priority', { default: 'normal' }),
    pick('category', 'Category', 'conversation_category'), pick('channel', 'Latest channel', 'message_channel', { readOnly: true }),
    user('assignee_id', 'Assigned to'), ref('queue_id', 'Team inbox', 'message_queue'), tags('tags', 'Tags'),
    ref('member_id', 'Member', 'member'), ref('episode_id', 'Episode', 'episode', { readOnly: true }), text('linked_object', 'Linked record type', { readOnly: true }), text('linked_id', 'Linked record', { readOnly: true }), text('linked_name', 'Linked to', { readOnly: true }),
    text('external_address', 'External address', { readOnly: true }),
    bool('sensitive', 'Sensitive', { }), pick('forced_level', 'Privacy level set by its episode', 'message_purpose', { readOnly: true }), bool('replies_off', 'Replies off'),
    datetime('snoozed_until', 'Snoozed until'), datetime('last_message_at', 'Last message date', { readOnly: true }), datetime('last_inbound_at', 'Last inbound date', { readOnly: true }),
    text('last_preview', 'Preview', { readOnly: true }), datetime('waiting_since', 'Pending since', { readOnly: true }),
    datetime('first_response_due_at', 'First response due', { readOnly: true }), datetime('first_responded_at', 'First response date', { readOnly: true }),
    datetime('closed_at', 'Closed date', { readOnly: true }), datetime('escalated_at', 'Escalated', { readOnly: true }), datetime('spam_at', 'Marked as spam', { readOnly: true }), datetime('trashed_at', 'Moved to trash', { readOnly: true }), text('merged_into_id', 'Merged into', { readOnly: true }), num('message_count', 'Messages', { readOnly: true }),
  ],
  sections: [
    { key: 'main', label: 'Conversation', columns: 2, fields: ['subject', 'status', 'priority', 'category', 'assignee_id', 'queue_id', 'tags', 'member_id', 'episode_id', 'linked_name', 'sensitive', 'forced_level', 'replies_off', 'snoozed_until'] },
    { key: 'timing', label: 'Timing', columns: 2, fields: ['last_message_at', 'last_inbound_at', 'waiting_since', 'first_response_due_at', 'first_responded_at', 'closed_at'] },
  ],
  listColumns: ['subject', 'status', 'priority', 'assignee_id', 'queue_id', 'member_id', 'last_message_at'],
  defaultSort: { field: 'last_message_at', dir: 'desc' },
});

defineObject({
  key: 'message_template', label: 'Message template', plural: 'Message templates', group: 'messaging', icon: 'snippets', hidden: true, nameField: 'name',
  description: 'Message templates',
  // A private template is its writer's, one of a team is that team's; whoever sets the product up sees them all but the private ones.
  rowFilter: (ctx, p) => `(coalesce(t.scope, 'team') = 'team' or t.owner_id = ${p(ctx.user.id)} or t.created_by = ${p(ctx.user.id)} or (t.scope = 'group' and (${p(ctx.can('setup.customize'))}::boolean or t.team_id = ${p(ctx.membership.team_id ?? '')})))`,
  fields: [
    text('name', 'Name', { required: true, searchable: true, maxLength: 120 }), pick('channel', 'Channel', 'template_channel', { default: 'any', required: true }),
    pick('purpose', 'Purpose', 'message_purpose', { default: 'operational', required: true }),
    pick('language', 'Language', 'language', { default: 'english', required: true }), ref('variant_of_id', 'Language variant of', 'message_template'),
    pick('folder', 'Folder', 'template_folder'), pick('scope', 'Visibility', 'template_scope', { default: 'team' }), text('team_id', 'Team', { visibleWhen: { field: 'scope', in: ['group'] } }),
    pick('todo_kind', 'To-do type', 'todo_kind', { help: 'For member to-dos.' }), text('subject', 'Subject or title', { maxLength: 200 }), area('body', 'Message', { required: true, searchable: true }),
    text('shortcut', 'Shortcut', { maxLength: 30 }), json('document_ids', 'Files', { listOf: 'document' }),
    bool('approved', 'Approved for external sending', { default: false, readOnly: true }), user('approved_by', 'Approved by', { readOnly: true }),
    pick('used_for', 'Sent for', 'template_use', { help: 'SupportSync sends this template automatically for that event, instead of its default text.' }),
    bool('next_allowed', 'Send at next allowed time', { help: 'A message that reaches quiet hours at its planned time waits until they end. Without this it is stopped and its author is told.' }),
    bool('active', 'Active', { default: true }), num('use_count', 'Use count', { readOnly: true }),
  ],
  sections: [{ key: 'main', label: 'Template', columns: 2, fields: ['name', 'channel', 'purpose', 'language', 'variant_of_id', 'folder', 'scope', 'team_id', 'shortcut', 'todo_kind', 'subject', 'body', 'next_allowed', 'approved', 'active'] }],
  listColumns: ['name', 'channel', 'purpose', 'language', 'folder', 'approved', 'active'],
  hooks: {
    beforeSave: async (ctx, next, existing) => {
      const body = String(next.body ?? existing?.body ?? '');
      // A saved reply goes to anybody: a file of one member never travels in it (COMM-263).
      const files = (next.document_ids as string[] | null | undefined) ?? [];
      if (files.length && (await query(`select 1 from o_document where agency_id = $1 and id = any($2::uuid[]) and (member_id is not null or coalesce(sensitive, false))`, [ctx.agencyId, files])).length) throw fieldError('document_ids', 'Choose files that are not about one member.');
      if ((next.channel ?? existing?.channel) === 'sms' && body.length > 600) throw badRequest('Text message templates can be at most 600 characters.');
      if (['secure_prompt', 'sensitive'].includes(String(next.purpose ?? existing?.purpose)) && /\{\{\s*(?!agency\.|link\.|me\.|(?:member|person)\.(?:first_name|preferred_name))/.test(body)) {
        throw badRequest('This kind of template cannot include details about the person. Use only their first name, your agency’s name and the link.');
      }
      const channel = String(next.channel ?? existing?.channel ?? 'any'); const scope = next.scope ?? existing?.scope ?? 'team'; const given = (next.used_for === undefined ? existing?.used_for : next.used_for) as string | null | undefined;
      if (scope === 'group') { const team = String(next.team_id ?? existing?.team_id ?? ''); if (!team || !(await ctx.query(`select 1 from team where agency_id = $1 and id::text = $2`, [ctx.agencyId, team])).length) throw fieldError('team_id', 'Team is required.'); } else if (next.scope !== undefined) next.team_id = null;
      if (given && scope !== 'team') throw fieldError('scope', 'A template that is sent by itself is for everyone at the agency.');
      if (given && given.startsWith('push_') !== (channel === 'push')) throw fieldError('used_for', channel === 'push' ? 'Choose what the notification is about.' : 'This choice is for browser notifications.');
      // It stands on a lock screen that others may read.
      if (channel === 'push') {
        if (!given) throw fieldError('used_for', 'Choose what the notification is about.'); const all = `${next.subject === undefined ? existing?.subject ?? '' : next.subject ?? ''}\n${body}`;
        if (/\{\{\s*(?!agency\.name\s*(?:\||\}\}))/.test(all)) throw fieldError('body', 'A browser notification can only name the agency: others may read the screen.'); if (body.length > 150) throw fieldError('body', 'Use at most 150 characters.');
      }
      if ((next.channel ?? existing?.channel) === 'todo') {
        const title = String(next.subject ?? existing?.subject ?? '').trim();
        if (!title) throw badRequest('Title is required for a member to-do.');
        if (!(next.todo_kind ?? existing?.todo_kind)) throw badRequest('To-do type is required for a member to-do.');
        if (/\{\{/.test(title + body)) throw badRequest('A member to-do cannot use merge fields.');
      }
      const health = ctx.system ? null : healthFieldProblem([body, next.subject === undefined ? existing?.subject as string | null : next.subject as string | null]); if (health) throw fieldError('body', health);
      const use = next.used_for === undefined ? existing?.used_for : next.used_for; const active = (next.active ?? existing?.active) !== false;
      if (use && !(next.variant_of_id ?? existing?.variant_of_id) && active && (!existing || next.used_for !== undefined || next.active !== undefined || next.channel !== undefined)) {
        const [same] = await ctx.query<{ name: string }>(`select name from o_message_template where agency_id = $1 and used_for = $2 and channel = $3 and variant_of_id is null and coalesce(active, true) and deleted_at is null and ($4::uuid is null or id <> $4) limit 1`, [ctx.agencyId, use, next.channel ?? existing?.channel, existing?.id ?? null]);
        if (same) throw fieldError('used_for', `“${same.name}” is already used for this event. Change that template or deactivate it first.`);
      }
      await (await import('../modules/messaging/template-versions.js')).holdNewWording(ctx, next, existing);
    },
    afterSave: async (ctx, saved, existing) => {
      await (await import('../modules/messaging/template-versions.js')).noteWording(ctx, saved, existing);
      // A translation is approved against the original's words. New words in the original need a new translation check.
      if (!existing || saved.variant_of_id || (saved.body === existing.body && (saved.subject ?? null) === (existing.subject ?? null))) return;
      await ctx.query(`update o_message_template set approved = false, approved_by = null, updated_at = $3 where agency_id = $1 and variant_of_id = $2 and approved = true and deleted_at is null`, [ctx.agencyId, saved.id, now()]);
    },
  },
});

defineObject({
  key: 'broadcast', label: 'Broadcast', plural: 'Broadcasts', group: 'messaging', icon: 'notification', hidden: true, nameField: 'name', stageField: 'status',
  description: 'Broadcast message',
  fields: [
    text('name', 'Name', { required: true, searchable: true }), pick('status', 'Status', 'broadcast_status', { default: 'draft', required: true }),
    pick('audience', 'Audience', 'broadcast_audience', { default: 'member', required: true }), pick('channel', 'Channel', 'message_channel', { default: 'sms', required: true }),
    ref('template_id', 'Template', 'message_template', { required: true }), ref('campaign_id', 'Campaign', 'campaign'), json('filters', 'Filters'), text('filter_match', 'Match'),
    num('throttle_per_minute', 'Messages per minute', { min: 1, max: 600, default: 30 }), datetime('scheduled_at', 'Scheduled date'),
    datetime('started_at', 'Start date', { readOnly: true }), datetime('finished_at', 'Finish date', { readOnly: true }),
    num('total_count', 'Recipients', { readOnly: true }), num('sent_count', 'Sent', { readOnly: true }), num('simulated_count', 'Simulated', { readOnly: true }), num('delivered_count', 'Delivered', { readOnly: true }), num('skipped_count', 'Skipped', { readOnly: true }), num('failed_count', 'Failed', { readOnly: true }),
  ],
  sections: [{ key: 'main', label: 'Broadcast', columns: 2, fields: ['name', 'status', 'audience', 'channel', 'template_id', 'campaign_id', 'throttle_per_minute', 'scheduled_at', 'total_count', 'sent_count', 'skipped_count', 'failed_count'] }],
  listColumns: ['name', 'status', 'audience', 'channel', 'total_count', 'sent_count', 'skipped_count', 'created_at'],
  defaultSort: { field: 'created_at', dir: 'desc' },
});
