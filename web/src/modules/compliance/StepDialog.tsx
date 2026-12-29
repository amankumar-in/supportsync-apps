// The dialog of one step: the server says what the step asks for. A few short answers are a dialog; a letter or a long
// review is a side panel, as everywhere else in the product.
import { WriteWithAi, type Place } from '../ai/WriteWithAi';
import { Alert, App, Button, Checkbox, Drawer, Form, Modal, Select } from 'antd';
import { useState } from 'react';
import { ApiError } from '../../lib/api';
import { useMeta } from '../../lib/meta';
import { FieldInput } from '../../platform/FieldInput';
import { MergeEditor } from '../documents/merge/MergeEditor';
import { ListInput } from '../../platform/ListInput';
import { Choose, searchBox } from '../../ui/Choose';
import { FileField, type ProofFile } from '../planforms/ProofFields';
import type { Ask } from './types';

export interface Dialog { label: string; /** The button, when it says something else than the title; it may follow the answers. */ ok?: string | ((values: Record<string, unknown>) => string); asks: Ask[]; warning?: string | null; intro?: string | null; danger?: boolean; /** The item a file is uploaded to. */ record?: { object: string; id: string }; run: (values: Record<string, unknown>) => Promise<void> }

/** A letter is written as it will look, not as plain text with marks in it. */
const isLetter = (a: Ask) => a.type === 'textarea' && (a.rows ?? 0) >= 10;
/** Where the AI has nothing to write: letters have their own wording, an address is a fact. */
const noAi = (a: Ask) => isLetter(a) || /deliver_to|address/.test(a.key);
/** Answers of a short list whose words fit beside each other stand as buttons; a longer list opens. */
const asButtons = (options: Array<{ label: string }>) => options.length > 0 && options.length <= 4 && options.reduce((n, o) => n + o.label.length + 4, 0) <= 42;
function AskInput({ ask, record, ...p }: { ask: Ask; record?: Dialog['record']; id?: string; value?: unknown; onChange?: (v: unknown) => void }) {
  const { picklist, object } = useMeta();
  if (isLetter(ask)) return <MergeEditor id={p.id} label={ask.label} value={(p.value as string | undefined) ?? ''} onChange={(v) => p.onChange?.(v)} groups={[]} />;
  if (ask.listOf) return <ListInput id={p.id} listOf={ask.listOf} value={p.value as string[] | null} onChange={(v) => p.onChange?.(v)} placeholder={`Search ${object(ask.listOf)?.plural.toLowerCase() ?? 'staff'}`} />;
  if (ask.file) return record ? <FileField object={record.object} record={record.id} value={p.value as ProofFile | undefined} onChange={(f) => p.onChange?.(f)} /> : null;
  const listed = ask.type === 'picklist' ? (picklist(ask.picklist!)?.options ?? []).filter((o) => o.active !== false && (!ask.choices || ask.choices.includes(o.value))).map((o) => ({ value: o.value, label: o.label })) : null;
  const options = ask.options ?? listed; if (!options) return <FieldInput {...(p as object)} field={ask} />;
  if (ask.ticks) return <Checkbox.Group className="cp-ticks" options={options} value={(p.value as string[] | undefined) ?? []} onChange={(v) => p.onChange?.(v)} />;
  if (ask.type === 'multipicklist') return <Select id={p.id} mode="multiple" className="ss-full" placeholder="Search" showSearch={{ optionFilterProp: 'label' }} options={options} value={(p.value as string[] | undefined) ?? []} onChange={(v) => p.onChange?.(v)} notFoundContent="Nothing to choose" />;
  if (asButtons(options)) return <Choose id={p.id} label={ask.label} options={options} value={p.value as string | undefined} onChange={p.onChange} />;
  return <Select id={p.id} className="ss-full" placeholder="Select" allowClear={!ask.required} showSearch={searchBox(options.length)} options={options} value={(p.value as string | undefined) ?? undefined} onChange={(v) => p.onChange?.(v ?? null)} notFoundContent="Nothing to choose" />;
}

