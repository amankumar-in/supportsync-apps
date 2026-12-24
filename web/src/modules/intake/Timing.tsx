// When the agency is reminded about referrals. Precedent: the escalation settings of a referral work queue.
import { App, Form, InputNumber, Modal } from 'antd';
import { useState } from 'react';
import { act } from '../../lib/act';

export interface TimingValues { notOpenedHours: number | null; staleDays: number; assignDays: number }

export function Timing({ now, onClose }: { now: TimingValues; onClose: (changed: boolean) => void }) {
  const { message } = App.useApp(); const [busy, setBusy] = useState(false);
  const [form] = Form.useForm<{ not_opened_hours: number; stale_days: number; assign_days: number }>();
  const save = async () => {
    const values = await form.validateFields(); setBusy(true);
    try { await act('set_intake_timing', values); message.success('Saved.'); onClose(true); } catch (error) { message.error((error as Error).message); } finally { setBusy(false); }
  };
  const days = (name: string, label: string, max: number, unit: string) => (
    <Form.Item name={name} label={label} rules={[{ required: true, message: `${label} is required.` }]}><InputNumber min={1} max={max} precision={0} suffix={unit} className="ss-full" /></Form.Item>
  );
  return (
    <Modal open title="Referral timing" okText="Save timing" confirmLoading={busy} onOk={() => void save()} onCancel={() => onClose(false)} destroyOnHidden width={440}>
      <p className="ri-note">These are your agency’s own settings, not plan deadlines.</p>
      <Form form={form} layout="vertical" initialValues={{ not_opened_hours: now.notOpenedHours ?? 24, stale_days: now.staleDays, assign_days: now.assignDays }}>
        {days('not_opened_hours', 'Escalate unopened referrals after', 240, 'hours')}
        {days('stale_days', 'Remind when a status has not changed for', 365, 'days')}
        {days('assign_days', 'Escalate cases without a care manager after', 90, 'days')}
      </Form>
    </Modal>
  );
}
