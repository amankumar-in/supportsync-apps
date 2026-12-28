// Changes that a second Operator decides: exactly what will change, for how many agencies, who asked and why, and everything decided about it so far.
// Precedents: GitHub's required review, Google Workspace's multi-party approval.
import { App, Button, Drawer, Form, Input, Modal, Timeline } from 'antd';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { count, formatDate, formatDateTime } from '../../lib/format';
import { DataTable } from '../../platform/DataTable';
import { ListViews } from '../../ui/ListBar';
import { Facts, Notice, Page, Section, type Tone } from '../../ui/Page';
import { useConsole } from '../api';
import { PageHead, Problem, ListCard, QueryState, Status } from '../bits';
import { useSave } from '../useSave';

type State = 'waiting' | 'applying' | 'done' | 'refused' | 'withdrawn' | 'failed' | 'expired';
interface Approval { id: string; kindLabel: string; title: string; summary: string; changes: Array<{ what: string; before?: string | null; after?: string | null }>; agency: string | null; reach: number; state: State; reason: string | null; askedBy: string; askedAt: string; decidedBy: string | null; decidedAt: string | null; result: string | null; own: boolean; mayDecide: boolean; mayWithdraw: boolean; why: string | null; needs: string | null; approvers: string[]; expiresAt: string | null }
interface One extends Approval { history: Array<{ at: string; by: string; what: string; reason: string | null }> }
const STATE: Record<State, [string, Tone]> = { waiting: ['Waiting', 'warn'], applying: ['Being applied', 'info'], done: ['Approved', 'good'], refused: ['Not approved', 'none'], withdrawn: ['Taken back', 'none'], failed: ['Could not be applied', 'bad'], expired: ['Ran out', 'none'] };
const OPEN: State[] = ['waiting', 'applying', 'failed']; const ROOT = '/api/console/approvals';
const reachOf = (a: Approval) => a.agency ?? (a.reach ? count(a.reach, 'agency', 'agencies') : 'All agencies');

