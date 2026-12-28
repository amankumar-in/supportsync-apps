// The messages of a record. On a member it is the place "Messages": the conversations as rows with their last words, beside them in plain words what the person allows, and, looked at seldom,
// what was stopped and why, notices, calls and opt-outs as rows that open alone. The same part stands on a lead, a contact, an organization, a referral and a claim, with what each of them has.
// Precedents, looked at on Mobbin on 2026-12-28: Airbnb's messages (last words, unread first), Intercom's person beside a conversation; the contact permissions panel of care CRMs.
import { useQuery } from '@tanstack/react-query';
import { Button, Drawer, Skeleton } from 'antd';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { api } from '../../lib/api';
import { useAsked } from '../../lib/asked';
import { formatDateTime, nearDays } from '../../lib/format';
import { memberAddress } from '../../lib/member-places';
import { useMeta } from '../../lib/meta';
import type { ObjectDef, RecordRow } from '../../lib/types';
import { PlaceActions, useInPlace } from '../../platform/Places';
import { Rows, type RowItem } from '../../ui/Cards';
import { Icon, type IconName } from '../../ui/Icon';
import { MoreActions, Nothing, Notice, Panel, Status, type Tone } from '../../ui/Page';
import { shownAddress } from './Agreements';
import { SlaTag } from './Bits';
import { ComposeWindow } from './ComposeWindow';
import { Conversation } from './Conversation';
import { CHANNEL_LABELS, MESSAGE_STATUS, OPT_OUT_METHODS, shortWhen, STATUS_LABELS, type Thread, useBootstrap, useRefreshMessaging } from './data';
import { DiscussDialog } from './Dialogs';
import { OutsideSummary } from './OutsideSummary';
import { type CommunicationLog, ContactPermissions, useCommunicationLog, WhatIsAllowed } from './Permissions';
import '../../styles/messaging.css';
import '../../styles/member-contact.css';

const TONE: Record<string, Tone> = { delivered: 'good', failed: 'bad', blocked: 'bad', scheduled: 'warn' }; const PEOPLE = ['member', 'member_contact', 'contact', 'lead'];
const SIGN: Record<string, IconName> = { sms: 'chat', email: 'mail', secure: 'lock', note: 'group', call: 'phone', voicemail: 'phone', fax: 'print' }; const sign = (channel: string | null | undefined): IconName => SIGN[channel ?? ''] ?? 'chat';
/** What opens alone, by its word in the address (?msg=): links of a stopped message lead to the permissions. */
type Part = 'permissions' | 'stopped' | 'other' | 'calls' | 'consent'; const TITLES: Record<Part, string> = { permissions: 'What may be sent', stopped: 'Messages that were stopped', other: 'Notices', calls: 'Calls', consent: 'Opt-outs' };

/** The seldom lists, each as rows: when, what, and why. */
function PartRows({ part, log }: { part: Exclude<Part, 'permissions'>; log: CommunicationLog }) {
  const { option } = useMeta(); const channel = (c: string) => CHANNEL_LABELS[c] ?? c; const when = (at: string) => nearDays(formatDateTime(at));
  const items: RowItem[] = part === 'stopped' ? log.blocked.map((x) => ({ key: x.id, icon: sign(x.channel), tone: 'none', title: `${channel(x.channel)}, ${when(x.created_at)}`, note: <><span>{x.reasons.join(' ')}</span><span>{x.by_name ? `Tried by ${x.by_name}` : 'Sent by the system'}</span></>, end: <Status tone={x.outcome === 'held' ? 'warn' : 'bad'}>{x.outcome === 'held' ? 'Held' : 'Not sent'}</Status> }))
    : part === 'other' ? log.other.map((x) => ({ key: x.id, icon: sign(x.channel), tone: 'none', title: x.subject || channel(x.channel), note: <><span>{x.body}</span><span>{when(x.created_at)}{x.error ? `, ${x.error}` : ''}</span></>, end: <><Status tone={TONE[x.status] ?? 'none'}>{MESSAGE_STATUS[x.status]?.label ?? 'Not known'}</Status>{x.simulated === 'true' && <> <Status tone="warn">Simulated</Status></>}</> }))
      : part === 'calls' ? log.calls.map((x) => ({ key: x.id, icon: 'phone', tone: 'none', title: `${x.direction === 'in' ? 'Incoming' : 'Outgoing'}, ${(x.outcome_label ?? option('outreach_outcome', x.outcome)?.label ?? 'not recorded').toLowerCase()}`, note: <><span>{[when(x.attempted_at), x.duration_minutes !== null && `${x.duration_minutes} min`, x.contact_used && shownAddress('sms', x.contact_used), x.by_name].filter(Boolean).join(', ')}</span>{x.comment && <span className="mc-said">{x.comment}</span>}</> }))
        : log.consent.map((x) => ({ key: x.id, icon: x.action === 'stop' ? 'failed' : 'ok', tone: x.action === 'stop' ? 'warn' : 'none', title: `${x.action === 'stop' ? `Opted out of ${x.channel === 'sms' ? 'texts' : 'email'}` : x.action === 'start' ? `Opted back in to ${x.channel === 'sms' ? 'texts' : 'email'}` : 'Asked for help'}${x.keyword ? ` (${x.keyword})` : ''}`,
          note: [when(x.created_at), shownAddress(x.channel, x.address), x.source === 'staff' ? OPT_OUT_METHODS[x.method ?? ''] ?? 'Recorded by staff' : x.source === 'link' ? 'Unsubscribe link' : x.source === 'simulator' ? 'Simulated reply' : 'Their reply', x.applied_at && 'applied at once'].filter(Boolean).join(', ') }));
  return items.length ? <Rows items={items} /> : <Nothing title="Nothing here" />;
}

