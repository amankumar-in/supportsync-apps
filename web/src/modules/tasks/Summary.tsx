// "What needs me first" and the handover summary. The list keeps the order of the rule; the AI's words stand beside each task, which opens with a click.
import { App, Modal, Spin } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { formatDate } from '../../lib/format';
import { AiButton, awayItem, useAiAway } from '../ai/AiButton';
import { useAiButtons } from '../ai/WriteWithAi';
import { act } from '../cards/data';

interface Answer { summary: string; tasks: Array<{ id: string; subject: string; due_date: string | null; why: string | null }> }

interface Asked { purpose: 'first' | 'handover'; userId?: string; name?: string }
/** The question and its answer, for a button or for an entry of a menu. */
export function useTaskSummary(purpose: Asked['purpose'], { userId, name }: Omit<Asked, 'purpose'> = {}) {
  const on = useAiButtons(); const away = useAiAway(); const { message } = App.useApp(); const [busy, setBusy] = useState(false); const [answer, setAnswer] = useState<Answer | null>(null);
  const title = purpose === 'first' ? 'What needs me first' : 'Handover summary';
  const ask = async () => {
    setBusy(true);
    try { setAnswer(await act<Answer>('summarize_tasks', { purpose, user_id: userId ?? null })); } catch (e) { void message.error(e instanceof Error ? e.message : 'The AI could not write this.'); } finally { setBusy(false); }
  };
  return { on, busy, ask, title, item: on ? awayItem(away, { key: 'summary', label: title, onClick: () => void ask() }) : null, element: (
      <Modal open={Boolean(answer)} title={name ? `${title}: ${name}` : title} footer={null} onCancel={() => setAnswer(null)} destroyOnHidden>
        {answer ? <>
          <p>{answer.summary}</p>
          <ol className="tk-summary">
            {answer.tasks.map((t) => <li key={t.id}><Link to={`/tasks?task=${t.id}`} onClick={() => setAnswer(null)}>{t.subject}</Link>{t.due_date && <span> · {formatDate(t.due_date)}</span>}{t.why && <div>{t.why}</div>}</li>)}
          </ol>
          <p className="tk-summary-note">Written with AI. Open a task to check it.</p>
        </> : <Spin />}
      </Modal>
  ) };
}

export function TaskSummaryButton({ purpose, size, ...who }: Asked & { size?: 'small' }) {
  const { on, busy, ask, title, element } = useTaskSummary(purpose, who);
  return on ? <><AiButton plain size={size} loading={busy} onClick={() => void ask()}>{title}</AiButton>{element}</> : null;
}
