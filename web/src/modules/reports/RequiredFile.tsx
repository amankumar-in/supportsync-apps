// Two parts of the form of a required report: checks its figures must pass, and the file its receiver asks for. Precedent: the submission rules and file specification of a health plan report.
import { Button, Checkbox, Form, Input, InputNumber, Select } from 'antd';
import { searchBox } from '../../ui/Choose';
import { Icon } from '../../ui/Icon';

type Compare = 'at_most' | 'at_least' | 'equal';
export interface Check { figure: string; compare: Compare; other?: string | null; number?: number | null }
export interface Layout { format: 'csv' | 'xlsx'; rows: 'report' | 'figure'; dates: string; name?: string | null; columns: Array<{ header: string; from: string; key?: string | null; required?: boolean | null }> }
/** On the form, what a figure is compared with is one choice: another figure, or a number. */
export type ChecksShown = Array<{ figure?: string; compare?: Compare; with?: string; number?: number | null }>;
/** On the form, what a column holds is one choice; a figure or section is part of its value. */
export interface LayoutShown { format?: 'csv' | 'xlsx'; rows?: 'report' | 'figure'; dates?: string; name?: string; columns?: Array<{ header?: string; holds?: string; text?: string; required?: boolean }> }
interface Row { key: string; label: string }
const NUMBER = '#number';

export const checksShown = (list: Check[]): ChecksShown => list.map((c) => ({ figure: c.figure, compare: c.compare, with: c.other ?? NUMBER, number: c.number }));
export const checksOf = (list: ChecksShown | undefined): Check[] => (list ?? []).map((c) => ({ figure: c.figure!, compare: c.compare!, other: c.with === NUMBER ? null : c.with!, number: c.with === NUMBER ? c.number ?? null : null }));
export const layoutShown = (l: Layout | null, sections: Row[]): LayoutShown | undefined => l ? { format: l.format, rows: l.rows, dates: l.dates, name: l.name ?? '', columns: l.columns.map((c) => ({ header: c.header, holds: ['figure', 'before'].includes(c.from) ? `${c.from}:${c.key}` : c.from === 'section' ? `section:${sections.find((s) => s.key === c.key)?.label ?? ''}` : c.from, text: c.from === 'text' ? c.key ?? '' : undefined, required: Boolean(c.required) })) } : undefined;
export const layoutOf = (l: LayoutShown | undefined, sections: Map<string, string>): Layout | null => {
  if (!l?.format) return null;
  return { format: l.format, rows: l.rows ?? 'report', dates: l.dates ?? 'YYYY-MM-DD', name: l.name?.trim() || null, columns: (l.columns ?? []).map((c) => { const [from, ...rest] = (c.holds ?? '').split(':'); const key = rest.join(':'); return { header: c.header!.trim(), from: from!, key: from === 'text' ? c.text ?? '' : from === 'section' ? sections.get(key) ?? null : key || null, required: Boolean(c.required) }; }) };
};

const COMPARE = [{ value: 'at_most', label: 'is not more than' }, { value: 'at_least', label: 'is not less than' }, { value: 'equal', label: 'is equal to' }];
const pick = (rows: Row[]) => rows.map((r) => ({ value: r.key, label: r.label }));

export function ChecksInput({ rows }: { rows: Row[] }) {
  const values = Form.useWatch('checks') as ChecksShown | undefined; if (!rows.length) return null;
  return (
    <Form.List name="checks">{(fields, { add, remove }, { errors }) => (
      <Form.Item label="Checks" extra={fields.length ? 'A report that does not pass can’t be sent for approval.' : undefined}>
        {fields.map((f) => (
          <div key={f.key} className="rq-row">
            <Form.Item name={[f.name, 'figure']} rules={[{ required: true, message: 'Figure is required.' }]}><Select placeholder="Figure" aria-label="Figure" options={pick(rows)} showSearch={searchBox(rows.length)} popupMatchSelectWidth={false} /></Form.Item>
            <Form.Item name={[f.name, 'compare']} rules={[{ required: true, message: 'Comparison is required.' }]}><Select aria-label="Comparison" options={COMPARE} showSearch={false} popupMatchSelectWidth={false} /></Form.Item>
            <Form.Item name={[f.name, 'with']} rules={[{ required: true, message: 'Choose what to compare with.' }]}><Select placeholder="Figure or number" aria-label="Compared with" options={[...pick(rows), { value: NUMBER, label: 'A number' }]} showSearch={searchBox(rows.length + 1)} popupMatchSelectWidth={false} /></Form.Item>
            {values?.[f.name]?.with === NUMBER && <Form.Item name={[f.name, 'number']} rules={[{ required: true, message: 'Number is required.' }]}><InputNumber min={0} precision={0} aria-label="Number" /></Form.Item>}
            <Button type="text" aria-label="Remove check" icon={<Icon name="close" />} onClick={() => remove(f.name)} />
          </div>
        ))}
        <Form.ErrorList errors={errors} /><Button size="small" icon={<Icon name="plus" />} onClick={() => add({ compare: 'at_most' })}>Add check</Button>
      </Form.Item>
    )}</Form.List>
  );
}

