// Asking a member for a document. It goes to the member website when the member uses it; a private upload link by text or email does the
// same for everybody else. The precedent is SimplePractice's document request.
import { App, Button, Form, Input, Modal, Radio } from 'antd';
import { useState } from 'react';
import { DateInput } from '../../../platform/FieldInput';
import { act, errorText } from '../api';
import { useRefreshDocuments } from './data';

const USUAL = ['Send a photo of your ID', 'Send a photo of your insurance card', 'Send proof of income', 'Send proof of address'];
interface Values { title: string; detail?: string; due_on?: string; send_link: 'none' | 'sms' | 'email' | 'show' }
interface Answer { sent: boolean; problem: string | null; path: string | null }

export function AskMember({ member, wanted, onClose }: { member: string; wanted?: string; onClose: () => void }) {
  const { message } = App.useApp();
  const refresh = useRefreshDocuments();
  const [form] = Form.useForm<Values>();
  const title = Form.useWatch('title', form);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [done, setDone] = useState<Answer | null>(null);
  const send = async (v: Values) => {
    setBusy(true); setProblem(null);
    try {
      const answer = await act<Answer>('request_member_document', { member_id: member, title: v.title.trim(), detail: v.detail?.trim() || null, due_on: v.due_on || null, send_link: v.send_link });
      await refresh();
      if (answer.path) { setDone(answer); return; }
      void message.success('Document requested'); onClose();
    } catch (error) { setProblem(errorText(error)); }
    finally { setBusy(false); }
  };
  const link = done?.path ? `${window.location.origin}${done.path}` : '';
  if (done) {
    return (
      <Modal open title="Document requested" onCancel={onClose} footer={[<Button key="x" onClick={onClose}>Close</Button>, <Button key="c" type="primary" onClick={() => void navigator.clipboard.writeText(link).then(() => message.success('Link copied'))}>Copy link</Button>]}>
        {done.problem && <p role="alert">The message was not sent. {done.problem}</p>}
        <p>Give the member this link. It works for 14 days and is not shown again.</p>
        <Input readOnly value={link} aria-label="Upload link" onFocus={(e) => e.target.select()} />
      </Modal>
    );
  }
  return (
    <Modal open title="Request a document" okText="Send request" confirmLoading={busy} onOk={() => form.submit()} onCancel={onClose} destroyOnHidden>
      {problem && <p className="dx-problem" role="alert">{problem}</p>}
      <Form form={form} layout="vertical" initialValues={{ title: wanted ? `Send ${wanted}` : undefined, send_link: 'none' }} onFinish={(v) => void send(v)}>
        <Form.Item name="title" label="Document" rules={[{ required: true, whitespace: true, message: 'Document is required.' }]} extra={!wanted && !title ? <span className="dx-usual">{USUAL.map((u) => <Button key={u} size="small" onClick={() => form.setFieldValue('title', u)}>{u.replace(/^Send (a )?/, '').replace(/^./, (c) => c.toUpperCase())}</Button>)}</span> : undefined}><Input maxLength={160} placeholder="Send a photo of your ID" /></Form.Item>
        <Form.Item name="detail" label="Note for the member"><Input.TextArea autoSize={{ minRows: 2, maxRows: 6 }} maxLength={2000} /></Form.Item>
        <Form.Item name="due_on" label="Due date"><DateInput /></Form.Item>
        <Form.Item name="send_link" label="How the member sends it"><Radio.Group className="l-grid l-g8" options={[{ value: 'none', label: 'Member website' }, { value: 'sms', label: 'Upload link by text' }, { value: 'email', label: 'Upload link by email' }, { value: 'show', label: 'Upload link I give them' }]} /></Form.Item>
      </Form>
    </Modal>
  );
}
