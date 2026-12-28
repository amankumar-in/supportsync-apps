// Staff chat: channels and direct messages on the left, the conversation on the right, a thread panel for replies. A member is named by a link
// to the record, which shows the name only to people who may open it. Precedent: Microsoft Teams chats and channels (without calls and meetings).
import { useStickToEnd } from '../../lib/stick-to-end';
import { Stopped } from '../../platform/Stopped';
import { Presence } from '../../platform/Presence';
import { ArrowLeftOutlined, BellOutlined, CommentOutlined, DeleteOutlined, EditOutlined, IdcardOutlined, LockOutlined, MoreOutlined, NumberOutlined, PaperClipOutlined, PlusOutlined, SearchOutlined, SendOutlined, SmileOutlined, TeamOutlined, UserAddOutlined } from '@ant-design/icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Badge, Button, Drawer, Dropdown, Form, Grid, Input, List, Mentions, Modal, Popover, Result, Select, Skeleton, Space, Switch, Tag, Tooltip, Typography, Upload } from 'antd';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { api } from '../../lib/api';
import { count, zoned } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { LookupInput, UserInput } from '../../platform/FieldInput';
import { Drop } from '../../ui/Drop';
import { Face } from '../../ui/Face';
import { Icon } from '../../ui/Icon';
import { Nothing } from '../../ui/Page';
import { Attachments } from './Bits';
import { type Attachment, dayLabel, encodeMentions, errorText, fileSize, fullWhen, mentionParts, uploadFile } from './data';
import { announce } from '../../lib/announce';
import { setPageTitle } from '../../lib/title';
import '../../styles/messaging.css';

interface Channel { id: string; kind: 'channel' | 'dm'; name: string | null; topic: string | null; team_id: string | null; program_id: string | null; is_private: boolean; archived_at: string | null; created_by: string | null; joined: boolean; muted: boolean; unread: number; mentions: number; members: string[]; gone: string[] }
interface ChatMessage { id: string; channel_id: string; parent_id: string | null; user_id: string; body: string; attachments: Attachment[]; reactions: Record<string, string[]>; reply_count: number; edited_at: string | null; deleted_at: string | null; created_at: string }
/** The names of the linked members, for this reader; null where they may not open the record. */
type Records = Record<string, string | null>;
interface Page { messages: ChatMessage[]; more: boolean; newer: boolean; seen: Array<{ user_id: string; last_read_at: string | null }>; records: Records }
const EMOJI = ['👍', '✅', '🙏', '❤️', '😂', '👀', '🎉', '❓'];
const RECORD = /\[\[member:([0-9a-f-]{36})\]\]/g;
const isGeneral = (c: Channel) => c.kind === 'channel' && c.name === 'general' && !c.is_private;
/** What was typed and not sent stays with its conversation while the app is open. */
const drafts = new Map<string, { body: string; files: Attachment[]; linked: Array<{ id: string; name: string }> }>();

/** Message text: mentions stand out, and a linked member reads as the name for whoever may open the record. */
function ChatText({ text, records }: { text: string; records: Records }) {
  return (
    <span className="msg-body-text l-any l-pre">
      {mentionParts(text).map((part, i) => {
        if (part.mention) return <span key={i} className="msg-mention">{part.text}</span>;
        const pieces = part.text.split(RECORD);
        return <span key={i}>{pieces.map((piece, j) => (j % 2 === 0 ? piece : records[piece] ? <Link key={j} className="l-nowrap" to={`/o/member/${piece}`}><IdcardOutlined /> {records[piece]}</Link> : <span key={j} className="l-nowrap msg-quiet"><LockOutlined /> a member record you cannot open</span>))}</span>;
      })}
    </span>
  );
}

function usePeople() {
  const { meta } = useMeta();
  return useMemo(() => [...meta.people.filter((p) => p.status === 'active' && !p.outside_auditor), { id: 'everyone', name: 'everyone', status: 'active' }], [meta.people]) as typeof meta.people;
}

function useChannels() {
  return useQuery({ queryKey: ['chat', 'channels'], queryFn: () => api<{ channels: Channel[]; me: string; present: string[] }>('/api/chat/channels'), refetchInterval: 10_000 });
}

