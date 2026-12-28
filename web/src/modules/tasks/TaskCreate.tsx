// New task, the way the benchmark EHR composes a To Do (M-217): start from a template or a standard subject, pick the
// category, the agency's own status, a person or a team queue, and the member it is about. Asana's "start from a task
// template" (TASK-074). A task put in a queue waits there unassigned.
import { FieldInput } from '../../platform/FieldInput';
import { Icon, type IconName } from '../../ui/Icon';
import { useOff } from './taskUtils';
import { useQuery } from '@tanstack/react-query';
import { App, AutoComplete, Button, Drawer, Form, Input, Select, Space } from 'antd';
import { DatePicker } from '../../platform/pickers';
import dayjs from 'dayjs';
import { useState } from 'react';
import { api } from '../../lib/api';
import { useMeta } from '../../lib/meta';
import { useOtherPrograms } from '../../lib/offered';
import { useShortPanel } from '../../ui/size';
import { searchBox } from '../../ui/Choose';
import { listRecords } from '../../lib/records';
import { RecordSelect } from '../calendar/shared';
import { agencyToday } from '../../lib/format';
import { dateFormats } from '../../lib/dates-input';
import { templateSubtask } from './templateLines';

interface Template { id: string; name: string; subject: string; type: string | null; priority: string | null; due_in_days: number | null; description: string | null; checklist: unknown; queue_id: string | null }

