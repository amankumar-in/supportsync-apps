// Chart audits: starting one, answering the checklist chart by chart, and the results over a period.
// Precedent: the chart review sampling of Credible and the tracer audits of MedTrainer (one chart at a time, the questions beside its findings).
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Drawer, Form, Input, InputNumber, Select } from 'antd';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { agencyToday, formatDateTime } from '../../lib/format';
import { listRecords } from '../../lib/records';
import { useMeta } from '../../lib/meta';
import { DataTable } from '../../platform/DataTable';
import { DateInput, UserInput } from '../../platform/FieldInput';
import { recordPath } from '../../platform/FieldValue';
import { LeftOut } from '../../platform/LeftOut';
import { ListInput } from '../../platform/ListInput';
import { Choose, searchBox } from '../../ui/Choose';
import { MoreActions, Section, Status } from '../../ui/Page';
import { act } from '../cards/data';
import { RecordSelect } from '../calendar/shared';
import { Ask } from '../programs/Ask';
import { FormPanel, need, type Values } from '../programs/FormPanel';

type Answer = 'met' | 'partly' | 'not_met' | 'na';
interface Tally { met: number; partly: number; not_met: number; na: number; score: number | null }
interface Chart { id: string; open: boolean; episode_id?: string; member_id?: string; episode?: string; member?: string; member_number?: string; program?: string | null; staff?: string | null; own?: boolean; answers: Record<string, Answer>; findings?: string | null; reviewed_at: string | null; reviewed_by_name?: string | null; score: number | null }
interface View { questions: string[]; may_review: boolean; may_change: boolean; charts: Chart[]; by_question: Array<Tally & { question: string }> }
const ANSWERS: Array<{ value: Answer; label: string }> = [{ value: 'met', label: 'Met' }, { value: 'partly', label: 'Partly' }, { value: 'not_met', label: 'Not met' }, { value: 'na', label: 'N/A' }];
const percent = (n: number | null) => (n === null ? '' : `${n}%`);

const useChecklists = () => useQuery({ queryKey: ['records', 'chart_checklist', 'active'], queryFn: () => listRecords('chart_checklist', { pageSize: 200, filters: [{ field: 'active', op: 'eq', value: true }] }) });
export function StartAudit({ onClose }: { onClose: () => void }) {
  const navigate = useNavigate(); const { meta } = useMeta(); const lists = useChecklists(); const rows = lists.data?.records ?? []; const today = agencyToday(); const first = `${today.slice(0, 7)}-01`;
  const start = async (v: Values) => { const made = await act<{ audit_id: string }>('start_chart_audit', { ...v, due_on: v.due_on || null, program_id: v.program_id || null, staff_id: v.staff_id || null, episode_ids: v.episode_ids ?? null }); navigate(`/compliance/audits/${made.audit_id}`); };
  return (
    <FormPanel title="Start chart audit" ok="Start audit" done="Audit started" onClose={onClose} run={start} initial={{ checklist_id: rows.length === 1 ? rows[0]!.id : undefined, draw: 'random', cases: 'open', per: 'total', sample: 10, from: first, to: today, reviewer_id: meta.user.id }}>
      <Form.Item name="checklist_id" label="Checklist" rules={need('Checklist')} extra={!lists.isLoading && !rows.length ? 'No checklist is in use yet. Add one under Checklists first.' : undefined}><Select loading={lists.isLoading} showSearch={searchBox(rows.length)} placeholder="Select" options={rows.map((r) => ({ value: r.id, label: String(r.name) }))} /></Form.Item>
      <Form.Item name="draw" label="Charts chosen"><Choose options={[{ value: 'random', label: 'At random' }, { value: 'targeted', label: 'By hand' }]} /></Form.Item>
      <div className="cp-pair"><Form.Item name="from" label="From date" rules={need('From date')}><DateInput /></Form.Item><Form.Item name="to" label="To date" rules={need('To date')}><DateInput /></Form.Item></div>
      <Form.Item noStyle dependencies={['draw']}>{({ getFieldValue }) => (getFieldValue('draw') === 'targeted'
        ? <Form.Item name="episode_ids" label="Episodes" rules={need('Episodes')}><ListInput listOf="episode" placeholder="Search Episodes" /></Form.Item>
        : <>
          <Form.Item name="cases" label="Draw from Episodes"><Choose options={[{ value: 'open', label: 'Open' }, { value: 'enrolled', label: 'Enrolled' }, { value: 'closed', label: 'Closed' }]} /></Form.Item>
          <div className="cp-pair"><Form.Item name="sample" label="Charts" rules={need('Charts')}><InputNumber min={1} max={100} precision={0} className="ss-full" /></Form.Item><Form.Item name="per" label="For"><Select options={[{ value: 'total', label: 'The whole audit' }, { value: 'staff', label: 'Each lead care manager' }, { value: 'program', label: 'Each program' }]} /></Form.Item></div>
          <Form.Item name="program_id" label="Program"><RecordSelect object="program" placeholder="All programs" /></Form.Item>
          <Form.Item name="staff_id" label="Lead care manager"><UserInput placeholder="Everyone" /></Form.Item>
        </>)}</Form.Item>
      <Form.Item name="reviewer_id" label="Reviewer" rules={need('Reviewer')} extra="Episodes the reviewer leads are left out."><UserInput /></Form.Item>
      <Form.Item name="due_on" label="Due date"><DateInput /></Form.Item>
      <LeftOut what="Restricted Episodes are not drawn." />
    </FormPanel>
  );
}

