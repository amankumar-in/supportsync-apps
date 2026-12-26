// Small pieces used across the communication screens.
import { withRestricted } from '../../lib/restricted';
import { ClockCircleOutlined, LockOutlined, MailOutlined, MessageOutlined, PaperClipOutlined, PhoneOutlined, PrinterOutlined, PushpinOutlined, StopOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Select, Spin, Tag, Tooltip } from 'antd';
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { API_URL } from '../../config';
import { activeAgency, api } from '../../lib/api';
import { useMeta } from '../../lib/meta';
import { type Attachment, type Channel, CHANNEL_LABELS, type ChannelOption, fileSize, firstReason, mentionParts, slaText, type Thread } from './data';

export const channelIcon = (channel: string | null | undefined): ReactNode =>
  channel === 'sms' ? <MessageOutlined /> : channel === 'email' ? <MailOutlined /> : channel === 'secure' ? <LockOutlined /> : channel === 'note' ? <PushpinOutlined /> : channel === 'call' || channel === 'voicemail' ? <PhoneOutlined /> : channel === 'fax' ? <PrinterOutlined /> : null;

export function ChannelTag({ channel }: { channel: string | null | undefined }) {
  if (!channel || !CHANNEL_LABELS[channel]) return null;
  return <Tag className="msg-channel-tag" icon={channelIcon(channel as Channel)} variant="filled">{CHANNEL_LABELS[channel]}</Tag>;
}

export function SlaTag({ sla }: { sla: Thread['sla'] }) {
  const s = slaText(sla);
  if (!s) return null;
  return <Tag color={s.color} icon={<ClockCircleOutlined />} className="msg-sla-tag">{s.text}</Tag>;
}

/** Message text with line breaks kept and @mentions highlighted. */
export function BodyText({ text }: { text: string }) {
  return <span className="msg-body-text l-any l-pre">{mentionParts(text).map((part, i) => (part.mention ? <span key={i} className="msg-mention">{part.text}</span> : <span key={i}>{part.text}</span>))}</span>;
}

export const fileUrl = (id: string) => withRestricted(`${API_URL}/api/messaging/files/${id}${activeAgency.get() ? `?agency=${activeAgency.get()}` : ''}`);

export function Attachments({ items }: { items: Attachment[] }) {
  if (!items?.length) return null;
  return (
    <span className="msg-attachments">
      {items.map((a) => (
        /^image\/(png|jpe?g|gif|webp)$/.test(a.mime ?? '')
          // A picture is seen in the conversation; the file opens in full when selected.
          ? <a key={a.id} className="msg-picture" href={fileUrl(a.id)} target="_blank" rel="noreferrer"><img src={fileUrl(a.id)} alt={a.name} /></a>
          : /^audio\//.test(a.mime ?? '') ? <audio key={a.id} className="msg-audio" controls preload="none" src={fileUrl(a.id)} aria-label={a.name} />
          : <a key={a.id} className="msg-attachment" href={fileUrl(a.id)} target="_blank" rel="noreferrer"><PaperClipOutlined /> <span className="msg-attachment-name">{a.name}</span> <span className="msg-quiet">{fileSize(a.size)}</span></a>
      ))}
    </span>
  );
}

export interface PersonChoice { object: string; id: string; name: string }
export const OBJECT_WORD: Record<string, string> = { member: 'Member', member_contact: 'Helper', contact: 'Contact', lead: 'Lead' };

/** Search members, helpers, contacts and leads the person may see. */
/** Why each way of writing is closed, with the step that opens it. */
export function ClosedWays({ options }: { options: ChannelOption[] }) {
  const { can } = useMeta();
  return <ul className="msg-channel-why">{options.filter((o) => !o.available && o.channel !== 'note').map((o) => <li key={o.channel}><StopOutlined /> <strong>{o.label}:</strong> {firstReason(o.reasons)}{o.fix && can(o.fix.may) && <> <Link to={o.fix.to}>{o.fix.label}</Link></>}</li>)}</ul>;
}

export function PersonPicker({ value, onChange, placeholder, id, autoFocus }: { value?: PersonChoice | null; onChange?: (value: PersonChoice | null) => void; placeholder?: string; id?: string; autoFocus?: boolean }) {
  const [term, setTerm] = useState('');
  const { data, isFetching } = useQuery({ queryKey: ['messaging', 'people', term], queryFn: () => api<{ groups: Array<{ object: string; label: string; results: Array<{ id: string; name: string }> }> }>(`/api/messaging/people?q=${encodeURIComponent(term)}`), staleTime: 15_000 });
  const options = (data?.groups ?? []).map((g) => ({ label: g.label, options: g.results.map((r) => ({ value: `${g.object}:${r.id}`, label: r.name })) }));
  return (
    <Select id={id} aria-label="Person" autoFocus={autoFocus} className="ss-full" showSearch={{ filterOption: false, onSearch: setTerm }} allowClear placeholder={placeholder ?? 'Search by name'}
      value={value ? { value: `${value.object}:${value.id}`, label: `${value.name} (${OBJECT_WORD[value.object] ?? 'Person'})` } : undefined} labelInValue options={options}
      notFoundContent={isFetching ? <Spin size="small" /> : 'No results'}
      onChange={(next: { value: string; label: ReactNode } | undefined) => {
        if (!next) return onChange?.(null);
        const [object, recordId] = next.value.split(':') as [string, string];
        onChange?.({ object, id: recordId, name: String(next.label) });
      }} />
  );
}

export function Hint({ title, children }: { title: string; children: ReactNode }) {
  return <Tooltip title={title}><span>{children}</span></Tooltip>;
}