function Writer({ channelId, parentId, placeholder, onPosted }: { channelId: string; parentId?: string | null; placeholder: string; onPosted: () => void }) {
  const { message, notification } = App.useApp();
  const { can } = useMeta();
  const people = usePeople();
  const key = `${channelId}:${parentId ?? ''}`;
  const [body, setBody] = useState(() => drafts.get(key)?.body ?? '');
  const [files, setFiles] = useState<Attachment[]>(() => drafts.get(key)?.files ?? []);
  const [linked, setLinked] = useState<Array<{ id: string; name: string }>>(() => drafts.get(key)?.linked ?? []);
  const [linking, setLinking] = useState(false);
  const pickedName = useRef('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (body || files.length || linked.length) drafts.set(key, { body, files, linked }); else drafts.delete(key); }, [key, body, files, linked]);
  const empty = !body.trim() && !files.length && !linked.length;
  const add = (file: File) => void uploadFile(file, 'chat', channelId).then((a) => setFiles((f) => [...f, a])).catch((e) => message.error(errorText(e)));
  const send = async () => {
    if (empty || busy) return;
    setBusy(true); announce('Sending');
    try {
      const text = [encodeMentions(body.trim(), people), ...linked.map((r) => `[[member:${r.id}]]`)].filter(Boolean).join(' ');
      const r = await api<{ warning: string | null }>(`/api/chat/channels/${channelId}/messages`, { json: { body: text, parentId: parentId ?? null, attachments: files } });
      if (r.warning) notification.warning({ title: 'Check what you posted', description: r.warning, duration: 10 });
      setBody(''); setFiles([]); setLinked([]); announce('Sent'); onPosted();
    } catch (e) { message.error(errorText(e, 'Could not send.')); } finally { setBusy(false); }
  };
  return (
    // A file dragged in or a picture pasted is attached, as in any chat.
    <div className="chat-writer" onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) e.preventDefault(); }} onDrop={(e) => { if (e.dataTransfer.files.length) { e.preventDefault(); [...e.dataTransfer.files].forEach(add); } }} onPaste={(e) => { if (e.clipboardData.files.length) { e.preventDefault(); [...e.clipboardData.files].forEach(add); } }}>
      <div className="msg-box">
      <Mentions value={body} onChange={setBody} autoSize={{ minRows: 2, maxRows: 8 }} placeholder={placeholder} aria-label={placeholder} options={people.map((p) => ({ value: p.name, label: p.name }))}
        onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && !document.querySelector('.ant-mentions-dropdown:not(.ant-mentions-dropdown-hidden)')) { e.preventDefault(); void send(); } }} />
      {(files.length > 0 || linked.length > 0) && <div className="l-flex l-wrap l-g4">
        {linked.map((r) => <Tag key={r.id} closable onClose={() => setLinked((x) => x.filter((y) => y.id !== r.id))} icon={<IdcardOutlined />}>{r.name}</Tag>)}
        {files.map((f) => <Tag key={f.id} closable onClose={() => setFiles((x) => x.filter((y) => y.id !== f.id))} icon={<PaperClipOutlined />}>{f.name} {fileSize(f.size)}</Tag>)}
      </div>}
      <div className="chat-writer-foot l-mid l-flex l-g8">
        <Upload showUploadList={false} multiple beforeUpload={(file) => { add(file); return false; }}><Button type="text" icon={<PaperClipOutlined />}>Attach</Button></Upload>
        {can('member.view') && <Button type="text" icon={<IdcardOutlined />} onClick={() => setLinking(true)}>Member</Button>}
        {parentId ? <span className="chat-writer-tip l-push" /> : <span className="msg-quiet chat-writer-tip l-push">Enter to send, Shift + Enter for a new line</span>}
        <Button type="primary" icon={<SendOutlined />} loading={busy} onClick={() => void send()} disabled={empty}>Send</Button>
      </div>
      </div>
      <Modal title="Link a member" open={linking} onCancel={() => setLinking(false)} footer={null} destroyOnHidden>
        <LookupInput object="member" placeholder="Search by name" onPick={(name) => { pickedName.current = name ?? ''; }} onChange={(v) => { const id = v as string | null; if (id) { setLinked((x) => (x.some((y) => y.id === id) ? x : [...x, { id, name: pickedName.current }])); setLinking(false); } }} />
        <Typography.Paragraph type="secondary" className="ss-gap-top">Only people who may open this member’s record see the name.</Typography.Paragraph>
      </Modal>
    </div>
  );
}

