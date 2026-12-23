// Staff chat: channels and direct messages on the left, the conversation on the right, a thread
// panel for replies. A banner reminds people that details about a member belong on the member's record.
import { Presence } from '../../platform/Presence';
import { ArrowLeftOutlined, BellOutlined, CommentOutlined, DeleteOutlined, EditOutlined, LockOutlined, NumberOutlined, PaperClipOutlined, PlusOutlined, SearchOutlined, SendOutlined, SmileOutlined, TeamOutlined } from '@ant-design/icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Avatar, Badge, Button, Drawer, Dropdown, Empty, Form, Grid, Input, List, Mentions, Modal, Popover, Result, Select, Skeleton, Space, Switch, Tag, Tooltip, Typography, Upload } from 'antd';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router';
import { api } from '../../lib/api';
import { initials, zoned } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { LookupInput, UserInput } from '../../platform/FieldInput';
import { Attachments, BodyText } from './Bits';
import { type Attachment, dayLabel, encodeMentions, errorText, fileSize, fullWhen, uploadFile } from './data';
import { setPageTitle } from '../../lib/title';
import '../../styles/messaging.css';

interface Channel { id: string; kind: 'channel' | 'dm'; name: string | null; topic: string | null; team_id: string | null; program_id: string | null; is_private: boolean; archived_at: string | null; created_by: string | null; joined: boolean; muted: boolean; unread: number; mentions: number; members: string[] }
interface ChatMessage { id: string; channel_id: string; parent_id: string | null; user_id: string; body: string; attachments: Attachment[]; reactions: Record<string, string[]>; reply_count: number; edited_at: string | null; deleted_at: string | null; created_at: string }
const EMOJI = ['👍', '✅', '🙏', '❤️', '😂', '👀', '🎉', '❓'];

function useChannels() {
  return useQuery({ queryKey: ['chat', 'channels'], queryFn: () => api<{ channels: Channel[]; me: string; present: string[] }>('/api/chat/channels'), refetchInterval: 10_000 });
}

function Writer({ channelId, parentId, placeholder, onPosted }: { channelId: string; parentId?: string | null; placeholder: string; onPosted: () => void }) {
  const { message, notification } = App.useApp();
  const { meta } = useMeta();
  const [body, setBody] = useState('');
  const [files, setFiles] = useState<Attachment[]>([]);
  const [busy, setBusy] = useState(false);
  const send = async () => {
    if (!body.trim() && !files.length) return;
    setBusy(true);
    try {
      const r = await api<{ warning: string | null }>(`/api/chat/channels/${channelId}/messages`, { json: { body: encodeMentions(body, meta.people), parentId: parentId ?? null, attachments: files } });
      if (r.warning) notification.warning({ title: 'Check what you posted', description: r.warning, duration: 10 });
      setBody(''); setFiles([]); onPosted();
    } catch (e) { message.error(errorText(e, 'Could not post.')); } finally { setBusy(false); }
  };
  return (
    <div className="chat-writer">
      <Mentions value={body} onChange={setBody} autoSize={{ minRows: 1, maxRows: 8 }} placeholder={placeholder} aria-label={placeholder} options={meta.people.filter((p) => p.status === 'active').map((p) => ({ value: p.name, label: p.name }))}
        onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && !document.querySelector('.ant-mentions-dropdown:not(.ant-mentions-dropdown-hidden)')) { e.preventDefault(); void send(); } }} />
      {files.length > 0 && <div className="msg-file-chips">{files.map((f) => <Tag key={f.id} closable onClose={() => setFiles((x) => x.filter((y) => y.id !== f.id))} icon={<PaperClipOutlined />}>{f.name} {fileSize(f.size)}</Tag>)}</div>}
      <div className="chat-writer-foot">
        <Upload showUploadList={false} multiple beforeUpload={(file) => { void uploadFile(file, 'chat', channelId).then((a) => setFiles((f) => [...f, a])).catch((e) => message.error(errorText(e))); return false; }}><Button size="small" type="text" icon={<PaperClipOutlined />}>Attach</Button></Upload>
        <span className="msg-quiet chat-writer-tip">Enter to send, Shift + Enter for a new line</span>
        <Button type="primary" size="small" icon={<SendOutlined />} loading={busy} onClick={() => void send()} disabled={!body.trim() && !files.length}>Send</Button>
      </div>
    </div>
  );
}