export function LayoutInput({ rows, sections }: { rows: Row[]; sections: string[] }) {
  const form = Form.useFormInstance(); const file = Form.useWatch('file', { form, preserve: true }) as LayoutShown | undefined; const perFigure = file?.rows === 'figure';
  const holds = [
    { label: 'Report', options: [['agency', 'Agency name'], ['npi', 'Agency NPI'], ['tax_id', 'Tax ID'], ['recipient', 'Recipient'], ['report', 'Report name'], ['period_start', 'Period start'], ['period_end', 'Period end'], ['due_on', 'Due date'], ['prepared_by', 'Prepared by'], ['approved_by', 'Approved by'], ['approved_on', 'Date approved'], ['text', 'Fixed text']].map(([value, label]) => ({ value, label })) },
    ...(perFigure ? [{ label: 'Figure of the row', options: [{ value: 'figure_name', label: 'Figure name' }, { value: 'figure_value', label: 'Figure' }, { value: 'figure_before', label: 'Figure, period before' }] }] : []),
    ...(rows.length ? [{ label: 'Figures', options: rows.map((r) => ({ value: `figure:${r.key}`, label: r.label })) }, { label: 'Figures, period before', options: rows.map((r) => ({ value: `before:${r.key}`, label: `${r.label}, period before` })) }] : []),
    ...(sections.length ? [{ label: 'Text', options: sections.map((s) => ({ value: `section:${s}`, label: s })) }] : []),
  ];
  const first = () => form.setFieldValue('file', { format: 'csv', rows: 'report', dates: 'YYYY-MM-DD', columns: [{ header: 'Agency', holds: 'agency' }, { header: 'NPI', holds: 'npi' }, { header: 'Period start', holds: 'period_start' }, { header: 'Period end', holds: 'period_end' }, ...rows.map((r) => ({ header: r.label, holds: `figure:${r.key}` }))] });
  return (
    <>
      <Form.Item label="File" extra={file?.format ? undefined : 'Only when the recipient asks for a data file beside the PDF.'}>
        <Select value={file?.format ?? 'none'} aria-label="File" showSearch={false} options={[{ value: 'none', label: 'PDF only' }, { value: 'csv', label: 'CSV' }, { value: 'xlsx', label: 'Excel' }]} onChange={(v: string) => { if (v === 'none') form.setFieldValue('file', undefined); else if (file?.format) form.setFieldValue(['file', 'format'], v); else { first(); form.setFieldValue(['file', 'format'], v); } }} />
      </Form.Item>
      {file?.format && <div className="rq-file">
        <Form.Item name={['file', 'format']} hidden><Input /></Form.Item>
        <div className="rp-pair">
          <Form.Item name={['file', 'rows']} label="Rows" rules={[{ required: true, message: 'Rows are required.' }]}><Select showSearch={false} options={[{ value: 'report', label: 'One row' }, ...(rows.length ? [{ value: 'figure', label: 'One row for each figure' }] : [])]} /></Form.Item>
          <Form.Item name={['file', 'dates']} label="Date format" rules={[{ required: true, message: 'Date format is required.' }]}><Select showSearch={false} options={['YYYY-MM-DD', 'MM/DD/YYYY', 'YYYYMMDD'].map((v) => ({ value: v, label: v }))} /></Form.Item>
        </div>
        <Form.Item name={['file', 'name']} label="File name" extra="{period} and {agency} are filled in."><Input maxLength={120} placeholder="ECM_outreach_{period}" /></Form.Item>
        <Form.List name={['file', 'columns']} rules={[{ validator: async (_, v: unknown[] | undefined) => { if (!v?.length) throw new Error('Add at least one column.'); } }]}>{(fields, { add, remove, move }, { errors }) => (
          <Form.Item label="Columns">
            {fields.map((f, at) => (
              <div key={f.key} className="rq-row is-column">
                <Form.Item name={[f.name, 'header']} rules={[{ required: true, whitespace: true, message: 'Heading is required.' }]}><Input maxLength={120} placeholder="Heading" aria-label="Heading" /></Form.Item>
                <Form.Item name={[f.name, 'holds']} rules={[{ required: true, message: 'Value is required.' }]}><Select placeholder="Value" aria-label="Value" options={holds} showSearch={{ optionFilterProp: 'label' }} popupMatchSelectWidth={false} /></Form.Item>
                {file.columns?.[f.name]?.holds === 'text' && <Form.Item name={[f.name, 'text']} rules={[{ required: true, whitespace: true, message: 'Text is required.' }]}><Input maxLength={200} placeholder="Text" aria-label="Fixed text" /></Form.Item>}
                <Form.Item name={[f.name, 'required']} valuePropName="checked"><Checkbox>Required</Checkbox></Form.Item>
                <Button type="text" aria-label="Move up" disabled={at === 0} icon={<Icon name="up" />} onClick={() => move(at, at - 1)} /><Button type="text" aria-label="Remove column" icon={<Icon name="close" />} onClick={() => remove(f.name)} />
              </div>
            ))}
            <Form.ErrorList errors={errors} /><Button size="small" icon={<Icon name="plus" />} onClick={() => add({})}>Add column</Button>
          </Form.Item>
        )}</Form.List>
      </div>}
    </>
  );
}
