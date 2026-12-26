// One thing a member sent, seen whole before staff accept it: what they reported beside what is verified, the photo or file
// itself, and the way to send it back. Precedent: opening a result in the MyChart In Basket before acting on it.
import { PdfFile } from '../pdf';
import { useQueryClient } from '@tanstack/react-query';
import { App, Button, Checkbox, Descriptions, Input, Modal, Typography } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { contentPath } from '../../modules/documents/api';
import { api } from '../../lib/api';
import { formatDate, formatDateTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { todoAnswer, type StaffTodo } from './todo-words';

export type ReviewItem = StaffTodo & { type: 'todo' | 'details' | 'signature' | 'release'; status?: string | null; member_id: string; member_name: string; bucket: string; reported: string | null; on_file: string | null; to: string; fields?: Array<{ label: string; now: string | null; sent: string | null }> };

export function ReviewDialog({ item, onClose, onDone }: { item: ReviewItem | null; onClose: () => void; onDone?: () => void }) {
  const { message } = App.useApp(); const { can } = useMeta(); const client = useQueryClient();
  const [reason, setReason] = useState<string | null>(null); const [untold, setUntold] = useState<string | null>(null); const [busy, setBusy] = useState<'verify' | 'back' | null>(null);
  const close = () => { setReason(null); onClose(); };
  if (!item) return null;
  const details = item.type === 'details';
  const file = item.response?.file as { name: string; mime?: string; document_id?: string | null } | null | undefined;
  const src = file ? (file.document_id ? contentPath(file.document_id) : `/api/members/${item.member_id}/portal/todos/${item.id}/file`) : null;
  const act = async (action: 'verify' | 'return' | 'decline') => {
    setBusy(action === 'verify' ? 'verify' : 'back');
    try {
      const done = await api<{ not_told?: boolean }>(`/api/members/${item.member_id}/portal/${details ? 'changes' : 'todos'}/${item.id}/action`, { json: { action, reason: action === 'verify' ? null : reason, ...(details && action === 'verify' && untold?.trim() ? { no_notice_reason: untold } : {}) } });
      void message.success(action === 'verify' ? 'Verified' : 'Sent back');
      if (done.not_told) void message.warning('The old phone or email could not be sent a notice. Call the member to tell them their contact details changed.', 10);
      await client.invalidateQueries({ queryKey: ['member-todos'] }); onDone?.(); close();
    } catch (e) { void message.error(e instanceof Error ? e.message : 'Could not save.'); } finally { setBusy(null); }
  };
  const back = details ? 'Decline' : 'Return';
  const contact = details && (item.fields ?? []).some((f) => f.label === 'Phone' || f.label === 'Email');
  if (item.type === 'release') return <ReleaseDialog item={item} onClose={close} />;
  return (
    <Modal open title={item.title} onCancel={close} width={640} footer={can('member.edit') ? [
      reason === null ? <Button key="back" onClick={() => setReason('')}>{back}</Button> : <Button key="send" danger loading={busy === 'back'} disabled={!reason.trim()} onClick={() => void act(details ? 'decline' : 'return')}>{details ? 'Decline' : 'Send back'}</Button>,
      <Button key="verify" type="primary" loading={busy === 'verify'} disabled={untold !== null && !untold.trim()} onClick={() => void act('verify')}>Verify</Button>,
    ] : null}>
      <p><Link to={item.to} onClick={close}>{item.member_name}</Link>{item.responded_at && <Typography.Text type="secondary"> · {formatDateTime(item.responded_at)}</Typography.Text>}
        {item.responded_as === 'helper' && <Typography.Text type="secondary"> · Helper: {item.responded_name}</Typography.Text>}
        {item.responded_as === 'staff' && <Typography.Text type="secondary"> · Entered by {item.responded_name}</Typography.Text>}</p>
      {item.question && <p>{item.question}</p>}
      {details
        ? item.fields?.map((f) => <Descriptions key={f.label} column={1} size="small" bordered className="ss-gap-bottom" title={f.label} items={[{ key: 'now', label: 'On the record now', children: f.now ?? 'Not recorded' }, { key: 'sent', label: 'Member sent', children: f.sent ?? 'Removed' }]} />)
        : <Descriptions column={1} size="small" bordered className="ss-gap-bottom" items={[{ key: 'sent', label: 'Member reported', children: item.reported ?? todoAnswer(item) }, ...(item.on_file ? [{ key: 'now', label: 'Verified on file', children: item.on_file }] : [])]} />}
      {file && src && (file.mime?.startsWith('image/') ? <a href={src} target="_blank" rel="noreferrer"><img className="ps-review-file" src={src} alt={file.name} /></a>
        : file.mime === 'application/pdf' ? <div className="ps-review-pdf"><PdfFile url={src} /></div>
          : <a href={src} target="_blank" rel="noreferrer">Open {file.name}</a>)}
      {contact && <>
        <Checkbox checked={untold !== null} onChange={(e) => setUntold(e.target.checked ? '' : null)}>Do not tell the old phone or email</Checkbox>
        {untold !== null && <><label className="ps-block" htmlFor="ps-review-untold">Why telling it would put the member in danger</label><Input.TextArea id="ps-review-untold" rows={2} maxLength={500} value={untold} onChange={(e) => setUntold(e.target.value)} /></>}
      </>}
      {reason !== null && <><label className="ps-block" htmlFor="ps-review-reason">{details ? 'Why it is declined. The member sees this.' : 'What the member should do. They see this.'}</label><Input.TextArea id="ps-review-reason" autoFocus rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} /></>}
    </Modal>
  );
}

/** A request to send records elsewhere. It is a records request: the form to sign goes from here, and the records are sent from the request. */
function ReleaseDialog({ item, onClose }: { item: ReviewItem; onClose: () => void }) {
  const { message } = App.useApp(); const { can } = useMeta(); const client = useQueryClient();
  const [busy, setBusy] = useState(false);
  const sendForm = async () => {
    setBusy(true);
    try {
      await api(`/api/members/${item.member_id}/portal/releases/${item.id}/form`, { json: {} });
      void message.success('Release form sent to sign'); await client.invalidateQueries({ queryKey: ['member-todos'] }); onClose();
    } catch (e) { void message.error(e instanceof Error ? e.message : 'Could not send the form.', 6); } finally { setBusy(false); }
  };
  return (
    <Modal open title={item.title} onCancel={onClose} width={640} footer={[
      <Link key="request" to={item.to} onClick={onClose}>Open the records request</Link>,
      can('member.edit') && item.status === 'asked' && item.on_file !== 'Signed release on file' ? <Button key="form" type="primary" className="ss-gap-left" loading={busy} onClick={() => void sendForm()}>Send release form to sign</Button> : null,
    ]}>
      <p><Link to={`/o/member/${item.member_id}`} onClick={onClose}>{item.member_name}</Link>{item.responded_at && <Typography.Text type="secondary"> · {formatDate(item.responded_at)}</Typography.Text>}</p>
      <Descriptions column={1} size="small" bordered className="ss-gap-bottom" items={(item.fields ?? []).map((f) => ({ key: f.label, label: f.label, children: f.sent ?? 'Not specified' }))} />
      <p>{item.on_file}. <Link to={`/o/member/${item.member_id}?tab=chart-consents`} onClick={onClose}>Open consents</Link></p>
    </Modal>
  );
}
