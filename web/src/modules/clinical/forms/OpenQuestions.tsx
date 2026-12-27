// Before an assessment is completed: what the form insists on and still misses, then every other question without an answer. For each of those the person records
// that the member declined, or that it was not asked and why. The marks stay while the person goes back to a question. Precedent: Epic's "required and incomplete" list before a note or form is closed.
import { Alert, Button, Form, Input, Modal, Radio, Typography } from 'antd';
import { useEffect, useRef, useState } from 'react';
import type { OpenQuestion, Unanswered } from '../forms-eval';
import '../../../styles/assessment.css';

interface Props { shown: boolean; needed: Array<{ field: string; message: string }>; open: OpenQuestion[]; busy: boolean; onGo: (field: string) => void; onClose: () => void; onDone: (list: Unanswered[]) => void }
const CHOICES = [{ value: 'declined', label: 'Declined' }, { value: 'not_asked', label: 'Not asked' }];
export function OpenQuestions({ shown, needed, open, busy, onGo, onClose, onDone }: Props) {
  const [marks, setMarks] = useState<Record<string, Unanswered['state']>>({}); const [reason, setReason] = useState(''); const [tried, setTried] = useState(false);
  const left = open.filter((q) => !marks[q.field]).length; const asks = open.some((q) => marks[q.field] === 'not_asked'); const noReason = asks && reason.trim().length < 3;
  // What is missing may stand below the edge of the dialog: it is brought into view, with the cursor in the field.
  const [stopped, setStopped] = useState(0); const end = useRef<HTMLDivElement>(null);
  useEffect(() => { if (!stopped) return; end.current?.scrollIntoView({ block: 'center' }); end.current?.querySelector('textarea')?.focus({ preventScroll: true }); }, [stopped]);
  const done = () => { setTried(true); if (left || noReason) { setStopped((n) => n + 1); return; } onDone(open.map((q) => ({ field: q.field, state: marks[q.field]!, reason: marks[q.field] === 'not_asked' ? reason.trim() : null }))); };
  return (
    <Modal open={shown} wrapClassName="rs-open" title="Questions without an answer" onCancel={onClose} width={680} okText="Complete form" okButtonProps={{ disabled: needed.length > 0 }} confirmLoading={busy} onOk={done}>
      {needed.length > 0 && <>
        <Alert type="warning" showIcon title={`${needed.length} required ${needed.length === 1 ? 'question' : 'questions'}`} />
        <ul className="ai-changes">{needed.map((e) => <li key={e.field + e.message}><Button type="link" size="small" onClick={() => onGo(e.field)}>{e.message.replace(/: an answer is needed\.$/, '')}</Button></li>)}</ul>
      </>}
      {/* First what the form insists on. The long list of the others comes when that is answered. */}
      {!needed.length && open.length > 0 && <>
        <div className="l-mid l-flex l-wrap l-g8"><Typography.Title level={5} className="clp-form-title">Not required ({open.length})</Typography.Title><span className="ss-toolbar-spacer" /><Radio.Group size="small" optionType="button" aria-label="Mark all" value={undefined} onChange={(e) => setMarks(Object.fromEntries(open.map((q) => [q.field, e.target.value as Unanswered['state']])))} options={[{ value: 'declined', label: 'All declined' }, { value: 'not_asked', label: 'All not asked' }]} /></div>
        <ul className="ai-changes">{open.map((q) => (
          <li key={q.field}><div className="l-grow l-min0"><Button type="link" size="small" className="cl-open-question" onClick={() => onGo(q.field)}>{q.label}</Button>{q.section && <Typography.Text type="secondary"> {q.section}</Typography.Text>}</div>
            <Radio.Group size="small" optionType="button" aria-label={q.label} value={marks[q.field]} onChange={(e) => setMarks({ ...marks, [q.field]: e.target.value as Unanswered['state'] })} options={CHOICES} /></li>))}</ul>
        <div ref={end}>{tried && left > 0 && <Alert className="ss-gap-top" type="error" showIcon title={`${left} ${left === 1 ? 'question is' : 'questions are'} not marked`} />}
        {asks && <Form layout="vertical" className="ss-gap-top"><Form.Item label="Reason not asked" required validateStatus={tried && noReason ? 'error' : undefined} help={tried && noReason ? 'Reason not asked is required.' : undefined}><Input.TextArea value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} autoSize={{ minRows: 2, maxRows: 5 }} /></Form.Item></Form>}</div>
      </>}
    </Modal>
  );
}
