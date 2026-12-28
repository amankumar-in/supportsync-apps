// Required reports: what is due to a plan, the state or the federal government, and where each stands. Precedent: Workiva's compliance calendar.
import { useQuery } from '@tanstack/react-query';
import { App, Button, Checkbox, Drawer, Form, Input, InputNumber, Select, Skeleton, Switch } from 'antd';
import { States } from '../../platform/Views';
import { ReportsFrame, Sheet } from './Frame';
import dayjs, { type Dayjs } from 'dayjs';
import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { ApiError } from '../../lib/api';
import { DATE_FORMATS } from '../../lib/dates-input';
import { formatDate } from '../../lib/format';
import { count } from './format';
import { useMeta } from '../../lib/meta';
import { DataTable } from '../../platform/DataTable';
import { DateInput, LookupInput, UserInput } from '../../platform/FieldInput';
import { DatePicker } from '../../platform/pickers';
import { Choose, searchBox } from '../../ui/Choose';
import { Icon } from '../../ui/Icon';
import { Nothing, Notice, Status, type Tone, MoreActions } from '../../ui/Page';
import { useSize } from '../../ui/size';
import { act } from '../cards/data';
import { ChecksInput, checksOf, checksShown, LayoutInput, layoutOf, layoutShown, type Check, type ChecksShown, type Layout, type LayoutShown } from './RequiredFile';
import '../../styles/required.css';

export interface State { text: string; tone: 'warn' | 'info' | 'plain' | 'done' }
interface Line { key: string; name: string; goes_to: string; period: string; due: string; due_from?: string | null; sent_on: string | null; confirmed: boolean; own_date: boolean; status: State; owner: string | null; path: string }
interface Due { kind: string; days?: number | null; date?: string | null; from?: string | null; to?: string | null }
export interface Rule { id: string; name: string; goes_to: string; payer_id: string | null; figures: string | null; every: string; due: Due; confirmed: boolean; source: string | null; edition?: string | null; sections: Array<{ key: string; label: string; ai?: 'figures' | 'words' | null }>; owner_id: string | null; owner?: string | null; starts_on: string; active: boolean; checks: Check[]; layout: Layout | null }
interface Listed { id: string | null; name: string; goes_to: string; every: string; confirmed: boolean; source: string | null; owner: string | null; active: boolean; path: string | null; edit?: Rule }
interface Answer { today: string; due: Line[]; sent: Line[]; reports: Listed[]; can_edit: boolean; figures: Array<{ key: string; label: string; rows: Array<{ key: string; label: string }> }> }
const TONE: Record<State['tone'], Tone> = { warn: 'warn', info: 'info', plain: 'none', done: 'good' };
export const StateTag = ({ s }: { s: State }) => <Status tone={TONE[s.tone]}>{s.text}</Status>;
const EVERY = [{ value: 'month', label: 'Monthly' }, { value: 'quarter', label: 'Quarterly' }, { value: 'year', label: 'Yearly' }, { value: 'once', label: 'Once' }];
const DUE = [{ value: 'days_after', label: 'A number of days after the period' }, { value: 'last_business_day', label: 'Last business day of the period' }, { value: 'last_business_day_next_month', label: 'Last business day of the next month' }];
/** Names the research lists without a due date. The agency sets the date, and the schedule says that it is not confirmed. */
const IDEAS: Array<{ name: string; goes_to: string; every: string; figures?: string; sections: string[] }> = [
  { name: 'Outreach report', goes_to: '', every: 'quarter', figures: 'outreach', sections: ['What the numbers show', 'Barriers and next steps'] }, { name: 'Program progress report', goes_to: '', every: 'quarter', figures: 'services', sections: ['What the numbers show', 'Progress', 'Barriers and next steps'] },
  { name: 'Yearly training attestation', goes_to: '', every: 'year', sections: ['Training completed'] }, { name: 'Federal nonprofit return (Form 990)', goes_to: 'IRS', every: 'year', sections: ['Status'] }, { name: 'Charity registration renewal (Form RRF-1)', goes_to: 'California Attorney General', every: 'year', sections: ['Status'] },
];
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40).replace(/^(?=\d)/, 's_') || 'section';
const Owner = ({ name }: { name: string | null }) => (name ? <>{name}</> : <Status tone="warn">No owner</Status>);

