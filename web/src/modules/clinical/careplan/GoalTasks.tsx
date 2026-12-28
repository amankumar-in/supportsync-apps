// The first tasks of a proposed goal, where a plan starts from our own assessment: press one to change its words or day, take one away, or add one. A task here is an action of staff with a date;
// it reaches somebody's list when the plan is approved (tasksFromActions on the server). What the member named as a step of their own stands with them, for the member to do. Precedent: the subtasks of a task in Asana.
import dayjs from 'dayjs';
import { Button, Dropdown, Form, Input, Modal } from 'antd';
import { useState } from 'react';
import { formatDate } from '../../../lib/format';
import { DateInput } from '../../../platform/FieldInput';
import { Icon } from '../../../ui/Icon';
import type { GoalDraft } from './GoalFields';

type Action = GoalDraft['interventions'][number];
const dated = (a: Action) => a.days !== null && a.days !== undefined; const byMember = (a: Action) => a.responsible_type === 'member' && dated(a);
export const isTask = (a: Action) => ((a.responsible_type ?? 'staff') === 'staff' && dated(a)) || byMember(a);
const USUAL_DAYS = 7;

export function GoalTasks({ goal, ideas, start, onChange }: { goal: GoalDraft; ideas: string[]; /** The day the plan starts: the days of a task count from it. */ start: string; onChange: (interventions: Action[]) => void }) {
  const [open, setOpen] = useState<number | 'new' | null>(null); const [form] = Form.useForm<{ description: string; day: string }>(); const all = goal.interventions; const day = (days: number) => dayjs(start).add(days, 'day').format('YYYY-MM-DD');
  const edit = setOpen; const now = typeof open === 'number' ? all[open] : undefined;
  const save = async () => { const v = await form.validateFields().catch(() => null); if (!v || open === null) return; const task = { description: v.description.trim(), days: Math.max(0, dayjs(v.day).diff(dayjs(start), 'day')) }; onChange(open === 'new' ? [...all, { ...task, responsible_type: 'staff', frequency: null }] : all.map((a, i) => (i === open ? { ...a, ...task } : a))); setOpen(null); };
  const none = !all.some(isTask); const more = ideas.filter((d) => !all.some((a) => a.description === d));
  return (
    <div className="pl-tasks">
      {!none && <ul>{all.map((a, i) => isTask(a) && (
        <li key={i}>
          <button type="button" className="pl-task" onClick={() => edit(i)} aria-label={`Change task: ${a.description}, ${byMember(a) ? 'for the member' : `due ${formatDate(day(a.days!))}`}`}><span>{a.description}</span><time>{byMember(a) ? 'For the member' : `Due ${formatDate(day(a.days!))}`}</time></button>
          <Button className="pl-x" type="text" size="small" icon={<Icon name="close" size={16} />} aria-label={`Remove task: ${a.description}`} onClick={() => onChange(all.filter((_, j) => j !== i))} />
        </li>))}</ul>}
      <Dropdown trigger={['click']} menu={{ items: [...more.map((d) => ({ key: d, label: d, onClick: () => onChange([...all, { description: d, responsible_type: 'staff', frequency: null, days: USUAL_DAYS }]) })), ...(more.length ? [{ type: 'divider' as const }] : []), { key: 'own', label: 'Write a task', onClick: () => edit('new') }] }}>{none ? <Button className="pl-first" icon={<Icon name="plus" size={16} />}>Add a first task</Button> : <Button className="pl-plus" type="text" icon={<Icon name="plus" size={16} />} aria-label={`Add task: ${goal.text}`}>Add task</Button>}</Dropdown>
      <Modal open={open !== null} title={open === 'new' ? 'Add task' : 'Change task'} okText={open === 'new' ? 'Add task' : 'Save task'} onCancel={() => setOpen(null)} onOk={() => void save()} destroyOnHidden footer={(_, { OkBtn, CancelBtn }) => <>{typeof open === 'number' && <Button className="pl-drop" type="text" danger onClick={() => { onChange(all.filter((_a, j) => j !== open)); setOpen(null); }}>Remove task</Button>}<CancelBtn /><OkBtn /></>}>
        <Form form={form} preserve={false} layout="vertical" requiredMark="optional" initialValues={{ description: now?.description ?? '', day: day(now?.days ?? USUAL_DAYS) }}><Form.Item name="description" label="Task" rules={[{ required: true, whitespace: true, message: 'Task is required.' }]}><Input.TextArea maxLength={600} autoSize={{ minRows: 2, maxRows: 6 }} /></Form.Item><Form.Item name="day" label="Due date" rules={[{ required: true, message: 'Due date is required.' }]}><DateInput min={start} /></Form.Item></Form>
      </Modal>
    </div>
  );
}
