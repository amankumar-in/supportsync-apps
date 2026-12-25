// Console › Controls › AI: the version that answers now, its test runs, and the approval that lets agencies with real members use it. Precedent: LaunchDarkly's approval of a change.
import { Alert, Button, Drawer, Form, Input, Modal, Popconfirm } from 'antd';
import { useState } from 'react';
import { count, formatDate, formatDateTime } from '../../lib/format';
import { DataTable } from '../../platform/DataTable';
import { Lead, Status } from '../../ui/Page';
import { useConsole, useOperator } from '../api';
import { Problem, QueryState } from '../bits';
import { useSave } from '../useSave';

interface Result { key: string; result: 'passed' | 'failed' | 'skipped'; said: string; ms: number }
interface Run { id: string; model: string; config: string; knowledge: string | null; status: 'running' | 'passed' | 'failed' | 'stopped'; started_by_name: string; started_at: string; ended_at: string | null; cases: Result[]; error: string | null; approved_by_name: string | null; approved_at: string | null; approval_note: string | null }
interface Data { current: { model: string; config: string; knowledge: string | null; provider: string; connected: boolean; away: { why: string; since: string; next: string } | null; approved: Run | null }; runs: Run[]; cases: Array<{ key: string; name: string; kind: string; must: boolean }> }
const STATE = { running: ['Running', 'info'], passed: ['Passed', 'good'], failed: ['Failed', 'bad'], stopped: ['Stopped', 'warn'] } as const;
const score = (r: Run) => `${r.cases.filter((c) => c.result === 'passed').length} of ${r.cases.length}`;

export function AiVersions() {
  const running = (d: Data | undefined) => d?.runs.some((r) => r.status === 'running'); const query = useConsole<Data>(['ai'], '/api/console/ai', { refetchInterval: (q) => (running(q.state.data) ? 5000 : false) }); const me = useOperator().data; const may = Boolean(me?.keys.includes('readiness.manage') && !me.scopeAgencyId);
  const { save, busy, problem, clear } = useSave(); const [open, setOpen] = useState<string | null>(null); const [asking, setAsking] = useState<Run | null>(null); const [form] = Form.useForm<{ note?: string }>();
  return (
    <QueryState query={query}>{(d) => {
      const mine = d.runs.filter((r) => r.model === d.current.model && r.config === d.current.config); const ready = !d.current.approved && mine.find((r) => r.status === 'passed'); const shown = d.runs.find((r) => r.id === open); const missed = asking ? asking.cases.filter((c) => c.result !== 'passed').length : 0;
      const start = may && !running(d) && <Popconfirm title="Run the evaluation?" description={`${count(d.cases.length, 'question')} will be sent to the AI service. It takes a few minutes.`} okText="Run evaluation" onConfirm={() => void save('/api/console/ai/evaluations', 'POST', {}, 'Evaluation started')}><Button type={ready || d.current.approved ? 'default' : 'primary'} disabled={!d.current.connected || d.current.away !== null} loading={busy}>Run evaluation</Button></Popconfirm>;
      return (
        <>
          {!asking && <Problem error={problem} />}
          <Lead icon={d.current.approved ? 'check' : 'warning'} tone={d.current.approved ? 'good' : 'warn'} title={d.current.approved ? 'This version is approved' : ready ? 'This version passed and awaits approval' : mine.some((r) => r.status === 'running') ? 'This version is being evaluated' : 'This version is not approved'}
            actions={<>{start}{ready && may && <Button type="primary" onClick={() => { clear(); setAsking(ready); }}>Approve version</Button>}</>}>
            {d.current.provider}, {d.current.model}, version {d.current.config}{d.current.knowledge && `, guidance library of ${formatDate(d.current.knowledge)}`}.{d.current.approved ? ` Approved by ${d.current.approved.approved_by_name}, ${formatDateTime(d.current.approved.approved_at)}.` : ' Agencies with real members can’t use AI until it is approved.'}{!d.current.connected && ' The AI service is not connected.'}
          </Lead>
          {d.current.away && <Alert type="error" showIcon className="ss-gap-top" title={`${d.current.away.why}.`} description={`Since ${formatDateTime(d.current.away.since)}. All AI calls are stopped. The service is asked again at ${formatDateTime(d.current.away.next)}. Messages that need a check for danger go to the care team meanwhile.`} />}
          <DataTable<Run> className="ss-gap-top" cards={['Version', 'Result', 'Passed']} rowKey="id" dataSource={d.runs} opens={{ run: (r) => setOpen(r.id) }} pagination={{ pageSize: 25, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} locale={{ emptyText: 'No evaluations' }} columns={[
            { title: 'Started', render: (_, r) => <strong>{formatDateTime(r.started_at)}</strong> }, { title: 'Version', dataIndex: 'config' }, { title: 'Model', dataIndex: 'model' }, { title: 'Guidance library of', render: (_, r) => formatDate(r.knowledge) }, { title: 'Result', render: (_, r) => <Status tone={STATE[r.status][1]}>{STATE[r.status][0]}</Status> }, { title: 'Passed', align: 'right', render: (_, r) => (r.cases.length ? score(r) : '') }, { title: 'Started by', dataIndex: 'started_by_name' }, { title: 'Approved by', render: (_, r) => r.approved_by_name ?? '' }]} />
          <Drawer open={Boolean(shown)} size={960} title={shown ? `Evaluation of ${formatDateTime(shown.started_at)}` : ''} onClose={() => setOpen(null)}>{shown && <>
            {shown.error && <Alert type="error" showIcon title={shown.error} className="ss-gap-bottom" />}{shown.approval_note && <p>{shown.approved_by_name}: {shown.approval_note}</p>}
            <DataTable<Result> rowKey="key" opens={null} pagination={false} dataSource={shown.cases} expandable={{ rowExpandable: (c) => Boolean(c.said), expandedRowRender: (c) => <p className="pc-wrap">{c.said}</p> }} locale={{ emptyText: 'No answers yet' }} columns={[
              { title: 'Question', render: (_, c) => <strong>{d.cases.find((x) => x.key === c.key)?.name ?? c.key}</strong> }, { title: 'Checks', render: (_, c) => d.cases.find((x) => x.key === c.key)?.kind ?? '' }, { title: 'Result', render: (_, c) => <Status tone={c.result === 'passed' ? 'good' : c.result === 'skipped' ? 'none' : 'bad'}>{c.result === 'passed' ? 'Passed' : c.result === 'skipped' ? 'Not asked' : 'Failed'}</Status> }, { title: 'Must pass', render: (_, c) => (d.cases.find((x) => x.key === c.key)?.must ? 'Yes' : 'No') }]} /></>}</Drawer>
          <Modal open={Boolean(asking)} title="Approve version" okText="Approve version" confirmLoading={busy} onOk={() => form.submit()} onCancel={() => setAsking(null)} destroyOnHidden><Problem error={problem} />
            {asking && <p>{score(asking)} questions passed. After approval, agencies with real members can use version {asking.config}.</p>}
            <Form form={form} layout="vertical" preserve={false} onFinish={async (v) => { if (await save(`/api/console/ai/evaluations/${asking!.id}/approve`, 'POST', { note: v.note ?? '' }, 'Version approved')) setAsking(null); }}><Form.Item name="note" label={missed ? 'Why it can be used with the questions that did not pass' : 'Note'} rules={missed ? [{ required: true, whitespace: true, message: 'Reason is required.' }] : []}><Input.TextArea maxLength={1000} /></Form.Item></Form></Modal>
        </>
      );
    }}</QueryState>
  );
}
