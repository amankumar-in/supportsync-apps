// The dialog every question of the visit screens uses: a title in the words of its button, Cancel, and one solid button that names the action.
// A refusal from the server stays in the dialog, beside the field it is about, and what was typed is kept. Escape asks first when something was typed.
// Precedent: Stripe Dashboard dialogs. Rules: docs/design-rules.md, "Dialogs and panels".
import { Alert, App, Button, Form, Modal, type FormInstance } from 'antd';
import { useState, type ReactNode } from 'react';
import { ApiError } from '../../lib/api';

export const needed = (label: string) => [{ required: true, message: `${label} is required.` }];
export const neededText = (label: string) => [{ required: true, whitespace: true, message: `${label} is required.` }];
export const errorText = (e: unknown, fallback = 'Something went wrong. Try again.') => (e instanceof Error && e.message ? e.message : fallback);

export interface AskProps {
  title: string; /** Without it the dialog only shows something: one button, Close. */ ok?: string; onOk?: (values: Record<string, never>) => Promise<unknown>; onClose: () => void; children?: ReactNode; wide?: boolean; danger?: boolean; okOff?: boolean; third?: ReactNode;
  /** What the fields stand at when it opens. */ start?: Record<string, unknown>; form?: FormInstance;
}
export function Ask({ title, ok, onOk, onClose, children, wide, danger, okOff, third, start, form: given }: AskProps) {
  const [own] = Form.useForm(); const form = given ?? own; const { modal } = App.useApp(); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null);
  const close = () => { if (busy) return; if (!form.isFieldsTouched()) { onClose(); return; } modal.confirm({ title: 'Close without saving?', content: 'What you entered here is not saved.', okText: 'Close without saving', cancelText: 'Go back', onOk: onClose }); };
  const save = async (values: Record<string, never>) => {
    setBusy(true); setProblem(null);
    try { await onOk?.(values); onClose(); }
    catch (e) {
      const known = (e instanceof ApiError ? e.fields ?? [] : []).filter((f) => form.getFieldInstance(f.path) !== undefined);
      if (known.length) form.setFields(known.map((f) => ({ name: f.path, errors: [f.message] }))); else setProblem(errorText(e));
    } finally { setBusy(false); }
  };
  return (
    <Modal open title={title} width={wide ? 640 : 480} onCancel={close} mask={{ closable: true }} footer={<div className="vv-ask-foot">{third}<span /><Button onClick={close}>{ok ? 'Cancel' : 'Close'}</Button>{ok && <Button type="primary" danger={danger} disabled={okOff} loading={busy} onClick={() => form.submit()}>{ok}</Button>}</div>}>
      {problem && <Alert className="ss-gap-bottom" type="error" showIcon title={problem} />}
      <Form form={form} layout="vertical" requiredMark={false} initialValues={start} onFinish={(v) => void save(v as Record<string, never>)}>{children}</Form>
    </Modal>
  );
}