function MessageRow({ m, me, onChanged, onThread, inThread }: { m: ChatMessage; me: string; onChanged: () => void; onThread?: (m: ChatMessage) => void; inThread?: boolean }) {
  const { message } = App.useApp();
  const { personName } = useMeta();
  const [editing, setEditing] = useState<string | null>(null);
  const patch = async (body: Record<string, unknown>) => { try { await api(`/api/chat/messages/${m.id}`, { method: 'PATCH', json: body }); onChanged(); } catch (e) { message.error(errorText(e)); } };
  const name = personName(m.user_id);
  if (m.deleted_at) return <li className="chat-message chat-message-deleted"><span className="msg-quiet">Message deleted</span></li>;
  return (
    <li className="chat-message">
      <Avatar size={32} className="msg-avatar">{initials(name)}</Avatar>
      <div className="chat-message-main">
        <div className="chat-message-head"><strong>{name}</strong><time dateTime={m.created_at} title={fullWhen(m.created_at)}>{zoned(m.created_at).format('h:mm A')}</time>{m.edited_at ? <span className="msg-quiet">(edited)</span> : null}</div>
        {editing !== null
          ? <Space.Compact className="ss-full"><Input value={editing} onChange={(e) => setEditing(e.target.value)} onPressEnter={() => { void patch({ body: editing }); setEditing(null); }} aria-label="Edit message" autoFocus /><Button type="primary" onClick={() => { void patch({ body: editing }); setEditing(null); }}>Save</Button><Button onClick={() => setEditing(null)}>Cancel</Button></Space.Compact>
          : <div className="chat-message-body"><BodyText text={m.body} /><Attachments items={m.attachments} /></div>}
        <div className="chat-reactions">
          {Object.entries(m.reactions ?? {}).map(([emoji, users]) => (
            <Tooltip key={emoji} title={users.map((u) => personName(u)).join(', ')}><button type="button" className={`chat-reaction ${users.includes(me) ? 'chat-reaction-mine' : ''}`} onClick={() => void patch({ react: emoji })} aria-label={`${emoji} ${users.length}`}>{emoji} {users.length}</button></Tooltip>
          ))}
          {!inThread && m.reply_count > 0 && <Button size="small" type="link" icon={<CommentOutlined />} onClick={() => onThread?.(m)}>{m.reply_count} {m.reply_count === 1 ? 'reply' : 'replies'}</Button>}
        </div>
      </div>
      <Space size={0} className="chat-message-actions">
        <Popover trigger="click" content={<Space size={2}>{EMOJI.map((e) => <Button key={e} type="text" size="small" onClick={() => void patch({ react: e })} aria-label={`React with ${e}`}>{e}</Button>)}</Space>}><Button size="small" type="text" icon={<SmileOutlined />} aria-label="Add reaction" /></Popover>
        {!inThread && <Tooltip title="Reply in thread"><Button size="small" type="text" icon={<CommentOutlined />} onClick={() => onThread?.(m)} aria-label="Reply in thread" /></Tooltip>}
        {m.user_id === me && <Button size="small" type="text" icon={<EditOutlined />} onClick={() => setEditing(m.body.replace(/@\[([^\]]+)\]\([^)]+\)/g, '@$1'))} aria-label="Edit" />}
        {m.user_id === me && <Button size="small" type="text" icon={<DeleteOutlined />} onClick={() => void patch({ delete: true })} aria-label="Delete" />}
      </Space>
    </li>
  );
}

