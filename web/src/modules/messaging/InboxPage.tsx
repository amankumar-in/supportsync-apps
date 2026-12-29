// The shared inbox: views on the left, conversations in the middle, the open conversation on the
// right. On a phone one pane shows at a time, with a back button.
import { Face } from '../../ui/Face';
import { NewButton } from '../../ui/ListBar';
import { Stopped } from '../../platform/Stopped';
import { DateInput } from '../../platform/FieldInput';
import {
  CheckOutlined, ClockCircleOutlined, InboxOutlined, LockOutlined, PaperClipOutlined, PlusOutlined, QuestionCircleOutlined, ReloadOutlined, SearchOutlined, UserSwitchOutlined,
} from '@ant-design/icons';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { App, Button, Checkbox, Dropdown, Input, type InputRef, Pagination, Popover, Select, Skeleton, Tag, Tooltip, Typography } from 'antd';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Link, useSearchParams } from 'react-router';
import { api } from '../../lib/api';
import { count, fromNow } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { channelIcon, SlaTag } from './Bits';
import { Conversation, type ConversationHandle } from './Conversation';
import { ComposeWindow } from './ComposeWindow';
import { act } from '../cards/data';
import { type Draft } from './writing';
import dayjs from 'dayjs';
import { DiscussDialog, ShortcutsDialog, SnoozeDialog } from './Dialogs';
import { CHANNEL_LABELS, errorText, shortWhen, type Thread, useBootstrap, useRefreshMessaging, type View, VIEW_LABELS } from './data';
import { setPageTitle } from '../../lib/title';
import { Icon } from '../../ui/Icon';
import { Count, Head, Nothing } from '../../ui/Page';
import { useSize } from '../../ui/size';
import '../../styles/messaging.css';

/** The views of the day, and those behind "More". Drafts are not conversations and have a list of their own. */
type Shown = View | 'drafts';
const DAILY: Shown[] = ['mine', 'unassigned', 'team', 'waiting', 'all'];
/** Shown among the daily ones only while there is something in it. */
const WHEN_ANY: Shown = 'failed';
const REST: Shown[] = ['mentions', 'shared', 'escalated', 'drafts', 'snoozed', 'scheduled', 'sent', 'failed', 'unmatched', 'closed', 'spam', 'trash'];
const MORE_KEY = 'supportsync.inbox.more';
const LABELS: Record<Shown, string> = { ...VIEW_LABELS, drafts: 'Drafts' };
/** Counted because somebody has to do something about it. */
const COUNTED: Shown[] = ['mine', 'unassigned', 'team', 'mentions', 'shared', 'escalated', 'drafts', 'waiting', 'snoozed', 'scheduled', 'failed', 'unmatched'];
const SORTS = [{ value: 'newest', label: 'Newest first' }, { value: 'oldest', label: 'Oldest first' }, { value: 'due', label: 'Reply due soonest' }, { value: 'waiting', label: 'Waiting longest' }];
const EMPTY_TEXT: Record<View, string> = {
  mine: 'No conversations assigned to you', unassigned: 'No unassigned conversations', team: 'No team inbox conversations', all: 'No conversations yet',
  waiting: 'No conversations waiting for a reply', closed: 'No closed conversations', snoozed: 'No snoozed conversations', mentions: 'No mentions', shared: 'No shared conversations', unmatched: 'No unmatched conversations', escalated: 'No escalated conversations',
  sent: 'No sent messages', scheduled: 'No scheduled messages', failed: 'No unsent or undelivered messages', spam: 'No spam', trash: 'No conversations in the trash',
};

