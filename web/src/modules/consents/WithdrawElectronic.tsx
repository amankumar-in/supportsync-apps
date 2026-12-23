// A member told staff they want paper instead of signing on a screen (FORM-186): who said it, how and when.
import { App, Form, Input, Modal } from 'antd';
import { useState } from 'react';
import { ApiError } from '../../lib/api';
import { agencyToday } from '../../lib/format';
import { DateInput } from '../../platform/FieldInput';
import { Choose } from '../../ui/Choose';
import { Notice } from '../../ui/Page';
import { act } from '../cards/data';
import { errorText, useRefreshClinical } from '../clinical/api';

interface Values { given_by: string; how: 'in_person' | 'phone' | 'writing'; on: string; note?: string }
export function WithdrawElectronic({ memberId, name, onClose }: { memberId: string; name: string; onClose: () => void }) {
  const { message } = App.useApp();
  const refresh = useRefreshClinical();
  const [form] = Form.useForm<Values>();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const save = async () => {
    const v = await form.validateFields().catch(() => null);
    if (!v) return;
    setBusy(true); setProblem(null);
    try { await act('record_electronic_withdrawal', { member_id: memberId, ...v, note: v.note || null }); refresh(); message.success('Withdrawal recorded'); onClose(); }
    catch (e) { if (e instanceof ApiError && e.fields.length) form.setFields(e.fields.map((f) => ({ name: f.path as keyof Values, errors: [f.message] }))); setProblem(errorText(e)); setBusy(false); }
  };
  return (
    <Modal open title="Record electronic consent withdrawal" okText="Record withdrawal" okButtonProps={{ danger: true, loading: busy }} onOk={() => void save()} onCancel={onClose} destroyOnHidden>
      <p>Documents still waiting and later ones go on paper. What is already signed stays signed.</p>
      <Notice of={[problem && { tone: 'bad', title: problem }]} />
      <Form form={form} layout="vertical" initialValues={{ given_by: name, on: agencyToday() }}>
        <Form.Item label="Given by" name="given_by" rules={[{ required: true, message: 'Given by is required.' }]}><Input maxLength={160} /></Form.Item>
        <Form.Item label="How" name="how" rules={[{ required: true, message: 'How is required.' }]}><Choose label="How" options={[{ value: 'in_person', label: 'In person' }, { value: 'phone', label: 'By phone' }, { value: 'writing', label: 'In writing' }]} /></Form.Item>
        <Form.Item label="Date" name="on" rules={[{ required: true, message: 'Date is required.' }]}><DateInput /></Form.Item>
        <Form.Item label="Note" name="note"><Input.TextArea maxLength={1000} autoSize={{ minRows: 2 }} /></Form.Item>
      </Form>
    </Modal>
  );
}
