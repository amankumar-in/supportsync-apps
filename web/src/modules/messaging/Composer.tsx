// The reply box. The channel picker says why a channel cannot be used; the preview shows the exact
// words that will leave and every rule that was checked. Rules run again on the server when sending.
import { useAiButtons } from '../ai/WriteWithAi';
import { AiWords, type Ask } from './AiWords';
import { useQuery } from '@tanstack/react-query';
import { ReplyDraft } from '../ai/Drafts';
import { WriteWithAi } from '../ai/WriteWithAi';
import { Spark } from '../assistant/Panel';
import { ClockCircleOutlined, EyeOutlined, SendOutlined, StopOutlined, WarningOutlined } from '@ant-design/icons';
import { Alert, App, Button, Checkbox, Dropdown, Input, Mentions, Modal, type MenuProps, Select, Space, Tag, Tooltip, Typography } from 'antd';
import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router';
import type { JSONContent } from '@tiptap/core';
import { api, ApiError } from '../../lib/api';
import { useMeta } from '../../lib/meta';
import { channelIcon, fileUrl } from './Bits';
import { type Bootstrap, type Channel, type Check, type Copy, encodeMentions, errorText, firstReason, fixedWords, PURPOSE_HELP, PURPOSE_LABELS, type Purpose, type SendResult, smsCount, type ThreadDetail, CHANNEL_LABELS } from './data';
import { SnoozeDialog } from './Dialogs';
import { EmailEditor, type EmailEditorHandle } from './EmailEditor';
import { docOf, picturesIn, wordsOf } from './rich';
import { announce } from '../../lib/announce';
import { AttachButton, CopyField, SecureFields, type SecureChoice, DraftState, FileChips, forgotFile, useAfterSend, useDraft, useFiles, type Words } from './writing';
import { zoned } from '../../lib/format';
import { Icon } from '../../ui/Icon';

export interface ComposerHandle { focus: (channel?: Channel, cc?: Copy[]) => void }
interface Rendered { templateId: string; name: string; language: string | null; purpose: Purpose; approved: boolean; usedFallback: boolean; documentIds: string[]; body: string; subject: string | null; missing: string[] }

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

/** The preview is shut off from the site, so its pictures are put into it. */
async function showPictures(r: SendResult): Promise<SendResult> {
  if (!r.outside?.html) return r; let html = r.outside.html;
  for (const [, id] of html.matchAll(/src="cid:([0-9a-f-]{36})"/gi)) {
    const data = await fetch(fileUrl(id!), { credentials: 'include' }).then((x) => (x.ok ? x.blob() : null)).then((b) => (b ? new Promise<string>((ok) => { const f = new FileReader(); f.onload = () => ok(String(f.result)); f.readAsDataURL(b); }) : null)).catch(() => null);
    if (data) html = html.replaceAll(`cid:${id}`, data);
  }
  return { ...r, outside: { ...r.outside, html } };
}