export function StepDialog({ step, onClose, ai }: { step: Dialog; onClose: () => void; /** “Write with AI” on long answers, for areas where that is right. */ ai?: { place: Place; recordId?: string } }) {
  const { modal } = App.useApp();
  const [form] = Form.useForm();
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const values = (Form.useWatch([], form) ?? {}) as Record<string, unknown>;
  const shown = step.asks.filter((a) => (!a.visibleWhen || a.visibleWhen.in.includes(values[a.visibleWhen.field])) && (!a.drafts || values[a.drafts.by]));
  const long = step.asks.length > 4 || (step.intro?.length ?? 0) > 400 || step.asks.some(isLetter);

  const finish = async (v: Record<string, unknown>) => {
    setBusy(true); setProblem(null);
    try { await step.run(Object.fromEntries(Object.entries(v).map(([k, x]) => [k, step.asks.find((a) => a.key === k)?.file ? (x as ProofFile | undefined)?.id ?? null : x]))); onClose(); }
    catch (e) { setProblem(e instanceof ApiError ? e.message : 'Could not save. Try again.'); } finally { setBusy(false); }
  };
  const close = () => (dirty ? modal.confirm({ title: 'Discard changes?', okText: 'Discard', okButtonProps: { danger: true }, cancelText: 'Keep editing', onOk: onClose }) : onClose());

  /** A letter starts from the text for the answer just given, unless somebody already changed it. */
  const draft = (changed: Record<string, unknown>) => { for (const a of step.asks) if (a.drafts && a.drafts.by in changed) {
    const written = String(form.getFieldValue(a.key) ?? ''); const next = a.drafts.text[String(changed[a.drafts.by])]; if (next !== undefined && (!written.trim() || Object.values(a.drafts.text).includes(written))) form.setFieldValue(a.key, next);
  } };
  /** A confirmation counts only with Yes, and says so before a password is asked for. */
  const yes = (a: Ask) => (a.type === 'boolean' && a.required ? [{ validator: (_: unknown, v: unknown) => (v === false ? Promise.reject(new Error('Choose Yes to continue.')) : Promise.resolve()) }] : []);
  const ok = (typeof step.ok === 'function' ? step.ok(values) : step.ok) ?? step.label;
  const body = (
    <Form form={form} layout="vertical" requiredMark="optional" initialValues={Object.fromEntries(step.asks.filter((a) => a.initial !== undefined && a.initial !== null).map((a) => [a.key, a.initial]))}
      onValuesChange={(v) => { setDirty(true); draft(v as Record<string, unknown>); }} onFinish={(v) => void finish(v as Record<string, unknown>)}>
      {problem && <Alert type="error" showIcon title={problem} className="ss-gap-bottom" />}
      {step.intro && <div className="cp-intro">{step.intro}</div>}
      {step.warning && <Alert type="warning" showIcon title={step.warning} className="ss-gap-bottom" />}
      {shown.map((a) => (ai && a.type === 'textarea' && !a.options && !a.choices && !noAi(a) ? (
        <WriteWithAi key={a.key} {...ai} field={a.key} name={a.label} value={String(values[a.key] ?? '')} onChange={(v) => { form.setFieldValue(a.key, v); setDirty(true); }} label={<label htmlFor={a.key} className="cp-label l-strong">{a.label}{a.required ? '' : <span className="ant-form-item-optional"> (optional)</span>}</label>}
          around={() => Object.fromEntries(shown.filter((x) => x.key !== a.key && x.type === 'textarea' && values[x.key]).map((x) => [x.label, String(values[x.key])]))}>
          <Form.Item name={a.key} extra={a.help} rules={[{ required: a.required, message: `${a.label} is required.` }]}><FieldInput field={a} /></Form.Item>
        </WriteWithAi>) : (
        <Form.Item key={a.key} name={a.key} label={a.label} extra={a.help} dependencies={a.either ? [a.either] : undefined}
          rules={[{ required: a.required || (Boolean(a.either) && !values[a.either!]), message: a.either ? 'One of these two is required.' : `${a.label} is required.` }, ...yes(a)]}><AskInput ask={a} record={step.record} /></Form.Item>)
      ))}
    </Form>
  );
  const save = { type: 'primary' as const, danger: step.danger, loading: busy, onClick: () => form.submit() };
  return long ? (
    <Drawer open title={step.label} size={640} onClose={close} className="ss-form-drawer" footer={<div className="ss-drawer-footer"><Button onClick={close}>Cancel</Button><Button {...save}>{ok}</Button></div>}>{body}</Drawer>
  ) : (
    <Modal open width={480} title={step.label} onCancel={close} cancelText="Cancel" okText={ok} okButtonProps={{ danger: step.danger, loading: busy }} onOk={() => form.submit()}>{body}</Modal>
  );
}
