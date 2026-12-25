// The "Messages" tab on a member, lead, contact, organization, referral or claim: conversations linked
// to the record, what each channel allows, and every attempt that was stopped, with the reason.
import { useSearchParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { Button, Drawer, Grid, Skeleton } from 'antd';
import { useState, type ReactNode } from 'react';
import { api } from '../../lib/api';
import { formatDateTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import type { ObjectDef, RecordRow } from '../../lib/types';
import { ChannelTag, SlaTag } from './Bits';
import { Conversation } from './Conversation';
import { ContactPermissions, useCommunicationLog } from './Permissions';
import { Count, Fold, Folds, Notice, Nothing, Status, type Tone } from '../../ui/Page';
import { Icon } from '../../ui/Icon';
import { shownAddress } from './Agreements';
import { DiscussDialog } from './Dialogs';
import { ComposeWindow } from './ComposeWindow';
import { OutsideSummary } from './OutsideSummary';
import { MESSAGE_STATUS, OPT_OUT_METHODS, shortWhen, STATUS_LABELS, type Thread, useBootstrap, useRefreshMessaging } from './data';
import { DataTable, useRowOpens } from '../../platform/DataTable';
import '../../styles/messaging.css';

const TONE: Record<string, Tone> = { delivered: 'good', failed: 'bad', blocked: 'bad', scheduled: 'warn' };
const PEOPLE = ['member', 'member_contact', 'contact', 'lead'];

/** One line a log: its name, how much is in it, and the log itself when opened. */
// The line named in the address (?msg=) stands open, so a link can lead straight to it.
const logs = (at: string | null, items: Array<{ key: string; label: string; count?: number; children: ReactNode }>) => items.map((l) => <Fold key={l.key} open={at === l.key} title={l.label} summary={l.count === undefined ? undefined : l.count ? String(l.count) : 'None'}>{l.children}</Fold>);

export function RecordMessages({ record, def }: { record: RecordRow; def: ObjectDef }) {
  const rowOpens = useRowOpens<Thread>();
  const { can, picklist } = useMeta(); const outcome = (v: string) => picklist('outreach_outcome')?.options.find((o) => o.value === v)?.label ?? 'Not recorded';
  const screens = Grid.useBreakpoint();
  const [params] = useSearchParams();
  const isPerson = PEOPLE.includes(def.key);
  const { data: boot } = useBootstrap();
  const refresh = useRefreshMessaging();
  const [openId, setOpenId] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [discussing, setDiscussing] = useState(false);
  const [summing, setSumming] = useState(false);
  const query = def.key === 'member' ? { memberId: record.id, pageSize: 50 } : { linkedObject: def.key, linkedId: record.id, pageSize: 50 };
  const list = useQuery({ queryKey: ['messaging', 'threads', 'record', def.key, record.id], queryFn: () => api<{ threads: Thread[]; total: number }>('/api/messaging/threads/query', { json: query }) });
  const log = useCommunicationLog(def.key, record.id, isPerson);
  const threads = list.data?.threads ?? [];
  const name = String(record._name ?? def.label);

  const conversations = list.isLoading ? <Skeleton active /> : threads.length === 0
    ? <Nothing title="No conversations" />
    : (
      <ul className="msg-record-list">{threads.map((t) => (
        <li key={t.id} {...rowOpens(t, { run: (x) => setOpenId(x.id) })} className="msg-record-row ss-opens">
          <span className="msg-record-main"><button type="button" className="msg-link-button" onClick={() => setOpenId(t.id)}>{t.unread ? <span className="msg-dot" aria-label="Unread" /> : null}{t.subject}</button>
            <span className="msg-quiet msg-record-preview">{t.sensitive ? 'Sensitive' : t.last_preview}</span></span>
          <span className="msg-inline"><Status tone={t.status === 'open' ? 'info' : 'none'}>{STATUS_LABELS[t.status]}</Status><SlaTag sla={t.sla} /><span className="msg-quiet">{t.assignee_name ?? t.queue_name ?? 'Unassigned'}</span><span className="msg-quiet">{shortWhen(t.last_message_at ?? t.created_at)}</span></span>
        </li>
      ))}</ul>
    );

  return (
    <div className="msg-record">
      {summing && <OutsideSummary memberId={record.id} onClose={() => setSumming(false)} onSent={() => void refresh()} />}
      <Notice of={[log.data?.person?.safetyHold && { tone: 'bad', title: 'Safety hold: do not contact helpers', why: 'Texts and email may only say “Please call us”.' }]} />
      <div className="msg-record-head">
        <h2 className="msg-record-title">Conversations{threads.length > 0 && <Count n={threads.length} />}</h2>
        {def.key === 'member' && can('conversation.create') && <Button onClick={() => setDiscussing(true)}>Staff discussion</Button>}
        {def.key === 'member' && can('conversation.create') && can('disclosure.create') && <Button onClick={() => setSumming(true)}>Secure summary</Button>}
        {isPerson && can('conversation.create') && <Button type="primary" icon={<Icon name="plus" />} onClick={() => setStarting(true)}>New conversation</Button>}
      </div>
      {conversations}
      {isPerson && (
        // How this person may be reached and what was stopped, sent and called: each a line with its count, open where asked for. Never a second row of tabs.
        <Folds>{logs(params.get('msg'), [
          { key: 'permissions', label: 'Permissions', children: <ContactPermissions object={def.key} id={record.id} canEdit={can('conversation.edit')} onChanged={() => void refresh()} /> },
          { key: 'stopped', label: 'Blocked attempts', count: log.data?.blocked.length, children: (
            <DataTable opens={null} size="small" rowKey="id" loading={log.isLoading} dataSource={log.data?.blocked ?? []} pagination={{ pageSize: 10, hideOnSinglePage: true }} scroll={{ x: 'max-content' }}
              locale={{ emptyText: 'No blocked attempts' }}
              columns={[
                { title: 'Date and time', dataIndex: 'created_at', render: (v: string) => formatDateTime(v) },
                { title: 'Channel', dataIndex: 'channel', render: (v: string) => <ChannelTag channel={v} /> },
                { title: 'Result', dataIndex: 'outcome', render: (v: string) => <Status tone={v === 'held' ? 'warn' : 'bad'}>{v === 'held' ? 'Held' : 'Not sent'}</Status> },
                { title: 'Reason', dataIndex: 'reasons', render: (v: string[]) => <ul className="msg-reasons msg-reasons-cell">{v.map((r) => <li key={r}>{r}</li>)}</ul> },
                { title: 'Attempted by', dataIndex: 'by_name', render: (v: string | null) => v ?? 'Automatic' },
              ]} />
          ) },
          ...(def.key === 'member' ? [{ key: 'other', label: 'Notices', count: log.data?.other.length, children: (
            <DataTable opens={null} size="small" rowKey="id" loading={log.isLoading} dataSource={log.data?.other ?? []} pagination={{ pageSize: 10, hideOnSinglePage: true }} scroll={{ x: 'max-content' }}
              locale={{ emptyText: 'No notices' }}
              columns={[
                { title: 'Date and time', dataIndex: 'created_at', render: (v: string) => formatDateTime(v) },
                { title: 'Channel', dataIndex: 'channel', render: (v: string) => <ChannelTag channel={v} /> },
                { title: 'Message', dataIndex: 'body', render: (v: string, row) => <span className="msg-cell-body">{row.subject ? <strong>{row.subject}: </strong> : null}{v}</span> },
                { title: 'Status', dataIndex: 'status', render: (v: string, row) => <span className="msg-inline"><Status tone={TONE[v] ?? 'none'}>{MESSAGE_STATUS[v]?.label ?? 'Not known'}</Status>{row.simulated === 'true' ? <Status tone="warn">Simulated</Status> : null}{row.error ? <span className="msg-quiet">{row.error}</span> : null}</span> },
              ]} />
          ) }] : []),
          ...(def.key === 'member' ? [{ key: 'calls', label: 'Calls', count: log.data?.calls.length, children: (
            <DataTable opens={null} size="small" rowKey="id" loading={log.isLoading} dataSource={log.data?.calls ?? []} pagination={{ pageSize: 10, hideOnSinglePage: true }} scroll={{ x: 'max-content' }}
              locale={{ emptyText: 'No calls' }}
              columns={[
                { title: 'Date and time', dataIndex: 'attempted_at', render: (v: string) => formatDateTime(v) },
                { title: 'Direction', dataIndex: 'direction', render: (v: string) => (v === 'in' ? 'Incoming' : 'Outgoing') },
                { title: 'Outcome', dataIndex: 'outcome', render: (v: string, row) => row.outcome_label ?? outcome(v) },
                { title: 'Number', dataIndex: 'contact_used', render: (v: string | null) => (v ? shownAddress('sms', v) : 'Not recorded') },
                { title: 'Minutes', dataIndex: 'duration_minutes', render: (v: number | null) => v ?? 'Not recorded' },
                { title: 'Caller', dataIndex: 'by_name', render: (v: string | null) => v ?? 'Not recorded' },
                { title: 'Comment', dataIndex: 'comment', render: (v: string | null) => <span className="msg-cell-body">{v}</span> },
              ]} />
          ) }] : []),
          { key: 'consent', label: 'Opt-outs', count: log.data?.consent.length, children: (
            <DataTable opens={null} size="small" rowKey="id" loading={log.isLoading} dataSource={log.data?.consent ?? []} pagination={false} scroll={{ x: 'max-content' }}
              locale={{ emptyText: 'No opt-outs' }}
              columns={[
                { title: 'Date and time', dataIndex: 'created_at', render: (v: string) => formatDateTime(v) },
                { title: 'Event', dataIndex: 'action', render: (v: string, row) => (v === 'stop' ? `Opted out of ${row.channel === 'sms' ? 'texts' : 'email'}` : v === 'start' ? `Opted back in to ${row.channel === 'sms' ? 'texts' : 'email'}` : 'Asked for help') + (row.keyword ? ` (${row.keyword})` : '') },
                { title: 'Contact used', dataIndex: 'address', render: (v: string, row) => shownAddress(row.channel, v) },
                { title: 'Source', dataIndex: 'source', render: (v: string | null, row) => (v === 'staff' ? OPT_OUT_METHODS[row.method ?? ''] ?? 'Recorded by staff' : v === 'link' ? 'Unsubscribe link' : v === 'simulator' ? 'Simulated reply' : 'Recipient reply') },
                { title: 'Applied', dataIndex: 'applied_at', render: (v: string | null) => (v ? 'Immediately' : '') },
              ]} />
          ) },
        ])}</Folds>
      )}
      <Drawer open={Boolean(openId)} onClose={() => { setOpenId(null); void list.refetch(); }} size="large" title={null} closable={false} className="msg-thread-drawer" destroyOnHidden width={screens.md ? 720 : '100%'}>
        {openId && boot && <Conversation id={openId} boot={boot} embedded onBack={() => { setOpenId(null); void list.refetch(); }} onChanged={() => void list.refetch()} />}
      </Drawer>
      <DiscussDialog open={discussing} onClose={() => setDiscussing(false)} member={{ id: record.id, name }} onDone={(id) => { void list.refetch(); setOpenId(id); }} />
      <ComposeWindow open={starting} onClose={() => setStarting(false)} boot={boot} preset={isPerson ? { object: def.key, id: record.id, name } : null} onSent={(id) => { void list.refetch(); setOpenId(id); }} />
    </div>
  );
}
