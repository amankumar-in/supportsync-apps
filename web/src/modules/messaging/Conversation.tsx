// One conversation: who it is with, every message in order (texts, email, secure messages, notes and
// what staff did), and the reply box.
import { useStickToEnd } from '../../lib/stick-to-end';
import { useAiButtons } from '../ai/WriteWithAi';
import { AiWords, type Ask } from './AiWords';
import { useSensitiveTags } from '../../platform/SensitiveTags';
import { withRestricted } from '../../lib/restricted';
import {
  CheckOutlined, ClockCircleOutlined, EllipsisOutlined, ExclamationCircleOutlined, InfoCircleOutlined, LinkOutlined, ReloadOutlined, UserSwitchOutlined,
} from '@ant-design/icons';
import { Alert, App, Button, Checkbox, Dropdown, Empty, Input, Modal, Popover, Result, Select, Skeleton, Space, Tag, Tooltip, Typography } from 'antd';
import { forwardRef, useContext, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ActsSlot, NameSlot } from '../../ui/Frame';
import { MoreActions } from '../../ui/Page';
import { Face } from '../../ui/Face';
import { Fits } from '../../ui/ListBar';
import { useSize } from '../../ui/size';
import { useRecord } from '../../lib/records';
import { phoneNotes } from '../../lib/phone-note';
import { Link } from 'react-router';
import { api } from '../../lib/api';
import { formatPhone, zoned } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { recordPath } from '../../platform/FieldValue';
import { Back, Notice } from '../../ui/Page';
import { crisisLine } from '../crisis/CrisisMark';
import { RecordForm } from '../../platform/RecordForm';
import { MemberFacts } from '../members/Head';
import { BodyText, channelIcon, fileUrl, SlaTag } from './Bits';
import { Composer, type ComposerHandle } from './Composer';
import { act } from '../cards/data';
import { API_URL } from '../../config';
import { activeAgency } from '../../lib/api';
import { ForwardPanel, MessageFiles, SecureLine } from './MessageParts';
import { RichText } from './rich';
import { Icon } from '../../ui/Icon';
import { DetailsBody, DetailsDrawer } from './Details';
import { CallDialog } from './CallDialog';
import { LinkDialog, MemberTodoDialog, MergeDialog, SnoozeDialog, TaskDialog } from './Dialogs';
import { type Bootstrap, CHANNEL_LABELS, dayLabel, errorText, firstReason, fullWhen, type Message, MESSAGE_STATUS, STATUS_LABELS, type ThreadDetail, useRefreshMessaging, useThread } from './data';

export interface ConversationHandle { reply: () => void; note: () => void; assign: () => void; close: () => void; snooze: () => void; unread: () => void }

function AssignMenu({ detail, boot, onPatch, open, onOpenChange, sheet }: { detail: ThreadDetail; boot: Bootstrap; onPatch: (patch: Record<string, unknown>, done?: string) => Promise<void>; open: boolean; onOpenChange: (open: boolean) => void; /** On a phone it opens from the list of actions, as a sheet. */ sheet?: boolean }) {
  const { meta } = useMeta();
  const t = detail.thread;
  const people = meta.people.filter((p) => p.status === 'active');
  const content = (
    <div className="msg-assign">
      <Typography.Text type="secondary">Assignee</Typography.Text>
      <Select autoFocus showSearch={{ optionFilterProp: 'label' }} allowClear placeholder="Unassigned" className="ss-full" value={t.assignee_id ?? undefined} aria-label="Assign to user"
        options={[{ value: meta.user.id, label: `${meta.user.name} (me)` }, ...people.filter((p) => p.id !== meta.user.id).map((p) => ({ value: p.id, label: p.name }))]}
        onChange={(v) => { onOpenChange(false); void onPatch({ assigneeId: v ?? null }, v ? 'Assigned' : 'Unassigned'); }} />
      <Typography.Text type="secondary">Team inbox</Typography.Text>
      <Select allowClear placeholder="None" className="ss-full" value={t.queue_id ?? undefined} aria-label="Move to a team inbox" options={boot.queues.filter((q) => q.active !== false).map((q) => ({ value: q.id, label: q.name }))}
        onChange={(v) => { onOpenChange(false); void onPatch({ queueId: v ?? null }, 'Moved'); }} />
      <Typography.Text type="secondary" className="msg-assign-note">If the assignee is away, the conversation goes to their backup.</Typography.Text>
    </div>
  );
  if (sheet) return <Modal title="Assign" open={open} onCancel={() => onOpenChange(false)} footer={null} destroyOnHidden>{content}</Modal>;
  return (
    <Popover trigger="click" placement="bottomRight" content={content} open={open} onOpenChange={onOpenChange} destroyOnHidden>
      <Button icon={<UserSwitchOutlined />} aria-label={t.assignee_name ? `Assigned to ${t.assignee_name}` : 'Assign'}><span className="pg-word">{t.assignee_name ? t.assignee_name.split(' ')[0] : t.queue_name ?? 'Assign'}</span></Button>
    </Popover>
  );
}

/** What stops or limits contact with this member, in one line: said before anybody writes or calls. */
function ContactRules({ id }: { id: string }) {
  const { can } = useMeta(); const member = useRecord('member', can('member.view') ? id : undefined).data; if (!member) return null;
  const rules = [...new Set([...phoneNotes(member, 'phone'), ...(member.interpreter_needed === true ? ['Interpreter needed'] : [])])];
  return rules.length ? <p className="msg-rules"><Icon name="warning" size={16} />{rules.join(' · ')}</p> : null;
}

