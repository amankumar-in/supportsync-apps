// "What needs me first" and the handover summary. The list keeps the order of the rule; the AI's words stand beside each task, which opens with a click.
import { App, Button, Modal, Spin } from 'antd';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { formatDate } from '../../lib/format';
import { useAiButtons } from '../ai/WriteWithAi';
import { act } from '../cards/data';

interface Answer { summary: string; tasks: Array<{ id: string; subject: string; due_date: string | null; why: string | null }> }

export function TaskSummaryButton({ purpose, userId, name, size, asked }: { purpose: 'first' | 'handover'; userId?: string; name?: string; size?: 'small'; /** A menu asks instead of the button: each new number asks once, and no button is drawn. */ asked?: number }) {
  const on = useAiButtons(); const { message } = App.useApp(); const [busy, setBusy] = useState(false); const [answer, setAnswer] = useState<Answer | null>(null);
  const ran = useRef(asked);
  const title = purpose === 'first' ? 'What needs me first' : 'Handover summary';
  const ask = async () => {
    setBusy(true);
    try { setAnswer(await act<Answer>('summarize_tasks', { purpose, user_id: userId ?? null })); } catch (e) { void message.error(e instanceof Error ? e.message : 'The AI could not write this.'); } finally { setBusy(false); }
  };
  useEffect(() => { if (asked !== undefined && asked !== ran.current && on) { ran.current = asked; void ask(); } });
  if (!on) return null;
  return (
    <>
      {asked === undefined && <Button size={size} loading={busy} onClick={() => void ask()}>{title}</Button>}
      <Modal open={Boolean(answer)} title={name ? `${title}: ${name}` : title} footer={null} onCancel={() => setAnswer(null)} destroyOnHidden>
        {answer ? <>
          <p>{answer.summary}</p>
          <ol className="tk-summary">
            {answer.tasks.map((t) => <li key={t.id}><Link to={`/tasks?task=${t.id}`} onClick={() => setAnswer(null)}>{t.subject}</Link>{t.due_date && <span> · {formatDate(t.due_date)}</span>}{t.why && <div>{t.why}</div>}</li>)}
          </ol>
          <p className="tk-summary-note">Written with AI. Open a task to check it.</p>
        </> : <Spin />}
      </Modal>
    </>
  );
}
/** Beside a page's main button it may move into the dots when the bar is full (ui/Page.tsx). */
TaskSummaryButton.folds = true;