/** The charts of one audit, and what the answers add up to. */
export function AuditCharts({ id }: { id: string }) {
  const q = useQuery({ queryKey: ['compliance', 'audit', id], queryFn: () => act<View>('show_chart_audit', { audit_id: id }) }); const [at, setAt] = useState<string | null>(null); const [replacing, setReplacing] = useState<string | null>(null);
  const v = q.data; const charts = v?.charts ?? []; const chart = charts.find((c) => c.id === at);
  const after = () => { const left = charts.filter((c) => c.open && !c.own && !c.reviewed_at && c.id !== at); setAt(left[0]?.id ?? null); };
  return (
    <>
      <Section title="Charts" count={charts.length}>
        <DataTable<Chart> rowKey="id" loading={q.isLoading} dataSource={charts} pagination={{ pageSize: 50, hideOnSinglePage: true }} opens={{ run: (c) => c.open && setAt(c.id) }} cards={['Review', 'Score']} locale={{ emptyText: 'No charts' }} columns={[
          { title: 'Member', render: (_, c) => (c.open ? <strong>{c.member}</strong> : <span className="cp-quiet">Restricted</span>) }, { title: 'Episode', dataIndex: 'episode' }, { title: 'Program', dataIndex: 'program' }, { title: 'Lead care manager', dataIndex: 'staff' },
          { title: 'Review', render: (_, c) => (c.reviewed_at ? <Status tone="good">Reviewed</Status> : Object.keys(c.answers).length ? <Status tone="info">Started</Status> : <Status tone="none">Not started</Status>) }, { title: 'Score', render: (_, c) => (c.reviewed_at ? percent(c.score) : '') },
          { title: '', width: 56, render: (_, c) => (v?.may_change && !c.reviewed_at ? <MoreActions items={[{ key: 'replace', label: 'Replace chart', onClick: () => setReplacing(c.id) }]} /> : null) },
        ]} />
      </Section>
      {(v?.by_question ?? []).some((x) => x.met + x.partly + x.not_met + x.na > 0) && <Section title="Results by question"><Results rows={v!.by_question.map((x) => ({ ...x, name: x.question }))} first="Question" /></Section>}
      {chart && v && <ReviewChart key={chart.id} chart={chart} view={v} onClose={() => setAt(null)} onDone={after} />}
      {replacing && <Ask title="Replace this chart?" ok="Replace chart" done="Chart replaced" onClose={() => setReplacing(null)} run={(x) => act('replace_audit_chart', { chart_id: replacing, ...x })}><p>It leaves the audit, and another one is drawn at random.</p><Form.Item name="reason" label="Reason" rules={need('Reason')}><Input.TextArea autoSize={{ minRows: 2 }} maxLength={500} /></Form.Item></Ask>}
    </>
  );
}

