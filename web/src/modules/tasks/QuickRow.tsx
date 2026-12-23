// The one-line "Add task" box, at the foot of a section or opened under a row with Enter (Asana). Typed dates,
// !priority, @person and #labels work.
import { PlusOutlined } from '@ant-design/icons';
import { App, Input } from 'antd';
import dayjs from 'dayjs';
import { useState } from 'react';
import { api } from '../../lib/api';
import { useMeta } from '../../lib/meta';
import { parseQuickAdd } from './quickAdd';

export function QuickRow({ today, label, values, due: fallback, sectionId, position, into, autoFocus, onClose, onAdded }: {
  today: string; label: string; /** What the new task takes from the list it is added in. */ values?: Record<string, unknown>; due?: string | null;
  sectionId?: string; position?: number; into?: string; autoFocus?: boolean; onClose?: () => void; /** The new task's id, so that the box can move under it. */ onAdded: (id: string) => void;
}) {
  const { meta } = useMeta();
  const { message } = App.useApp();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const add = async () => {
    const parsed = parseQuickAdd(text, today, meta.people.filter((p) => p.status === 'active').map((p) => ({ id: p.id, name: p.name })));
    if (!parsed.subject || busy) return;
    setBusy(true);
    try {
      const base = { assignee_id: meta.user.id, priority: 'normal', ...values };
      const due = parsed.due ?? (values?.due_date as string | undefined) ?? fallback ?? null;
      const created = await api<{ id: string }>('/api/o/task', { json: { ...base, subject: parsed.subject, due_date: due, due_time: parsed.time, ...(parsed.priority ? { priority: parsed.priority } : {}), ...(parsed.assigneeId ? { assignee_id: parsed.assigneeId } : {}), ...(parsed.labels.length ? { labels: parsed.labels } : {}), ...(parsed.recurrence ? { recurrence: parsed.recurrence } : {}), status: 'open' } });
      const mine = (parsed.assigneeId ?? base.assignee_id) === meta.user.id;
      if (mine && sectionId) await api('/api/tasks/my/place', { json: { taskId: created.id, sectionId, ...(position === undefined ? {} : { position }) } });
      setText(''); onAdded(created.id);
      const person = meta.people.find((p) => p.id === parsed.assigneeId)?.name;
      const when = due ? `, due ${dayjs(due).format('ddd, MMM D')}` : '';
      void message.success(parsed.assigneeId && !mine ? `Assigned to ${person ?? 'user'}${when}` : `Added${into ? ` to ${into}` : ''}${when}`);
    } catch (e) { void message.error(e instanceof Error ? e.message : 'Could not add.'); } finally { setBusy(false); }
  };
  return (
    <div className="tk-inline-add">
      <PlusOutlined aria-hidden />
      <Input variant="borderless" size="small" placeholder="Add task" value={text} autoFocus={autoFocus} onChange={(e) => setText(e.target.value)} onPressEnter={() => void add()} disabled={busy} aria-label={label}
        onKeyDown={(e) => { if (e.key === 'Escape' && onClose) { e.stopPropagation(); onClose(); } }} onBlur={() => { if (!text.trim()) onClose?.(); }} />
    </div>
  );
}
