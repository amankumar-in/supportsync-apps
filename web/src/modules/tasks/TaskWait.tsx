// Snooze and extend for a task that cannot be done today (TASK-186 to 191), each asked in a short question from the
// task's menu. Neither moves the due date; the server decides who may extend.
import { App, Button, Form, Input, Modal } from 'antd';
import { useEffect, useState } from 'react';
import dayjs from 'dayjs';
import { api } from '../../lib/api';
import { agencyToday } from '../../lib/format';
import { DateInput } from '../../platform/FieldInput';
import { Icon } from '../../ui/Icon';

export type Wait = 'snooze' | 'extend';

export function TaskWait({ taskId, kind, onClose, onDone }: { taskId: string; kind: Wait | null; onClose: () => void; onDone: () => void }) {
  const { message } = App.useApp();
  const [form] = Form.useForm<{ day?: string; reason?: string }>();
  useEffect(() => { if (kind) form.setFieldsValue({ day: dayjs(agencyToday()).add(1, 'day').format('YYYY-MM-DD'), reason: '' }); }, [kind, form]);
  const submit = async (v: { day?: string; reason?: string }) => {
    try {
      if (kind === 'extend') await api('/api/actions/extend_task', { json: { task_id: taskId, working_date: v.day, reason: v.reason } });
      else await api('/api/actions/snooze_task', { json: { task_id: taskId, until: v.day, reason: v.reason } });
      void message.success(kind === 'extend' ? 'Extended' : 'Snoozed'); onClose(); onDone();
    } catch (e) { void message.error(e instanceof Error ? e.message : 'Could not save.'); }
  };
  return (
    <Modal open={Boolean(kind)} title={kind === 'extend' ? 'Extend task' : 'Snooze task'} okText={kind === 'extend' ? 'Extend' : 'Snooze'} onOk={() => form.submit()} onCancel={onClose} forceRender>
      <Form form={form} layout="vertical" onFinish={(v) => void submit(v)}>
        <Form.Item name="day" label={kind === 'extend' ? 'New working date' : 'Show again on'} rules={[{ required: true, message: 'Date is required.' }]}>
          <DateInput />
        </Form.Item>
        <Form.Item name="reason" label="Reason" rules={[{ required: true, min: 3, message: 'Reason is required.' }]}>
          <Input.TextArea maxLength={500} autoSize={{ minRows: 2 }} />
        </Form.Item>
      </Form>
    </Modal>
  );
}

/** Gives the task to its backup; the person who had it stays on as the backup, so it can be handed back. */
export function useHandToBackup(onDone: () => void) {
  const { message } = App.useApp();
  return async (taskId: string) => {
    try { await api('/api/actions/hand_to_backup', { json: { task_id: taskId } }); void message.success('Handed to the backup'); onDone(); }
    catch (e) { void message.error(e instanceof Error ? e.message : 'Could not save.'); }
  };
}

/** The same ways as buttons, for a row of My Work that opens in its place. */
export function WaitButtons({ taskId, overdue, onDone }: { taskId: string; overdue: boolean; onDone: () => void }) {
  const [kind, setKind] = useState<Wait | null>(null); const toBackup = useHandToBackup(onDone);
  return (
    <>
      <Button icon={<Icon name="clock" />} onClick={() => setKind('snooze')}>Snooze</Button>
      {overdue && <Button icon={<Icon name="calendar" />} onClick={() => setKind('extend')}>Extend</Button>}
      <Button icon={<Icon name="swap" />} onClick={() => void toBackup(taskId)}>Hand to backup</Button>
      <TaskWait taskId={taskId} kind={kind} onClose={() => setKind(null)} onDone={onDone} />
    </>
  );
}
