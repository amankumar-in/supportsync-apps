// Building blocks of the marketing screens: the page frame with its tabs, status and channel tags,
// the form dialog driven by the record type, the dialog that asks for details, and library images.
import { useQuery } from '@tanstack/react-query';
import { Alert, App, Checkbox, Col, Form, Input, Modal, Row, Select, Skeleton, Tabs, Tag, Typography } from 'antd';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { ApiError } from '../../../lib/api';
import { agencyToday } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { useSaveRecord } from '../../../lib/records';
import type { FieldDef, RecordRow } from '../../../lib/types';
import { FieldInput } from '../../../platform/FieldInput';
import { errorText } from '../../billing/shared';
import { fetchAssetImage, mkt, useMarketingAccess } from './data';

export { errorText };
export { Loaded, LoadError, NoAccess, NothingHere, FilterFold, usePhone, count } from '../../billing/shared';

/** Page frame of every marketing screen: Posts, Library, Approved facts and Consents are the tabs across the top. */
export function MarketingFrame({ title, actions, children, tag }: { title: ReactNode; actions?: ReactNode; children: ReactNode; tag?: ReactNode }) {
  const access = useMarketingAccess();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const items = [
    ...(access.posts ? [{ key: 'posts', label: 'Posts', path: mkt.home }] : []),
    ...(access.library ? [{ key: 'library', label: 'Library', path: mkt.library }] : []),
    ...(access.facts ? [{ key: 'facts', label: 'Approved facts', path: mkt.facts }] : []),
    ...(access.consents ? [{ key: 'consents', label: 'Consents', path: mkt.consents }] : []),
  ];
  const active = pathname.startsWith(mkt.library) ? 'library' : pathname.startsWith(mkt.facts) ? 'facts' : pathname.startsWith(mkt.consents) ? 'consents' : 'posts';
  return (
    <div className="ss-page wf-mkt-page">
      <Tabs className="wf-mkt-nav" activeKey={active} items={items.map((i) => ({ key: i.key, label: i.label }))} onChange={(key) => navigate(items.find((i) => i.key === key)!.path)} />
      <header className="ss-page-head">
        <div className="wf-mkt-head-text"><Typography.Title level={3} className="ss-page-title">{title} {tag}</Typography.Title></div>
        {actions && <div className="wf-mkt-head-actions">{actions}</div>}
      </header>
      {children}
    </div>
  );
}

/** A dropdown value in the agency's own label and color. */
export function PickTag({ list, value }: { list: string; value: unknown }) {
  const { option } = useMeta();
  if (value === null || value === undefined || value === '') return <span className="ss-empty">—</span>;
  const opt = option(list, value);
  return <Tag color={opt?.color && opt.color !== 'default' ? opt.color : undefined} variant="filled">{opt?.label ?? String(value).replace(/_/g, ' ')}</Tag>;
}
export function usePickLabel() {
  const { option } = useMeta();
  return (list: string, value: unknown) => (value === null || value === undefined || value === '' ? '' : option(list, value)?.label ?? String(value).replace(/_/g, ' '));
}
export function ChannelTags({ channels }: { channels: unknown }) {
  const label = usePickLabel();
  const list = Array.isArray(channels) ? (channels as string[]) : [];
  if (!list.length) return <span className="ss-empty">—</span>;
  return <span className="wf-mkt-tags">{list.map((c) => <Tag key={c} variant="filled">{label('marketing_channel', c)}</Tag>)}</span>;
}

