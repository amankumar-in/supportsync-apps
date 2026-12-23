// The reply box. The channel picker says why a channel cannot be used; the preview shows the exact
// words that will leave and every rule that was checked. Rules run again on the server when sending.
import { ReplyDraft } from '../ai/Drafts';
import { WriteWithAi } from '../ai/WriteWithAi';
import { ClockCircleOutlined, DownOutlined, EyeOutlined, InfoCircleOutlined, PaperClipOutlined, SendOutlined, StopOutlined, WarningOutlined } from '@ant-design/icons';
import { Alert, App, Button, Checkbox, Dropdown, Input, Mentions, Modal, Segmented, Select, Space, Tag, Tooltip, Typography, Upload } from 'antd';
import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { api } from '../../lib/api';
import { useMeta } from '../../lib/meta';
import { channelIcon } from './Bits';
import { type Attachment, type Bootstrap, type Channel, type Check, encodeMentions, errorText, fileSize, PURPOSE_HELP, PURPOSE_LABELS, type Purpose, type SendResult, smsCount, type ThreadDetail, uploadFile } from './data';
import { zoned } from '../../lib/format';
import { Icon } from '../../ui/Icon';
import { useSize } from '../../ui/size';

export interface ComposerHandle { focus: (channel?: Channel) => void }
interface Rendered { templateId: string; name: string; language: string | null; purpose: Purpose; approved: boolean; usedFallback: boolean; body: string; subject: string | null; missing: string[] }

export function ChecksList({ checks }: { checks: Check[] }) {
  return (
    <ul className="msg-checks">
      {checks.map((c) => (
        <li key={c.code} className={c.passed ? 'msg-check msg-check-ok' : c.effect === 'hold' ? 'msg-check msg-check-hold' : 'msg-check msg-check-stop'}>
          <span className="msg-check-mark" aria-hidden>{c.passed ? '✓' : c.effect === 'hold' ? '⏱' : '✕'}</span>
          <span><span className="msg-check-label">{c.label}</span>{c.message ? <span className="msg-check-why">{c.message}</span> : null}</span>
        </li>
      ))}
    </ul>
  );
}

