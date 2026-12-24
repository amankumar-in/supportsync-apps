// Parts of one message: its files with a look inside and "Save to Documents", and passing it on by email.
// Precedents: Gmail (preview, Save to Drive), Front (Forward keeps the answer in the same conversation).
import { useQuery } from '@tanstack/react-query';
import '../../styles/documents-files.css';
import type { JSONContent } from '@tiptap/core';
import { App, Button, Checkbox, Drawer, Dropdown, Form, Input, Modal, Select, Spin } from 'antd';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { api, ApiError } from '../../lib/api';
import { zoned } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { PicklistInput } from '../../platform/FieldInput';
import { Icon } from '../../ui/Icon';
import { Notice } from '../../ui/Page';
import { act } from '../cards/data';
import { fileUrl } from './Bits';
import { type Attachment, type Copy, errorText, firstReason, fileSize, type Message, type SendResult, type ThreadDetail } from './data';
import { EmailEditor } from './EmailEditor';
import { picturesIn, wordsOf } from './rich';
import { CopyField, useAfterSend } from './writing';
import '../../styles/messaging.css';

const office = (f: Attachment) => /wordprocessingml|spreadsheetml|^text\/csv$/.test(f.mime ?? '');
const viewable = (f: Attachment) => office(f) || /^image\/(png|jpe?g|gif|webp)$/.test(f.mime ?? '') || f.mime === 'application/pdf';
function OfficeView({ file }: { file: Attachment }) {
  const view = useQuery({ queryKey: ['messaging', 'file-view', file.id], queryFn: () => api<{ html: string }>(`/api/messaging/files/${file.id}/view`) });
  if (view.error) return <p className="msg-quiet">This file cannot be previewed. Download it instead.</p>;
  return view.data ? <div className="dx-preview-office" dangerouslySetInnerHTML={{ __html: view.data.html }} /> : <Spin />;
}

/** The words as they were written, unless something else went out in their place. */
export const showsDoc = (m: Message) => Boolean(m.doc) && (m.direction === 'in' || !m.outside_body || m.outside_body.includes(m.body));
export function MessageFiles({ m, canSave, onChanged }: { m: Message; canSave: boolean; onChanged: () => void }) {
  const { message } = App.useApp(); const navigate = useNavigate(); const [shown, setShown] = useState<Attachment | null>(null); const [busy, setBusy] = useState(false);
  // A picture that already stands in the words is not listed again.
  const inWords = showsDoc(m) ? picturesIn(m.doc) : []; const files = (m.attachments ?? []).filter((f) => !inWords.includes(f.id)); if (!files.length) return null;
  const checked = (id: string) => (m.meta?.verified as Record<string, { name: string }> | undefined)?.[id];
  const verify = async (f: Attachment) => { try { await act('verify_message_file', { message_id: m.id, file_id: f.id }); void message.success('Marked as checked'); onChanged(); } catch (e) { void message.error(errorText(e)); } };
  const file = async (f: Attachment) => {
    setBusy(true);
    try { const d = await act<{ id: string; name: string }>('save_message_file', { message_id: m.id, file_id: f.id }); void message.open({ type: 'success', content: <>Saved to Documents<Button type="link" size="small" onClick={() => void navigate(`/o/document/${d.id}`)}>Open</Button></> }); setShown(null); onChanged(); }
    catch (e) { void message.error(errorText(e)); } finally { setBusy(false); }
  };
  const items = (f: Attachment) => [
    ...(viewable(f) ? [{ key: 'view', label: 'Preview', onClick: () => setShown(f) }] : []), { key: 'get', label: <a href={fileUrl(f.id)} target="_blank" rel="noreferrer">Download</a> },
    ...(canSave ? [{ key: 'save', label: 'Save to Documents', onClick: () => void file(f) }] : []),
    ...(canSave && m.direction === 'in' && !checked(f.id) ? [{ key: 'verify', label: 'Mark as checked', onClick: () => void verify(f) }] : []),
  ];
  return (
    <div className="msg-attachments">
      {files.length > 1 && <Button size="small" type="link" onClick={() => files.forEach((f, i) => setTimeout(() => { const a = document.createElement('a'); a.href = fileUrl(f.id); a.download = f.name; a.click(); }, i * 300))}>Download all</Button>}
      {files.map((f) => (
        <span key={f.id} className="msg-attachment">
          <button type="button" className="msg-attachment-open" onClick={() => { if (viewable(f)) setShown(f); else window.open(fileUrl(f.id), '_blank', 'noreferrer'); }}><Icon name={f.mime?.startsWith('image/') ? 'camera' : 'file'} /><span className="msg-attachment-name">{f.name}</span><span className="msg-quiet">{fileSize(f.size)}</span></button>
          {m.direction === 'in' && (checked(f.id) ? <span className="msg-quiet">{`Checked by ${checked(f.id)!.name}`}</span> : <span className="msg-quiet">Member reported - not verified</span>)}
          <Dropdown trigger={['click']} menu={{ items: items(f) }}><Button size="small" type="text" icon={<Icon name="more" />} aria-label={`Actions for ${f.name}`} /></Dropdown>
        </span>
      ))}
      <Modal title={shown?.name} open={Boolean(shown)} width={960} onCancel={() => setShown(null)} destroyOnHidden footer={shown && <><Button href={fileUrl(shown.id)} target="_blank" rel="noreferrer">Download</Button>{canSave && <Button type="primary" loading={busy} onClick={() => void file(shown)}>Save to Documents</Button>}</>}>
        {shown && (office(shown) ? <OfficeView file={shown} /> : shown.mime === 'application/pdf' ? <iframe className="msg-view-file" src={fileUrl(shown.id)} title={shown.name} /> : <img className="msg-view-image" src={fileUrl(shown.id)} alt={shown.name} />)}
      </Modal>
    </div>
  );
}

