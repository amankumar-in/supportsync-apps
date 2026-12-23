// The agency's own rules for notes: when they are due, who needs a co-signature, and what is checked at signing.
import { useQuery } from '@tanstack/react-query';
import { Alert, App, Form, InputNumber, Modal, Select, Skeleton } from 'antd';
import { useState } from 'react';
import { api } from '../../../lib/api';
import { useMeta } from '../../../lib/meta';
import { cPatch, errorText, useClinicalSettings, useRefreshClinical } from '../api';

interface Values { noteSignDueHours: number; noteLateEntryHours: number; cosignDays: number | null; cosignRoles: string[]; cosignNoteTypes: string[]; signWithoutPlan: 'warn' | 'block' | 'off' }
function Editor({ values, onClose }: { values: Values; onClose: () => void }) {
  const { picklist } = useMeta(); const roles = useQuery({ queryKey: ['setup-roles'], queryFn: () => api<{ roles: Array<{ id: string; key: string; name: string }> }>('/api/setup/roles') }); const { message } = App.useApp(); const refresh = useRefreshClinical(); const [form] = Form.useForm<Values>(); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null);
  const save = async (v: Values) => { setBusy(true); setProblem(null); try { await cPatch('/settings', { ...v, cosignDays: v.cosignDays ?? null }); void message.success('Settings saved'); refresh(); onClose(); } catch (e) { setProblem(errorText(e)); } finally { setBusy(false); } };
  return (
    <Modal open title="Note settings" okText="Save" confirmLoading={busy} onCancel={onClose} onOk={() => form.submit()} destroyOnHidden>
      {problem && <Alert className="ss-gap-bottom" type="error" showIcon title={problem} />}
      <Form form={form} layout="vertical" requiredMark={false} initialValues={values} onFinish={(v) => void save(v)}>
        <Form.Item name="noteSignDueHours" label="Sign notes within" rules={[{ required: true, message: 'Sign notes within is required.' }]}><InputNumber min={1} max={2160} precision={0} suffix="hours" className="ss-full" /></Form.Item>
        <Form.Item name="noteLateEntryHours" label="Late entry after" rules={[{ required: true, message: 'Late entry after is required.' }]}><InputNumber min={1} max={720} precision={0} suffix="hours" className="ss-full" /></Form.Item>
        <Form.Item name="cosignRoles" label="Roles that need a co-signature"><Select mode="multiple" showSearch={{ optionFilterProp: 'label' }} options={(roles.data?.roles ?? []).map((r) => ({ value: r.key, label: r.name }))} /></Form.Item>
        <Form.Item name="cosignNoteTypes" label="Note types that need a co-signature"><Select mode="multiple" showSearch={{ optionFilterProp: 'label' }} options={(picklist('note_type')?.options ?? []).filter((o) => o.active !== false).map((o) => ({ value: o.value, label: o.label }))} /></Form.Item>
        <Form.Item name="cosignDays" label="Remind the co-signer after" extra="An administrator is told after twice as long. Leave empty for no reminders."><InputNumber min={1} max={90} precision={0} suffix="days" className="ss-full" /></Form.Item>
        <Form.Item name="signWithoutPlan" label="Signing a service note without an active care plan"><Select options={[{ value: 'warn', label: 'Show a warning' }, { value: 'block', label: 'Not allowed' }, { value: 'off', label: 'Allowed' }]} /></Form.Item>
      </Form>
    </Modal>
  );
}
export function NoteSettings({ onClose }: { onClose: () => void }) {
  const q = useClinicalSettings(); const s = q.data?.settings as unknown as Values | undefined;
  return s ? <Editor values={s} onClose={onClose} /> : <Modal open title="Note settings" footer={null} onCancel={onClose}>{q.error ? <Alert type="error" showIcon title={errorText(q.error)} /> : <Skeleton active />}</Modal>;
}
