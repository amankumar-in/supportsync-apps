// The notification centre: everything that needs the person's attention, with read, unread, snooze
// and archive, and their choices of how to hear about each kind of event.
// The list follows the inboxes of work apps (four states as tabs, the kinds behind one word, the days as
// headings, clearing as quiet words at the end of the line): what is new is seen first.
import { noticeTitle } from '../../lib/ai-notice';
import { usePrivacy } from '../../lib/privacy';
import { Stopped } from '../../platform/Stopped';
import { BellOutlined, ClockCircleOutlined } from '@ant-design/icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Button, Card, Checkbox, Dropdown, Input, Pagination, Select, Skeleton, Space, Switch, Tag, Tooltip, Typography } from 'antd';
import { TimePicker } from '../../platform/pickers';
import dayjs from 'dayjs';
import { useState } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router';
import { usePreference } from '../../lib/preference';
import { pushOff, pushOn, pushSupported, setPushSound } from '../../lib/push';
import { playTone } from '../../lib/tone';
import { api, ApiError } from '../../lib/api';
import { agencyToday, count, fromNow, formatDate, zoned } from '../../lib/format';
import { SnoozeDialog } from './Dialogs';
import { NoticePhone } from './NoticePhone';
import { errorText, fullWhen } from './data';
import { DataTable } from '../../platform/DataTable';
import { Icon, type IconName } from '../../ui/Icon';
import { MoreFilters, States } from '../../platform/Views';
import { MyDanger, useMyCrises } from '../crisis/CrisisMark';
import { useSize } from '../../ui/size';
import { Head, Nothing, Notice as Warnings, Page } from '../../ui/Page';
import '../../styles/messaging.css';

interface Notice { id: string; kind: string; event: string | null; title: string; body: string | null; link: string | null; read_at: string | null; snoozed_until: string | null; archived_at: string | null; bookmarked_at: string | null; created_at: string; task_id: string | null; following: boolean; /** An alarm that the care team has closed. */ over?: boolean; member?: string; severity: string | null; rule: { id: string; label: string }; /** Older ones about the same record. */ more?: Array<{ id: string; title: string; created_at: string; read_at: string | null }> }
const idsOf = (n: Notice) => [n.id, ...(n.more ?? []).map((m) => m.id)];
interface Prefs {
  events: Array<{ key: string; label: string; group: string; in_app: boolean; email: 'off' | 'instant' | 'hourly' | 'daily' | 'weekly'; text: 'off' | 'instant' | 'hourly' | 'daily'; push: boolean }>; text: { connected: boolean; phone: string | null; waiting: boolean }; digestHour: number; quietStart: string | null; quietEnd: string | null; pausedUntil: string | null;
  push: { configured: boolean; publicKey: string | null; subscriptions: number }; email: { connected: boolean; message: string };
}
type Filter = 'all' | 'priority' | 'unread' | 'assigned' | 'mentions' | 'approvals' | 'system' | 'bookmarked' | 'snoozed' | 'archived';
const EMAIL_CHOICES = [{ value: 'off', label: 'No email' }, { value: 'instant', label: 'Immediately' }, { value: 'hourly', label: 'Hourly summary' }, { value: 'daily', label: 'Daily summary' }, { value: 'weekly', label: 'Weekly summary' }];

const TEXT_CHOICES = [{ value: 'off', label: 'No text' }, { value: 'instant', label: 'Immediately' }, { value: 'hourly', label: 'Hourly summary' }, { value: 'daily', label: 'Daily summary' }];

