// A new message, written the way Front and Gmail do it: a compose window docked at the bottom right that can be
// minimized or enlarged while the inbox stays usable. Pick who it is for, the channel (each one says why it cannot
// be used), write or insert a template, attach files and send. The conversation is created when the message goes;
// a message the rules refuse leaves no empty conversation behind. Rules run again on the server when sending.
import { CloseOutlined, CompressOutlined, ExpandOutlined, MinusOutlined, SendOutlined, SettingOutlined, StopOutlined, WarningOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Alert, App, Button, Dropdown, Input, Radio, Segmented, Select, Space, Switch, Tag, Tooltip, Typography } from 'antd';
import { useEffect, useMemo, useState } from 'react';
import type { JSONContent } from '@tiptap/core';
import { api } from '../../lib/api';
import { PicklistInput } from '../../platform/FieldInput';
import { channelIcon, OBJECT_WORD, PersonPicker, type PersonChoice } from './Bits';
import { Icon } from '../../ui/Icon';
import { WriteWithAi } from '../ai/WriteWithAi';
import { type Bootstrap, type Channel, type ChannelOption, type Copy, errorText, firstReason, fixedWords, PURPOSE_HELP, PURPOSE_LABELS, type Purpose, type SendResult, smsCount, useBootstrap } from './data';
import { SnoozeDialog } from './Dialogs';
import { EmailEditor } from './EmailEditor';
import { docOf, picturesIn, wordsOf } from './rich';
import { announce } from '../../lib/announce';
import { AttachButton, CopyField, SecureFields, type SecureChoice, type Draft, DraftState, FileChips, forgotFile, useAfterSend, useDraft, useFiles, type Words } from './writing';
import '../../styles/messaging.css';

interface Rendered { templateId: string; purpose: Purpose; approved: boolean; usedFallback: boolean; body: string; subject: string | null; missing: string[]; language: string | null }
interface Options { options: ChannelOption[]; care_warning?: string | null; /** For a number or address typed by hand: whose it is. */ people?: PersonChoice[]; person: { name: string; language: string | null; safetyHold: boolean } | null }

interface Props { open: boolean; onClose: () => void; onSent: (threadId: string) => void; boot?: Bootstrap; preset?: PersonChoice | null; /** A new message somebody began earlier. */ draft?: Draft | null; /** Words to start from. */ text?: string }
/** Each message has a window of its own: what the last one held is gone with it. */
export function ComposeWindow({ open, ...rest }: Props) { return open ? <Compose key={rest.draft?.id ?? `${rest.preset?.object ?? ''}${rest.preset?.id ?? ''}`} {...rest} /> : null; }