function ReviewChart({ chart, view, onClose, onDone }: { chart: Chart; view: View; onClose: () => void; onDone: () => void }) {
  const [form] = Form.useForm(); const { message, modal } = App.useApp(); const client = useQueryClient(); const [busy, setBusy] = useState<'draft' | 'done' | null>(null); const [dirty, setDirty] = useState(false);
  const locked = !view.may_review || chart.own === true; const values = (Form.useWatch([], form) ?? {}) as { answers?: Record<string, Answer>; findings?: string }; const answered = Object.values(values.answers ?? {}).filter(Boolean).length;
  const save = async (done: boolean) => {
    const v = form.getFieldsValue() as { answers?: Record<string, Answer | undefined>; findings?: string }; setBusy(done ? 'done' : 'draft');
    try { await act('save_chart_review', { chart_id: chart.id, answers: Object.fromEntries(Object.entries(v.answers ?? {}).filter(([, a]) => a)), findings: v.findings || null, done }); await client.invalidateQueries({ queryKey: ['compliance'] }); void message.success(done ? 'Chart reviewed' : 'Saved'); if (done) onDone(); else onClose(); }
    catch (e) { void message.error(e instanceof Error ? e.message : 'Could not save. Try again.'); } finally { setBusy(null); }
  };
  const close = () => (dirty ? modal.confirm({ title: 'Discard changes?', okText: 'Discard', okButtonProps: { danger: true }, cancelText: 'Keep editing', onOk: onClose }) : onClose());
  return (
    <Drawer open size={640} title={chart.member} className="ss-form-drawer" onClose={close} footer={<div className="ss-drawer-footer"><Button onClick={close}>{locked ? 'Close' : 'Cancel'}</Button>{!locked && <><Button data-saves loading={busy === 'draft'} onClick={() => void save(false)}>Save and finish later</Button><Button type="primary" loading={busy === 'done'} onClick={() => void save(true)}>Finish chart</Button></>}</div>}>
      <p className="cp-quiet"><Link to={recordPath('episode', chart.episode_id!)} target="_blank">{chart.episode}</Link>{chart.program ? `, ${chart.program}` : ''}{chart.staff ? `, ${chart.staff}` : ''}</p>
      {chart.own && <p>You lead this Episode, so another person must review it.</p>}{chart.reviewed_at && <p className="cp-quiet">Reviewed by {chart.reviewed_by_name}, {formatDateTime(chart.reviewed_at)}</p>}
      <Form form={form} layout="vertical" disabled={locked} initialValues={{ answers: chart.answers, findings: chart.findings ?? undefined }} onValuesChange={() => setDirty(true)}>
        {view.questions.map((text, i) => <Form.Item key={i} name={['answers', String(i)]} label={text}><Choose options={ANSWERS} disabled={locked} label={text} /></Form.Item>)}
        <Form.Item name="findings" label="Findings" extra="What is missing, and where."><Input.TextArea autoSize={{ minRows: 3, maxRows: 12 }} maxLength={8000} /></Form.Item>
        {!locked && <p className="cp-quiet">{answered} of {view.questions.length} answered</p>}
      </Form>
    </Drawer>
  );
}

function Results({ rows, first, charts }: { rows: Array<Tally & { name: string; charts?: number }>; first: string; charts?: boolean }) {
  return <DataTable rowKey="name" dataSource={rows} opens={null} pagination={{ pageSize: 50, hideOnSinglePage: true }} cards={['Met', 'Not met']} locale={{ emptyText: 'No results' }} columns={[
    { title: first, dataIndex: 'name', render: (x: string) => <strong className="cp-wrap">{x}</strong> }, ...(charts ? [{ title: 'Charts', dataIndex: 'charts' }] : []), { title: 'Met', render: (_: unknown, x: Tally) => percent(x.score) }, { title: 'Partly met', dataIndex: 'partly' }, { title: 'Not met', dataIndex: 'not_met' }, { title: 'Not applicable', dataIndex: 'na' },
  ]} />;
}
const BY = [['staff', 'Lead care manager'], ['program', 'Program'], ['question', 'Question'], ['audit', 'Audit']] as const;
export function AuditResults() {
  const today = agencyToday(); const [from, setFrom] = useState(`${today.slice(0, 4)}-01-01`); const [to, setTo] = useState(today); const [by, setBy] = useState<string>('staff'); const [list, setList] = useState<string | null>(null); const lists = useChecklists();
  const q = useQuery({ queryKey: ['compliance', 'audit-results', from, to, by, list], queryFn: () => act<{ charts: number; rows: Array<Tally & { name: string; charts: number }> }>('show_chart_audit_results', { from, to, by, checklist_id: list }), enabled: Boolean(from && to) });
  return (
    <>
      <div className="cp-bar cp-dates"><DateInput value={from} onChange={(v) => v && setFrom(String(v))} aria-label="From date" /><DateInput value={to} onChange={(v) => v && setTo(String(v))} aria-label="To date" />
        <Select aria-label="Count by" value={by} onChange={setBy} options={BY.map(([value, label]) => ({ value, label: `By ${label.toLowerCase()}` }))} popupMatchSelectWidth={false} />
        <Select aria-label="Checklist" allowClear placeholder="All checklists" value={list} onChange={(v) => setList(v ?? null)} options={(lists.data?.records ?? []).map((r) => ({ value: r.id, label: String(r.name) }))} popupMatchSelectWidth={false} className="cp-filter" /></div>
      <Section title="Completed audits" count={q.data?.charts}><Results rows={q.data?.rows ?? []} first={BY.find(([k]) => k === by)![1]} charts /></Section>
      <LeftOut />
    </>
  );
}
