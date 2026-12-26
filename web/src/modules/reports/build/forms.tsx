// What the report builder asks in a dialog: a calculated column, ranges, a value of related records, and the name and readers of the report.
import { App, Button, Drawer, Form, Input, InputNumber, Modal, Popover, Select, Space } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { api } from '../../../lib/api';
import { useMeta } from '../../../lib/meta';
import { Choose, searchBox } from '../../../ui/Choose';
import { Icon } from '../../../ui/Icon';
import { useReportsHome, type Audience, type BucketSpec, type CalcSpec, type RelatedSpec, type ReportDefinition, type ReportFilter, type SavedReport } from '../api';
import { pathInfo } from '../fields';
import { slugId } from '../format';
import type { ReportObjects } from './objects';
import { FieldSelect, FilterRows, isWhole, useFields } from './parts';

const need = (what: string) => ({ required: true, message: `${what} is required.` });
export const FORMATS = [{ value: 'number', label: 'Number' }, { value: 'currency', label: 'Dollars' }, { value: 'percent', label: 'Percent' }, { value: 'days', label: 'Days' }];

export function FormulaHelp({ where }: { where: 'column' | 'summary' }) {
  const help = useQuery({ queryKey: ['reports', 'formula-help'], queryFn: () => api<{ functions: Array<{ name: string; help: string; where: string }> }>('/api/reports/formula-help'), staleTime: Infinity });
  return (
    <Popover trigger="click" placement="left" title="Formulas" content={<div className="rb-formula-help"><p>{where === 'column' ? 'Put field names in square brackets, such as [end_date] or [member_id.date_of_birth].' : 'Use the short names of other figures, such as accepted / total * 100.'} You can use + - * / = &lt; &gt; AND OR NOT.</p><ul>{(help.data?.functions ?? []).filter((f) => f.where === 'both' || f.where === where).map((f) => <li key={f.name}><code>{f.help}</code></li>)}</ul></div>}>
      <Button type="link" className="ss-link-flush">Formula syntax</Button>
    </Popover>
  );
}

interface DialogProps<T> { open: boolean; initial: T | null; definition: ReportDefinition; objects: ReportObjects; onClose: () => void; onSave: (item: T) => void }

export function CalcDialog({ open, initial, definition, objects, onClose, onSave }: DialogProps<CalcSpec>) {
  const [form] = Form.useForm(); const fields = useFields(objects, definition);
  return (
    <Modal open={open} title={initial ? 'Change calculated column' : 'Add calculated column'} onCancel={onClose} onOk={() => form.submit()} okText={initial ? 'Save column' : 'Add column'} destroyOnHidden width={640}>
      <Form form={form} layout="vertical" initialValues={initial ?? { format: 'number' }} onFinish={(v) => onSave({ id: initial?.id ?? slugId(v.label, definition.calcs.map((c) => c.id)), label: v.label.trim(), formula: v.formula, format: v.format, decimals: v.decimals ?? undefined })}>
        <Form.Item name="label" label="Name" rules={[need('Name')]}><Input maxLength={80} /></Form.Item>
        <Form.Item name="formula" label="Formula" rules={[need('Formula')]} extra={<FormulaHelp where="column" />}><Input.TextArea rows={3} maxLength={2000} className="rb-formula" spellCheck={false} placeholder='DATEDIFF(TODAY(), [enrolled_on], "days")' /></Form.Item>
        <Form.Item label="Put a field in the formula"><FieldSelect fields={fields.filter((f) => !f.value.startsWith('bucket:') && f.value !== `calc:${initial?.id}`)} value={null} onChange={(field) => form.setFieldValue('formula', `${form.getFieldValue('formula') ?? ''}[${field}]`)} /></Form.Item>
        <Space size="large" wrap align="start"><Form.Item name="format" label="Shown as" rules={[need('Shown as')]}><Select className="rb-short" options={[...FORMATS, { value: 'text', label: 'Text' }]} /></Form.Item><Form.Item name="decimals" label="Decimals"><InputNumber min={0} max={4} /></Form.Item></Space>
      </Form>
    </Modal>
  );
}

