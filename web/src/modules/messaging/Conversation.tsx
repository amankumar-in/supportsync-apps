// One conversation: who it is with, every message in order (texts, email, secure messages, notes and
// what staff did), and the reply box.
import {
  ArrowLeftOutlined, CheckOutlined, ClockCircleOutlined, EllipsisOutlined, ExclamationCircleOutlined, InfoCircleOutlined, LinkOutlined, ReloadOutlined, UserSwitchOutlined, WarningOutlined,
} from '@ant-design/icons';
import { Alert, App, Avatar, Button, Dropdown, Empty, Input, Modal, Popover, Result, Select, Skeleton, Space, Tag, Tooltip, Typography } from 'antd';
import dayjs from 'dayjs';
import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router';
import { api } from '../../lib/api';
import { formatPhone, initials } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { recordPath } from '../../platform/FieldValue';
import { Attachments, BodyText, channelIcon, SlaTag } from './Bits';
import { Composer, type ComposerHandle } from './Composer';
import { DetailsDrawer } from './Details';
import { LinkDialog, MergeDialog, SnoozeDialog, TaskDialog } from './Dialogs';
import { type Bootstrap, CHANNEL_LABELS, dayLabel, errorText, fullWhen, type Message, MESSAGE_STATUS, type Participant, STATUS_LABELS, type ThreadDetail, useRefreshMessaging, useThread } from './data';

export interface ConversationHandle { reply: () => void; note: () => void; assign: () => void; close: () => void; snooze: () => void; unread: () => void }

function AssignMenu({ detail, boot, onPatch, open, onOpenChange }: { detail: ThreadDetail; boot: Bootstrap; onPatch: (patch: Record<string, unknown>, done?: string) => Promise<void>; open: boolean; onOpenChange: (open: boolean) => void }) {
  const { meta } = useMeta();
  const t = detail.thread;
  const people = meta.people.filter((p) => p.status === 'active');
  const content = (
    <div className="msg-assign">
      <Typography.Text type="secondary">Person</Typography.Text>
      <Select autoFocus showSearch={{ optionFilterProp: 'label' }} allowClear placeholder="Nobody" className="ss-full" value={t.assignee_id ?? undefined} aria-label="Assign to a person"
        options={[{ value: meta.user.id, label: `${meta.user.name} (me)` }, ...people.filter((p) => p.id !== meta.user.id).map((p) => ({ value: p.id, label: p.name }))]}
        onChange={(v) => { onOpenChange(false); void onPatch({ assigneeId: v ?? null }, v ? 'Assigned' : 'Assignee removed'); }} />
      <Typography.Text type="secondary">Team inbox</Typography.Text>
      <Select allowClear placeholder="None" className="ss-full" value={t.queue_id ?? undefined} aria-label="Move to a team inbox" options={boot.queues.filter((q) => q.active !== false).map((q) => ({ value: q.id, label: q.name }))}
        onChange={(v) => { onOpenChange(false); void onPatch({ queueId: v ?? null }, 'Moved'); }} />
      <Typography.Text type="secondary" className="msg-assign-note">If the person is away, it goes to their cover person or back to the team inbox.</Typography.Text>
    </div>
  );
  return (
    <Popover trigger="click" placement="bottomRight" content={content} open={open} onOpenChange={onOpenChange} destroyOnHidden>
      <Button icon={<UserSwitchOutlined />}>{t.assignee_name ? t.assignee_name.split(' ')[0] : t.queue_name ?? 'Assign'}</Button>
    </Popover>
  );
}

