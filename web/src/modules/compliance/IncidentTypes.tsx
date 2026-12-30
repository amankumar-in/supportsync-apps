// What each type of incident report asks for: the facts, the supervisor's review, who outside must hear of it and by when, and the mandated report question.
// Precedent: the event type setup of RLDatix. A deadline without its source says "Not confirmed" here and on every incident.
import { useQuery } from '@tanstack/react-query';
import { Button, Checkbox, Form, Input, InputNumber, Select, Switch } from 'antd';
import { useState } from 'react';
import { DataTable } from '../../platform/DataTable';
import { Choose } from '../../ui/Choose';
import { Icon } from '../../ui/Icon';
import { Status } from '../../ui/Page';
import { useSize } from '../../ui/size';
import { act } from '../cards/data';
import { FormPanel, need, type Values } from '../programs/FormPanel';

interface Rule { id?: string; to: string; contact: string | null; amount: number | null; unit: string; from: string; source: string | null }
interface Kind { type: string; label: string; required: string[]; supervisor: boolean; mandated: boolean; guidance: string | null; checklist: string[]; reports: Rule[] }
const UNIT: Record<string, [string, string]> = { hours: ['hour', 'hours'], days: ['day', 'days'], business_days: ['working day', 'working days'] };
const within = (r: Rule) => (r.amount ? `within ${r.amount} ${UNIT[r.unit]![r.amount === 1 ? 0 : 1]}` : 'no deadline');

export function IncidentTypes() {
  const q = useQuery({ queryKey: ['compliance', 'incident-types'], queryFn: () => act<{ fields: Array<{ key: string; label: string }>; types: Kind[] }>('list_incident_types', {}) }); const [open, setOpen] = useState<Kind | null>(null);
  const phone = useSize() === 'phone'; const rows = q.data?.types ?? []; const same = phone && rows.length > 0 && rows.filter((t) => !t.reports.length).length > 1;
  const label = (k: string) => q.data?.fields.find((f) => f.key === k)?.label ?? k;
  return (
    <>
      <section className="pg-sheet" aria-label="Incident types">
      {same && <p className="l-quiet ss-gap-bottom">Compliance decides each time whether to report to an outside agency, unless a type says otherwise.</p>}
      <DataTable<Kind> once rowKey="type" loading={q.isLoading} dataSource={rows} opens={{ run: setOpen }} pagination={false} cards={['Report outside', 'Mandated report']} locale={{ emptyText: 'No incident types' }} columns={[
        { title: 'Incident type', dataIndex: 'label', render: (v: string) => <strong>{v}</strong> },
        { title: 'Report outside', render: (_, t) => (t.reports.length ? <div className="cp-stack">{t.reports.map((r) => <span key={r.id}>{r.to}, {within(r)}{r.amount && !r.source ? <> <Status tone="warn">Add its source</Status></> : null}</span>)}</div> : same ? null : <span className="l-quiet">Compliance decides each time</span>) },
        { title: 'Mandated report', render: (_, t) => (t.mandated ? <>Asked of the reporter{!t.guidance && <> <Status tone="warn">No guidance written</Status></>}</> : same ? null : <span className="l-quiet">Not asked</span>) },
        { title: 'Also required', render: (_, t) => t.required.map(label).join(', ') }, { title: 'Supervisor review', render: (_, t) => (t.supervisor ? 'Yes' : 'No') },
      ]} />
      </section>
      {open && <KindPanel kind={open} fields={q.data!.fields} onClose={() => setOpen(null)} />}
    </>
  );
}

function KindPanel({ kind, fields, onClose }: { kind: Kind; fields: Array<{ key: string; label: string }>; onClose: () => void }) {
  const save = (v: Values) => act('save_incident_type', { type: kind.type, required: v.required ?? [], supervisor: v.supervisor === true, mandated: v.mandated === true, guidance: v.guidance || null, checklist: String(v.checklist ?? '').split('\n').map((x) => x.trim()).filter(Boolean),
    reports: ((v.reports as Rule[]) ?? []).map((r) => ({ ...r, contact: r.contact || null, amount: r.amount ?? null, source: r.source || null })) });
  return (
    <FormPanel title={kind.label} ok="Save" done="Incident type saved" onClose={onClose} run={save} initial={{ ...kind, checklist: kind.checklist.join('\n') }}>
      <Form.Item name="supervisor" label="A supervisor reviews it first" valuePropName="checked"><Switch /></Form.Item>
      <Form.Item name="required" label="Also required before it is submitted"><Checkbox.Group className="cp-kinds" options={fields.map((f) => ({ value: f.key, label: f.label }))} /></Form.Item>
      <h3 className="cp-heading">Reports to someone outside</h3>
      <Form.List name="reports">{(rows, { add, remove }) => (
        <>
          {rows.map((row, i) => (
            <fieldset key={row.key} className="cp-rule">
              <Form.Item name={[row.name, 'to']} label="Report to" rules={need('Report to')}><Input maxLength={300} placeholder="Licensing office, health plan, county" /></Form.Item>
              <div className="cp-pair">
                <Form.Item name={[row.name, 'amount']} label="Within"><InputNumber min={1} max={365} precision={0} className="ss-full" /></Form.Item>
                <Form.Item name={[row.name, 'unit']} label="Counted in"><Select options={Object.entries(UNIT).map(([value, [, many]]) => ({ value, label: many.replace(/^./, (c) => c.toUpperCase()) }))} /></Form.Item>
              </div>
              <Form.Item name={[row.name, 'from']} label="Counted from"><Choose options={[{ value: 'occurred', label: 'The incident' }, { value: 'submitted', label: 'The report' }]} /></Form.Item>
              <Form.Item name={[row.name, 'source']} label="Source" extra="The contract section or law. Without it the list asks for the source of this deadline."><Input maxLength={300} /></Form.Item>
              <Form.Item name={[row.name, 'contact']} label="Phone, website or email"><Input maxLength={500} /></Form.Item>
              <Button size="small" onClick={() => remove(row.name)}>Remove report {i + 1}</Button>
            </fieldset>
          ))}
          <Button icon={<Icon name="plus" />} onClick={() => add({ unit: 'hours', from: 'occurred' })}>Add report</Button>
        </>
      )}</Form.List>
      <h3 className="cp-heading">Mandated report</h3>
      <Form.Item name="mandated" label="Ask the reporter whether they made a mandated report" valuePropName="checked"><Switch /></Form.Item>
      <Form.Item noStyle dependencies={['mandated']}>{({ getFieldValue }) => (getFieldValue('mandated') ? <>
        <Form.Item name="guidance" label="Your guidance" extra="Shown when staff submit the report: who must report, to which number, and by when."><Input.TextArea autoSize={{ minRows: 5, maxRows: 16 }} maxLength={8000} /></Form.Item>
        <Form.Item name="checklist" label="Checklist" extra="One line for each point."><Input.TextArea autoSize={{ minRows: 3, maxRows: 12 }} /></Form.Item>
      </> : null)}</Form.Item>
    </FormPanel>
  );
}
