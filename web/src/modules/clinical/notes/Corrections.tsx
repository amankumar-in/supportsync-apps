// Correct a signed note, or take one out of the chart that should not be there. Precedent: Epic's note revision and "entered in error".
import { Alert, App, Button, Dropdown, Form, Input, Modal } from 'antd';
import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { formatDateTime } from '../../../lib/format';
import { act } from '../../cards/data';
import type { NoteRow } from './data';

type Kind = 'correct' | 'error' | 'close';
export function CorrectionMenu({ note, onDone }: { note: NoteRow; onDone: () => void }) {
  const { message } = App.useApp(); const navigate = useNavigate(); const field = useSearchParams()[0].get('field'); const [open, setOpen] = useState<Kind | null>(null); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null); const [form] = Form.useForm();
  const save = async ({ reason }: { reason: string }) => {
    setBusy(true); setProblem(null);
    try {
      if (open === 'correct') { const r = await act<{ id: string; number: string }>('correct_signed_note', { note_id: note.id, reason }); setOpen(null); navigate(`/notes/${r.id}${field ? `?field=${field}` : ''}`); }
      else if (open === 'close') { await act('close_unsigned_note', { note_id: note.id, reason }); setOpen(null); void message.success('Note closed'); onDone(); }
      else { await act('mark_note_entered_in_error', { note_id: note.id, reason }); setOpen(null); void message.success('Note marked as entered in error'); onDone(); }
    } catch (e) { setProblem(e instanceof Error ? e.message : 'Could not save.'); } finally { setBusy(false); }
  };
  return (
    <>
      {note.status === 'draft' ? <Button onClick={() => { setProblem(null); form.resetFields(); setOpen('close'); }}>Close without signature</Button> : <Dropdown trigger={['click']} menu={{ items: [...(note.status === 'pending_cosign' ? [] : [{ key: 'correct', label: 'Correct note' }]), { key: 'error', label: 'Mark as entered in error', danger: true }], onClick: ({ key }) => { setProblem(null); form.resetFields(); setOpen(key as Kind); } }}><Button>More</Button></Dropdown>}
      <Modal open={Boolean(open)} title={open === 'close' ? `Close note ${note.number} without signature` : open === 'correct' ? `Correct note ${note.number}` : `Mark note ${note.number} as entered in error`} okText={open === 'close' ? 'Close note' : open === 'correct' ? 'Start correction' : 'Mark as entered in error'} okButtonProps={{ danger: open !== 'correct' }} confirmLoading={busy} onCancel={() => setOpen(null)} onOk={() => form.submit()} destroyOnHidden>
        {problem && <Alert type="error" showIcon title={problem} className="ss-gap-bottom" />}
        <p>{open === 'close' ? 'For a draft whose author left. The text stays readable and is never billed. This can’t be undone.' : open === 'correct' ? 'A new draft opens with the same content. When it is signed, this note is marked Superseded and stays readable.' : 'The note leaves the chart, and its charge is held. This can’t be undone. The note stays readable under the status Entered in error.'}</p>
        <Form form={form} layout="vertical" requiredMark={false} onFinish={(v) => void save(v)}><Form.Item name="reason" label="Reason" rules={[{ required: true, whitespace: true, min: 5, message: 'Reason is required.' }]}><Input.TextArea autoSize={{ minRows: 2, maxRows: 6 }} maxLength={500} /></Form.Item></Form>
      </Modal>
    </>
  );
}

/** What replaced this note, or why it no longer counts. */
export function StandingAlert({ note }: { note: NoteRow }) {
  const n = note as NoteRow & { corrects_id?: string | null; correction_reason?: string | null; superseded_by_id?: string | null; error_reason?: string | null; error_at?: string | null };
  return (
    <>
      {note.status === 'entered_in_error' && <Alert type="error" showIcon title="Entered in error" description={`${note._labels?.error_by ?? ''} · ${formatDateTime(n.error_at)} · ${n.error_reason ?? ''}`} />}
      {note.status === 'closed_unsigned' && <Alert type="warning" showIcon title="Closed, never signed" description={`${note._labels?.error_by ?? ''} · ${formatDateTime(n.error_at)} · ${n.error_reason ?? ''}`} />}
      {note.status === 'superseded' && n.superseded_by_id && <Alert type="warning" showIcon title="Superseded by a corrected note" action={<Link to={`/notes/${n.superseded_by_id}`}><Button size="small">Open corrected note</Button></Link>} />}
      {n.corrects_id && <Alert type="info" showIcon title={`Corrects note ${note._labels?.corrects_id ?? ''}`} description={n.correction_reason} action={<Link to={`/notes/${n.corrects_id}`}><Button size="small">Open signed note</Button></Link>} />}
    </>
  );
}