function Compose({ onClose, onSent, boot: given, preset, draft: begun, text }: Omit<Props, 'open'>) {
  // A page outside the inbox opens this window without the agency's messaging settings: they are asked for here.
  const own = useBootstrap(!given); const boot = given ?? own.data;
  const { message, modal } = App.useApp(); const start = begun?.content;
  const [size, setSize] = useState<'normal' | 'min' | 'max'>('normal');
  const [to, setTo] = useState<'person' | 'address'>(start?.address ? 'address' : 'person');
  const [person, setPerson] = useState<PersonChoice | null>(start?.to ?? preset ?? null);
  const [address, setAddress] = useState(start?.address ?? '');
  const [channel, setChannel] = useState<Channel | null>(start?.channel ?? null);
  const [subject, setSubject] = useState(start?.subject ?? '');
  const [topic, setTopic] = useState(start?.topic ?? '');
  const [body, setBody] = useState(start?.body ?? text ?? ''); const [doc, setDoc] = useState<JSONContent | null>(start?.doc ?? (start?.body ?? text ? docOf(start?.body ?? text!) : null));
  const [cc, setCc] = useState<Copy[]>(start?.cc ?? []); const [bcc, setBcc] = useState<Copy[]>(start?.bcc ?? []); const [copies, setCopies] = useState(Boolean(start?.cc?.length || start?.bcc?.length));
  const [secure, setSecure] = useState<SecureChoice>(null);
  const [purpose, setPurpose] = useState<Purpose>(start?.purpose ?? 'operational');
  const [template, setTemplate] = useState<Rendered | null>(null);
  const files = useFiles(null, start?.files);
  const [more, setMore] = useState(false);
  const [queueId, setQueueId] = useState<string | null>(start?.queueId ?? null);
  const [category, setCategory] = useState<string | null>(start?.category ?? null);
  const [priority, setPriority] = useState<string>(start?.priority ?? 'normal');
  const [sensitive, setSensitive] = useState(start?.sensitive ?? false);
  const [busy, setBusy] = useState(false); const [later, setLater] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  const [showWhy, setShowWhy] = useState(false);
  const words: Words = { channel, body, doc: channel === 'email' ? doc : null, subject: subject || null, cc, bcc, files: files.files, purpose, templateId: template?.templateId ?? null, to: to === 'person' ? person : null, address: to === 'address' ? address : '', queueId, category, priority, sensitive, topic };
  const empty = !body.trim() && !subject.trim() && !files.files.length;
  const draft = useDraft({ threadId: null, content: words, empty, on: true, start: begun }); const after = useAfterSend(onSent);
  const write = (text: string, tree?: JSONContent | null) => { setBody(text); setDoc(tree === undefined ? (text ? docOf(text) : null) : tree); };
  const pick = (next: Channel | null) => { if (channel === 'email' && next !== 'email' && doc) setBody(wordsOf(doc)); else if (next === 'email' && channel !== 'email') setDoc(body ? docOf(body) : null); setChannel(next); };

  const toMember = to === 'person' && person?.object === 'member' ? person.id : null;
  const recipient = to === 'person' ? (person ? { object: person.object, id: person.id } : null) : address.trim().length >= 5 ? { address: address.trim() } : null;
  const optionsQuery = useQuery({
    queryKey: ['messaging', 'compose-options', recipient],
    enabled: Boolean(recipient),
    queryFn: () => api<Options>('/api/messaging/compose/options', { json: { person: recipient } }),
    retry: false,
  });
  // A typed number or address that belongs to one person on file is a message to that person, whose permissions count. When several share it, the sender says who is meant.
  const owners = to === 'address' ? optionsQuery.data?.people ?? [] : []; const only = owners.length === 1 ? owners[0]! : null; const choosePerson = (one: PersonChoice) => { setPerson(one); setTo('person'); setAddress(''); };
  useEffect(() => { if (only) choosePerson(only); }, [only?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const options = useMemo(() => (optionsQuery.data?.people?.length ? [] : optionsQuery.data?.options ?? []).filter((o) => o.channel !== 'note'), [optionsQuery.data]);
  // The first channel that can reach the person: secure message first (health details are allowed there), then text, then email.
  useEffect(() => {
    if (!options.length) return;
    if (channel && options.find((o) => o.channel === channel)?.available) return;
    pick((['secure', 'sms', 'email'] as Channel[]).find((c) => options.find((o) => o.channel === c)?.available) ?? null);
  }, [options]); // eslint-disable-line react-hooks/exhaustive-deps

  const option = options.find((o) => o.channel === channel);
  const outside = channel === 'sms' || channel === 'email';
  const lockedToTemplate = channel === 'sms' && !boot?.settings.freeTextSms && purpose === 'operational';
  const fixed = fixedWords(channel, sensitive ? 'sensitive' : purpose); const neutral = fixed !== null;
  const templates = (boot?.templates ?? []).filter((t) => !t.variant_of_id && channel && (t.channel === 'any' || t.channel === channel));
  const aboutMember = person?.object === 'member' || person?.object === 'member_contact';
  const count = smsCount(body);

  // Closing keeps the words as a draft; the bin throws them away.
  const close = () => { void draft.flush().then(() => { if (!empty) void message.info('Saved in Drafts'); }); onClose(); };
  const discard = async () => { try { await draft.discard(); onClose(); } catch (e) { message.error(errorText(e)); } };
  const applyTemplate = async (id: string | undefined) => {
    if (!id) { setTemplate(null); if (lockedToTemplate) write(''); return; }
    try {
      const r = await api<Rendered>('/api/messaging/templates/render', { json: { templateId: id, person: person ? { object: person.object, id: person.id } : null, channel } });
      setTemplate(r); write(r.body); if (r.subject) setSubject(r.subject); if (outside) setPurpose(r.purpose);
    } catch (e) { message.error(errorText(e)); }
  };
  const send = async ({ thenStatus, at, sure }: { thenStatus?: 'open' | 'pending' | 'closed'; at?: string; sure?: boolean } = {}) => {
    if (busy) return;
    if (!recipient) { message.warning('Select a recipient.'); return; }
    if (!channel || option?.available === false) { message.warning('No channel is available for this recipient.'); return; }
    if (!body.trim() && !neutral && !files.files.length) { message.warning('Write a message or select a template.'); return; }
    if (!sure && channel !== 'sms' && !neutral && forgotFile(body, files.files)) { modal.confirm({ title: 'Send without a file?', content: 'The message mentions an attachment, but no file is attached.', okText: 'Send', onOk: () => send({ thenStatus, at, sure: true }) }); return; }
    setBusy(true); setRefused(null); announce('Sending');
    try {
      const draftId = await draft.settle();
      const r = await api<{ id: string | null; result: SendResult | null }>('/api/messaging/threads', {
        json: {
          person: to === 'person' ? recipient : { address: address.trim() }, subject: topic.trim() || undefined, queueId, category, priority, sensitive,
          message: { channel, body, subject: channel === 'email' ? subject || null : null, templateId: template?.templateId ?? null, ...(outside ? { purpose: sensitive ? 'sensitive' : purpose } : {}), attachments: channel === 'sms' ? [] : files.files, filesChecked: files.checked, undo: true, draftId, ...(channel === 'email' && !neutral ? { doc, cc: secure ? [] : cc, bcc: secure ? [] : bcc, ...(secure ? { secure } : {}) } : {}), ...(thenStatus ? { thenStatus } : {}), ...(at ? { scheduledAt: at } : {}) },
        },
      });
      if (!r.id || r.result?.outcome === 'blocked') { const why = firstReason(r.result?.reasons); announce(`Not sent. ${why}`, true); setRefused(why); return; }
      draft.done(); if (r.result) after(r.result, channel);
      onSent(r.id);
      onClose();
    } catch (e) { message.error(errorText(e, 'Could not send.')); } finally { setBusy(false); }
  };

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
            <Radio.Group size="small" value={to} onChange={(e) => { setTo(e.target.value as 'person' | 'address'); setPerson(null); setAddress(''); }} optionType="button" options={[{ value: 'person', label: 'Record' }, { value: 'address', label: 'Phone or email' }]} aria-label="Send to" />
          </div>
          {owners.length > 1 && (
            <div className="msg-compose-row">
              <span className="msg-compose-label">Who</span>
              <div className="msg-compose-owners" role="group" aria-label="People with this number or address">{owners.map((o) => <Button key={`${o.object}:${o.id}`} size="small" onClick={() => choosePerson(o)}>{o.name} ({OBJECT_WORD[o.object] ?? 'Person'})</Button>)}</div>
            </div>
          )}
          {recipient && !owners.length && (
            <div className="msg-compose-row">
              <span className="msg-compose-label">Via</span>
              <div className="msg-compose-field">
                {optionsQuery.isError ? <Typography.Text type="danger">{errorText(optionsQuery.error)}</Typography.Text>
                  : <Segmented<Channel> size="small" value={channel ?? undefined} onChange={(c) => { pick(c); setTemplate(null); if (lockedToTemplate) write(''); }} aria-label="Channel"
                      options={(options.length ? options : [{ channel: 'secure', label: 'Secure message', available: false, reasons: ['Checking…'] } as ChannelOption]).map((o) => ({ value: o.channel, disabled: !o.available, label: <Tooltip title={o.available ? o.address ?? undefined : firstReason(o.reasons)}><span className="msg-channel-option">{channelIcon(o.channel)} {o.label}</span></Tooltip> }))} />}
              </div>
            </div>
          )}
          {options.some((o) => o.available) && options.some((o) => !o.available) && (
            <div>
              <Button type="link" size="small" icon={<Icon name="info" />} aria-expanded={showWhy} onClick={() => setShowWhy((v) => !v)}>{showWhy ? 'Hide reasons' : 'Why unavailable?'}</Button>
              {showWhy && <ul className="msg-channel-why">{options.filter((o) => !o.available).map((o) => <li key={o.channel}><strong>{o.label}:</strong> {firstReason(o.reasons)}</li>)}</ul>}
            </div>
          )}
          {options.length > 0 && !options.some((o) => o.available) && (
            <p className="msg-channel-why"><StopOutlined /> {firstReason(options.find((o) => !o.available)?.reasons)}</p>
          )}
          {outside && option?.simulated && <div className="msg-hint msg-hint-warn"><WarningOutlined /> <span>{channel === 'sms' ? 'Texting' : 'Email'} is not connected. Messages are simulated and reach no one.</span></div>}
          {channel === 'sms' && option?.typed && !template && !neutral && <div className="msg-hint msg-hint-warn"><WarningOutlined /> <span>{option.typed}</span></div>}
          {outside && option?.note && option.holdUntil && <div className="msg-hint msg-hint-info"><span>{option.note}</span></div>}
          {channel === 'email' && !neutral && <Input variant="borderless" value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="Email subject" maxLength={200} className="msg-compose-subject" aria-label="Email subject" suffix={<span>{!copies && !secure && <Button type="link" size="small" onClick={() => setCopies(true)}>Cc, Bcc</Button>}{!secure && <Button type="link" size="small" onClick={() => { setSecure({ days: 30, password: '' }); setCc([]); setBcc([]); setCopies(false); }}>Secure</Button>}</span>} />}
          {channel === 'email' && !neutral && secure && <SecureFields value={secure} onChange={setSecure} />}
      {channel === 'email' && !neutral && copies && <div className="msg-copies"><CopyField label="Also to" value={cc.filter((c) => c.to)} onChange={(v) => setCc([...v.map((c) => ({ ...c, to: true })), ...cc.filter((c) => !c.to)])} /><CopyField label="Cc" value={cc.filter((c) => !c.to)} onChange={(v) => setCc([...cc.filter((c) => c.to), ...v])} /><CopyField label="Bcc" value={bcc} onChange={setBcc} /></div>}
          <div className="msg-compose-tools">
            <Select allowClear showSearch={{ optionFilterProp: 'label' }} size="small" disabled={!channel} placeholder={lockedToTemplate ? 'Select template' : 'Insert template'} className="msg-template-select"
              value={template?.templateId} onChange={(id) => void applyTemplate(id)} options={templates.map((t) => ({ value: t.id, label: t.name + (t.shortcut ? `  /${t.shortcut}` : '') }))} aria-label="Template" notFoundContent="No templates" />
            {outside && !sensitive && !secure && <Select<Purpose> size="small" value={purpose} onChange={setPurpose} className="msg-purpose-select" aria-label="Purpose" options={(Object.keys(PURPOSE_LABELS) as Purpose[]).map((p) => ({ value: p, label: PURPOSE_LABELS[p], title: PURPOSE_HELP[p] }))} />}
          </div>
          {template && (template.usedFallback || !template.approved || template.missing.length > 0) && (
            <div className="msg-template-notes">
              {template.usedFallback && <Tag color="warning">No version in the recipient’s language · Using {(template.language ?? 'English').replace(/^./, (c) => c.toUpperCase())}</Tag>}
              {!template.approved && outside && <Tag color="error">Not approved for {channel === 'sms' ? 'texts' : 'email'}</Tag>}
              {template.missing.length > 0 && <Tag color="error">Missing: {template.missing.join(', ')}</Tag>}
            </div>
          )}
          <div className="msg-compose-text">
            {neutral
              ? <Alert type="info" title={fixed} />
              : channel === 'email' ? <EmailEditor label="Message" doc={doc} onChange={(tree, text) => write(text, tree)} readOnly={lockedToTemplate} placeholder={secure ? 'Write the email. It is read only on our page.' : 'Write an email. No health details.'} onSend={() => void send()} onFiles={files.add} onPicture={files.picture} />
              : <WriteWithAi place="message" memberId={toMember} field="body" name="Message" around={() => ({ channel: channel ?? '' })} value={body} onChange={(v) => write(v)} label={null} off={lockedToTemplate || sensitive || !toMember}>
                <Input.TextArea value={body} onChange={(e) => write(e.target.value)} readOnly={lockedToTemplate} variant="borderless" autoSize={{ minRows: size === 'max' ? 14 : 6, maxRows: size === 'max' ? 30 : 12 }} aria-label="Message"
                  onKeyDown={(e) => { if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); void send(); } }}
                  placeholder={!recipient ? 'Select a recipient first' : !channel ? (optionsQuery.isFetching ? 'Checking channels…' : 'No channel available') : lockedToTemplate ? 'Select a template' : channel === 'secure' ? 'Write a secure message' : 'Enter a message'} />
              </WriteWithAi>}
          </div>
          {channel !== 'sms' && <FileChips files={files} inWords={channel === 'email' ? picturesIn(doc) : []} ask={channel === 'email' && aboutMember} />}
          {optionsQuery.data?.care_warning ? <Alert type="warning" showIcon title="Do not write care details" description={optionsQuery.data.care_warning} /> : null}
          {refused && <Alert type="error" showIcon title="Not sent" description={refused} />}
          {more && (
            <div className="msg-compose-more">
              <label className="msg-compose-more-item"><span>Inbox subject</span><Input size="small" value={topic} onChange={(e) => setTopic(e.target.value)} maxLength={200} placeholder="Visible to staff only" /></label>
              <label className="msg-compose-more-item"><span>Team inbox</span><Select size="small" allowClear placeholder="None" aria-label="Team inbox" value={queueId} onChange={(v) => setQueueId(v ?? null)} options={(boot?.queues ?? []).filter((q) => q.active !== false).map((q) => ({ value: q.id, label: q.name }))} /></label>
              <label className="msg-compose-more-item"><span>Category</span><PicklistInput aria-label="Category" picklist="conversation_category" value={category ?? undefined} onChange={(v: unknown) => setCategory((v as string) ?? null)} /></label>
              <label className="msg-compose-more-item"><span>Priority</span><PicklistInput aria-label="Priority" picklist="priority" value={priority} onChange={(v: unknown) => setPriority(String(v ?? 'normal'))} /></label>
              <label className="msg-compose-more-item"><span>Sensitive</span><Switch size="small" checked={sensitive} onChange={setSensitive} aria-label="Sensitive: hides the preview; texts and email only say “Please call us”" /></label>
            </div>
          )}
          <footer className="msg-compose-foot">
            <Space size={4} wrap>
              <Space.Compact>
                <Button type="primary" icon={<SendOutlined />} loading={busy} disabled={!channel || option?.available === false} onClick={() => void send()}>{option?.holdUntil && outside ? 'Send when allowed' : 'Send'}</Button>
                <Dropdown trigger={['click']} disabled={!channel || option?.available === false} menu={{ items: [{ key: 'closed', label: 'Send and close' }, { key: 'pending', label: 'Send and mark waiting' }, ...(outside ? [{ key: 'later', label: 'Send later' }] : [])], onClick: ({ key }) => { if (key === 'later') setLater(true); else void send({ thenStatus: key as 'pending' | 'closed' }); } }}>
                  <Button type="primary" aria-label="More ways to send" icon={<Icon name="down" size={12} />} />
                </Dropdown>
              </Space.Compact>
              {channel !== 'sms' && <AttachButton files={files} />}
              <Tooltip title="Conversation options"><Button type="text" icon={<SettingOutlined />} aria-label="Conversation options" aria-expanded={more} onClick={() => setMore((v) => !v)} /></Tooltip>
              {!empty && <Tooltip title="Discard draft"><Button type="text" icon={<Icon name="trash" />} aria-label="Discard draft" onClick={() => void discard()} /></Tooltip>}
              {!empty && <DraftState state={draft.state} />}
            </Space>
            {channel === 'sms' && !neutral && <Typography.Text type="secondary" className="msg-counter">{count.length} {count.length === 1 ? 'character' : 'characters'}{count.segments > 1 ? ` · ${count.segments} parts` : ''}</Typography.Text>}
          </footer>
        </div>
      )}
      <SnoozeDialog open={later} title="Send later" ok="Schedule" onClose={() => setLater(false)} onPick={(iso) => send({ at: iso })} />
    </section>
  );
}

