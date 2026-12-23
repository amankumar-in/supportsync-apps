// One thing a member sent, seen whole before staff accept it: what they reported beside what is verified, the photo or file
// itself, and the way to send it back. Precedent: opening a result in the MyChart In Basket before acting on it.
import { useQueryClient } from '@tanstack/react-query';
import { App, Button, Descriptions, Input, Modal, Typography } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { contentPath } from '../../modules/documents/api';
import { api } from '../../lib/api';
import { formatDateTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { todoAnswer, type StaffTodo } from './todo-words';

export type ReviewItem = StaffTodo & { type: 'todo' | 'details' | 'signature' | 'release'; status?: string | null; member_id: string; member_name: string; bucket: string; reported: string | null; on_file: string | null; to: string; fields?: Array<{ label: string; now: string | null; sent: string | null }> };

export function ReviewDialog({ item, onClose, onDone }: { item: ReviewItem | null; onClose: () => void; onDone?: () => void }) {
  const { message } = App.useApp(); const { can } = useMeta(); const client = useQueryClient();
  const [reason, setReason] = useState<string | null>(null); const [busy, setBusy] = useState<'verify' | 'back' | null>(null);
  const close = () => { setReason(null); onClose(); };
  if (!item) return null;
  const details = item.type === 'details';
  const file = item.response?.file as { name: string; mime?: string; document_id?: string | null } | null | undefined;
  const src = file ? (file.document_id ? contentPath(file.document_id) : `/api/members/${item.member_id}/portal/todos/${item.id}/file`) : null;
  const act = async (action: 'verify' | 'return' | 'decline') => {
    setBusy(action === 'verify' ? 'verify' : 'back');
    try {
      await api(`/api/members/${item.member_id}/portal/${details ? 'changes' : 'todos'}/${item.id}/action`, { json: { action, reason: action === 'verify' ? null : reason } });
      void message.success(action === 'verify' ? 'Verified' : 'Sent back');
      await client.invalidateQueries({ queryKey: ['member-todos'] }); onDone?.(); close();
    } catch (e) { void message.error(e instanceof Error ? e.message : 'Could not save.'); } finally { setBusy(null); }
  };
  const back = details ? 'Decline' : 'Return';
  if (item.type === 'release') return <ReleaseDialog item={item} onClose={close} />;
  return (
    <Modal open title={item.title} onCancel={close} width={640} footer={can('member.edit') ? [
      reason === null ? <Button key="back" onClick={() => setReason('')}>{back}</Button> : <Button key="send" danger loading={busy === 'back'} disabled={!reason.trim()} onClick={() => void act(details ? 'decline' : 'return')}>{details ? 'Decline' : 'Send back'}</Button>,
      <Button key="verify" type="primary" loading={busy === 'verify'} onClick={() => void act('verify')}>Verify</Button>,
    ] : null}>
      <p><Link to={item.to} onClick={close}>{item.member_name}</Link>{item.responded_at && <Typography.Text type="secondary"> · {formatDateTime(item.responded_at)}</Typography.Text>}
        {item.responded_as === 'helper' && <Typography.Text type="secondary"> · Helper: {item.responded_name}</Typography.Text>}
        {item.responded_as === 'staff' && <Typography.Text type="secondary"> · Entered by {item.responded_name}</Typography.Text>}</p>
      {item.question && <p>{item.question}</p>}
      {details
        ? item.fields?.map((f) => <Descriptions key={f.label} column={1} size="small" bordered className="ss-gap-bottom" title={f.label} items={[{ key: 'now', label: 'On the record now', children: f.now ?? 'Not recorded' }, { key: 'sent', label: 'Member sent', children: f.sent ?? 'Removed' }]} />)
        : <Descriptions column={1} size="small" bordered className="ss-gap-bottom" items={[{ key: 'sent', label: 'Member reported', children: item.reported ?? todoAnswer(item) }, ...(item.on_file ? [{ key: 'now', label: 'Verified on file', children: item.on_file }] : [])]} />}
      {file && src && (file.mime?.startsWith('image/') ? <a href={src} target="_blank" rel="noreferrer"><img className="ps-review-file" src={src} alt={file.name} /></a>
        : file.mime === 'application/pdf' ? <iframe className="ps-review-pdf" src={src} title={file.name} />
          : <a href={src} target="_blank" rel="noreferrer">Open {file.name}</a>)}
      {reason !== null && <><label className="ps-block" htmlFor="ps-review-reason">{details ? 'Why it is declined. The member sees this.' : 'What the member should do. They see this.'}</label><Input.TextArea id="ps-review-reason" autoFocus rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} /></>}
    </Modal>
  );
}

/** A request to send records elsewhere: the form goes first, the records only once it is signed. */
function ReleaseDialog({ item, onClose }: { item: ReviewItem; onClose: () => void }) {
  const { message } = App.useApp(); const { can } = useMeta(); const client = useQueryClient();
  const [reason, setReason] = useState<string | null>(null);
  const act = async (action: 'form_sent' | 'sent' | 'declined') => {
    try {
      await api(`/api/members/${item.member_id}/portal/releases/${item.id}/action`, { json: { action, reason } });
      void message.success('Saved'); await client.invalidateQueries({ queryKey: ['member-todos'] }); onClose();
    } catch (e) { void message.error(e instanceof Error ? e.message : 'Could not save.'); }
  };
  return (
    <Modal open title={item.title} onCancel={onClose} width={640} footer={can('member.edit') ? [
      reason === null ? <Button key="no" onClick={() => setReason('')}>Cannot do this</Button> : <Button key="decline" danger disabled={!reason.trim()} onClick={() => void act('declined')}>Decline</Button>,
      ...(item.status === 'asked' ? [<Button key="form" onClick={() => void act('form_sent')}>I sent the release form</Button>] : []),
      <Button key="sent" type="primary" disabled={item.on_file !== 'Signed release on file'} onClick={() => void act('sent')}>Records sent</Button>,
    ] : null}>
      <p><Link to={item.to} onClick={onClose}>{item.member_name}</Link>{item.responded_at && <Typography.Text type="secondary"> · {formatDateTime(item.responded_at)}</Typography.Text>}</p>
      <Descriptions column={1} size="small" bordered className="ss-gap-bottom" items={(item.fields ?? []).map((f) => ({ key: f.label, label: f.label, children: f.sent ?? 'Not said' }))} />
      <p>{item.on_file}. <Link to={`/o/member/${item.member_id}?tab=consents`} onClick={onClose}>Open consents</Link></p>
      {reason !== null && <><label className="ps-block" htmlFor="ps-release-reason">Why not. The member sees this.</label><Input.TextArea id="ps-release-reason" autoFocus rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} /></>}
    </Modal>
  );
}
