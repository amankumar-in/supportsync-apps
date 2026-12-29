// "Add authorization" on a member's page (design/member-pages, add authorization): an answer or a waiting request of the plan, written down from its letter or portal. Every other field stands behind
// "All fields". Precedent: the authorization entry of a patient in athenaOne.
import { App, Button, Drawer, Form, Input, InputNumber, Radio, Select, Upload } from 'antd';
import { useState } from 'react';
import { api, ApiError } from '../../lib/api';
import { useMeta } from '../../lib/meta';
import { DateInput, LookupInput } from '../../platform/FieldInput';
import { Ways } from '../../ui/Actions';
import { Icon } from '../../ui/Icon';
import { useSize } from '../../ui/size';
import { uploadFile } from '../documents/api';

interface Values { payer_id?: string; program_id?: string; status: string; decision_on?: string; requested_on?: string; evidence_source?: string; denial_reason?: string; plan_reference?: string; start_date?: string; end_date?: string; units_authorized?: number; unit_type?: string; evidence_document_id?: string }
const GIVEN = ['approved', 'partial'];

export function AddAuthorizationPanel({ memberId, defaults, payerName, onAllFields, onClose, onSaved }: {
  memberId: string; defaults: Record<string, string>; payerName: string; onAllFields: () => void; onClose: () => void; onSaved: () => void;
}) {
  const { message, modal } = App.useApp(); const { can, meta } = useMeta(); const phone = useSize() === 'phone'; const [form] = Form.useForm<Values>(); const [busy, setBusy] = useState(false); const [file, setFile] = useState<string | null>(null);
  const status = Form.useWatch('status', form) ?? ''; const given = GIVEN.includes(status);
  const evidence = meta.picklists.find((p) => p.key === 'auth_evidence')?.options.filter((o) => o.active !== false) ?? [];
  const leave = () => { if (form.isFieldsTouched() || file) modal.confirm({ title: 'Discard changes?', okText: 'Discard', cancelText: 'Keep editing', onOk: onClose }); else onClose(); };
  const upload = async (f: File) => {
    setBusy(true);
    try {
      const [first] = (await uploadFile('/api/documents/upload', f, { member_id: memberId, on_duplicate: 'keep_both' }, () => undefined).done).results ?? [];
      if (!first?.document?.id) throw new Error(first?.message ?? 'The file could not be uploaded.');
      form.setFieldValue('evidence_document_id', first.document.id); setFile(f.name);
    } catch (e) { void message.error(e instanceof Error ? e.message : 'The file could not be uploaded.'); } finally { setBusy(false); }
  };
  const save = async () => {
    const v = await form.validateFields().then(() => form.getFieldsValue(true) as Values, () => null); if (!v) return;
    setBusy(true);
    try {
      await api('/api/o/authorization', { json: { ...defaults, ...Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined && x !== null && x !== '')) } });
      void message.success('Authorization added'); onSaved();
    } catch (e) {
      const fields = e instanceof ApiError ? e.fields : [];
      if (fields.length) form.setFields(fields.map((f) => ({ name: f.path as keyof Values, errors: [f.message] })));
      void message.error(e instanceof Error ? e.message : 'This was not saved.');
    } finally { setBusy(false); }
  };
  return (
    <Drawer open rootClassName="sec-panel" placement={phone ? 'bottom' : 'right'} size={phone ? '86%' : 500} onClose={leave} title="Add authorization" footer={<div className="sec-foot"><Button onClick={leave}>Cancel</Button><Button type="primary" loading={busy} onClick={() => void save()}>Add</Button></div>}>
      <Form form={form} className="am-form" layout="vertical" requiredMark={false} initialValues={{ payer_id: defaults.payer_id }} onFinish={() => void save()}>
        <Form.Item name="evidence_document_id" hidden><Input /></Form.Item>
        {can('document.create') && <Form.Item label="Letter from the plan">
          <div className="am-letter">
            {file && <span><Icon name="file" />{file}</span>}
            <Upload showUploadList={false} maxCount={1} beforeUpload={(f) => { void upload(f); return false; }}><Button icon={<Icon name="upload" />} loading={busy}>{file ? 'Change' : 'Add the letter'}</Button></Upload>
          </div>
        </Form.Item>}
        <Form.Item name="payer_id" label="Health plan" rules={[{ required: true, message: 'Health plan is required.' }]}><LookupInput object="payer" initialLabel={payerName || undefined} aria-label="Health plan" /></Form.Item>
        <Form.Item name="program_id" label="Service"><LookupInput object="program" aria-label="Service" placeholder="Search services" /></Form.Item>
        <Form.Item name="status" label="Decision" rules={[{ required: true, message: 'Choose the decision.' }]}><Radio.Group className="sec-pick" optionType="button" options={[{ value: 'approved', label: 'Approved' }, { value: 'partial', label: 'Partly' }, { value: 'denied', label: 'Denied' }, { value: 'submitted', label: 'Waiting' }]} /></Form.Item>
        {status === 'submitted' ? <Form.Item name="requested_on" label="Asked for on"><DateInput what="Asked for on" /></Form.Item> : <Form.Item name="decision_on" label="Decided on" rules={[{ required: true, message: 'Enter the date of the plan’s decision.' }]}><DateInput what="Decided on" /></Form.Item>}
        {given && <Form.Item name="evidence_source" label="Where you saw the decision" rules={[{ required: true, message: 'Choose where the decision was seen.' }]}><Select placeholder="Portal, letter or phone" options={evidence.map((o) => ({ value: o.value, label: o.label }))} /></Form.Item>}
        {(status === 'denied' || status === 'partial') && <Form.Item name="denial_reason" label="Why not approved"><Input /></Form.Item>}
        <Form.Item name="plan_reference" label="Number"><Input autoComplete="off" spellCheck={false} /></Form.Item>
        <div className="am-pair">
          <Form.Item name="start_date" label="From"><DateInput what="From" /></Form.Item>
          <Form.Item name="end_date" label="Until"><DateInput what="Until" /></Form.Item>
        </div>
        <div className="am-pair">
          <Form.Item name="units_authorized" label="How many"><InputNumber min={0} className="ss-full" /></Form.Item>
          <Form.Item name="unit_type" label="Counted in"><Input placeholder="Units, visits or trips" /></Form.Item>
        </div>
      </Form>
      <Ways items={[{ key: 'all', label: 'All fields', run: onAllFields }]} />
    </Drawer>
  );
}
