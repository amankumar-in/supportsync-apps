// Snooze, extend and hand over for a task that cannot be done today (TASK-186 to 191). One place for the task panel and
// My Work. None of them moves the due date; the server decides who may extend.
import { App, Button, Form, Input, Modal } from 'antd';
import { useState } from 'react';
import dayjs from 'dayjs';
import { api } from '../../lib/api';
import { agencyToday } from '../../lib/format';
import { DateInput } from '../../platform/FieldInput';
import { Icon } from '../../ui/Icon';

interface Props { taskId: string; overdue: boolean; size?: 'small'; onDone: () => void }

export function TaskWait({ taskId, overdue, size, onDone }: Props) {
  const { message } = App.useApp();
  const [kind, setKind] = useState<'snooze' | 'extend' | null>(null);
  const [form] = Form.useForm<{ day?: string; reason?: string }>();
  const tomorrow = dayjs(agencyToday()).add(1, 'day').format('YYYY-MM-DD');
  const run = async (name: string, input: Record<string, unknown>, said: string) => {
    try { await api(`/api/actions/${name}`, { json: input }); void message.success(said); setKind(null); onDone(); }
    catch (e) { void message.error(e instanceof Error ? e.message : 'Could not save.'); }
  };
  const submit = (v: { day?: string; reason?: string }) => (kind === 'snooze'
    ? run('snooze_task', { task_id: taskId, until: v.day, reason: v.reason }, 'Snoozed')
    : run('extend_task', { task_id: taskId, working_date: v.day, reason: v.reason }, 'Extended'));
  const open = (next: 'snooze' | 'extend') => { form.setFieldsValue({ day: tomorrow, reason: '' }); setKind(next); };
  return (
    <>
      <Button size={size} icon={<Icon name="clock" />} onClick={() => open('snooze')}>Snooze</Button>
      {overdue && <Button size={size} icon={<Icon name="calendar" />} onClick={() => open('extend')}>Extend</Button>}
      <Button size={size} icon={<Icon name="swap" />} onClick={() => void run('hand_to_backup', { task_id: taskId }, 'Handed to the backup')}>Hand to backup</Button>
      <Modal open={Boolean(kind)} title={kind === 'extend' ? 'Extend task' : 'Snooze task'} okText={kind === 'extend' ? 'Extend' : 'Snooze'} onOk={() => form.submit()} onCancel={() => setKind(null)} forceRender>
        <Form form={form} layout="vertical" onFinish={(v) => void submit(v)}>
          <Form.Item name="day" label={kind === 'extend' ? 'New working date' : 'Show again on'} rules={[{ required: true, message: 'Date is required.' }]}>
            <DateInput />
          </Form.Item>
          <Form.Item name="reason" label="Reason" rules={[{ required: true, min: 3, message: 'Reason is required.' }]}>
            <Input.TextArea maxLength={500} autoSize={{ minRows: 2 }} />
          </Form.Item>
        </Form>
      </Modal>
    </>
  );
}
