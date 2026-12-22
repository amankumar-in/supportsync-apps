// Small building blocks shared by the funding screens: page frame, status tags, the form dialog and the reason dialog.
import { Alert, App, Col, Form, Input, Modal, Row, Select, Tabs, Typography } from 'antd';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { ApiError } from '../../../lib/api';
import { agencyToday } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { useSaveRecord } from '../../../lib/records';
import type { FieldDef, Filter, RecordRow } from '../../../lib/types';
import { DateInput, FieldInput, LookupInput } from '../../../platform/FieldInput';
import { errorText } from '../../billing/shared';
import { fundingPaths } from './data';

export { errorText };
export { Loaded, LoadError, Money, NoAccess, NothingHere, PickTag, DeadlineTag, deadlineInfo, usePhone, usePickLabel, count, saveCsv, readFileText } from '../../billing/shared';

/** Funding screens: Grants, Possible duplicate funding and Settings are the tabs across the top of the area. */
export function FundingFrame({ title, actions, children, tag }: { title: ReactNode; actions?: ReactNode; children: ReactNode; tag?: ReactNode }) {
  const { can } = useMeta();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const active = pathname.startsWith(fundingPaths.flags) ? 'flags' : pathname.startsWith(fundingPaths.settings) ? 'settings' : 'grants';
  const items = [
    { key: 'grants', label: 'Grants', path: fundingPaths.home },
    ...(can('funding_flag.view') ? [{ key: 'flags', label: 'Duplicate funding', path: fundingPaths.flags }] : []),
    { key: 'settings', label: 'Settings', path: fundingPaths.settings },
  ];
  return (
    <div className="ss-page wf-fund-page">
      <Tabs className="wf-fund-nav" activeKey={active} items={items.map((i) => ({ key: i.key, label: i.label }))} onChange={(key) => navigate(items.find((i) => i.key === key)!.path)} />
      <header className="ss-page-head">
        <div className="wf-fund-head-text"><Typography.Title level={3} className="ss-page-title">{title} {tag}</Typography.Title></div>
        {actions && <div className="wf-fund-head-actions">{actions}</div>}
      </header>
      {children}
    </div>
  );
}

/** Percent of a period that has passed on a given day, 0 to 100. Null when either date is missing. */
export function elapsedPercent(start: unknown, end: unknown, today: string): number | null {
  if (!start || !end) return null;
  const s = Date.parse(`${String(start).slice(0, 10)}T00:00:00Z`);
  const e = Date.parse(`${String(end).slice(0, 10)}T00:00:00Z`);
  const t = Date.parse(`${today}T00:00:00Z`);
  if (!(e > s)) return null;
  return Math.max(0, Math.min(100, Math.round(((t - s) / (e - s)) * 100)));
}
export const pct = (value: number | null | undefined) => (value === null || value === undefined ? '—' : `${Number(value).toLocaleString('en-US', { maximumFractionDigits: 1 })}%`);