function MessageItem({ m, mine, participants, onAction, canEdit }: { m: Message; mine: boolean; participants: Participant[]; onAction: (action: 'task' | 'cancel' | 'retry', m: Message) => void; canEdit: boolean }) {
  if (m.channel === 'event') return <li className="msg-event"><span>{m.body}</span> <time dateTime={m.created_at} title={fullWhen(m.created_at)}>{dayjs(m.created_at).format('h:mm A')}</time></li>;
  const status = MESSAGE_STATUS[m.status];
  const outsideChannel = m.channel === 'sms' || m.channel === 'email';
  const shown = m.direction === 'out' && outsideChannel ? m.outside_body ?? m.body : m.body;
  const recipient = participants.find((p) => p.id === m.recipient_participant_id);
  const read = m.direction === 'out' && m.channel === 'secure' && recipient?.last_read_at && new Date(recipient.last_read_at) >= new Date(m.created_at) ? recipient.last_read_at : null;
  const simulated = m.meta?.simulated === true;
  const kind = m.channel === 'note' ? 'note' : m.direction === 'in' ? 'in' : 'out';
  return (
    <li className={`msg-item msg-item-${kind} ${m.status === 'blocked' || m.status === 'failed' ? 'msg-item-stopped' : ''}`}>
      {kind !== 'out' && <Avatar size="small" className="msg-avatar">{initials(m.author_name ?? '?')}</Avatar>}
      <div className="msg-bubble-wrap">
        <div className="msg-meta">
          <span className="msg-author">{kind === 'note' ? `Note by ${m.author_name ?? 'staff'}` : mine ? 'You' : m.author_name ?? 'Unknown'}</span>
          <span className="msg-meta-channel">{channelIcon(m.channel)} {CHANNEL_LABELS[m.channel]}{m.direction === 'out' && m.to_address ? ` to ${m.channel === 'sms' ? formatPhone(m.to_address) : m.to_address}` : ''}</span>
          <time dateTime={m.created_at} title={fullWhen(m.created_at)}>{dayjs(m.created_at).format('h:mm A')}</time>
        </div>
        <div className="msg-bubble">
          {m.subject && m.channel === 'email' ? <div className="msg-bubble-subject">{m.subject}</div> : null}
          <BodyText text={shown} />
          <Attachments items={m.attachments} />
        </div>
        {m.direction === 'out' && outsideChannel && m.outside_body && m.body && m.outside_body !== m.body && !m.outside_body.includes(m.body) ? <div className="msg-inner-note">Written by staff (not sent): “{m.body}”</div> : null}
        <div className="msg-foot">
          {m.direction === 'out' && status && m.channel !== 'note' ? <Tag color={status.color} variant="filled">{status.label}{m.status === 'scheduled' && m.scheduled_at ? ` until ${dayjs(m.scheduled_at).format('ddd h:mm A')}` : ''}</Tag> : null}
          {simulated ? <Tooltip title="Texting or email is not connected yet. Nothing left this computer."><Tag color="warning" variant="filled">Simulated</Tag></Tooltip> : null}
          {m.urgent_reason ? <Tooltip title={`Reason: ${m.urgent_reason}`}><Tag color="orange" variant="filled">Urgent, sent in quiet hours</Tag></Tooltip> : null}
          {m.meta?.shared_phone === true ? <Tooltip title="Other people have this phone number on their record too."><Tag variant="filled">Shared phone</Tag></Tooltip> : null}
          {m.meta?.keyword === 'confirm' ? <Tag color="green" variant="filled">Replied 1 (confirm)</Tag> : m.meta?.keyword === 'change' ? <Tag color="gold" variant="filled">Replied 2 (change)</Tag> : null}
          {read ? <span className="msg-read"><CheckOutlined /> Read {dayjs(read).format('MMM D, h:mm A')}</span> : null}
          {canEdit && m.status === 'scheduled' ? <Button size="small" type="link" onClick={() => onAction('cancel', m)}>Cancel</Button> : null}
          {canEdit && m.status === 'failed' ? <Button size="small" type="link" icon={<ReloadOutlined />} onClick={() => onAction('retry', m)}>Try again</Button> : null}
          {canEdit && m.channel !== 'note' && m.direction === 'in' ? <Button size="small" type="link" className="msg-hover-action" onClick={() => onAction('task', m)}>Make a task</Button> : null}
        </div>
        {m.reasons?.length > 0 && m.status !== 'sent' && m.status !== 'delivered' ? (
          <div className={m.status === 'scheduled' ? 'msg-why msg-why-hold' : 'msg-why'} role="note">
            <strong>{m.status === 'scheduled' ? 'Why it is waiting' : m.status === 'failed' ? 'Why it was not delivered' : 'Why it was not sent'}</strong>
            <ul className="msg-reasons">{m.reasons.map((r) => <li key={r}>{r}</li>)}</ul>
          </div>
        ) : null}
      </div>
    </li>
  );
}

