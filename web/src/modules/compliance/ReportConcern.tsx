// "Report a concern": open to everyone who signs in, from every screen. The receipt gives a number and nothing else.
// Precedent: the one-page event report in RLDatix.
import { Alert, App, Button, Drawer, Form, Space } from 'antd';
import { useState } from 'react';
import { api, ApiError } from '../../lib/api';
import { agencyToday } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { FieldInput } from '../../platform/FieldInput';
import type { FieldDef } from '../../lib/types';

const KEYS = ['category', 'what_happened', 'done_so_far', 'occurred_on', 'discovered_on', 'phi_involved', 'subject_user_id'];
const FALLBACK: FieldDef[] = [{ key: 'category', label: 'Category', type: 'picklist', picklist: 'privacy_category', required: true }, { key: 'what_happened', label: 'What happened', type: 'textarea', required: true, help: 'No names, birth dates or ID numbers.' }, { key: 'done_so_far', label: 'Action taken so far', type: 'textarea' }, { key: 'occurred_on', label: 'Incident date', type: 'date' }, { key: 'discovered_on', label: 'Discovery date', type: 'date' }, { key: 'phi_involved', label: 'Member information involved', type: 'picklist', picklist: 'compliance_yes_no' }, { key: 'subject_user_id', label: 'Staff member involved', type: 'user' }];

export function ReportConcern({ onClose }: { onClose: () => void }) {
  const { object } = useMeta(); const { modal } = App.useApp(); const [form] = Form.useForm();
  const [busy, setBusy] = useState(false); const [dirty, setDirty] = useState(false); const [problem, setProblem] = useState<string | null>(null);
  const def = object('privacy_incident');
  const fields = KEYS.map((k) => def?.fields.find((f) => f.key === k) ?? FALLBACK.find((f) => f.key === k)!);
  const send = async (v: Record<string, unknown>) => {
    setBusy(true); setProblem(null);
    try { const r = await api<{ number: string }>('/api/compliance/concerns', { json: v }); onClose(); modal.success({ title: 'Report sent', content: `Your report number is ${r.number}.` }); }
    catch (e) { setProblem(e instanceof ApiError ? e.message : 'Could not send. Please try again.'); } finally { setBusy(false); }
  };
  const close = () => (dirty ? modal.confirm({ title: 'Discard changes?', okText: 'Discard', okButtonProps: { danger: true }, cancelText: 'Keep editing', onOk: onClose }) : onClose());
  return (
    <Drawer open title="Report a concern" size={560} onClose={close} className="ss-form-drawer" footer={<Space className="cp-foot"><Button onClick={close}>Cancel</Button><Button type="primary" loading={busy} onClick={() => form.submit()}>Send report</Button></Space>}>
      <Form form={form} layout="vertical" requiredMark="optional" initialValues={{ discovered_on: agencyToday(), phi_involved: 'undecided' }} onValuesChange={() => setDirty(true)} onFinish={(v) => void send(v as Record<string, unknown>)}>
        {problem && <Alert type="error" showIcon title={problem} className="ss-gap-bottom" />}
        {fields.map((f) => <Form.Item key={f.key} name={f.key} label={f.label} extra={f.key === 'subject_user_id' ? 'This person cannot open the report.' : f.help} rules={[{ required: f.required, message: `${f.label} is required.` }]}><FieldInput field={{ ...f, readOnly: false }} /></Form.Item>)}
      </Form>
    </Drawer>
  );
}
