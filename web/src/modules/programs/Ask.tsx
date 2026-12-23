// A short question in a dialog: one to four fields, one solid button that names the action. A refused save stays open with the reason, and typed words are not lost by accident.
import { useQueryClient } from '@tanstack/react-query';
import { Alert, App, Form, Modal } from 'antd';
import { useState, type ReactNode } from 'react';
import type { Values } from './FormPanel';

export function Ask({ title, ok, done, onClose, run, children, initial, wide, danger }: { title: string; ok: string; done: string; onClose: () => void; run: (v: Values) => Promise<unknown>; children: ReactNode; initial?: Values; wide?: boolean; danger?: boolean }) {
  const [form] = Form.useForm(); const { message, modal } = App.useApp(); const client = useQueryClient(); const [busy, setBusy] = useState(false); const [dirty, setDirty] = useState(false); const [problem, setProblem] = useState<string | null>(null);
  const close = () => (busy ? undefined : dirty ? modal.confirm({ title: 'Discard changes?', content: 'What you typed is not saved.', okText: 'Discard', cancelText: 'Keep editing', onOk: onClose }) : onClose());
  const save = async () => {
    const v = await form.validateFields().catch(() => null); if (!v) return; setBusy(true); setProblem(null);
    try { await run(v); await client.invalidateQueries(); void message.success(done); onClose(); } catch (e) { setProblem(e instanceof Error ? e.message : 'This could not be saved. Try again.'); setBusy(false); }
  };
  return <Modal open title={title} width={wide ? 640 : 480} destroyOnHidden onCancel={close} okText={ok} okButtonProps={{ loading: busy, danger }} onOk={() => void save()}><Form form={form} layout="vertical" requiredMark={false} initialValues={initial} onValuesChange={() => setDirty(true)}>{children}</Form>{problem && <Alert type="error" showIcon title={problem} />}</Modal>;
}
