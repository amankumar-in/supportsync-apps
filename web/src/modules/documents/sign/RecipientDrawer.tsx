// One recipient of a request being prepared: their role, order, language, what they see and what they must add.
import { Button, Checkbox, Drawer, Form, Input, InputNumber, Select } from 'antd';
import { Choose } from '../../../ui/Choose';
import { answersFor, nameOf, type Box } from './FieldPanel';
import { identityOptions, ROLE_LABEL, type RequestDetail, type Role, type SignerInput } from './types';

export interface Recipient extends SignerInput { local: string; role: Role }

export function RecipientDrawer({ value, detail, identity, ordered, asks, onClose, onSave }: { /** Signing goes in order: only then can somebody wait or depend on an answer. */ ordered: boolean; /** The boxes other people fill in. */ asks: Box[]; value: Recipient; detail: RequestDetail; identity: string; onClose: () => void; onSave: (next: Recipient) => void }) {
  const [form] = Form.useForm<Recipient & { wanted?: string[]; when_field?: string; when_value?: string }>();
  const role = Form.useWatch('role', form) ?? value.role;
  const person = value.kind !== 'staff';
  const check = Form.useWatch('identity', form) ?? value.identity; const position = Form.useWatch('position', form) ?? value.position ?? 1;
  const whenField = Form.useWatch('when_field', form) ?? value.only_when?.field; const whenBox = asks.find((b) => b.name === whenField); const answers = answersFor(whenBox);
  const later = ordered && position > 1 && role !== 'copy' && role !== 'editor';
  const parts = detail.request.parts ?? [];
  const submit = async () => {
    const values = await form.validateFields().catch(() => null);
    if (!values) return;
    const { wanted, when_field, when_value, ...rest } = values;
    onSave({ ...value, ...rest, wait_days: later ? rest.wait_days || null : null, only_when: later && when_field && when_value ? { field: when_field, value: when_value } : null, access_code: rest.identity === 'access_code' ? rest.access_code?.trim() || null : null, sees: rest.sees?.length && rest.sees.length < parts.length ? rest.sees : null, wants: (wanted ?? []).map((label) => value.wants?.find((w) => w.label === label) ?? { label, required: true }) });
  };
  return (
    <Drawer open title={value.name || 'New recipient'} size={640} onClose={onClose} className="ss-form-drawer" footer={<div className="sg-foot l-flex l-g8 l-end"><Button onClick={onClose}>Cancel</Button><Button type="primary" onClick={() => void submit()}>Save recipient</Button></div>}>
      <Form form={form} layout="vertical" initialValues={{ ...value, position: value.position ?? 1, language: value.language ?? 'en', sees: value.sees ?? parts.map((_, i) => i), wanted: (value.wants ?? []).map((w) => w.label), when_field: value.only_when?.field, when_value: value.only_when?.value }}>
        <Form.Item label="Role" name="role" extra={role === 'editor' ? 'Checks the document, recipients and fields before anyone signs, then sends it on.' : undefined}><Choose options={(Object.keys(ROLE_LABEL) as Role[]).filter((r) => !(r === 'witness' && value.kind === 'member') && !(r === 'in_person' && !person) && !(r === 'editor' && person)).map((r) => ({ value: r, label: ROLE_LABEL[r] }))} /></Form.Item>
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
        {later && (
          <div className="sg-two">
            <Form.Item label="Wait" name="wait_days" extra="Days between their turn and their invitation."><InputNumber className="ss-full" min={1} max={90} precision={0} placeholder="No wait" /></Form.Item>
            {asks.length > 0 && <Form.Item label="Needed only when" name="when_field"><Select allowClear placeholder="Always needed" onChange={(v: string | undefined) => form.setFieldValue('when_value', v ? answersFor(asks.find((b) => b.name === v))?.[0]?.value ?? '' : undefined)} options={asks.map((b) => ({ value: b.name, label: nameOf(b) }))} /></Form.Item>}
          </div>
        )}
        {later && whenField && <Form.Item label={`${whenBox ? nameOf(whenBox) : 'The answer'} is`} name="when_value" rules={[{ required: true, message: 'Answer is required.' }]}>{answers ? <Select options={answers} /> : <Input maxLength={200} />}</Form.Item>}
        {person && role !== 'in_person' && role !== 'copy' && <Form.Item label="Identity check" name="identity"><Select allowClear placeholder={`Same as the request (${identity})`} options={identityOptions(detail.ways, value.kind)} /></Form.Item>}
        {person && role !== 'in_person' && role !== 'copy' && check === 'access_code' && <Form.Item label="Access code" name="access_code" extra="Tell them this code yourself. It is not sent with the link and can’t be shown again." rules={[{ required: !value.has_access_code, message: 'Access code is required.' }, { pattern: /^[A-Za-z0-9 -]{6,24}$/, message: 'Use 6 to 20 letters or numbers.' }]}><Input autoComplete="off" maxLength={24} placeholder={value.has_access_code ? 'Saved. Type a new one to change it.' : undefined} /></Form.Item>}
        {role !== 'copy' && <Form.Item label="Message" name="message" extra="Shown on their signing page. No health information."><Input.TextArea maxLength={2000} autoSize={{ minRows: 2, maxRows: 5 }} /></Form.Item>}
        {parts.length > 1 && <Form.Item label="Documents they see" name="sees" rules={[{ validator: (_, v: number[]) => (v?.length ? Promise.resolve() : Promise.reject(new Error('Choose at least one document.'))) }]}><Checkbox.Group className="l-grid l-g8" options={parts.map((p, i) => ({ value: i, label: p.name }))} /></Form.Item>}
        {person && role !== 'copy' && <Form.Item label="Required attachments" name="wanted" extra="Type a name and press Enter."><Select mode="tags" open={false} suffix={null} maxCount={5} /></Form.Item>}
      </Form>
    </Drawer>
  );
}
