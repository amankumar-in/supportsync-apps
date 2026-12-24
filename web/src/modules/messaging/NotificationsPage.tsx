// The notification centre: everything that needs the person's attention, with read, unread, snooze
// and archive, and their choices of how to hear about each kind of event.
import { Stopped } from '../../platform/Stopped';
import { BellOutlined, CheckOutlined, ClockCircleOutlined, InboxOutlined, StarFilled, StarOutlined } from '@ant-design/icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Button, Card, Checkbox, Empty, Input, List, Pagination, Popover, Segmented, Select, Space, Switch, Tag, Tooltip, Typography } from 'antd';
import { TimePicker } from '../../platform/pickers';
import dayjs from 'dayjs';
import { useState } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router';
import { usePreference } from '../../lib/preference';
import { pushOff, pushOn, pushSupported, setPushSound } from '../../lib/push';
import { playTone } from '../../lib/tone';
import { api, ApiError } from '../../lib/api';
import { fromNow, zoned } from '../../lib/format';
import { SnoozeDialog } from './Dialogs';
import { NoticePhone } from './NoticePhone';
import { errorText, fullWhen } from './data';
import { DataTable } from '../../platform/DataTable';
import '../../styles/messaging.css';

interface Notice { id: string; kind: string; event: string | null; title: string; body: string | null; link: string | null; read_at: string | null; snoozed_until: string | null; archived_at: string | null; bookmarked_at: string | null; created_at: string; task_id: string | null; following: boolean; severity: string | null; rule: { id: string; label: string }; /** Older ones about the same record. */ more?: Array<{ id: string; title: string; created_at: string; read_at: string | null }> }
const idsOf = (n: Notice) => [n.id, ...(n.more ?? []).map((m) => m.id)];
interface Prefs {
  events: Array<{ key: string; label: string; group: string; in_app: boolean; email: 'off' | 'instant' | 'hourly' | 'hourly' | 'daily' | 'weekly'; text: 'off' | 'instant' | 'hourly' | 'daily'; push: boolean }>; text: { connected: boolean; phone: string | null; waiting: boolean }; digestHour: number; quietStart: string | null; quietEnd: string | null; pausedUntil: string | null;
  push: { configured: boolean; publicKey: string | null; subscriptions: number }; email: { connected: boolean; message: string };
}
type Filter = 'all' | 'priority' | 'unread' | 'assigned' | 'mentions' | 'approvals' | 'system' | 'bookmarked' | 'snoozed' | 'archived';
const EMAIL_CHOICES = [{ value: 'off', label: 'No email' }, { value: 'instant', label: 'Immediately' }, { value: 'hourly', label: 'Hourly summary' }, { value: 'daily', label: 'Daily summary' }, { value: 'weekly', label: 'Weekly summary' }];

const TEXT_CHOICES = [{ value: 'off', label: 'No text' }, { value: 'instant', label: 'Immediately' }, { value: 'hourly', label: 'Hourly summary' }, { value: 'daily', label: 'Daily summary' }];

