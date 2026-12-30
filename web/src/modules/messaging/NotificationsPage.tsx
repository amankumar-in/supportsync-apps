// The notification centre: everything that needs the person's attention, with read, unread, snooze
// and archive, and their choices of how to hear about each kind of event.
// The list follows the inboxes of work apps (four states as tabs, the kinds behind one word, the days as
// headings, clearing as quiet words at the end of the line): what is new is seen first.
import { noticeTitle } from '../../lib/ai-notice';
import { usePrivacy } from '../../lib/privacy';
import { Stopped } from '../../platform/Stopped';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Card, Checkbox, Dropdown, Input, Modal, Pagination, Select, Skeleton, Switch } from 'antd';
import { TimePicker } from '../../platform/pickers';
import dayjs from 'dayjs';
import { useMemo, useState } from 'react';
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
import { DangerHere, useDangerTasks } from '../../shell/SosBell';
import { useSize } from '../../ui/size';
import { Fold, Folds, Head, Nothing, Notice as Warnings, Page, Section, Status } from '../../ui/Page';
import { Rows } from '../../ui/Cards';
import { Row, SwitchRow } from '../calendar/settings/common';
import '../calendar/_parts/settings.css';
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
/** Sign-ins of one day stand together whatever device each one names: the first says how to act, the others are under it. */
const SIGNED_IN = /used to sign in to your account/i;
/** The same words about the same thing, one after the other: one line with the others folded under it. Danger and tasks always stand alone. */
const joined = (list: Notice[]) => list.reduce<Notice[]>((out, n) => { const at = SIGNED_IN.test(n.title) ? out.findIndex((x) => x.title === n.title && Boolean(x.read_at) === Boolean(n.read_at) && zoned(x.created_at).isSame(zoned(n.created_at), 'day')) : out.length - 1; const last = out[at]; if (last && last.kind !== 'crisis' && !n.task_id && !last.task_id && last.title === n.title && (last.body === n.body || SIGNED_IN.test(n.title)) && last.link === n.link && Boolean(last.read_at) === Boolean(n.read_at) && zoned(last.created_at).isSame(zoned(n.created_at), 'day')) out[at] = { ...last, more: [...(last.more ?? []), n, ...(n.more ?? [])] }; else out.push(n); return out; }, []);
const signOf = (n: Notice): IconName => SIGNED_IN.test(n.title) ? 'lock' : SIGNS.find(([is]) => is.test(n.event && n.event !== 'general' ? n.event : n.kind))?.[1] ?? 'bell';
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
  const phone = useSize() === 'phone'; const told = useDangerTasks();
  const [privacy] = usePrivacy();
  const { data, isLoading, error, refetch } = useQuery({ queryKey: ['notification-centre', filter, from, page], queryFn: () => api<{ items: Notice[]; people: Array<{ id: string; name: string }>; total: number; unread: number }>(`/api/messaging/notifications?filter=${filter}&page=${page}${from ? `&from=${encodeURIComponent(from)}` : ''}`), refetchInterval: 30_000 });
  const update = async (body: Record<string, unknown>, done?: string) => {
    try { await api('/api/messaging/notifications/update', { json: body }); if (done) message.success(done); setSelected([]); await refetch(); void client.invalidateQueries({ queryKey: ['notifications'] }); }
    catch (e) { message.error(errorText(e)); }
  };
  const items = useMemo(() => joined(data?.items ?? []), [data]); const allOf = (ids: string[]) => ids.flatMap((id) => { const n = items.find((x) => x.id === id); return n ? idsOf(n) : [id]; });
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
    <DangerHere />
    <Warnings of={now.filter((n) => !told.has(n.task_id ?? '')).map((n) => ({ tone: 'bad', title: n.title, why: `${n.body ? `${n.body} ` : ''}${fromNow(n.created_at)}`, action: <Button type="primary" onClick={() => void open(n)}>Open urgent task</Button> }))} />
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
              {!n.over && (n.more?.length ?? 0) > 0 && <details className="notice-more l-quiet l-small"><summary>{n.more!.length} earlier {n.more!.every((m) => m.title === n.title) ? 'like this' : 'about the same record'}<Icon name="down" size={12} /></summary><ul>{n.more!.map((m) => <li key={m.id}>{m.title}, {fromNow(m.created_at)}</li>)}</ul></details>}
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
  const [busy, setBusy] = useState(false); const phone = useSize() === 'phone'; const [opened, setOpened] = useState<string | null>(null); const [sound, setSound] = usePreference<boolean>('notice_sound');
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
  // The kinds with the most events first; what fits nowhere last.
  const ofGroup = (g: string) => (data?.events ?? []).filter((e) => e.group === g); const last = (g: string) => Number(g === 'Everything else');
  const groups = [...new Set((data?.events ?? []).map((e) => e.group))].sort((a, b) => last(a) - last(b) || ofGroup(b).length - ofGroup(a).length);
  const pushReady = Boolean(data?.push.configured && supported && data.push.subscriptions > 0);
  const paused = data?.pausedUntil && dayjs(data.pausedUntil).isAfter(dayjs()) ? data.pausedUntil : null;
  if (isLoading || !data) return <Skeleton active />;
  type Event = Prefs['events'][number]; const set = (e: Event, patch: Partial<Event>) => void save({ events: { [e.key]: patch } });
  const how = (e: Event) => { const all = [e.in_app && 'in app', e.email !== 'off' && (e.email === 'instant' ? 'email' : `email, ${EMAIL_CHOICES.find((c) => c.value === e.email)!.label.toLowerCase()}`), e.text !== 'off' && data.text.phone && 'text', e.push && pushReady && 'browser'].filter(Boolean).join(', '); return all ? all.charAt(0).toUpperCase() + all.slice(1) : 'Off'; };
  const mail = (e: Event) => <Select variant={phone ? 'outlined' : 'borderless'} popupMatchSelectWidth={false} className={phone ? 'ss-full' : 'notice-email-select'} value={e.email} options={EMAIL_CHOICES} onChange={(next) => set(e, { email: next })} aria-label={`${e.label}: email`} />;
  const texts = (e: Event) => <Select variant={phone ? 'outlined' : 'borderless'} popupMatchSelectWidth={false} className={phone ? 'ss-full' : 'notice-email-select'} value={e.text} options={TEXT_CHOICES} onChange={(next) => set(e, { text: next })} aria-label={`${e.label}: text`} />;
  const inApp = (e: Event) => <Switch size={phone ? 'default' : 'small'} checked={e.in_app} onChange={(next) => set(e, { in_app: next })} aria-label={`${e.label}: in app`} />;
  const push = (e: Event) => <Switch size={phone ? 'default' : 'small'} checked={e.push} onChange={(next) => set(e, { push: next })} aria-label={`${e.label}: browser notification`} />;
  const open = data.events.find((e) => e.key === opened);
  return (
    <>
      <Warnings of={[!data.email.connected && { tone: 'info', title: 'Email is not connected', why: 'No emails are sent until SupportSync connects email for your agency.' }]} />
      <Section title="When">
        <Row label="Daily summary at" htmlFor="nt-hour"><Select id="nt-hour" className="cal-set-select" value={data.digestHour ?? 8} onChange={(v) => void save({ digestHour: v })} options={Array.from({ length: 24 }, (_, h) => ({ value: h, label: dayjs().hour(h).minute(0).format('h:mm A') }))} /></Row>
        <Row label="Quiet hours" help="What your agency marks as urgent still comes through."><span className="notice-hours l-flex l-mid l-g8"><TimePicker aria-label="Quiet hours from" placeholder="Start" use12Hours format="h:mm A" minuteStep={15} value={data.quietStart ? dayjs(data.quietStart, 'HH:mm') : null} onChange={(v) => void save({ quietStart: v ? v.format('HH:mm') : null })} />to<TimePicker aria-label="Quiet hours to" placeholder="End" use12Hours format="h:mm A" minuteStep={15} value={data.quietEnd ? dayjs(data.quietEnd, 'HH:mm') : null} onChange={(v) => void save({ quietEnd: v ? v.format('HH:mm') : null })} /></span></Row>
        <Row label="Pause emails, texts and browser notifications" help={<>They are also held while you are <Link to="/calendar">out of office</Link>.</>}>
          {paused ? <><Status tone="info">Paused until {zoned(paused).format('ddd h:mm A')}</Status><Button onClick={() => void save({ pausedUntil: null })}>Resume</Button></>
            : <Select placeholder="Not paused" aria-label="Pause emails, texts and browser notifications" className="cal-set-select" value={undefined} onChange={(hours: number) => void save({ pausedUntil: dayjs().add(hours, 'hour').toISOString() })} options={[{ value: 1, label: 'For 1 hour' }, { value: 4, label: 'For 4 hours' }, { value: 24, label: 'Until this time tomorrow' }, { value: 168, label: 'For a week' }]} />}
        </Row>
      </Section>
      <Section title="On this device">
        <Row label="Browser notifications" help={!data.push.configured ? 'An administrator must add the site’s notification keys first.' : !supported ? 'This browser doesn’t support notifications.' : data.push.subscriptions > 0 ? `On in ${count(data.push.subscriptions, 'browser')}. They say only that something new has come in.` : 'Your browser asks for your permission first. A notification says only that something new has come in, never about whom.'}>
          {!data.push.configured || !supported ? <span className="l-quiet">Not available</span> : data.push.subscriptions > 0 ? <><Button loading={busy} onClick={() => void enablePush()}>Turn on in this browser</Button><Button danger loading={busy} onClick={() => void disablePush()}>Turn off in this browser</Button></> : <Button icon={<Icon name="bell" />} loading={busy} onClick={() => void enablePush()}>Turn on in this browser</Button>}
        </Row>
        <SwitchRow label="Play a sound for a new notification" checked={sound === true} onChange={(on) => { setSound(on); setPushSound(on); if (on) playTone(); }} />
      </Section>
      <Section title="Texts to my phone"><NoticePhone text={data.text} onChanged={() => void refetch()} /></Section>
      <Section title="How you hear about each event">
        <p className="l-quiet">Emails, texts and browser notifications never include details.{!data.text.phone && ' You can choose texts here once your mobile number is confirmed.'}</p>
        <Folds>{groups.map((g) => { const own = ofGroup(g); const mailed = own.filter((e) => e.email !== 'off').length; return (
          <Fold key={g} title={g} summary={`${count(own.length, 'event')}${mailed ? `, ${mailed} by email` : ''}`}>
            {phone ? <Rows label={g} items={own.map((e) => ({ key: e.key, title: e.label, note: how(e), onClick: () => setOpened(e.key) }))} />
              : <DataTable className="pg-rows" opens={null} rowKey="key" pagination={false} dataSource={own} columns={[
                { title: 'Event', dataIndex: 'label' },
                { title: 'In app', dataIndex: 'in_app', width: 100, render: (_, e) => inApp(e) },
                { title: 'Email', dataIndex: 'email', width: 200, render: (_, e) => mail(e) },
                ...(data.text.phone ? [{ title: 'Text', dataIndex: 'text', width: 200, render: (_: unknown, e: Event) => texts(e) }] : []),
                ...(pushReady ? [{ title: 'Browser', dataIndex: 'push', width: 100, render: (_: unknown, e: Event) => push(e) }] : []),
              ]} />}
          </Fold>); })}</Folds>
      </Section>
      {open && <Modal open title={open.label} footer={<Button type="primary" onClick={() => setOpened(null)}>Done</Button>} onCancel={() => setOpened(null)} destroyOnHidden>
        <Row label="In app" kind="switch">{inApp(open)}</Row><Row label="Email">{mail(open)}</Row>{data.text.phone && <Row label="Text">{texts(open)}</Row>}{pushReady && <Row label="Browser" kind="switch">{push(open)}</Row>}
      </Modal>}
    </>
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