export const Conversation = forwardRef<ConversationHandle, { id: string; boot: Bootstrap; onBack?: () => void; onChanged: () => void; embedded?: boolean }>(function Conversation({ id, boot, onBack, onChanged, embedded }, ref) {
  const { message, modal } = App.useApp();
  const { meta, can } = useMeta();
  const refresh = useRefreshMessaging();
  const { data: detail, isLoading, error, refetch } = useThread(id);
  const composer = useRef<ComposerHandle>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const [dialog, setDialog] = useState<null | 'snooze' | 'merge' | 'link' | 'task' | 'details' | 'tags' | 'simulate'>(null);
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
  useEffect(() => { scroller.current?.scrollTo({ top: scroller.current.scrollHeight }); }, [id, count]);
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
    for (const m of detail?.messages ?? []) {
      const day = dayjs(m.created_at).format('YYYY-MM-DD');
      if (days[days.length - 1]?.day !== day) days.push({ day, items: [] });
      days[days.length - 1]!.items.push(m);
    }
    return days;
  }, [detail?.messages]);

  if (isLoading) return <div className="msg-conversation"><Skeleton active paragraph={{ rows: 8 }} className="msg-pad" /></div>;
  if (error || !detail) return <div className="msg-conversation"><Result status="warning" title="This conversation could not be opened" subTitle={errorText(error, 'It may have been removed, or your role may not include it.')} extra={onBack ? <Button onClick={onBack}>Back to the list</Button> : undefined} /></div>;

  const t = detail.thread;
  const replying = others.filter((o) => o.state === 'replying');
  const viewing = others.filter((o) => o.state === 'viewing');
  const onAction = async (action: 'task' | 'cancel' | 'retry', m: Message) => {
    if (action === 'task') { setTaskMessage(m.id); setDialog('task'); return; }
    try { await api(`/api/messaging/messages/${m.id}/${action}`, { json: {} }); message.success(action === 'cancel' ? 'Message cancelled' : 'Trying again'); await changed(); }
    catch (e) { message.error(errorText(e)); }
  };
  const simulate = async () => {
    try { await api('/api/messaging/dev/inbound', { json: { channel: simChannel, threadId: id, body: simText } }); setDialog(null); setSimText(''); message.success('Fictional reply added'); await changed(); }
    catch (e) { message.error(errorText(e)); }
  };
  const more = [
    { key: 'details', label: 'Details and permissions', icon: <InfoCircleOutlined /> },
    ...(canEdit ? [
      { key: 'pending', label: t.status === 'pending' ? 'Mark as open' : 'Mark as waiting on member' },
      { key: 'priority', label: 'Priority', children: (meta.picklists.find((p) => p.key === 'priority')?.options ?? []).map((o) => ({ key: `priority:${o.value}`, label: o.label + (o.value === t.priority ? ' ✓' : '') })) },
      { key: 'tags', label: 'Tags' }, { key: 'unread', label: 'Mark as unread' }, { type: 'divider' as const },
      { key: 'link', label: 'Link to a record', icon: <LinkOutlined /> }, { key: 'merge', label: 'Merge another conversation into this one' }, { key: 'task', label: 'Make a task' },
      { key: 'sensitive', label: t.sensitive ? 'Remove the sensitive mark' : 'Mark as sensitive' },
      ...(boot.devTools ? [{ type: 'divider' as const }, { key: 'simulate', label: 'Simulate a reply (testing only)' }] : []),
    ] : []),
  ];
  const onMore = (key: string) => {
    if (key === 'details' || key === 'link' || key === 'merge' || key === 'simulate') setDialog(key);
    else if (key === 'task') { setTaskMessage(null); setDialog('task'); }
    else if (key === 'tags') { setTagDraft(t.tags ?? []); setDialog('tags'); }
    else if (key === 'pending') void patch({ status: t.status === 'pending' ? 'open' : 'pending' });
    else if (key === 'sensitive') modal.confirm({ title: t.sensitive ? 'Remove the sensitive mark?' : 'Mark this conversation as sensitive?', content: t.sensitive ? 'Previews will show in lists again and texts may carry operational wording.' : 'Previews are hidden in lists. Texts and email can only say “Please call us”.', okText: 'Yes', onOk: () => patch({ sensitive: !t.sensitive }) });
    else if (key === 'unread') void api(`/api/messaging/threads/${id}/read`, { json: { read: false } }).then(() => { message.success('Marked as unread'); void refresh(); });
    else if (key.startsWith('priority:')) void patch({ priority: key.slice(9) });
  };

  return (
    <section className={`msg-conversation ${embedded ? 'msg-conversation-embedded' : ''}`} aria-label={`Conversation: ${t.subject}`}>
      <header className="msg-conv-head">
        {onBack && <Button type="text" icon={<ArrowLeftOutlined />} onClick={onBack} aria-label="Back to the list" className="msg-back" />}
        <div className="msg-conv-title">
          <Typography.Title level={5} className="msg-conv-subject" editable={canEdit ? { onChange: (v) => { if (v.trim() && v !== t.subject) void patch({ subject: v }); }, tooltip: 'Rename' } : false}>{t.subject}</Typography.Title>
          <div className="msg-conv-sub">
            {detail.person ? <Link to={recordPath(detail.person.object, detail.person.id)}>{detail.person.name}</Link> : <span>{t.external_address ? (t.external_address.includes('@') ? t.external_address : formatPhone(t.external_address)) : 'Nobody yet'}</span>}
            {detail.person?.kind === 'helper' && detail.person.memberName ? <span> · helper for {detail.person.memberId ? <Link to={recordPath('member', detail.person.memberId)}>{detail.person.memberName}</Link> : detail.person.memberName}</span> : null}
            <Tag color={t.status === 'open' ? 'blue' : t.status === 'pending' ? 'gold' : 'default'} variant="filled">{STATUS_LABELS[t.status]}</Tag>
            {t.priority === 'urgent' || t.priority === 'high' ? <Tag color={t.priority === 'urgent' ? 'red' : 'orange'} variant="filled">{t.priority === 'urgent' ? 'Urgent' : 'High'}</Tag> : null}
            {t.sensitive ? <Tag color="red" variant="filled">Sensitive</Tag> : null}
            {t.snoozed && t.snoozed_until ? <Tag icon={<ClockCircleOutlined />} variant="filled">Snoozed until {dayjs(t.snoozed_until).format('ddd h:mm A')}</Tag> : null}
            <SlaTag sla={t.sla} />
            {(t.tags ?? []).map((tag) => <Tag key={tag} variant="outlined">{tag}</Tag>)}
          </div>
        </div>
        <Space size={6} className="msg-conv-actions" wrap>
          {canEdit && <AssignMenu detail={detail} boot={boot} onPatch={patch} open={assignOpen} onOpenChange={setAssignOpen} />}
          {canEdit && (t.snoozed ? <Button onClick={() => void patch({ snoozedUntil: null }, 'Snooze ended')}>End snooze</Button> : <Tooltip title="Snooze (s)"><Button icon={<ClockCircleOutlined />} onClick={() => setDialog('snooze')} aria-label="Snooze" /></Tooltip>)}
          {canEdit && <Button type={t.status === 'closed' ? 'default' : 'primary'} ghost={t.status !== 'closed'} icon={<CheckOutlined />} onClick={() => void patch({ status: t.status === 'closed' ? 'open' : 'closed' }, t.status === 'closed' ? 'Reopened' : 'Closed')}>{t.status === 'closed' ? 'Reopen' : 'Close'}</Button>}
          <Dropdown trigger={['click']} menu={{ items: more, onClick: ({ key }) => onMore(key) }}><Button icon={<EllipsisOutlined />} aria-label="More actions" /></Dropdown>
        </Space>
      </header>
      {detail.person?.safetyHold && <Alert type="error" banner showIcon icon={<WarningOutlined />} title="Safety hold. Do not contact helpers. Texts and email may only say “Please call us”." />}
      {!detail.person && t.external_address && <Alert type="warning" banner showIcon title="This phone number or email is not matched to a person." description="Find out who it is, then link the conversation to their record. Replies by text or email stay off until then." action={canEdit ? <Button size="small" onClick={() => setDialog('link')}>Link to a record</Button> : undefined} />}
      {(replying.length > 0 || viewing.length > 0) && (
        <div className={`msg-collision ${replying.length ? 'msg-collision-replying' : ''}`} role="status">
          <ExclamationCircleOutlined /> {replying.length ? `${replying.map((o) => o.user_name ?? 'Someone').join(', ')} ${replying.length === 1 ? 'is' : 'are'} writing a reply. Check with them before you send.` : `${viewing.map((o) => o.user_name ?? 'Someone').join(', ')} ${viewing.length === 1 ? 'is' : 'are'} also looking at this.`}
        </div>
      )}
      <div className="msg-scroll" ref={scroller} tabIndex={0} aria-label="Messages">
        {detail.messages.length === 0 ? <Empty className="msg-pad" image={Empty.PRESENTED_IMAGE_SIMPLE} description="No messages yet. Write the first one below." /> : (
          <ol className="msg-list">
            {grouped.map((g) => (
              <li key={g.day} className="msg-day"><div className="msg-day-label"><span>{dayLabel(g.day)}</span></div>
                <ol className="msg-list">{g.items.map((m) => <MessageItem key={m.id} m={m} mine={m.author_user_id === meta.user.id} participants={detail.participants} onAction={(a, x) => void onAction(a, x)} canEdit={canEdit} />)}</ol>
              </li>
            ))}
          </ol>
        )}
      </div>
      <Composer ref={composer} detail={detail} boot={boot} onSent={() => void changed()} onTyping={setTyping} canSend={canEdit} />

      <SnoozeDialog open={dialog === 'snooze'} onClose={() => setDialog(null)} onPick={(iso) => patch({ snoozedUntil: iso }, 'Snoozed')} />
      <MergeDialog open={dialog === 'merge'} onClose={() => setDialog(null)} target={t} onDone={() => void changed()} />
      <LinkDialog open={dialog === 'link'} onClose={() => setDialog(null)} threadId={id} onDone={() => void changed()} />
      <TaskDialog open={dialog === 'task'} onClose={() => setDialog(null)} thread={t} messageId={taskMessage} onDone={() => void changed()} />
      <DetailsDrawer open={dialog === 'details'} onClose={() => setDialog(null)} detail={detail} boot={boot} onChanged={() => void changed()} onPatch={patch} />
      <Modal title="Tags" open={dialog === 'tags'} onCancel={() => setDialog(null)} okText="Save" onOk={() => { setDialog(null); void patch({ tags: tagDraft }, 'Tags saved'); }} destroyOnHidden>
        <Select mode="tags" className="ss-full" value={tagDraft} onChange={setTagDraft} placeholder="Type a tag and press Enter" options={boot.tags.map((x) => ({ value: x, label: x }))} aria-label="Tags" autoFocus />
      </Modal>
      <Modal title="Simulate a reply" open={dialog === 'simulate'} onCancel={() => setDialog(null)} okText="Add reply" okButtonProps={{ disabled: !simText.trim() }} onOk={() => void simulate()} destroyOnHidden>
        <Alert type="info" showIcon className="ss-gap-bottom" title="For testing only. Adds a fictional reply as if the person had written back. Try STOP, START or HELP as a text." />
        <Space orientation="vertical" className="ss-full">
          <Select value={simChannel} onChange={setSimChannel} className="ss-full" aria-label="Channel" options={[{ value: 'sms', label: 'Text message' }, { value: 'email', label: 'Email' }, { value: 'secure', label: 'Secure message' }]} />
          <Input.TextArea value={simText} onChange={(e) => setSimText(e.target.value)} autoSize={{ minRows: 3 }} placeholder="What the person writes" aria-label="Reply text" />
        </Space>
      </Modal>
    </section>
  );
});
