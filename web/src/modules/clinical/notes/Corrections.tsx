// Correct a signed note, or take one out of the chart that should not be there. Precedent: Epic's note revision and "entered in error".
import { Alert, App, Button, Form, Input, Modal, type MenuProps } from 'antd';
import { useState, type ReactNode } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { formatDateTime } from '../../../lib/format';
import type { Situation } from '../../../ui/Page';
import { act } from '../../cards/data';
import type { NoteRow, NoteView } from './data';

type Kind = 'correct' | 'error' | 'close';
const TEXT: Record<Kind, { title: string; ok: string; says: string }> = {
  correct: { title: 'Correct note', ok: 'Start correction', says: 'A new draft opens with the same content. When it is signed, this note is marked Superseded and stays readable.' },
  error: { title: 'Mark as entered in error', ok: 'Mark as entered in error', says: 'The note leaves the chart, its charge is held and its open tasks are canceled. This can’t be undone. The note stays readable under the status Entered in error.' },
  close: { title: 'Close without signature', ok: 'Close note', says: 'For a draft whose author left. The text stays readable and is never billed. This can’t be undone.' },
};
/** What can be done about a note that is wrong: the lines for its menu, the dialog behind them, and what already happened to it. */
export function useCorrections(note: NoteRow, onDone: () => void, may?: NoteView['can']): { items: NonNullable<MenuProps['items']>; dialog: ReactNode; situation: Situation | null } {
  const { message } = App.useApp(); const navigate = useNavigate(); const field = useSearchParams()[0].get('field'); const [open, setOpen] = useState<Kind | null>(null); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null); const [form] = Form.useForm();
  const save = async ({ reason }: { reason: string }) => {
    setBusy(true); setProblem(null);
    try {
      if (open === 'correct') { const r = await act<{ id: string; number: string }>('correct_signed_note', { note_id: note.id, reason }); setOpen(null); void navigate(`/notes/${r.id}${field ? `?field=${field}` : ''}`); }
      else if (open === 'close') { await act('close_unsigned_note', { note_id: note.id, reason }); setOpen(null); void message.success('Note closed'); onDone(); }
      else { await act('mark_note_entered_in_error', { note_id: note.id, reason }); setOpen(null); void message.success('Note marked as entered in error'); onDone(); }
    } catch (e) { setProblem(e instanceof Error ? e.message : 'Could not save.'); } finally { setBusy(false); }
  };
  const line = (key: Kind, danger = false) => ({ key, label: TEXT[key].title, danger, onClick: () => { setProblem(null); form.resetFields(); setOpen(key); } });
  const items = [...(may?.close ? [line('close', true)] : []), ...(may?.correct ? [...(note.status === 'pending_cosign' ? [] : [line('correct')]), line('error', true)] : [])];
  const who = [note._labels?.error_by, note.error_at && formatDateTime(note.error_at)].filter(Boolean).join(', '); const why = [who, note.error_reason].filter(Boolean).join('. ');
  const go = (to: string, words: string) => <Link to={`/notes/${to}`}><Button size="small">{words}</Button></Link>;
  const situation: Situation | null = note.status === 'entered_in_error' ? { tone: 'bad', title: 'Entered in error', why } : note.status === 'closed_unsigned' ? { tone: 'warn', title: 'Closed, never signed', why } : note.status === 'superseded' && note.superseded_by_id ? { tone: 'warn', title: 'Replaced by a corrected note', action: go(note.superseded_by_id, 'Open corrected note') } : note.corrects_id ? { tone: 'info', title: `Corrects note ${note._labels?.corrects_id ?? ''}`, why: note.correction_reason, action: go(note.corrects_id, 'Open signed note') } : null;
  const dialog = (
    <Modal open={Boolean(open)} title={open && `${TEXT[open].title}: ${note.number}`} okText={open && TEXT[open].ok} okButtonProps={{ danger: open !== 'correct' }} confirmLoading={busy} onCancel={() => setOpen(null)} onOk={() => form.submit()} destroyOnHidden>
      {problem && <Alert type="error" showIcon title={problem} className="ss-gap-bottom" />}<p>{open && TEXT[open].says}</p>
      <Form form={form} layout="vertical" onFinish={(v) => void save(v as { reason: string })}><Form.Item name="reason" label="Reason" rules={[{ required: true, whitespace: true, min: 5, message: 'Reason is required.' }]}><Input.TextArea autoSize={{ minRows: 2, maxRows: 6 }} maxLength={500} /></Form.Item></Form>
    </Modal>
  );
  return { items, dialog, situation };
}
