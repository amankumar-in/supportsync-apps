// The dialog of one step: the server says what the step asks for. A few short answers are a dialog; a letter or a long
// review is a drawer, as everywhere else in the product.
import { WriteWithAi, type Place } from '../ai/WriteWithAi';
import { Alert, App, Button, Drawer, Form, Modal, Select, Space } from 'antd';
import { useState } from 'react';
import { ApiError } from '../../lib/api';
import { useMeta } from '../../lib/meta';
import { FieldInput } from '../../platform/FieldInput';
import type { Ask } from './types';

export interface Dialog { label: string; asks: Ask[]; warning?: string | null; danger?: boolean; run: (values: Record<string, unknown>) => Promise<void> }

export function StepDialog({ step, onClose, ai }: { step: Dialog; onClose: () => void; /** “Write with AI” on long answers, for areas where that is right. */ ai?: { place: Place; recordId?: string } }) {
  const { modal } = App.useApp(); const { picklist } = useMeta();
  const [form] = Form.useForm();
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const values = (Form.useWatch([], form) ?? {}) as Record<string, unknown>;
  const shown = step.asks.filter((a) => !a.visibleWhen || a.visibleWhen.in.includes(values[a.visibleWhen.field]));
  const long = step.asks.length > 4 || step.asks.some((a) => (a.rows ?? 0) > 5);

  const finish = async (v: Record<string, unknown>) => {
    setBusy(true); setProblem(null);
    try { await step.run(v); onClose(); } catch (e) { setProblem(e instanceof ApiError ? e.message : 'Could not save. Please try again.'); } finally { setBusy(false); }
  };
  const close = () => (dirty ? modal.confirm({ title: 'Discard changes?', okText: 'Discard', okButtonProps: { danger: true }, cancelText: 'Keep editing', onOk: onClose }) : onClose());

  const body = (
    <Form form={form} layout="vertical" requiredMark="optional" initialValues={Object.fromEntries(step.asks.filter((a) => a.initial !== undefined && a.initial !== null).map((a) => [a.key, a.initial]))}
      onValuesChange={() => setDirty(true)} onFinish={(v) => void finish(v as Record<string, unknown>)}>
      {problem && <Alert type="error" showIcon title={problem} className="ss-gap-bottom" />}
      {step.warning && <Alert type="warning" showIcon title={step.warning} className="ss-gap-bottom" />}
      {shown.map((a) => (ai && a.type === 'textarea' && !a.options && !a.choices ? (
        <WriteWithAi key={a.key} {...ai} field={a.key} name={a.label} value={String(values[a.key] ?? '')} onChange={(v) => { form.setFieldValue(a.key, v); setDirty(true); }} label={<label htmlFor={a.key}>{a.label}{a.required ? '' : <span className="ant-form-item-optional"> (optional)</span>}</label>}
          around={() => Object.fromEntries(shown.filter((x) => x.key !== a.key && x.type === 'textarea' && values[x.key]).map((x) => [x.label, String(values[x.key])]))}>
          <Form.Item name={a.key} extra={a.help} className={(a.rows ?? 0) > 5 ? 'cp-letter' : undefined} rules={[{ required: a.required, message: `${a.label} is required.` }]}><FieldInput field={a} /></Form.Item>
        </WriteWithAi>) : (
        <Form.Item key={a.key} name={a.key} label={a.label} extra={a.help} className={(a.rows ?? 0) > 5 ? 'cp-letter' : undefined}
          rules={[{ required: a.required, message: `${a.label} is required.` }]}>
          {a.options || a.choices ? <Select options={a.options ?? (picklist(a.picklist!)?.options ?? []).filter((o) => a.choices!.includes(o.value)).map((o) => ({ value: o.value, label: o.label }))} /> : <FieldInput field={a} />}
        </Form.Item>)
      ))}
    </Form>
  );
  const save = { type: 'primary' as const, danger: step.danger, loading: busy, onClick: () => form.submit() };
  return long ? (
    <Drawer open title={step.label} size={640} onClose={close} className="ss-form-drawer" footer={<Space className="cp-foot"><Button onClick={close}>Cancel</Button><Button {...save}>{step.label}</Button></Space>}>{body}</Drawer>
  ) : (
    <Modal open title={step.label} onCancel={close} okText={step.label} okButtonProps={{ danger: step.danger, loading: busy }} onOk={() => form.submit()}>{body}</Modal>
  );
}
