// What the funding pages share: the dialog for adding or editing a record, the menu on a row, and how much of a grant is used.
import { App, Button, Dropdown, Form, type FormInstance, type MenuProps } from 'antd';
import { useMemo } from 'react';
import { agencyToday } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { basedOn, useDeleteRecord, useSaveRecord } from '../../../lib/records';
import type { FieldDef, Filter, RecordRow } from '../../../lib/types';
import { FieldInput, LookupInput } from '../../../platform/FieldInput';
import { Icon } from '../../../ui/Icon';
import { errorText, FormDialog } from '../../billing/shared';
import { useFundingRefresh } from './data';

export { count, DeadlineTag, errorText, FormDialog, Loaded, LoadError, Money, money, MoreFilters, NoAccess, PickTag, ReasonField, ReasonModal, required, usePhone, usePickLabel, type ReasonRequest } from '../../billing/shared';

/** Percent of a period that has passed on a given day, 0 to 100. Null when either date is missing. */
export function elapsedPercent(start: unknown, end: unknown, today: string): number | null {
  if (!start || !end) return null; const at = (v: unknown) => Date.parse(`${String(v).slice(0, 10)}T00:00:00Z`); const [s, e, t] = [at(start), at(end), at(today)];
  return e > s ? Math.max(0, Math.min(100, Math.round(((t - s) / (e - s)) * 100))) : null;
}
export const pct = (value: number | null | undefined) => (value === null || value === undefined ? 'None' : `${Number(value).toLocaleString('en-US', { maximumFractionDigits: 1 })}%`);
export const text = (v: unknown, none = 'None') => (v === null || v === undefined || v === '' ? none : String(v));

interface Props {
  object: string; fields: string[]; title: string; ok: string; done: string; onClose: () => void; record?: RecordRow | null; /** The grant it belongs to. */ grantId?: string;
  /** Left out when editing, because they have an action of their own. */ addOnly?: string[]; /** Limits a lookup to matching records. */ lookupFilters?: Record<string, Filter[]>;
}
/** One dialog for adding or editing a funding record. Fields, labels and choices come from the record type. */
export function RecordDialog({ object, fields: keys, title, ok, done, onClose, record, grantId, addOnly = [], lookupFilters }: Props) {
  const { object: getObject, meta } = useMeta(); const { message } = App.useApp(); const save = useSaveRecord(object); const refresh = useFundingRefresh(); const def = getObject(object);
  const fields = useMemo(() => keys.filter((k) => !record || !addOnly.includes(k)).map((k) => def?.fields.find((f) => f.key === k)).filter((f): f is FieldDef => Boolean(f)), [def, keys, record, addOnly]);
  const initial = useMemo(() => Object.fromEntries(fields.map((f) => [f.key, record ? record[f.key] ?? undefined : f.default === '$today' ? agencyToday() : f.default === '$me' ? meta.user.id : typeof f.default === 'string' && f.default.startsWith('$') ? undefined : f.default])), [fields, record, meta.user.id]);
  const onSave = async (input: Record<string, unknown>) => {
    const values: Record<string, unknown> = {};
    for (const f of fields) { const next = input[f.key] === undefined || input[f.key] === '' ? null : input[f.key]; if (record ? JSON.stringify(record[f.key] ?? null) !== JSON.stringify(next) : next !== null) values[f.key] = next; }
    if (!record && grantId) values.grant_id = grantId;
    await save.mutateAsync({ id: record?.id, values: record ? basedOn(record, values) : values }); message.success(done); refresh();
  };
  return <FormDialog<Record<string, unknown>> wide title={title} ok={ok} initial={initial} onClose={onClose} onSave={onSave}>{(form) => <Fields form={form} fields={fields} record={record} lookupFilters={lookupFilters} />}</FormDialog>;
}
function Fields({ form, fields, record, lookupFilters }: { form: FormInstance; fields: FieldDef[]; record?: RecordRow | null; lookupFilters?: Record<string, Filter[]> }) {
  const values = Form.useWatch([], form) as Record<string, unknown> | undefined; const shown = fields.filter((f) => !f.visibleWhen || f.visibleWhen.in.includes(values?.[f.visibleWhen.field] as never));
  const item = (f: FieldDef) => (
    <Form.Item key={f.key} name={f.key} label={f.label} extra={f.help} valuePropName={f.type === 'boolean' ? 'value' : undefined} rules={f.required ? [{ required: true, message: `${f.label} is required.` }] : undefined}>
      {lookupFilters?.[f.key] ? <LookupInput object={f.ref!} filters={lookupFilters[f.key]} initialLabel={record?._labels?.[f.key]} /> : <FieldInput field={f} initialLabel={record?._labels?.[f.key]} />}
    </Form.Item>
  );
  const long = (f: FieldDef) => f.type === 'textarea';
  return <><div className="bl-form-row">{shown.filter((f) => !long(f)).map(item)}</div>{shown.filter(long).map(item)}</>;
}

/** The menu at the end of a row. */
export function RowMenu({ of, items }: { of: string; items: NonNullable<MenuProps['items']> }) {
  return items.length ? <Dropdown trigger={['click']} menu={{ items }}><Button type="text" size="small" icon={<Icon name="more" />} aria-label={`Actions for ${of}`} /></Dropdown> : null;
}
/** Deleting asks once and says what goes. */
export function useDelete(object: string, what: string) {
  const { modal, message } = App.useApp(); const remove = useDeleteRecord(object); const refresh = useFundingRefresh();
  return (id: string, name: string, says?: string) => modal.confirm({ title: `Delete ${what} “${name}”?`, content: says, okText: 'Delete', okButtonProps: { danger: true }, onOk: async () => { try { await remove.mutateAsync(id); message.success(`${what[0]!.toUpperCase()}${what.slice(1)} deleted`); refresh(); } catch (e) { message.error(errorText(e)); } } });
}