interface RecordModalProps {
  object: string; fields: string[]; open: boolean; onClose: () => void; onSaved?: (record: RecordRow) => void;
  record?: RecordRow | null; parent?: { field: string; id: string }; title: string; defaults?: Record<string, unknown>;
  /** Fields shown but not changed when editing (for example the date, which has its own action). */
  lockedOnEdit?: string[];
  /** Limits a lookup field to matching records (for example the budget lines of this grant). */
  lookupFilters?: Record<string, Filter[]>;
}
/** One dialog for adding or editing a funding record. Fields, labels and dropdowns come from the record type. */
export function RecordModal({ object, fields: keys, open, onClose, onSaved, record, parent, title, defaults, lockedOnEdit = [], lookupFilters }: RecordModalProps) {
  const { object: getObject, meta } = useMeta();
  const { message } = App.useApp();
  const def = getObject(object);
  const [form] = Form.useForm();
  const save = useSaveRecord(object);
  const [error, setError] = useState<string | null>(null);
  const fields = useMemo(() => keys.map((k) => def?.fields.find((f) => f.key === k)).filter((f): f is FieldDef => Boolean(f)), [def, keys]);
  const values = Form.useWatch([], form) as Record<string, unknown> | undefined;
  useEffect(() => {
    if (!open) return;
    form.resetFields(); setError(null);
    const initial: Record<string, unknown> = {};
    if (record) for (const f of fields) initial[f.key] = record[f.key] ?? undefined;
    else {
      for (const f of fields) {
        if (f.default === '$today') initial[f.key] = agencyToday();
        else if (f.default === '$me') initial[f.key] = meta.user.id;
        else if (f.default !== undefined && !(typeof f.default === 'string' && f.default.startsWith('$'))) initial[f.key] = f.default;
      }
      Object.assign(initial, defaults);
    }
    form.setFieldsValue(initial);
  }, [open, record, fields, form, meta.user.id, defaults]);
  if (!def) return null;
  const visible = (f: FieldDef) => !f.visibleWhen || f.visibleWhen.in.includes(values?.[f.visibleWhen.field]);
  const submit = async () => {
    let input: Record<string, unknown>;
    try { input = await form.validateFields(); } catch { return; }
    const payload: Record<string, unknown> = {};
    for (const f of fields) {
      if (record && lockedOnEdit.includes(f.key)) continue;
      const next = input[f.key] === undefined || input[f.key] === '' ? null : input[f.key];
      if (record) { if (JSON.stringify(record[f.key] ?? null) === JSON.stringify(next)) continue; } else if (next === null) continue;
      payload[f.key] = next;
    }
    if (!record && parent) payload[parent.field] = parent.id;
    if (record) payload._version = record.updated_at;
    setError(null);
    try {
      const saved = await save.mutateAsync({ id: record?.id, values: payload });
      message.success(`${def.label} ${record ? 'saved' : 'added'}`);
      onSaved?.(saved);
      onClose();
    } catch (e) {
      if (e instanceof ApiError && e.fields.length) form.setFields(e.fields.filter((f) => fields.some((x) => x.key === f.path)).map((f) => ({ name: f.path, errors: [f.message.replace(/^[^:]+:\s*/, '').replace(/^./, (c) => c.toUpperCase())] })));
      setError(errorText(e));
    }
  };
  return (
    <Modal open={open} title={title} okText="Save" onOk={() => void submit()} onCancel={onClose} confirmLoading={save.isPending} destroyOnHidden width={680} className="wf-fund-modal">
      {error && <Alert type="error" showIcon className="ss-gap-bottom" title={error} />}
      <Form form={form} layout="vertical" requiredMark="optional" onFinish={() => void submit()}>
        <Row gutter={16}>
          {fields.filter(visible).map((f) => (
            <Col key={f.key} xs={24} md={f.type === 'textarea' ? 24 : 12}>
              <Form.Item name={f.key} label={f.label} tooltip={f.help} rules={f.required ? [{ required: true, message: `${f.label} is required.` }] : undefined}>
                {lookupFilters?.[f.key]
                  ? <LookupInput object={f.ref!} filters={lookupFilters[f.key]} initialLabel={record?._labels?.[f.key]} disabled={Boolean(record && lockedOnEdit.includes(f.key))} />
                  : <FieldInput field={f} initialLabel={record?._labels?.[f.key]} disabled={Boolean(record && lockedOnEdit.includes(f.key))} />}
              </Form.Item>
            </Col>
          ))}
        </Row>
      </Form>
    </Modal>
  );
}

export interface ActionRequest {
  title: string; okText: string; danger?: boolean; reasonLabel?: string; reasonRequired?: boolean;
  /** Extra inputs shown above the reason. */
  fields?: Array<{ name: string; label: string; kind: 'date' | 'text' | 'textarea' | 'select'; required?: boolean; options?: Array<{ value: string; label: string }>; placeholder?: string }>;
  intro?: ReactNode;
  onSubmit: (values: Record<string, string>) => Promise<unknown>;
}
/** One dialog for every action that asks for details: shows what the server refuses and keeps the dialog open. Pass null to close. */
export function ActionModal({ request, onClose }: { request: ActionRequest | null; onClose: () => void }) {
  const [form] = Form.useForm<Record<string, string>>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const reasonLabel = request?.reasonLabel ?? 'Reason';
  const close = () => { form.resetFields(); setError(null); onClose(); };
  const submit = async () => {
    if (!request) return;
    let values: Awaited<ReturnType<typeof form.validateFields>>;
    try { values = await form.validateFields(); } catch { return; }
    setBusy(true); setError(null);
    try { await request.onSubmit(Object.fromEntries(Object.entries(values).map(([k, v]) => [k, typeof v === 'string' ? v.trim() : v]))); close(); }
    catch (e) { setError(errorText(e)); }
    finally { setBusy(false); }
  };
  return (
    <Modal open={Boolean(request)} title={request?.title} okText={request?.okText} okButtonProps={{ danger: request?.danger, loading: busy }} onOk={() => void submit()} onCancel={close} destroyOnHidden>
      {request?.intro && <Typography.Paragraph>{request.intro}</Typography.Paragraph>}
      {error && <Alert type="error" showIcon className="ss-gap-bottom" title={error} />}
      <Form form={form} layout="vertical" requiredMark="optional">
        {request?.fields?.map((f) => (
          <Form.Item key={f.name} name={f.name} label={f.label} rules={f.required ? [{ required: true, whitespace: true, message: `${f.label} is required.` }] : undefined}>
            {f.kind === 'date' ? <DateInput /> : f.kind === 'select' ? <Select options={f.options} placeholder="Select" /> : f.kind === 'textarea' ? <Input.TextArea rows={3} maxLength={2000} showCount placeholder={f.placeholder} /> : <Input maxLength={500} placeholder={f.placeholder} />}
          </Form.Item>
        ))}
        {request?.reasonLabel !== '' && (
          <Form.Item name="reason" label={reasonLabel} rules={request?.reasonRequired === false ? undefined : [{ required: true, whitespace: true, message: `${reasonLabel} is required.` }]}>
            <Input.TextArea autoFocus={!request?.fields?.length} rows={3} maxLength={500} showCount />
          </Form.Item>
        )}
      </Form>
    </Modal>
  );
}