export function RangesDialog({ open, initial, definition, objects, onClose, onSave }: DialogProps<BucketSpec>) {
  const [form] = Form.useForm(); const fields = useFields(objects, definition); const { picklist } = useMeta(); const source = Form.useWatch<string | undefined>('source', form) ?? initial?.source;
  const info = source ? pathInfo(objects.getObject, definition, source) : null; const listed = info?.kind === 'choice'; const key = info?.field?.picklist; const values = listed && key ? objects.lists[key] ?? (picklist(key)?.options ?? []).map((o) => ({ value: o.value, label: o.label })) : [];
  return (
    <Modal open={open} title={initial ? 'Change ranges' : 'Add ranges'} onCancel={onClose} onOk={() => form.submit()} okText={initial ? 'Save ranges' : 'Add ranges'} destroyOnHidden width={640}>
      <Form form={form} layout="vertical" initialValues={initial ?? { other: 'Other', ranges: [{ label: '' }] }}
        onFinish={(v) => onSave({ id: initial?.id ?? slugId(v.label, definition.buckets.map((b) => b.id)), label: v.label.trim(), source: v.source, other: v.other?.trim() || 'Other', ranges: (v.ranges as BucketSpec['ranges']).map((r) => (listed ? { label: r.label.trim(), values: r.values ?? [] } : { label: r.label.trim(), from: r.from ?? null, to: r.to ?? null })) })}>
        <Form.Item name="label" label="Name" rules={[need('Name')]}><Input maxLength={80} placeholder="Age group" /></Form.Item>
        <Form.Item name="source" label="Field to divide" rules={[need('Field to divide')]}><FieldSelect fields={fields.filter((f) => f.value !== `bucket:${initial?.id}`)} kinds={['number', 'choice']} onChange={() => form.setFieldValue('ranges', [{ label: '' }])} /></Form.Item>
        {info && <Form.List name="ranges" rules={[{ validator: async (_, ranges) => { if (!ranges?.length) throw new Error('At least one range is required.'); } }]}>
          {(rows, { add, remove }, { errors }) => (
            <div className={listed ? 'rb-ranges l-grid l-g8 is-listed' : 'rb-ranges l-grid l-g8'}>
              <div className="rb-range is-head"><span>Range</span>{listed ? <span>Values</span> : <><span>From</span><span>Below</span></>}</div>
              {rows.map((row) => (
                <div key={row.key} className="rb-range">
                  <Form.Item name={[row.name, 'label']} rules={[need('Range name')]}><Input maxLength={80} aria-label="Range name" /></Form.Item>
                  {listed ? <Form.Item name={[row.name, 'values']} rules={[need('Values')]}><Select mode="multiple" aria-label="Values" options={values} showSearch={{ optionFilterProp: 'label' }} /></Form.Item> : <><Form.Item name={[row.name, 'from']}><InputNumber aria-label="From" /></Form.Item><Form.Item name={[row.name, 'to']}><InputNumber aria-label="Below" /></Form.Item></>}
                  <Button type="text" onClick={() => remove(row.name)}>Remove</Button>
                </div>
              ))}
              <Form.ErrorList errors={errors} />
              <Button icon={<Icon name="plus" />} onClick={() => add({ label: '' })}>Add range</Button>
            </div>
          )}
        </Form.List>}
        <Form.Item name="other" label="Name for all other values" className="ss-gap-top"><Input maxLength={80} /></Form.Item>
      </Form>
    </Modal>
  );
}

