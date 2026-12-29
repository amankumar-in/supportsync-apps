// "New task" on a member's page (design/member-pages, new task): what to do, by which day in one press, who does it, the goal of the care plan it serves, and the details, which the assistant
// can put into words. Every other field stands behind "All fields". Precedent: Asana's quick add, and the new task of Tasks (modules/tasks/TaskCreate.tsx).
import { App, Button, Drawer, Form, Input, Select } from 'antd';
import dayjs from 'dayjs';
import { useState } from 'react';
import { api } from '../../lib/api';
import { agencyToday } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { useRecords } from '../../lib/records';
import type { RecordRow } from '../../lib/types';
import { DatePicker } from '../../platform/pickers';
import { RecordForm } from '../../platform/RecordForm';
import { Ways } from '../../ui/Actions';
import { Face } from '../../ui/Face';
import { useSize } from '../../ui/size';
import { WriteWithAi } from '../ai/WriteWithAi';
import '../../styles/member.css';

export function NewTask({ memberId, memberName, values, onClose, onSaved }: { memberId: string; memberName: string; /** What the task carries without being asked: the member and the case. */ values: Record<string, unknown>; onClose: () => void; onSaved: () => void }) {
  const { meta, can } = useMeta(); const { message } = App.useApp(); const phone = useSize() === 'phone'; const today = dayjs(agencyToday());
  const [subject, setSubject] = useState(''); const [day, setDay] = useState<string | null>(null); const [other, setOther] = useState(false); const [who, setWho] = useState<string | null>(meta.user.id); const [goal, setGoal] = useState<string | null>(null); const [details, setDetails] = useState(''); const [saving, setSaving] = useState(false); const [wrong, setWrong] = useState<string | null>(null); const [all, setAll] = useState(false);
  const goals = useRecords('care_plan_goal', { filters: [{ field: 'member_id', op: 'eq', value: memberId }, { field: 'status', op: 'in', value: ['not_started', 'in_progress'] }], sort: [{ field: 'position', dir: 'asc' }], pageSize: 50 }, can('care_plan.view')).data?.records ?? [];
  const monday = today.add(((8 - today.day()) % 7) || 7, 'day');
  const days = [{ value: today.format('YYYY-MM-DD'), label: 'Today' }, { value: today.add(1, 'day').format('YYYY-MM-DD'), label: 'Tomorrow' }, ...(monday.diff(today, 'day') > 1 ? [{ value: monday.format('YYYY-MM-DD'), label: monday.format('ddd, MMM D') }] : [])];
  const people = meta.people.filter((p) => p.status === 'active' && (can('task.assign') || p.id === meta.user.id)).map((p) => ({ value: p.id, label: p.id === meta.user.id ? `${p.name} (me)` : p.name }));
  const carried = { ...values, status: 'open', assignee_id: who, ...(subject.trim() ? { subject: subject.trim() } : {}), ...(day ? { due_date: day } : {}), ...(goal ? { goal_id: goal } : {}), ...(details.trim() ? { description: details.trim() } : {}) };
  const save = async () => {
    if (!subject.trim()) { setWrong('Task is required.'); return; }
    setSaving(true);
    try { await api('/api/o/task', { json: carried }); void message.success('Task added'); onSaved(); }
    catch (e) { void message.error(e instanceof Error ? e.message : 'The task could not be saved.'); }
    finally { setSaving(false); }
  };
  if (all) return <RecordForm object="task" open title="New task" defaults={carried} defaultLabels={{ member_id: memberName }} onClose={onClose} onSaved={onSaved} />;
  return (
    <Drawer open rootClassName="sec-panel mt-new" placement={phone ? 'bottom' : 'right'} size={phone ? '86%' : 500} onClose={onClose} title="New task" footer={<div className="sec-foot"><Button onClick={onClose}>Cancel</Button><Button type="primary" loading={saving} onClick={() => void save()}>Add task</Button></div>}>
      <Form layout="vertical" component="div">
        <Form.Item label="Task" validateStatus={wrong ? 'error' : undefined} help={wrong}><Input autoFocus maxLength={255} aria-label="Task" value={subject} onChange={(e) => { setSubject(e.target.value); setWrong(null); }} onPressEnter={() => void save()} /></Form.Item>
        <Form.Item label="Due date">
          <div className="mt-days" role="group" aria-label="Due date">
            {days.map((d) => <button key={d.value} type="button" aria-pressed={!other && day === d.value} onClick={() => { setOther(false); setDay(day === d.value ? null : d.value); }}>{d.label}</button>)}
            <button type="button" aria-pressed={other} onClick={() => { setOther(true); setDay(null); }}>Other</button>
          </div>
          {other && <DatePicker autoFocus className="ss-full ss-gap-top" aria-label="Another day" format={['MMM D, YYYY', 'M/D/YYYY', 'YYYY-MM-DD']} value={day ? dayjs(day) : null} onChange={(d) => setDay(d ? d.format('YYYY-MM-DD') : null)} />}
        </Form.Item>
        <Form.Item label="Assigned to"><Select showSearch optionFilterProp="label" allowClear placeholder="Unassigned" aria-label="Assigned to" value={who ?? undefined} labelRender={({ value }) => { const p = meta.people.find((x) => x.id === value); return p ? <span className="ho-person"><Face name={p.name} size="small" />{p.name}</span> : null; }} onChange={(v) => setWho(v ?? null)} options={people} /></Form.Item>
        {goals.length > 0 && <Form.Item label="Goal in the care plan"><Select allowClear placeholder="No goal" aria-label="Goal in the care plan" value={goal ?? undefined} onChange={(v) => setGoal(v ?? null)} options={goals.map((g: RecordRow) => ({ value: g.id, label: String(g.goal ?? g._name) }))} /></Form.Item>}
        <Form.Item>
          <WriteWithAi textOnly place="task" memberId={memberId} field="description" name="Details" value={details} onChange={setDetails} label={<span>Details</span>}>
            <Input.TextArea autoSize={{ minRows: 4 }} aria-label="Details" value={details} onChange={(e) => setDetails(e.target.value)} />
          </WriteWithAi>
        </Form.Item>
      </Form>
      <Ways items={[{ key: 'all', label: 'All fields', run: () => setAll(true) }]} />
    </Drawer>
  );
}