function ThreadRow({ t, active, cursor, selected, onOpen, onSelect, selectable }: { t: Thread; active: boolean; cursor: boolean; selected: boolean; onOpen: () => void; onSelect: (checked: boolean, shift: boolean) => void; selectable: boolean }) {
  const { meta } = useMeta();
  const who = t.person_name ?? t.external_address ?? (t.member_name ? 'Staff discussion' : 'No contact'); const closed = t.status === 'closed';
  return (
    <li className={`msg-row ${active ? 'msg-row-active' : ''} ${cursor ? 'msg-row-cursor' : ''} ${t.unread ? 'msg-row-unread' : ''} ${t.crisis ? 'msg-row-crisis' : ''} ${selected ? 'is-picked' : ''}`} data-thread={t.id}>
      <button type="button" className="msg-row-button" onClick={onOpen} aria-current={active ? 'true' : undefined}>
        {/* How it came stands as a small sign on the face (Intercom), so that no row repeats it in words. A secure message, the usual way, has none. */}
        <span className="msg-row-face"><Face name={who} />{t.channel && t.channel !== 'secure' && <span className="msg-row-way" title={CHANNEL_LABELS[t.channel]} role="img" aria-label={CHANNEL_LABELS[t.channel]}>{channelIcon(t.channel)}</span>}</span>
        <span className="msg-row-top">
          <span className="msg-row-who">{who}{t.member_name ? <span className="msg-quiet"> {t.person_name ? 'for' : 'about'} {t.member_name}</span> : null}</span>
          <time className="msg-row-time" dateTime={t.last_message_at ?? t.created_at}>{shortWhen(t.last_message_at ?? t.created_at)}</time>
          {t.unread ? <span className="msg-dot" role="img" aria-label="Unread" /> : null}
        </span>
        <span className="msg-row-subject l-cut">{t.subject}</span>
        <span className="msg-row-first l-cut">{t.sensitive ? <><LockOutlined /> Sensitive</> : t.last_preview ?? 'No messages yet'}</span>
        <span className="msg-row-tags">
          {t.crisis ? <Tag color="red" variant="solid" icon={<Icon name="warning" size={12} />}>{t.crisis}</Tag> : null}
          {t.waiting_since && !closed ? <span className="msg-row-needs"><Icon name="reply" size={12} />Needs reply · {waitWords(t.waiting_since)}</span> : null}
          {t.words_only ? <span className="msg-quiet">Not read for danger by AI</span> : null}
          <SlaTag sla={t.sla} />{t.escalated_at ? <Tag color="red" variant="filled">Escalated</Tag> : null}
          {!t.waiting_since && t.status === 'pending' ? <span className="msg-quiet">No answer yet · {waitWords(t.last_message_at ?? t.created_at)}</span> : null}
          {closed ? <Tag variant="filled">Closed</Tag> : null}
          {t.snoozed ? <Tag icon={<ClockCircleOutlined />} variant="filled">Snoozed</Tag> : null}
          {t.priority === 'urgent' ? <Tag color="red" variant="filled">Urgent</Tag> : t.priority === 'high' ? <Tag color="orange" variant="filled">High</Tag> : null}
          {(t.tags ?? []).slice(0, 2).map((tag) => <Tag key={tag} variant="outlined">{tag}</Tag>)}
          {t.has_attachments ? <PaperClipOutlined aria-label="Has attachments" /> : null}
          {t.assignee_id === meta.user.id ? null : <span className="msg-quiet">{t.assignee_name ? `With ${t.assignee_name}` : t.queue_name ?? 'Unassigned'}</span>}
        </span>
      </button>
      {selectable && <Checkbox className="msg-row-check" checked={selected} onClick={(e) => e.stopPropagation()} onChange={(e) => onSelect(e.target.checked, (e.nativeEvent as MouseEvent).shiftKey)} aria-label={`Select ${t.subject}`} />}
    </li>
  );
}

/** The view holds nothing: said once, in the middle of the page (on a phone in the list). */
const NoThreads = ({ found, view }: { found: boolean; view: View }) => <Nothing title={found ? 'No conversations' : EMPTY_TEXT[view]} sign={found ? 'search' : ['waiting', 'unassigned', 'mine', 'failed'].includes(view) ? 'check' : 'inbox'} />;
/** Nothing is open yet: how many wait for an answer, and the one who waits longest. Opening marks a message as read, so the page never opens one by itself. */
function StartHere({ threads, whole, onOpen }: { threads: Thread[]; whole: boolean; onOpen: (id: string) => void }) {
  const waiting = threads.filter((t) => t.waiting_since && t.status !== 'closed').sort((a, b) => String(a.waiting_since).localeCompare(String(b.waiting_since))); const first = waiting[0];
  if (!first) return threads.length ? <Nothing title="Nobody is waiting for a reply" sign="check">Choose a conversation to read it.</Nothing> : null;
  const name = first.person_name ?? first.external_address ?? first.member_name ?? 'Unknown sender';
  return (
    <div className="msg-start">
      <Face name={name} size="head" />
      <h2>{!whole ? 'People are waiting for a reply' : waiting.length === 1 ? `${name} is waiting for a reply` : `${waiting.length} people are waiting for a reply`}</h2>
      <p>{waiting.length === 1 ? `For ${longWait(first.waiting_since!)}.` : `${name} has waited longest, ${longWait(first.waiting_since!)}.`}</p>
      <Button size="large" onClick={() => onOpen(first.id)}>Read {name}’s message</Button>
    </div>
  );
}