export const Composer = forwardRef<ComposerHandle, { detail: ThreadDetail; boot: Bootstrap; onSent: () => void; onTyping: (typing: boolean) => void; canSend: boolean }>(function Composer({ detail, boot, onSent, onTyping, canSend }, ref) {
  const { message, notification } = App.useApp();
  const { meta } = useMeta();
  const threadId = detail.thread.id;
  const firstAvailable = (): Channel => {
    const last = detail.thread.channel as Channel | null;
    const order: Channel[] = [...(last && last !== 'note' ? [last] : []), 'secure', 'sms', 'email'];
    return order.find((c) => detail.channels.find((o) => o.channel === c)?.available) ?? 'note';
  };
  const [channel, setChannel] = useState<Channel>(firstAvailable);
  const [body, setBody] = useState('');
  const [subject, setSubject] = useState('');
  const [purpose, setPurpose] = useState<Purpose>(detail.thread.sensitive ? 'sensitive' : 'operational');
  const [template, setTemplate] = useState<Rendered | null>(null);
  const [urgent, setUrgent] = useState(false);
  const [urgentReason, setUrgentReason] = useState('');
  const [promptBy, setPromptBy] = useState<'auto' | 'sms' | 'email' | null>('auto');
  const [files, setFiles] = useState<Attachment[]>([]);
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<SendResult | null>(null);
  const [showWhy, setShowWhy] = useState(false);
  const box = useRef<HTMLDivElement>(null); const phone = useSize() === 'phone'; const [open, setOpen] = useState(false);

  useEffect(() => { setChannel(firstAvailable()); setBody(''); setSubject(''); setTemplate(null); setUrgent(false); setUrgentReason(''); setFiles([]); setPromptBy('auto'); setPurpose(detail.thread.sensitive ? 'sensitive' : 'operational'); }, [threadId]); // eslint-disable-line react-hooks/exhaustive-deps

  const option = detail.channels.find((o) => o.channel === channel);
  const outside = channel === 'sms' || channel === 'email';
  const lockedToTemplate = channel === 'sms' && !boot.settings.freeTextSms && purpose !== 'secure_prompt' && purpose !== 'sensitive';
  const neutral = outside && (purpose === 'secure_prompt' || purpose === 'sensitive');
  const unavailable = detail.channels.filter((o) => !o.available);
  const templates = useMemo(() => boot.templates.filter((t) => !t.variant_of_id && (t.channel === 'any' || t.channel === channel || (channel === 'note' && t.channel === 'secure'))), [boot.templates, channel]);
  const count = smsCount(body);

  const pick = (next: Channel) => { setChannel(next); setTemplate(null); setPreview(null); if (next !== 'sms') setUrgent(false); if (lockedToTemplate || template) setBody(''); };
  useImperativeHandle(ref, () => ({ focus: (next) => { if (next) pick(next); setOpen(true); setTimeout(() => box.current?.querySelector('textarea')?.focus(), 30); } }));
  const applyTemplate = async (id: string | undefined) => {
    if (!id) { setTemplate(null); if (lockedToTemplate) setBody(''); return; }
    try {
      const r = await api<Rendered>('/api/messaging/templates/render', { json: { templateId: id, person: detail.person ? { object: detail.person.object, id: detail.person.id } : null, channel: channel === 'note' ? 'secure' : channel } });
      setTemplate(r); setBody(r.body); if (r.subject) setSubject(r.subject); if (outside) setPurpose(r.purpose);
    } catch (e) { message.error(errorText(e)); }
  };
  const payload = (extra: Record<string, unknown> = {}) => ({
    channel, body: channel === 'note' ? encodeMentions(body, meta.people) : body, subject: channel === 'email' ? subject || null : null, templateId: template?.templateId ?? null, ...(outside ? { purpose } : {}),
    urgentReason: urgent ? urgentReason : undefined, attachments: files, promptBy: channel === 'secure' ? promptBy : null, ...extra,
  });
  const send = async (thenStatus?: 'open' | 'pending' | 'closed') => {
    if (!body.trim() && !neutral) { message.warning(channel === 'note' ? 'Write a note.' : 'Write a message or select a template.'); return; }
    setBusy(true);
    try {
      const r = await api<SendResult>(`/api/messaging/threads/${threadId}/messages`, { json: payload(thenStatus ? { thenStatus } : {}) });
      if (r.outcome === 'blocked') {
        notification.error({ title: 'Not sent', description: <ul className="msg-reasons">{r.reasons.map((x) => <li key={x}>{x}</li>)}</ul>, duration: 0 });
      } else {
        if (r.outcome === 'held') notification.info({ title: 'Waiting to send', description: r.sendAt ? `This will go at ${zoned(r.sendAt).format('h:mm A [on] ddd, MMM D')}. ${r.reasons[0] ?? ''}` : r.reasons[0] });
        else message.success(channel === 'note' ? 'Note added' : r.simulated ? 'Simulated · Nothing sent' : 'Sent');
        if (r.prompt?.outcome === 'blocked') notification.warning({ title: 'Secure message saved. Notice not sent', description: <ul className="msg-reasons">{r.prompt.reasons.map((x) => <li key={x}>{x}</li>)}</ul>, duration: 0 });
        if (r.noNotice?.length) notification.warning({ title: 'Secure message sent. Notice not sent', description: <ul className="msg-reasons">{r.noNotice.map((x) => <li key={x}>{x}</li>)}</ul>, duration: 0 });
        setBody(''); setSubject(''); setTemplate(null); setFiles([]); setUrgent(false); setUrgentReason(''); setPreview(null); setOpen(false);
      }
      onTyping(false);
      onSent();
    } catch (e) { message.error(errorText(e, 'Could not send.')); } finally { setBusy(false); }
  };
  const runPreview = async () => {
    setBusy(true);
    try { setPreview(await api<SendResult>(`/api/messaging/threads/${threadId}/messages`, { json: payload({ dryRun: true }) })); }
    catch (e) { message.error(errorText(e)); } finally { setBusy(false); }
  };
  const attach = async (file: File) => {
    try { const a = await uploadFile(file, 'conversation', threadId); setFiles((f) => [...f, a]); }
    catch (e) { message.error(errorText(e, 'Could not attach the file.')); }
  };

  if (!canSend) return <Alert type="info" showIcon className="msg-composer-off" title="You can read conversations but not reply." />;
  if (detail.thread.merged_into_id) return <Alert type="info" showIcon className="msg-composer-off" title="Merged into another conversation. Reply there." />;

  // On a phone the messages have the screen; the reply box opens when it is asked for.
  if (phone && !open && !body) return <div className="msg-composer"><button type="button" className="at-open" onClick={() => { setOpen(true); setTimeout(() => box.current?.querySelector('textarea')?.focus(), 60); }}>{channel === 'note' ? 'Write an internal note' : `Reply by ${channel === 'sms' ? 'text' : channel === 'email' ? 'email' : 'secure message'}`}<Icon name="edit" /></button></div>;

  const previewBlocked = Boolean(preview && (preview.checks.some((c) => !c.passed && c.effect === 'block') || preview.reasons.length > preview.checks.filter((c) => !c.passed).length));
  const onKey = (e: React.KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); void send(); } };
  const textProps = { value: body, onKeyDown: onKey, onFocus: () => onTyping(true), onBlur: () => onTyping(false), 'aria-label': channel === 'note' ? 'Internal note' : 'Message' };

  return (
    <div className={`msg-composer ${channel === 'note' ? 'msg-composer-note' : ''}`} ref={box}>
      <div className="msg-composer-top">
        <Segmented<Channel> size="small" value={channel} onChange={pick} className="msg-channel-picker" aria-label="Channel"
          options={detail.channels.map((o) => ({ value: o.channel, disabled: !o.available, label: <Tooltip title={o.available ? o.address ?? undefined : o.reasons[0]}><span className="msg-channel-option">{channelIcon(o.channel)} <span className="msg-channel-word">{o.label}</span></span></Tooltip> }))} />
        {phone && <Button size="small" type="text" className="msg-shut" icon={<Icon name="down" />} aria-label="Close reply" onClick={() => { setBody(''); setOpen(false); }} />}
        {unavailable.length > 0 && <Button type="link" size="small" icon={<InfoCircleOutlined />} onClick={() => setShowWhy((v) => !v)} aria-expanded={showWhy}>{showWhy ? 'Hide reasons' : 'Why unavailable?'}</Button>}
      </div>
      {showWhy && unavailable.length > 0 && (
        <ul className="msg-channel-why">
          {unavailable.map((o) => <li key={o.channel}><StopOutlined /> <strong>{o.label}:</strong> {o.reasons.join(' ')}</li>)}
        </ul>
      )}
      {outside && (option?.simulated || (option?.note && option.holdUntil)) && (
        <div className="msg-composer-hints">
          {option?.simulated && <div className="msg-hint msg-hint-warn"><WarningOutlined /> <span>{channel === 'sms' ? 'Texting' : 'Email'} is not connected. Messages are simulated and reach no one.</span></div>}
          {option?.note && option.holdUntil && (
            <div className="msg-hint msg-hint-info">
              <ClockCircleOutlined />
              <span>{option.note} <Checkbox checked={urgent} onChange={(e) => setUrgent(e.target.checked)} className="msg-urgent-check">Urgent: send now</Checkbox></span>
            </div>
          )}
          {urgent && <Input size="small" value={urgentReason} onChange={(e) => setUrgentReason(e.target.value)} maxLength={300} placeholder="Reason for urgent send" aria-label="Reason for sending during quiet hours" />}
        </div>
      )}
      <div className="msg-composer-tools">
        <Select allowClear showSearch={{ optionFilterProp: 'label' }} size="small" placeholder={lockedToTemplate ? 'Select template' : 'Insert template'} className="msg-template-select" value={template?.templateId && templates.some((t) => t.id === template.templateId) ? template.templateId : undefined}
          onChange={(id) => void applyTemplate(id)} options={templates.map((t) => ({ value: t.id, label: t.name + (t.shortcut ? `  /${t.shortcut}` : '') }))} aria-label="Template" notFoundContent="No templates" />
        {outside && (
          <Select<Purpose> size="small" value={purpose} onChange={(p) => { setPurpose(p); setPreview(null); }} className="msg-purpose-select" aria-label="Purpose" disabled={Boolean(detail.thread.sensitive)}
            options={(Object.keys(PURPOSE_LABELS) as Purpose[]).map((p) => ({ value: p, label: PURPOSE_LABELS[p], title: PURPOSE_HELP[p] }))} />
        )}
        {channel === 'secure' && (
          <Select size="small" value={promptBy ?? 'none'} onChange={(v) => setPromptBy(v === 'none' ? null : (v as 'auto' | 'sms' | 'email'))} className="msg-purpose-select" aria-label="Notify"
            options={[{ value: 'auto', label: 'Notify by text or email' }, { value: 'sms', label: 'Notify by text' }, { value: 'email', label: 'Notify by email' }, { value: 'none', label: 'Don’t notify' }]} />
        )}
      </div>
      {template && (template.usedFallback || !template.approved || template.missing.length > 0) && (
        <div className="msg-template-notes">
          {template.usedFallback && <Tag color="warning">No version in the recipient’s language ({detail.person?.language?.replace(/_/g, ' ') ?? 'not set'}) · Using {template.language ?? 'English'}</Tag>}
          {!template.approved && outside && <Tag color="error">Not approved for {channel === 'sms' ? 'texts' : 'email'}</Tag>}
          {template.missing.length > 0 && <Tag color="error">Missing: {template.missing.join(', ')}</Tag>}
        </div>
      )}
      {channel === 'email' && !neutral && <Input value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="Subject" maxLength={200} className="msg-subject" aria-label="Subject" />}
      {neutral
        ? <Alert type="info" className="msg-composer-alert" title={purpose === 'sensitive' ? `The ${channel === 'sms' ? 'text' : 'email'} will only say “Please call us”.` : `The ${channel === 'sms' ? 'text' : 'email'} will only say “You have a new secure message”.`} description={PURPOSE_HELP[purpose]} />
        : channel === 'note'
          ? <Mentions {...textProps} onChange={setBody} autoSize={{ minRows: 2, maxRows: 10 }} placeholder="Internal note (@ to mention)" options={meta.people.filter((p) => p.status === 'active').map((p) => ({ value: p.name, label: p.name }))} className="msg-textarea" />
          : <>{!lockedToTemplate && !detail.thread.sensitive && <ReplyDraft threadId={threadId} onUse={(t) => { setBody(t); setPreview(null); }} />}
            <WriteWithAi place="message" recordId={threadId} memberId={detail.thread.member_id} field="body" name="Message" value={body} onChange={(v) => { setBody(v); setPreview(null); }} label={null} off={lockedToTemplate || Boolean(detail.thread.sensitive)}>
            <Input.TextArea {...textProps} onChange={(e) => { setBody(e.target.value); setPreview(null); }} readOnly={lockedToTemplate} autoSize={{ minRows: 2, maxRows: 12 }} className="msg-textarea"
              placeholder={lockedToTemplate ? 'Select a template' : channel === 'secure' ? 'Write a secure message' : channel === 'sms' ? 'Write a text' : 'Write an email. No health details.'} /></WriteWithAi></>}
      {files.length > 0 && <div className="msg-file-chips">{files.map((f) => <Tag key={f.id} closable onClose={() => setFiles((x) => x.filter((y) => y.id !== f.id))} icon={<PaperClipOutlined />}>{f.name} {fileSize(f.size)}</Tag>)}</div>}
      <div className="msg-composer-foot">
        <Space size={4} wrap>
          {(channel === 'secure' || channel === 'note' || channel === 'email') && <Upload showUploadList={false} multiple beforeUpload={(file) => { void attach(file); return false; }}><Button size="small" type="text" icon={<PaperClipOutlined />} aria-label="Attach file"><span className="pg-word">Attach</span></Button></Upload>}
          {outside && <Button size="small" type="text" icon={<EyeOutlined />} aria-label="Preview" onClick={() => void runPreview()} loading={busy && !preview}><span className="pg-word">Preview</span></Button>}
          {channel === 'sms' && !neutral && <Typography.Text type="secondary" className="msg-counter">{count.length} {count.length === 1 ? 'character' : 'characters'}{count.segments > 1 ? ` · ${count.segments} parts` : ''}</Typography.Text>}
        </Space>
        <Space.Compact>
          <Button type="primary" icon={<SendOutlined />} loading={busy} onClick={() => void send()} disabled={channel !== 'note' && option?.available === false}>{channel === 'note' ? 'Add note' : option?.holdUntil && !urgent && outside ? 'Send when allowed' : 'Send'}</Button>
          <Dropdown trigger={['click']} menu={{ items: [{ key: 'closed', label: channel === 'note' ? 'Add note and close' : 'Send and close' }, { key: 'open', label: channel === 'note' ? 'Add note and keep open' : 'Send and keep open' }], onClick: ({ key }) => void send(key as 'open' | 'closed') }}>
            <Button type="primary" icon={<DownOutlined />} aria-label="More ways to send" disabled={channel !== 'note' && option?.available === false} />
          </Dropdown>
        </Space.Compact>
      </div>
      <Modal open={Boolean(preview)} onCancel={() => setPreview(null)} title="Preview" width={560} footer={<Space><Button onClick={() => setPreview(null)}>Back</Button><Button type="primary" disabled={!preview || previewBlocked} onClick={() => { setPreview(null); void send(); }}>{preview?.checks.some((c) => !c.passed && c.effect === 'hold') ? 'Send when allowed' : 'Send'}</Button></Space>}>
        {preview && (
          <Space orientation="vertical" size="middle" className="ss-full">
            {preview.outside && (
              <div>
                <Typography.Text type="secondary">To {detail.person?.name ?? 'recipient'}{option?.address ? ` · ${option.address}` : ''}</Typography.Text>
                <div className="msg-outside-preview">{preview.outside.subject ? <strong className="msg-outside-subject">{preview.outside.subject}</strong> : null}{preview.outside.body}</div>
              </div>
            )}
            {preview.simulated && <Alert type="warning" showIcon title="Not connected. Messages are simulated and reach no one." />}
            {preview.reasons.length > 0 && <Alert type={previewBlocked ? 'error' : 'info'} showIcon title={previewBlocked ? 'Cannot be sent' : 'Held'} description={<ul className="msg-reasons">{preview.reasons.map((r) => <li key={r}>{r}</li>)}</ul>} />}
            <div><Typography.Text strong>Rules checked</Typography.Text><ChecksList checks={preview.checks} /></div>
          </Space>
        )}
      </Modal>
    </div>
  );
});
