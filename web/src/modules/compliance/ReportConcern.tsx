// "Report a concern": open to everyone who signs in, from every screen, for themselves or for someone who called, wrote or came in. The receipt
// gives a number and nothing else. Precedent: the one-page event report in RLDatix.
import { Alert, App, Button, Checkbox, Drawer, Form, Input } from 'antd';
import { useState } from 'react';
import { api, ApiError } from '../../lib/api';
import { useMeta } from '../../lib/meta';
import { DateInput, LookupInput, PicklistInput, UserInput } from '../../platform/FieldInput';
import { ListInput } from '../../platform/ListInput';
import { Choose } from '../../ui/Choose';
import { Fold } from '../../ui/Page';

const must = (label: string) => [{ required: true, whitespace: true, message: `${label} is required.` }];
/** What the screen it was opened from already knows. */
export interface ConcernFacts { category?: string; what_happened?: string; member_ids?: string[]; occurred_on?: string; phi_involved?: string }
export function ReportConcern({ onClose, memberId, facts }: { onClose: () => void; /** Opened from a member's record. */ memberId?: string; facts?: ConcernFacts }) {
  const { can } = useMeta(); const { modal } = App.useApp(); const [form] = Form.useForm(); const from = Form.useWatch('reported_from', form) as string | undefined;
  const [busy, setBusy] = useState(false); const [dirty, setDirty] = useState(false); const [problem, setProblem] = useState<string | null>(null); const [opened] = useState(() => new Date().toISOString());
  const send = async (v: Record<string, unknown>) => {
    setBusy(true); setProblem(null);
    try { const r = await api<{ number: string }>('/api/compliance/concerns', { json: v }); onClose(); modal.success({ title: 'Report sent', content: `Your report number is ${r.number}.`, okText: 'Close' }); }
    catch (e) { setProblem(e instanceof ApiError ? e.message : 'Could not send. Try again.'); } finally { setBusy(false); }
  };
  const close = () => (dirty ? modal.confirm({ title: 'Discard changes?', okText: 'Discard', okButtonProps: { danger: true }, cancelText: 'Keep editing', onOk: onClose }) : onClose());
  return (
    <Drawer open title="Report a concern" size={640} onClose={close} className="ss-form-drawer" footer={<div className="ss-drawer-footer"><Button onClick={close}>Cancel</Button><Button type="primary" loading={busy} onClick={() => form.submit()}>Send report</Button></div>}>
      <Form form={form} layout="vertical" requiredMark="optional" initialValues={{ discovered_at: opened, reported_from: 'staff', member_ids: memberId ? [memberId] : undefined, ...facts }} onValuesChange={() => setDirty(true)} onFinish={(v) => void send(v as Record<string, unknown>)}>
        {problem && <Alert type="error" showIcon title={problem} className="ss-gap-bottom" />}
        <Form.Item name="category" label="Category" rules={[{ required: true, message: 'Category is required.' }]}><PicklistInput picklist="privacy_category" /></Form.Item>
        <Form.Item name="what_happened" label="What happened" extra="No names, birth dates or ID numbers." rules={must('What happened')}><Input.TextArea autoSize={{ minRows: 4, maxRows: 12 }} maxLength={4000} /></Form.Item>
        <Form.Item name="done_so_far" label="Action taken so far"><Input.TextArea autoSize={{ minRows: 2, maxRows: 8 }} maxLength={4000} /></Form.Item>
        <Form.Item name="ongoing" valuePropName="checked"><Checkbox>Information is still exposed</Checkbox></Form.Item>
        <div className="cp-two"><Form.Item name="occurred_on" label="Incident date"><DateInput max="today" /></Form.Item><Form.Item name="discovered_at" label="Discovered" extra="When anyone at the agency first knew." rules={[{ required: true, message: 'Discovered is required.' }]}><DateInput max="today" showTime /></Form.Item></div>
        <Form.Item name="phi_involved" label="Member information involved"><Choose label="Member information involved" options={[{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }, { value: 'undecided', label: 'Not sure' }]} /></Form.Item>
        <Form.Item name="reported_from" label="Reported by" rules={[{ required: true, message: 'Reported by is required.' }]}><PicklistInput picklist="concern_from" /></Form.Item>
        {from === 'member' && <Form.Item name="reporter_member_id" label="Member who reported it" rules={[{ required: true, message: 'Member who reported it is required.' }]}><LookupInput object="member" /></Form.Item>}
        {(from === 'family' || from === 'outside') && <Form.Item name="reporter_name" label="Reporter name"><Input maxLength={200} /></Form.Item>}
        {from && from !== 'staff' && <Form.Item name="report_method" label="Received via"><PicklistInput picklist="compliance_method" /></Form.Item>}
        <Fold title="People and records" summary="Optional" open={Boolean(memberId ?? facts?.member_ids?.length)}>
          <Form.Item name="subject_user_id" label="Staff member involved" extra="This person cannot open the report."><UserInput /></Form.Item>
          {can('member.view') && <Form.Item name="member_ids" label="Members affected"><ListInput listOf="member" placeholder="Search members" /></Form.Item>}
          {can('document.view') && <Form.Item name="document_ids" label="Documents"><ListInput listOf="document" placeholder="Search documents" /></Form.Item>}
          <Form.Item name="device" label="Device" extra="Its name or serial number."><Input maxLength={200} /></Form.Item>
        </Fold>
      </Form>
    </Drawer>
  );
}
