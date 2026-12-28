// Asks why, before something is taken away or left out. The reason goes into the audit trail.
import { Button, Form, Input, Modal } from 'antd';
import { Problem } from './bits';
export function ReasonModal({ title, label = 'Reason', act, danger, busy, error, onClose, onSend }: { title: string; label?: string; act: string; danger?: boolean; busy: boolean; error: string | null; onClose: () => void; onSend: (reason: string) => void }) {
  const [form] = Form.useForm<{ reason: string }>();
  return (
    <Modal open title={title} onCancel={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button type="primary" danger={danger} loading={busy} onClick={() => form.submit()}>{act}</Button></>}>
      <Problem error={error} />
      <Form form={form} layout="vertical" requiredMark={false} onFinish={(v) => onSend(v.reason)}><Form.Item name="reason" label={label} rules={[{ required: true, whitespace: true, message: `${label} is required.` }, { min: 3, message: 'Write a few words.' }]}><Input.TextArea autoFocus autoSize={{ minRows: 2, maxRows: 8 }} maxLength={500} /></Form.Item></Form>
    </Modal>
  );
}
