import { Skeleton } from 'antd';
import { Suspense } from 'react';
import { lazy } from '../../lib/ahead';
import { registerModule, registerRecordExtras } from '../registry';

const RecordMessages = lazy(() => import('./RecordMessages').then((m) => ({ default: m.RecordMessages })));

// A "Messages" tab on the records conversations can be about.
for (const object of ['member', 'member_contact', 'lead', 'contact', 'organization', 'referral', 'claim']) {
  registerRecordExtras(object, (record, def, can) => (can('conversation.view') ? { tabs: [{ key: 'messages', label: 'Messages', children: <Suspense fallback={<Skeleton active />}><RecordMessages record={record} def={def} /></Suspense> }] } : {}));
}

registerModule({
  routes: [
    { path: 'inbox', element: lazy(() => import('./InboxPage').then((m) => ({ default: m.InboxPage }))) },
    { path: 'chat', element: lazy(() => import('./ChatPage').then((m) => ({ default: m.ChatPage }))) },
    { path: 'messages/templates', element: lazy(() => import('./TemplatesPage').then((m) => ({ default: m.TemplatesPage }))) },
    { path: 'messages/templates/:id', element: lazy(() => import('./TemplatePage').then((m) => ({ default: m.TemplatePage }))) },
    { path: 'messages/broadcasts', element: lazy(() => import('./BroadcastsPage').then((m) => ({ default: m.BroadcastsPage }))) },
    { path: 'messages/broadcasts/:id', element: lazy(() => import('./BroadcastPage').then((m) => ({ default: m.BroadcastPage }))) },
    { path: 'messages/figures', element: lazy(() => import('./FiguresPage').then((m) => ({ default: m.FiguresPage }))) },
    { path: 'notifications', element: lazy(() => import('./NotificationsPage').then((m) => ({ default: m.NotificationsPage }))) },
    { path: 'setup/messaging', element: lazy(() => import('./setup/SetupPage').then((m) => ({ default: m.MessagingSetupPage }))) },
  ],
  nav: [
    { key: 'msg-inbox', label: 'Inbox', path: '/inbox', group: 'messaging', permission: 'conversation.view', order: 1 },
    { key: 'msg-chat', label: 'Staff chat', path: '/chat', group: 'messaging', permission: 'feature.chat', order: 2 },
    { key: 'msg-broadcasts', label: 'Broadcasts', path: '/messages/broadcasts', group: 'messaging', permission: 'broadcast.view', order: 3 },
    { key: 'msg-templates', label: 'Message templates', path: '/messages/templates', group: 'messaging', permission: 'message_template.view', order: 4 },
    { key: 'msg-figures', label: 'Messaging metrics', path: '/messages/figures', group: 'messaging', permission: 'messaging.members', order: 6 },
    { key: 'msg-notifications', label: 'Notifications', path: '/notifications', group: 'messaging', order: 5 },
    { key: 'setup-messaging', label: 'Texting and email', path: '/setup/messaging', group: 'setup', permission: 'setup.integrations', order: 7 },
  ],
});
