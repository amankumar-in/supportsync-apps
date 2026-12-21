// Opening a sensitive file needs a stated reason, which the server keeps with the access record.
import { Form, Input, Modal } from 'antd';
import { useCallback, useRef, useState, type ReactNode } from 'react';

/** Returns an `ask` function that shows the reason dialog and resolves with the reason, or null if cancelled. */
export function useReasonPrompt(): [(what: string) => Promise<string | null>, ReactNode] {
  const [open, setOpen] = useState<string | null>(null);
  const [form] = Form.useForm<{ reason: string }>();
  const resolver = useRef<((value: string | null) => void) | null>(null);
  const ask = useCallback((what: string) => new Promise<string | null>((resolve) => { resolver.current = resolve; form.resetFields(); setOpen(what); }), [form]);
  const finish = (value: string | null) => { resolver.current?.(value); resolver.current = null; setOpen(null); };
  const node = (
    <Modal open={open !== null} title="Why are you opening this?" okText="Open" onCancel={() => finish(null)} onOk={() => form.submit()} destroyOnHidden>
      <p>{open} is marked sensitive. Your reason is recorded with your name and the time, and people who review access can see it.</p>
      <Form form={form} layout="vertical" onFinish={(v) => finish(v.reason.trim())}>
        <Form.Item name="reason" label="Reason" rules={[{ required: true, whitespace: true, message: 'Say why you need to open it.' }]}>
          <Input.TextArea autoSize={{ minRows: 2, maxRows: 4 }} maxLength={300} placeholder="For example: preparing the care plan review with the member" autoFocus />
        </Form.Item>
      </Form>
    </Modal>
  );
  return [ask, node];
}