function Centre() {
  const { message, modal } = App.useApp();
  const navigate = useNavigate();
  const client = useQueryClient();
  const [filter, setFilter] = useState<Filter>('all');
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<string[]>([]);
  const [snoozing, setSnoozing] = useState<string[] | null>(null);
  const [from, setFrom] = useState<string | null>(null);
  const [replying, setReplying] = useState<string | null>(null);
  const [reply, setReply] = useState('');
  const [sending, setSending] = useState(false);
  const { data, isLoading, error, refetch } = useQuery({ queryKey: ['notification-centre', filter, from, page], queryFn: () => api<{ items: Notice[]; people: Array<{ id: string; name: string }>; total: number; unread: number }>(`/api/messaging/notifications?filter=${filter}&page=${page}${from ? `&from=${encodeURIComponent(from)}` : ''}`), refetchInterval: 30_000 });
  const update = async (body: Record<string, unknown>, done?: string) => {
    try { await api('/api/messaging/notifications/update', { json: body }); if (done) message.success(done); setSelected([]); await refetch(); void client.invalidateQueries({ queryKey: ['notifications'] }); }
    catch (e) { message.error(errorText(e)); }
  };
  const items = data?.items ?? []; const allOf = (ids: string[]) => ids.flatMap((id) => { const n = items.find((x) => x.id === id); return n ? idsOf(n) : [id]; });
  const open = async (n: Notice) => { if (!n.read_at || n.more?.some((m) => !m.read_at)) await update({ ids: idsOf(n), read: true }); if (n.link) navigate(n.link); };
  const follow = async (n: Notice) => {
    if (!n.task_id) return;
    try { await api(`/api/tasks/${n.task_id}/follow`, { json: { follow: !n.following } }); message.success(n.following ? 'You no longer follow the task' : 'Following the task'); await refetch(); }
    catch (e) { message.error(errorText(e)); }
  };
  const send = async (n: Notice) => {
    if (!n.task_id || !reply.trim()) return;
    setSending(true);
    try {
      await api(`/api/tasks/${n.task_id}/comments`, { json: { body: reply.trim() } });
      setReply(''); setReplying(null); message.success('Comment posted');
      if (!n.read_at) await update({ ids: [n.id], read: true });
    } catch (e) { message.error(errorText(e)); } finally { setSending(false); }
  };
  if (error) return <Stopped error={error} onRetry={() => void refetch()} />;
  return (
    <Card>
      <div className="ss-list-toolbar">
        <Segmented className="notice-filters" value={filter} onChange={(v) => { setFilter(v as Filter); setPage(1); setSelected([]); }} options={[{ value: 'all', label: 'All' }, { value: 'priority', label: 'By priority' }, { value: 'unread', label: `Unread${data?.unread && filter !== 'archived' ? ` (${data.unread})` : ''}` }, { value: 'assigned', label: 'Assigned to me' }, { value: 'mentions', label: 'Mentions' }, { value: 'approvals', label: 'Approvals' }, { value: 'system', label: 'System' }, { value: 'bookmarked', label: 'Bookmarked' }, { value: 'snoozed', label: 'Snoozed' }, { value: 'archived', label: 'Archived' }]} />
        {((data?.people.length ?? 0) > 1 || from) && <Select className="notice-from" aria-label="From" placeholder="From anyone" allowClear showSearch optionFilterProp="label" value={from ?? undefined} onChange={(v?: string) => { setFrom(v ?? null); setPage(1); setSelected([]); }} options={(data?.people ?? []).map((p) => ({ value: p.id, label: p.name }))} />}
        <span className="ss-toolbar-spacer" />
        {selected.length > 0 ? (
          <Space wrap>
            <span className="msg-quiet">{selected.length} selected</span>
            <Button size="small" icon={<CheckOutlined />} onClick={() => void update({ ids: allOf(selected), read: true })}>Mark read</Button>
            <Button size="small" onClick={() => void update({ ids: allOf(selected), read: false })}>Mark unread</Button>
            <Button size="small" icon={<ClockCircleOutlined />} onClick={() => setSnoozing(selected)}>Snooze</Button>
            <Button size="small" icon={<InboxOutlined />} onClick={() => void update({ ids: allOf(selected), archived: filter !== 'archived' }, filter === 'archived' ? 'Unarchived' : 'Archived')}>{filter === 'archived' ? 'Unarchive' : 'Archive'}</Button>
          </Space>
        ) : filter === 'all' && !from && (data?.total ?? 0) > 0 ? (
          <Space wrap>
            {(data?.unread ?? 0) > 0 && <Button size="small" icon={<CheckOutlined />} onClick={() => void update({ all: true, read: true }, 'All marked as read')}>Mark all as read</Button>}
            <Button size="small" icon={<InboxOutlined />} onClick={() => modal.confirm({ title: 'Archive all notifications?', content: 'They move to Archived, where you can bring any of them back.', okText: 'Archive all', onOk: () => update({ all: true, archived: true }, 'Archived') })}>Archive all</Button>
          </Space>
        ) : null}
      </div>
      <List loading={isLoading} dataSource={items} locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={'No notifications'} /> }} renderItem={(n) => (
        <List.Item className={`notice-row ${n.read_at ? '' : 'ss-notice-unread'}`}
          actions={[
            ...(n.task_id ? [
              <Button key="reply" size="small" type="text" aria-expanded={replying === n.id} onClick={() => { setReplying(replying === n.id ? null : n.id); setReply(''); }}>Reply</Button>,
              <Button key="follow" size="small" type="text" onClick={() => void follow(n)}>{n.following ? 'Unfollow' : 'Follow'}</Button>,
            ] : []),
            <Tooltip key="b" title={n.bookmarked_at ? 'Remove bookmark' : 'Bookmark'}><Button size="small" type="text" icon={n.bookmarked_at ? <StarFilled /> : <StarOutlined />} onClick={() => void update({ ids: [n.id], bookmarked: !n.bookmarked_at })} aria-label={n.bookmarked_at ? 'Remove bookmark' : 'Bookmark'} /></Tooltip>,
            <Tooltip key="r" title={n.read_at ? 'Mark as unread' : 'Mark as read'}><Button size="small" type="text" icon={<CheckOutlined />} onClick={() => void update({ ids: idsOf(n), read: !n.read_at })} aria-label={n.read_at ? 'Mark as unread' : 'Mark as read'} /></Tooltip>,
            <Tooltip key="s" title={n.snoozed_until && dayjs(n.snoozed_until).isAfter(dayjs()) ? 'End snooze' : 'Snooze'}><Button size="small" type="text" icon={<ClockCircleOutlined />} onClick={() => (n.snoozed_until && dayjs(n.snoozed_until).isAfter(dayjs()) ? void update({ ids: idsOf(n), snoozedUntil: null }) : setSnoozing([n.id]))} aria-label="Snooze" /></Tooltip>,
            <Popover key="why" trigger="click" title="Why you got this" content={<div className="notice-why"><p>{n.rule.label}</p><p className="msg-quiet">Rule {n.rule.id} · {n.severity === 'urgent' ? 'Urgent' : 'Normal'}</p></div>}><Button size="small" type="text">Why?</Button></Popover>,
            ...(n.archived_at ? [] : [<Button key="nu" size="small" type="text" onClick={() => void update({ ids: [n.id], notUseful: true }, 'Removed. The task or deadline behind it stays.')}>Not useful</Button>]),
            <Tooltip key="a" title={n.archived_at ? 'Unarchive' : 'Archive'}><Button size="small" type="text" icon={<InboxOutlined />} onClick={() => void update({ ids: idsOf(n), archived: !n.archived_at })} aria-label={n.archived_at ? 'Unarchive' : 'Archive'} /></Tooltip>,
          ]}>
          <Checkbox className="notice-check" checked={selected.includes(n.id)} onChange={(e) => setSelected((s) => (e.target.checked ? [...s, n.id] : s.filter((x) => x !== n.id)))} aria-label={`Select: ${n.title}`} />
          <List.Item.Meta
            title={<button type="button" className="msg-link-button notice-title" onClick={() => void open(n)}>{n.title}</button>}
            description={<Space size={6} wrap>{n.body ? <span>{n.body}</span> : null}<span className="msg-quiet" title={fullWhen(n.created_at)}>{fromNow(n.created_at)}</span>{n.snoozed_until && dayjs(n.snoozed_until).isAfter(dayjs()) ? <Tag icon={<ClockCircleOutlined />}>Until {zoned(n.snoozed_until).format('ddd h:mm A')}</Tag> : null}</Space>} />
          {(n.more?.length ?? 0) > 0 && <details className="notice-more"><summary>{n.more!.length} earlier about the same record</summary><ul>{n.more!.map((m) => <li key={m.id}>{m.title}, {fromNow(m.created_at)}</li>)}</ul></details>}
          {replying === n.id && (
            <form className="notice-reply" onSubmit={(e) => { e.preventDefault(); void send(n); }}>
              <Input autoFocus value={reply} maxLength={5000} aria-label={`Reply: ${n.title}`} placeholder="Comment on the task" onChange={(e) => setReply(e.target.value)} />
              <Button htmlType="submit" type="primary" loading={sending} disabled={!reply.trim()}>Post</Button>
            </form>
          )}
        </List.Item>
      )} />
      {filter !== 'priority' && (data?.total ?? 0) > 50 && <Pagination className="ss-gap-top" size="small" current={page} pageSize={50} total={data?.total ?? 0} onChange={setPage} showSizeChanger={false} />}
      <SnoozeDialog open={Boolean(snoozing)} onClose={() => setSnoozing(null)} title="Snooze" onPick={(iso) => update({ ids: allOf(snoozing ?? []), snoozedUntil: iso }, 'Snoozed')} />
    </Card>
  );
}