export const Composer = forwardRef<ComposerHandle, { detail: ThreadDetail; boot: Bootstrap; onSent: () => void; onTyping: (typing: boolean) => void; canSend: boolean; /** Opens the dialog that logs a call, for a person nothing written can reach. */ onCall?: () => void }>(function Composer({ detail, boot, onSent, onTyping, canSend, onCall }, ref) {
  const { message, modal, notification } = App.useApp();
  const { meta, can } = useMeta();
  const threadId = detail.thread.id;
  const firstAvailable = (): Channel => {
    const last = detail.thread.channel as Channel | null;
    // A reply to a member or helper starts inside the member website, whatever the last message came by (COMM-107). Others are answered the way they wrote.
    const order: Channel[] = [...(detail.person?.memberId ? ['secure' as const] : []), ...(last && last !== 'note' ? [last] : []), 'secure', 'sms', 'email'];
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
  const [doc, setDoc] = useState<JSONContent | null>(null);
  const aiOn = useAiButtons(); const [aiAsk, setAiAsk] = useState<Ask | null>(null);
  // A member who reads Spanish gets the reply in Spanish; anyone else in English.
  const otherLanguage = detail.person?.language === 'spanish' ? 'spanish' : 'english';
  const [signatureName, setSignatureName] = useState<string | null>(null);
  const mySignatures = useQuery({ queryKey: ['messaging', 'me'], staleTime: 60_000, queryFn: () => api<{ signatures: Array<{ name: string }> }>('/api/messaging/me') }).data?.signatures ?? [];
  const [cc, setCc] = useState<Copy[]>([]); const [bcc, setBcc] = useState<Copy[]>([]); const [copies, setCopies] = useState(false);
  const [fromQueue, setFromQueue] = useState<string | null>(null);
  const froms = boot.queues.filter((x) => x.active !== false && x.email_address);
  const [secure, setSecure] = useState<SecureChoice>(null);
  const files = useFiles(threadId);
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<SendResult | null>(null); const [others, setOthers] = useState<Array<{ channel: string; result: SendResult }>>([]);

  const [ask, setAsk] = useState<null | 'later' | 'snooze'>(null);
  const [began, setBegan] = useState<string | null>(null);
  const editor = useRef<EmailEditorHandle>(null);
  const box = useRef<HTMLDivElement>(null); const [open, setOpen] = useState(false);

  // A reply that was begun here or on another computer waits in the box; one a teammate shared is opened on request.
  const words: Words = { channel, body, doc: channel === 'email' ? doc : null, subject: subject || null, cc, bcc, files: files.files, purpose, templateId: template?.templateId ?? null };
  const empty = !body.trim() && !files.files.length; const mine = detail.drafts.find((d) => d.user_id === meta.user.id) ?? null; const shared = detail.drafts.filter((d) => d.shared && d.user_id !== meta.user.id);
  const draft = useDraft({ threadId, content: words, empty, on: canSend && !detail.thread.merged_into_id }); const seen = useRef(new Set<string>());
  const load = (d: ThreadDetail['drafts'][number]) => {
    const w = d.content as Words; seen.current.add(`${d.id}:${d.version}`); draft.take({ id: d.id, version: d.version, shared: d.shared, content: w }); const next = w.channel && detail.channels.find((o) => o.channel === w.channel)?.available ? w.channel : firstAvailable();
    setChannel(next); setBody(w.body ?? ''); setDoc(w.doc ?? (w.body ? docOf(w.body) : null)); setSubject(w.subject ?? ''); setCc(w.cc ?? []); setBcc(w.bcc ?? []); setCopies(Boolean(w.cc?.length || w.bcc?.length)); files.setFiles(w.files ?? []); if (w.purpose) setPurpose(w.purpose); setBegan(d.updated_at); setOpen(true);
  };
  useEffect(() => { if (mine && empty && !draft.draft && !seen.current.has(`${mine.id}:${mine.version}`)) load(mine); }, [mine?.id, mine?.version]); // eslint-disable-line react-hooks/exhaustive-deps
  const write = (text: string, tree?: JSONContent | null) => { setBody(text); setDoc(tree === undefined ? (text ? docOf(text) : null) : tree); setPreview(null); setBegan((b) => (text.trim() ? b ?? new Date().toISOString() : null)); };
  // Somebody else answered while this reply was being written.
  const answered = began ? detail.messages.findLast((m) => m.direction === 'out' && m.author_user_id !== meta.user.id && m.author_name && m.created_at > began) : undefined;

  const option = detail.channels.find((o) => o.channel === channel);
  const outside = channel === 'sms' || channel === 'email';
  const lockedToTemplate = channel === 'sms' && !boot.settings.freeTextSms && purpose === 'operational';
  const fixed = fixedWords(channel, purpose); const neutral = fixed !== null;
  const unavailable = detail.channels.filter((o) => !o.available);
  // Nothing written reaches this person: the reasons stand in the open, with what can be done instead.
  const noWay = canSend && detail.channels.some((o) => o.channel !== 'note') && detail.channels.every((o) => o.channel === 'note' || !o.available);
  const templates = useMemo(() => boot.templates.filter((t) => !t.variant_of_id && (t.channel === 'any' || t.channel === channel || (channel === 'note' && t.channel === 'secure'))), [boot.templates, channel]);
  const count = smsCount(body);

  const pick = (next: Channel) => { if (channel === 'email' && next !== 'email' && doc) setBody(wordsOf(doc)); else if (next === 'email' && channel !== 'email') setDoc(body ? docOf(body) : null); setChannel(next); setTemplate(null); setPreview(null); if (next !== 'sms') setUrgent(false); if (lockedToTemplate || template) write(''); };
  const typeHere = (wait = 30) => setTimeout(() => { if (editor.current) editor.current.focus(); else box.current?.querySelector('textarea')?.focus(); }, wait);
  useImperativeHandle(ref, () => ({ focus: (next, to) => { if (next && next !== channel) pick(next); if (to) { setCc((was) => [...was, ...to.filter((c) => !was.some((w) => (c.address ? w.address === c.address : w.id === c.id)))]); setCopies(true); } setOpen(true); typeHere(); } }));
  const applyTemplate = async (id: string | undefined) => {
    if (!id) { setTemplate(null); if (lockedToTemplate) write(''); return; }
    try {
      const r = await api<Rendered>('/api/messaging/templates/render', { json: { templateId: id, person: detail.person ? { object: detail.person.object, id: detail.person.id } : null, channel: channel === 'note' ? 'secure' : channel } });
      if (channel === 'email' || channel === 'secure') for (const d of r.documentIds) void files.addDocument(d);
      setTemplate(r); write(r.body); if (r.subject) setSubject(r.subject); if (outside) setPurpose(r.purpose);
    } catch (e) { message.error(errorText(e)); }
  };
  const payload = (extra: Record<string, unknown> = {}) => ({
    channel, body: channel === 'note' ? encodeMentions(body, meta.people) : body, subject: channel === 'email' ? subject || null : null, templateId: template?.templateId ?? null, ...(outside || (channel === 'secure' && purpose === 'sensitive') ? { purpose } : {}),
    urgentReason: urgent ? urgentReason : undefined, attachments: channel === 'sms' ? [] : files.files, filesChecked: files.checked, promptBy: channel === 'secure' ? promptBy : null,
    ...(channel === 'email' && !neutral ? { doc, cc: secure ? [] : cc, bcc: secure ? [] : bcc, ...(fromQueue ? { fromQueueId: fromQueue } : {}), ...(signatureName ? { signatureName } : {}), ...(secure ? { secure } : {}) } : {}), ...extra,
  });
  const clear = () => { setBody(''); setDoc(null); setSubject(''); setTemplate(null); files.setFiles([]); files.setChecked(false); setCc([]); setBcc([]); setCopies(false); setSecure(null); setUrgent(false); setUrgentReason(''); setPreview(null); setBegan(null); setOpen(false); };
  const after = useAfterSend();
  const send = async ({ thenStatus, at, snooze, sure }: { thenStatus?: 'open' | 'pending' | 'closed'; at?: string; snooze?: string; sure?: boolean } = {}) => {
    if (busy) return;
    if (!body.trim() && !neutral && !files.files.length) { message.warning(channel === 'note' ? 'Write a note.' : 'Write a message or select a template.'); return; }
    if (!sure && channel !== 'sms' && !neutral && forgotFile(body, files.files)) { modal.confirm({ title: 'Send without a file?', content: 'The message mentions an attachment, but no file is attached.', okText: 'Send', onOk: () => send({ thenStatus, at, snooze, sure: true }) }); return; }
    setBusy(true); announce('Sending');
    try {
      const draftId = await draft.settle();
      const r = await api<SendResult>(`/api/messaging/threads/${threadId}/messages`, { json: payload({ undo: true, draftId, ...(thenStatus ? { thenStatus } : {}), ...(at ? { scheduledAt: at } : {}) }) });
      if (r.outcome === 'blocked') {
        announce(`Not sent. ${firstReason(r.reasons)}`, true);
        notification.error({ title: 'Not sent', description: firstReason(r.reasons), duration: 0 });
      } else { draft.done(); clear(); after(r, channel); if (snooze) await api(`/api/messaging/threads/${threadId}`, { method: 'PATCH', json: { snoozedUntil: snooze } }); }
      onTyping(false);
      onSent();
    } catch (e) { message.error(errorText(e, 'Could not send.')); } finally { setBusy(false); }
  };
  const runPreview = async () => {
    setBusy(true);
    const ask = (more: Record<string, unknown>) => api<SendResult>(`/api/messaging/threads/${threadId}/messages`, { json: payload({ dryRun: true, ...more }) });
    try {
      setPreview(await showPictures(await ask({})));
      // The same words on the other ways to reach the person, side by side (COMM-108).
      const words = channel === 'email' && doc ? wordsOf(doc) : body;
      const rest = (['secure', 'sms', 'email'] as const).filter((c) => c !== channel);
      setOthers((await Promise.all(rest.map((c) => ask({ channel: c, body: words, doc: null, templateId: null, secure: undefined, cc: [], bcc: [], attachments: [] }).then((result) => ({ channel: c as string, result })).catch(() => null)))).filter((x) => x !== null));
    }
    catch (e) { message.error(errorText(e)); } finally { setBusy(false); }
  };
  const discard = async () => { try { await draft.discard(); clear(); } catch (e) { if (e instanceof ApiError && e.status === 404) clear(); else message.error(errorText(e)); } };
  const newest = async () => { onSent(); try { const d = await api<ThreadDetail>(`/api/messaging/threads/${threadId}`); const row = d.drafts.find((x) => x.id === draft.draft?.id); if (row) load(row); else message.info('This draft was sent or discarded.'); } catch (e) { message.error(errorText(e)); } };

  if (!canSend) return <Alert type="info" showIcon className="msg-composer-off" title="You can read conversations but not reply." />;
  if (detail.thread.merged_into_id) return <Alert type="info" showIcon className="msg-composer-off" title="Merged into another conversation. Reply there." />;

  // The messages have the screen (after Front): the field stands closed in one quiet line and opens when it is asked for, the text first and one row of tools under it.
  const bySms = Boolean(detail.channels.find((o) => o.channel === 'sms')?.available); const byEmail = Boolean(detail.channels.find((o) => o.channel === 'email')?.available);
  const notifyKey = !bySms && !byEmail ? 'never' : promptBy === null ? 'none' : promptBy === 'auto' && !(bySms && byEmail) ? (bySms ? 'sms' : 'email') : promptBy;
  const disabledSend = channel !== 'note' && option?.available === false;
  const extra: NonNullable<MenuProps['items']> = [
    { key: 'then:closed', disabled: disabledSend, label: channel === 'note' ? 'Add note and close' : 'Send and close' }, { key: 'then:open', disabled: disabledSend, label: channel === 'note' ? 'Add note and keep open' : 'Send and keep open' }, { key: 'then:snooze', disabled: disabledSend, label: channel === 'note' ? 'Add note and snooze' : 'Send and remind me if no reply' },
    ...(outside ? [{ key: 'then:later', disabled: disabledSend, label: 'Send later' }] : []), { key: 'then:hide', label: 'Hide the field' }, { key: 'then:share', label: draft.draft?.shared ? 'Stop sharing draft' : 'Share draft with team', disabled: empty || (draft.draft !== null && shared.some((d) => d.id === draft.draft!.id)) },
  ];
  const WAY_WORD: Record<Channel, string> = { secure: 'Secure', sms: 'Text', email: 'Email', note: 'Note', call: 'Call', event: '' } as Record<Channel, string>;
  const ways: NonNullable<MenuProps['items']> = [
    ...detail.channels.map((o) => ({ key: `way:${o.channel}`, disabled: !o.available, icon: channelIcon(o.channel), label: <span className="msg-way">{o.label}<small>{o.available ? o.address ?? '' : firstReason(o.reasons)}</small></span> })),
    ...(channel === 'secure' && detail.person?.object === 'member' ? [{ type: 'divider' as const }, { key: 'privacy:operational', label: 'Private message', disabled: Boolean(detail.thread.sensitive) }, { key: 'privacy:sensitive', disabled: Boolean(detail.thread.sensitive), label: <span className="msg-way">Sensitive message<small>The notice only says “Please call us”. No preview in lists.</small></span> }] : []),
    // Only a notice that can really go is offered: a way that is closed for this person is no choice.
    ...(channel === 'secure' ? [{ type: 'divider' as const }, ...(!bySms && !byEmail ? [{ key: 'notify:never', disabled: true, label: <span className="msg-way">No notice will go out<small>{[detail.channels.find((o) => o.channel === 'sms'), detail.channels.find((o) => o.channel === 'email')].filter((o) => o && !o.available).map((o) => firstReason(o!.reasons)).join(' ')}</small></span> }]
      : [...(bySms && byEmail ? [{ key: 'notify:auto', label: 'Notify by text or email' }] : []), ...(bySms ? [{ key: 'notify:sms', label: 'Notify by text' }] : []), ...(byEmail ? [{ key: 'notify:email', label: 'Notify by email' }] : []), { key: 'notify:none', label: 'Don’t notify' }])] : []),
    ...(extra.length ? [{ type: 'divider' as const }, ...extra] : []),
    ...(outside && !secure ? [{ type: 'divider' as const }, ...(Object.keys(PURPOSE_LABELS) as Purpose[]).map((k) => ({ key: `purpose:${k}`, disabled: Boolean(detail.thread.sensitive), label: <span className="msg-way">{PURPOSE_LABELS[k]}<small>{PURPOSE_HELP[k]}</small></span> }))] : []),
  ];
  const onWay = (key: string) => {
    const [kind, value] = key.split(':') as [string, string];
    if (kind === 'way') pick(value as Channel); else if (kind === 'privacy') setPurpose(value as Purpose); else if (kind === 'notify') setPromptBy(value === 'none' ? null : (value as 'auto' | 'sms' | 'email')); else if (kind === 'purpose') { setPurpose(value as Purpose); setPreview(null); }
    else if (kind === 'then') { if (value === 'later' || value === 'snooze') setAsk(value); else if (value === 'share') void draft.share(!draft.draft?.shared); else if (value === 'hide') { void draft.flush(); setOpen(false); } else void send({ thenStatus: value as 'open' | 'closed' }); }
  };
  if (!open && !noWay) return <div className="msg-composer"><button type="button" className="at-open" onClick={() => { setOpen(true); typeHere(60); }}>{!empty ? `Draft: ${body.trim().slice(0, 60) || files.files[0]?.name}` : channel === 'note' ? 'Write an internal note' : `Reply by ${channel === 'sms' ? 'text' : channel === 'email' ? 'email' : 'secure message'}`}{aiOn && !detail.thread.sensitive && <Spark on />}</button></div>;

  const previewBlocked = Boolean(preview && (preview.checks.some((c) => !c.passed && c.effect === 'block') || preview.reasons.length > preview.checks.filter((c) => !c.passed).length));
  const onKey = (e: React.KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); void send(); } };
  const textProps = { value: body, onKeyDown: onKey, onFocus: () => onTyping(true), onBlur: () => onTyping(false), 'aria-label': channel === 'note' ? 'Internal note' : 'Message' };

  return (
    <div className={`msg-composer ${channel === 'note' ? 'msg-composer-note' : ''}`} ref={box}>
      {noWay && (
        <div className="msg-no-way" role="note">
          <strong>{detail.person?.name ?? 'This person'} can’t be written to right now.</strong>
          {/* The reasons, one for each way, fold away: the box stood taller than the conversation it belongs to. */}
          <details className="msg-why"><summary>Why</summary><ul className="msg-channel-why">{unavailable.filter((o) => o.channel !== 'note').map((o) => <li key={o.channel}><StopOutlined /> <strong>{o.label}:</strong> {firstReason(o.reasons)}</li>)}</ul></details>
          <div className="msg-no-way-act">
            {onCall && <Button size="small" icon={<Icon name="phone" />} onClick={onCall}>Log a call</Button>}
            {detail.person?.kind === 'member' && detail.person.memberId && can('member.edit') && <Link to={`/o/member/${detail.person.memberId}?tab=member-app`}><Button size="small">Invite to the member website</Button></Link>}
          </div>
        </div>
      )}
      {outside && !noWay && !template && option?.ownWords && !(channel === 'email' && secure) && (
        <div className="msg-composer-hints">
          <div className="msg-hint msg-hint-warn"><WarningOutlined /> <span>{option.ownWords} {detail.person?.object === 'member' && <Link to={`/o/member/${detail.person.id}?tab=messages&msg=permissions`}>Open Permissions</Link>}</span></div>
        </div>
      )}
      {outside && (option?.simulated || (option?.note && option.holdUntil)) && (
        <div className="msg-composer-hints">
          {option?.simulated && <div className="msg-hint msg-hint-warn"><WarningOutlined /> <span>{channel === 'sms' ? 'Texting' : 'Email'} is not connected. Messages are simulated and reach no one. {can('setup.integrations') && <Link to="/setup/messaging">Set up</Link>}</span></div>}
          {option?.note && option.holdUntil && (
            <div className="msg-hint msg-hint-info">
              <ClockCircleOutlined />
              <span>{option.note} <Checkbox checked={urgent} onChange={(e) => setUrgent(e.target.checked)} className="msg-urgent-check">Urgent: send now</Checkbox></span>
            </div>
          )}
          {urgent && <Input size="small" value={urgentReason} onChange={(e) => setUrgentReason(e.target.value)} maxLength={300} placeholder="Reason for urgent send" aria-label="Reason for sending during quiet hours" />}
        </div>
      )}
      {shared.map((d) => (d.id === draft.draft?.id ? null : <div key={d.id} className="msg-hint msg-hint-info"><Icon name="edit" /> <span>{d.user_name} shared a draft. {empty && <Button type="link" size="small" onClick={() => load(d)}>Open draft</Button>}</span></div>))}
      {answered && <div className="msg-hint msg-hint-warn" role="alert"><WarningOutlined /> <span>{answered.author_name} replied at {zoned(answered.created_at).format('h:mm A')}, after you began writing.</span></div>}
      {template && (template.usedFallback || !template.approved || template.missing.length > 0) && (
        <div className="msg-template-notes">
          {template.usedFallback && <Tag color="warning">No version in the recipient’s language ({detail.person?.language?.replace(/_/g, ' ') ?? 'not set'}) · Using {template.language ?? 'English'}</Tag>}
          {!template.approved && outside && <Tag color="error">Not approved for {channel === 'sms' ? 'texts' : 'email'}</Tag>}
          {template.missing.length > 0 && <Tag color="error">Missing: {template.missing.join(', ')}</Tag>}
        </div>
      )}
      {channel === 'email' && !neutral && <Input value={subject} onChange={(e) => setSubject(e.target.value)} placeholder={detail.replySubject ?? 'Subject'} maxLength={200} className="msg-subject" aria-label="Subject" suffix={<span>{!copies && !secure && <Button type="link" size="small" onClick={() => setCopies(true)}>Cc, Bcc</Button>}{!secure && <Button type="link" size="small" onClick={() => { setSecure({ days: 30, password: '' }); setCc([]); setBcc([]); setCopies(false); }}>Secure</Button>}</span>} />}
      {channel === 'email' && !neutral && secure && <SecureFields value={secure} onChange={setSecure} />}
      {channel === 'email' && !neutral && froms.length > 0 && <Select className="msg-from" aria-label="From" value={fromQueue ?? ''} onChange={(v) => setFromQueue(v || null)} popupMatchSelectWidth={false} options={[{ value: '', label: 'From: this conversation’s inbox' }, ...froms.map((x) => ({ value: x.id, label: `From: ${x.from_name?.trim() || boot.settings.displayName} <${x.email_address}>` }))]} />}
      {channel === 'email' && !neutral && !secure && mySignatures.length > 0 && <Select className="msg-from" aria-label="Signature" value={signatureName ?? ''} onChange={(v) => setSignatureName(v || null)} popupMatchSelectWidth={false} options={[{ value: '', label: 'Signature: usual' }, ...mySignatures.map((x) => ({ value: x.name, label: `Signature: ${x.name}` }))]} />}
      {channel === 'email' && !neutral && copies && <div className="msg-copies"><CopyField label="Also to" value={cc.filter((c) => c.to)} onChange={(v) => setCc([...v.map((c) => ({ ...c, to: true })), ...cc.filter((c) => !c.to)])} /><CopyField label="Cc" value={cc.filter((c) => !c.to)} onChange={(v) => setCc([...cc.filter((c) => c.to), ...v])} /><CopyField label="Bcc" value={bcc} onChange={setBcc} /></div>}
      {neutral
        ? <Alert type="info" className="msg-composer-alert" title={fixed} />
        : channel === 'note'
          ? <Mentions {...textProps} onChange={(t) => write(t)} autoSize={{ minRows: 2, maxRows: 10 }} placeholder="Internal note (@ to mention)" options={meta.people.filter((p) => p.status === 'active').map((p) => ({ value: p.name, label: p.name }))} className="msg-textarea" />
          : <>{aiOn && !lockedToTemplate && !detail.thread.sensitive && (channel === 'email' ? (doc ? wordsOf(doc) : '') : body).trim() !== '' && (
            <Button type="link" size="small" className="msg-translate" onClick={() => setAiAsk({ title: `Translation to ${otherLanguage === 'spanish' ? 'Spanish' : 'English'}`, name: 'translate_in_conversation', input: { thread_id: threadId, text: (channel === 'email' ? (doc ? wordsOf(doc) : '') : body).trim(), language: otherLanguage } })}>Translate to {otherLanguage === 'spanish' ? 'Spanish' : 'English'}</Button>)}
          <AiWords ask={aiAsk} onClose={() => setAiAsk(null)} onUse={(t) => write(t)} />
          {!lockedToTemplate && !detail.thread.sensitive && <ReplyDraft threadId={threadId} onUse={(t) => write(t)} />}
            <WriteWithAi place="message" recordId={threadId} memberId={detail.thread.member_id} field="body" name="Message" value={body} onChange={(v) => write(v)} label={null} off={lockedToTemplate || Boolean(detail.thread.sensitive)}>
            {channel === 'email'
              ? <EmailEditor ref={editor} label="Message" doc={doc} onChange={(tree, text) => write(text, tree)} readOnly={lockedToTemplate} placeholder={secure ? 'Write the email. It is read only on our page.' : 'Write an email. No health details.'} onSend={() => void send()} onFiles={files.add} onPicture={files.picture} onFocus={() => onTyping(true)} onBlur={() => onTyping(false)} />
              : <Input.TextArea {...textProps} onChange={(e) => write(e.target.value)} readOnly={lockedToTemplate} autoSize={{ minRows: 2, maxRows: 12 }} className="msg-textarea"
                  placeholder={lockedToTemplate ? 'Select a template' : channel === 'secure' ? 'Write a secure message' : 'Write a text'} />}</WriteWithAi></>}
      {channel !== 'sms' && <FileChips files={files} inWords={channel === 'email' ? picturesIn(doc) : []} ask={channel === 'email' && Boolean(detail.thread.member_id ?? detail.person?.memberId)} />}
      {channel === 'sms' && files.files.length > 0 && <div className="msg-hint msg-hint-warn"><WarningOutlined /> <span>Texts can’t include files. The files stay in the draft and go by email or secure message.</span></div>}
      <div className="msg-composer-foot">
        <Space size={4} className="msg-tools">
          <Dropdown trigger={['click']} menu={{ items: ways, selectable: true, multiple: true, selectedKeys: [`way:${channel}`, `privacy:${purpose === 'sensitive' ? 'sensitive' : 'operational'}`, `notify:${notifyKey}`, `purpose:${purpose}`], onClick: ({ key }) => onWay(key) }}>
            <Button size="small" type="text" className="msg-way-button" icon={channelIcon(channel)} aria-label={`Way of sending: ${option?.label ?? 'Internal note'}`}><span>{WAY_WORD[channel]}{channel === 'secure' && purpose === 'sensitive' ? ', sensitive' : ''}</span><Icon name="down" size={12} /></Button>
          </Dropdown>
          <Select allowClear showSearch={{ optionFilterProp: 'label' }} size="small" placeholder={lockedToTemplate ? 'Select template' : 'Template'} variant="borderless" className="msg-template-select" value={template?.templateId && templates.some((t) => t.id === template.templateId) ? template.templateId : undefined}
            onChange={(id) => void applyTemplate(id)} options={templates.map((t) => ({ value: t.id, label: t.name + (t.shortcut ? `  /${t.shortcut}` : '') }))} aria-label="Template" notFoundContent="No templates" />
          {channel !== 'sms' && <AttachButton files={files} word />}
          {outside && <Button size="small" type="text" icon={<EyeOutlined />} aria-label="Preview" onClick={() => void runPreview()} loading={busy && !preview}><span className="pg-word">Preview</span></Button>}
          {channel === 'sms' && !neutral && <Typography.Text type="secondary" className="msg-counter">{count.length} {count.length === 1 ? 'character' : 'characters'}{count.segments > 1 ? ` · ${count.segments} parts` : ''}</Typography.Text>}
          {!empty && draft.draft && <Tooltip title="Discard draft"><Button size="small" type="text" icon={<Icon name="trash" />} aria-label="Discard draft" onClick={() => void discard()} /></Tooltip>}
          {!empty && <DraftState state={draft.state} shared={draft.draft?.shared} onNewest={() => void newest()} />}
          
        </Space>
        <Button type="primary" icon={<SendOutlined />} loading={busy} onClick={() => void send()} disabled={channel !== 'note' && option?.available === false}>{channel === 'note' ? 'Add note' : option?.holdUntil && !urgent && outside ? 'Send when allowed' : 'Send'}</Button>
      </div>
      <SnoozeDialog open={ask !== null} title={ask === 'later' ? 'Send later' : channel === 'note' ? 'Add note and snooze until' : 'Remind me if no reply by'} ok={ask === 'later' ? 'Schedule' : 'Send'} onClose={() => setAsk(null)} onPick={(iso) => send(ask === 'later' ? { at: iso } : { snooze: iso })} />
      <Modal open={Boolean(preview)} onCancel={() => setPreview(null)} title={channel !== 'email' ? 'Preview' : secure ? 'Preview: secure email' : 'Preview: ordinary email, not encrypted'} width={560} footer={<Space><Button onClick={() => setPreview(null)}>Back</Button><Button type="primary" disabled={!preview || previewBlocked} onClick={() => { setPreview(null); void send(); }}>{preview?.checks.some((c) => !c.passed && c.effect === 'hold') ? 'Send when allowed' : 'Send'}</Button></Space>}>
        {preview && (
          <Space orientation="vertical" size="middle" className="ss-full">
            {preview.outside && (
              <div>
                <Typography.Text type="secondary">To {detail.person?.name ?? 'recipient'}{option?.address ? ` · ${option.address}` : ''}</Typography.Text>
                <div className="msg-outside-preview">{preview.outside.subject ? <strong className="msg-outside-subject">{preview.outside.subject}</strong> : null}{preview.outside.html ? <iframe className="msg-outside-page" sandbox="" srcDoc={preview.outside.html} title="Email" /> : preview.outside.body}</div>
              </div>
            )}
            {(detail.person as { object?: string } | null)?.object === 'member_contact' && channel !== 'secure' && <Alert type="warning" showIcon title="This goes to a helper. Say nothing about the member’s care." />}
            {preview.simulated && <Alert type="warning" showIcon title="Not connected. Messages are simulated and reach no one." />}
            {preview.reasons.length > 0 && <Alert type={previewBlocked ? 'error' : 'info'} showIcon title={previewBlocked ? 'Cannot be sent' : 'Held'} description={firstReason(preview.reasons)} />}
            {others.length > 0 && <div><Typography.Text strong>Other ways</Typography.Text><ul className="msg-reasons">{others.map((o) => <li key={o.channel}><strong>{CHANNEL_LABELS[o.channel as Channel]}</strong>{': '}{o.result.outcome === 'preview' && !o.result.checks.some((c) => !c.passed && c.effect === 'block') && o.result.reasons.length === 0 ? o.result.outside?.body ?? 'The words stay in the member website.' : firstReason(o.result.reasons)}</li>)}</ul></div>}
            <div><Typography.Text strong>Rules checked</Typography.Text><ChecksList checks={preview.checks} /></div>
          </Space>
        )}
      </Modal>
    </div>
  );
});