export function RecordMessages({ record, def }: { record: RecordRow; def: ObjectDef }) {
  const { can } = useMeta(); const placed = useInPlace(); const navigate = useNavigate(); const [params, setParams] = useSearchParams(); const member = def.key === 'member'; const isPerson = PEOPLE.includes(def.key); const { data: boot } = useBootstrap(); const refresh = useRefreshMessaging();
  const [asked, stop, write] = useAsked('message'); const [discussing, setDiscussing] = useState(false); const [summing, setSumming] = useState(false);
  const put = (key: string, value: string | null) => setParams((was) => { const next = new URLSearchParams(was); if (value) next.set(key, value); else next.delete(key); return next; }, { replace: true }); const openId = params.get('conversation'); const part = Object.keys(TITLES).includes(params.get('msg') ?? '') ? params.get('msg') as Part : null;
  const query = member ? { memberId: record.id, pageSize: 50 } : { linkedObject: def.key, linkedId: record.id, pageSize: 50 };
  const list = useQuery({ queryKey: ['messaging', 'threads', 'record', def.key, record.id], queryFn: () => api<{ threads: Thread[]; total: number }>('/api/messaging/threads/query', { json: query }), enabled: can('conversation.view') }); const log = useCommunicationLog(def.key, record.id, isPerson && can('conversation.view')); const threads = list.data?.threads ?? [];
  const name = String(record._name ?? def.label); const said = isPerson ? String(record.preferred_name || record.first_name || name) : name; const mayWrite = isPerson && can('conversation.create'); const close = () => { put('conversation', null); void list.refetch(); };
  // Whoever may not write is not left with a word in the address that opens nothing.
  useEffect(() => { if (asked && !mayWrite) stop(); }, [asked, mayWrite]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!can('conversation.view')) return <Nothing title="Your role does not see messages">An administrator can change that.</Nothing>;

  const first = threads.find((t) => t.unread);
  const row = (t: Thread): RowItem => ({
    key: t.id, icon: sign(t.channel), tone: t.unread ? 'coral' : 'none', next: t === first, title: <>{t.subject}{t.unread && <> <Status tone="info">New</Status></>}</>, onClick: () => put('conversation', t.id),
    note: <><span className="mc-last">{t.sensitive ? 'Sensitive: open it to read' : t.last_preview || 'No words yet'}</span><span>{[CHANNEL_LABELS[t.channel ?? ''], t.assignee_name ?? t.queue_name ?? 'nobody has it yet', t.status !== 'open' && STATUS_LABELS[t.status]?.toLowerCase()].filter(Boolean).join(', ')} <SlaTag sla={t.sla} /></span></>,
    end: shortWhen(t.last_message_at ?? t.created_at), actions: <MoreActions label={`More for ${t.subject}`} items={[{ key: 'o', label: 'Open', onClick: () => put('conversation', t.id) }, { key: 'i', label: 'Open in the Inbox', onClick: () => void navigate(`/inbox?c=${t.id}`) }]} />,
  });
  const more = member && can('conversation.create') ? [{ key: 'd', label: 'Talk about it with the team', onClick: () => setDiscussing(true) }, ...(can('disclosure.create') ? [{ key: 's', label: 'Send a secure summary to somebody outside', onClick: () => setSumming(true) }] : [])] : [];
  const none = Boolean(list.data) && !threads.length;
  const tools = <>{mayWrite && !none && <Button type="primary" icon={<Icon name="plus" />} onClick={write}>Write a message</Button>}{more.length > 0 && <MoreActions items={more} />}</>;
  // Our own calls all stand on Calls and contacts, so the row leads there. Calls that came in stand only in the conversations: with one of them the row opens the list of both.
  const l = log.data; const ours = l?.calls.every((x) => x.direction !== 'in'); const seldom: Array<{ part: Part; n: number; icon: IconName; note: string }> = l ? [
    { part: 'stopped', n: l.blocked.length, icon: 'failed', note: 'What was not sent, and the reason' }, ...(member ? [{ part: 'other' as const, n: l.other.length, icon: 'bell' as const, note: 'Reminders and other messages of the system' }, { part: 'calls' as const, n: l.calls.length, icon: 'phone' as const, note: 'In and out' }] : []), { part: 'consent', n: l.consent.length, icon: 'hand', note: 'When the person said stop, and when they came back' },
  ] : [];
  return (
    <div className="plc-stack mc-place">
      {placed ? <PlaceActions>{tools}</PlaceActions> : ((mayWrite && !none) || more.length > 0) && <div className="mc-tools">{tools}</div>}
      <Notice of={[l?.person?.safetyHold && { tone: 'bad', title: 'Safety hold: do not contact helpers', why: 'Texts and email may only say “Please call us”.' }]} />
      <div className={isPerson ? 'plc-two' : undefined}>
        <div className="plc-stack">
          <Panel title={none ? undefined : 'Conversations'} count={list.data?.total || undefined} extra={threads.length > 0 && <Link to="/inbox">Inbox</Link>}>
            {list.isLoading ? <Skeleton active paragraph={{ rows: 5 }} /> : list.error ? <Nothing title="The conversations could not be loaded" action={<Button onClick={() => void list.refetch()}>Try again</Button>}>{list.error.message}</Nothing>
              : threads.length ? <Rows items={[...threads].sort((x, y) => Number(Boolean(y.unread)) - Number(Boolean(x.unread))).map(row)} /> : <Nothing sign="chat" title="No conversations yet" action={mayWrite && <Button onClick={write}>Write a message</Button>}>{isPerson ? `Texts, emails and secure messages with ${said} show here.` : 'Conversations that are linked to this record show here.'}</Nothing>}
          </Panel>
          {seldom.some((x) => x.n > 0) && <Panel><Rows label="More" items={seldom.filter((x) => x.n > 0).map((x) => ({ key: x.part, icon: x.icon, tone: 'none', title: TITLES[x.part], note: x.note, end: String(x.n), ...(x.part === 'calls' && ours ? { to: memberAddress(record.id, 'calls') } : { onClick: () => put('msg', x.part) }) }))} /></Panel>}
        </div>
        {isPerson && <WhatIsAllowed object={def.key} id={record.id} name={said} onChange={() => put('msg', 'permissions')} />}
      </div>
      <Drawer open={part !== null} size={640} title={part ? TITLES[part] : ''} rootClassName="mc-drawer" onClose={() => put('msg', null)} destroyOnHidden>
        {part === 'permissions' ? <ContactPermissions object={def.key} id={record.id} canEdit={can('conversation.edit')} onChanged={() => void refresh()} /> : part && (l ? <>{part === 'calls' && member && <p className="mc-quiet"><Link to={memberAddress(record.id, 'calls')}>Every contact, with its note</Link></p>}<PartRows part={part} log={l} /></> : <Skeleton active />)}
      </Drawer>
      <Drawer open={Boolean(openId)} onClose={close} size="large" title={null} closable={false} className="msg-thread-drawer" destroyOnHidden>
        {openId && boot && <Conversation id={openId} boot={boot} embedded onBack={close} onChanged={() => void list.refetch()} />}
      </Drawer>
      <DiscussDialog open={discussing} onClose={() => setDiscussing(false)} member={{ id: record.id, name }} onDone={(id) => { void list.refetch(); put('conversation', id); }} />
      <ComposeWindow open={asked && mayWrite} onClose={stop} boot={boot} preset={isPerson ? { object: def.key, id: record.id, name } : null} onSent={(id) => { void list.refetch(); setParams((was) => { const next = new URLSearchParams(was); next.delete('add'); next.set('conversation', id); return next; }, { replace: true }); }} />
      {summing && <OutsideSummary memberId={record.id} onClose={() => setSumming(false)} onSent={() => void refresh()} />}
    </div>
  );
}
