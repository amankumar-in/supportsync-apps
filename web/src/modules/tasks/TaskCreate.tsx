// New task, the way the benchmark EHR composes a To Do (M-217): start from a template or a standard subject, pick the
// category, the agency's own status, a person or a team queue, and the member it is about. Asana's "start from a task
// template" (TASK-074). A task put in a queue waits there unassigned.
import { useQuery } from '@tanstack/react-query';
import { App, AutoComplete, DatePicker, Form, Input, Modal, Select } from 'antd';
import dayjs from 'dayjs';
import { useState } from 'react';
import { api } from '../../lib/api';
import { useMeta } from '../../lib/meta';
import { listRecords } from '../../lib/records';
import { RecordSelect } from '../calendar/shared';
import { todayIso } from './taskUtils';

interface Template { id: string; name: string; subject: string; type: string | null; priority: string | null; due_in_days: number | null; description: string | null; checklist: unknown; queue_id: string | null }

export function TaskCreate({ open, onClose, onCreated, memberId, queueId, due }: { open: boolean; onClose: () => void; onCreated: (id: string) => void; memberId?: string | null; queueId?: string | null; due?: string | null }) {
  const { meta, picklist } = useMeta();
  const { message } = App.useApp();
  const [form] = Form.useForm();
  const [busy, setBusy] = useState(false);
  const today = todayIso(meta.agency.timezone);
  const templates = useQuery({ queryKey: ['records', 'task_template', 'active'], queryFn: () => listRecords('task_template', { filters: [{ field: 'active', op: 'ne', value: false }], sort: [{ field: 'name', dir: 'asc' }], pageSize: 200 }), enabled: open });
  const queues = useQuery({ queryKey: ['tasks', 'queues'], queryFn: () => api<{ queues: Array<{ id: string; name: string }> }>('/api/tasks/queues'), enabled: open });
  const setup = useQuery({ queryKey: ['tasks', 'setup'], queryFn: () => api<{ statuses: Array<{ key: string; label: string; category: string; active: boolean }>; memberRequired: string[] }>('/api/tasks/setup'), enabled: open });
  const category = Form.useWatch('type', form) as string | undefined;
  const queue = Form.useWatch('queue_id', form) as string | undefined;
  const memberRequired = Boolean(category && setup.data?.memberRequired.includes(category));
  const subjects = (picklist('task_subject')?.options ?? []).filter((o) => o.active !== false).map((o) => ({ value: o.label }));
  const statusOptions = (picklist('task_status')?.options ?? []).filter((o) => !['done', 'cancelled'].includes(o.value)).map((o) => {
    const own = (setup.data?.statuses ?? []).filter((x) => x.category === o.value && x.active);
    return own.length ? { label: o.label, options: [{ value: o.value, label: o.label }, ...own.map((x) => ({ value: `detail:${x.key}`, label: x.label }))] } : { value: o.value, label: o.label };
  });
  const people = meta.people.filter((p) => p.status === 'active').map((p) => ({ value: p.id, label: p.name }));

  const applyTemplate = (id: string | undefined) => {
    const t = (templates.data?.records ?? []).find((r) => r.id === id) as unknown as Template | undefined;
    if (!t) return;
    form.setFieldsValue({ subject: t.subject, type: t.type ?? undefined, priority: t.priority ?? 'normal', description: t.description ?? '', due: t.due_in_days !== null && t.due_in_days !== undefined ? dayjs(today).add(Number(t.due_in_days), 'day') : undefined, ...(t.queue_id ? { queue_id: t.queue_id, assignee_id: undefined } : {}) });
    form.setFieldValue('_checklist', Array.isArray(t.checklist) ? t.checklist : null);
  };
  const submit = async () => {
    const v = await form.validateFields();
    setBusy(true);
    try {
      const status = String(v.status ?? 'open');
      const created = await api<{ id: string }>('/api/o/task', { json: {
        subject: String(v.subject).trim(), type: v.type ?? 'to_do', priority: v.priority ?? 'normal', due_date: v.due ? dayjs(v.due).format('YYYY-MM-DD') : null,
        ...(status.startsWith('detail:') ? { status_detail: status.slice(7) } : { status }),
        assignee_id: v.queue_id ? (v.assignee_id ?? null) : (v.assignee_id ?? meta.user.id), queue_id: v.queue_id ?? null, member_id: v.member_id ?? null,
        description: v.description || null, checklist: form.getFieldValue('_checklist') ?? null,
      } });
      void message.success(v.queue_id && !v.assignee_id ? 'Added to the queue' : !v.assignee_id || v.assignee_id === meta.user.id ? 'Added to your Recently assigned' : `Given to ${people.find((p) => p.value === v.assignee_id)?.label ?? 'them'}`);
      form.resetFields(); onCreated(created.id); onClose();
    } catch (e) { void message.error(e instanceof Error ? e.message : 'Could not add the task.'); } finally { setBusy(false); }
  };
  return (
    <Modal open={open} title="New task" okText="Add task" confirmLoading={busy} onOk={() => void submit()} onCancel={onClose} destroyOnHidden width={560}>
      <Form form={form} layout="vertical" requiredMark="optional" initialValues={{ priority: 'normal', status: 'open', member_id: memberId ?? undefined, queue_id: queueId ?? undefined, due: due ? dayjs(due) : undefined }}>
        {(templates.data?.records.length ?? 0) > 0 && (
          <Form.Item label="Start from a template" name="_template"><Select allowClear placeholder="No template" onChange={(v) => applyTemplate(v)} options={(templates.data?.records ?? []).map((r) => ({ value: String(r.id), label: String(r.name) }))} /></Form.Item>
        )}
        <Form.Item label="Task" name="subject" rules={[{ required: true, whitespace: true, message: 'Say what needs doing.' }]} extra={subjects.length ? 'Type, or pick one of the agency’s standard subjects.' : undefined}>
          <AutoComplete autoFocus options={subjects} filterOption={(input, o) => String(o?.value ?? '').toLowerCase().includes(input.toLowerCase())} placeholder="What needs doing" />
        </Form.Item>
        <div className="tk-create-grid">
          <Form.Item label="Category" name="type"><Select allowClear placeholder="To-do" options={(picklist('task_type')?.options ?? []).filter((o) => o.active !== false).map((o) => ({ value: o.value, label: o.label }))} /></Form.Item>
          <Form.Item label="Status" name="status"><Select options={statusOptions} /></Form.Item>
          <Form.Item label="Priority" name="priority"><Select options={(picklist('priority')?.options ?? []).map((o) => ({ value: o.value, label: o.label }))} /></Form.Item>
          <Form.Item label="Due" name="due"><DatePicker format="ddd, MMM D, YYYY" className="tk-create-date" /></Form.Item>
          <Form.Item label="Team queue" name="queue_id" extra={queue ? 'It waits in the queue until someone takes it.' : undefined}><Select allowClear placeholder="No queue" options={(queues.data?.queues ?? []).map((q) => ({ value: q.id, label: q.name }))} /></Form.Item>
          <Form.Item label="Assigned to" name="assignee_id" extra={queue ? 'Leave empty to keep it in the queue.' : 'Leave empty to take it yourself.'}><Select allowClear showSearch={{ optionFilterProp: 'label' }} placeholder={queue ? 'Nobody yet' : 'Me'} options={people} /></Form.Item>
        </div>
        <Form.Item label="Member" name="member_id" required={memberRequired} rules={memberRequired ? [{ required: true, message: 'Tasks in this category must be linked to a member.' }] : undefined}>
          <RecordSelect object="member" placeholder="Name or record number" />
        </Form.Item>
        <Form.Item label="Details" name="description"><Input.TextArea autoSize={{ minRows: 2, maxRows: 8 }} maxLength={5000} /></Form.Item>
        <Form.Item name="_checklist" hidden><Input /></Form.Item>
      </Form>
    </Modal>
  );
}
