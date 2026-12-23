// Required reports: what is due to a plan, the state or the federal government, and where each stands. The owner approved the picture.
import { PlusOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Alert, App, Button, Checkbox, Drawer, Form, Input, InputNumber, Select, Switch, Tabs, Tag, Typography } from 'antd';
import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { ApiError } from '../../lib/api';
import { formatDate } from '../../lib/format';
import { DataTable } from '../../platform/DataTable';
import { DateInput, LookupInput, UserInput } from '../../platform/FieldInput';
import { act } from '../cards/data';
import '../../styles/required.css';

export interface State { text: string; tone: 'warn' | 'info' | 'plain' | 'done' }
interface Line { key: string; name: string; goes_to: string; period: string; due: string; sent_on: string | null; confirmed: boolean; own_date: boolean; status: State; owner: string | null; path: string }
interface Due { kind: string; days?: number | null; date?: string | null }
export interface Rule { id: string; name: string; goes_to: string; payer_id: string | null; figures: string | null; every: string; due: Due; confirmed: boolean; source: string | null; sections: Array<{ key: string; label: string; ai?: 'figures' | 'words' | null }>; owner_id: string | null; starts_on: string; active: boolean }
interface Listed { id: string | null; name: string; goes_to: string; every: string; confirmed: boolean; source: string | null; owner: string | null; active: boolean; path: string | null; edit?: Rule }
interface Answer { today: string; due: Line[]; sent: Line[]; reports: Listed[]; can_edit: boolean; figures: Array<{ key: string; label: string }> }
const COLOR = { warn: 'gold', info: 'blue', plain: 'default', done: 'green' } as const;
export const StateTag = ({ s }: { s: State }) => <Tag className="rq-tag" variant="filled" color={COLOR[s.tone]}>{s.text}</Tag>;
const EVERY = [{ value: 'month', label: 'Every month' }, { value: 'quarter', label: 'Every quarter' }, { value: 'year', label: 'Every year' }, { value: 'once', label: 'Once' }];
const DUE = [{ value: 'days_after', label: 'A number of days after the period' }, { value: 'last_business_day', label: 'Last business day of the period' }, { value: 'last_business_day_next_month', label: 'Last business day of the next month' }];
/** Names the research lists without a due date. The agency sets the date, and the schedule says that it is not confirmed. */
const IDEAS: Array<{ name: string; goes_to: string; every: string; figures?: string; sections: string[] }> = [
  { name: 'Outreach report', goes_to: '', every: 'quarter', figures: 'outreach', sections: ['What the numbers show', 'Barriers and next steps'] }, { name: 'Program progress report', goes_to: '', every: 'quarter', figures: 'services', sections: ['What the numbers show', 'Progress', 'Barriers and next steps'] },
  { name: 'Yearly training attestation', goes_to: '', every: 'year', sections: ['Training completed'] }, { name: 'Federal nonprofit return (Form 990)', goes_to: 'IRS', every: 'year', sections: ['Status'] }, { name: 'Charity registration renewal (Form RRF-1)', goes_to: 'California Attorney General', every: 'year', sections: ['Status'] },
];
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40).replace(/^(?=\d)/, 's_') || 'section';