export function RequiredReportsPage() {
  const [params] = useSearchParams(); const navigate = useNavigate(); const [form, setForm] = useState<{ rule?: Rule } | null>(null); const phone = useSize() === 'phone';
  const q = useQuery({ queryKey: ['reports', 'required'], queryFn: () => act<Answer>('list_required_reports', {}) }); const d = q.data;
  const tab = ['sent', 'all'].includes(params.get('tab') ?? '') ? params.get('tab')! : 'due'; const sent = tab === 'sent';
  // What every row would say the same is said once above the list, so that a row says only what sets it apart.
  const due = d?.due ?? []; const allOpen = !sent && due.length > 1 && due.every((r) => r.status.text === due[0]!.status.text); const noneSure = !sent && due.length > 1 && due.every((r) => !r.confirmed);
  const same = [allOpen && (due[0]!.status.text === 'Not started' ? 'None is started yet' : `All are ${due[0]!.status.text.toLowerCase()}`), noneSure && (allOpen ? 'the due dates are not confirmed' : 'The due dates are not confirmed')].filter(Boolean).join(', and ');
  // A window that has opened is due now; it is late only after its last day.
  // A window inside one month says the month and the year once.
  const span = (from: string, to: string) => (from.slice(0, 7) === to.slice(0, 7) ? formatDate(from).replace(`, ${from.slice(0, 4)}`, '') + ` to ${dayjs(to).date()}, ${to.slice(0, 4)}` : `${formatDate(from)} to ${formatDate(to)}`);
  const soon = (first: string, last: string) => { if (last < d!.today) return <Status tone="bad">Overdue</Status>; const n = dayjs(first).diff(dayjs(d!.today), 'day'); return n > 7 ? null : <Status tone="warn">{n > 0 ? `Due in ${count(n, 'day')}` : first === last ? 'Due today' : 'Due now'}</Status>; };
  return (
    <ReportsFrame actions={d?.can_edit && (phone ? <MoreActions items={[{ key: 'add', label: 'Add report', onClick: () => setForm({}) }]} /> : <Button type="primary" icon={<Icon name="plus" />} onClick={() => setForm({})}>Add report</Button>)}>
      <div className="ss-list-toolbar"><States value={tab} options={[{ value: 'due', label: 'Due', count: d?.due.length }, { value: 'sent', label: 'Sent', count: d?.sent.length }, { value: 'all', label: 'All reports', count: d?.reports.length }]} /></div>
      {q.error ? <Nothing title="Could not load the required reports" action={<Button onClick={() => void q.refetch()}>Try again</Button>}>{(q.error as Error).message}</Nothing> : !d ? <Skeleton active paragraph={{ rows: 6 }} /> : tab === 'all' ? (
        <Sheet><DataTable<Listed> rowKey={(r) => r.id ?? `${r.name}${r.goes_to}`} dataSource={d.reports} opens={{ run: (r) => (r.path ? navigate(r.path) : r.edit && d.can_edit ? setForm({ rule: r.edit }) : undefined) }} pagination={false} cards={['Goes to', 'Frequency', 'Owner']} locale={{ emptyText: 'No required reports' }} columns={[
          { title: 'Report', dataIndex: 'name', render: (v: string, r) => <div className="rp-name"><b>{v}</b>{!r.active && <Status tone="none">Off</Status>}</div> }, { title: 'Recipient', dataIndex: 'goes_to', width: 200 }, { title: 'Frequency', dataIndex: 'every', width: 150 },
          { title: 'Source of the date', key: 's', width: 300, render: (_, r) => <div className="rq-source">{r.source}{!r.confirmed && <Status tone="warn">Not confirmed</Status>}</div> }, { title: 'Owner', dataIndex: 'owner', width: 170, render: (v: string | null) => <Owner name={v} /> },
        ]} /></Sheet>
      ) : (
        <Sheet>{same && <p className="rp-note ss-gap-bottom">{same[0]!.toUpperCase() + same.slice(1)}.</p>}<DataTable<Line> rowKey="key" dataSource={sent ? d.sent : d.due} opens={{ to: (r) => r.path }} pagination={{ pageSize: 25, hideOnSinglePage: true, showSizeChanger: false }} cards={sent ? ['Period', 'Sent', 'Status'] : ['Due', 'Period', 'Status']} locale={{ emptyText: sent ? 'No sent reports' : 'No reports due' }} columns={[
          { title: 'Report', dataIndex: 'name', render: (v: string, r) => <Link to={r.path} className="ss-row-link">{v}</Link> }, { title: 'Recipient', dataIndex: 'goes_to', width: 200 }, { title: 'Period', dataIndex: 'period', width: 190 },
          { title: 'Due', dataIndex: 'due', width: 230, render: (v: string, r) => phone ? <span className="rq-due">{r.period}, due {formatDate(v)} {!sent && soon(r.due_from ?? v, v)}</span> : <div className="rq-due"><span className="l-nowrap">{r.due_from && r.due_from !== v ? span(r.due_from, v) : formatDate(v)}</span>{' '}{!sent && soon(r.due_from ?? v, v)}{' '}{!sent && !r.confirmed && !noneSure && <Status tone="none">Date not confirmed</Status>}</div> },
          ...(sent ? [{ title: 'Sent', dataIndex: 'sent_on', width: 200, render: (v: string | null, r: Line) => <div className="rq-due">{v ? formatDate(v) : ''}{' '}{v && v > r.due && <Status tone="warn">Late</Status>}</div> }] : []),
          ...(allOpen ? [] : [{ title: 'Status', key: 'st', width: 190, render: (_: unknown, r: Line) => <StateTag s={r.status} /> }]), { title: 'Owner', dataIndex: 'owner', width: 170, render: (v: string | null) => <Owner name={v} /> },
        ]} /></Sheet>
      )}
      {form && d && <ReportForm rule={form.rule} figures={d.figures} onClose={(saved) => { setForm(null); if (saved) void q.refetch(); }} />}
    </ReportsFrame>
  );
}

