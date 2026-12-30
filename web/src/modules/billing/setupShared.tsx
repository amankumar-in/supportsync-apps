// What every page of Billing setup is built from: its head with the way back, a panel with a form, a block of facts with one Edit button,
// and the source that a controlled change needs before a second person approves it.
import { App, Button, Drawer, Form, Input, Space } from 'antd';
import { useId, useState, type ReactNode } from 'react';
import type { FormInstance } from 'antd';
import { DateInput } from '../../platform/FieldInput';
import { formatDate } from '../../lib/format';
import { Facts, Head, Page, Section, Status } from '../../ui/Page';
import { useBillingRefresh } from './data';
import { FormError, paths, placeError, required } from './shared';
import { createRecord, patchRecord, pendingOf, periodOf } from './setupData';
import type { RecordRow } from '../../lib/types';

export function SetupPage({ title, status, about, actions, save, tab, back, children }: { save?: ReactNode; title: ReactNode; status?: ReactNode; about?: ReactNode; actions?: ReactNode; tab?: string; back?: { to: string; label: string }; children: ReactNode }) {
  return <Page cards parts className="bl-setup is-setup"><Head title={title} status={status} about={about} tab={tab} back={back ?? { to: paths.setup, label: 'Billing setup' }} actions={actions} save={save} />{children}</Page>;
}

/** A panel that creates or changes something. It stays open with the words in it when the server refuses, and asks before typed words are lost. */
export function PanelForm<T extends object>({ title, ok, wide, initial, disabled, extra, onSave, onClose, children }: {
  title: ReactNode; ok: string; /** 960 instead of 640. */ wide?: boolean; initial?: Partial<T>; disabled?: boolean; /** A third button, at the left. `again` saves and passes true, for a panel that adds one after the other. */ extra?: ReactNode | ((again: () => void) => ReactNode);
  onSave: (values: T, form: FormInstance<T>, again: boolean) => Promise<unknown>; onClose: () => void; children: ReactNode | ((form: FormInstance<T>) => ReactNode);
}) {
  const own = useId(); const [form] = Form.useForm<T>(); const { modal } = App.useApp(); const [busy, setBusy] = useState(false); const [error, setError] = useState<string | null>(null);
  const close = () => { if (form.isFieldsTouched()) modal.confirm({ title: 'Discard changes?', okText: 'Discard', cancelText: 'Keep editing', onOk: onClose }); else onClose(); };
  const save = async (again = false) => {
    const values = await form.validateFields().catch((e: { errorFields?: Array<{ name: Array<string | number> }> }) => { const first = e.errorFields?.[0]; if (first) form.scrollToField(first.name as never, { behavior: 'smooth', block: 'center' }); return null; });
    if (!values) return; setBusy(true); setError(null);
    try { if ((await onSave(values, form, again)) !== 'stay') onClose(); } catch (e) { setError(placeError(form as FormInstance, e)); } finally { setBusy(false); }
  };
  return (
    <Drawer open size={wide ? 960 : 640} rootClassName="bl-phone-drawer" className="ss-form-drawer" title={title} onClose={close}
      footer={<div className="bl-dialog-foot"><span>{typeof extra === 'function' ? extra(() => void save(true)) : extra}</span><Button onClick={close}>Cancel</Button><Button type="primary" loading={busy} disabled={disabled} onClick={() => void save()}>{ok}</Button></div>}>
      <Form name={own} form={form} layout="vertical" requiredMark="optional" initialValues={initial as Record<string, unknown>} onFinish={() => void save()}>{typeof children === 'function' ? children(form) : children}<button type="submit" hidden /></Form>
      <FormError>{error}</FormError>
    </Drawer>
  );
}

/** Saves a setup record. One under change control waits for a second person, and the person is told so. */
export function useSetupSave() {
  const { message } = App.useApp(); const refresh = useBillingRefresh();
  return async (object: string, id: string | null, values: Record<string, unknown>, said: string): Promise<{ saved: RecordRow; waits: boolean }> => {
    const saved = id ? await patchRecord(object, id, values) : await createRecord(object, values); const pending = pendingOf(saved);
    refresh(); if (pending) message.info(pending, 8); else message.success(said); return { saved, waits: Boolean(pending) };
  };
}

/** Where the change comes from, asked with every change that a second person approves. */
export const SourceField = ({ label = 'Source document and page', name = '_source' }: { label?: string; name?: string }) => <Form.Item name={name} label={label} rules={[required(label)]}><Input maxLength={300} placeholder="Amendment 3, section 4.2, page 6" /></Form.Item>;
export const ChangeSource = () => <div className="bl-change-source"><h3>Source for this change</h3><SourceField /><Form.Item name="_effective_date" label="Effective from" extra="If blank, starts today."><DateInput /></Form.Item></div>;

/** Facts under a heading, with one Edit button for all of them. */
export function EditableFacts({ title, items, status, onEdit, editLabel = 'Edit', children }: { title: string; items: Array<[ReactNode, ReactNode] | null | false | undefined | ''>; status?: ReactNode; onEdit?: (() => void) | false; editLabel?: string; children?: ReactNode }) {
  return <Section title={title} extra={<Space size={8}>{status}{onEdit && <Button size="small" aria-label={`${editLabel} ${title.toLowerCase()}`} onClick={onEdit}>{editLabel}</Button>}</Space>}><Facts items={items} />{children}</Section>;
}

/** From and to of a dated row, in words. */
export const datesOf = (row: object): string => { const r = row as { effective_from?: unknown; effective_to?: unknown }; const whole = (d: unknown) => formatDate(d as string | null)?.replace(/ /g, '\u00a0'); const from = whole(r.effective_from); const to = whole(r.effective_to); return from && to ? `${from} to ${to}` : from ? `From ${from}` : to ? `Until ${to}` : 'Always'; };
/** Says only what is not in effect today. */
export const PeriodStatus = ({ of }: { of: object }) => { const p = periodOf(of as { effective_from?: string | null; effective_to?: string | null }); return p === 'current' ? null : <Status tone={p === 'future' ? 'info' : 'none'}>{p === 'future' ? 'Starts later' : 'Ended'}</Status>; };
export const None = ({ children = 'None' }: { children?: ReactNode }) => <span className="ss-quiet">{children}</span>;
export const yes = (v: unknown) => (v ? 'Yes' : 'No');