/** Where a notification stands: the tabs. */
const STATES: Array<[Filter, string]> = [['all', 'All'], ['unread', 'Unread'], ['snoozed', 'Snoozed'], ['archived', 'Archived']];
/** What kind it is: one word beside the tabs, so that ten tabs are four. */
const KINDS: Array<[Filter, string]> = [['priority', 'By priority'], ['assigned', 'Assigned to me'], ['mentions', 'Mentions'], ['approvals', 'Approvals'], ['system', 'System'], ['bookmarked', 'Bookmarked']];
/** What it is about, drawn before the words are read. */
const SIGNS: Array<[RegExp, IconName]> = [[/^safety|crisis/, 'warning'], [/^task/, 'tasks'], [/^calendar|visit|reminder/, 'calendar'], [/^message/, 'inbox'], [/^chat/, 'chat'], [/^referral|lead/, 'referrals'], [/^authorization/, 'seal'], [/approval/, 'signature'], [/claim|billing/, 'billing'], [/escalation/, 'late'], [/action/, 'todo'], [/automation/, 'automation']];
/** A reminder is written minutes before its time and read whenever: once the time has passed it says so. */
const said = (n: Notice): string | null => { const [, many, unit] = /^Starts in (\d+) (minute|hour)s?$/.exec(n.body ?? '') ?? []; if (!many) return n.body; const start = dayjs(n.created_at).add(Number(many), unit as 'minute' | 'hour'); return start.isAfter(dayjs()) ? n.body : `Was due to start ${fromNow(start.toISOString())}`; };
const signOf = (n: Notice): IconName => SIGNS.find(([is]) => is.test(n.event && n.event !== 'general' ? n.event : n.kind))?.[1] ?? 'bell';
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
  const phone = useSize() === 'phone'; const crises = useMyCrises().data?.crises;
  const [privacy] = usePrivacy();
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
  const snoozed = (n: Notice) => Boolean(n.snoozed_until && dayjs(n.snoozed_until).isAfter(dayjs()));
  const why = (n: Notice) => modal.info({ title: 'Why you got this', content: <><p>{n.rule.label}</p><p className="msg-quiet">Rule {n.rule.id}, {n.severity === 'urgent' ? 'urgent' : 'normal'}</p></>, okText: 'Close' });
  const more = (n: Notice) => [
    { key: 'read', label: n.read_at ? 'Mark as unread' : 'Mark as read', onClick: () => void update({ ids: idsOf(n), read: !n.read_at }) },
    { key: 'mark', label: n.bookmarked_at ? 'Remove bookmark' : 'Bookmark', onClick: () => void update({ ids: [n.id], bookmarked: !n.bookmarked_at }) },
    snoozed(n) ? { key: 'snooze', label: 'End snooze', onClick: () => void update({ ids: idsOf(n), snoozedUntil: null }) } : { key: 'snooze', label: 'Snooze', onClick: () => setSnoozing([n.id]) },
    { key: 'archive', label: n.archived_at ? 'Unarchive' : 'Archive', onClick: () => void update({ ids: idsOf(n), archived: !n.archived_at }) },
    ...(n.task_id ? [{ type: 'divider' as const }, { key: 'reply', label: 'Comment on the task', onClick: () => { setReplying(n.id); setReply(''); } }, { key: 'follow', label: n.following ? 'Unfollow task' : 'Follow task', onClick: () => void follow(n) }] : []),
    { type: 'divider' as const }, { key: 'why', label: 'Why you got this', onClick: () => why(n) },
    ...(n.archived_at ? [] : [{ key: 'useless', label: 'Not useful', onClick: () => void update({ ids: [n.id], notUseful: true }, 'Removed. The task or deadline behind it stays.') }]),
  ];
  const pick = (v: string) => { setFilter(v as Filter); setPage(1); setSelected([]); }; const people = data?.people ?? [];
  const kind = KINDS.find(([key]) => key === filter);
  // The days as headings, except where the list is sorted by priority.
  const today = agencyToday(); const yesterday = dayjs(today).subtract(1, 'day').format('YYYY-MM-DD');
  const dayOf = (n: Notice) => { const day = zoned(n.created_at).format('YYYY-MM-DD'); return day >= today ? 'Today' : day === yesterday ? 'Yesterday' : formatDate(day); };
  const days: Array<{ day: string | null; rows: Notice[] }> = [];
  // Somebody who may be in danger stands on top, whatever came later, until the care team has closed the alarm.
  const now = ['all', 'unread'].includes(filter) ? items.filter((n) => n.kind === 'crisis' && !n.over) : [];
  for (const n of items.filter((x) => !now.includes(x))) { const day = filter === 'priority' ? null : dayOf(n); const last = days[days.length - 1]; if (last && last.day === day) last.rows.push(n); else days.push({ day, rows: [n] }); }
  const unread = data?.unread ?? 0; const whole = filter === 'all' && !from && (data?.total ?? 0) > 0;
  // Marking everything read cannot be taken back as it was, so it asks and says how many.
  const readAll = () => modal.confirm({ title: `Mark ${count(unread, 'notification')} as read?`, content: 'They stay in the list.', okText: 'Mark all as read', onOk: () => update({ all: true, read: true }, 'All marked as read') });
  const archiveAll = () => modal.confirm({ title: 'Archive all notifications?', content: 'They move to Archived, where you can bring any of them back.', okText: 'Archive all', onOk: () => update({ all: true, archived: true }, 'Archived') });
  const tools = [{ key: 'settings', label: 'Notification settings', onClick: () => navigate('/settings/notifications') }, ...(whole && unread > 0 && phone ? [{ key: 'read', label: 'Mark all as read', onClick: readAll }] : []), ...(whole ? [{ key: 'archive', label: 'Archive all', onClick: archiveAll }] : [])];
  const kinds = <Dropdown trigger={['click']} menu={{ selectable: true, selectedKeys: [kind ? filter : 'all'], onClick: ({ key }) => pick(key), items: [{ key: 'all', label: 'All kinds' }, { type: 'divider' as const }, ...KINDS.map(([key, label]) => ({ key, label }))] }}>
          <Button type="text" icon={<Icon name="filter" />} className={kind ? 'ls-on' : undefined}>{kind ? kind[1] : 'All kinds'}</Button>
        </Dropdown>;
  const whose = (people.length > 1 || from) && <Select className="ss-narrow notice-from" variant="borderless" popupMatchSelectWidth={false} aria-label="From" placeholder="From anyone" allowClear showSearch={{ optionFilterProp: 'label' }} value={from ?? undefined} onChange={(v?: string) => { setFrom(v ?? null); setPage(1); setSelected([]); }} options={people.map((p) => ({ value: p.id, label: p.name }))} />;
  return (<>
    <Head title="Notifications" tab="Notifications" actions={<>{phone && !selected.length && <MoreFilters active={(kind ? 1 : 0) + (from ? 1 : 0)}>{kinds}{whose}</MoreFilters>}<Dropdown trigger={['click']} menu={{ items: tools }}><Button type="text" icon={<Icon name="more" />} aria-label="More actions" /></Dropdown></>} />
    <div className={`ss-list-toolbar notice-bar${selected.length ? ' is-picked' : ''}`}>
      {selected.length > 0 ? <>
        <span className="msg-quiet">{selected.length} selected</span>
        <Button type="text" onClick={() => void update({ ids: allOf(selected), read: true })}>Mark as read</Button>
        <Button type="text" onClick={() => void update({ ids: allOf(selected), read: false })}>Mark as unread</Button>
        <Button type="text" onClick={() => setSnoozing(selected)}>Snooze</Button>
        <Button type="text" onClick={() => void update({ ids: allOf(selected), archived: filter !== 'archived' }, filter === 'archived' ? 'Unarchived' : 'Archived')}>{filter === 'archived' ? 'Unarchive' : 'Archive'}</Button>
      </> : <>
        <States keeps value={kind ? 'all' : filter} go={pick} options={STATES.map(([value, label]) => ({ value, label, count: value === 'unread' ? unread : undefined }))} />
        {!phone && <>{kinds}{whose}</>}
        {whole && unread > 0 && !phone && <span className="l-flex l-g4 l-push"><Button type="text" icon={<Icon name="check" />} onClick={readAll}>Mark all as read</Button></span>}
      </>}
    </div>
    {['all', 'unread'].includes(filter) && <MyDanger />}
    <Warnings of={now.filter((n) => !crises?.some((c) => c.task_id === n.task_id)).map((n) => ({ tone: 'bad', title: n.title, why: `${n.body ? `${n.body} ` : ''}${fromNow(n.created_at)}`, action: <Button type="primary" onClick={() => void open(n)}>Open urgent task</Button> }))} />
    {isLoading ? <Skeleton active paragraph={{ rows: 8 }} /> : !items.length ? <section className="pg-panel"><Nothing title={filter === 'unread' ? 'You have read everything' : 'No notifications'} sign={filter === 'unread' ? 'check' : 'bell'} /></section> : (
      days.map(({ day, rows }) => (<section key={day ?? 'all'} className="pg-panel notice-day" aria-label={day ?? 'Notifications'}>
      {day && <header><h2>{day}</h2></header>}
      <ul className="notice-list">
        {rows.map((n) => (
          <li key={n.id} className={`notice-row ${n.read_at ? '' : 'is-new'} ${selected.includes(n.id) ? 'is-picked' : ''}`}>
            <span className="notice-sign" aria-hidden><Icon name={signOf(n)} size={20} /></span>
            <Checkbox className="notice-pick" checked={selected.includes(n.id)} onChange={(e) => setSelected((s) => (e.target.checked ? [...s, n.id] : s.filter((x) => x !== n.id)))} aria-label={`Select: ${n.title}`} />
            <div className="notice-words l-min0 l-any">
              <button type="button" className="msg-link-button notice-title" onClick={() => void open(n)}>{!n.read_at && <span className="ss-sr-only">Unread: </span>}{n.over ? 'Somebody may have been in danger' : noticeTitle(n, privacy)}</button>
              {n.over ? <p>The care team has closed this alarm.</p> : said(n) && <p>{said(n)}</p>}
              {!n.over && (n.more?.length ?? 0) > 0 && <details className="notice-more l-quiet l-small"><summary>{n.more!.length} earlier about the same record</summary><ul>{n.more!.map((m) => <li key={m.id}>{m.title}, {fromNow(m.created_at)}</li>)}</ul></details>}
              {replying === n.id && (
                <form className="notice-reply l-flex l-wrap l-g8 l-mt8" onSubmit={(e) => { e.preventDefault(); void send(n); }}>
                  <Input autoFocus value={reply} maxLength={5000} aria-label={`Comment on the task: ${n.title}`} placeholder="Comment on the task" onChange={(e) => setReply(e.target.value)} />
                  <Button onClick={() => setReplying(null)}>Cancel</Button><Button htmlType="submit" type="primary" loading={sending} disabled={!reply.trim()}>Post</Button>
                </form>
              )}
            </div>
            <span className="notice-when" title={fullWhen(n.created_at)}>{n.bookmarked_at && <span className="notice-mark">Bookmarked</span>}{snoozed(n) ? `Snoozed until ${zoned(n.snoozed_until).format('ddd h:mm A')}` : fromNow(n.created_at)}</span>
            <Dropdown trigger={['click']} menu={{ items: more(n) }}><Button type="text" icon={<Icon name="more" />} aria-label={`Actions for ${n.title}`} /></Dropdown>
          </li>
        ))}
      </ul>
      </section>))
    )}
    {filter !== 'priority' && (data?.total ?? 0) > 50 && <Pagination className="ss-gap-top" size="small" current={page} pageSize={50} total={data?.total ?? 0} onChange={setPage} showSizeChanger={false} />}
    <SnoozeDialog open={Boolean(snoozing)} onClose={() => setSnoozing(null)} title="Snooze" onPick={(iso) => update({ ids: allOf(snoozing ?? []), snoozedUntil: iso }, 'Snoozed')} />
  </>);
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
      {data && !data.email.connected && <Alert type="warning" showIcon title="Email is not connected" description="No emails are sent until SupportSync connects email for your agency." />}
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
    <Page cards className="notice-page">
      <Centre />
    </Page>
  );
}
