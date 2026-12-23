// Copy a task (Asana "Duplicate task"): choose what comes along, and who gets a copy. Several people each get their own.
import { useOff } from './taskUtils';
import { App, Checkbox, Form, Modal, Select } from 'antd';
import { useState } from 'react';
import { api } from '../../lib/api';
import { useMeta } from '../../lib/meta';
import { searchBox } from '../../ui/Choose';
import type { TaskRow } from './taskUtils';

export function CopyTask({ task, onClose, onCopied }: { task: TaskRow; onClose: () => void; onCopied: (ids: string[]) => void }) {
  const { meta, can } = useMeta();
  const { message } = App.useApp();
  const [form] = Form.useForm();
  const [busy, setBusy] = useState(false);
  const off = useOff();
  const people = meta.people.filter((p) => p.status === 'active').map((p) => ({ value: p.id, label: off(p.id, p.name) }));
  const chosen = (Form.useWatch('assignee_ids', form) as string[] | undefined)?.length ?? 0;
  const submit = async () => {
    const values = await form.validateFields();
    setBusy(true);
    try {
      const r = await api<{ ids: string[] }>('/api/actions/copy_task', { json: { task_id: task.id, ...values } });
      void message.success(r.ids.length === 1 ? 'Task copied' : `${r.ids.length} copies made`);
      onCopied(r.ids);
    } catch (e) { void message.error(e instanceof Error ? e.message : 'Could not copy.'); } finally { setBusy(false); }
  };
  return (
    <Modal open title="Copy task" okText={chosen > 1 ? `Make ${chosen} copies` : 'Copy task'} confirmLoading={busy} onOk={() => void submit()} onCancel={onClose} width={480} destroyOnHidden>
      <Form form={form} layout="vertical" className="tk-copy-checks" initialValues={{ assignee_ids: task.assignee_id ? [task.assignee_id] : [], details: true, dates: true, subtasks: false, files: can('document.edit') }}>
        <Form.Item label="Assigned to" name="assignee_ids"><Select mode="multiple" showSearch={searchBox(people.length)} options={people} placeholder="Same person" /></Form.Item>
        <Form.Item name="details" valuePropName="checked" noStyle><Checkbox>Description and checklist</Checkbox></Form.Item>
        <Form.Item name="dates" valuePropName="checked" noStyle><Checkbox>Dates</Checkbox></Form.Item>
        <Form.Item name="subtasks" valuePropName="checked" noStyle><Checkbox>Subtasks</Checkbox></Form.Item>
        {can('document.edit') && <Form.Item name="files" valuePropName="checked" noStyle><Checkbox>Files</Checkbox></Form.Item>}
      </Form>
    </Modal>
  );
}