/** Sends a message on. About a member it is a disclosure: purpose and kinds of information are asked, consent is checked and it is logged. */
export function ForwardPanel({ detail, m, onClose, onDone }: { detail: ThreadDetail; m: Message | null; onClose: () => void; onDone: () => void }) {
  const { can } = useMeta(); const [busy, setBusy] = useState(false); const about = Boolean(detail.thread.member_id ?? detail.person?.memberId); const may = !about || can('disclosure.create');
  return <Drawer title="Forward" open={Boolean(m)} onClose={onClose} size={640} destroyOnHidden rootClassName="ss-form-drawer" footer={<div className="ss-drawer-footer"><Button onClick={onClose}>Cancel</Button><Button type="primary" htmlType="submit" form="msg-forward" loading={busy} disabled={!may}>Forward</Button></div>}>{m && <ForwardForm detail={detail} m={m} onClose={onClose} onDone={onDone} setBusy={setBusy} may={may} about={about} />}</Drawer>;
}
function ForwardForm({ detail, m, onClose, onDone, setBusy, may, about }: { detail: ThreadDetail; m: Message; onClose: () => void; onDone: () => void; setBusy: (on: boolean) => void; may: boolean; about: boolean }) {
  const { meta } = useMeta(); const after = useAfterSend();
  const [to, setTo] = useState<Copy[]>([]); const [subject, setSubject] = useState(`Fwd: ${m.subject ?? detail.thread.subject}`); const [doc, setDoc] = useState<JSONContent | null>(null); const [files, setFiles] = useState(m.attachments.map((f) => f.id));
  const [asFile, setAsFile] = useState(false);
  const [purpose, setPurpose] = useState<string | null>(null); const [kinds, setKinds] = useState<string[]>([]); const [why, setWhy] = useState<string[]>([]); const [bad, setBad] = useState<Record<string, string>>({});
  const options = meta.picklists.find((p) => p.key === 'disclosure_category')?.options ?? [];
  const send = async () => {
    const missing = { ...(to.length ? {} : { to: 'To is required.' }), ...(about && !purpose ? { purpose: 'Purpose is required.' } : {}), ...(about && !kinds.length ? { categories: 'Information shared is required.' } : {}) }; setBad(missing); setWhy([]); if (Object.keys(missing).length) return;
    const p = to[0]!; setBusy(true);
    try {
      const r = await act<SendResult>('forward_message', { message_id: m.id, to: Object.fromEntries(Object.entries({ object: p.object, id: p.id, userId: p.userId, address: p.address }).filter(([, v]) => v)), subject, body: doc ? wordsOf(doc) : null, doc, file_ids: files, ...(asFile ? { as_attachment: true } : {}), ...(about ? { purpose, categories: kinds } : {}) });
      if (r.outcome === 'blocked') { setWhy(r.reasons); return; } after(r, 'email'); onDone(); onClose();
    } catch (e) { const f = e instanceof ApiError ? e.fields : []; if (f.length) setBad(Object.fromEntries(f.map((x) => [x.path, x.message]))); else setWhy([errorText(e)]); } finally { setBusy(false); }
  };
  if (!may) return <Notice of={[{ tone: 'warn', title: 'Your role can’t share a member’s messages outside the agency', why: 'Ask the member’s care manager to send it.' }]} />;
  return (
    <Form id="msg-forward" layout="vertical" onFinish={() => void send()} requiredMark={false}>
      <Notice of={[why.length > 0 && { tone: 'bad', title: 'Not sent', why: firstReason(why) }]} />
      <Form.Item validateStatus={bad.to ? 'error' : undefined} help={bad.to}><div className="msg-copies"><CopyField label="To" value={to} onChange={(v) => setTo(v.slice(-1))} autoFocus /></div></Form.Item>
      <Form.Item label="Subject"><Input value={subject} onChange={(e) => setSubject(e.target.value)} maxLength={200} /></Form.Item>
      <Form.Item label="Message (optional)"><EmailEditor label="Message" doc={doc} onChange={setDoc} /></Form.Item>
      {m.channel === 'email' && <Form.Item><Checkbox checked={asFile} onChange={(e) => setAsFile(e.target.checked)}>Attach the original email as a file instead of quoting it</Checkbox></Form.Item>}
      {m.attachments.length > 0 && <Form.Item label="Files (optional)"><Checkbox.Group className="msg-stack" value={files} onChange={setFiles} options={m.attachments.map((f) => ({ value: f.id, label: `${f.name} ${fileSize(f.size)}` }))} /></Form.Item>}
      {about && <Form.Item label="Purpose" validateStatus={bad.purpose ? 'error' : undefined} help={bad.purpose}><PicklistInput picklist="disclosure_purpose" value={purpose ?? undefined} onChange={(v) => setPurpose((v as string | null) ?? null)} /></Form.Item>}
      {about && <Form.Item label="Information shared" validateStatus={bad.categories ? 'error' : undefined} help={bad.categories}><Select mode="multiple" value={kinds} onChange={setKinds} options={options.map((o) => ({ value: o.value, label: o.label }))} showSearch={{ optionFilterProp: 'label' }} placeholder="Select" /></Form.Item>}
    </Form>
  );
}

/** What became of a secure email, and the way to end it. */
export function SecureLine({ m, canEdit, onChanged }: { m: Message; canEdit: boolean; onChanged: () => void }) {
  const { modal, message } = App.useApp();
  const [opened] = useState(() => Date.now());
  const secure = m.meta.secure as { ends: string; withdrawn: boolean } | undefined;
  if (!secure) return null;
  const ended = new Date(secure.ends).getTime() < opened;
  const end = () => modal.confirm({ title: 'Withdraw this secure email?', content: 'The link stops working at once. This cannot be undone.', okText: 'Withdraw', okButtonProps: { danger: true },
    onOk: () => act('withdraw_secure_email', { message_id: m.id }).then(() => { void message.success('Withdrawn'); onChanged(); }).catch((e) => void message.error(errorText(e))) });
  return (
    <p className="msg-secure-line">
      Sent as secure email, {secure.withdrawn ? 'withdrawn' : ended ? 'ended' : `ends ${zoned(secure.ends).format('MMM D, YYYY')}`}
      {canEdit && !secure.withdrawn && !ended && <Button type="link" size="small" onClick={end}>Withdraw</Button>}
    </p>
  );
}