/** A long conversation opens on its newest messages. */
const FOLD = 12;
type ItemAction = 'task' | 'cancel' | 'retry' | 'reply' | 'replyAll' | 'forward' | 'time' | 'now' | 'call';
const mailUrl = (id: string) => withRestricted(`${API_URL}/api/messaging/messages/${id}/file${activeAgency.get() ? `?agency=${activeAgency.get()}` : ''}`);
const names = (list: Array<{ name?: string | null; address?: string | null }>) => list.map((c) => c.name ?? c.address).join(', ');

/** What the check of an incoming message found (api modules/crisis/words.ts). */
const DANGER_WORDS: Record<string, string> = { overdose: 'Possible overdose', emergency: 'Possible emergency', self: 'Possible suicide risk', abuse: 'Possible abuse', others: 'Possible danger to someone else' };
function MessageItem({ m, mine, onAction, canEdit, canFile, others, last, onChanged }: { m: Message; mine: boolean; onAction: (action: ItemAction, m: Message) => void; canEdit: boolean; canFile: boolean; /** Reply all has somebody to reach. */ others: boolean; last: boolean; onChanged: () => void }) {
  const [quoted, setQuoted] = useState(false); const [menu, setMenu] = useState(false); const press = useRef<number | undefined>(undefined);
  // On a touch screen a long press on the message opens its actions, as in every messenger.
  const hold = { onTouchStart: () => { press.current = window.setTimeout(() => setMenu(true), 500); }, onTouchEnd: () => window.clearTimeout(press.current), onTouchMove: () => window.clearTimeout(press.current), onContextMenu: (e: React.MouseEvent) => { if (press.current !== undefined) e.preventDefault(); } };
  if (m.channel === 'event') return <li className="msg-event"><span>{m.body}</span> <time dateTime={m.created_at} title={fullWhen(m.created_at)}>{zoned(m.created_at).format('h:mm A')}</time></li>;
  const status = MESSAGE_STATUS[m.status];
  const outsideChannel = m.channel === 'sms' || m.channel === 'email';
  const shown = m.direction === 'out' && outsideChannel && !(m.channel === 'email' && m.outside_body?.includes(m.body) && m.body) ? m.outside_body ?? m.body : m.body;
  const read = m.direction === 'out' && m.channel === 'secure' ? m.read_at : null;
  const simulated = m.meta?.simulated === true; const warnings = Array.isArray(m.meta?.warnings) ? (m.meta.warnings as string[]) : []; const email = m.channel === 'email';
  const called = m.channel === 'call' ? (m.meta?.call as { outcome?: string; minutes?: number | null; logged_by?: string } | undefined) ?? null : null; const written = m.channel === 'secure' || outsideChannel;
  const kind = m.channel === 'note' ? 'note' : m.direction === 'in' ? 'in' : 'out';
  return (
    <li className={`msg-item msg-item-${kind} ${m.status === 'blocked' || m.status === 'failed' ? 'msg-item-stopped' : ''}`}>
      {kind !== 'out' && <span className="msg-avatar"><Face name={m.author_name ?? ''} size="small" /></span>}
      <div className="msg-bubble-wrap">
        <div className="msg-meta">
          <span className="msg-author">{kind === 'note' ? `Note by ${m.author_name ?? 'staff'}` : mine ? 'You' : m.author_name ?? 'Unknown'}</span>
          <span className={m.channel === 'secure' ? 'msg-meta-channel is-usual' : 'msg-meta-channel'}>{channelIcon(m.channel)} {CHANNEL_LABELS[m.channel]}{m.direction === 'out' && m.to_address ? ` to ${m.channel === 'sms' || m.channel === 'call' ? formatPhone(m.to_address) : m.to_address}` : ''}</span>
          <time dateTime={m.created_at} title={`${fullWhen(m.created_at)}${m.direction === 'in' && m.staff_opened_at ? `. Opened ${fullWhen(m.staff_opened_at)}` : ''}`}>{zoned(m.created_at).format('h:mm A')}</time>
        </div>
        {(m.cc?.length || m.bcc?.length) ? <div className="msg-meta">{m.cc?.some((c) => c.to) ? <span>Also to {names(m.cc.filter((c) => c.to))}</span> : null}{m.cc?.some((c) => !c.to) ? <span>Cc {names(m.cc.filter((c) => !c.to))}</span> : null}{m.bcc?.length ? <span>Bcc {names(m.bcc)}</span> : null}</div> : null}
        <div className="msg-bubble" {...hold}>
          {called ? <div className="msg-bubble-subject">{[called.outcome, called.minutes ? `${called.minutes} min` : null].filter(Boolean).join(', ')}</div> : null}
          {m.subject && m.channel === 'email' ? <div className="msg-bubble-subject">{m.subject}</div> : null}
          {m.doc && (m.direction === 'in' || !m.outside_body || m.outside_body.includes(m.body)) ? <RichText doc={m.doc} picture={fileUrl} /> : <BodyText text={shown} />}
          {m.quoted && <button type="button" className="msg-quoted-toggle" aria-expanded={quoted} aria-label={quoted ? 'Hide earlier messages' : 'Show earlier messages'} onClick={() => setQuoted(!quoted)}><Icon name="more" /></button>}
          {m.quoted && quoted && <div className="msg-quoted"><RichText doc={m.quoted} picture={fileUrl} /></div>}
          <MessageFiles m={m} canSave={canFile} onChanged={onChanged} />
          <SecureLine m={m} canEdit={canEdit} onChanged={onChanged} />
        </div>
        {typeof m.meta?.danger === 'string' && DANGER_WORDS[m.meta.danger] && <div className="msg-danger"><Icon name="warning" size={12} /> {DANGER_WORDS[m.meta.danger]}</div>}
        {warnings.length > 0 && <div className="msg-why" role="note"><strong>Check this email before you act on it</strong><ul className="msg-reasons">{warnings.map((w) => <li key={w}>{w}</li>)}</ul></div>}
        {m.direction === 'out' && outsideChannel && m.outside_body && m.body && m.outside_body !== m.body && !m.outside_body.includes(m.body) ? <div className="msg-inner-note">Written by staff (not sent): “{m.body}”</div> : null}
        <div className="msg-foot">
          {called?.logged_by && m.direction === 'in' ? <span className="msg-quiet">Logged by {called.logged_by}</span> : null}
          {m.direction === 'out' && status && written ? <Tag color={status.color} variant="filled">{status.label}{m.status === 'scheduled' && m.scheduled_at ? ` until ${zoned(m.scheduled_at).format('ddd h:mm A')}` : ''}</Tag> : null}
          {simulated && m.direction === 'out' ? <Tooltip title="Not connected. Nothing was sent."><Tag color="warning" variant="filled">Simulated</Tag></Tooltip> : null}
          {m.urgent_reason ? <Tooltip title={`Reason: ${m.urgent_reason}`}><Tag color="orange" variant="filled">Urgent, sent in quiet hours</Tag></Tooltip> : null}
          {m.meta?.shared_phone === true ? <Tooltip title="This number is also on other records"><Tag variant="filled">Shared phone</Tag></Tooltip> : null}
          {m.meta?.keyword === 'confirm' ? <Tag color="green" variant="filled">Replied 1 (confirm)</Tag> : m.meta?.keyword === 'change' ? <Tag color="gold" variant="filled">Replied 2 (change)</Tag> : null}
          {read ? <span className="msg-read"><CheckOutlined /> Read {zoned(read).format('MMM D, h:mm A')}</span> : null}
          {canEdit && m.status === 'scheduled' ? <><Button size="small" type="link" onClick={() => onAction('time', m)}>Change time</Button><Button size="small" type="link" onClick={() => onAction('cancel', m)}>Cancel send</Button></> : null}
          {canEdit && m.status === 'failed' ? <Button size="small" type="link" icon={<ReloadOutlined />} onClick={() => onAction('retry', m)}>Retry</Button> : null}
          {m.meta?.call_task_id ? <Link to={`/o/task/${String(m.meta.call_task_id)}`}>Call task</Link> : canEdit && m.direction === 'out' && outsideChannel && ['failed', 'blocked'].includes(m.status) ? <Button size="small" type="link" onClick={() => onAction('call', m)}>Create call task</Button> : null}
          {canEdit && email && m.direction === 'in' && last ? <Button size="small" type="link" icon={<Icon name={others ? 'replyAll' : 'reply'} size={12} />} onClick={() => onAction(others ? 'replyAll' : 'reply', m)}>{others ? 'Reply all' : 'Reply'}</Button> : null}
          {m.channel !== 'note' ? (
            <Dropdown trigger={['click']} open={menu} onOpenChange={setMenu} menu={{ onClick: ({ key }) => { setMenu(false); if (key !== 'eml') onAction(key as ItemAction, m); }, items: [
              ...(canEdit && email ? [{ key: 'reply', label: 'Reply', icon: <Icon name="reply" /> }, ...(others ? [{ key: 'replyAll', label: 'Reply all', icon: <Icon name="replyAll" /> }] : [])] : []),
              ...(canEdit && written && !['blocked', 'cancelled', 'scheduled', 'failed'].includes(m.status) ? [{ key: 'forward', label: 'Forward', icon: <Icon name="forward" /> }] : []), ...(canEdit && m.status === 'scheduled' ? [{ key: 'now', label: 'Send now', icon: <Icon name="send" /> }] : []),
              ...(canEdit ? [{ key: 'task', label: 'Create task', icon: <Icon name="tasks" /> }] : []), ...(email ? [{ type: 'divider' as const }, { key: 'eml', label: <a href={mailUrl(m.id)}>Download email</a>, icon: <Icon name="download" /> }] : []),
            ] }}><Button size="small" type="text" className="msg-hover-action" icon={<Icon name="more" />} aria-label="Message actions" /></Dropdown>
          ) : null}
        </div>
        {m.reasons?.length > 0 && m.status !== 'sent' && m.status !== 'delivered' ? (
          <div className={m.status === 'scheduled' ? 'msg-why msg-why-hold' : 'msg-why'} role="note">
            <strong>{m.status === 'scheduled' ? 'Held' : m.status === 'failed' ? 'Not delivered' : 'Not sent'}</strong>
            <p>{firstReason(m.reasons)}</p>
          </div>
        ) : null}
      </div>
    </li>
  );
}

