// One recipient of a request being prepared: their role, order, language, what they see and what they must add.
import { Button, Checkbox, Drawer, Form, Input, InputNumber, Select } from 'antd';
import { Choose } from '../../../ui/Choose';
import { ROLE_LABEL, type RequestDetail, type Role, type SignerInput } from './types';

export interface Recipient extends SignerInput { local: string; role: Role }

export function RecipientDrawer({ value, detail, identity, onClose, onSave }: { value: Recipient; detail: RequestDetail; identity: string; onClose: () => void; onSave: (next: Recipient) => void }) {
  const [form] = Form.useForm<Recipient & { wanted?: string[] }>();
  const role = Form.useWatch('role', form) ?? value.role;
  const person = value.kind !== 'staff';
  const parts = detail.request.parts ?? [];
  const submit = async () => {
    const values = await form.validateFields().catch(() => null);
    if (!values) return;
    const { wanted, ...rest } = values;
    onSave({ ...value, ...rest, sees: rest.sees?.length && rest.sees.length < parts.length ? rest.sees : null, wants: (wanted ?? []).map((label) => value.wants?.find((w) => w.label === label) ?? { label, required: true }) });
  };
  return (
    <Drawer open title={value.name || 'New recipient'} size={640} onClose={onClose} className="ss-form-drawer" footer={<div className="sg-foot"><Button onClick={onClose}>Cancel</Button><Button type="primary" onClick={() => void submit()}>Save recipient</Button></div>}>
      <Form form={form} layout="vertical" initialValues={{ ...value, position: value.position ?? 1, language: value.language ?? 'en', sees: value.sees ?? parts.map((_, i) => i), wanted: (value.wants ?? []).map((w) => w.label) }}>
        <Form.Item label="Role" name="role"><Choose options={(Object.keys(ROLE_LABEL) as Role[]).filter((r) => !(r === 'witness' && value.kind === 'member') && !(r === 'in_person' && !person)).map((r) => ({ value: r, label: ROLE_LABEL[r] }))} /></Form.Item>
        <Form.Item label="Name" name="name" rules={[{ required: true, message: 'Name is required.' }]}><Input disabled={value.kind !== 'outside'} maxLength={160} /></Form.Item>
        {person && (
          <div className="sg-two">
            <Form.Item label="Email" name="email" rules={[{ type: 'email', message: 'Enter a valid email address.' }]}><Input inputMode="email" maxLength={200} /></Form.Item>
            <Form.Item label="Phone" name="phone"><Input inputMode="tel" maxLength={40} /></Form.Item>
          </div>
        )}
        <div className="sg-two">
          <Form.Item label="Order" name="position" extra="Signers with the same number sign at the same time."><InputNumber className="ss-full" min={1} max={20} precision={0} /></Form.Item>
          <Form.Item label="Language" name="language"><Choose options={[{ value: 'en', label: 'English' }, { value: 'es', label: 'Spanish' }]} /></Form.Item>
        </div>
        {person && role !== 'in_person' && role !== 'copy' && <Form.Item label="Identity check" name="identity"><Select allowClear placeholder={`Same as the request (${identity})`} options={[{ value: 'none', label: 'Private link only' }, ...(value.kind === 'member' ? [{ value: 'dob_phone', label: 'Date of birth and last 4 phone digits' }] : []), { value: 'code', label: 'One-time code' }]} /></Form.Item>}
        {role !== 'copy' && <Form.Item label="Message" name="message" extra="Shown on their signing page. No health information."><Input.TextArea maxLength={2000} autoSize={{ minRows: 2, maxRows: 5 }} /></Form.Item>}
        {parts.length > 1 && <Form.Item label="Documents they see" name="sees" rules={[{ validator: (_, v: number[]) => (v?.length ? Promise.resolve() : Promise.reject(new Error('Choose at least one document.'))) }]}><Checkbox.Group className="sg-stack" options={parts.map((p, i) => ({ value: i, label: p.name }))} /></Form.Item>}
        {person && role !== 'copy' && <Form.Item label="Required attachments" name="wanted" extra="Type a name and press Enter."><Select mode="tags" open={false} suffixIcon={null} maxCount={5} /></Form.Item>}
      </Form>
    </Drawer>
  );
}
