// The notification centre: everything that needs the person's attention, with read, unread, snooze
// and archive, and their choices of how to hear about each kind of event.
import { BellOutlined, CheckOutlined, ClockCircleOutlined, InboxOutlined } from '@ant-design/icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Button, Card, Checkbox, Empty, List, Pagination, Result, Segmented, Select, Space, Switch, Table, Tabs, Tag, TimePicker, Tooltip, Typography } from 'antd';
import dayjs from 'dayjs';
import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { api } from '../../lib/api';
import { fromNow } from '../../lib/format';
import { SnoozeDialog } from './Dialogs';
import { MySettings } from './MySettings';
import { errorText, fullWhen } from './data';
import '../../styles/messaging.css';

interface Notice { id: string; kind: string; event: string | null; title: string; body: string | null; link: string | null; read_at: string | null; snoozed_until: string | null; archived_at: string | null; created_at: string }
interface Prefs {
  events: Array<{ key: string; label: string; group: string; in_app: boolean; email: 'off' | 'instant' | 'daily' | 'weekly'; push: boolean }>; digestHour: number; quietStart: string | null; quietEnd: string | null; pausedUntil: string | null;
  push: { configured: boolean; publicKey: string | null; subscriptions: number }; email: { connected: boolean; message: string };
}
type Filter = 'all' | 'unread' | 'mentions' | 'snoozed' | 'archived';
const EMAIL_CHOICES = [{ value: 'off', label: 'No email' }, { value: 'instant', label: 'At once' }, { value: 'daily', label: 'Daily summary' }, { value: 'weekly', label: 'Weekly summary' }];

function Centre() {
  const { message } = App.useApp();
  const navigate = useNavigate();
  const client = useQueryClient();
  const [filter, setFilter] = useState<Filter>('all');
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<string[]>([]);
  const [snoozing, setSnoozing] = useState<string[] | null>(null);
  const { data, isLoading, error, refetch } = useQuery({ queryKey: ['notification-centre', filter, page], queryFn: () => api<{ items: Notice[]; total: number; unread: number }>(`/api/messaging/notifications?filter=${filter}&page=${page}`), refetchInterval: 30_000 });
  const update = async (body: Record<string, unknown>, done?: string) => {
    try { await api('/api/messaging/notifications/update', { json: body }); if (done) message.success(done); setSelected([]); await refetch(); void client.invalidateQueries({ queryKey: ['notifications'] }); }
    catch (e) { message.error(errorText(e)); }
  };
  const items = data?.items ?? [];
  const open = async (n: Notice) => { if (!n.read_at) await update({ ids: [n.id], read: true }); if (n.link) navigate(n.link); };
  if (error) return <Result status="warning" title="Notifications could not be loaded" subTitle={errorText(error)} extra={<Button onClick={() => void refetch()}>Try again</Button>} />;
  return (
    <Card>
      <div className="ss-list-toolbar">
        <Segmented value={filter} onChange={(v) => { setFilter(v as Filter); setPage(1); setSelected([]); }} options={[{ value: 'all', label: 'All' }, { value: 'unread', label: `Unread${data?.unread && filter !== 'archived' ? ` (${data.unread})` : ''}` }, { value: 'mentions', label: 'Mentions' }, { value: 'snoozed', label: 'Snoozed' }, { value: 'archived', label: 'Archived' }]} />
        <span className="ss-toolbar-spacer" />
        {selected.length > 0 ? (
          <Space wrap>
            <span className="msg-quiet">{selected.length} selected</span>
            <Button size="small" icon={<CheckOutlined />} onClick={() => void update({ ids: selected, read: true })}>Mark read</Button>
            <Button size="small" onClick={() => void update({ ids: selected, read: false })}>Mark unread</Button>
            <Button size="small" icon={<ClockCircleOutlined />} onClick={() => setSnoozing(selected)}>Snooze</Button>
            <Button size="small" icon={<InboxOutlined />} onClick={() => void update({ ids: selected, archived: filter !== 'archived' }, filter === 'archived' ? 'Moved back' : 'Archived')}>{filter === 'archived' ? 'Move back' : 'Archive'}</Button>
          </Space>
        ) : filter !== 'archived' && (data?.unread ?? 0) > 0 ? <Button size="small" icon={<CheckOutlined />} onClick={() => void update({ all: true, read: true }, 'All marked as read')}>Mark all as read</Button> : null}
      </div>
      <List loading={isLoading} dataSource={items} locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={filter === 'all' ? 'You are all caught up.' : 'Nothing here.'} /> }} renderItem={(n) => (
        <List.Item className={`notice-row ${n.read_at ? '' : 'ss-notice-unread'}`}
          actions={[
            <Tooltip key="r" title={n.read_at ? 'Mark as unread' : 'Mark as read'}><Button size="small" type="text" icon={<CheckOutlined />} onClick={() => void update({ ids: [n.id], read: !n.read_at })} aria-label={n.read_at ? 'Mark as unread' : 'Mark as read'} /></Tooltip>,
            <Tooltip key="s" title={n.snoozed_until && dayjs(n.snoozed_until).isAfter(dayjs()) ? 'End snooze' : 'Snooze'}><Button size="small" type="text" icon={<ClockCircleOutlined />} onClick={() => (n.snoozed_until && dayjs(n.snoozed_until).isAfter(dayjs()) ? void update({ ids: [n.id], snoozedUntil: null }) : setSnoozing([n.id]))} aria-label="Snooze" /></Tooltip>,
            <Tooltip key="a" title={n.archived_at ? 'Move back' : 'Archive'}><Button size="small" type="text" icon={<InboxOutlined />} onClick={() => void update({ ids: [n.id], archived: !n.archived_at })} aria-label={n.archived_at ? 'Move back' : 'Archive'} /></Tooltip>,
          ]}>
          <Checkbox className="notice-check" checked={selected.includes(n.id)} onChange={(e) => setSelected((s) => (e.target.checked ? [...s, n.id] : s.filter((x) => x !== n.id)))} aria-label={`Select: ${n.title}`} />
          <List.Item.Meta
            title={<button type="button" className="msg-link-button notice-title" onClick={() => void open(n)}>{n.title}</button>}
            description={<Space size={6} wrap>{n.body ? <span>{n.body}</span> : null}<span className="msg-quiet" title={fullWhen(n.created_at)}>{fromNow(n.created_at)}</span>{n.snoozed_until && dayjs(n.snoozed_until).isAfter(dayjs()) ? <Tag icon={<ClockCircleOutlined />}>Until {dayjs(n.snoozed_until).format('ddd h:mm A')}</Tag> : null}</Space>} />
        </List.Item>
      )} />
      {(data?.total ?? 0) > 50 && <Pagination className="ss-gap-top" size="small" current={page} pageSize={50} total={data?.total ?? 0} onChange={setPage} showSizeChanger={false} />}
      <SnoozeDialog open={Boolean(snoozing)} onClose={() => setSnoozing(null)} title="Remind me again" onPick={(iso) => update({ ids: snoozing ?? [], snoozedUntil: iso }, 'Snoozed')} />
    </Card>
  );
}