function Stream({ channelId, parentId, me, onThread }: { channelId: string; parentId?: string; me: string; onThread?: (m: ChatMessage) => void }) {
  const client = useQueryClient();
  const scroller = useRef<HTMLDivElement>(null);
  const key = ['chat', 'messages', channelId, parentId ?? null];
  const { data, isLoading, error, refetch } = useQuery({ queryKey: key, queryFn: () => api<{ messages: ChatMessage[]; more: boolean }>(`/api/chat/channels/${channelId}/messages?limit=100${parentId ? `&parentId=${parentId}` : ''}`), refetchInterval: 4000 });
  const messages = useMemo(() => data?.messages ?? [], [data]);
  const lastId = messages[messages.length - 1]?.id;
  useEffect(() => { scroller.current?.scrollTo({ top: scroller.current.scrollHeight }); }, [lastId, channelId]);
  useEffect(() => { if (lastId && !parentId) void api(`/api/chat/channels/${channelId}/read`, { json: {} }).then(() => client.invalidateQueries({ queryKey: ['chat', 'channels'] })).catch(() => undefined); }, [lastId, channelId, parentId, client]);
  const days = useMemo(() => {
    const out: Array<{ day: string; items: ChatMessage[] }> = [];
    for (const m of messages) { const d = zoned(m.created_at).format('YYYY-MM-DD'); if (out[out.length - 1]?.day !== d) out.push({ day: d, items: [] }); out[out.length - 1]!.items.push(m); }
    return out;
  }, [messages]);
  return (
    <>
      <div className="chat-scroll" ref={scroller} tabIndex={0} aria-label="Messages">
        {isLoading ? <Skeleton active className="msg-pad" /> : error ? <Result status="warning" title="Could not load messages" subTitle={errorText(error)} /> : messages.length === 0 ? <Empty className="msg-pad" image={Empty.PRESENTED_IMAGE_SIMPLE} description="No messages yet" /> : (
          <ol className="chat-list">{days.map((g) => <li key={g.day}><div className="msg-day-label"><span>{dayLabel(g.day)}</span></div><ol className="chat-list">{g.items.map((m) => <MessageRow key={m.id} m={m} me={me} onChanged={() => void refetch()} onThread={onThread} inThread={Boolean(parentId)} />)}</ol></li>)}</ol>
        )}
      </div>
      <Writer channelId={channelId} parentId={parentId} placeholder={parentId ? 'Reply' : 'Message (@ to mention)'} onPosted={() => { void refetch(); void client.invalidateQueries({ queryKey: ['chat', 'messages', channelId, null] }); }} />
    </>
  );
}

