// Side panel of a conversation: the person, what they have agreed to on each channel, who else is
// on the thread, linked records, and stopped attempts.
import { CheckCircleFilled, CloseCircleFilled, DeleteOutlined, PlusOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { App, Button, Descriptions, Drawer, Empty, Input, List, Modal, Space, Tag, Typography } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { api } from '../../lib/api';
import { formatDateTime, formatPhone } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { PicklistInput, UserInput } from '../../platform/FieldInput';
import { recordPath } from '../../platform/FieldValue';
import { type Agreement, AgreementLines } from './Agreements';
import { type Bootstrap, errorText, type ThreadDetail } from './data';

export interface CommunicationLog {
  blocked: Array<{ id: string; channel: string; to_address: string | null; purpose: string | null; outcome: string; reasons: string[]; created_at: string; thread_id: string | null; by_name: string | null }>;
  other: Array<{ id: string; channel: string; to_address: string | null; subject: string | null; body: string; status: string; error: string | null; kind: string | null; scheduled_at: string | null; sent_at: string | null; created_at: string; simulated: string | null }>;
  consent: Array<{ id: string; channel: string; address: string; action: string; keyword: string | null; honor_by: string | null; applied_at: string | null; source: string | null; created_at: string }>;
  addresses: Array<{ channel: 'sms' | 'email'; address: string | null; permission: boolean | null; verified: boolean; optedOut: boolean; sharedWith: number }>;
  agreements: Agreement[]; topics: Array<{ value: string; label: string; always_written: boolean }>; given_topics: string[]; numbers: Array<{ channel: 'sms' | 'email'; address: string; label: string }>;
  person: { name: string; safetyHold: boolean; language: string | null; kind: string; memberId: string | null; unsafeToText: boolean } | null;
}
export const useCommunicationLog = (object: string | undefined, id: string | undefined, enabled = true) =>
  useQuery({ queryKey: ['messaging', 'log', object, id], queryFn: () => api<CommunicationLog>(`/api/messaging/log/${object}/${id}`), enabled: Boolean(object && id) && enabled });

const Yes = ({ children }: { children: React.ReactNode }) => <span className="msg-state msg-state-yes"><CheckCircleFilled /> {children}</span>;
const No = ({ children }: { children: React.ReactNode }) => <span className="msg-state msg-state-no"><CloseCircleFilled /> {children}</span>;

/** What a person has agreed to on each channel, with the buttons to confirm a number or record an opt-out. */
export function ContactPermissions({ object, id, canEdit, onChanged }: { object: string; id: string; canEdit: boolean; onChanged?: () => void }) {
  const { message } = App.useApp();
  const { data, refetch, isLoading } = useCommunicationLog(object, id);
  const [confirming, setConfirming] = useState<null | 'sms' | 'email'>(null);
  const [how, setHow] = useState('');
  const done = async () => { await refetch(); onChanged?.(); };
  const verify = async (channel: 'sms' | 'email', verified: boolean) => {
    try { await api('/api/messaging/verify', { json: { object, id, channel, verified, how: how || null } }); setConfirming(null); setHow(''); message.success(verified ? 'Confirmed' : 'Confirmation cleared'); await done(); }
    catch (e) { message.error(errorText(e)); }
  };
  const optOut = async (channel: 'sms' | 'email', address: string, optedOut: boolean) => {
    try { await api('/api/messaging/opt-out', { json: { channel, address, optedOut } }); message.success(optedOut ? 'Opt-out recorded' : 'Opt-in recorded'); await done(); }
    catch (e) { message.error(errorText(e)); }
  };
  if (isLoading) return <Typography.Text type="secondary">Loading…</Typography.Text>;
  return (
    <div className="msg-permissions">
      {(data?.addresses ?? []).map((a) => {
        const word = a.channel === 'sms' ? 'Texts' : 'Email';
        return (
          <div key={a.channel} className="msg-permission">
            <div className="msg-permission-head"><strong>{word}</strong> <span className="msg-quiet">{a.address ? (a.channel === 'sms' ? formatPhone(a.address) : a.address) : `No ${a.channel === 'sms' ? 'phone number' : 'email address'} on file`}</span></div>
            {a.address && (
              <ul className="msg-permission-list">
                {a.channel === 'sms' && data?.person?.unsafeToText && <li><No>Unsafe to text</No></li>}
                <li>{a.permission ? <Yes>Agreed to {word.toLowerCase()}</Yes> : <No>Not agreed to {word.toLowerCase()}</No>}</li>
                <li>{a.verified ? <Yes>Confirmed</Yes> : <No>Not confirmed</No>}
                  {canEdit && (a.verified ? <Button size="small" type="link" onClick={() => void verify(a.channel, false)}>Clear confirmation</Button> : <Button size="small" type="link" onClick={() => { setHow(''); setConfirming(a.channel); }}>Confirm</Button>)}</li>
                <li>{a.optedOut ? <No>{a.channel === 'sms' ? 'Opted out (replied STOP)' : 'Unsubscribed'}</No> : <Yes>Not opted out</Yes>}
                  {canEdit && <Button size="small" type="link" onClick={() => void optOut(a.channel, a.address!, !a.optedOut)}>{a.optedOut ? 'Record opt-in' : 'Record opt-out'}</Button>}</li>
                {a.sharedWith > 0 && <li><Tag color="warning">Shared with {a.sharedWith} other {a.sharedWith === 1 ? 'record' : 'records'}</Tag></li>}
              </ul>
            )}
            {data && (object === 'member' || object === 'member_contact') && <AgreementLines log={data} channel={a.channel} canEdit={canEdit} who={{ object, id }} onChanged={done} />}
          </div>
        );
      })}
      <Modal title={`Confirm this ${confirming === 'sms' ? 'phone number' : 'email address'}`} open={Boolean(confirming)} onCancel={() => setConfirming(null)} okText="Confirm" onOk={() => confirming && void verify(confirming, true)} destroyOnHidden>
        <Typography.Paragraph>Confirm only after the person has told you this {confirming === 'sms' ? 'number' : 'address'} is theirs and safe to use.</Typography.Paragraph>
        <Input value={how} onChange={(e) => setHow(e.target.value)} maxLength={200} placeholder="Confirmation method" aria-label="Confirmation method" />
      </Modal>
    </div>
  );
}

export function DetailsDrawer({ open, onClose, detail, boot, onChanged, onPatch }: { open: boolean; onClose: () => void; detail: ThreadDetail; boot: Bootstrap; onChanged: () => void; onPatch: (patch: Record<string, unknown>, done?: string) => Promise<void> }) {
  const { message } = App.useApp();
  const { can, object: objectDef } = useMeta();
  const canEdit = can('conversation.edit');
  const t = detail.thread;
  const [follower, setFollower] = useState<string | undefined>();
  const call = async (run: () => Promise<unknown>, done: string) => { try { await run(); message.success(done); onChanged(); } catch (e) { message.error(errorText(e)); } };
  const staff = detail.participants.filter((p) => p.kind === 'staff');
  const outside = detail.participants.filter((p) => p.kind !== 'staff');
  return (
    <Drawer title="Details and permissions" open={open} onClose={onClose} size="default" destroyOnHidden>
      <Space orientation="vertical" size="large" className="ss-full">
        <section>
          <Typography.Title level={5}>Conversation</Typography.Title>
          <Descriptions column={1} size="small" items={[
            { key: 'category', label: 'Category', children: canEdit ? <PicklistInput picklist="conversation_category" value={t.category ?? undefined} onChange={(v) => void onPatch({ category: (v as string) ?? null })} /> : t.category ?? 'None' },
            { key: 'queue', label: 'Team inbox', children: detail.queue ? `${detail.queue.name}${detail.queue.first_response_minutes ? ` · Reply target ${detail.queue.first_response_minutes} min` : ''}` : 'None' },
            { key: 'created', label: 'Started', children: formatDateTime(t.created_at) },
            { key: 'count', label: 'Messages', children: t.message_count ?? 0 },
          ]} />
        </section>
        <section>
          <Typography.Title level={5}>Participants</Typography.Title>
          {outside.length === 0 ? <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No participants" /> : (
            <List size="small" dataSource={outside} renderItem={(p) => (
              <List.Item actions={canEdit && outside.length > 1 ? [<Button key="x" size="small" type="text" icon={<DeleteOutlined />} aria-label={`Remove ${p.name}`} onClick={() => void call(() => api(`/api/messaging/threads/${t.id}/participants/${p.id}`, { method: 'DELETE' }), 'Removed')} />] : undefined}>
                <List.Item.Meta title={p.ref_object && p.ref_id ? <Link to={recordPath(p.ref_object, p.ref_id)}>{p.name}</Link> : p.name}
                  description={<Space size={4} wrap><Tag variant="filled">{p.kind === 'helper' ? 'Helper' : p.kind === 'unknown' ? 'Not matched' : p.kind[0]!.toUpperCase() + p.kind.slice(1)}</Tag>{p.last_read_at ? <span className="msg-quiet">Last read {formatDateTime(p.last_read_at)}</span> : null}</Space>} />
              </List.Item>
            )} />
          )}
          {detail.person && <ContactPermissions object={detail.person.object} id={detail.person.id} canEdit={canEdit} onChanged={onChanged} />}
        </section>
        <section>
          <Typography.Title level={5}>Followers</Typography.Title>
          <Space size={[4, 4]} wrap>{staff.map((p) => <Tag key={p.id} closable={canEdit && staff.length > 1} onClose={(e) => { e.preventDefault(); void call(() => api(`/api/messaging/threads/${t.id}/participants/${p.id}`, { method: 'DELETE' }), 'Removed'); }}>{p.name}</Tag>)}</Space>
          {canEdit && <Space.Compact className="ss-full ss-gap-top"><UserInput value={follower} onChange={(v) => setFollower(v as string | undefined)} /><Button icon={<PlusOutlined />} disabled={!follower} onClick={() => void call(() => api(`/api/messaging/threads/${t.id}/participants`, { json: { userId: follower } }), 'Added').then(() => setFollower(undefined))}>Add follower</Button></Space.Compact>}
        </section>
        <section>
          <Typography.Title level={5}>Linked records</Typography.Title>
          {detail.links.length === 0 ? <Typography.Text type="secondary">No linked records</Typography.Text> : (
            <List size="small" dataSource={detail.links} renderItem={(l) => (
              <List.Item actions={canEdit ? [<Button key="x" size="small" type="text" icon={<DeleteOutlined />} aria-label="Remove link" onClick={() => void call(() => api(`/api/messaging/threads/${t.id}/links/${l.object}/${l.record_id}`, { method: 'DELETE' }), 'Link removed')} />] : undefined}>
                <Link to={l.object === 'task' ? `/o/task/${l.record_id}` : recordPath(l.object, l.record_id)}>{l.name ?? 'Record'}</Link> <Tag variant="filled">{objectDef(l.object)?.label ?? l.object}</Tag>
              </List.Item>
            )} />
          )}
        </section>
        {boot.connections.some((c) => !c.connected) && <Typography.Text type="secondary">{boot.connections.filter((c) => !c.connected).map((c) => c.message).join(' ')}</Typography.Text>}
      </Space>
    </Drawer>
  );
}