interface Values { name: string; goes_to: string; payer_id?: string | null; figures?: string | null; every: string; due_kind: string; days?: number | null; date?: string | null; period?: [Dayjs, Dayjs] | null; confirmed: boolean; source?: string; edition?: string; sections: string[]; owner_id?: string | null; active: boolean; checks?: ChecksShown; file?: LayoutShown }
function ReportForm({ rule, figures, onClose }: { rule?: Rule; figures: Answer['figures']; onClose: (saved: boolean) => void }) {
  const { message, modal } = App.useApp(); const { meta } = useMeta(); const [form] = Form.useForm<Values>(); const [busy, setBusy] = useState(false); const [touched, setTouched] = useState(false); const [problem, setProblem] = useState<string | null>(null);
  const every = Form.useWatch('every', form); const kind = Form.useWatch('due_kind', form); const sure = Form.useWatch('confirmed', form); const counted = Form.useWatch('figures', form); const sections = Form.useWatch('sections', form); const once = every === 'once'; const rows = figures.find((f) => f.key === counted)?.rows ?? [];
  const close = () => { if (touched) modal.confirm({ title: 'Discard changes?', okText: 'Discard', cancelText: 'Keep editing', okButtonProps: { danger: true }, onOk: () => onClose(false) }); else onClose(false); };
  const save = async (v: Values) => {
    setBusy(true); setProblem(null); const known = new Map((rule?.sections ?? []).map((s) => [s.label, s])); const day = (i: 0 | 1) => v.period?.[i]?.format('YYYY-MM-DD') ?? null;
    try {
      await act('save_required_report', { id: rule?.id ?? null, name: v.name, goes_to: v.goes_to, payer_id: v.payer_id ?? null, figures: v.figures ?? null, every: v.every, due: v.every === 'once' ? { kind: 'date', date: v.date ?? null, from: day(0), to: day(1) } : { kind: v.due_kind, days: v.due_kind === 'days_after' ? v.days ?? null : null }, confirmed: Boolean(v.confirmed), source: v.source?.trim() || null, edition: v.edition?.trim() || null, sections: v.sections.map((l, i) => known.get(l) ?? { key: slug(l), label: l, ai: i === 0 && v.figures ? 'figures' : 'words' }), owner_id: v.owner_id ?? null, starts_on: rule?.starts_on ?? null, active: v.active, checks: checksOf(v.checks), layout: layoutOf(v.file, new Map(v.sections.map((l) => [l, known.get(l)?.key ?? slug(l)]))) });
      void message.success(rule ? 'Report saved' : 'Report added'); onClose(true);
    } catch (e) {
      const at = (path: string) => (path === 'due' ? (v.every === 'once' ? 'date' : 'due_kind') : path) as keyof Values; const f = e instanceof ApiError ? e.fields : [];
      if (f.length) form.setFields(f.map((x) => ({ name: at(x.path), errors: [x.message] }))); else setProblem(e instanceof Error ? e.message : 'Could not save the report.');
    } finally { setBusy(false); }
  };
  const start = (i: number) => { const x = IDEAS[i]!; form.setFieldsValue({ name: x.name, goes_to: x.goes_to || form.getFieldValue('goes_to'), every: x.every, figures: x.figures ?? null, sections: x.sections }); };
  const initial: Partial<Values> = rule ? { name: rule.name, goes_to: rule.goes_to, payer_id: rule.payer_id, figures: rule.figures, every: rule.every, confirmed: rule.confirmed, owner_id: rule.owner_id, active: rule.active, due_kind: rule.due.kind === 'date' ? 'days_after' : rule.due.kind, days: rule.due.days, date: rule.due.date, period: rule.due.from && rule.due.to ? [dayjs(rule.due.from), dayjs(rule.due.to)] : null, source: rule.source ?? '', edition: rule.edition ?? '', sections: rule.sections.map((s) => s.label), checks: checksShown(rule.checks), file: layoutShown(rule.layout, rule.sections) }
    : { every: 'quarter', due_kind: 'days_after', confirmed: false, active: true, owner_id: meta.user.id, sections: ['What the numbers show'] };
  return (
    <Drawer open size={640} className="ss-form-drawer" title={rule ? 'Edit required report' : 'Add required report'} onClose={close} footer={<div className="rp-foot l-mid l-flex l-g8"><span /><Button onClick={close}>Cancel</Button><Button type="primary" loading={busy} onClick={() => form.submit()}>{rule ? 'Save report' : 'Add report'}</Button></div>}>
      <Notice of={[problem && { tone: 'bad', title: 'The report was not saved', why: problem }]} />
      <Form form={form} layout="vertical" initialValues={initial} onValuesChange={() => setTouched(true)} onFinish={(v) => void save(v)}>
        {!rule && <Form.Item label="Start from"><Select allowClear placeholder="Select" showSearch={searchBox(IDEAS.length)} options={IDEAS.map((x, i) => ({ value: i, label: x.name }))} onChange={(i?: number) => { if (i !== undefined) { start(i); setTouched(true); } }} /></Form.Item>}
        <Form.Item name="name" label="Report" rules={[{ required: true, whitespace: true, min: 3, message: 'Report is required.' }]}><Input maxLength={160} /></Form.Item>
        <div className="rp-pair">
          <Form.Item name="payer_id" label="Health plan" extra="Figures then count only this plan’s members."><LookupInput object="payer" onPick={(name) => { if (name) form.setFieldValue('goes_to', name); }} /></Form.Item>
          <Form.Item name="goes_to" label="Recipient" rules={[{ required: true, whitespace: true, message: 'Recipient is required.' }]}><Input maxLength={160} /></Form.Item>
        </div>
        <Form.Item name="figures" label="Figures"><Select allowClear placeholder="No figures" showSearch={searchBox(figures.length)} options={figures.map((f) => ({ value: f.key, label: f.label }))} /></Form.Item>
        <Form.Item name="sections" label="Sections" rules={[{ required: true, message: 'Sections are required.' }]} extra="Type a name and press Enter."><Select mode="tags" open={false} suffix={null} /></Form.Item>
        <ChecksInput rows={rows} />
        <Form.Item name="every" label="Frequency" rules={[{ required: true, message: 'Frequency is required.' }]}><Choose options={EVERY} /></Form.Item>
        {once ? (
          <div className="rp-pair">
            {counted && <Form.Item name="period" label="Period" rules={[{ required: true, message: 'Period is required.' }]}><DatePicker.RangePicker className="ss-full" format={DATE_FORMATS} /></Form.Item>}
            <Form.Item name="date" label="Due date" rules={[{ required: true, message: 'Due date is required.' }]}><DateInput /></Form.Item>
          </div>
        ) : (
          <div className="rp-pair">
            <Form.Item name="due_kind" label="Due" rules={[{ required: true, message: 'Due is required.' }]}><Select options={DUE} showSearch={false} /></Form.Item>
            {kind === 'days_after' && <Form.Item name="days" label="Days after the period" rules={[{ required: true, message: 'Days after the period is required.' }]}><InputNumber min={0} max={366} precision={0} className="ss-full" /></Form.Item>}
          </div>
        )}
        <LayoutInput rows={rows} sections={sections ?? []} />
        <Form.Item name="edition" label="Guide and edition"><Input maxLength={200} placeholder="ECM Policy Guide, September 2026" /></Form.Item>
        <Form.Item name="confirmed" valuePropName="checked"><Checkbox>The source states this date</Checkbox></Form.Item>
        <Form.Item name="source" label="Source" dependencies={['confirmed']} rules={[{ required: sure, whitespace: true, message: 'Source is required.' }]}><Input maxLength={400} placeholder="Contract, law or guide, with the page" /></Form.Item>
        <Form.Item name="owner_id" label="Owner"><UserInput /></Form.Item>
        {rule && <Form.Item name="active" label="On the schedule" valuePropName="checked"><Switch /></Form.Item>}
      </Form>
    </Drawer>
  );
}
