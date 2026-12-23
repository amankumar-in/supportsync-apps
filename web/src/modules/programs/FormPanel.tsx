// A side panel with one form: it asks before typed words are lost, and a refused save stays open with the reason.
import { useQueryClient } from '@tanstack/react-query';
import { Alert, App, Button, Drawer, Form } from 'antd';
import { useState, type ReactNode } from 'react';

export type Values = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
export function FormPanel({ title, ok, done, onClose, run, initial, readOnly, left, below, children }: { title: string; ok: string; done: string; onClose: () => void; run: (v: Values) => Promise<unknown>; initial: Values; readOnly?: boolean; left?: ReactNode; /** Under the form: what was, never part of the form. */ below?: ReactNode; children: ReactNode }) {
  const [form] = Form.useForm(); const { message, modal } = App.useApp(); const client = useQueryClient(); const [busy, setBusy] = useState(false); const [dirty, setDirty] = useState(false); const [problem, setProblem] = useState<string | null>(null);
  const close = () => (dirty ? modal.confirm({ title: 'Discard changes?', content: 'What you typed is not saved.', okText: 'Discard', cancelText: 'Keep editing', onOk: onClose }) : onClose());
  const save = async () => {
    const v = await form.validateFields().catch(() => null); if (!v) return; setBusy(true); setProblem(null);
    try { await run(v); await client.invalidateQueries(); void message.success(done); onClose(); } catch (e) { setProblem(e instanceof Error ? e.message : 'This could not be saved. Try again.'); setBusy(false); }
  };
  return (
    <Drawer open title={title} size={640} className="ss-form-drawer" onClose={close} footer={readOnly ? undefined : <div className="pr-foot"><span>{left}</span><Button onClick={close}>Cancel</Button><Button type="primary" loading={busy} onClick={() => void save()}>{ok}</Button></div>}>
      <Form form={form} layout="vertical" requiredMark={false} scrollToFirstError disabled={readOnly} initialValues={initial} onValuesChange={() => setDirty(true)}>{children}</Form>
      {problem && <Alert type="error" showIcon title={problem} />}
      {below}
    </Drawer>
  );
}
export const need = (label: string) => [{ required: true, message: `${label} is required.` }];