function MessageRow({ m, me, records, readOnly, found, onChanged, onThread, inThread }: { m: ChatMessage; me: string; records: Records; readOnly: boolean; found: boolean; onChanged: () => void; onThread?: (m: ChatMessage) => void; inThread?: boolean }) {
  const { message } = App.useApp();
  const { personName } = useMeta();
  const people = usePeople();
  const [editing, setEditing] = useState<string | null>(null);
  const [acting, setActing] = useState(false);
  const phone = !Grid.useBreakpoint().md;
  const row = useRef<HTMLLIElement>(null);
  useEffect(() => { if (found) row.current?.scrollIntoView({ block: 'center' }); }, [found]);
  const patch = async (body: Record<string, unknown>) => { try { await api(`/api/chat/messages/${m.id}`, { method: 'PATCH', json: body }); onChanged(); return true; } catch (e) { message.error(errorText(e)); return false; } };
  const remove = async () => {
    if (!(await patch({ delete: true }))) return;
    const key = `deleted-${m.id}`;
    message.open({ key, type: 'success', duration: 8, content: <span>Message deleted <Button type="link" size="small" onClick={() => { message.destroy(key); void patch({ restore: true }); }}>Undo</Button></span> });
  };
  const startEdit = () => setEditing(m.body.replace(RECORD, '').replace(/@\[([^\]]+)\]\([^)]+\)/g, '@$1').trim());
  // Linked members keep their place after the words: they are not typed over.
  const save = () => { const links = [...m.body.matchAll(RECORD)].map((x) => x[0]); void patch({ body: [encodeMentions((editing ?? '').trim(), people), ...links].filter(Boolean).join(' ') }); setEditing(null); };
  const name = personName(m.user_id);
  if (m.deleted_at) return <li ref={row} className="chat-message chat-message-deleted"><span className="msg-quiet">Message deleted</span></li>;
  return (
    <li ref={row} className={`chat-message ${found ? 'chat-message-found' : ''}`}>
      <Face name={name} />
      <div className="l-grow l-min0">
        <div className="chat-message-head"><strong>{name}</strong><time dateTime={m.created_at} title={fullWhen(m.created_at)}>{zoned(m.created_at).format('h:mm A')}</time>{m.edited_at ? <span className="msg-quiet">(edited)</span> : null}</div>
        {editing !== null
          ? <Space.Compact className="ss-full"><Input value={editing} onChange={(e) => setEditing(e.target.value)} onPressEnter={save} aria-label="Edit message" autoFocus /><Button type="primary" onClick={save}>Save</Button><Button onClick={() => setEditing(null)}>Cancel</Button></Space.Compact>
          : <div className="chat-message-body"><ChatText text={m.body} records={records} /><Attachments items={m.attachments} /></div>}
        <div className="chat-reactions">
          {Object.entries(m.reactions ?? {}).map(([emoji, users]) => (
            <Tooltip key={emoji} title={users.map((u) => personName(u)).join(', ')}><button type="button" disabled={readOnly} className={`chat-reaction ${users.includes(me) ? 'chat-reaction-mine' : ''}`} onClick={() => void patch({ react: emoji })} aria-label={`${emoji} ${users.length}`}>{emoji} {users.length}</button></Tooltip>
          ))}
          {!inThread && m.reply_count > 0 && <Button size="small" type="link" icon={<CommentOutlined />} onClick={() => onThread?.(m)}>{m.reply_count} {m.reply_count === 1 ? 'reply' : 'replies'}</Button>}
        </div>
      </div>
      {!readOnly && phone && <Drop title="Message" open={acting} onOpen={setActing} content={<div className="chat-action-menu">
        <Space size={2} wrap>{EMOJI.map((e) => <Button key={e} type="text" size="large" onClick={() => { setActing(false); void patch({ react: e }); }} aria-label={`React with ${e}`}>{e}</Button>)}</Space>
        {!inThread && <Button block size="large" type="text" icon={<CommentOutlined />} onClick={() => { setActing(false); onThread?.(m); }}>Reply in thread</Button>}
        {m.user_id === me && <Button block size="large" type="text" icon={<EditOutlined />} onClick={() => { setActing(false); startEdit(); }}>Edit</Button>}
        {m.user_id === me && <Button block size="large" type="text" danger icon={<DeleteOutlined />} onClick={() => { setActing(false); void remove(); }}>Delete</Button>}
      </div>}><Button type="text" className="chat-message-more" icon={<MoreOutlined />} aria-label="Message actions" /></Drop>}
      {!readOnly && !phone && <Space size={0} className="chat-message-actions">
        <Popover trigger="click" content={<Space size={2} wrap>{EMOJI.map((e) => <Button key={e} type="text" onClick={() => void patch({ react: e })} aria-label={`React with ${e}`}>{e}</Button>)}</Space>}><Button size="small" type="text" icon={<SmileOutlined />} aria-label="Add reaction" /></Popover>
        {!inThread && <Tooltip title="Reply in thread"><Button size="small" type="text" icon={<CommentOutlined />} onClick={() => onThread?.(m)} aria-label="Reply in thread" /></Tooltip>}
        {m.user_id === me && <Button size="small" type="text" icon={<EditOutlined />} onClick={startEdit} aria-label="Edit" />}
        {m.user_id === me && <Button size="small" type="text" icon={<DeleteOutlined />} onClick={() => void remove()} aria-label="Delete" />}
      </Space>}
    </li>
  );
}

