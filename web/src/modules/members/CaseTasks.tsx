// One task for each case chosen on the caseload, given to each case's own care manager (MEMB-170).
import { App, Button, Form, Input, Modal } from 'antd';
import { useState } from 'react';
import { act } from '../../lib/act';
import { agencyToday } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DateInput } from '../../platform/FieldInput';

export function CaseTasks({ ids, onDone }: { ids: string[]; onDone: () => void }) {
  const { can } = useMeta(); const { message } = App.useApp(); const [open, setOpen] = useState(false); const [busy, setBusy] = useState(false);
  const [form] = Form.useForm<{ subject: string; due_date: string }>();
  if (!can('task.create')) return null;
  const save = async () => {
    const v = await form.validateFields().catch(() => null); if (!v) return; setBusy(true);
    try { const made = await act<{ tasks: number }>('add_case_tasks', { episode_ids: ids, ...v }); void message.success(`${made.tasks} added`); setOpen(false); onDone(); }
    catch (e) { void message.error((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <>
      <Button size="small" onClick={() => setOpen(true)}>Add task</Button>
      <Modal open={open} title="Add a task to each case" okText="Add tasks" confirmLoading={busy} destroyOnHidden onOk={() => void save()} onCancel={() => setOpen(false)}>
        <Form form={form} layout="vertical" preserve={false}>
          <Form.Item name="subject" label="To do" rules={[{ required: true, whitespace: true, message: 'To do is required.' }]}><Input maxLength={200} /></Form.Item>
          <Form.Item name="due_date" label="Due" rules={[{ required: true, message: 'Due is required.' }]}><DateInput /></Form.Item>
        </Form>
      </Modal>
    </>
  );
}

/** The caseload as counts: how many cases by program, stage and care manager, and no member (MEMB-171). */
export function ExportCounts() {
  const { can } = useMeta(); const { message } = App.useApp();
  if (!can('data.export&task.export')) return null;
  const run = async () => {
    try {
      const { rows } = await act<{ rows: Array<{ program: string; stage: string; care_manager: string; cases: number }> }>('count_caseload', {});
      const cell = (v: unknown) => `"${String(v).replace(/^[=+\-@]/, "'$&").replace(/"/g, '""')}"`;
      const csv = [['Program', 'Stage', 'Care manager', 'Cases'], ...rows.map((r) => [r.program, r.stage, r.care_manager, r.cases])].map((l) => l.map(cell).join(',')).join('\r\n');
      const link = document.createElement('a'); link.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' })); link.download = `caseload-counts-${agencyToday()}.csv`; link.click(); URL.revokeObjectURL(link.href);
    } catch (e) { void message.error((e as Error).message); }
  };
  return <Button onClick={() => void run()}>Export counts</Button>;
}