export const Conversation = forwardRef<ConversationHandle, { id: string; boot: Bootstrap; onBack?: () => void; onChanged: () => void; embedded?: boolean; /** The panel about the person stands beside the messages. */ aside?: boolean; onAside?: () => void }>(function Conversation({ id, boot, onBack, onChanged, embedded, aside, onAside }, ref) {
  const { message, modal } = App.useApp();
  const { meta, can } = useMeta();
  const refresh = useRefreshMessaging();
  const { data: detail, isLoading, error, refetch } = useThread(id);
  const composer = useRef<ComposerHandle>(null);
  const phone = useSize() === 'phone' && !embedded; const nameSlot = useContext(NameSlot); const actsSlot = useContext(ActsSlot).el; const [naming, setNaming] = useState<string | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const aiOn = useAiButtons(); const [aiAsk, setAiAsk] = useState<Ask | null>(null);
  const [dialog, setDialog] = useState<null | 'snooze' | 'merge' | 'link' | 'task' | 'calltask' | 'todo' | 'details' | 'tags' | 'simulate' | 'time' | 'spam' | 'log'>(null); const [blockToo, setBlockToo] = useState(true); const [adding, setAdding] = useState<'contact' | 'lead' | 'referral' | 'episode' | null>(null);
  const [passOn, setPassOn] = useState<Message | null>(null); const [moving, setMoving] = useState<Message | null>(null); const [whole, setWhole] = useState(false);
  const [taskMessage, setTaskMessage] = useState<string | null>(null);
  const [assignOpen, setAssignOpen] = useState(false);
  const [typing, setTyping] = useState(false);
  const [others, setOthers] = useState<ThreadDetail['presence']>([]);
  const [tagDraft, setTagDraft] = useState<string[]>([]);
  const [simText, setSimText] = useState('');
  const [simChannel, setSimChannel] = useState<'sms' | 'email' | 'secure'>('sms');
  const canEdit = can('conversation.edit');
  const count = detail?.messages.length ?? 0;

  const changed = async () => { await refetch(); void refresh(); onChanged(); };
  const patch = async (body: Record<string, unknown>, done?: string) => {
    try { await api(`/api/messaging/threads/${id}`, { method: 'PATCH', json: body }); if (done) message.success(done); await changed(); }
    catch (e) { message.error(errorText(e)); }
  };

  // Mark as read when opened and when new messages arrive.
  useEffect(() => { if (detail) void api(`/api/messaging/threads/${id}/read`, { json: { read: true } }).then(() => refresh()).catch(() => undefined); }, [id, count]); // eslint-disable-line react-hooks/exhaustive-deps
  useStickToEnd(scroller, id, count);
  // Tell teammates who is looking at or replying to this conversation.
  useEffect(() => {
    let live = true;
    const ping = () => api<{ others: ThreadDetail['presence'] }>(`/api/messaging/threads/${id}/presence`, { json: { state: typing ? 'replying' : 'viewing' } }).then((r) => { if (live) setOthers(r.others); }).catch(() => undefined);
    void ping();
    const timer = setInterval(() => void ping(), 10_000);
    return () => { live = false; clearInterval(timer); };
  }, [id, typing]);
  useEffect(() => () => { void api(`/api/messaging/threads/${id}/presence`, { json: { state: 'left' } }).catch(() => undefined); }, [id]);

  useImperativeHandle(ref, () => ({
    reply: () => composer.current?.focus(), note: () => composer.current?.focus('note'), assign: () => setAssignOpen(true),
    close: () => void patch({ status: detail?.thread.status === 'closed' ? 'open' : 'closed' }, detail?.thread.status === 'closed' ? 'Reopened' : 'Closed'),
    snooze: () => setDialog('snooze'), unread: () => void api(`/api/messaging/threads/${id}/read`, { json: { read: false } }).then(() => { message.success('Marked as unread'); void refresh(); onBack?.(); }),
  }));

  const grouped = useMemo(() => {
    const days: Array<{ day: string; items: Message[] }> = [];
    const all = detail?.messages ?? []; for (const m of whole || all.length <= FOLD + 4 ? all : all.slice(-FOLD)) {
      const day = zoned(m.created_at).format('YYYY-MM-DD');
      if (days[days.length - 1]?.day !== day) days.push({ day, items: [] });
      days[days.length - 1]!.items.push(m);
    }
    return days;
  }, [detail?.messages, whole]);

  const sensitive = useSensitiveTags('conversation', detail ? { id, memberId: detail.thread.member_id } : null, canEdit);
  if (isLoading) return <div className="msg-conversation"><Skeleton active paragraph={{ rows: 8 }} className="msg-pad" /></div>;
  if (error || !detail) return <div className="msg-conversation"><Result status="warning" title={/not found|cannot|access/i.test(errorText(error, '')) ? 'You no longer have access to this record' : 'Could not open the conversation'} subTitle={errorText(error, 'It may have been removed.')} extra={onBack ? <Button onClick={onBack}>Back</Button> : undefined} /></div>;

  const t = detail.thread; const lastEmail = detail.messages.findLast((m) => m.channel === 'email' && m.direction === 'in')?.id;
  const lastIn = detail.messages.findLast((m) => m.direction === 'in' && m.body.trim())?.body;
  const replying = others.filter((o) => o.state === 'replying');
  const viewing = others.filter((o) => o.state === 'viewing');
  const move = async (m: Message, to: string | null) => { try { const r = await act<{ sendAt: string | null; why: string | null }>('reschedule_message', { message_id: m.id, send_at: to }); if (r.why && r.sendAt) message.info(`${r.why} It goes at ${zoned(r.sendAt).format('h:mm A [on] ddd, MMM D')}.`, 8); else message.success(to ? 'Send time changed' : 'Sending'); await changed(); } catch (e) { message.error(errorText(e)); } };
  const onAction = async (action: ItemAction, m: Message) => {
    switch (action) {
      case 'task': setTaskMessage(m.id); setDialog('task'); return;
      case 'reply': composer.current?.focus('email'); return;
      case 'replyAll': composer.current?.focus('email', detail.others); return;
      case 'forward': setPassOn(m); return;
      case 'time': setMoving(m); setDialog('time'); return;
      case 'now': void move(m, null); return;
      default:
    }
    try { if (action === 'call') { await act('call_instead_of_message', { message_id: m.id }); message.success('Call task created'); await changed(); return; } await api(`/api/messaging/messages/${m.id}/${action}`, { json: {} }); message.success(action === 'cancel' ? 'Message canceled' : 'Retrying'); await changed(); }
    catch (e) { message.error(errorText(e)); }
  };
  const simulate = async () => {
    try { await api('/api/messaging/dev/inbound', { json: { channel: simChannel, threadId: id, body: simText } }); setDialog(null); setSimText(''); message.success('Fictional reply added'); await changed(); }
    catch (e) { message.error(errorText(e)); }
  };
  // A conversation with a member or helper is part of the member's record: it can be closed, never put away as spam or trash.
  const ofMember = Boolean(t.member_id ?? detail.person?.memberId); const unknown = detail.participants.find((p) => p.kind === 'unknown'); const sender = unknown ?? detail.participants.find((p) => p.kind !== 'staff');
  const linkNew = async (object: 'contact' | 'lead' | 'referral' | 'episode', recordId: string) => { try { await api(`/api/messaging/threads/${id}/links`, { json: { object, id: recordId } }); await changed(); } catch (e) { message.error(errorText(e)); } };
  const more = [
    ...(onAside ? [{ key: 'aside', label: aside ? 'Hide details' : 'Show details beside messages', icon: <Icon name="sidebar" /> }] : []), ...(aside ? [] : [{ key: 'details', label: 'Details and permissions', icon: <InfoCircleOutlined /> }]), ...(can('feature.print') ? [{ key: 'print', label: 'Print', icon: <Icon name="print" /> }] : []), { key: 'window', label: 'Open in a new window' }, ...(aiOn && !t.sensitive ? [{ key: 'summary', label: 'Summarize with AI' }, ...(lastIn ? [{ key: 'translate', label: 'Translate their last message' }] : [])] : []),
    ...(canEdit ? [
      { key: 'pending', label: t.status === 'pending' ? 'Mark as open' : 'Mark as waiting for reply' },
      { key: 'priority', label: 'Priority', children: (meta.picklists.find((p) => p.key === 'priority')?.options ?? []).map((o) => ({ key: `priority:${o.value}`, label: o.label + (o.value === t.priority ? ' ✓' : '') })) },
      { key: 'log', label: 'Log a call', icon: <Icon name="phone" /> }, { key: 'tags', label: 'Tags' }, { key: 'unread', label: 'Mark as unread' }, { type: 'divider' as const },
      { key: 'link', label: 'Link record', icon: <LinkOutlined /> }, { key: 'merge', label: 'Merge conversations' }, { key: 'make', label: 'Create from conversation', children: [
        { key: 'task', label: 'Task' }, { key: 'calltask', label: 'Call task' },
        ...(t.member_id && !t.sensitive_tags && can('member.edit') ? [{ key: 'todo', label: 'To-do for the member' }] : []),
        ...(t.member_id && can('referral.create') ? [{ key: 'new:referral', label: 'Referral' }] : []), ...(t.member_id && can('episode.create') ? [{ key: 'new:episode', label: 'Episode' }] : []),
        ...(!t.member_id && !t.sensitive_tags && can('lead.create') ? [{ key: 'new:lead', label: 'Lead' }] : []),
      ] },
      ...(t.member_id ? [{ key: 'replies', label: t.replies_off ? 'Turn replies on' : 'Turn replies off' }] : []),
      ...(detail.sensitive_because ? [] : [{ key: 'sensitive', label: t.sensitive ? 'Clear sensitive mark' : 'Mark as sensitive' }]), ...sensitive.items,
      ...(ofMember ? [] : [{ type: 'divider' as const }, t.spam_at ? { key: 'notspam', label: 'Not spam' } : { key: 'spam', label: 'Mark as spam', icon: <Icon name="warning" /> }, t.trashed_at ? { key: 'restore', label: 'Take out of the trash' } : { key: 'trash', label: 'Move to trash', icon: <Icon name="trash" /> }]),
      ...(boot.devTools ? [{ type: 'divider' as const }, { key: 'simulate', label: 'Simulate reply' }] : []),
    ] : []),
  ];
  const onMore = (key: string) => {
    if (key === 'aside') { onAside?.(); return; }
    if (key === 'details' || key === 'link' || key === 'merge' || key === 'simulate' || key === 'log') setDialog(key);
    else if (key === 'spam') { setBlockToo(true); setDialog('spam'); }
    else if (key === 'notspam') void patch({ spam: false }, 'Moved to the inbox'); else if (key === 'trash') void patch({ trash: true }, 'Moved to trash'); else if (key === 'restore') void patch({ trash: false }, 'Moved to the inbox');
    else if (key === 'summary') setAiAsk({ title: 'Summary', name: 'summarize_conversation', input: { thread_id: id } });
    else if (key === 'translate') setAiAsk({ title: 'Their last message in English', name: 'translate_in_conversation', input: { thread_id: id, text: lastIn!.slice(0, 8000), language: 'english' } });
    else if (key === 'window') window.open(`/inbox?c=${id}&solo=1`, '_blank', 'popup,width=720,height=820');
    else if (key === 'print') { setWhole(true); void act('record_conversation_print', { thread_id: id }).then(() => setTimeout(() => window.print(), 60)).catch((e: unknown) => message.error(errorText(e))); }
    else if (key === 'task' || key === 'calltask') { setTaskMessage(null); setDialog(key); }
    else if (key === 'todo') setDialog('todo');
    else if (key.startsWith('new:')) setAdding(key.slice(4) as 'referral' | 'episode' | 'lead');
    else if (key === 'tags') { setTagDraft(t.tags ?? []); setDialog('tags'); }
    else if (key === 'pending') void patch({ status: t.status === 'pending' ? 'open' : 'pending' });
    else if (key === 'replies') void patch({ repliesOff: !t.replies_off }, t.replies_off ? 'Replies are on' : 'Replies are off');
    else if (key === 'sensitive') modal.confirm({ title: t.sensitive ? 'Clear sensitive mark?' : 'Mark this conversation as sensitive?', content: t.sensitive ? 'Previews will show in lists again and texts may carry operational wording.' : 'Previews are hidden in lists. Texts and email can only say “Please call us”.', okText: t.sensitive ? 'Clear mark' : 'Mark as sensitive', onOk: () => patch({ sensitive: !t.sensitive }) });
    else if (key === 'unread') void api(`/api/messaging/threads/${id}/read`, { json: { read: false } }).then(() => { message.success('Marked as unread'); void refresh(); });
    else if (key.startsWith('priority:')) void patch({ priority: key.slice(9) });
  };

  const several = new Set(detail.messages.filter((m) => m.direction === 'in' && m.channel !== 'event').map((m) => m.author_name ?? '')).size > 1;
  const who = detail.person?.name ?? (!t.external_address && t.member_id ? detail.about_member ?? 'Staff discussion' : t.external_address ? (t.external_address.includes('@') ? t.external_address : formatPhone(t.external_address)) : 'No contact');
  const memberId = detail.person?.object === 'member' ? detail.person.id : detail.person?.memberId ?? t.member_id ?? null;
  return (<>
    <section className={`msg-conversation ${phone ? 'ss-inside' : 'msg-desk'} ${embedded ? 'msg-conversation-embedded' : ''}`} aria-label={`Conversation: ${t.subject}`}>
      {phone ? <>
        {onBack && <Back label="Messages" onBack={onBack} />}
        {nameSlot && createPortal(<span className="msg-bar-who">
          <Face name={who} size="small" />
          {detail.person ? <Link to={recordPath(detail.person.object, detail.person.id)}><Fits>{who}</Fits></Link> : <Fits>{who}</Fits>}
        </span>, nameSlot)}
        {(actsSlot ?? nameSlot) && createPortal(<MoreActions label="Conversation actions" items={[
          ...(canEdit ? [
            { key: 'assign', label: t.assignee_name ? `Assigned to ${t.assignee_name}` : 'Assign', icon: <UserSwitchOutlined />, onClick: () => setAssignOpen(true) },
            t.snoozed ? { key: 'unsnooze', label: 'End snooze', icon: <ClockCircleOutlined />, onClick: () => void patch({ snoozedUntil: null }, 'Snooze cleared') } : { key: 'snooze', label: 'Snooze', icon: <ClockCircleOutlined />, onClick: () => setDialog('snooze') },
            { key: 'close', label: t.status === 'closed' ? 'Reopen' : 'Close', icon: <CheckOutlined />, onClick: () => void patch({ status: t.status === 'closed' ? 'open' : 'closed' }, t.status === 'closed' ? 'Reopened' : 'Closed') },
            { key: 'rename', label: 'Rename', onClick: () => setNaming(t.subject) }, { type: 'divider' as const },
          ] : []),
          ...more.map((m) => ('key' in m && !('children' in m) ? { ...m, onClick: () => onMore(String(m.key)) } : 'children' in m && m.children ? { ...m, children: m.children.map((c) => ({ ...c, onClick: () => onMore(String(c.key)) })) } : m)),
        ]} />, (actsSlot ?? nameSlot)!)}
        {canEdit && <AssignMenu sheet detail={detail} boot={boot} onPatch={patch} open={assignOpen} onOpenChange={setAssignOpen} />}
        <Modal title="Rename" open={naming !== null} okText="Save" onCancel={() => setNaming(null)} onOk={() => { const v = (naming ?? '').trim(); if (v && v !== t.subject) void patch({ subject: v }); setNaming(null); }} destroyOnHidden>
          <Input aria-label="Subject" value={naming ?? ''} maxLength={200} onChange={(e) => setNaming(e.target.value)} />
        </Modal>
        <header className="msg-strip">
          <p>
            <b>{t.subject}</b>
            <span>{[STATUS_LABELS[t.status], t.priority === 'urgent' ? 'Urgent' : t.priority === 'high' ? 'High' : '', t.sensitive ? 'Sensitive' : '', t.snoozed && t.snoozed_until ? `Snoozed until ${zoned(t.snoozed_until).format('ddd h:mm A')}` : ''].filter(Boolean).join(' · ')}</span>
            <SlaTag sla={t.sla} />
            <button type="button" onClick={() => setDialog('details')}>Details</button>
          </p>
          {detail.person?.kind === 'helper' && detail.person.memberName ? <p><span>Helper for {detail.person.memberName}</span></p> : !detail.person && !t.external_address && t.member_id ? <p><span>Staff discussion about {detail.about_member ?? 'a member'}</span></p> : null}
          {memberId && <ContactRules id={memberId} />}
        </header>
      </> : (
      <header className="msg-conv-head">
        {onBack && <Back label="Messages" onBack={onBack} />}
        <div className="msg-conv-title">
          <div className="msg-conv-who">
            {detail.person ? <Link to={recordPath(detail.person.object, detail.person.id)}>{detail.person.name}</Link> : !t.external_address && t.member_id ? <span>Staff discussion about <Link to={recordPath('member', t.member_id)}>{detail.about_member ?? 'a member'}</Link><MemberFacts id={t.member_id} /></span> : <span>{t.external_address ? (t.external_address.includes('@') ? t.external_address : formatPhone(t.external_address)) : 'No contact'}</span>}
            {detail.person?.kind === 'helper' && detail.person.memberName ? <span> · Helper for {detail.person.memberId ? <Link to={recordPath('member', detail.person.memberId)}>{detail.person.memberName}</Link> : detail.person.memberName}</span> : null}
            {detail.person?.object === 'member' && <MemberFacts id={detail.person.id} />}
          </div>
          <div className="msg-conv-line">
            <Typography.Title level={5} className={t.subject.startsWith('Conversation with ') ? 'msg-conv-subject is-default' : 'msg-conv-subject'} editable={canEdit ? { onChange: (v) => { if (v.trim() && v !== t.subject) void patch({ subject: v }); }, tooltip: 'Rename' } : false}>{t.subject}</Typography.Title>
            <div className="msg-conv-sub">
              <Tag color={t.status === 'open' ? 'blue' : t.status === 'pending' ? 'gold' : 'default'} variant="filled">{STATUS_LABELS[t.status]}</Tag>
              {t.priority === 'urgent' || t.priority === 'high' ? <Tag color={t.priority === 'urgent' ? 'red' : 'orange'} variant="filled">{t.priority === 'urgent' ? 'Urgent' : 'High'}</Tag> : null}
              {t.sensitive ? <Tag color="red" variant="filled">Sensitive</Tag> : null}
              {detail.sensitive_because ? <Typography.Text type="secondary">{detail.sensitive_because}</Typography.Text> : null}
              {t.snoozed && t.snoozed_until ? <Tag icon={<ClockCircleOutlined />} variant="filled">Snoozed until {zoned(t.snoozed_until).format('ddd h:mm A')}</Tag> : null}
              <SlaTag sla={t.sla} />
              {(t.tags ?? []).map((tag) => <Tag key={tag} variant="outlined">{tag}</Tag>)}
            </div>
          </div>
          {memberId && <div className="msg-conv-rules"><ContactRules id={memberId} /></div>}
        </div>
        <Space size={6} className="msg-conv-actions">
          {canEdit && <AssignMenu detail={detail} boot={boot} onPatch={patch} open={assignOpen} onOpenChange={setAssignOpen} />}
          {canEdit && (t.snoozed ? <Button onClick={() => void patch({ snoozedUntil: null }, 'Snooze cleared')}>End snooze</Button> : <Tooltip title="Snooze (s)"><Button icon={<ClockCircleOutlined />} onClick={() => setDialog('snooze')} aria-label="Snooze" /></Tooltip>)}
          {canEdit && <Button icon={<CheckOutlined />} aria-label={t.status === 'closed' ? 'Reopen' : 'Close'} onClick={() => void patch({ status: t.status === 'closed' ? 'open' : 'closed' }, t.status === 'closed' ? 'Reopened' : 'Closed')}><span className="pg-word">{t.status === 'closed' ? 'Reopen' : 'Close'}</span></Button>}
          <Dropdown trigger={['click']} menu={{ items: more, onClick: ({ key }) => onMore(key) }}><Button icon={<EllipsisOutlined />} aria-label="More actions" /></Dropdown>
          {onAside && <Tooltip title={aside ? 'Hide details' : 'Details'}><Button type="text" icon={<Icon name="sidebar" />} aria-label={aside ? 'Hide details' : 'Details'} aria-pressed={aside} onClick={onAside} /></Tooltip>}
        </Space>
      </header>
      )}
      <Notice of={[
        crisisLine(detail.crisis, onChanged),
        detail.person?.safetyHold && { tone: 'bad' as const, title: 'Safety hold. Do not contact helpers. Texts and email may only say “Please call us”.' },
        t.replies_off && { tone: 'info' as const, title: 'Replies are off', why: 'The member can read this and ask for a call.' },
        detail.care_warning && { tone: 'warn' as const, title: 'Do not write care details', why: detail.care_warning },
        t.trashed_at ? { tone: 'info', title: 'In the trash', action: canEdit && <Button size="small" onClick={() => void patch({ trash: false }, 'Moved to the inbox')}>Restore</Button> }
          : t.spam_at ? { tone: 'warn', title: 'In spam', why: 'Do not open links or files you did not expect.', action: canEdit && <Button size="small" onClick={() => void patch({ spam: false }, 'Moved to the inbox')}>Not spam</Button> }
          : unknown && !detail.person && { tone: 'warn', title: (t.tags ?? []).includes('shared phone') ? 'Shared phone, sender not identified' : 'Not linked to a record', why: 'You can reply by text or email after you link the person.', action: canEdit && (
            <Space.Compact><Button size="small" onClick={() => setDialog('link')}>Link record</Button><Dropdown trigger={['click']} menu={{ items: [...(can('contact.create') ? [{ key: 'contact', label: 'New contact' }] : []), ...(can('lead.create') ? [{ key: 'lead', label: 'New lead' }] : [])], onClick: ({ key }) => setAdding(key as 'contact' | 'lead') }}><Button size="small" icon={<Icon name="down" size={12} />} aria-label="New contact or lead" /></Dropdown></Space.Compact>) },
      ]} />
      {(replying.length > 0 || viewing.length > 0) && (
        <div className={`msg-collision ${replying.length ? 'msg-collision-replying' : ''}`} role="status">
          <ExclamationCircleOutlined /> {replying.length ? `${replying.map((o) => o.user_name ?? 'Someone').join(', ')} ${replying.length === 1 ? 'is' : 'are'} writing a reply` : `${viewing.map((o) => o.user_name ?? 'Someone').join(', ')} ${viewing.length === 1 ? 'is' : 'are'} also viewing`}
        </div>
      )}
      <div className="msg-scroll" ref={scroller} tabIndex={0} aria-label="Messages">
        {detail.messages.length === 0 ? <Empty className="msg-pad" image={Empty.PRESENTED_IMAGE_SIMPLE} description="No messages yet" /> : (
          <ol className="msg-list">
            {!whole && detail.messages.length > FOLD + 4 && <li className="msg-earlier"><Button size="small" onClick={() => setWhole(true)}>Show {detail.messages.length - FOLD} earlier</Button></li>}
            {grouped.map((g) => (
              <li key={g.day} className="msg-day"><div className="msg-day-label"><span>{dayLabel(g.day)}</span></div>
                <ol className={several ? 'msg-list' : 'msg-list is-single'}>{g.items.map((m) => <MessageItem key={m.id} m={m} mine={m.author_user_id === meta.user.id} onAction={(a, x) => void onAction(a, x)} canEdit={canEdit} canFile={can('document.create') && !t.sensitive} others={detail.others.length > 0} last={m.id === lastEmail} onChanged={() => void changed()} />)}</ol>
              </li>
            ))}
          </ol>
        )}
      </div>
      <AiWords ask={aiAsk} onClose={() => setAiAsk(null)} />
      <Composer key={id} ref={composer} detail={detail} boot={boot} onSent={() => void changed()} onTyping={setTyping} canSend={canEdit} onCall={() => setDialog('log')} />

      <SnoozeDialog open={dialog === 'time'} title="Send at" ok="Save" onClose={() => setDialog(null)} onPick={(iso) => (moving ? move(moving, iso) : undefined)} />
      <ForwardPanel detail={detail} m={passOn} onClose={() => setPassOn(null)} onDone={() => void changed()} />
      {sensitive.dialog}<SnoozeDialog open={dialog === 'snooze'} onClose={() => setDialog(null)} onPick={(iso) => patch({ snoozedUntil: iso }, 'Snoozed')} />
      <MergeDialog open={dialog === 'merge'} onClose={() => setDialog(null)} target={t} onDone={() => void changed()} />
      <LinkDialog open={dialog === 'link'} onClose={() => setDialog(null)} threadId={id} onDone={() => void changed()} />
      <CallDialog open={dialog === 'log'} onClose={() => setDialog(null)} detail={detail} onDone={() => void changed()} />
      <TaskDialog open={dialog === 'task' || dialog === 'calltask'} call={dialog === 'calltask'} onClose={() => setDialog(null)} thread={t} messageId={taskMessage} onDone={() => void changed()} />
      <MemberTodoDialog open={dialog === 'todo'} onClose={() => setDialog(null)} threadId={id} member={t.member_id ? { id: t.member_id, name: t.member_name ?? t.person_name ?? 'Member' } : null} onDone={() => void changed()} />
      <DetailsDrawer open={dialog === 'details'} onClose={() => setDialog(null)} lead={phone && memberId ? <p className="msg-details-lead"><MemberFacts id={memberId} /></p> : undefined} detail={detail} boot={boot} onChanged={() => void changed()} onPatch={patch} />
      <Modal title="Mark as spam" width={480} open={dialog === 'spam'} onCancel={() => setDialog(null)} okText="Mark as spam" onOk={() => { setDialog(null); void patch({ spam: true, blockSender: blockToo }, 'Moved to spam'); }} destroyOnHidden>
        <Checkbox checked={blockToo} onChange={(e) => setBlockToo(e.target.checked)}>Block {sender?.phone ? formatPhone(sender.phone) : sender?.email ?? 'the sender'}. Later messages go to spam.</Checkbox>
      </Modal>
      {adding && <RecordForm object={adding} open onClose={() => setAdding(null)} defaults={adding === 'referral' || adding === 'episode' ? { member_id: t.member_id, conversation_id: id } : { phone: unknown?.phone ?? undefined, email: unknown?.email ?? undefined }} onSaved={(r) => { const kind = adding; setAdding(null); if (r.sensitive_tags && !t.sensitive_tags) void message.success('Saved as a restricted record. This conversation does not name it.'); else void linkNew(kind, r.id); }} />}
      <Modal title="Tags" open={dialog === 'tags'} onCancel={() => setDialog(null)} okText="Save" onOk={() => { setDialog(null); void patch({ tags: tagDraft }, 'Tags saved'); }} destroyOnHidden>
        <Select mode="tags" className="ss-full" value={tagDraft} onChange={setTagDraft} placeholder="Add tags" options={boot.tags.map((x) => ({ value: x, label: x }))} aria-label="Tags" autoFocus />
      </Modal>
      <Modal title="Simulate a reply" open={dialog === 'simulate'} onCancel={() => setDialog(null)} okText="Add reply" okButtonProps={{ disabled: !simText.trim() }} onOk={() => void simulate()} destroyOnHidden>
        <Alert type="info" showIcon className="ss-gap-bottom" title="Test only. Adds a fictional reply. Try STOP, START, or HELP." />
        <Space orientation="vertical" className="ss-full">
          <Select value={simChannel} onChange={setSimChannel} className="ss-full" aria-label="Channel" options={[{ value: 'sms', label: 'Text message' }, { value: 'email', label: 'Email' }, { value: 'secure', label: 'Secure message' }]} />
          <Input.TextArea value={simText} onChange={(e) => setSimText(e.target.value)} autoSize={{ minRows: 3 }} placeholder="Reply text" aria-label="Reply text" />
        </Space>
      </Modal>
    </section>
    {aside && <aside className="msg-aside" aria-label="Details and permissions"><DetailsBody detail={detail} boot={boot} onChanged={() => void changed()} onPatch={patch} /></aside>}
  </>);
});