const WAYS = [{ value: 'count', label: 'Number of records' }, { value: 'max', label: 'Latest or highest value' }, { value: 'min', label: 'First or lowest value' }, { value: 'sum', label: 'Total' }, { value: 'avg', label: 'Average' }, { value: 'count_distinct', label: 'Number of different values' }];
/** Record types that point at this one, or at the same member as this one. */
function linksTo(objects: ReportObjects, rootKey: string) {
  const root = objects.getObject(rootKey); const out: Array<{ value: string; label: string; object: string; via: string; from?: string }> = []; if (!root) return out;
  const own = root.fields.filter((f) => f.type === 'lookup' && f.ref);
  for (const o of objects.objects) for (const f of o.fields) {
    if (f.type !== 'lookup' || !f.ref) continue;
    if (f.ref === rootKey) out.push({ value: `${o.key}|${f.key}|`, label: `${o.plural} (${f.label})`, object: o.key, via: f.key });
    else if (f.ref === 'member') { const mine = own.find((x) => x.ref === 'member'); if (mine && o.key !== rootKey && !o.fields.some((x) => x.type === 'lookup' && x.ref === rootKey)) out.push({ value: `${o.key}|${f.key}|${mine.key}`, label: `${o.plural} of the same member`, object: o.key, via: f.key, from: mine.key }); }
  }
  return out.sort((a, b) => a.label.localeCompare(b.label));
}
/** "Notes of this episode in the last 30 days": how many, the latest, the total. Precedent: Salesforce cross filters and roll-up fields. */
export function RelatedDialog({ open, initial, definition, objects, onClose, onSave }: DialogProps<RelatedSpec>) {
  const [form] = Form.useForm(); const link = Form.useWatch<string | undefined>('link', form); const fn = Form.useWatch<string | undefined>('fn', form); const { message } = App.useApp(); const [filters, setFilters] = useState<ReportFilter[]>([]);
  const links = useMemo(() => linksTo(objects, definition.object), [objects, definition.object]); const chosen = links.find((l) => l.value === link); const there = useMemo(() => ({ object: chosen?.object ?? definition.object, calcs: [], buckets: [], related: [] }), [chosen?.object, definition.object]); const fields = useFields(objects, there);
  useEffect(() => { if (open) setFilters(initial?.filters ?? []); }, [open, initial]);
  return (
    <Drawer open={open} onClose={onClose} size={640} className="ss-form-drawer" title={initial ? 'Change related records' : 'Add related records'} destroyOnHidden footer={<div className="rp-foot l-mid l-flex l-g8"><span /><Button onClick={onClose}>Cancel</Button><Button type="primary" onClick={() => form.submit()}>{initial ? 'Save related records' : 'Add related records'}</Button></div>}>
      <Form form={form} layout="vertical" initialValues={initial ? { link: `${initial.object}|${initial.via}|${initial.from ?? ''}`, fn: initial.fn, field: initial.field, label: initial.label } : { fn: 'count' }}
        onFinish={(v) => !filters.every(isWhole) ? void message.error('A filter still needs its value.') : chosen && onSave({ id: initial?.id ?? slugId(v.label, (definition.related ?? []).map((r) => r.id)), label: v.label.trim(), object: chosen.object, via: chosen.via, ...(chosen.from ? { from: chosen.from } : {}), fn: v.fn, ...(v.fn === 'count' ? {} : { field: v.field }), filters: filters.filter(isWhole), match: 'and' })}>
        <Form.Item name="link" label="Records" rules={[need('Records')]}><Select showSearch={searchBox(links.length)} options={links} onChange={() => { form.setFieldValue('field', undefined); setFilters([]); }} /></Form.Item>
        <Form.Item name="fn" label="Value" rules={[need('Value')]}><Select showSearch={false} options={WAYS} onChange={() => form.setFieldValue('field', undefined)} /></Form.Item>
        {fn !== 'count' && <Form.Item name="field" label="Field" rules={[need('Field')]}><FieldSelect fields={fields} kinds={fn === 'count_distinct' ? undefined : fn === 'min' || fn === 'max' ? ['number', 'date'] : ['number']} /></Form.Item>}
        <Form.Item name="label" label="Name" rules={[need('Name')]}><Input maxLength={80} placeholder="Notes in the last 30 days" /></Form.Item>
        {chosen && <Form.Item label="Only records where"><FilterRows objects={objects} definition={there} filters={filters} onChange={setFilters} /></Form.Item>}
      </Form>
    </Drawer>
  );
}