function Stream({ channel, parentId, around, me, onThread, onLatest }: { channel: Channel; parentId?: string; around?: string | null; me: string; onThread?: (m: ChatMessage) => void; onLatest?: () => void }) {
  const client = useQueryClient();
  const { message } = App.useApp();
  const { personName } = useMeta();
  const scroller = useRef<HTMLDivElement>(null);
  const channelId = channel.id;
  const address = `/api/chat/channels/${channelId}/messages?limit=60${parentId ? `&parentId=${parentId}` : ''}`;
  const { data, isLoading, error, refetch } = useQuery({ queryKey: ['chat', 'messages', channelId, parentId ?? null, around ?? null], queryFn: () => api<Page>(`${address}${around ? `&around=${around}` : ''}`), refetchInterval: 4000 });
  // Earlier pages are read once, when asked for, and stand above the live one.
  const [earlier, setEarlier] = useState<{ messages: ChatMessage[]; records: Records; more: boolean } | null>(null);
  const [loading, setLoading] = useState(false);
  const messages = useMemo(() => { const now = data?.messages ?? []; const ids = new Set(now.map((m) => m.id)); return [...(earlier?.messages.filter((m) => !ids.has(m.id)) ?? []), ...now]; }, [data, earlier]);
  const records = { ...earlier?.records, ...data?.records };
  const more = earlier ? earlier.more : data?.more;
  const lastId = messages[messages.length - 1]?.id;
  const loadEarlier = async () => {
    setLoading(true);
    try { const page = await api<Page>(`${address}&before=${encodeURIComponent(messages[0]!.created_at)}`); setEarlier((e) => ({ messages: [...page.messages, ...(e?.messages ?? messages)], records: { ...e?.records, ...page.records }, more: page.more })); }
    catch (e) { message.error(errorText(e)); } finally { setLoading(false); }
  };
  // New messages scroll into view, unless the person has scrolled up to read; their own message always does.
  const atEnd = useRef(true);
  const mine = messages[messages.length - 1]?.user_id === me;
  useEffect(() => { if (!around && (atEnd.current || mine)) scroller.current?.scrollTo({ top: scroller.current.scrollHeight }); }, [lastId, channelId, around, mine]);
  useStickToEnd(scroller, channelId, messages.length, Boolean(around));
  // Read once it is in front of the person, replies too: the channel keeps counting while anything is new.
  const unread = channel.unread + channel.mentions;
  useEffect(() => { if (lastId && !parentId && document.visibilityState === 'visible') void api(`/api/chat/channels/${channelId}/read`, { json: {} }).then(() => { if (unread) void client.invalidateQueries({ queryKey: ['chat', 'channels'] }); }).catch(() => undefined); }, [lastId, unread, channelId, parentId, client]);
  const days = useMemo(() => {
    const out: Array<{ day: string; items: ChatMessage[] }> = [];
    for (const m of messages) { const d = zoned(m.created_at).format('YYYY-MM-DD'); if (out[out.length - 1]?.day !== d) out.push({ day: d, items: [] }); out[out.length - 1]!.items.push(m); }
    return out;
  }, [messages]);
  const last = messages[messages.length - 1];
  const readBy = last && last.user_id === me ? (data?.seen ?? []).filter((s) => s.last_read_at && s.last_read_at >= last.created_at).map((s) => personName(s.user_id)) : [];
  const readOnly = Boolean(channel.archived_at);
  const nobody = channel.kind === 'dm' && channel.members.every((u) => u === me) && channel.gone.length > 0;
  return (
    <>
      <div className="chat-scroll" ref={scroller} tabIndex={0} aria-label="Messages" onScroll={(e) => { const el = e.currentTarget; atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80; }}>
        {isLoading ? <Skeleton active className="msg-pad" /> : error ? <Stopped error={error} /> : messages.length === 0 ? <Nothing title="No messages yet" sign="chat" /> : (
          <>
            {more && <div className="chat-more"><Button type="link" loading={loading} onClick={() => void loadEarlier()}>Show earlier messages</Button></div>}
            <ol className="chat-list" aria-live="polite" aria-relevant="additions">{days.map((g) => <li key={g.day}><div className="msg-day-label"><span>{dayLabel(g.day)}</span></div><ol className="chat-list">{g.items.map((m) => <MessageRow key={m.id} m={m} me={me} records={records} readOnly={readOnly} found={m.id === around} onChanged={() => { setEarlier(null); void refetch(); }} onThread={onThread} inThread={Boolean(parentId)} />)}</ol></li>)}</ol>
            {readBy.length > 0 && <div className="chat-seen msg-quiet">Seen{channel.members.length > 2 ? ` by ${readBy.join(', ')}` : ''}</div>}
            {data?.newer && <div className="chat-more"><Button onClick={onLatest}>Go to the latest messages</Button></div>}
          </>
        )}
      </div>
      {readOnly ? <Alert banner showIcon type="info" title="This channel is archived. Its messages stay here to read." />
        : nobody ? <Alert banner showIcon type="info" title="This person no longer works here." />
          : <Writer channelId={channelId} parentId={parentId} placeholder={parentId ? 'Reply' : 'Message (@ to mention)'} onPosted={() => { if (around) onLatest?.(); void refetch(); void client.invalidateQueries({ queryKey: ['chat', 'messages', channelId] }); }} />}
    </>
  );
}