/** Days left to a date: the words and the color band. */
export function dateState(date: unknown, soonDays = 30): { text: string; tone: 'none' | 'ok' | 'soon' | 'past' } {
  if (!date) return { text: 'No date', tone: 'none' };
  const today = agencyToday();
  const day = String(date).slice(0, 10);
  if (day < today) return { text: 'Expired', tone: 'past' };
  const diff = Math.round((Date.parse(`${day}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
  if (diff <= soonDays) return { text: diff === 0 ? 'Expires today' : `${diff} ${diff === 1 ? 'day' : 'days'} left`, tone: 'soon' };
  return { text: 'Current', tone: 'ok' };
}
export function ExpiryTag({ date }: { date: unknown }) {
  const s = dateState(date);
  if (s.tone === 'none') return <span className="ss-empty">—</span>;
  return <Tag color={s.tone === 'past' ? 'red' : s.tone === 'soon' ? 'orange' : undefined} variant="filled">{s.text}</Tag>;
}

/** A library image, read with the person's session and shown at a fixed size. */
export function AssetImage({ id, alt, large }: { id: string; alt: string; large?: boolean }) {
  const query = useQuery({ queryKey: ['marketing', 'image', id], queryFn: () => fetchAssetImage(id), staleTime: 5 * 60_000, retry: false });
  const cls = `wf-mkt-thumb${large ? ' wf-mkt-thumb-large' : ''}`;
  if (query.isLoading) return <Skeleton.Image active className={cls} />;
  if (query.error || !query.data) return <div className={`${cls} wf-mkt-thumb-missing`} role="img" aria-label="Image not available">No image</div>;
  return <img className={cls} src={query.data} alt={alt} />;
}

interface FieldsModalProps {
  object: string; fields: string[]; open: boolean; onClose: () => void; onSaved?: (record: RecordRow) => void; title: string;
  record?: RecordRow | null; defaults?: Record<string, unknown>; intro?: ReactNode; width?: number; saveText?: string;
  /** Inputs that are not record fields, placed after the fields. */
  extra?: ReactNode | ((values: Record<string, unknown>) => ReactNode);
  /** Runs after the record is saved (for example to upload its file). When it throws, the dialog stays open on the saved record. */
  afterSave?: (saved: RecordRow) => Promise<void>;
  /** Stops the save with a message before anything is sent. */
  check?: (values: Record<string, unknown>) => string | null;
  /** Fields that span the full row. */
  wide?: string[];
}
/** One dialog for adding or editing a marketing record. Labels, dropdowns and required marks come from the record type. */
export function FieldsModal({ object, fields: keys, open, onClose, onSaved, title, record, defaults, intro, width = 680, saveText = 'Save', extra, afterSave, check, wide = [] }: FieldsModalProps) {
  const { object: getObject, meta } = useMeta();
  const { message } = App.useApp();
  const def = getObject(object);
  const [form] = Form.useForm();
  const save = useSaveRecord(object);
  const [error, setError] = useState<string | null>(null);
  const [current, setCurrent] = useState<RecordRow | null>(null);
  const [busy, setBusy] = useState(false);
  const fields = useMemo(() => keys.map((k) => def?.fields.find((f) => f.key === k)).filter((f): f is FieldDef => Boolean(f)), [def, keys]);
  const values = Form.useWatch([], form) as Record<string, unknown> | undefined;
  const target = current ?? record ?? null;
  useEffect(() => {
    if (!open) return;
    form.resetFields(); setError(null); setCurrent(null);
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
    const problem = check?.(input);
    if (problem) { setError(problem); return; }
    const payload: Record<string, unknown> = {};
    for (const f of fields) {
      if (!visible(f)) continue;
      const next = input[f.key] === undefined || input[f.key] === '' ? null : input[f.key];
      if (target) { if (JSON.stringify(target[f.key] ?? null) === JSON.stringify(next)) continue; } else if (next === null) continue;
      payload[f.key] = next;
    }
    if (target) payload._version = target.updated_at;
    setError(null); setBusy(true);
    try {
      const saved = target && !Object.keys(payload).filter((k) => k !== '_version').length ? target : await save.mutateAsync({ id: target?.id, values: payload });
      setCurrent(saved);
      if (afterSave) await afterSave(saved);
      message.success(`${def.label} ${record ? 'saved' : 'added'}`);
      onSaved?.(saved);
      onClose();
    } catch (e) {
      if (e instanceof ApiError && e.fields.length) form.setFields(e.fields.filter((f) => fields.some((x) => x.key === f.path)).map((f) => ({ name: f.path, errors: [f.message.replace(/^[^:]+:\s*/, '').replace(/^./, (c) => c.toUpperCase())] })));
      setError(errorText(e));
    } finally { setBusy(false); }
  };
  return (
    <Modal open={open} title={title} okText={saveText} onOk={() => void submit()} onCancel={onClose} confirmLoading={busy || save.isPending} destroyOnHidden width={width} className="wf-mkt-modal">
      {intro && <div className="wf-mkt-intro">{intro}</div>}
      {error && <Alert type="error" showIcon className="ss-gap-bottom" title={error} />}
      <Form form={form} layout="vertical" requiredMark="optional" onFinish={() => void submit()}>
        <Row gutter={16}>
          {fields.filter(visible).map((f) => (
            <Col key={f.key} xs={24} md={f.type === 'textarea' || wide.includes(f.key) ? 24 : 12}>
              {f.type === 'boolean' ? (
                <Form.Item name={f.key} valuePropName="checked"><Checkbox>{f.label}</Checkbox></Form.Item>
              ) : (
                <Form.Item name={f.key} label={f.label} rules={f.required ? [{ required: true, message: `${f.label} is required.` }] : undefined}>
                  <FieldInput field={f} initialLabel={record?._labels?.[f.key]} />
                </Form.Item>
              )}
            </Col>
          ))}
        </Row>
        {typeof extra === 'function' ? extra(values ?? {}) : extra}
      </Form>
    </Modal>
  );
}

export interface ActionField { name: string; label: string; kind: 'text' | 'textarea' | 'url' | 'checkbox' | 'select'; required?: boolean; options?: Array<{ value: string; label: string }>; placeholder?: string }
export interface ActionRequest {
  title: string; okText: string; danger?: boolean; fields: ActionField[]; intro?: ReactNode; body?: ReactNode;
  onSubmit: (values: Record<string, string | boolean>) => Promise<unknown>;
}
/** One dialog for every action that needs details. It shows the server's message and stays open when the server refuses. Pass null to close. */
export function ActionDialog({ request, onClose }: { request: ActionRequest | null; onClose: () => void }) {
  const [form] = Form.useForm<Record<string, string | boolean>>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const close = () => { form.resetFields(); setError(null); onClose(); };
  const submit = async () => {
    if (!request) return;
    let values: Record<string, string | boolean>;
    try { values = await form.validateFields(); } catch { return; }
    setBusy(true); setError(null);
    try { await request.onSubmit(values); close(); }
    catch (e) { setError(errorText(e)); }
    finally { setBusy(false); }
  };
  return (
    <Modal open={Boolean(request)} title={request?.title} okText={request?.okText} okButtonProps={{ danger: request?.danger, loading: busy }} onOk={() => void submit()} onCancel={close} destroyOnHidden>
      {request?.intro && <Typography.Paragraph type="secondary">{request.intro}</Typography.Paragraph>}
      {request?.body}
      {error && <Alert type="error" showIcon className="ss-gap-bottom" title={error} />}
      <Form form={form} layout="vertical" requiredMark="optional">
        {request?.fields.map((f) => (
          <Form.Item key={f.name} name={f.name} label={f.kind === 'checkbox' ? undefined : f.label} valuePropName={f.kind === 'checkbox' ? 'checked' : 'value'}
            rules={f.required ? [{ required: true, whitespace: f.kind !== 'checkbox' && f.kind !== 'select', message: f.kind === 'checkbox' ? `Select “${f.label}” to continue.` : `${f.label} is required.`, ...(f.kind === 'checkbox' ? { validator: (_: unknown, v: unknown) => (v ? Promise.resolve() : Promise.reject(new Error(`Select “${f.label}” to continue.`))) } : {}) }] : undefined}>
            {f.kind === 'checkbox' ? <Checkbox>{f.label}</Checkbox>
              : f.kind === 'select' ? <Select options={f.options} placeholder="Select" />
              : f.kind === 'textarea' ? <Input.TextArea rows={3} maxLength={500} showCount placeholder={f.placeholder} />
              : <Input inputMode={f.kind === 'url' ? 'url' : undefined} placeholder={f.placeholder} maxLength={600} />}
          </Form.Item>
        ))}
      </Form>
    </Modal>
  );
}
