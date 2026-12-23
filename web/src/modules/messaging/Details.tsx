// Side panel of a conversation: the conversation itself, who is on it, what the person allows, and linked records.
import { App, Button, Drawer, Space } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { api } from '../../lib/api';
import { formatDateTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { PicklistInput, UserInput } from '../../platform/FieldInput';
import { recordPath } from '../../platform/FieldValue';
import { Icon } from '../../ui/Icon';
import { Facts, Section, Status } from '../../ui/Page';
import { type Bootstrap, errorText, type ThreadDetail } from './data';
import { ContactPermissions } from './Permissions';

const KIND: Record<string, string> = { helper: 'Helper', unknown: 'Not matched' };
export function DetailsDrawer({ open, onClose, detail, boot, onChanged, onPatch }: { open: boolean; onClose: () => void; detail: ThreadDetail; boot: Bootstrap; onChanged: () => void; onPatch: (patch: Record<string, unknown>, done?: string) => Promise<void> }) {
  const { message } = App.useApp(); const { can, object: objectDef } = useMeta(); const canEdit = can('conversation.edit'); const t = detail.thread; const [follower, setFollower] = useState<string | undefined>();
  const call = async (run: () => Promise<unknown>, done: string) => { try { await run(); message.success(done); onChanged(); } catch (e) { message.error(errorText(e)); } };
  const staff = detail.participants.filter((p) => p.kind === 'staff'); const outside = detail.participants.filter((p) => p.kind !== 'staff');
  const away = (id: string, name: string) => <Button size="small" type="text" icon={<Icon name="close" />} aria-label={`Remove ${name}`} onClick={() => void call(() => api(`/api/messaging/threads/${t.id}/participants/${id}`, { method: 'DELETE' }), 'Removed')} />;
  const add = () => void call(() => api(`/api/messaging/threads/${t.id}/participants`, { json: { userId: follower } }), 'Added').then(() => setFollower(undefined));
  return (
    <Drawer title="Details and permissions" open={open} onClose={onClose} size={520} destroyOnHidden>
      <Section title="Conversation"><Facts items={[
        ['Category', canEdit ? <PicklistInput key="c" picklist="conversation_category" value={t.category ?? undefined} onChange={(v) => void onPatch({ category: (v as string) ?? null })} /> : t.category ?? 'None'],
        ['Team inbox', detail.queue?.name ?? 'None'], detail.queue?.first_response_minutes ? ['Reply within', `${detail.queue.first_response_minutes} min`] : null, ['Started', formatDateTime(t.created_at)], ['Messages', String(t.message_count ?? 0)],
      ]} /></Section>
      <Section title="People">
        <ul className="msg-people">
          {outside.map((p) => <li key={p.id}><span className="msg-inline">{p.ref_object && p.ref_id ? <Link to={recordPath(p.ref_object, p.ref_id)}>{p.name}</Link> : <strong>{p.name}</strong>}<Status tone={p.kind === 'unknown' ? 'warn' : 'none'}>{KIND[p.kind] ?? p.kind[0]!.toUpperCase() + p.kind.slice(1)}</Status>{p.last_read_at && <span className="msg-quiet">Read {formatDateTime(p.last_read_at)}</span>}</span>{canEdit && outside.length > 1 && away(p.id, p.name)}</li>)}
          {outside.length === 0 && <li className="msg-quiet">Nobody outside the agency</li>}
        </ul>
      </Section>
      {detail.person && <ContactPermissions object={detail.person.object} id={detail.person.id} canEdit={canEdit} onChanged={onChanged} />}
      <Section title="Followers">
        <ul className="msg-people">{staff.map((p) => <li key={p.id}><span>{p.name}</span>{canEdit && staff.length > 1 && away(p.id, p.name)}</li>)}</ul>
        {canEdit && <Space.Compact className="ss-full ss-gap-top"><UserInput value={follower} onChange={(v) => setFollower(v as string | undefined)} /><Button disabled={!follower} onClick={add}>Add</Button></Space.Compact>}
      </Section>
      <Section title="Linked records">
        <ul className="msg-people">
          {detail.links.map((l) => <li key={`${l.object}:${l.record_id}`}><span className="msg-inline"><Link to={l.object === 'task' ? `/o/task/${l.record_id}` : recordPath(l.object, l.record_id)}>{l.name ?? 'Record'}</Link><Status tone="none">{objectDef(l.object)?.label ?? 'Record'}</Status></span>{canEdit && <Button size="small" type="text" icon={<Icon name="close" />} aria-label="Remove link" onClick={() => void call(() => api(`/api/messaging/threads/${t.id}/links/${l.object}/${l.record_id}`, { method: 'DELETE' }), 'Link removed')} />}</li>)}
          {detail.links.length === 0 && <li className="msg-quiet">No linked records</li>}
        </ul>
      </Section>
      {boot.connections.some((c) => !c.connected) && <p className="msg-quiet">{boot.connections.filter((c) => !c.connected).map((c) => c.message).join(' ')}</p>}
    </Drawer>
  );
}