export interface SaveValues { name: string; description?: string | null; folderId?: string | null; visibility: 'private' | 'shared'; sharedRoles?: string[]; audience: Audience; note?: string }
/** The name of a report, who opens it, and whose records it counts. */
export function SaveReportDialog({ open, report, defaults, onCancel, onSave, saving }: { open: boolean; report?: SavedReport | null; defaults?: Partial<SaveValues>; onCancel: () => void; onSave: (values: SaveValues) => void; saving?: boolean }) {
  const home = useReportsHome(); const { modal } = App.useApp(); const [form] = Form.useForm<SaveValues>(); const visibility = Form.useWatch('visibility', form); const roles = (home.data?.roles ?? []).map((r) => ({ value: r.key, label: r.name })); const folders = (home.data?.folders ?? []).filter((f) => f.level !== 'view' && (!f.private || visibility !== 'shared')).map((f) => ({ value: f.id, label: f.name })); const least = home.data?.settings.suppressThreshold ?? 11;
  const close = () => { if (form.isFieldsTouched()) void modal.confirm({ title: 'Discard changes?', okText: 'Discard changes', cancelText: 'Keep editing', okButtonProps: { danger: true }, onOk: onCancel }); else onCancel(); };
  return (
    <Drawer open={open} onClose={close} size={640} className="ss-form-drawer" title={report ? 'Name and sharing' : 'Save report'} destroyOnHidden footer={<div className="rp-foot l-mid l-flex l-g8"><span /><Button onClick={close}>Cancel</Button><Button type="primary" loading={saving} onClick={() => form.submit()}>{report ? 'Save changes' : 'Save report'}</Button></div>}>
      <Form form={form} layout="vertical" onFinish={onSave} initialValues={{ name: report?.name ?? defaults?.name ?? '', description: report?.description ?? '', folderId: report?.folder_id ?? defaults?.folderId ?? null, visibility: report?.visibility ?? 'private', sharedRoles: report?.shared_roles ?? [], audience: report?.audience ?? 'internal' }}>
        <Form.Item name="name" label="Name" rules={[{ required: true, whitespace: true, message: 'Name is required.' }]}><Input maxLength={120} autoFocus /></Form.Item>
        <Form.Item name="description" label="Description"><Input.TextArea rows={2} maxLength={1000} /></Form.Item>
        <Form.Item name="folderId" label="Folder"><Select allowClear placeholder="No folder" showSearch={searchBox(folders.length)} options={folders} /></Form.Item>
        <Form.Item name="visibility" label="Who can open it" rules={[need('Who can open it')]}><Choose options={[{ value: 'private', label: 'Only me' }, { value: 'shared', label: 'The agency' }]} /></Form.Item>
        {visibility === 'shared' && <Form.Item name="sharedRoles" label="Only these roles"><Select mode="multiple" allowClear placeholder="All roles" showSearch={searchBox(roles.length)} options={roles} /></Form.Item>}
        {report?.kind !== 'pack' && <Form.Item name="audience" label="Viewer access" rules={[need('Viewer access')]}><Choose options={[
          { value: 'internal', label: 'The records they may open', note: 'Each viewer’s numbers reflect their own access.' }, { value: 'totals', label: 'Totals of the whole agency', note: `Totals only, no records. Numbers from 1 to ${least - 1} are not shown to people without access.` },
          { value: 'outside', label: 'Totals for readers outside the agency', note: `Numbers from 1 to ${least - 1} are never shown. A second person approves each copy.` },
        ]} /></Form.Item>}
        {report && report.kind !== 'pack' && <Form.Item name="note" label="What changed"><Input maxLength={300} /></Form.Item>}
      </Form>
    </Drawer>
  );
}