export function TaskCreate({ open, onClose, onCreated, memberId, queueId, due }: { open: boolean; onClose: () => void; onCreated: (id: string) => void; memberId?: string | null; queueId?: string | null; due?: string | null }) {
  const { meta, picklist } = useMeta();
  const { message, modal } = App.useApp();
  const [form] = Form.useForm();
  const [busy, setBusy] = useState(false);
  const panel = useShortPanel(640);
  const [more, setMore] = useState(false);
  const today = agencyToday();
  const templates = useQuery({ queryKey: ['records', 'task_template', 'active'], queryFn: () => listRecords('task_template', { filters: [{ field: 'active', op: 'ne', value: false }], sort: [{ field: 'name', dir: 'asc' }], pageSize: 200 }), enabled: open });
  const others = useOtherPrograms('task_template', { member_id: (Form.useWatch('member_id', form) as string | undefined) ?? memberId }, open);
  const queues = useQuery({ queryKey: ['tasks', 'queues'], queryFn: () => api<{ queues: Array<{ id: string; name: string }> }>('/api/tasks/queues'), enabled: open });
  const setup = useQuery({ queryKey: ['tasks', 'setup'], queryFn: () => api<{ memberRequired: string[]; priorities: Record<string, string> }>('/api/tasks/setup'), enabled: open });
  const category = Form.useWatch('type', form) as string | undefined;
  const queue = Form.useWatch('queue_id', form) as string | undefined;
  // The agency's own fields; one that belongs to a type of task shows once that type is chosen.
  const values = Form.useWatch((v: Record<string, unknown>) => v, { form, preserve: true }) ?? {};
  const own = (meta.objects.find((o) => o.key === 'task')?.fields ?? []).filter((f) => f.custom && !f.readOnly && (!f.visibleWhen || f.visibleWhen.in.includes(values[f.visibleWhen.field] ?? (f.visibleWhen.field === 'type' ? 'to_do' : null))));
  const memberRequired = Boolean(category && setup.data?.memberRequired.includes(category));
  const subjects = (picklist('task_subject')?.options ?? []).filter((o) => o.active !== false).map((o) => ({ value: o.label }));
  const dueDay = Form.useWatch('due', form) as dayjs.Dayjs | undefined;
  const off = useOff(dueDay ? dueDay.format('YYYY-MM-DD') : null);
  const people = meta.people.filter((p) => p.status === 'active').map((p) => ({ value: p.id, label: off(p.id, p.name) }));

  /** The usual priority of the chosen type, until somebody chooses another. */
  const usual = (type?: string) => { if (!form.isFieldTouched('priority')) form.setFieldValue('priority', (type && setup.data?.priorities[type]) || 'normal'); };
  const applyTemplate = (id: string | undefined) => {
    const t = (templates.data?.records ?? []).find((r) => r.id === id) as unknown as Template | undefined;
    if (!t) return;
    form.setFieldsValue({ subject: t.subject, type: t.type ?? undefined, priority: t.priority ?? (t.type && setup.data?.priorities[t.type]) ?? 'normal', description: t.description ?? '', due: t.due_in_days !== null && t.due_in_days !== undefined ? dayjs(today).add(Number(t.due_in_days), 'day') : undefined, ...(t.queue_id ? { queue_id: t.queue_id, assignee_id: undefined } : {}) });
    form.setFieldValue('_checklist', Array.isArray(t.checklist) ? t.checklist : null);
    form.setFieldValue('_subtasks', String((t as unknown as { subtask_list?: string }).subtask_list ?? '').split('\n').map((x) => x.trim()).filter(Boolean));
  };
  const submit = async () => {
    const v = await form.validateFields();
    setBusy(true);
    try {
      const created = await api<{ id: string }>('/api/o/task', { json: {
        subject: String(v.subject).trim(), type: v.type ?? 'to_do', priority: v.priority ?? 'normal', due_date: v.due ? dayjs(v.due).format('YYYY-MM-DD') : null,
        status: 'open',
        assignee_id: v.queue_id ? (v.assignee_id ?? null) : (v.assignee_id ?? meta.user.id), queue_id: v.queue_id ?? null, member_id: v.member_id ?? null,
        description: v.description || null, checklist: form.getFieldValue('_checklist') ?? null,
        ...Object.fromEntries(own.filter((f) => v[f.key] !== undefined && v[f.key] !== '').map((f) => [f.key, v[f.key]])),
      } });
      // The template's subtasks go to the same person and member.
      for (const line of (form.getFieldValue('_subtasks') as string[] | undefined) ?? []) {
        const { subject, days } = templateSubtask(line);
        await api('/api/o/task', { json: { subject, due_date: days === null ? null : dayjs(today).add(days, 'day').format('YYYY-MM-DD'), status: 'open', parent_task_id: created.id, assignee_id: v.queue_id ? (v.assignee_id ?? null) : (v.assignee_id ?? meta.user.id), queue_id: v.queue_id ?? null, member_id: v.member_id ?? null } });
      }
      void message.success(v.queue_id && !v.assignee_id ? 'Added to queue' : !v.assignee_id || v.assignee_id === meta.user.id ? 'Task added' : `Assigned to ${people.find((p) => p.value === v.assignee_id)?.label ?? 'user'}`);
      form.resetFields(); onCreated(created.id); onClose();
    } catch (e) { void message.error(e instanceof Error ? e.message : 'Could not add task.'); } finally { setBusy(false); }
  };
  // Words already typed are not thrown away by a press outside.
  const leave = () => {
    if (!form.isFieldsTouched()) { onClose(); return; }
    modal.confirm({ title: 'Discard this task?', content: 'What you typed is not saved.', okText: 'Discard', cancelText: 'Keep editing', onOk: () => { form.resetFields(); onClose(); } });
  };
  const sign = (icon: IconName, words: string) => <span className="ss-fact-name"><Icon name={icon} />{words}</span>;
  return (
    <Drawer open={open} title="New task" onClose={leave} destroyOnHidden placement={panel.placement} size={panel.size} rootClassName={`ss-form-drawer ss-lines tk-new ${panel.className}`}
      footer={<Space className="l-end ss-full"><Button onClick={leave}>Cancel</Button><Button type="primary" loading={busy} onClick={() => void submit()}>Add task</Button></Space>}>
      <Form form={form} layout="vertical" requiredMark={(label, { required }) => (required ? <>{label}<span className="ant-form-item-optional">(required)</span></> : label)} initialValues={{ priority: 'normal', member_id: memberId ?? undefined, queue_id: queueId ?? undefined, due: due ? dayjs(due) : undefined }}>
        {(templates.data?.records.length ?? 0) > 0 && (
          <Form.Item label="Template" name="_template"><Select allowClear placeholder="None" onChange={(v) => applyTemplate(v)} options={(templates.data?.records ?? []).filter((r) => !others.has(String(r.id))).map((r) => ({ value: String(r.id), label: String(r.name) }))} /></Form.Item>
        )}
        <div className="ss-ask-box">
        <Form.Item className="ss-ask" label="Subject" name="subject" required rules={[{ required: true, whitespace: true, message: 'Subject is required.' }]}>
          <AutoComplete autoFocus options={subjects} filterOption={(input, o) => String(o?.value ?? '').toLowerCase().includes(input.toLowerCase())} placeholder="What has to be done?" />
        </Form.Item>
        <Form.Item className="ss-ask-more" name="description" hidden={!more}><Input.TextArea autoSize={{ minRows: 1, maxRows: 8 }} maxLength={5000} placeholder="Add a description" aria-label="Description" /></Form.Item>
        </div>
        {/* As in Todoist and Asana: the task in large words, then its facts as lines of one card. */}
        <div className="ss-facts">
          <Form.Item label={sign('person', 'Assigned to')} name="assignee_id"><Select allowClear showSearch={searchBox(people.length)} placeholder={queue ? 'Unassigned' : 'Me'} options={people} /></Form.Item>
          <Form.Item label={sign('calendar', 'Due')} name="due"><DatePicker format={dateFormats('ddd, MMM D, YYYY')} /></Form.Item>
          <Form.Item label={sign('group', 'Member')} name="member_id" required={memberRequired} rules={memberRequired ? [{ required: true, message: 'Member is required for this category.' }] : undefined}>
            <RecordSelect object="member" placeholder="Search members" />
          </Form.Item>
          {/* Kept in the form while folded, so that a template's values are sent. */}
          <Form.Item hidden={!more} label={sign('tag', 'Type')} name="type"><Select allowClear placeholder="To-do" onChange={usual} options={(picklist('task_type')?.options ?? []).filter((o) => o.active !== false).map((o) => ({ value: o.value, label: o.label }))} /></Form.Item>
          <Form.Item hidden={!more} label={sign('flag', 'Priority')} name="priority"><Select options={(picklist('priority')?.options ?? []).map((o) => ({ value: o.value, label: o.label }))} /></Form.Item>
          <Form.Item hidden={!more} label={sign('inbox', 'Team queue')} name="queue_id"><Select allowClear placeholder="None" options={(queues.data?.queues ?? []).map((q) => ({ value: q.id, label: q.name }))} /></Form.Item>
        </div>
        {!more && <Button type="link" size="small" className="tk-link ss-gap-bottom" onClick={() => setMore(true)}>More fields</Button>}
        <div hidden={!more}>
          {own.map((f) => <Form.Item key={f.key} name={f.key} label={f.label} valuePropName={f.type === 'boolean' ? 'checked' : 'value'} rules={f.required ? [{ required: true, message: `${f.label} is required.` }] : undefined}><FieldInput field={f} /></Form.Item>)}
        </div>
        <Form.Item name="_checklist" hidden><Input /></Form.Item>
      </Form>
    </Drawer>
  );
}
