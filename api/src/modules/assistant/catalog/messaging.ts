// Assistant catalog: inbox, sending and notification routes (/api/messaging).
import { route, skip } from '../catalog.js';

route('GET /api/messaging/bootstrap', 'get_inbox_setup', 'Get inbox queues and templates', 'read', 'Returns inbox counts, queues, message templates, tags, settings and which channels are connected.');
route('GET /api/messaging/counts', 'get_unread_message_counts', 'Count unread conversations', 'read', 'Returns inbox view counts and unread staff chat.');
route('GET /api/messaging/figures', 'get_message_figures', 'Read message figures', 'read', 'Times to open, texts sent and blocked, and opt-outs, as counts.', { fields: { days: 'how many days back' } });
route('POST /api/messaging/threads/query', 'list_conversations', 'List or search conversations', 'read', 'Lists inbox conversations by view, filters or search words. Changes nothing.', { fields: { memberId: 'id of the member', queueId: 'id of the queue', assigneeId: 'user id' } });
route('POST /api/messaging/threads', 'start_conversation', 'Start a conversation', 'final', 'Creates a conversation and, when message is given, sends it subject to the sending rules.', { contacts: true, fields: { person: 'who to write to: object and id, or address', memberId: 'member it is about', message: 'first message: channel secure, sms, email or note, and body' } });
route('POST /api/messaging/compose/options', 'get_contact_channels', 'Check how a person can be reached', 'read', 'Says which channels can reach a person now, and why not.', { fields: { person: 'object and id of the person' } });
route('GET /api/messaging/threads/:id', 'get_conversation', 'Get a conversation', 'read', 'Returns a conversation with its messages and participants. id: the conversation.');
route('PATCH /api/messaging/threads/:id', 'update_conversation', 'Change a conversation', 'change', 'Changes status, assignee, queue, priority, tags, snooze, subject or whether replies are on. id: the conversation.');
route('POST /api/messaging/threads/bulk', 'bulk_update_conversations', 'Change many conversations', 'change', 'Applies the same change to several conversations.', { fields: { ids: 'conversation ids', patch: 'what to change' } });
route('POST /api/messaging/threads/:id/messages', 'send_message', 'Send or add a message', 'final', 'Sends a message on a conversation, or adds an internal note with channel note. Sending rules can block it; dryRun only checks. id: the conversation.', { contacts: true, fields: { participantId: 'id of the participant to send to', scheduledAt: 'send later, ISO date and time', urgentReason: 'why it must go in quiet hours', dryRun: 'check without sending' } });
route('POST /api/messaging/threads/:id/participants', 'add_conversation_participant', 'Add someone to a conversation', 'final', 'Adds a person to a conversation so they are part of it. id: the conversation.', { fields: { object: 'record type of the person', id: 'record id of the person', userId: 'staff user id' } });
route('DELETE /api/messaging/threads/:id/participants/:pid', 'remove_conversation_participant', 'Remove someone from a conversation', 'final', 'Removes a participant. id: the conversation. pid: the participant.');
route('POST /api/messaging/threads/:id/links', 'link_conversation_to_record', 'Link a conversation to a record', 'change', 'Links a conversation to a record. id: the conversation.', { fields: { object: 'record type', id: 'record id' } });
route('DELETE /api/messaging/threads/:id/links/:object/:recordId', 'unlink_conversation_from_record', 'Remove a conversation\'s record link', 'change', 'Removes a link. id: the conversation. object: record type. recordId: the record.');
route('POST /api/messaging/threads/:id/merge', 'merge_conversations', 'Merge conversations', 'final', 'Moves other conversations into one. It cannot be undone here. id: the conversation to keep.', { fields: { sourceIds: 'ids of conversations to merge in' } });
route('POST /api/messaging/threads/:id/member-todo', 'ask_member_from_conversation', 'Ask the member for something from a conversation', 'final', 'Puts a to-do on the member website for the member of a conversation, and tells the member. id: the conversation.', { fields: { kind: 'upload, answer, confirm or review', title: 'short title the member sees', question: 'for answer and confirm', detail: 'for review: what to read', due_on: 'due date' } });
route('POST /api/messaging/threads/:id/task', 'create_task_from_conversation', 'Make a task from a conversation', 'change', 'Creates a task from a conversation or one of its messages. id: the conversation.', { fields: { messageId: 'id of the message', assigneeId: 'user id' } });
route('POST /api/messaging/messages/:id/cancel', 'cancel_scheduled_message', 'Cancel a waiting message', 'change', 'Cancels a message not yet sent. id: the message.');
route('POST /api/messaging/messages/:id/retry', 'retry_failed_message', 'Try a failed message again', 'final', 'Queues a failed message for delivery again. id: the message.', { contacts: true });
route('GET /api/messaging/people', 'search_message_recipients', 'Search people to message', 'read', 'Searches members, helpers, contacts and leads by name.', { fields: { q: 'name' } });
route('GET /api/messaging/log/:object/:id', 'get_communication_log', 'Get a record\'s communication log', 'read', 'Lists the messages with or about a record. object: record type. id: the record.');
route('POST /api/messaging/verify', 'set_contact_address_verified', 'Mark a phone or email verified', 'final', 'Records whether a person\'s phone or email was confirmed, which decides whether messages may go to it.', { fields: { object: 'member, member_contact, contact or lead', id: 'id of that record', how: 'how it was confirmed' } });
route('POST /api/messaging/opt-out', 'record_message_opt_out', 'Record an opt-out or opt-in', 'final', 'Records that a person asked to stop or restart texts or email.', { fields: { address: 'phone number or email', optedOut: 'true to stop' } });