export function RequiredReportsPage() {
  const [params, setParams] = useSearchParams(); const navigate = useNavigate(); const [form, setForm] = useState<{ rule?: Rule } | null>(null); const q = useQuery({ queryKey: ['reports', 'required'], queryFn: () => act<Answer>('list_required_reports', {}) }); const tab = ['sent', 'all'].includes(params.get('tab') ?? '') ? params.get('tab')! : 'due'; const d = q.data;
  const rows = tab === 'sent' ? d?.sent : d?.due; const n = (x?: unknown[]) => (x ? ` (${x.length})` : '');
  return (
    <div className="ss-page">
      <header className="ss-page-head"><Typography.Title level={3} className="ss-page-title">Required reports</Typography.Title>{d?.can_edit && <Button type="primary" icon={<PlusOutlined />} onClick={() => setForm({})}>Add report</Button>}</header>
      <Tabs activeKey={tab} onChange={(t) => setParams(t === 'due' ? {} : { tab: t }, { replace: true })} items={[{ key: 'due', label: `Due${n(d?.due)}` }, { key: 'sent', label: `Sent${n(d?.sent)}` }, { key: 'all', label: `All reports${n(d?.reports)}` }]} />
      {q.error ? <Alert type="error" showIcon title="Required reports could not be loaded." action={<Button size="small" onClick={() => void q.refetch()}>Retry</Button>} /> : tab === 'all' ? (
        <DataTable<Listed> opens={{ run: (r) => (r.path ? navigate(r.path) : r.edit && d?.can_edit ? setForm({ rule: r.edit }) : undefined) }} rowKey={(r) => r.id ?? `${r.name}${r.goes_to}`} loading={q.isPending} dataSource={d?.reports ?? []} pagination={false} scroll={{ x: 'max-content' }} locale={{ emptyText: 'No required reports' }} columns={[
          { title: 'Report', dataIndex: 'name', render: (v: string, r) => <><strong>{v}</strong>{!r.active && <Tag className="rq-off">Off</Tag>}</> }, { title: 'Goes to', dataIndex: 'goes_to' }, { title: 'How often', dataIndex: 'every' }, { title: 'Source', key: 's', render: (_, r) => <span className="rq-source">{r.source ?? '—'}{!r.confirmed && <span className="rq-sub">Date not confirmed</span>}</span> }, { title: 'Owner', dataIndex: 'owner', render: (v: string | null) => v ?? <Tag color="gold">No owner</Tag> },
        ]} />
      ) : (
        <DataTable<Line> opens={{ to: (r) => r.path }} rowKey="key" loading={q.isPending} dataSource={rows ?? []} pagination={{ pageSize: 25, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} locale={{ emptyText: tab === 'sent' ? 'No sent reports' : 'No reports due' }} columns={[
          { title: 'Report', dataIndex: 'name', render: (v: string, r) => <Link to={r.path} className="ss-row-link"><strong>{v}</strong></Link> }, { title: 'Goes to', dataIndex: 'goes_to' }, { title: 'Period', dataIndex: 'period' },
          { title: 'Due', dataIndex: 'due', render: (v: string, r) => <>{formatDate(v)}{tab === 'due' && d && v < d.today && <Tag color="red" className="rq-off">Overdue</Tag>}{!r.confirmed && <span className="rq-sub">{r.own_date ? 'Date set by the agency. Not confirmed' : 'Not confirmed'}</span>}</> },
          { title: tab === 'sent' ? 'Result' : 'Status', key: 'st', render: (_, r) => <StateTag s={r.status} /> }, { title: 'Owner', dataIndex: 'owner', render: (v: string | null) => v ?? <Tag color="gold">No owner</Tag> },
        ]} />
      )}
      {form && d && <ReportForm rule={form.rule} figures={d.figures} onClose={(saved) => { setForm(null); if (saved) void q.refetch(); }} />}
    </div>
  );
}

interface Values { idea?: number; name: string; goes_to: string; payer_id?: string | null; figures?: string | null; every: string; due_kind: string; days?: number | null; date?: string | null; confirmed: boolean; source?: string; sections: string[]; owner_id?: string | null; starts_on?: string | null; active: boolean }
function ReportForm({ rule, figures, onClose }: { rule?: Rule; figures: Answer['figures']; onClose: (saved: boolean) => void }) {
  const { message } = App.useApp(); const [form] = Form.useForm<Values>(); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null); const every = Form.useWatch('every', form); const kind = Form.useWatch('due_kind', form); const sure = Form.useWatch('confirmed', form);
  const save = async (v: Values) => {
    setBusy(true); setProblem(null); const known = new Map((rule?.sections ?? []).map((s) => [s.label, s]));
    try {
      await act('save_required_report', { id: rule?.id ?? null, name: v.name, goes_to: v.goes_to, payer_id: v.payer_id ?? null, figures: v.figures ?? null, every: v.every, due: v.every === 'once' ? { kind: 'date', date: v.date ?? null } : { kind: v.due_kind, days: v.due_kind === 'days_after' ? v.days ?? null : null }, confirmed: Boolean(v.confirmed), source: v.source?.trim() || null, sections: v.sections.map((l, i) => known.get(l) ?? { key: slug(l), label: l, ai: i === 0 && v.figures ? 'figures' : 'words' }), owner_id: v.owner_id ?? null, starts_on: v.starts_on ?? null, active: v.active });
      void message.success(rule ? 'Report saved' : 'Report added'); onClose(true);
    } catch (e) { const f = e instanceof ApiError ? e.fields.filter((x) => x.path !== 'due') : []; if (f.length) form.setFields(f.map((x) => ({ name: x.path as keyof Values, errors: [x.message] }))); if (!f.length) setProblem(e instanceof Error ? e.message : 'Could not save.'); } finally { setBusy(false); }
  };
  const start = (i: number) => { const x = IDEAS[i]!; form.setFieldsValue({ name: x.name, goes_to: x.goes_to || form.getFieldValue('goes_to'), every: x.every, figures: x.figures ?? null, sections: x.sections }); };
  return (
    <Drawer open size={560} className="ss-form-drawer" title={rule ? 'Edit required report' : 'Add required report'} onClose={() => onClose(false)} footer={<div className="rq-foot"><Button onClick={() => onClose(false)}>Cancel</Button><Button type="primary" loading={busy} onClick={() => form.submit()}>{rule ? 'Save' : 'Add report'}</Button></div>}>
      {problem && <Alert type="error" showIcon title={problem} className="ss-gap-bottom" />}
      <Form form={form} layout="vertical" requiredMark={false} onFinish={(v) => void save(v)} initialValues={rule ? { ...rule, due_kind: rule.due.kind, days: rule.due.days, date: rule.due.date, source: rule.source ?? '', sections: rule.sections.map((s) => s.label) } : { every: 'quarter', due_kind: 'days_after', days: 15, confirmed: false, active: true, sections: ['What the numbers show'] }}>
        {!rule && <Form.Item label="Start from (optional)"><Select allowClear placeholder="Select" options={IDEAS.map((x, i) => ({ value: i, label: x.name }))} onChange={(i?: number) => { if (i !== undefined) start(i); }} /></Form.Item>}
        <Form.Item name="name" label="Report" rules={[{ required: true, whitespace: true, min: 3, message: 'Report is required.' }]}><Input maxLength={160} /></Form.Item>
        <Form.Item name="payer_id" label="Health plan (optional)" extra="The figures then count only this plan’s members."><LookupInput object="payer" onPick={(name) => { if (name) form.setFieldValue('goes_to', name); }} /></Form.Item>
        <Form.Item name="goes_to" label="Goes to" rules={[{ required: true, whitespace: true, message: 'Goes to is required.' }]}><Input maxLength={160} /></Form.Item>
        <div className="rq-two"><Form.Item name="every" label="How often"><Select options={EVERY} /></Form.Item>{every !== 'once' ? <Form.Item name="due_kind" label="Due"><Select options={DUE} /></Form.Item> : <Form.Item name="date" label="Due date" rules={[{ required: true, message: 'Due date is required.' }]}><DateInput /></Form.Item>}</div>
        {every !== 'once' && kind === 'days_after' && <Form.Item name="days" label="Days after the period" rules={[{ required: true, message: 'Days after the period is required.' }]}><InputNumber min={0} max={366} precision={0} /></Form.Item>}
        <Form.Item name="confirmed" valuePropName="checked"><Checkbox>The source names this date</Checkbox></Form.Item>
        <Form.Item name="source" label={sure ? 'Source' : 'Source (optional)'} rules={[{ required: sure, whitespace: true, message: 'Source is required.' }]}><Input maxLength={400} placeholder="Contract, law or guide, with the page" /></Form.Item>
        <Form.Item name="figures" label="Figures (optional)"><Select allowClear placeholder="No figures" options={figures.map((f) => ({ value: f.key, label: f.label }))} /></Form.Item>
        <Form.Item name="sections" label="Sections" rules={[{ required: true, message: 'Add at least one section.' }]} extra="Type a name and press Enter."><Select mode="tags" open={false} suffixIcon={null} /></Form.Item>
        <Form.Item name="owner_id" label="Owner"><UserInput /></Form.Item>{rule && <Form.Item name="active" label="On the schedule" valuePropName="checked"><Switch checkedChildren="On" unCheckedChildren="Off" /></Form.Item>}
      </Form>
    </Drawer>
  );
}