interface DraftRow extends Draft { thread_id: string | null; preview: string | null; mine: boolean; user_name: string; updated_at: string; subject: string | null; sensitive: boolean | null; person_name: string | null }
function DraftList({ rows, error, onOpen, beside }: { rows?: DraftRow[]; /** The page beside the list says that there is nothing. */ beside?: boolean; error: unknown; onOpen: (d: DraftRow) => void }) {
  if (error) return <Stopped error={error} />;
  if (!rows) return <Skeleton active paragraph={{ rows: 4 }} className="msg-pad" />;
  if (!rows.length) return beside ? null : <Nothing title="No drafts" sign="file" />;
  return (
    <ul className="l-list">{rows.map((d) => (
      <li key={d.id} className="msg-row"><button type="button" className="msg-row-button" onClick={() => onOpen(d)}>
        <span className="msg-row-face"><Face name={d.person_name ?? d.content.to?.name ?? (d.content.address || '?')} /></span>
        <span className="msg-row-top"><span className="msg-row-who">{d.person_name ?? d.content.to?.name ?? (d.content.address || 'No recipient')}</span><time className="msg-row-time" dateTime={d.updated_at}>{shortWhen(d.updated_at)}</time></span>
        <span className="msg-row-subject l-cut">{d.content.subject || d.subject || 'New message'}</span>
        <span className="msg-row-first l-cut">{d.sensitive ? <><LockOutlined /> Sensitive</> : d.preview || 'No text yet'}</span>
        {d.shared && <span className="msg-row-tags"><Tag variant="filled">{d.mine ? 'Shared' : `Shared by ${d.user_name}`}</Tag></span>}
      </button></li>
    ))}</ul>
  );
}
/** The same in full words. */
function longWait(since: string): string { const min = Math.max(1, dayjs().diff(since, 'minute')); return min < 60 ? count(min, 'minute') : min < 1440 ? count(Math.floor(min / 60), 'hour') : count(Math.floor(min / 1440), 'day'); }
/** How long somebody waits, in the largest whole unit. */
function waitWords(since: string): string { const min = Math.max(1, dayjs().diff(since, 'minute')); return min < 60 ? `${min} min` : min < 1440 ? `${Math.floor(min / 60)} h` : `${Math.floor(min / 1440)} d`; }

const PANEL_KEY = 'ss-inbox-panel'; const ROOMY = window.matchMedia('(min-width: 1680px)');