/** Settings › Notifications. */
export function NotificationPreferences() {
  const { message } = App.useApp();
  const { data, isLoading, error, refetch } = useQuery({ queryKey: ['notification-preferences'], queryFn: () => api<Prefs>('/api/messaging/notification-preferences') });
  const [busy, setBusy] = useState(false); const [sound, setSound] = usePreference<boolean>('notice_sound');
  const save = async (body: Record<string, unknown>) => { try { await api('/api/messaging/notification-preferences', { method: 'PATCH', json: body }); await refetch(); } catch (e) { message.error(errorText(e, 'Could not save.')); } };
  const supported = pushSupported();
  const enablePush = async () => {
    if (!data?.push.publicKey) return;
    setBusy(true);
    try {
      await pushOn(data.push.publicKey);
      message.success('Browser notifications on'); await refetch();
    } catch (e) { message.error(e instanceof ApiError || !(e instanceof Error) || !e.message.startsWith('Your browser') ? errorText(e, 'Could not turn on browser notifications.') : e.message); } finally { setBusy(false); }
  };
  const disablePush = async () => {
    setBusy(true);
    try { await pushOff(); message.success('Browser notifications off'); await refetch(); }
    catch (e) { message.error(errorText(e)); } finally { setBusy(false); }
  };
  if (error) return <Stopped error={error} />;
  // Events of one kind stand together under its name.
  const groups = [...new Set((data?.events ?? []).map((e) => e.group))]; const listed = groups.flatMap((g) => { const own = (data?.events ?? []).filter((e) => e.group === g); return [{ ...own[0]!, key: `group:${g}`, heading: true }, ...own.map((e) => ({ ...e, heading: false }))]; });
  const under = (row: { heading: boolean }) => (row.heading ? { colSpan: 0 } : {});
  const pushReady = Boolean(data?.push.configured && supported && data.push.subscriptions > 0);
  return (
    <Space orientation="vertical" size="middle" className="ss-full">
      {data && !data.email.connected && <Alert type="warning" showIcon title="Email is not connected" description="No emails are sent until an administrator connects email in Setup." />}
      <Card title="Summaries and quiet hours" loading={isLoading}>
        <Space size="large" wrap align="start">
          <label className="notice-field"><span>Summary time</span><Select value={data?.digestHour ?? 8} onChange={(v) => void save({ digestHour: v })} options={Array.from({ length: 24 }, (_, h) => ({ value: h, label: dayjs().hour(h).minute(0).format('h:mm A') }))} className="notice-email-select" /></label>
          <label className="notice-field"><span>Quiet hours from</span><TimePicker use12Hours format="h:mm A" minuteStep={15} value={data?.quietStart ? dayjs(data.quietStart, 'HH:mm') : null} onChange={(v) => void save({ quietStart: v ? v.format('HH:mm') : null })} /></label>
          <label className="notice-field"><span>Quiet hours to</span><TimePicker use12Hours format="h:mm A" minuteStep={15} value={data?.quietEnd ? dayjs(data.quietEnd, 'HH:mm') : null} onChange={(v) => void save({ quietEnd: v ? v.format('HH:mm') : null })} /></label>
          <label className="notice-field"><span>Pause emails, texts and browser notifications</span>
            {data?.pausedUntil && dayjs(data.pausedUntil).isAfter(dayjs()) ? <Space><Tag icon={<ClockCircleOutlined />}>Paused until {zoned(data.pausedUntil).format('ddd h:mm A')}</Tag><Button size="small" onClick={() => void save({ pausedUntil: null })}>Resume</Button></Space>
              : <Select placeholder="Not paused" className="notice-email-select" value={undefined} onChange={(hours: number) => void save({ pausedUntil: dayjs().add(hours, 'hour').toISOString() })} options={[{ value: 1, label: 'For 1 hour' }, { value: 4, label: 'For 4 hours' }, { value: 24, label: 'Until this time tomorrow' }, { value: 168, label: 'For a week' }]} />}
          </label>
        </Space>
        <Typography.Paragraph type="secondary" className="ss-gap-top">Notifications that your agency marks as urgent still come through during quiet hours. While you are <Link to="/calendar">out of office</Link>, they are held too.</Typography.Paragraph>
      </Card>
      <Card title="Browser notifications" loading={isLoading}>
        <Checkbox checked={sound === true} onChange={(e) => { setSound(e.target.checked); setPushSound(e.target.checked); if (e.target.checked) playTone(); }} className="ss-gap-bottom">Play a sound for a new notification</Checkbox>
        {data?.push.configured && supported && data.push.subscriptions === 0 && <Typography.Paragraph type="secondary">Your browser asks for your permission first. A notification says only that something new has come in, never about whom.</Typography.Paragraph>}
        {!data?.push.configured ? <Alert type="info" showIcon title="Browser notifications are not set up" description="An administrator must add the site’s notification keys." />
          : !supported ? <Alert type="info" showIcon title="This browser doesn’t support notifications" />
          : data.push.subscriptions > 0 ? <Space wrap><Tag color="success" icon={<BellOutlined />}>On in {data.push.subscriptions} {data.push.subscriptions === 1 ? 'browser' : 'browsers'}</Tag><Button loading={busy} onClick={() => void enablePush()}>Turn on in this browser</Button><Button danger loading={busy} onClick={() => void disablePush()}>Turn off in this browser</Button></Space>
          : <Button type="primary" icon={<BellOutlined />} loading={busy} onClick={() => void enablePush()}>Turn on in this browser</Button>}
      </Card>
      <Card title="Texts to my phone" loading={isLoading}>{data && <NoticePhone text={data.text} onChanged={() => void refetch()} />}</Card>
      <Card title="How you hear about each event" loading={isLoading}>
        <DataTable opens={null} size="small" rowKey="key" pagination={false} dataSource={listed} scroll={{ x: 'max-content' }} columns={[
          { title: 'Event', dataIndex: 'label', onCell: (row) => (row.heading ? { colSpan: 5 } : {}), render: (v: string, row) => (row.heading ? <b className="notice-group">{row.group}</b> : v) },
          { title: 'In app', dataIndex: 'in_app', align: 'center', onCell: under, render: (v: boolean, row) => !row.heading && <Switch size="small" checked={v} onChange={(next) => void save({ events: { [row.key]: { in_app: next } } })} aria-label={`${row.label}: in app`} /> },
          { title: 'Email', dataIndex: 'email', onCell: under, render: (v: string, row) => !row.heading && <Select size="small" value={v} options={EMAIL_CHOICES} className="notice-email-select" onChange={(next) => void save({ events: { [row.key]: { email: next } } })} aria-label={`${row.label}: email`} /> },
          { title: 'Text', dataIndex: 'text', onCell: under, render: (v: string, row) => !row.heading && <Select size="small" value={v} options={TEXT_CHOICES} disabled={!data?.text.phone} className="notice-email-select" onChange={(next) => void save({ events: { [row.key]: { text: next } } })} aria-label={`${row.label}: text`} /> },
          { title: 'Browser', dataIndex: 'push', align: 'center', onCell: under, render: (v: boolean, row) => !row.heading && <Tooltip title={pushReady ? undefined : 'Turn on browser notifications first'}><Switch size="small" checked={v} disabled={!pushReady} onChange={(next) => void save({ events: { [row.key]: { push: next } } })} aria-label={`${row.label}: browser notification`} /></Tooltip> },
        ]} />
        <Typography.Paragraph type="secondary" className="ss-gap-top">Emails, texts and browser notifications never include details.</Typography.Paragraph>
      </Card>
    </Space>
  );
}

/** Where a browser notification leads: the newest unread entry's own page, or this list when there is none. */
function OpenLatest() {
  const { data, isError } = useQuery({ queryKey: ['notifications', 'latest'], gcTime: 0, queryFn: async () => {
    const newest = (await api<{ items: Notice[] }>('/api/notifications')).items.find((n) => !n.read_at);
    if (newest) await api('/api/notifications/read', { json: { ids: [newest.id] } });
    return { to: newest?.link || '/notifications' };
  } });
  return data || isError ? <Navigate to={data?.to ?? '/notifications'} replace /> : <Card loading />;
}

export function NotificationsPage() {
  const [params] = useSearchParams();
  if (params.get('open') === 'latest') return <OpenLatest />;
  if (params.get('tab') === 'preferences') return <Navigate to="/settings/notifications" replace />;
  if (params.get('tab') === 'messaging') return <Navigate to="/settings/signature" replace />;
  return (
    <div className="ss-page">
      <header className="ss-page-head"><div><Typography.Title level={3} className="ss-page-title">Notifications</Typography.Title><Link to="/settings/notifications">Notification settings</Link></div></header>
      <Centre />
    </div>
  );
}
