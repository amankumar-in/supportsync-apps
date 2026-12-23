// The shared inbox: views on the left, conversations in the middle, the open conversation on the
// right. On a phone one pane shows at a time, with a back button.
import {
  CheckOutlined, ClockCircleOutlined, InboxOutlined, LockOutlined, PaperClipOutlined, PlusOutlined, QuestionCircleOutlined, ReloadOutlined, SearchOutlined, UserSwitchOutlined,
} from '@ant-design/icons';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Alert, App, Avatar, Button, Checkbox, Dropdown, Empty, Input, type InputRef, Pagination, Popover, Result, Select, Skeleton, Tag, Tooltip, Typography } from 'antd';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { api } from '../../lib/api';
import { initials } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { channelIcon, SlaTag } from './Bits';
import { Conversation, type ConversationHandle } from './Conversation';
import { ComposeWindow } from './ComposeWindow';
import { ShortcutsDialog, SnoozeDialog } from './Dialogs';
import { CHANNEL_LABELS, errorText, shortWhen, type Thread, useBootstrap, useRefreshMessaging, type View, VIEW_LABELS } from './data';
import { setPageTitle } from '../../lib/title';
import { Icon } from '../../ui/Icon';
import { Count, Head } from '../../ui/Page';
import { useSize } from '../../ui/size';
import '../../styles/messaging.css';

const VIEW_ORDER: View[] = ['mine', 'unassigned', 'team', 'all', 'waiting', 'snoozed', 'mentions', 'closed'];
const SORTS = [{ value: 'newest', label: 'Newest first' }, { value: 'oldest', label: 'Oldest first' }, { value: 'due', label: 'Reply due soonest' }, { value: 'waiting', label: 'Waiting longest' }];
const EMPTY_TEXT: Record<View, string> = {
  mine: 'No conversations assigned to you', unassigned: 'No unassigned conversations', team: 'No team inbox conversations', all: 'No conversations yet',
  waiting: 'No conversations waiting on a member', closed: 'No closed conversations', snoozed: 'No snoozed conversations', mentions: 'No mentions',
};

function ThreadRow({ t, active, cursor, selected, onOpen, onSelect, selectable }: { t: Thread; active: boolean; cursor: boolean; selected: boolean; onOpen: () => void; onSelect: (checked: boolean, shift: boolean) => void; selectable: boolean }) {
  const who = t.person_name ?? t.external_address ?? 'No contact';
  return (
    <li className={`msg-row ${active ? 'msg-row-active' : ''} ${cursor ? 'msg-row-cursor' : ''} ${t.unread ? 'msg-row-unread' : ''}`} data-thread={t.id}>
      {selectable && <Checkbox className="msg-row-check" checked={selected} onClick={(e) => e.stopPropagation()} onChange={(e) => onSelect(e.target.checked, (e.nativeEvent as MouseEvent).shiftKey)} aria-label={`Select ${t.subject}`} />}
      <button type="button" className="msg-row-button" onClick={onOpen} aria-current={active ? 'true' : undefined}>
        <span className="msg-row-top">
          <span className="msg-row-who">{t.unread ? <span className="msg-dot" aria-label="Unread" /> : null}{who}</span>
          <time className="msg-row-time" dateTime={t.last_message_at ?? t.created_at}>{shortWhen(t.last_message_at ?? t.created_at)}</time>
        </span>
        <span className="msg-row-subject">{t.subject}</span>
        <span className="msg-row-preview">{t.sensitive ? <><LockOutlined /> Sensitive</> : t.last_preview ?? 'No messages yet'}</span>
        <span className="msg-row-tags">
          {t.channel && <span className="msg-row-channel">{channelIcon(t.channel)} {CHANNEL_LABELS[t.channel] ?? ''}</span>}
          <SlaTag sla={t.sla} />
          {t.status === 'pending' ? <Tag color="gold" variant="filled">Waiting on member</Tag> : t.status === 'closed' ? <Tag variant="filled">Closed</Tag> : null}
          {t.snoozed ? <Tag icon={<ClockCircleOutlined />} variant="filled">Snoozed</Tag> : null}
          {t.priority === 'urgent' ? <Tag color="red" variant="filled">Urgent</Tag> : t.priority === 'high' ? <Tag color="orange" variant="filled">High</Tag> : null}
          {(t.tags ?? []).slice(0, 2).map((tag) => <Tag key={tag} variant="outlined">{tag}</Tag>)}
          {t.has_attachments ? <PaperClipOutlined aria-label="Has attachments" /> : null}
          <span className="msg-row-owner">{t.assignee_name ? <Tooltip title={`Assigned to ${t.assignee_name}`}><Avatar size={20} className="msg-owner-avatar">{initials(t.assignee_name)}</Avatar></Tooltip> : <span className="msg-quiet">{t.queue_name ?? 'Unassigned'}</span>}</span>
        </span>
      </button>
    </li>
  );
}