export function ChatPage() {
  const { message } = App.useApp();
  const { meta, personName } = useMeta();
  const screens = Grid.useBreakpoint();
  const phone = !screens.md;
  const [params, setParams] = useSearchParams();
  const channels = useChannels();
  const client = useQueryClient();
  const [thread, setThread] = useState<ChatMessage | null>(null);
  const [dialog, setDialog] = useState<null | 'channel' | 'dm' | 'search' | 'members'>(null);
  const [form] = Form.useForm();
  const [dmUsers, setDmUsers] = useState<string[]>([]);
  const [term, setTerm] = useState('');
  const [addUser, setAddUser] = useState<string | undefined>();
  const search = useQuery({ queryKey: ['chat', 'search', term], enabled: dialog === 'search' && term.length > 1, queryFn: () => api<{ results: Array<{ id: string; channel_id: string; user_id: string; body: string; created_at: string; kind: string; name: string | null }> }>(`/api/chat/search?q=${encodeURIComponent(term)}`) });
  const all = useMemo(() => channels.data?.channels ?? [], [channels.data]);
  const me = channels.data?.me ?? meta.user.id;
  const openId = params.get('c') ?? (phone ? null : all.find((c) => c.joined)?.id ?? null);
  const current = all.find((c) => c.id === openId) ?? null;
  const open = (id: string | null) => { setThread(null); const p = new URLSearchParams(params); if (id) p.set('c', id); else p.delete('c'); setParams(p); };
  const reload = () => client.invalidateQueries({ queryKey: ['chat', 'channels'] });
  const titleOf = (c: Channel) => (c.kind === 'dm' ? c.members.filter((u) => u !== me).map((u) => personName(u)).join(', ') || 'Just you' : c.name ?? 'channel');
  const totalUnread = all.reduce((n, c) => n + (c.muted ? 0 : c.unread), 0);
  useEffect(() => { setPageTitle(`${totalUnread ? `(${totalUnread}) ` : ''}Staff chat`); }, [totalUnread]);

  const present = new Set(channels.data?.present ?? []);
  // The other person of a direct message, when there is just one.
  const other = (c: Channel) => (c.kind === 'dm' && c.members.filter((u) => u !== me).length === 1 ? c.members.find((u) => u !== me)! : null);
  const createChannel = async (v: Record<string, unknown>) => {
    try { const c = await api<Channel>('/api/chat/channels', { json: v }); setDialog(null); await reload(); open(c.id); }
    catch (e) { message.error(errorText(e)); }
  };
  const startDm = async () => {
    try { const c = await api<Channel>('/api/chat/direct', { json: { userIds: dmUsers } }); setDialog(null); setDmUsers([]); await reload(); open(c.id); }
    catch (e) { message.error(errorText(e)); }
  };
  const patchChannel = async (body: Record<string, unknown>, done?: string) => {
    if (!current) return;
    try { await api(`/api/chat/channels/${current.id}`, { method: 'PATCH', json: body }); if (done) message.success(done); await reload(); }
    catch (e) { message.error(errorText(e)); }
  };

  const row = (c: Channel) => (
    <li key={c.id}><button type="button" className={`msg-view ${c.id === openId ? 'msg-view-active' : ''} ${c.unread && !c.muted ? 'chat-unread' : ''}`} onClick={() => open(c.id)} aria-current={c.id === openId ? 'page' : undefined}>
      <span className="chat-channel-name">{c.kind === 'dm' ? <Badge dot={Boolean(other(c) && present.has(other(c)!))} color="var(--ant-color-success)"><Avatar size={18} className="msg-avatar">{initials(titleOf(c))}</Avatar></Badge> : c.is_private ? <LockOutlined /> : <NumberOutlined />} {titleOf(c)}{!c.joined ? <span className="msg-quiet"> (not joined)</span> : null}</span>
      {c.mentions > 0 ? <Badge count={c.mentions} size="small" /> : c.unread > 0 && !c.muted ? <Badge count={c.unread} size="small" color="var(--ant-color-text-quaternary)" /> : null}
    </button></li>
  );
  const sidebar = (
    <nav className="msg-views chat-sidebar" aria-label="Channels and direct messages">
      <Button icon={<SearchOutlined />} block onClick={() => { setTerm(''); setDialog('search'); }}>Search chat</Button>
      <div className="chat-side-head"><Typography.Text type="secondary" className="msg-views-label">Channels</Typography.Text><Button size="small" type="text" icon={<PlusOutlined />} onClick={() => { form.resetFields(); setDialog('channel'); }} aria-label="New channel" /></div>
      <ul className="msg-view-list">{all.filter((c) => c.kind === 'channel').map(row)}</ul>
      <div className="chat-side-head"><Typography.Text type="secondary" className="msg-views-label">Direct messages</Typography.Text><Button size="small" type="text" icon={<PlusOutlined />} onClick={() => { setDmUsers([]); setDialog('dm'); }} aria-label="New direct message" /></div>
      <ul className="msg-view-list">{all.filter((c) => c.kind === 'dm').map(row)}</ul>
      {all.filter((c) => c.kind === 'dm').length === 0 && <Typography.Text type="secondary" className="chat-side-empty">No direct messages</Typography.Text>}
    </nav>
  );

  if (channels.isLoading) return <div className="ss-page"><Skeleton active /></div>;
  if (channels.error) return <Result status="warning" title="Could not load chat" subTitle={errorText(channels.error)} extra={<Button onClick={() => void channels.refetch()}>Retry</Button>} />;

  return (
    <div className={`chat ${phone ? 'chat-phone' : ''}`}>
      {(!phone || !current) && sidebar}
      {current ? (
        <section className="chat-main" aria-label={titleOf(current)}>
          <header className="chat-head">
            {phone && <Button type="text" icon={<ArrowLeftOutlined />} onClick={() => open(null)} aria-label="Back to channels" />}
            <div className="chat-head-title"><Typography.Title level={5} className="msg-conv-subject">{current.kind === 'dm' ? titleOf(current) : `#${current.name}`}</Typography.Title>{other(current) ? <Typography.Text type="secondary">{present.has(other(current)!) ? 'Active now' : 'Not active'}</Typography.Text> : null}{current.topic ? <Typography.Text type="secondary" ellipsis>{current.topic}</Typography.Text> : null}</div>
            <Space size={4}>
              <Tooltip title="People"><Button icon={<TeamOutlined />} onClick={() => { setAddUser(undefined); setDialog('members'); }}>{current.members.length}</Button></Tooltip>
              <Tooltip title={current.muted ? 'Notifications off' : 'Notifications on'}><Button icon={<BellOutlined />} type={current.muted ? 'dashed' : 'default'} onClick={() => void patchChannel({ muted: !current.muted }, current.muted ? 'Notifications on' : 'Notifications off')} aria-label={current.muted ? 'Turn notifications on' : 'Turn notifications off'} /></Tooltip>
              {current.kind === 'channel' && <Dropdown trigger={['click']} menu={{ items: [{ key: 'leave', label: 'Leave channel' }, { key: 'archive', label: 'Archive channel', danger: true }], onClick: ({ key }) => { if (key === 'leave') void patchChannel({ leave: true }, 'Left channel').then(() => open(null)); else void patchChannel({ archived: true }, 'Channel archived').then(() => open(null)); } }}><Button aria-label="More">More</Button></Dropdown>}
            </Space>
          </header>
          <Alert type="info" banner showIcon className="chat-banner" title="Keep member details on the member’s record, not in chat." />
          {current.joined ? <Stream key={current.id} channelId={current.id} me={me} onThread={setThread} /> : <Result title={`Not joined #${current.name}`} extra={<Button type="primary" onClick={() => void patchChannel({ join: true }, 'Joined')}>Join channel</Button>} />}
        </section>
      ) : !phone && <section className="chat-main msg-conversation-empty"><Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No conversation selected" /></section>}

      <Drawer title="Thread" open={Boolean(thread)} onClose={() => setThread(null)} size="default" destroyOnHidden className="chat-thread-drawer">
        {thread && current && <div className="chat-thread"><Stream channelId={current.id} parentId={thread.id} me={me} /></div>}
      </Drawer>
      <Modal title="New channel" open={dialog === 'channel'} onCancel={() => setDialog(null)} okText="Create channel" onOk={() => form.submit()} destroyOnHidden>
        <Form form={form} layout="vertical" onFinish={(v) => void createChannel(v)}>
          <Form.Item name="name" label="Name" rules={[{ required: true, message: 'Name is required.' }]} extra="Lowercase, with dashes. Example: ecm-team"><Input maxLength={60} prefix="#" /></Form.Item>
          <Form.Item name="topic" label="Topic"><Input maxLength={200} /></Form.Item>
          <Form.Item name="teamId" label="Team" extra="Everyone on the team is added."><Select allowClear options={meta.teams.map((t) => ({ value: t.id, label: t.name }))} placeholder="None" /></Form.Item>
          <Form.Item name="programId" label="Program"><LookupInput object="program" /></Form.Item>
          <Form.Item name="memberIds" label="Members"><UserInput multiple /></Form.Item>
          <Form.Item name="isPrivate" label="Private" valuePropName="checked"><Switch /></Form.Item>
        </Form>
      </Modal>
      <Modal title="New direct message" open={dialog === 'dm'} onCancel={() => setDialog(null)} okText="Open" okButtonProps={{ disabled: !dmUsers.length }} onOk={() => void startDm()} destroyOnHidden>
        <UserInput multiple value={dmUsers} onChange={(v) => setDmUsers(((v as string[] | undefined) ?? []).filter((u) => u !== me))} />
        <Typography.Paragraph type="secondary" className="ss-gap-top">Select up to 8 people.</Typography.Paragraph>
      </Modal>
      <Modal title="Search chat" open={dialog === 'search'} onCancel={() => setDialog(null)} footer={null} destroyOnHidden>
        <Input.Search autoFocus allowClear placeholder="Search messages" onSearch={setTerm} onChange={(e) => { if (!e.target.value) setTerm(''); }} aria-label="Search messages" />
        <List className="ss-gap-top msg-pick-list" loading={search.isFetching} dataSource={search.data?.results ?? []} locale={{ emptyText: term.length > 1 ? 'No results' : 'Enter a word to search' }} renderItem={(r) => (
          <List.Item className="msg-pick-item" onClick={() => { setDialog(null); open(r.channel_id); }}>
            <span className="msg-pick-main"><Typography.Text strong>{personName(r.user_id)} <span className="msg-quiet">in {r.kind === 'dm' ? 'a direct message' : `#${r.name}`} · {zoned(r.created_at).format('MMM D, h:mm A')}</span></Typography.Text><Typography.Text ellipsis><BodyText text={r.body} /></Typography.Text></span>
          </List.Item>
        )} />
      </Modal>
      <Modal title="People" open={dialog === 'members'} onCancel={() => setDialog(null)} footer={null} destroyOnHidden>
        <List size="small" dataSource={current?.members ?? []} renderItem={(u) => (
          <List.Item actions={current?.kind === 'channel' && u !== me ? [<Button key="x" size="small" type="link" danger onClick={() => void patchChannel({ removeMembers: [u] }, 'Removed')}>Remove</Button>] : undefined}><Space><Presence userId={u}><Avatar size="small" className="msg-avatar">{initials(personName(u))}</Avatar></Presence>{personName(u)}{u === me ? <span className="msg-quiet">(you)</span> : null}</Space></List.Item>
        )} />
        {current?.kind === 'channel' && <Space.Compact className="ss-full ss-gap-top"><UserInput value={addUser} onChange={(v) => setAddUser(v as string | undefined)} /><Button type="primary" disabled={!addUser} onClick={() => void patchChannel({ addMembers: [addUser] }, 'Added').then(() => setAddUser(undefined))}>Add person</Button></Space.Compact>}
      </Modal>
    </div>
  );
}
