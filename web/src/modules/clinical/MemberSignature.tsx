// The member's signature on a signed note or a care plan: who signed, what still waits, and the dialog that asks for it. Precedent: DocuSign's "sign now, send or
// print". The signer signs on their own page (`/sign`, or this device handed over); nothing here types a name for them.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Form, Typography } from 'antd';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { formatDateTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { Choose } from '../../ui/Choose';
import { act } from '../cards/data';
import { printDocument } from '../documents/api';
import { Ask } from '../programs/Ask';
import { errorText } from './api';
import { usePickLabel } from './shared';

type Kind = 'note' | 'care_plan';
interface Line { request_id: string; number: string; document_id: string; signed_document_id: string | null; status: string; name: string; relationship: string | null; signed_at: string | null; wants_paper: boolean; decline_reason: string | null; waiting: boolean }
interface Signer { key: string; name: string; member: boolean; relationship: string | null; email: string | null; phone: string | null; blocked: string | null }
interface State { may: boolean; why: string | null; lines: Line[]; signers: Signer[] }
interface Asked { request_id: string; document_id: string; sign_path: string | null; link: string | null; delivered: boolean; refused?: string | null }

export function useMemberSignature(object: Kind, recordId: string, on = true) {
  const { can } = useMeta();
  const query = useQuery({ queryKey: ['member-signature', object, recordId], enabled: on && can('member.view'), queryFn: () => act<State>('show_member_signature', { object, record_id: recordId }) });
  const state = query.data; const waiting = state?.lines.find((l) => l.waiting) ?? null;
  return { state, waiting, mayAsk: Boolean(state?.may && !state.why && !waiting && state.signers.length) };
}

/** One line per request: signed, waiting or declined. For the grid of signatures under a document. */
export function SignatureLines({ lines, may }: { lines: Line[]; may: boolean }) {
  const label = usePickLabel(); const navigate = useNavigate(); const { message } = App.useApp(); const [busy, setBusy] = useState(false);
  const signHere = async (id: string) => { setBusy(true); try { void navigate((await act<{ sign_path: string }>('open_signing_in_person', { request_id: id })).sign_path); } catch (e) { void message.error(errorText(e)); } finally { setBusy(false); } };
  return lines.map((l) => (
    <div key={l.request_id} className={l.signed_at ? 'is-signed' : undefined}>
      <b>{l.name}</b><span>{l.relationship ? `For the member (${(label('relationship', l.relationship) || l.relationship).toLowerCase()})` : 'Member'}</span>
      <span>{l.signed_at ? `Signed ${formatDateTime(l.signed_at)}` : l.status === 'declined' ? 'Declined to sign' : l.wants_paper ? 'Waiting for the signed paper' : 'Waiting for signature'}</span>
      {l.status === 'declined' && l.decline_reason && <span>{l.decline_reason}</span>}
      {l.signed_document_id ? <Link to={`/o/document/${l.signed_document_id}`}>Signed copy</Link> : l.status !== 'declined' && <Link to={`/documents/signing/${l.request_id}`}>Signature request {l.number}</Link>}
      {may && l.waiting && !l.wants_paper && <Button data-saves size="small" loading={busy} onClick={() => void signHere(l.request_id)}>Sign in person</Button>}
    </div>
  ));
}

export function AskSignature({ object, recordId, signers, onClose }: { object: Kind; recordId: string; signers: Signer[]; onClose: () => void }) {
  const label = usePickLabel(); const navigate = useNavigate(); const { message, modal } = App.useApp(); const client = useQueryClient(); const free = signers.filter((s) => !s.blocked);
  const how = (s: Signer) => (s.blocked ? s.blocked : [s.relationship && (label('relationship', s.relationship) || s.relationship), s.email, s.phone].filter(Boolean).join(', ') || 'No email address or phone number');
  const run = async (v: Record<string, unknown>) => {
    const done = await act<Asked>('ask_member_signature', { object, record_id: recordId, signer: v.signer, delivery: v.delivery }); await client.invalidateQueries({ queryKey: ['member-signature'] });
    if (done.sign_path) { void navigate(done.sign_path); return; }
    if (v.delivery === 'paper') { await printDocument(done.document_id).catch((e: unknown) => void message.error(errorText(e))); return; }
    if (!done.delivered && done.link) { const link = new URL(done.link, window.location.origin).href; modal.warning({ title: 'The message was not sent', content: <><p>Give the signer this link.</p><Typography.Paragraph copyable code>{link}</Typography.Paragraph></>, okText: 'Done' }); }
    else if (!done.delivered && done.refused) modal.warning({ title: 'The message was not sent', content: done.refused.replace(/^Not sent\. /, ''), okText: 'Done' });
  };
  return (
    <Ask title="Ask for signature" ok="Continue" done="Signature requested" onClose={onClose} run={run} initial={{ signer: free.length === 1 ? free[0]!.key : free.find((s) => s.member)?.key, delivery: 'in_person' }}>
      <Form.Item name="signer" label="Signer" rules={[{ required: true, message: 'Signer is required.' }]}><Choose options={signers.map((s) => ({ value: s.key, label: s.name, note: how(s), disabled: Boolean(s.blocked) }))} /></Form.Item>
      <Form.Item name="delivery" label="How to sign" rules={[{ required: true, message: 'How to sign is required.' }]}><Choose options={[{ value: 'in_person', label: 'On this device', note: 'Hand the device to the signer' }, { value: 'send', label: 'Private link', note: 'By text or email' }, { value: 'paper', label: 'On paper', note: 'Prints the page. Add the signed page to the signature request afterwards.' }]} /></Form.Item>
    </Ask>
  );
}