export function ChatPage() {
  const { can } = useMeta();
  return can('feature.chat') ? <StaffChat /> : <Stopped kind="refused" />;
}

function StaffChat() {
  const { message, modal } = App.useApp();
  const { meta, personName, can } = useMeta();
  const screens = Grid.useBreakpoint();
  const phone = !screens.md;
  const [params, setParams] = useSearchParams();
  const channels = useChannels();
  const client = useQueryClient();
  const [thread, setThread] = useState<ChatMessage | null>(null);
  const [dialog, setDialog] = useState<null | 'channel' | 'dm' | 'search' | 'members' | 'archived' | 'name'>(null);
  const [form] = Form.useForm();
  const [dmUsers, setDmUsers] = useState<string[]>([]);
  const [term, setTerm] = useState('');
  const [groupName, setGroupName] = useState('');
  const [addUser, setAddUser] = useState<string | undefined>();
  const search = useQuery({ queryKey: ['chat', 'search', term], enabled: dialog === 'search' && term.length > 1, queryFn: () => api<{ results: Array<{ id: string; channel_id: string; parent_id: string | null; user_id: string; body: string; created_at: string; kind: string; name: string | null }>; records: Records }>(`/api/chat/search?q=${encodeURIComponent(term)}`) });
  const archived = useQuery({ queryKey: ['chat', 'archived'], queryFn: () => api<{ channels: Channel[] }>('/api/chat/channels?archived=true') });
  const all = useMemo(() => channels.data?.channels ?? [], [channels.data]);
  const old = archived.data?.channels ?? [];
  const me = channels.data?.me ?? meta.user.id;
  const openId = params.get('c') ?? (phone ? null : all.find((c) => c.joined)?.id ?? null);
  const current = all.find((c) => c.id === openId) ?? old.find((c) => c.id === openId) ?? null;
  const around = params.get('m');
  const open = (id: string | null, messageId?: string) => { setThread(null); const p = new URLSearchParams(params); if (id) p.set('c', id); else p.delete('c'); if (messageId) p.set('m', messageId); else p.delete('m'); setParams(p); };
  const reload = () => client.invalidateQueries({ queryKey: ['chat'] });
  const others = (c: Channel) => c.members.filter((u) => u !== me);
  const titleOf = (c: Channel) => (c.kind === 'dm' ? c.name || [...others(c).map((u) => personName(u)), ...c.gone.map((u) => `${personName(u)} (left)`)].join(', ') || 'Just you' : c.name ?? 'channel');
  const totalUnread = all.reduce((n, c) => n + (c.muted ? 0 : c.unread), 0);
  useEffect(() => { setPageTitle(`${totalUnread ? `(${totalUnread}) ` : ''}Staff chat`); }, [totalUnread]);

  const present = new Set(channels.data?.present ?? []);
  // The other person of a direct message, when there is just one.
  const other = (c: Channel) => (c.kind === 'dm' && others(c).length === 1 && c.gone.length === 0 ? others(c)[0]! : null);
  const createChannel = async (v: Record<string, unknown>) => {
    try { const c = await api<Channel>('/api/chat/channels', { json: v }); setDialog(null); await reload(); open(c.id); }
    catch (e) { message.error(errorText(e)); }
  };
  const startDm = async (userIds: string[]) => {
    try { const c = await api<Channel>('/api/chat/direct', { json: { userIds } }); setDialog(null); setDmUsers([]); await reload(); open(c.id); }
    catch (e) { message.error(errorText(e)); }
  };
  const patchChannel = async (body: Record<string, unknown>, done?: string) => {
    if (!current) return false;
    try { await api(`/api/chat/channels/${current.id}`, { method: 'PATCH', json: body }); if (done) message.success(done); await reload(); return true; }
    catch (e) { message.error(errorText(e)); return false; }
  };
  const keeper = current ? current.created_by === me || can('setup.users') : false;
  // You are in every conversation you start, so your own name is not offered.
  const colleagues = meta.people.filter((p) => !p.outside_auditor).map((p) => p.id).filter((id) => id !== me);

  const row = (c: Channel) => (
    <li key={c.id} className={`msg-row chat-row ${c.id === openId ? 'msg-row-active' : ''} ${c.unread && !c.muted ? 'msg-row-unread' : ''}`}><button type="button" className="msg-row-button" onClick={() => open(c.id)} aria-current={c.id === openId ? 'page' : undefined}>
      <span className="msg-row-face">{c.kind === 'dm' ? <Badge dot={Boolean(other(c) && present.has(other(c)!))} offset={[-4, 28]} color="var(--ant-color-success)"><Face name={titleOf(c)} /></Badge> : <span className="chat-sign">{c.is_private ? <Icon name="lock" /> : <NumberOutlined />}</span>}</span>
      <span className="msg-row-top"><span className="msg-row-who">{titleOf(c)}</span>{c.mentions > 0 ? <Badge count={c.mentions} /> : c.unread > 0 && !c.muted ? <Badge count={c.unread} color="var(--ss-coral)" /> : null}</span>
      <span className="msg-row-first l-cut">{!c.joined ? 'Not joined' : c.topic || (c.kind === 'dm' ? (other(c) && present.has(other(c)!) ? 'Active now' : 'Direct message') : count(c.members.length, 'person', 'people'))}</span>
    </button></li>
  );
  const sidebar = (
    <nav className="chat-sidebar" aria-label="Channels and direct messages">
      <Button icon={<SearchOutlined />} className="chat-search" onClick={() => { setTerm(''); setDialog('search'); }}>Search chat</Button>
      <div className="chat-side-head"><h2>Channels</h2><Button size="small" type="text" icon={<PlusOutlined />} onClick={() => { form.resetFields(); setDialog('channel'); }} aria-label="New channel" /></div>
      <ul className="l-list">{all.filter((c) => c.kind === 'channel').map(row)}</ul>
      <div className="chat-side-head"><h2>Direct messages</h2><Button size="small" type="text" icon={<PlusOutlined />} onClick={() => { setDmUsers([]); setDialog('dm'); }} aria-label="New direct message" /></div>
      <ul className="l-list">{all.filter((c) => c.kind === 'dm').map(row)}</ul>
      {all.filter((c) => c.kind === 'dm').length === 0 && <Typography.Text type="secondary" className="chat-side-empty">No direct messages</Typography.Text>}
      {old.length > 0 && <Button type="link" className="chat-side-empty" onClick={() => setDialog('archived')}>Archived channels ({old.length})</Button>}
    </nav>
  );

  if (channels.isLoading) return <div className="ss-page"><Skeleton active /></div>;
  if (channels.error) return <Stopped error={channels.error} onRetry={() => void channels.refetch()} />;

  const menu = current && !current.archived_at && current.joined ? [
    ...(current.kind === 'dm' ? [{ key: 'add', label: 'Add people', icon: <UserAddOutlined /> }] : []),
    ...(current.kind === 'dm' && others(current).length > 1 ? [{ key: 'name', label: 'Name this chat', icon: <EditOutlined /> }] : []),
    ...(current.kind === 'channel' && !isGeneral(current) ? [{ key: 'leave', label: 'Leave channel' }] : []),
    ...(current.kind === 'channel' && !isGeneral(current) && keeper ? [{ key: 'archive', label: 'Archive channel', danger: true }] : []),
  ] : current?.archived_at && keeper ? [{ key: 'restore', label: 'Restore channel' }] : [];
  const chosen = (key: string) => {
    if (key === 'add') { setDmUsers(others(current!)); setDialog('dm'); }
    else if (key === 'name') { setGroupName(current!.name ?? ''); setDialog('name'); }
    else if (key === 'leave') void patchChannel({ leave: true }, 'You left the channel').then((ok) => { if (ok) open(null); });
    else if (key === 'restore') void patchChannel({ archived: false }, 'Channel restored');
    else modal.confirm({ title: `Archive #${current!.name}?`, content: 'Nobody can post in it any more. Its messages stay and can be read under Archived channels.', okText: 'Archive channel', okButtonProps: { danger: true }, onOk: () => patchChannel({ archived: true }, 'Channel archived').then((ok) => { if (ok) open(null); }) });
  };

  return (
    <div className={`chat ${phone ? 'chat-phone' : ''}`}>
      <h1 className="ss-sr-only">Staff chat</h1>
      {(!phone || !current) && sidebar}
      {current ? (
        <section className="chat-main" aria-label={titleOf(current)}>
          <header className="chat-head">
            {phone && <Button type="text" icon={<ArrowLeftOutlined />} onClick={() => open(null)} aria-label="Back to channels" />}
            {current.kind === 'dm' ? <Face name={titleOf(current)} /> : <span className="chat-sign">{current.is_private ? <Icon name="lock" /> : <NumberOutlined />}</span>}
            <div className="l-grid l-grow l-min0"><Typography.Title level={5} className="chat-title">{current.kind === 'dm' ? titleOf(current) : current.name}</Typography.Title>{other(current) ? <Typography.Text type="secondary">{present.has(other(current)!) ? 'Active now' : 'Not active'}</Typography.Text> : null}{current.topic ? <Typography.Text type="secondary" ellipsis>{current.topic}</Typography.Text> : null}</div>
            <Space size={4}>
              <Tooltip title="People"><Button icon={<TeamOutlined />} onClick={() => { setAddUser(undefined); setDialog('members'); }} aria-label={`People, ${current.members.length}`}>{current.members.length}</Button></Tooltip>
              {current.joined && !current.archived_at && <Tooltip title={current.muted ? 'Notifications off' : 'Notifications on'}><Button icon={<BellOutlined />} type={current.muted ? 'dashed' : 'default'} onClick={() => void patchChannel({ muted: !current.muted }, current.muted ? 'Notifications on' : 'Muted. You still hear when someone mentions you.')} aria-label={current.muted ? 'Turn notifications on' : 'Turn notifications off'} /></Tooltip>}
              {menu.length > 0 && <Dropdown trigger={['click']} menu={{ items: menu, onClick: ({ key }) => chosen(key) }}><Button icon={<MoreOutlined />} aria-label="More" /></Dropdown>}
            </Space>
          </header>
          {current.joined ? <Stream key={`${current.id}:${around ?? ''}`} channel={current} around={around} me={me} onThread={setThread} onLatest={() => open(current.id)} /> : <Result title={`Not joined #${current.name}`} extra={<Button type="primary" onClick={() => void patchChannel({ join: true }, 'Joined')}>Join channel</Button>} />}
        </section>
      ) : !phone && <section className="chat-main msg-conversation-empty"><Nothing title="No conversation selected" sign="chat">Choose a channel or a person.</Nothing></section>}

      <Drawer title="Thread" open={Boolean(thread)} onClose={() => setThread(null)} size="default" destroyOnHidden className="chat-thread-drawer">
        {thread && current && <div className="chat-thread"><Stream channel={current} parentId={thread.id} me={me} /></div>}
      </Drawer>
      <Modal title="New channel" open={dialog === 'channel'} onCancel={() => setDialog(null)} okText="Create channel" onOk={() => form.submit()} destroyOnHidden>
        <Form form={form} layout="vertical" onFinish={(v) => void createChannel(v)}>
          <Form.Item name="name" label="Name" rules={[{ required: true, message: 'Name is required.' }]} extra="Lowercase, with dashes. Example: ecm-team"><Input maxLength={60} prefix="#" /></Form.Item>
          <Form.Item name="topic" label="Topic"><Input maxLength={200} /></Form.Item>
          <Form.Item name="teamId" label="Team" extra="Everyone on the team is added."><Select allowClear options={meta.teams.map((t) => ({ value: t.id, label: t.name }))} placeholder="None" /></Form.Item>
          <Form.Item name="programId" label="Program"><LookupInput object="program" /></Form.Item>
          <Form.Item name="memberIds" label="People"><UserInput multiple only={colleagues} /></Form.Item>
          <Form.Item name="isPrivate" label="Private" valuePropName="checked"><Switch /></Form.Item>
        </Form>
      </Modal>
      <Modal title="New direct message" open={dialog === 'dm'} onCancel={() => setDialog(null)} okText="Open" okButtonProps={{ disabled: !dmUsers.length }} onOk={() => void startDm(dmUsers)} destroyOnHidden>
        <UserInput multiple only={colleagues} value={dmUsers} onChange={(v) => setDmUsers((v as string[] | undefined) ?? [])} />
        <Typography.Paragraph type="secondary" className="ss-gap-top">Select up to 8 people. A chat with a new set of people starts empty.</Typography.Paragraph>
      </Modal>
      <Modal title="Name this chat" open={dialog === 'name'} onCancel={() => setDialog(null)} okText="Save" onOk={() => void patchChannel({ name: groupName }, 'Saved').then((ok) => { if (ok) setDialog(null); })} destroyOnHidden>
        <Input value={groupName} maxLength={80} onChange={(e) => setGroupName(e.target.value)} aria-label="Name of this chat" autoFocus />
      </Modal>
      <Modal title="Search chat" open={dialog === 'search'} onCancel={() => setDialog(null)} footer={null} destroyOnHidden>
        <Input.Search autoFocus allowClear placeholder="Search messages" onSearch={setTerm} onChange={(e) => { if (!e.target.value) setTerm(''); }} aria-label="Search messages" />
        <List className="ss-gap-top msg-pick-list" loading={search.isFetching} dataSource={search.data?.results ?? []} locale={{ emptyText: term.length > 1 ? 'No results' : 'Enter a word to search' }} renderItem={(r) => (
          <List.Item className="msg-pick-item" onClick={() => { setDialog(null); open(r.channel_id, r.parent_id ?? r.id); }}>
            <span className="l-grid l-min0"><Typography.Text strong>{personName(r.user_id)} <span className="msg-quiet">in {r.kind === 'dm' ? 'a direct message' : `#${r.name}`} · {zoned(r.created_at).format('MMM D, h:mm A')}</span></Typography.Text><Typography.Text ellipsis><ChatText text={r.body} records={search.data?.records ?? {}} /></Typography.Text></span>
          </List.Item>
        )} />
      </Modal>
      <Modal title="Archived channels" open={dialog === 'archived'} onCancel={() => setDialog(null)} footer={null} destroyOnHidden>
        <List dataSource={old} renderItem={(c) => <List.Item className="msg-pick-item" onClick={() => { setDialog(null); open(c.id); }}><Space><NumberOutlined />{c.name}</Space></List.Item>} />
      </Modal>
      <Modal title="People" open={dialog === 'members'} onCancel={() => setDialog(null)} footer={null} destroyOnHidden>
        <List size="small" dataSource={current?.members ?? []} renderItem={(u) => (
          <List.Item actions={current?.kind === 'channel' && u !== me && keeper && !isGeneral(current) && !current.archived_at ? [<Button key="x" size="small" type="link" danger onClick={() => void patchChannel({ removeMembers: [u] }, 'Removed')}>Remove</Button>] : u !== me ? [<Button key="m" size="small" type="link" onClick={() => void startDm([u])}>Message</Button>] : undefined}><Space><Presence userId={u}><Face name={personName(u)} size="small" /></Presence>{personName(u)}{u === me ? <span className="msg-quiet">(you)</span> : present.has(u) ? <span className="msg-quiet">active now</span> : null}</Space></List.Item>
        )} />
        {current?.kind === 'channel' && current.joined && !current.archived_at && !isGeneral(current) && <Space.Compact className="ss-full ss-gap-top"><UserInput only={colleagues.filter((id) => !current.members.includes(id))} value={addUser} onChange={(v) => setAddUser(v as string | undefined)} /><Button type="primary" disabled={!addUser} onClick={() => void patchChannel({ addMembers: [addUser] }, 'Added').then(() => setAddUser(undefined))}>Add person</Button></Space.Compact>}
      </Modal>
    </div>
  );
}
