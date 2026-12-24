// The end of a trainee's placement: another last day, or a job. Precedent: extending and converting an internship in Workday.
import { App, Checkbox, Form, Input, Modal, Select } from 'antd';
import { useState } from 'react';
import { act } from '../../../lib/act';
import { agencyToday } from '../../../lib/format';
import { DateInput, PicklistInput } from '../../../platform/FieldInput';
import { useRoles } from '../people/access';
import { useActions } from '../people/helpers';
import { useWorkforceRefresh } from '../people/shared';

interface Who { user_id: string; name: string; placement_end: string | null }
export function PlacementEnd({ who, onClose }: { who: Who; onClose: () => void }) {
  const actions = useActions(); const { modal } = App.useApp(); const refresh = useWorkforceRefresh(); const [form] = Form.useForm(); const [busy, setBusy] = useState(false);
  return (
    <Modal open title={`Change placement end of ${who.name}`} okText="Save" confirmLoading={busy} onCancel={onClose} destroyOnHidden
      onOk={() => void form.validateFields().then(async (v) => {
        setBusy(true); let warning: string | null = null;
        const ok = await actions.save(() => act<{ access_restored: boolean; warning: string | null }>('change_placement_end', { user_id: who.user_id, ...v }).then((r) => { warning = r.warning; return r; }), (r: { access_restored: boolean }) => (r.access_restored ? 'Placement extended. Sign-in is on again.' : 'Placement end changed'));
        setBusy(false); if (!ok) return; refresh(); onClose(); if (warning) modal.warning({ title: 'School agreement', content: warning });
      }).catch(() => null)}>
      <Form form={form} layout="vertical" initialValues={{ end_on: who.placement_end && who.placement_end >= agencyToday() ? who.placement_end : undefined }}>
        <Form.Item name="end_on" label="Last day" rules={[{ required: true, message: 'Last day is required.' }]}><DateInput disabledDate={(day) => day.format('YYYY-MM-DD') < agencyToday()} /></Form.Item>
        <Form.Item name="reason" label="Reason" rules={[{ required: true, whitespace: true, message: 'Reason is required.' }]}><Input.TextArea rows={2} maxLength={300} /></Form.Item>
      </Form>
    </Modal>
  );
}

export function Hire({ who, onClose }: { who: Who; onClose: () => void }) {
  const actions = useActions(); const refresh = useWorkforceRefresh(); const [form] = Form.useForm(); const [busy, setBusy] = useState(false); const roles = useRoles();
  const options = ((roles.data?.roles ?? []) as Array<{ id: string; name: string; key?: string; based_on?: string | null }>).filter((r) => (r.based_on ?? r.key) !== 'trainee').map((r) => ({ value: r.id, label: r.name }));
  return (
    <Modal open title={`Hire ${who.name}`} okText="Hire" confirmLoading={busy} onCancel={onClose} destroyOnHidden
      onOk={() => void form.validateFields().then(async (v) => { setBusy(true); const ok = await actions.save(() => act('hire_trainee', { ...v, user_id: who.user_id, keep_supervisor: v.keep_supervisor === true }), `${who.name} hired`); setBusy(false); if (ok) { refresh(); onClose(); } }).catch(() => null)}>
      <Form form={form} layout="vertical">
        <Form.Item name="role_id" label="Role" rules={[{ required: true, message: 'Role is required.' }]}><Select showSearch={{ optionFilterProp: 'label' }} loading={roles.isLoading} options={options} /></Form.Item>
        <Form.Item name="job_title" label="Job title"><Input maxLength={120} /></Form.Item>
        <Form.Item name="employment_type" label="Employment type"><PicklistInput picklist="wf_employment_type" /></Form.Item>
        <Form.Item name="keep_supervisor" valuePropName="checked"><Checkbox>Still supervised, for example a registered associate</Checkbox></Form.Item>
      </Form>
    </Modal>
  );
}
