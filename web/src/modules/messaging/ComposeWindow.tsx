// A new message, written the way Front and Gmail do it: a compose window docked at the bottom right that can be
// minimized or enlarged while the inbox stays usable. Pick who it is for, the channel (each one says why it cannot
// be used), write or insert a template, attach files and send. The conversation is created when the message goes;
// a message the rules refuse leaves no empty conversation behind. Rules run again on the server when sending.
import { CloseOutlined, CompressOutlined, ExpandOutlined, MinusOutlined, PaperClipOutlined, SendOutlined, SettingOutlined, StopOutlined, WarningOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Alert, App, Button, Dropdown, Input, Radio, Segmented, Select, Space, Switch, Tag, Tooltip, Typography, Upload } from 'antd';
import { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../../lib/api';
import { PicklistInput } from '../../platform/FieldInput';
import { channelIcon, PersonPicker, type PersonChoice } from './Bits';
import { type Attachment, type Bootstrap, type Channel, type ChannelOption, errorText, fileSize, PURPOSE_HELP, PURPOSE_LABELS, type Purpose, type SendResult, smsCount, uploadFile } from './data';

interface Rendered { templateId: string; purpose: Purpose; approved: boolean; usedFallback: boolean; body: string; subject: string | null; missing: string[]; language: string | null }
interface Options { options: ChannelOption[]; person: { name: string; language: string | null; safetyHold: boolean } | null }

export function ComposeWindow({ open, onClose, onSent, boot, preset }: { open: boolean; onClose: () => void; onSent: (threadId: string) => void; boot?: Bootstrap; preset?: PersonChoice | null }) {
  const { message, modal, notification } = App.useApp();
  const [size, setSize] = useState<'normal' | 'min' | 'max'>('normal');
  const [to, setTo] = useState<'person' | 'address'>('person');
  const [person, setPerson] = useState<PersonChoice | null>(preset ?? null);
  const [address, setAddress] = useState('');
  const [channel, setChannel] = useState<Channel | null>(null);
  const [subject, setSubject] = useState('');
  const [topic, setTopic] = useState('');
  const [body, setBody] = useState('');
  const [purpose, setPurpose] = useState<Purpose>('operational');
  const [template, setTemplate] = useState<Rendered | null>(null);
  const [files, setFiles] = useState<Attachment[]>([]);
  const [more, setMore] = useState(false);
  const [queueId, setQueueId] = useState<string | null>(null);
  const [category, setCategory] = useState<string | null>(null);
  const [priority, setPriority] = useState<string>('normal');
  const [sensitive, setSensitive] = useState(false);
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState<string[]>([]);
  const bodyRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    setSize('normal'); setTo('person'); setPerson(preset ?? null); setAddress(''); setChannel(null); setSubject(''); setTopic(''); setBody(''); setPurpose('operational');
    setTemplate(null); setFiles([]); setMore(false); setQueueId(null); setCategory(null); setPriority('normal'); setSensitive(false); setRefused([]);
  }, [open, preset]);

  const recipient = to === 'person' ? (person ? { object: person.object, id: person.id } : null) : address.trim().length >= 5 ? { address: address.trim() } : null;
  const optionsQuery = useQuery({
    queryKey: ['messaging', 'compose-options', recipient],
    enabled: open && Boolean(recipient),
    queryFn: () => api<Options>('/api/messaging/compose/options', { json: { person: recipient } }),
    retry: false,
  });
  const options = useMemo(() => (optionsQuery.data?.options ?? []).filter((o) => o.channel !== 'note'), [optionsQuery.data]);
  // The first channel that can reach the person: secure message first (health details are allowed there), then text, then email.
  useEffect(() => {
    if (!options.length) { setChannel(null); return; }
    if (channel && options.find((o) => o.channel === channel)?.available) return;
    setChannel((['secure', 'sms', 'email'] as Channel[]).find((c) => options.find((o) => o.channel === c)?.available) ?? null);
  }, [options]); // eslint-disable-line react-hooks/exhaustive-deps

  const option = options.find((o) => o.channel === channel);
  const outside = channel === 'sms' || channel === 'email';
  const lockedToTemplate = channel === 'sms' && !boot?.settings.freeTextSms && purpose !== 'secure_prompt' && purpose !== 'sensitive';
  const neutral = outside && (purpose === 'secure_prompt' || purpose === 'sensitive' || sensitive);
  const templates = (boot?.templates ?? []).filter((t) => !t.variant_of_id && channel && (t.channel === 'any' || t.channel === channel));
  const dirty = Boolean(body.trim() || subject.trim() || files.length || person || address);
  const count = smsCount(body);

  const close = () => {
    if (!dirty) { onClose(); return; }
    modal.confirm({ title: 'Discard this message?', content: 'What you wrote and any attached files are not kept.', okText: 'Discard', okButtonProps: { danger: true }, cancelText: 'Keep writing', onOk: onClose });
  };
  const applyTemplate = async (id: string | undefined) => {
    if (!id) { setTemplate(null); if (lockedToTemplate) setBody(''); return; }
    try {
      const r = await api<Rendered>('/api/messaging/templates/render', { json: { templateId: id, person: person ? { object: person.object, id: person.id } : null, channel } });
      setTemplate(r); setBody(r.body); if (r.subject) setSubject(r.subject); if (outside) setPurpose(r.purpose);
    } catch (e) { message.error(errorText(e)); }
  };
  const attach = async (file: File) => {
    try { const a = await uploadFile(file, 'conversation', null); setFiles((f) => [...f, a]); }
    catch (e) { message.error(errorText(e, 'Could not attach the file.')); }
  };
  const send = async (thenStatus?: 'open' | 'pending' | 'closed') => {
    if (!recipient) { message.warning('Choose who the message is for.'); return; }
    if (!channel || option?.available === false) { message.warning('No channel can reach this person right now. The reasons are under the channels.'); return; }
    if (!body.trim() && !neutral) { message.warning('Write a message or pick a template first.'); return; }
    setBusy(true); setRefused([]);
    try {
      const r = await api<{ id: string | null; result: SendResult | null }>('/api/messaging/threads', {
        json: {
          person: to === 'person' ? recipient : { address: address.trim() }, subject: topic.trim() || undefined, queueId, category, priority, sensitive,
          message: { channel, body, subject: channel === 'email' ? subject || null : null, templateId: template?.templateId ?? null, ...(outside ? { purpose: sensitive ? 'sensitive' : purpose } : {}), attachments: files, ...(thenStatus ? { thenStatus } : {}) },
        },
      });
      if (!r.id || r.result?.outcome === 'blocked') { setRefused(r.result?.reasons ?? ['The message was not sent.']); return; }
      if (r.result?.outcome === 'held') notification.info({ title: 'Waiting to send', description: r.result.reasons[0] });
      else message.success(r.result?.simulated ? 'Simulated: nothing left this computer' : 'Sent');
      onSent(r.id);
      onClose();
    } catch (e) { message.error(errorText(e, 'Could not send.')); } finally { setBusy(false); }
  };

  if (!open) return null;
  const title = person?.name ?? (address.trim() || 'New message');
  return (
    <section className={`msg-compose is-${size}`} aria-label="New message" onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); setSize('min'); } }}>
      <header className="msg-compose-head">
        <button type="button" className="msg-compose-title" onClick={() => setSize(size === 'min' ? 'normal' : 'min')} aria-expanded={size !== 'min'}>{title}</button>
        <Space size={0}>
          <Tooltip title={size === 'min' ? 'Open' : 'Minimize'}><Button type="text" size="small" icon={<MinusOutlined />} aria-label={size === 'min' ? 'Open' : 'Minimize'} onClick={() => setSize(size === 'min' ? 'normal' : 'min')} /></Tooltip>
          <Tooltip title={size === 'max' ? 'Smaller' : 'Larger'}><Button type="text" size="small" icon={size === 'max' ? <CompressOutlined /> : <ExpandOutlined />} aria-label={size === 'max' ? 'Smaller' : 'Larger'} onClick={() => setSize(size === 'max' ? 'normal' : 'max')} /></Tooltip>
          <Tooltip title="Close"><Button type="text" size="small" icon={<CloseOutlined />} aria-label="Close" onClick={close} /></Tooltip>
        </Space>
      </header>
      {size !== 'min' && (
        <div className="msg-compose-body">
          <div className="msg-compose-row">
            <span className="msg-compose-label">To</span>
            <div className="msg-compose-field">
              {to === 'person' ? <PersonPicker value={person} onChange={setPerson} placeholder="Member, helper, contact or lead" autoFocus={!preset} />
                : <Input value={address} onChange={(e) => setAddress(e.target.value)} placeholder="(805) 555-0142 or name@example.org" aria-label="Phone number or email" autoFocus />}
            </div>
            <Radio.Group size="small" value={to} onChange={(e) => { setTo(e.target.value as 'person' | 'address'); setPerson(null); setAddress(''); }} optionType="button" options={[{ value: 'person', label: 'Record' }, { value: 'address', label: 'Number or email' }]} aria-label="Send to" />
          </div>
          {recipient && (
            <div className="msg-compose-row">
              <span className="msg-compose-label">Via</span>
              <div className="msg-compose-field">
                {optionsQuery.isError ? <Typography.Text type="danger">{errorText(optionsQuery.error)}</Typography.Text>
                  : <Segmented<Channel> size="small" value={channel ?? undefined} onChange={(c) => { setChannel(c); setTemplate(null); if (lockedToTemplate) setBody(''); }} aria-label="Channel"
                      options={(options.length ? options : [{ channel: 'secure', label: 'Secure message', available: false, reasons: ['Checking…'] } as ChannelOption]).map((o) => ({ value: o.channel, disabled: !o.available, label: <Tooltip title={o.available ? o.address ?? undefined : o.reasons.join(' ')}><span className="msg-channel-option">{channelIcon(o.channel)} {o.label}</span></Tooltip> }))} />}
              </div>
            </div>
          )}
          {options.some((o) => !o.available) && (
            <ul className="msg-channel-why">{options.filter((o) => !o.available).map((o) => <li key={o.channel}><StopOutlined /> <strong>{o.label}:</strong> {o.reasons.join(' ')}</li>)}</ul>
          )}
          {outside && option?.simulated && <div className="msg-hint msg-hint-warn"><WarningOutlined /> <span>{channel === 'sms' ? 'Texting' : 'Email'} is not connected yet. This will be simulated and will not reach anyone.</span></div>}
          {outside && option?.note && option.holdUntil && <div className="msg-hint msg-hint-info"><span>{option.note}</span></div>}
          {channel === 'email' && !neutral && <Input variant="borderless" value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="Email subject" maxLength={200} className="msg-compose-subject" aria-label="Email subject" />}
          <div className="msg-compose-tools">
            <Select allowClear showSearch={{ optionFilterProp: 'label' }} size="small" disabled={!channel} placeholder={lockedToTemplate ? 'Pick a template (texts use approved wording)' : 'Insert a template'} className="msg-template-select"
              value={template?.templateId} onChange={(id) => void applyTemplate(id)} options={templates.map((t) => ({ value: t.id, label: t.name + (t.shortcut ? `  /${t.shortcut}` : '') }))} aria-label="Template" notFoundContent="No templates for this channel" />
            {outside && !sensitive && <Select<Purpose> size="small" value={purpose} onChange={setPurpose} className="msg-purpose-select" aria-label="Purpose" options={(Object.keys(PURPOSE_LABELS) as Purpose[]).map((p) => ({ value: p, label: PURPOSE_LABELS[p], title: PURPOSE_HELP[p] }))} />}
          </div>
          {template && (template.usedFallback || !template.approved || template.missing.length > 0) && (
            <div className="msg-template-notes">
              {template.usedFallback && <Tag color="warning">No version in this person’s language. Using {(template.language ?? 'English').replace(/^./, (c) => c.toUpperCase())}.</Tag>}
              {!template.approved && outside && <Tag color="error">This version is not approved for {channel === 'sms' ? 'texts' : 'email'} yet</Tag>}
              {template.missing.length > 0 && <Tag color="error">Missing for this person: {template.missing.join(', ')}</Tag>}
            </div>
          )}
          <div ref={bodyRef} className="msg-compose-text">
            {neutral
              ? <Alert type="info" title={sensitive || purpose === 'sensitive' ? `The ${channel === 'sms' ? 'text' : 'email'} will only say “Please call us”.` : `The ${channel === 'sms' ? 'text' : 'email'} will only say “You have a new secure message”.`} />
              : <Input.TextArea value={body} onChange={(e) => setBody(e.target.value)} readOnly={lockedToTemplate} variant="borderless" autoSize={{ minRows: size === 'max' ? 14 : 6, maxRows: size === 'max' ? 30 : 12 }} aria-label="Message"
                  onKeyDown={(e) => { if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); void send(); } }}
                  placeholder={!recipient ? 'Choose who the message is for first.' : !channel ? (optionsQuery.isFetching ? 'Checking how this person can be reached…' : 'No channel can reach this person right now. The reasons are listed above.') : lockedToTemplate ? 'Pick a template above. Its approved wording appears here.' : channel === 'secure' ? 'Write a secure message. The person reads it after signing in.' : channel === 'sms' ? 'Write a text. Your agency name and opt-out wording are added for you.' : 'Write an email. No health details: use a secure message for those.'} />}
          </div>
          {files.length > 0 && <div className="msg-file-chips">{files.map((f) => <Tag key={f.id} closable onClose={() => setFiles((x) => x.filter((y) => y.id !== f.id))} icon={<PaperClipOutlined />}>{f.name} {fileSize(f.size)}</Tag>)}</div>}
          {refused.length > 0 && <Alert type="error" showIcon title="Not sent" description={<ul className="msg-reasons">{refused.map((x) => <li key={x}>{x}</li>)}</ul>} />}
          {more && (
            <div className="msg-compose-more">
              <label className="msg-compose-more-item"><span>Inbox subject</span><Input size="small" value={topic} onChange={(e) => setTopic(e.target.value)} maxLength={200} placeholder="Staff see this; the person does not" /></label>
              <label className="msg-compose-more-item"><span>Team inbox</span><Select size="small" allowClear placeholder="None" value={queueId} onChange={(v) => setQueueId(v ?? null)} options={(boot?.queues ?? []).filter((q) => q.active !== false).map((q) => ({ value: q.id, label: q.name }))} /></label>
              <label className="msg-compose-more-item"><span>Category</span><PicklistInput picklist="conversation_category" value={category ?? undefined} onChange={(v: unknown) => setCategory((v as string) ?? null)} /></label>
              <label className="msg-compose-more-item"><span>Priority</span><PicklistInput picklist="priority" value={priority} onChange={(v: unknown) => setPriority(String(v ?? 'normal'))} /></label>
              <label className="msg-compose-more-item"><span>Sensitive</span><Switch size="small" checked={sensitive} onChange={setSensitive} aria-label="Sensitive: hides the preview; texts and email only say “Please call us”" /></label>
            </div>
          )}
          <footer className="msg-compose-foot">
            <Space size={4} wrap>
              <Space.Compact>
                <Button type="primary" icon={<SendOutlined />} loading={busy} disabled={!channel || option?.available === false} onClick={() => void send()}>{option?.holdUntil && outside ? 'Send when allowed' : 'Send'}</Button>
                <Dropdown trigger={['click']} disabled={!channel || option?.available === false} menu={{ items: [{ key: 'closed', label: 'Send and close the conversation' }, { key: 'pending', label: 'Send and wait for a reply' }], onClick: ({ key }) => void send(key as 'pending' | 'closed') }}>
                  <Button type="primary" aria-label="More ways to send" icon={<SendOutlined rotate={90} />} />
                </Dropdown>
              </Space.Compact>
              {(channel === 'secure' || channel === 'email') && <Upload showUploadList={false} multiple beforeUpload={(file) => { void attach(file); return false; }}><Tooltip title="Attach a file"><Button type="text" icon={<PaperClipOutlined />} aria-label="Attach a file" /></Tooltip></Upload>}
              <Tooltip title="Inbox subject, team inbox, category, priority, sensitive"><Button type="text" icon={<SettingOutlined />} aria-label="Conversation options" aria-expanded={more} onClick={() => setMore((v) => !v)} /></Tooltip>
            </Space>
            {channel === 'sms' && !neutral && <Typography.Text type="secondary" className="msg-counter">{count.length} characters{count.segments > 1 ? `, ${count.segments} parts` : ''}</Typography.Text>}
          </footer>
        </div>
      )}
    </section>
  );
}