export function ApprovalsPage() {
  const query = useConsole<{ approvals: Approval[] }>(['approvals'], ROOT); const [params, setParams] = useSearchParams(); const past = params.get('show') === 'decided'; const id = params.get('id');
  const put = (key: string, value: string | null) => setParams((p) => { if (value) p.set(key, value); else p.delete(key); return p; }, { replace: true });
  return (
    <Page cards sheet className="lk">
      <PageHead title="Approvals" />
      <QueryState query={query}>{({ approvals }) => { const open = approvals.filter((a) => OPEN.includes(a.state)); return <>
        <ListViews label="Approvals" items={[{ key: 'waiting', label: 'Waiting', count: open.length, on: !past, onPick: () => put('show', null) }, { key: 'decided', label: 'Decided', on: past, onPick: () => put('show', 'decided') }]} />
        <ListCard><DataTable<Approval> rowKey="id" pagination={{ pageSize: 50, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} cards={['State', 'Agencies', 'Asked by']} dataSource={past ? approvals.filter((a) => !OPEN.includes(a.state)) : open} opens={{ run: (a) => put('id', a.id) }} locale={{ emptyText: past ? 'Nothing was decided in the last 90 days' : 'Nothing waits for approval' }} columns={[
          { title: 'Change', render: (_, a) => <div className="pc-wrap"><strong>{a.title}</strong><div className="pc-quiet">{a.kindLabel}</div></div> },
          { title: 'State', render: (_, a) => <Status tone={STATE[a.state][1]}>{STATE[a.state][0]}</Status> }, { title: 'Agencies', render: (_, a) => reachOf(a) },
          { title: 'Asked by', render: (_, a) => <>{a.askedBy}<div className="pc-quiet">{formatDate(a.askedAt)}</div></> }, ...(past ? [{ title: 'Decided by', render: (_: unknown, a: Approval) => (a.decidedBy ? <>{a.decidedBy}<div className="pc-quiet">{formatDate(a.decidedAt)}</div></> : '') }] : []),
        ]} /></ListCard>
      </>; }}</QueryState>
      {id && <Record key={id} id={id} onClose={() => put('id', null)} />}
    </Page>
  );
}

function Record({ id, onClose }: { id: string; onClose: () => void }) {
  const query = useConsole<One>(['approvals', id], `${ROOT}/${id}`, { retry: false }); const { save, busy, problem, clear } = useSave(); const { message } = App.useApp(); const [refusing, setRefusing] = useState(false); const [form] = Form.useForm(); const a = query.data;
  // The answer is not "Approved" when it could not be applied; the page then says why.
  const approve = async () => { const r = await save<{ state: State }>(`${ROOT}/${id}/approve`, 'POST', {}, ''); if (r?.state === 'done') void message.success('Approved'); };
  const refuse = async (v: { reason: string }) => { if (await save(`${ROOT}/${id}/refuse`, 'POST', v, 'Not approved')) setRefusing(false); };
  return (
    <Drawer open size={960} title={a?.title ?? 'Approval'} onClose={onClose} footer={a && (a.mayDecide || a.mayWithdraw) ? <div className="ss-drawer-footer">
      <Button onClick={onClose}>Cancel</Button>
      {a.mayWithdraw && <Button loading={busy} onClick={() => void save(`${ROOT}/${id}/withdraw`, 'POST', {}, 'Taken back')}>Take back</Button>}
      {a.mayDecide && <><Button disabled={busy} onClick={() => { clear(); form.resetFields(); setRefusing(true); }}>Do not approve</Button><Button type="primary" loading={busy && !refusing} onClick={() => void approve()}>{a.state === 'failed' ? 'Try again' : 'Approve'}</Button></>}
    </div> : null}>
      {!refusing && <Problem error={problem} />}
      <QueryState query={query}>{(r) => { const open = r.state === 'waiting' || r.state === 'failed'; return <>
        <Notice of={[r.state === 'failed' && { tone: 'bad', title: 'It could not be applied', why: r.result },
          open && !r.approvers.length && { tone: 'warn', title: 'Nobody else can approve this', why: r.needs ? `Another Operator needs the permission: ${r.needs}.` : r.why, action: <Link to="/console/operators">Open Operators</Link> },
          open && !r.mayDecide && r.approvers.length > 0 && { tone: 'info', title: r.own ? 'Somebody else has to approve this' : r.why, why: `Can approve: ${r.approvers.join(', ')}` }]} />
        <Facts items={[['State', <Status key="s" tone={STATE[r.state][1]}>{STATE[r.state][0]}</Status>], ['Kind', r.kindLabel], ['Agencies', reachOf(r)], ['Asked by', `${r.askedBy}, ${formatDateTime(r.askedAt)}`], r.reason && ['Reason', r.reason], open && r.expiresAt && ['Runs out', formatDate(r.expiresAt)], r.state === 'done' && r.result && ['Result', r.result]]} />
        <Section title="What will change" count={r.changes.length || undefined}>
          <p>{r.summary}</p>
          {r.changes.length > 0 && <DataTable rowKey={(c) => r.changes.indexOf(c)} size="small" pagination={{ pageSize: 50, hideOnSinglePage: true }} opens={null} dataSource={r.changes} cards={['Before', 'After']} columns={[{ title: 'What', render: (_, c) => <strong>{c.what}</strong> }, { title: 'Before', render: (_, c) => c.before ?? 'Nothing' }, { title: 'After', render: (_, c) => c.after ?? 'Nothing' }]} />}
        </Section>
        <Section title="History"><Timeline items={r.history.map((h) => ({ content: <>{h.what}{h.reason && <div>{h.reason}</div>}<div className="pc-quiet">{h.by}, {formatDateTime(h.at)}</div></> }))} /></Section>
      </>; }}</QueryState>
      <Modal open={refusing} title="Do not approve" okText="Do not approve" confirmLoading={busy} onOk={() => form.submit()} onCancel={() => setRefusing(false)} destroyOnHidden><Problem error={problem} />
        <Form form={form} layout="vertical" onFinish={(v: { reason: string }) => void refuse(v)}><Form.Item name="reason" label="Reason" rules={[{ required: true, whitespace: true, message: 'Reason is required.' }]}><Input.TextArea autoFocus autoSize={{ minRows: 3, maxRows: 8 }} maxLength={1000} /></Form.Item></Form>
      </Modal>
    </Drawer>
  );
}
