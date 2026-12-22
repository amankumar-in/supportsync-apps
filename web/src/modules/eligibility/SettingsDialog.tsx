// Which eligibility checks run by themselves, and how long an answer counts.
import { App, Checkbox, Form, InputNumber, Modal, Select } from 'antd';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useMeta } from '../../lib/meta';
import { UserInput } from '../../platform/FieldInput';
import { act } from '../cards/data';
import { useEligibilityOptions } from './data';
import { errorText } from './shared';

export function EligibilitySettings({ onClose }: { onClose: () => void }) {
  const { message } = App.useApp();
  const { refresh } = useMeta();
  const client = useQueryClient();
  const options = useEligibilityOptions();
  const [form] = Form.useForm();
  const [busy, setBusy] = useState(false);
  const before = Form.useWatch('before', form) as boolean | undefined;
  const s = options.data?.settings;
  if (!s) return null;
  const save = async () => {
    const v = await form.validateFields().catch(() => null); if (!v) return;
    setBusy(true);
    try {
      await act('save_eligibility_settings', { recheck_days: v.recheck_days, monthly_recheck: v.monthly === true, appointment_days: v.before ? v.days : null, service_types: v.service_types, fallback_assignee_id: v.assignee ?? null });
      void message.success('Eligibility settings saved'); void client.invalidateQueries({ queryKey: ['eligibility'] }); void options.refetch(); void refresh(); onClose();
    } catch (e) { void message.error(errorText(e, 'Not saved.')); } finally { setBusy(false); }
  };
  return (
    <Modal open title="Eligibility settings" okText="Save" okButtonProps={{ loading: busy }} onOk={() => void save()} onCancel={onClose} width={520} destroyOnHidden>
      <Form form={form} layout="vertical" requiredMark={false} initialValues={{ recheck_days: s.recheckDays, monthly: s.monthlyRecheck, before: s.appointmentDays !== null, days: s.appointmentDays ?? 2, service_types: s.defaultServiceTypes, assignee: s.fallbackAssigneeId ?? undefined }}>
        <Form.Item label="Automatic checks">
          <Form.Item name="monthly" valuePropName="checked" noStyle><Checkbox>Every active member at the start of each month</Checkbox></Form.Item>
          <div><Form.Item name="before" valuePropName="checked" noStyle><Checkbox>Members with an upcoming appointment</Checkbox></Form.Item></div>
        </Form.Item>
        {before && <Form.Item name="days" label="Days before the appointment" rules={[{ required: true, message: 'Days before the appointment is required.' }]}><InputNumber min={1} max={14} precision={0} /></Form.Item>}
        <Form.Item name="recheck_days" label="A check counts for" rules={[{ required: true, message: 'Days are required.' }]}><InputNumber min={1} max={365} precision={0} suffix="days" /></Form.Item>
        <Form.Item name="service_types" label="Service types asked about" rules={[{ required: true, message: 'Service types asked about is required.' }]}><Select mode="multiple" showSearch={{ optionFilterProp: 'label' }} options={(options.data?.serviceTypes ?? []).map((x) => ({ value: x.value, label: `${x.value} ${x.label}` }))} /></Form.Item>
        <Form.Item name="assignee" label="Follow-up tasks without a care manager go to"><UserInput /></Form.Item>
      </Form>
    </Modal>
  );
}