const urlBase64ToBytes = (value: string) => { const pad = '='.repeat((4 - (value.length % 4)) % 4); const raw = atob((value + pad).replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from([...raw].map((c) => c.charCodeAt(0))); };

function Preferences() {
  const { message } = App.useApp();
  const { data, isLoading, error, refetch } = useQuery({ queryKey: ['notification-preferences'], queryFn: () => api<Prefs>('/api/messaging/notification-preferences') });
  const [busy, setBusy] = useState(false);
  const save = async (body: Record<string, unknown>) => { try { await api('/api/messaging/notification-preferences', { method: 'PATCH', json: body }); await refetch(); } catch (e) { message.error(errorText(e, 'Could not save.')); } };
  const supported = typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  const enablePush = async () => {
    if (!data?.push.publicKey) return;
    setBusy(true);
    try {
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') { message.warning('Your browser did not allow notifications. Change this in the browser’s site settings.'); return; }
      const registration = await navigator.serviceWorker.register('/messaging-sw.js');
      await navigator.serviceWorker.ready;
      const subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToBytes(data.push.publicKey) });
      await api('/api/messaging/push/subscribe', { json: subscription.toJSON() });
      message.success('Browser notifications are on for this browser'); await refetch();
    } catch (e) { message.error(errorText(e, 'Could not turn on browser notifications.')); } finally { setBusy(false); }
  };
  const disablePush = async () => {
    setBusy(true);
    try { const reg = await navigator.serviceWorker.getRegistration('/messaging-sw.js'); const sub = await reg?.pushManager.getSubscription(); await sub?.unsubscribe(); await api('/api/messaging/push/unsubscribe', { json: sub ? { endpoint: sub.endpoint } : {} }); message.success('Browser notifications are off'); await refetch(); }
    catch (e) { message.error(errorText(e)); } finally { setBusy(false); }
  };
  if (error) return <Result status="warning" title="Your choices could not be loaded" subTitle={errorText(error)} />;
  const pushReady = Boolean(data?.push.configured && supported && data.push.subscriptions > 0);
  return (
    <Space orientation="vertical" size="middle" className="ss-full">
      {data && !data.email.connected && <Alert type="warning" showIcon title="Email is not connected yet." description="You can choose email here now. Nothing will be emailed until an administrator connects email in Setup." />}
      <Card title="How to tell me" loading={isLoading}>
        <Table size="small" rowKey="key" pagination={false} dataSource={data?.events ?? []} scroll={{ x: 'max-content' }} columns={[
          { title: 'When', dataIndex: 'label', render: (v: string, row) => <Space orientation="vertical" size={0}><span>{v}</span><span className="msg-quiet">{row.group}</span></Space> },
          { title: 'In SupportSync', dataIndex: 'in_app', align: 'center', render: (v: boolean, row) => <Switch size="small" checked={v} onChange={(next) => void save({ events: { [row.key]: { in_app: next } } })} aria-label={`${row.label}: show in SupportSync`} /> },
          { title: 'Email', dataIndex: 'email', render: (v: string, row) => <Select size="small" value={v} options={EMAIL_CHOICES} className="notice-email-select" onChange={(next) => void save({ events: { [row.key]: { email: next } } })} aria-label={`${row.label}: email`} /> },
          { title: 'Browser', dataIndex: 'push', align: 'center', render: (v: boolean, row) => <Tooltip title={pushReady ? undefined : 'Turn on browser notifications below first'}><Switch size="small" checked={v} disabled={!pushReady} onChange={(next) => void save({ events: { [row.key]: { push: next } } })} aria-label={`${row.label}: browser notification`} /></Tooltip> },
        ]} />
        <Typography.Paragraph type="secondary" className="ss-gap-top">Emails and browser notifications never include details. They say that something is waiting and link back here.</Typography.Paragraph>
      </Card>
      <Card title="Summaries and quiet time" loading={isLoading}>
        <Space size="large" wrap align="start">
          <label className="notice-field"><span>Send summaries at</span><Select value={data?.digestHour ?? 8} onChange={(v) => void save({ digestHour: v })} options={Array.from({ length: 24 }, (_, h) => ({ value: h, label: dayjs().hour(h).minute(0).format('h:mm A') }))} className="notice-email-select" /></label>
          <label className="notice-field"><span>Do not disturb from</span><TimePicker use12Hours format="h:mm A" minuteStep={15} value={data?.quietStart ? dayjs(data.quietStart, 'HH:mm') : null} onChange={(v) => void save({ quietStart: v ? v.format('HH:mm') : null })} /></label>
          <label className="notice-field"><span>until</span><TimePicker use12Hours format="h:mm A" minuteStep={15} value={data?.quietEnd ? dayjs(data.quietEnd, 'HH:mm') : null} onChange={(v) => void save({ quietEnd: v ? v.format('HH:mm') : null })} /></label>
          <label className="notice-field"><span>Pause email and browser notifications</span>
            {data?.pausedUntil && dayjs(data.pausedUntil).isAfter(dayjs()) ? <Space><Tag icon={<ClockCircleOutlined />}>Paused until {dayjs(data.pausedUntil).format('ddd h:mm A')}</Tag><Button size="small" onClick={() => void save({ pausedUntil: null })}>Resume</Button></Space>
              : <Select placeholder="Not paused" className="notice-email-select" value={undefined} onChange={(hours: number) => void save({ pausedUntil: dayjs().add(hours, 'hour').toISOString() })} options={[{ value: 1, label: 'For 1 hour' }, { value: 4, label: 'For 4 hours' }, { value: 24, label: 'Until this time tomorrow' }, { value: 168, label: 'For a week' }]} />}
          </label>
        </Space>
        <Typography.Paragraph type="secondary" className="ss-gap-top">During do-not-disturb time you still see everything in SupportSync. Urgent alerts, such as an overdue reply, still come through.</Typography.Paragraph>
      </Card>
      <Card title="Browser notifications" loading={isLoading}>
        {!data?.push.configured ? <Alert type="info" showIcon title="Browser notifications are not set up yet." description="An administrator needs to add the site’s notification keys. Until then, notifications show in SupportSync and by email only." />
          : !supported ? <Alert type="info" showIcon title="This browser cannot show notifications from websites." />
          : data.push.subscriptions > 0 ? <Space wrap><Tag color="success" icon={<BellOutlined />}>On in {data.push.subscriptions} {data.push.subscriptions === 1 ? 'browser' : 'browsers'}</Tag><Button loading={busy} onClick={() => void enablePush()}>Turn on in this browser</Button><Button danger loading={busy} onClick={() => void disablePush()}>Turn off here</Button></Space>
          : <Button type="primary" icon={<BellOutlined />} loading={busy} onClick={() => void enablePush()}>Turn on in this browser</Button>}
      </Card>
    </Space>
  );
}

export function NotificationsPage() {
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') ?? 'all';
  const setTab = (key: string) => setParams(key === 'all' ? {} : { tab: key });
  return (
    <div className="ss-page">
      <header className="ss-page-head"><div><Typography.Title level={3} className="ss-page-title">Notifications</Typography.Title><Typography.Text type="secondary">What needs your attention, and how you want to hear about it.</Typography.Text></div></header>
      <Tabs activeKey={tab} onChange={setTab} items={[{ key: 'all', label: 'Notifications', children: <Centre /> }, { key: 'preferences', label: 'How to tell me', children: <Preferences /> }, { key: 'messaging', label: 'Signature and time away', children: <MySettings /> }]} />
    </div>
  );
}
