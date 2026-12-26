// Side panel of a conversation: the conversation itself, who is on it, what the person allows, and linked records.
import { App, Button, Drawer, Space } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router';
import { api } from '../../lib/api';
import { formatDate, formatDateTime, formatPhone } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { FieldInput, LookupInput, PicklistInput, UserInput } from '../../platform/FieldInput';
import { FieldValue, recordPath } from '../../platform/FieldValue';
import { Icon } from '../../ui/Icon';
import { Facts, Section, Status } from '../../ui/Page';
import { type Bootstrap, errorText, type Thread, type ThreadDetail, useColleagues } from './data';
import { ContactPermissions, useCommunicationLog } from './Permissions';
import { listRecords } from '../../lib/records';

const clock = (t: string) => { const [h = 0, m = 0] = t.split(':').map(Number); return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`; };
const KIND: Record<string, string> = { helper: 'Helper', unknown: 'Not matched' };
/** What to know about the member while answering them: how to reach them safely, open tasks, what is booked, other conversations (COMM-068). */
function AboutMember({ memberId, threadId, shown }: { memberId: string; threadId: string; /** The member writes themself: their contact rules already stand above. */ shown: boolean }) {
  const { can } = useMeta(); const log = useCommunicationLog('member', memberId, true); const rules = log.data?.rules;
  const [since] = useState(() => new Date(Date.now()).toISOString());
  const rows = (object: string, filters: Array<{ field: string; op: string; value: unknown }>, by: string, dir = 'asc') => ({ queryKey: ['messaging', 'about', object, memberId], enabled: can(`${object}.view`), queryFn: () => listRecords(object, { filters: [{ field: 'member_id', op: 'eq', value: memberId }, ...filters], sort: [{ field: by, dir }], pageSize: 5 } as Parameters<typeof listRecords>[1]) });
  // The newest first, so that what was just asked for in this conversation is seen.
  const tasks = useQuery(rows('task', [{ field: 'status', op: 'not_in', value: ['done', 'cancelled'] }], 'created_at', 'desc')); const events = useQuery(rows('calendar_event', [{ field: 'start_at', op: 'gte', value: since }, { field: 'status', op: 'ne', value: 'cancelled' }], 'start_at'));
  // Nothing found is said only when the question was answered.
  const none = (q: { isSuccess: boolean; isError: boolean }, words: string) => (q.isError ? <li className="msg-quiet">Could not be loaded</li> : q.isSuccess ? <li className="msg-quiet">{words}</li> : null);
  const threads = useQuery({ queryKey: ['messaging', 'threads', 'record', 'member', memberId, 'about'], queryFn: () => api<{ threads: Thread[] }>('/api/messaging/threads/query', { json: { memberId, pageSize: 6 } }) });
  const open = tasks.data?.records ?? []; const soon = events.data?.records ?? [];
  const others = (threads.data?.threads ?? []).filter((x) => x.id !== threadId).slice(0, 5);
  return (
    <>
      {rules && !shown && <Section title="Contact rules"><Facts items={[
        ['Safe phone', rules.safe_phone ? formatPhone(rules.safe_phone) : 'None'], ['Voicemail', rules.ok_voicemail === true ? 'Allowed' : 'Do not leave voicemail'],
        ['Call between', rules.quiet_start && rules.quiet_end ? `${clock(rules.quiet_end)} and ${clock(rules.quiet_start)}` : 'Not recorded'], rules.unsafe_to_text ? ['Texts', <Status key="t" tone="bad">Unsafe to text</Status>] : null,
      ]} /></Section>}
      {can('task.view') && <Section title="Open tasks"><ul className="msg-people l-list l-grid l-g4">{open.map((r) => <li key={r.id}><Link to={`/o/task/${r.id}`}>{String(r.subject ?? r._name)}</Link>{r.due_date ? <span className="msg-quiet">Due {formatDate(String(r.due_date))}</span> : null}</li>)}{(tasks.data?.total ?? 0) > open.length && <li><Link to={`/o/member/${memberId}`}>All {tasks.data!.total} open tasks</Link></li>}{open.length === 0 && none(tasks, 'No open tasks')}</ul></Section>}
      {can('calendar_event.view') && <Section title="Upcoming"><ul className="msg-people l-list l-grid l-g4">{soon.map((r) => <li key={r.id}><Link to={`/o/calendar_event/${r.id}`}>{String(r.title ?? r._name)}</Link><span className="msg-quiet">{formatDateTime(String(r.start_at))}</span></li>)}{soon.length === 0 && none(events, 'Nothing booked')}</ul></Section>}
      <Section title="Other conversations"><ul className="msg-people l-list l-grid l-g4">{others.map((x) => <li key={x.id}><Link to={`/inbox?c=${x.id}`}>{x.subject}</Link><span className="msg-quiet">{formatDate(x.last_message_at ?? x.created_at)}</span></li>)}{others.length === 0 && none(threads, 'None')}</ul></Section>
    </>
  );
}

/** The fields an agency added to conversations in Setup. */
function OwnFields({ detail, canEdit, onPatch }: { detail: ThreadDetail; canEdit: boolean; onPatch: (patch: Record<string, unknown>, done?: string) => Promise<void> }) {
  const { object } = useMeta(); const fields = (object('conversation')?.fields ?? []).filter((f) => f.custom); const [changed, setChanged] = useState<Record<string, unknown>>({});
  if (!fields.length) return null; const values = { ...detail.custom, ...changed };
  return (
    <Section title="More about this conversation">
      <Facts items={fields.map((f) => [f.label, canEdit && !f.readOnly ? <FieldInput key={f.key} field={f} value={values[f.key]} onChange={(v: unknown) => setChanged((c) => ({ ...c, [f.key]: v ?? null }))} /> : <FieldValue key={f.key} field={f} record={{ ...values, id: detail.thread.id } as never} />])} />
      {Object.keys(changed).length > 0 && <Button data-saves size="small" className="ss-gap-top" onClick={() => void onPatch({ custom: changed }, 'Saved').then(() => setChanged({}))}>Save</Button>}
    </Section>
  );
}

/** All about a conversation: beside the messages on a wide screen, in a drawer elsewhere (COMM-024). */
export function DetailsBody({ detail, boot, onChanged, onPatch }: { detail: ThreadDetail; boot: Bootstrap; onChanged: () => void; onPatch: (patch: Record<string, unknown>, done?: string) => Promise<void> }) {
  const { message } = App.useApp(); const { can, object: objectDef } = useMeta(); const canEdit = can('conversation.edit'); const t = detail.thread; const [follower, setFollower] = useState<string | undefined>();
  const call = async (run: () => Promise<unknown>, done: string) => { try { await run(); message.success(done); onChanged(); } catch (e) { message.error(errorText(e)); } };
  const staff = detail.participants.filter((p) => p.kind === 'staff'); const outside = detail.participants.filter((p) => p.kind !== 'staff');
  const away = (id: string, name: string) => <Button size="small" type="text" icon={<Icon name="close" />} aria-label={`Remove ${name}`} onClick={() => void call(() => api(`/api/messaging/threads/${t.id}/participants/${id}`, { method: 'DELETE' }), 'Removed')} />;
  const colleagues = useColleagues(t.id, canEdit);
  const add = () => void call(() => api(`/api/messaging/threads/${t.id}/participants`, { json: { userId: follower } }), 'Added').then(() => setFollower(undefined));
  return (
    <>
      <Section title="Conversation"><Facts items={[
        ['Category', canEdit ? <PicklistInput key="c" aria-label="Category" picklist="conversation_category" value={t.category ?? undefined} onChange={(v) => void onPatch({ category: (v as string) ?? null })} /> : t.category ?? 'None'],
        t.member_id ? ['Episode', canEdit ? <LookupInput key="e" aria-label="Episode" object="episode" value={t.episode_id ?? undefined} filters={[{ field: 'member_id', op: 'eq', value: t.member_id }]} onChange={(v) => void onPatch({ episodeId: (v as string) || null })} placeholder="None" /> : detail.links.find((l) => l.object === 'episode')?.name ?? 'None'] : null,
        ['Team inbox', detail.queue?.name ?? 'None'], detail.queue?.first_response_minutes ? ['Reply within', `${detail.queue.first_response_minutes} min`] : null, ['Started', formatDateTime(t.created_at)], ['Messages', String(t.message_count ?? 0)],
      ]} /></Section>
      <OwnFields detail={detail} canEdit={canEdit} onPatch={onPatch} />
      <Section title="People">
        <ul className="msg-people l-list l-grid l-g4">
          {outside.map((p) => <li key={p.id}><span className="msg-inline">{p.ref_object && p.ref_id ? <Link to={recordPath(p.ref_object, p.ref_id)}>{p.name}</Link> : <strong>{p.name}</strong>}<Status tone={p.kind === 'unknown' ? 'warn' : 'none'}>{KIND[p.kind] ?? p.kind[0]!.toUpperCase() + p.kind.slice(1)}</Status>{p.last_read_at && <span className="msg-quiet">Read {formatDateTime(p.last_read_at)}</span>}</span>{canEdit && outside.length > 1 && away(p.id, p.name)}</li>)}
          {outside.length === 0 && <li className="msg-quiet">No one outside the agency</li>}
        </ul>
      </Section>
      {t.member_id && !t.sensitive && <AboutMember memberId={t.member_id} threadId={t.id} shown={detail.person?.id === t.member_id} />}
      {detail.person && <ContactPermissions object={detail.person.object} id={detail.person.id} canEdit={canEdit} onChanged={onChanged} />}
      <Section title="Followers">
        <ul className="msg-people l-list l-grid l-g4">{staff.map((p) => <li key={p.id}><span>{p.name}</span>{canEdit && staff.length > 1 && away(p.id, p.name)}</li>)}</ul>
        {canEdit && <Space.Compact className="ss-full ss-gap-top"><UserInput aria-label="Add staff" only={colleagues.data?.ids ?? []} value={follower} onChange={(v) => setFollower(v as string | undefined)} /><Button disabled={!follower} onClick={add}>Add</Button></Space.Compact>}
      </Section>
      <Section title="Linked records">
        <ul className="msg-people l-list l-grid l-g4">
          {detail.links.map((l) => <li key={`${l.object}:${l.record_id}`}><span className="msg-inline"><Link to={l.object === 'task' ? `/o/task/${l.record_id}` : recordPath(l.object, l.record_id)}>{l.name ?? 'Record'}</Link><Status tone="none">{objectDef(l.object)?.label ?? 'Record'}</Status></span>{canEdit && <Button size="small" type="text" icon={<Icon name="close" />} aria-label="Remove link" onClick={() => void call(() => api(`/api/messaging/threads/${t.id}/links/${l.object}/${l.record_id}`, { method: 'DELETE' }), 'Link removed')} />}</li>)}
          {detail.links.length === 0 && <li className="msg-quiet">No linked records</li>}
        </ul>
      </Section>
      {boot.connections.some((c) => !c.connected) && <p className="msg-quiet">{boot.connections.filter((c) => !c.connected).map((c) => c.message).join(' ')}</p>}
    </>
  );
}
export function DetailsDrawer({ open, onClose, ...rest }: { open: boolean; onClose: () => void } & Parameters<typeof DetailsBody>[0]) {
  return <Drawer title="Details and permissions" open={open} onClose={onClose} size={520} destroyOnHidden><DetailsBody {...rest} /></Drawer>;
}