route('POST /api/messaging/templates/render', 'get_message_template_preview', 'Preview a message template', 'read', 'Fills a message template for a person, or counts a text\'s length. Sends nothing.', { fields: { templateId: 'id of the template', person: 'object and id' } });
route('GET /api/messaging/rules', 'list_inbox_rules', 'List inbox assignment rules', 'read', 'Lists rules that assign new conversations.');
route('POST /api/messaging/rules', 'create_inbox_rule', 'Create an inbox rule', 'change', 'Adds a rule for who gets new conversations. Needs the permission to customize setup.', { fields: { when: 'conditions such as channels and keywords', then: 'assign, userId, queueId, priority, tags' } });
route('PATCH /api/messaging/rules/:id', 'update_inbox_rule', 'Change an inbox rule', 'change', 'Changes or turns off a rule. id: the rule.');
route('DELETE /api/messaging/rules/:id', 'delete_inbox_rule', 'Delete an inbox rule', 'final', 'Permanently deletes a rule. id: the rule.');

route('GET /api/messaging/settings', 'get_messaging_settings', 'Get messaging settings', 'read', 'Returns sending rules, connections, recent delivery counts and opt-outs.');
route('PATCH /api/messaging/settings', 'update_messaging_settings', 'Change messaging settings', 'change', 'Changes quiet hours, caps, sender names and numbers and other sending rules. Needs setup permission.', { fields: { capPerDay: 'messages per person per day', smsNumber: 'agency texting number' } });
route('GET /api/messaging/me', 'get_my_message_signature', 'Get my email block and away notice', 'read', 'Returns the current user\'s message signature text and out-of-office.');
route('PATCH /api/messaging/me', 'update_my_away_notice', 'Change my email block or out-of-office', 'change', 'Changes the current user\'s message signature text or out-of-office with cover.', { fields: { outOfOffice: 'from, until, coverUserId or coverQueueId, note' } });
route('GET /api/messaging/notifications', 'list_my_notifications', 'List my notifications', 'read', 'Lists the current user\'s notifications.', { fields: { filter: 'all, unread, assigned, mentions, bookmarked, archived or snoozed' } });
route('GET /api/messaging/notification-preferences', 'get_notification_preferences', 'Get my notification preferences', 'read', 'Returns how the current user is notified for each kind of event.');
route('PATCH /api/messaging/notification-preferences', 'update_notification_preferences', 'Change my notification preferences', 'change', 'Changes the current user\'s notification choices, quiet hours and pause.', { fields: { digestHour: 'hour of the daily summary, 0 to 23', events: 'per event: in_app, email, push' } });

route('GET /api/messaging/broadcasts', 'list_broadcasts', 'List bulk messages', 'read', 'Lists broadcasts and their counts.');
route('GET /api/messaging/broadcasts/:id', 'get_broadcast', 'Get a bulk message\'s results', 'read', 'Returns a broadcast with recipients and why any were skipped. id: the broadcast.', { fields: { status: 'recipient status to filter' } });
route('POST /api/messaging/broadcasts/preview', 'get_broadcast_preview', 'Preview a bulk message', 'read', 'Shows who would get a bulk message and who would be skipped. Sends nothing.', { fields: { templateId: 'id of the template', audience: 'member, contact or lead' } });
route('POST /api/messaging/broadcasts', 'send_broadcast', 'Send a bulk message', 'final', 'Starts sending a template to many people by text or email, now or at scheduledAt. Preview first.', { contacts: true, fields: { templateId: 'id of the template', audience: 'member, contact or lead', filters: 'record filters choosing people' } });
route('POST /api/messaging/broadcasts/:id/cancel', 'cancel_broadcast', 'Stop a bulk message', 'final', 'Cancels a broadcast so the remaining messages are not sent. id: the broadcast.');

skip('file upload', 'POST /api/messaging/files');
skip('file download', 'GET /api/messaging/files/:id', 'GET /api/messaging/files/:id/view', 'GET /api/messaging/messages/:id/file');
skip('read receipts and screen state', 'GET /api/messaging/presence', 'POST /api/messaging/threads/:id/read', 'POST /api/messaging/threads/:id/presence', 'POST /api/messaging/notifications/update');
skip('registers this browser\'s notification key', 'POST /api/messaging/push/subscribe', 'POST /api/messaging/push/unsubscribe');
skip('development only', 'POST /api/messaging/dev/inbound', 'POST /api/messaging/dev/deliver');
skip('signed link opened by the recipient', 'GET /api/messaging/unsubscribe/:token', 'POST /api/messaging/unsubscribe/:token');
skip('webhook', 'POST /api/messaging/webhooks/twilio/inbound', 'POST /api/messaging/webhooks/twilio/status', 'POST /api/messaging/webhooks/zeptomail', 'POST /api/messaging/webhooks/resend/inbound');