export function InboxPage() {
  const { message } = App.useApp();
  const { meta, can } = useMeta();
  // The list and the open conversation stand side by side from a flat tablet up; an upright tablet and a phone show one at a time. A wide screen adds what is known about the person.
  const size = useSize(); const wide = size === 'web'; const phone = size === 'phone'; const stacked = size === 'upright';
  const [params, setParams] = useSearchParams();
  const view = ([...DAILY, ...REST].includes(params.get('view') as Shown) ? params.get('view') : 'mine') as Shown;
  const [allViews, setAllViewsState] = useState(() => localStorage.getItem(MORE_KEY) === '1');
  const roomy = useSyncExternalStore((f) => { ROOMY.addEventListener('change', f); return () => ROOMY.removeEventListener('change', f); }, () => ROOMY.matches); const [asked, setPanelState] = useState(() => localStorage.getItem(PANEL_KEY)); const panel = asked ? asked === '1' : roomy;
  const togglePanel = () => { localStorage.setItem(PANEL_KEY, panel ? '0' : '1'); setPanelState(panel ? '0' : '1'); };
  const setAllViews = (open: boolean) => { localStorage.setItem(MORE_KEY, open ? '1' : '0'); setAllViewsState(open); }; const [everything, setEverything] = useState(false);
  const openId = params.get('c');
  const [q, setQ] = useState(params.get('q') ?? '');
  const [sort, setSort] = useState('newest');
  const [page, setPage] = useState(1);
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [queueId, setQueueId] = useState<string | undefined>();
  const [tag, setTag] = useState<string | undefined>();
  const [selected, setSelected] = useState<string[]>([]);
  const [cursor, setCursor] = useState(0);
  const [dialog, setDialog] = useState<null | 'new' | 'help' | 'snooze' | 'discuss'>(null);
  // On a phone: whether the search field is open, and whether the boxes to select stand on the rows.
  const [finding, setFinding] = useState(false); const [picking, setPicking] = useState(false);
  const searchRef = useRef<InputRef>(null);
  const conversation = useRef<ConversationHandle>(null);
  const [draft, setDraft] = useState<DraftRow | null>(null); const lastClicked = useRef<string | null>(null);
  const allowed = can('conversation.view');
  const canEdit = can('conversation.edit');
  const { data: boot, error: bootError } = useBootstrap(allowed);
  const refresh = useRefreshMessaging();
  const query = { view, q: q || undefined, sort, page, pageSize: 30, unread: unreadOnly || undefined, queueId, tag };
  const list = useQuery({ queryKey: ['messaging', 'threads', query], queryFn: () => api<{ threads: Thread[]; total: number }>('/api/messaging/threads/query', { json: query }), placeholderData: keepPreviousData, refetchInterval: 20_000, enabled: allowed && view !== 'drafts' });
  const drafts = useQuery({ queryKey: ['messaging', 'drafts'], queryFn: () => act<{ drafts: DraftRow[] }>('list_message_drafts', {}), enabled: allowed && canEdit, staleTime: 10_000 });
  const threads = useMemo(() => list.data?.threads ?? [], [list.data]);

  const go = useCallback((next: Record<string, string | null>) => {
    const p = new URLSearchParams(params);
    for (const [k, v] of Object.entries(next)) { if (v === null) p.delete(k); else p.set(k, v); }
    setParams(p, { replace: false });
  }, [params, setParams]);
  const setView = (v: Shown) => { setPage(1); setSelected([]); setCursor(0); go({ view: v, ...(phone || !wide ? { c: null } : {}) }); };
  const open = (id: string | null) => go({ c: id });

  useEffect(() => { setPageTitle(`${boot?.counts.unread ? `(${boot.counts.unread}) ` : ''}Inbox`); }, [boot?.counts.unread]);
  useEffect(() => { setSelected((s) => s.filter((id) => threads.some((t) => t.id === id))); if (cursor >= threads.length) setCursor(Math.max(0, threads.length - 1)); }, [threads]); // eslint-disable-line react-hooks/exhaustive-deps

  const bulk = async (patch: Record<string, unknown>, done: string, ids = selected) => {
    if (!ids.length) return;
    try {
      const { page: _page, pageSize: _size, ...matching } = query; void _page; void _size;
      const r = await api<{ changed: number; failed: Array<{ id: string; message: string }> }>('/api/messaging/threads/bulk', { json: everything && ids === selected ? { matching, patch } : { ids, patch } });
      if (r.failed.length) message.warning(`${r.changed} changed. ${r.failed.length} could not be changed: ${r.failed[0]!.message}`); else message.success(`${done} (${r.changed})`);
      setSelected([]); setEverything(false); void refresh();
    } catch (e) { message.error(errorText(e)); }
  };
  const select = (id: string, checked: boolean, shift: boolean) => {
    setSelected((current) => {
      if (shift && lastClicked.current) {
        const a = threads.findIndex((t) => t.id === lastClicked.current); const b = threads.findIndex((t) => t.id === id);
        if (a >= 0 && b >= 0) { const range = threads.slice(Math.min(a, b), Math.max(a, b) + 1).map((t) => t.id); return checked ? [...new Set([...current, ...range])] : current.filter((x) => !range.includes(x)); }
      }
      return checked ? [...new Set([...current, id])] : current.filter((x) => x !== id);
    });
    lastClicked.current = id; setEverything(false);
  };

  // Keyboard shortcuts (off while typing).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable)) { if (e.key === 'Escape') el.blur(); return; }
      if (e.metaKey || e.ctrlKey || e.altKey || document.querySelector('.ant-modal-wrap:not([style*="display: none"]) .ant-modal, .ant-drawer-open')) return;
      const current = threads[cursor];
      const move = (delta: number) => {
        const next = Math.min(threads.length - 1, Math.max(0, cursor + delta)); setCursor(next);
        const target = threads[next];
        if (target) { document.querySelector(`[data-thread="${target.id}"]`)?.scrollIntoView({ block: 'nearest' }); if (openId && wide) open(target.id); }
      };
      switch (e.key) {
        case 'j': move(1); break;
        case 'k': move(-1); break;
        case 'Enter': case 'o': if (current) open(current.id); break;
        case 'u': if (openId) open(null); break;
        case 'r': if (openId) { e.preventDefault(); conversation.current?.reply(); } break;
        case 'n': if (openId) { e.preventDefault(); conversation.current?.note(); } break;
        case 'a': if (openId) conversation.current?.assign(); break;
        case 'e': if (openId) conversation.current?.close(); else if (current && canEdit) void bulk({ status: 'closed' }, 'Closed', [current.id]); break;
        case 's': if (openId) conversation.current?.snooze(); break;
        case 'U': if (openId) conversation.current?.unread(); break;
        case 'x': if (current) select(current.id, !selected.includes(current.id), false); break;
        case 'c': if (can('conversation.create')) { e.preventDefault(); setDialog('new'); } break;
        case '/': e.preventDefault(); setFinding(true); window.setTimeout(() => searchRef.current?.focus(), 0); break;
        case '?': setDialog('help'); break;
        default: return;
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  if (!allowed) return <Stopped kind="refused" title="You do not have access to the inbox" />;
  if (bootError) return <Stopped error={bootError} onRetry={() => void refresh()} />;

  const dropped = boot?.dropped ?? []; const manages = !can('setup.customize') && (boot?.queues ?? []).some((x) => x.manages); const counts = boot?.counts; const countOf = (v: Shown) => (!COUNTED.includes(v) ? 0 : v === 'drafts' ? drafts.data?.drafts.length ?? 0 : counts?.[v] ?? 0);
  /** One conversation in a window of its own, to write beside other work (COMM-047). */
  const solo = params.get('solo') === '1' && Boolean(openId);
  const showList = !solo && (!(phone || stacked) || !openId);
  const showConversation = Boolean(openId); const aside = wide && !solo && panel && showConversation; const rail = wide && !solo && roomy && !aside;

  const views = (
    <nav className="msg-views" aria-label="Inbox views">
      <ul className="l-list l-grid l-g2">
        {[...DAILY, ...(countOf(WHEN_ANY) || view === WHEN_ANY ? [WHEN_ANY] : []), ...(allViews || (REST.includes(view) && view !== WHEN_ANY) ? REST.filter((v) => v !== WHEN_ANY || !(countOf(WHEN_ANY) || view === WHEN_ANY)) : [])].map((v) => (
          <li key={v}><button type="button" className={`msg-view ${v === view ? 'msg-view-active' : ''}`} onClick={() => setView(v)} aria-current={v === view ? 'page' : undefined}>
            <span>{LABELS[v]}</span>{countOf(v) ? <Count n={countOf(v)} tone={v === 'mine' || v === 'unassigned' || v === 'mentions' || v === 'escalated' ? 'fresh' : undefined} /> : null}
          </button></li>
        ))}
        {(!REST.includes(view) || view === WHEN_ANY) && <li><button type="button" className="msg-view" aria-expanded={allViews} onClick={() => setAllViews(!allViews)}><span>{allViews ? 'Less' : 'More'}</span><Icon name={allViews ? 'up' : 'down'} size={12} /></button></li>}
      </ul>
      {(boot?.queues.length ?? 0) > 1 && (
        <>
          <Typography.Text type="secondary" className="msg-views-label">Team inboxes</Typography.Text>
          <ul className="l-list l-grid l-g2">{boot!.queues.filter((x) => x.active !== false).map((x) => (
            <li key={x.id}><button type="button" className={`msg-view ${queueId === x.id ? 'msg-view-active' : ''}`} onClick={() => { setQueueId(queueId === x.id ? undefined : x.id); setPage(1); if (view !== 'all') setView('all'); }}><span><InboxOutlined /> {x.name}</span>{counts?.queues[x.id] ? <Count n={counts.queues[x.id]!} /> : null}</button></li>
          ))}</ul>
        </>
      )}
      <div className="msg-views-foot">
        <Link to="/messages/templates">Templates</Link><Link to="/messages/broadcasts">Broadcasts</Link><Link to="/chat">Staff chat{boot?.chatUnread ? ` (${boot.chatUnread})` : ''}</Link>
        {manages && <Link to="/setup/messaging?tab=inboxes">Team inbox settings</Link>}
        <Button type="link" size="small" icon={<QuestionCircleOutlined />} onClick={() => setDialog('help')} className="msg-help-link">Keyboard shortcuts</Button>
      </div>
    </nav>
  );

  // The advanced form writes the same words a person can type, and each shows as a chip (COMM-088).
  const word = (key: string) => new RegExp(`(^|\\s)${key}:(\\S+)`).exec(q)?.[2] ?? '';
  const setWord = (key: string, value: string) => { const rest = q.split(/\s+/).filter((w) => w && !w.startsWith(`${key}:`)); setQ([...rest, ...(value ? [`${key}:${value}`] : [])].join(' ')); setPage(1); };
  const chips = q.split(/\s+/).filter((w) => /^(from|tag|is|assignee|channel|has|before|after):./.test(w));
  const filterMenu = (
    <div className="msg-filter-pop">
      <Checkbox checked={unreadOnly} onChange={(e) => { setUnreadOnly(e.target.checked); setPage(1); }}>Unread only</Checkbox>
      <Select allowClear placeholder="Any team inbox" value={queueId} onChange={(v) => { setQueueId(v); setPage(1); }} options={(boot?.queues ?? []).map((x) => ({ value: x.id, label: x.name }))} aria-label="Team inbox" />
      <Select allowClear showSearch={{ optionFilterProp: 'label' }} placeholder="Any tag" value={tag} onChange={(v) => { setTag(v); setPage(1); }} options={(boot?.tags ?? []).map((x) => ({ value: x, label: counts?.tags[x] ? `${x} (${counts.tags[x]} unread)` : x }))} aria-label="Tag" />
      <Select value={sort} onChange={setSort} options={SORTS} aria-label="Sort" />
      <Input value={word('from')} onChange={(e) => setWord('from', e.target.value.trim())} placeholder="Sender" aria-label="Sender" />
      <DateInput value={word('after') || undefined} onChange={(d) => setWord('after', d ?? '')} placeholder="On or after" aria-label="On or after" />
      <DateInput value={word('before') || undefined} onChange={(d) => setWord('before', d ?? '')} placeholder="Before" aria-label="Before" />
      <Checkbox checked={word('has') === 'attachment'} onChange={(e) => setWord('has', e.target.checked ? 'attachment' : '')}>Has a file</Checkbox>
      <Typography.Text type="secondary" className="l-tiny">Search operators: from:name, tag:housing, is:unread, assignee:me, channel:text, has:attachment, before:2026-12-01.</Typography.Text>
    </div>
  );
  const activeFilters = Number(unreadOnly) + Number(Boolean(queueId)) + Number(Boolean(tag)) + Number(sort !== 'newest');
  // A phone keeps one line above the list: the view, then search, filter and the dots. Boxes to select stand on the rows only while the person selects.
  const filterButton = <Popover trigger="click" placement="bottomRight" content={filterMenu} title="Filter and sort"><Button type={rail ? undefined : 'text'} icon={<Icon name="filter" />} className={activeFilters ? 'ls-on' : undefined} aria-label="Filter and sort">{activeFilters > 0 && <b>{activeFilters}</b>}</Button></Popover>;

  return (
    <div className={`msg-inbox ${picking || selected.length ? 'is-picking' : ''} ${wide && !solo ? 'msg-inbox-wide' : solo ? 'msg-inbox-solo' : ''} ${phone ? 'msg-inbox-phone' : ''} ${stacked ? 'msg-inbox-stacked' : ''} ${rail || !wide ? '' : 'msg-inbox-norail'} ${aside ? 'msg-inbox-aside' : ''}`}>
      {wide && !solo && <Head title="Messages" actions={can('conversation.create') && <><Button onClick={() => setDialog('discuss')}>Staff discussion</Button><Button icon={<PlusOutlined />} onClick={() => setDialog('new')}>New message</Button></>} />}
      {!(wide && !solo) && <h1 className="ss-sr-only">Messages</h1>}
      {rail && views}
      {showList && (
        <section className="msg-list-pane" aria-label="Conversations">
          <header className="msg-list-head">
            {dropped.map((d) => <div key={d.channel} className="msg-hint msg-hint-warn" role="alert"><Icon name="warning" /> <span>{d.name} lost its connection {fromNow(d.since)}. {can('setup.customize') ? <Link to="/setup/messaging?tab=connections">Reconnect</Link> : 'Ask an administrator to reconnect it.'}</span></div>)}
            {!rail && (
              <div className="msg-list-top l-mid l-flex l-g4">
                <Select<Shown> value={view} onChange={setView} className="msg-view-select" variant="borderless" popupMatchSelectWidth={false} aria-label="View" options={[...DAILY, ...REST.filter((v) => !DAILY.includes(v))].map((v) => ({ value: v, label: `${LABELS[v]}${countOf(v) ? ` (${countOf(v)})` : ''}` }))} />
                <span className="ss-toolbar-spacer" />
                {!finding && !q && <Button type="text" icon={<Icon name="search" />} aria-label="Search conversations" onClick={() => setFinding(true)} />}
                {filterButton}
                {!wide && can('conversation.create') && <NewButton words="New message" onClick={() => setDialog('new')} />}
                <Dropdown trigger={['click']} menu={{ items: [...(phone && canEdit ? [{ key: 'pick', label: picking ? 'Stop selecting' : 'Select conversations', onClick: () => { if (picking) setSelected([]); setPicking(!picking); } }] : []), { key: 'refresh', label: 'Refresh', onClick: () => void refresh() }, { type: 'divider' as const }, { key: '/messages/templates', label: <Link to="/messages/templates">Templates</Link> }, { key: '/messages/broadcasts', label: <Link to="/messages/broadcasts">Broadcasts</Link> }, { key: '/chat', label: <Link to="/chat">Staff chat</Link> }, ...(manages ? [{ key: 'manage', label: <Link to="/setup/messaging?tab=inboxes">Team inbox settings</Link> }] : [])] }}><Button type="text" icon={<Icon name="more" />} aria-label="More" /></Dropdown>
              </div>
            )}
            {(rail || finding || q) && <div className="msg-list-search l-flex l-g8">
              <Input ref={searchRef} autoFocus={!rail && finding} onBlur={() => { if (!q) setFinding(false); }} allowClear prefix={<SearchOutlined />} placeholder="Search conversations" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} aria-label="Search conversations" />
              {rail && filterButton}
              {rail && <Tooltip title="Refresh"><Button icon={<ReloadOutlined />} onClick={() => void refresh()} aria-label="Refresh" loading={list.isFetching && !list.isLoading} /></Tooltip>}
            </div>}
            {chips.length > 0 && <div className="msg-chips">{chips.map((c) => <Tag key={c} closable onClose={() => { setQ(q.split(/\s+/).filter((w) => w !== c).join(' ')); setPage(1); }}>{c.replace(':', ': ')}</Tag>)}</div>}
            {selected.length > 0 && canEdit && (
              <div className="msg-bulk" role="toolbar" aria-label="Actions for selected conversations">
                <Checkbox checked={selected.length === threads.length} indeterminate={selected.length < threads.length} onChange={(e) => { setEverything(false); setSelected(e.target.checked ? threads.map((t) => t.id) : []); }} aria-label="Select all" />
                <span className="msg-bulk-count">{everything ? list.data?.total : selected.length} selected</span>
                {!everything && selected.length === threads.length && (list.data?.total ?? 0) > threads.length && <Button size="small" type="link" onClick={() => setEverything(true)}>Select all {list.data!.total}</Button>}
                <Dropdown trigger={['click']} menu={{ items: [{ key: 'me', label: 'Me' }, { key: 'none', label: 'Unassigned' }, ...meta.people.filter((p) => p.status === 'active' && p.id !== meta.user.id).map((p) => ({ key: p.id, label: p.name }))], className: 'msg-menu-scroll', onClick: ({ key }) => void bulk({ assigneeId: key === 'me' ? meta.user.id : key === 'none' ? null : key }, 'Assigned') }}><Button size="small" icon={<UserSwitchOutlined />}>Assign</Button></Dropdown>
                <Button size="small" icon={<CheckOutlined />} onClick={() => void bulk({ status: 'closed' }, 'Closed')}>Close</Button>
                <Button size="small" icon={<ClockCircleOutlined />} onClick={() => setDialog('snooze')}>Snooze</Button>
                <Dropdown trigger={['click']} menu={{ items: [{ key: 'read', label: 'Mark as read' }, { key: 'unread', label: 'Mark as unread' }, { key: 'open', label: 'Reopen' }, { key: 'pending', label: 'Mark as waiting for reply' }, { type: 'divider' }, { key: 'urgent', label: 'Set priority: urgent' }, { key: 'normal', label: 'Set priority: normal' },
                  ...((boot?.queues.length ?? 0) > 1 ? [{ type: 'divider' as const }, { key: 'queue', label: 'Move to team inbox', children: boot!.queues.filter((x) => x.active !== false).map((x) => ({ key: `queue:${x.id}`, label: x.name })) }] : []),
                  { type: 'divider' }, view === 'spam' ? { key: 'spam:off', label: 'Not spam' } : { key: 'spam:on', label: 'Mark as spam' }, view === 'trash' ? { key: 'trash:off', label: 'Take out of the trash' } : { key: 'trash:on', label: 'Move to trash' },
                  ...(boot?.tags.length ? [{ type: 'divider' as const }, { key: 'tag', label: 'Add tag', children: boot.tags.slice(0, 20).map((x) => ({ key: `tag:${x}`, label: x })) }] : [])],
                  onClick: ({ key }) => { if (key === 'read' || key === 'unread') void bulk({ read: key === 'read' }, key === 'read' ? 'Marked as read' : 'Marked as unread'); else if (key === 'open' || key === 'pending') void bulk({ status: key }, 'Changed'); else if (key === 'urgent' || key === 'normal') void bulk({ priority: key }, 'Priority set'); else if (key.startsWith('queue:')) void bulk({ queueId: key.slice(6) }, 'Moved'); else if (key.startsWith('spam:')) void bulk({ spam: key === 'spam:on' }, key === 'spam:on' ? 'Moved to spam' : 'Moved to the inbox'); else if (key.startsWith('trash:')) void bulk({ trash: key === 'trash:on' }, key === 'trash:on' ? 'Moved to trash' : 'Moved to the inbox'); else if (key.startsWith('tag:')) void bulk({ addTags: [key.slice(4)] }, 'Tagged'); } }}><Button size="small">More</Button></Dropdown>
              </div>
            )}
          </header>
          <div className="msg-rows-scroll">
            {view === 'drafts' ? <DraftList rows={drafts.data?.drafts} beside={!phone && !stacked} error={drafts.error} onOpen={(d) => (d.thread_id ? open(d.thread_id) : setDraft(d))} />
              : list.isLoading ? <Skeleton active paragraph={{ rows: 8 }} className="msg-pad" />
              : list.error ? <Stopped error={list.error} onRetry={() => void list.refetch()} />
              : threads.length === 0 ? (phone || stacked ? <NoThreads found={Boolean(q || activeFilters)} view={view as View} /> : null)
              : <ul className="l-list">{threads.map((t, i) => <ThreadRow key={t.id} t={t} active={t.id === openId} cursor={i === cursor} selected={selected.includes(t.id)} selectable={canEdit} onOpen={() => { setCursor(i); open(t.id); }} onSelect={(checked, shift) => select(t.id, checked, shift)} />)}</ul>}
          </div>
          {view !== 'drafts' && (list.data?.total ?? 0) > 30 && <footer className="msg-list-foot"><Pagination simple size="small" current={page} pageSize={30} total={list.data?.total ?? 0} onChange={setPage} /></footer>}
        </section>
      )}
      {showConversation && boot ? <Conversation ref={conversation} key={openId} id={openId!} boot={boot} onBack={phone || !wide ? () => open(null) : undefined} onChanged={() => void list.refetch()} aside={aside} onAside={wide && !solo ? togglePanel : undefined} />
        : !phone && !stacked && <section className="msg-conversation msg-conversation-empty">{view === 'drafts' ? drafts.data && (drafts.data.drafts.length ? <Nothing title="Choose a draft to go on writing" sign="file" /> : <Nothing title="No drafts" sign="file" />) : list.data && !threads.length ? <NoThreads found={Boolean(q || activeFilters)} view={view as View} /> : list.data && <StartHere threads={threads} whole={list.data.total <= threads.length} onOpen={open} />}</section>}

      <DiscussDialog open={dialog === 'discuss'} onClose={() => setDialog(null)} onDone={(id) => { void refresh(); go({ c: id }); }} />
      <ComposeWindow open={dialog === 'new' || Boolean(draft)} draft={draft} onClose={() => { setDialog(null); setDraft(null); void drafts.refetch(); }} boot={boot} onSent={(id) => { void refresh(); go({ c: id, ...(view === 'drafts' ? { view: 'sent' } : {}) }); }} />
      <ShortcutsDialog open={dialog === 'help'} onClose={() => setDialog(null)} />
      <SnoozeDialog open={dialog === 'snooze'} onClose={() => setDialog(null)} onPick={(iso) => bulk({ snoozedUntil: iso }, 'Snoozed')} />
    </div>
  );
}