export function InboxPage() {
  const { message } = App.useApp();
  const { meta, can } = useMeta();
  // The list and the open conversation stand side by side from a flat tablet up; an upright tablet and a phone show one at a time.
  const size = useSize(); const wide = size === 'web'; const phone = size === 'phone' || size === 'upright';
  const [params, setParams] = useSearchParams();
  const view = (VIEW_ORDER.includes(params.get('view') as View) ? params.get('view') : 'mine') as View;
  const openId = params.get('c');
  const [q, setQ] = useState(params.get('q') ?? '');
  const [sort, setSort] = useState('newest');
  const [page, setPage] = useState(1);
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [queueId, setQueueId] = useState<string | undefined>();
  const [tag, setTag] = useState<string | undefined>();
  const [selected, setSelected] = useState<string[]>([]);
  const [cursor, setCursor] = useState(0);
  const [dialog, setDialog] = useState<null | 'new' | 'help' | 'snooze'>(null);
  const searchRef = useRef<InputRef>(null);
  const conversation = useRef<ConversationHandle>(null);
  const lastClicked = useRef<string | null>(null);
  const allowed = can('conversation.view');
  const canEdit = can('conversation.edit');
  const { data: boot, error: bootError } = useBootstrap(allowed);
  const refresh = useRefreshMessaging();
  const query = { view, q: q || undefined, sort, page, pageSize: 30, unread: unreadOnly || undefined, queueId, tag };
  const list = useQuery({ queryKey: ['messaging', 'threads', query], queryFn: () => api<{ threads: Thread[]; total: number }>('/api/messaging/threads/query', { json: query }), placeholderData: keepPreviousData, refetchInterval: 20_000, enabled: allowed });
  const threads = useMemo(() => list.data?.threads ?? [], [list.data]);

  const go = useCallback((next: Record<string, string | null>) => {
    const p = new URLSearchParams(params);
    for (const [k, v] of Object.entries(next)) { if (v === null) p.delete(k); else p.set(k, v); }
    setParams(p, { replace: false });
  }, [params, setParams]);
  const setView = (v: View) => { setPage(1); setSelected([]); setCursor(0); go({ view: v, ...(phone || !wide ? { c: null } : {}) }); };
  const open = (id: string | null) => go({ c: id });

  useEffect(() => { setPageTitle(`${boot?.counts.unread ? `(${boot.counts.unread}) ` : ''}Inbox`); }, [boot?.counts.unread]);
  useEffect(() => { setSelected((s) => s.filter((id) => threads.some((t) => t.id === id))); if (cursor >= threads.length) setCursor(Math.max(0, threads.length - 1)); }, [threads]); // eslint-disable-line react-hooks/exhaustive-deps

  const bulk = async (patch: Record<string, unknown>, done: string, ids = selected) => {
    if (!ids.length) return;
    try {
      const r = await api<{ changed: number; failed: Array<{ id: string; message: string }> }>('/api/messaging/threads/bulk', { json: { ids, patch } });
      if (r.failed.length) message.warning(`${r.changed} changed. ${r.failed.length} could not be changed: ${r.failed[0]!.message}`); else message.success(`${done} (${r.changed})`);
      setSelected([]); void refresh();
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
    lastClicked.current = id;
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
        case '/': e.preventDefault(); searchRef.current?.focus(); break;
        case '?': setDialog('help'); break;
        default: return;
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  if (!allowed) return <Result status="403" title="You don’t have access to the inbox" subTitle="Ask your administrator for access." extra={<Link to="/"><Button type="primary">Home</Button></Link>} />;
  if (bootError) return <Result status="warning" title="Could not load the inbox" subTitle={errorText(bootError)} extra={<Button onClick={() => void refresh()}>Retry</Button>} />;

  const counts = boot?.counts;
  const showList = !phone || !openId;
  const showConversation = Boolean(openId);
  const offline = (boot?.connections ?? []).filter((c) => !c.connected);

  const views = (
    <nav className="msg-views" aria-label="Inbox views">
      <ul className="msg-view-list">
        {VIEW_ORDER.map((v) => (
          <li key={v}><button type="button" className={`msg-view ${v === view ? 'msg-view-active' : ''}`} onClick={() => setView(v)} aria-current={v === view ? 'page' : undefined}>
            <span>{VIEW_LABELS[v]}</span>{counts && counts[v] > 0 && v !== 'closed' && v !== 'all' ? <Count n={counts[v]} tone={v === 'mine' || v === 'unassigned' || v === 'mentions' ? 'fresh' : undefined} /> : null}
          </button></li>
        ))}
      </ul>
      {(boot?.queues.length ?? 0) > 1 && (
        <>
          <Typography.Text type="secondary" className="msg-views-label">Team inboxes</Typography.Text>
          <ul className="msg-view-list">{boot!.queues.filter((x) => x.active !== false).map((x) => (
            <li key={x.id}><button type="button" className={`msg-view ${queueId === x.id ? 'msg-view-active' : ''}`} onClick={() => { setQueueId(queueId === x.id ? undefined : x.id); setPage(1); if (view !== 'all') setView('all'); }}><span><InboxOutlined /> {x.name}</span></button></li>
          ))}</ul>
        </>
      )}
      <div className="msg-views-foot">
        <Link to="/messages/templates">Templates</Link><Link to="/messages/broadcasts">Broadcasts</Link><Link to="/chat">Staff chat{boot?.chatUnread ? ` (${boot.chatUnread})` : ''}</Link>
        <Button type="link" size="small" icon={<QuestionCircleOutlined />} onClick={() => setDialog('help')} className="msg-help-link">Keyboard shortcuts</Button>
      </div>
    </nav>
  );

  const filterMenu = (
    <div className="msg-filter-pop">
      <Checkbox checked={unreadOnly} onChange={(e) => { setUnreadOnly(e.target.checked); setPage(1); }}>Unread only</Checkbox>
      <Select allowClear placeholder="Any team inbox" value={queueId} onChange={(v) => { setQueueId(v); setPage(1); }} options={(boot?.queues ?? []).map((x) => ({ value: x.id, label: x.name }))} aria-label="Team inbox" />
      <Select allowClear showSearch={{ optionFilterProp: 'label' }} placeholder="Any tag" value={tag} onChange={(v) => { setTag(v); setPage(1); }} options={(boot?.tags ?? []).map((x) => ({ value: x, label: x }))} aria-label="Tag" />
      <Select value={sort} onChange={setSort} options={SORTS} aria-label="Sort" />
      <Typography.Text type="secondary" className="msg-filter-tip">Search operators: from:name, tag:housing, is:unread, assignee:me, channel:text, has:attachment, before:2026-12-01.</Typography.Text>
    </div>
  );
  const activeFilters = Number(unreadOnly) + Number(Boolean(queueId)) + Number(Boolean(tag)) + Number(sort !== 'newest');

  return (
    <div className={`msg-inbox ${wide ? 'msg-inbox-wide' : ''} ${phone ? 'msg-inbox-phone' : ''}`}>
      {wide && <Head title="Messages" about={counts?.unread ? `${counts.unread} unread` : undefined} actions={can('conversation.create') && <Button type="primary" icon={<PlusOutlined />} onClick={() => setDialog('new')}>New message</Button>} />}
      {wide && views}
      {showList && (
        <section className="msg-list-pane" aria-label="Conversations">
          <header className="msg-list-head">
            {!wide && (
              <div className="msg-list-top">
                <Select<View> value={view} onChange={setView} className="msg-view-select" aria-label="View" options={VIEW_ORDER.map((v) => ({ value: v, label: `${VIEW_LABELS[v]}${counts && counts[v] > 0 && v !== 'closed' && v !== 'all' ? ` (${counts[v]})` : ''}` }))} />
                {can('conversation.create') && <Button type="primary" icon={<PlusOutlined />} onClick={() => setDialog('new')}>{phone ? 'New' : 'New message'}</Button>}
                <Dropdown trigger={['click']} menu={{ items: [{ key: '/messages/templates', label: <Link to="/messages/templates">Templates</Link> }, { key: '/messages/broadcasts', label: <Link to="/messages/broadcasts">Broadcasts</Link> }, { key: '/chat', label: <Link to="/chat">Staff chat</Link> }] }}><Button aria-label="More">More</Button></Dropdown>
              </div>
            )}
            <div className="msg-list-search">
              <Input ref={searchRef} allowClear prefix={<SearchOutlined />} placeholder="Search conversations" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} aria-label="Search conversations" />
              <Popover trigger="click" placement="bottomRight" content={filterMenu} title="Filter and sort"><Button icon={<Icon name="filter" />} className={activeFilters ? 'ls-on' : undefined} aria-label="Filter and sort">{activeFilters > 0 && <b>{activeFilters}</b>}</Button></Popover>
              <Tooltip title="Refresh"><Button icon={<ReloadOutlined />} onClick={() => void refresh()} aria-label="Refresh" loading={list.isFetching && !list.isLoading} /></Tooltip>
            </div>
            {selected.length > 0 && canEdit && (
              <div className="msg-bulk" role="toolbar" aria-label="Actions for selected conversations">
                <Checkbox checked={selected.length === threads.length} indeterminate={selected.length < threads.length} onChange={(e) => setSelected(e.target.checked ? threads.map((t) => t.id) : [])} aria-label="Select all" />
                <span className="msg-bulk-count">{selected.length} selected</span>
                <Dropdown trigger={['click']} menu={{ items: [{ key: 'me', label: 'Me' }, { key: 'none', label: 'Unassigned' }, ...meta.people.filter((p) => p.status === 'active' && p.id !== meta.user.id).map((p) => ({ key: p.id, label: p.name }))], className: 'msg-menu-scroll', onClick: ({ key }) => void bulk({ assigneeId: key === 'me' ? meta.user.id : key === 'none' ? null : key }, 'Assigned') }}><Button size="small" icon={<UserSwitchOutlined />}>Assign</Button></Dropdown>
                <Button size="small" icon={<CheckOutlined />} onClick={() => void bulk({ status: 'closed' }, 'Closed')}>Close</Button>
                <Button size="small" icon={<ClockCircleOutlined />} onClick={() => setDialog('snooze')}>Snooze</Button>
                <Dropdown trigger={['click']} menu={{ items: [{ key: 'read', label: 'Mark as read' }, { key: 'unread', label: 'Mark as unread' }, { key: 'open', label: 'Reopen' }, { key: 'pending', label: 'Mark as waiting on member' }, { type: 'divider' }, { key: 'urgent', label: 'Set priority: urgent' }, { key: 'normal', label: 'Set priority: normal' },
                  ...(boot?.tags.length ? [{ type: 'divider' as const }, { key: 'tag', label: 'Add tag', children: boot.tags.slice(0, 20).map((x) => ({ key: `tag:${x}`, label: x })) }] : [])],
                  onClick: ({ key }) => { if (key === 'read' || key === 'unread') void bulk({ read: key === 'read' }, key === 'read' ? 'Marked as read' : 'Marked as unread'); else if (key === 'open' || key === 'pending') void bulk({ status: key }, 'Changed'); else if (key === 'urgent' || key === 'normal') void bulk({ priority: key }, 'Priority set'); else if (key.startsWith('tag:')) void bulk({ addTags: [key.slice(4)] }, 'Tagged'); } }}><Button size="small">More</Button></Dropdown>
              </div>
            )}
          </header>
          {offline.length > 0 && <Alert type="warning" banner showIcon className="msg-offline" title={offline.length === 2 ? 'Texting and email are not connected' : offline[0]!.channel === 'sms' ? 'Texting is not connected' : 'Email is not connected'} action={can('setup.integrations') ? <Link to="/setup/messaging">Set up</Link> : undefined} />}
          <div className="msg-rows-scroll">
            {list.isLoading ? <Skeleton active paragraph={{ rows: 8 }} className="msg-pad" />
              : list.error ? <Result status="warning" title="Could not load conversations" subTitle={errorText(list.error)} extra={<Button onClick={() => void list.refetch()}>Retry</Button>} />
              : threads.length === 0 ? <Empty className="msg-pad" image={Empty.PRESENTED_IMAGE_SIMPLE} description={q || activeFilters ? 'No conversations' : EMPTY_TEXT[view]} />
              : <ul className="msg-rows">{threads.map((t, i) => <ThreadRow key={t.id} t={t} active={t.id === openId} cursor={i === cursor} selected={selected.includes(t.id)} selectable={canEdit} onOpen={() => { setCursor(i); open(t.id); }} onSelect={(checked, shift) => select(t.id, checked, shift)} />)}</ul>}
          </div>
          {(list.data?.total ?? 0) > 30 && <footer className="msg-list-foot"><Pagination simple size="small" current={page} pageSize={30} total={list.data?.total ?? 0} onChange={setPage} /></footer>}
        </section>
      )}
      {showConversation && boot ? <Conversation ref={conversation} key={openId} id={openId!} boot={boot} onBack={phone || !wide ? () => open(null) : undefined} onChanged={() => void list.refetch()} />
        : !phone && <section className="msg-conversation msg-conversation-empty"><Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No conversation selected" /></section>}

      <ComposeWindow open={dialog === 'new'} onClose={() => setDialog(null)} boot={boot} onSent={(id) => { void refresh(); open(id); }} />
      <ShortcutsDialog open={dialog === 'help'} onClose={() => setDialog(null)} />
      <SnoozeDialog open={dialog === 'snooze'} onClose={() => setDialog(null)} onPick={(iso) => bulk({ snoozedUntil: iso }, 'Snoozed')} />
    </div>
  );
}
