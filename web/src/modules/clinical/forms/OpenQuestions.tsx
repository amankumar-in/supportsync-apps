// Before an assessment is completed: what the form insists on and still misses, then every other question without an answer. For each of those the person records
// that the member declined, or that it was not asked and why. The marks stay while the person goes back to a question. Precedent: Epic's "required and incomplete" list before a note or form is closed.
import { Button, Form, Input, Modal } from 'antd';
import { useEffect, useRef, useState } from 'react';
import { count } from '../../../lib/format';
import { Choose } from '../../../ui/Choose';
import type { OpenQuestion, Unanswered } from '../forms-eval';
import '../../../styles/assessment.css';

interface Props { shown: boolean; needed: Array<{ field: string; message: string }>; open: OpenQuestion[]; busy: boolean; onGo: (field: string) => void; onClose: () => void; onDone: (list: Unanswered[]) => void }
type State = Unanswered['state'];
const CHOICES: Array<{ value: State; label: string }> = [{ value: 'declined', label: 'Declined' }, { value: 'not_asked', label: 'Not asked' }];
export function OpenQuestions({ shown, needed, open, busy, onGo, onClose, onDone }: Props) {
  const [marks, setMarks] = useState<Record<string, State>>({}); const [reason, setReason] = useState(''); const [tried, setTried] = useState(false);
  const left = open.filter((q) => !marks[q.field]).length; const asks = open.some((q) => marks[q.field] === 'not_asked'); const noReason = asks && reason.trim().length < 3;
  // What is missing may stand below the edge of the dialog: it is brought into view, with the cursor in the field.
  const [stopped, setStopped] = useState(0); const end = useRef<HTMLDivElement>(null);
  useEffect(() => { if (!stopped) return; end.current?.scrollIntoView({ block: 'center' }); end.current?.querySelector('textarea')?.focus({ preventScroll: true }); }, [stopped]);
  const done = () => { setTried(true); if (left || noReason) { setStopped((n) => n + 1); return; } onDone(open.map((q) => ({ field: q.field, state: marks[q.field]!, reason: marks[q.field] === 'not_asked' ? reason.trim() : null }))); };
  const all = open.length > 0 && open.every((q) => marks[q.field] === marks[open[0]!.field]) ? marks[open[0]!.field] : null;
  return (
    <Modal open={shown} wrapClassName="rs-open" title={needed.length ? `${count(needed.length, 'required answer')} missing` : `${count(open.length, 'question')} without an answer`} onCancel={onClose} width={680} okText="Finish" cancelText={needed.length ? 'Close' : 'Back to the form'} okButtonProps={{ disabled: needed.length > 0 }} confirmLoading={busy} onOk={done}>
      {needed.length > 0 && <ul className="rs-ask">{needed.map((e) => <li key={e.field + e.message}><Button type="link" onClick={() => onGo(e.field)}>{e.message.replace(/: an answer is needed\.$/, '')}</Button></li>)}</ul>}
      {/* First what the form insists on. The long list of the others comes when that is answered. */}
      {!needed.length && open.length > 0 && <>
        <div className="rs-ask-head"><p>They are not required. Say why each has no answer.</p><Choose label="Mark all" options={[{ value: 'declined' as State, label: 'All declined' }, { value: 'not_asked' as State, label: 'All not asked' }]} value={all} onChange={(v) => setMarks(Object.fromEntries(open.map((q) => [q.field, v])))} /></div>
        <ul className="rs-ask">{open.map((q) => <li key={q.field}><div className="l-min0"><Button type="link" onClick={() => onGo(q.field)}>{q.label}</Button>{q.section && <small>{q.section}</small>}</div><Choose label={q.label} options={CHOICES} value={marks[q.field]} onChange={(v) => setMarks({ ...marks, [q.field]: v })} /></li>)}</ul>
        <div ref={end}>
          {tried && left > 0 && <p className="cl-ff-error" role="alert">{left === 1 ? '1 question has no mark yet.' : `${left} questions have no mark yet.`}</p>}
          {asks && <Form layout="vertical" className="ss-gap-top"><Form.Item label="Why were they not asked?" required validateStatus={tried && noReason ? 'error' : undefined} help={tried && noReason ? 'Write a short reason.' : undefined}><Input.TextArea value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} autoSize={{ minRows: 2, maxRows: 5 }} /></Form.Item></Form>}
        </div>
      </>}
    </Modal>
  );
}
