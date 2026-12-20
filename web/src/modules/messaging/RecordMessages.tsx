// The "Messages" tab on a member, lead, contact, organization, referral or claim: conversations linked
// to the record, what each channel allows, and every attempt that was stopped, with the reason.
import { PlusOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Card, Drawer, Empty, Grid, List, Skeleton, Space, Table, Tabs, Tag, Typography } from 'antd';
import { useState } from 'react';
import { api } from '../../lib/api';
import { formatDateTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import type { ObjectDef, RecordRow } from '../../lib/types';
import { ChannelTag, SlaTag } from './Bits';
import { Conversation } from './Conversation';
import { ContactPermissions, useCommunicationLog } from './Details';
import { NewConversation } from './Dialogs';
import { MESSAGE_STATUS, shortWhen, STATUS_LABELS, type Thread, useBootstrap, useRefreshMessaging } from './data';
import '../../styles/messaging.css';

const PEOPLE = ['member', 'member_contact', 'contact', 'lead'];

export function RecordMessages({ record, def }: { record: RecordRow; def: ObjectDef }) {
  const { can } = useMeta();
  const screens = Grid.useBreakpoint();
  const isPerson = PEOPLE.includes(def.key);
  const { data: boot } = useBootstrap();
  const refresh = useRefreshMessaging();
  const [openId, setOpenId] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const query = def.key === 'member' ? { memberId: record.id, pageSize: 50 } : { linkedObject: def.key, linkedId: record.id, pageSize: 50 };
  const list = useQuery({ queryKey: ['messaging', 'threads', 'record', def.key, record.id], queryFn: () => api<{ threads: Thread[]; total: number }>('/api/messaging/threads/query', { json: query }) });
  const log = useCommunicationLog(def.key, record.id, isPerson);
  const threads = list.data?.threads ?? [];
  const name = String(record._name ?? def.label);

  const conversations = list.isLoading ? <Skeleton active /> : threads.length === 0
    ? <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={`No conversations ${isPerson ? `with ${name}` : 'linked to this record'} yet`}>{isPerson && can('conversation.create') && <Button type="primary" onClick={() => setStarting(true)}>Start a conversation</Button>}</Empty>
    : (
      <List dataSource={threads} className="msg-record-list" renderItem={(t) => (
        <List.Item className="msg-record-row" onClick={() => setOpenId(t.id)} actions={[<span key="when" className="msg-quiet">{shortWhen(t.last_message_at ?? t.created_at)}</span>]}>
          <List.Item.Meta
            title={<button type="button" className="msg-link-button" onClick={() => setOpenId(t.id)}>{t.unread ? <span className="msg-dot" aria-label="Unread" /> : null}{t.subject}</button>}
            description={<Space size={4} wrap><ChannelTag channel={t.channel} /><Tag variant="filled" color={t.status === 'open' ? 'blue' : t.status === 'pending' ? 'gold' : 'default'}>{STATUS_LABELS[t.status]}</Tag><SlaTag sla={t.sla} /><span className="msg-quiet">{t.assignee_name ?? t.queue_name ?? 'Unassigned'}</span><span className="msg-record-preview">{t.sensitive ? 'Sensitive: open to read' : t.last_preview}</span></Space>} />
        </List.Item>
      )} />
    );

  return (
    <div className="msg-record">
      {log.data?.person?.safetyHold && <Alert type="error" showIcon className="ss-gap-bottom" title="Safety hold. Do not contact helpers. Texts and email may only say “Please call us”." />}
      <div className="msg-record-head">
        <Typography.Text type="secondary">{isPerson ? 'Every text, email, secure message and internal note with this person, in one place.' : 'Conversations linked to this record.'}</Typography.Text>
        {isPerson && can('conversation.create') && <Button type="primary" icon={<PlusOutlined />} onClick={() => setStarting(true)}>New conversation</Button>}
      </div>
      <Tabs size="small" items={[
        { key: 'conversations', label: `Conversations${threads.length ? ` (${threads.length})` : ''}`, children: conversations },
        ...(isPerson ? [
          { key: 'permissions', label: 'What is allowed', children: <Card size="small"><ContactPermissions object={def.key} id={record.id} canEdit={can('conversation.edit')} onChanged={() => void refresh()} /></Card> },
          { key: 'stopped', label: `Stopped attempts${log.data?.blocked.length ? ` (${log.data.blocked.length})` : ''}`, children: (
            <Table size="small" rowKey="id" loading={log.isLoading} dataSource={log.data?.blocked ?? []} pagination={{ pageSize: 10, hideOnSinglePage: true }} scroll={{ x: 'max-content' }}
              locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="Nothing has been stopped" /> }}
              columns={[
                { title: 'When', dataIndex: 'created_at', render: (v: string) => formatDateTime(v) },
                { title: 'Channel', dataIndex: 'channel', render: (v: string) => <ChannelTag channel={v} /> },
                { title: 'Result', dataIndex: 'outcome', render: (v: string) => <Tag color={v === 'held' ? 'gold' : 'error'} variant="filled">{v === 'held' ? 'Held until allowed' : 'Not sent'}</Tag> },
                { title: 'Why', dataIndex: 'reasons', render: (v: string[]) => <ul className="msg-reasons msg-reasons-cell">{v.map((r) => <li key={r}>{r}</li>)}</ul> },
                { title: 'Tried by', dataIndex: 'by_name', render: (v: string | null) => v ?? 'Automatic' },
              ]} />
          ) },
          ...(def.key === 'member' ? [{ key: 'other', label: 'Reminders and notices', children: (
            <Table size="small" rowKey="id" loading={log.isLoading} dataSource={log.data?.other ?? []} pagination={{ pageSize: 10, hideOnSinglePage: true }} scroll={{ x: 'max-content' }}
              locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No reminders or notices have been sent" /> }}
              columns={[
                { title: 'When', dataIndex: 'created_at', render: (v: string) => formatDateTime(v) },
                { title: 'Channel', dataIndex: 'channel', render: (v: string) => <ChannelTag channel={v} /> },
                { title: 'Message', dataIndex: 'body', render: (v: string, row) => <span className="msg-cell-body">{row.subject ? <strong>{row.subject}: </strong> : null}{v}</span> },
                { title: 'Status', dataIndex: 'status', render: (v: string, row) => <Space size={4}><Tag color={MESSAGE_STATUS[v]?.color} variant="filled">{MESSAGE_STATUS[v]?.label ?? v}</Tag>{row.simulated === 'true' ? <Tag color="warning" variant="filled">Simulated</Tag> : null}{row.error ? <span className="msg-quiet">{row.error}</span> : null}</Space> },
              ]} />
          ) }] : []),
          { key: 'consent', label: 'Opt-outs', children: (
            <Table size="small" rowKey="id" loading={log.isLoading} dataSource={log.data?.consent ?? []} pagination={false} scroll={{ x: 'max-content' }}
              locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="This person has never opted out" /> }}
              columns={[
                { title: 'When', dataIndex: 'created_at', render: (v: string) => formatDateTime(v) },
                { title: 'What happened', dataIndex: 'action', render: (v: string, row) => (v === 'stop' ? `Opted out of ${row.channel === 'sms' ? 'texts' : 'email'}` : v === 'start' ? `Opted back in to ${row.channel === 'sms' ? 'texts' : 'email'}` : 'Asked for help') + (row.keyword ? ` (${row.keyword})` : '') },
                { title: 'Number or address', dataIndex: 'address' },
                { title: 'How', dataIndex: 'source', render: (v: string | null) => (v === 'staff' ? 'Recorded by staff' : v === 'link' ? 'Unsubscribe link' : v === 'simulator' ? 'Simulated reply' : 'Reply from the person') },
                { title: 'Applied', dataIndex: 'applied_at', render: (v: string | null) => (v ? 'At once' : '') },
              ]} />
          ) },
        ] : []),
      ]} />
      <Drawer open={Boolean(openId)} onClose={() => { setOpenId(null); void list.refetch(); }} size="large" title={null} closable={false} className="msg-thread-drawer" destroyOnHidden width={screens.md ? 720 : '100%'}>
        {openId && boot && <Conversation id={openId} boot={boot} embedded onBack={() => { setOpenId(null); void list.refetch(); }} onChanged={() => void list.refetch()} />}
      </Drawer>
      <NewConversation open={starting} onClose={() => setStarting(false)} boot={boot} preset={isPerson ? { object: def.key, id: record.id, name } : null} onCreated={(id) => { void list.refetch(); setOpenId(id); }} />
    </div>
  );
}
