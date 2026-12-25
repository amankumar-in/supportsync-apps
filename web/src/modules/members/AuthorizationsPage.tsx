// Authorizations to work on: where each one stands, what is left, and the services given without one. Precedent: the prior
// authorization worklists of athenahealth and Waystar: one row per authorization, its state, its clock and its owner.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Form, Input, Modal, Select } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { api, ApiError } from '../../lib/api';
import { formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DataTable } from '../../platform/DataTable';
import { DateInput, UserInput } from '../../platform/FieldInput';
import { Choose } from '../../ui/Choose';
import { Cut, ListHead, ListSearch, Named, ViewSwitch } from '../../ui/ListBar';
import { count, DeadlineTag, MoreFilters, usePhone } from '../billing/shared';
import { MoreActions, Nothing, Notice, Page, Status } from '../../ui/Page';
import { act } from '../cards/data';
import { useSaveRows } from '../../platform/save-rows';
import { STATE, StateTag, type State } from './AuthorizationHead';
import { AuthorizationReminders } from './AuthorizationRenewal';
import { PlanFileAuthorizations, usePlanFileAuthorizations } from './PlanFileAuthorizations';
import '../../styles/members.css';

interface Row { id: string; number: string; member_id: string; member: string; payer: string; type: string | null; state: State; reference: string | null; start: string | null; end: string | null; approved: number | null; used: number; booked?: number | null; left?: number | null; runs_out?: string | null; days_left: number | null; due: string | null; owner: string | null; closed: boolean; renewed: boolean; coverage_ended_on: string | null; imported?: boolean }
interface Outside { id: string; member_id: string; member: string; payer: string; on: string; age: number; why: string; line_id: string; charge: string; owner: string | null; note_id?: string | null }
interface Work { rows: Row[]; outside: Outside[]; today: string; can_clear: boolean; settings: { alertDays: number[]; unitPercent: number } }
type Show = 'file' | 'waiting' | 'attention' | 'active' | 'ended' | 'denied' | 'outside';
/** What still needs somebody: an open case whose authorization is ending, low, used up, lapsed or expired and not renewed. */
const TEST: Record<Exclude<Show, 'outside' | 'file'>, (r: Row) => boolean> = {
  waiting: (r) => ['draft', 'waiting', 'more_info'].includes(r.state), attention: (r) => !r.closed && !r.renewed && (['low_units', 'ending', 'used_up', 'lapsed', 'expired'].includes(r.state) || Boolean(r.coverage_ended_on) || r.imported === true),
  active: (r) => ['active', 'low_units', 'ending', 'future'].includes(r.state), ended: (r) => ['used_up', 'lapsed', 'expired'].includes(r.state), denied: (r) => ['denied', 'cancelled', 'withdrawn', 'replaced'].includes(r.state),
};
const said = (e: unknown) => (e instanceof ApiError ? e.message : 'Not saved. Try again.');

export function AuthorizationsPage() {
  const [params, setParams] = useSearchParams(); const [mine, setMine] = useState(false); const [q, setQ] = useState(''); const [clearing, setClearing] = useState<Outside | null>(null); const [picked, setPicked] = useState<string[]>([]); const [assigning, setAssigning] = useState(false); const [settings, setSettings] = useState(false); const { can, option } = useMeta(); const { message } = App.useApp(); const client = useQueryClient(); const [form] = Form.useForm(); const [busy, setBusy] = useState(false);
  const work = useQuery({ queryKey: ['authorizations', 'worklist', mine], queryFn: () => api<Work>(`/api/authorizations/worklist${mine ? '?mine=1' : ''}`) }); const files = usePlanFileAuthorizations(); const d = work.data;
  const show = (['file', 'waiting', 'attention', 'active', 'ended', 'denied', 'outside'].includes(params.get('show') ?? '') ? params.get('show') : 'attention') as Show;
  const find = q.trim().toLowerCase(); const hit = (r: { member: string; payer: string; number?: string; reference?: string | null }) => !find || [r.member, r.payer, r.number, r.reference].some((x) => String(x ?? '').toLowerCase().includes(find));
  const n = (k: Show) => (k === 'file' ? files.data?.rows.length : k === 'outside' ? d?.outside.length : d?.rows.filter(TEST[k as Exclude<Show, 'outside' | 'file'>]).length) ?? 0; 
  const rows = show === 'file' || show === 'outside' ? [] : (d?.rows ?? []).filter(TEST[show]).filter(hit); const view = (key: Show, name: string, late?: boolean) => ({ key, name, late, count: n(key) });
  // The member is the name of an authorization; what is wrong with it takes the wide column.
  const owner = (name: string | null | undefined) => name ?? <Status tone="warn">Unassigned</Status>;
  // A phone row is two lines: how it stands at the right, and under the name how long it still runs.
  const phone = usePhone(); const left = (r: Row) => (r.days_left !== null && r.days_left >= 0 && r.days_left <= 60 ? `${count(r.days_left, 'day')} left` : null);
  const units = (r: Row) => (r.approved === null ? null : `${count(Math.max(0, r.left ?? r.approved - r.used), 'unit')} left`);
  // A state that every row would repeat is said once, beside the count.
  const one = rows.length > 1 && new Set(rows.map((r) => r.state)).size === 1 ? rows[0]!.state : null;
  const whose = <Choose label="Whose" value={mine ? 'mine' : 'all'} onChange={(v) => setMine(v === 'mine')} options={[{ value: 'all', label: 'All' }, { value: 'mine', label: 'Mine' }]} />;
  const columns: ColumnsType<Row> = [
    { title: 'Member', key: 'm', sorter: (a, b) => a.member.localeCompare(b.member), render: (_, r) => <Named name={<Link to={`/o/member/${r.member_id}`}>{r.member}</Link>} number={r.number} /> },
    { title: 'Status', key: 's', className: 'ls-wide', render: (_, r) => <>{(!one || phone) && <StateTag state={r.state} />}{r.coverage_ended_on && <> <Status tone="bad">Coverage ended</Status></>}{r.imported && <> <Status tone="warn">Imported, not confirmed</Status></>}{!phone && left(r) && <span className="bl-under">{left(r)}</span>}</> },
    { title: 'Units used', key: 'u', align: 'right', render: (_, r) => (r.approved === null ? '' : `${r.used} of ${r.approved}`) },
    ...(show === 'active' ? [{ title: 'Booked', align: 'right' as const, render: (_: unknown, r: Row) => r.booked ?? '' }, { title: 'Left', align: 'right' as const, render: (_: unknown, r: Row) => r.left ?? '' }, { title: 'Units run out about', render: (_: unknown, r: Row) => formatDate(r.runs_out ?? null) }] : []),
    show === 'waiting' ? { title: 'Due', key: 'd', sorter: (a, b) => (a.due ?? '9').localeCompare(b.due ?? '9'), render: (_, r) => <DeadlineTag date={r.due} /> } : { title: 'End date', key: 'e', sorter: (a, b) => (a.end ?? '9').localeCompare(b.end ?? '9'), render: (_, r) => (phone ? [units(r), left(r) ?? (r.end && `Ends ${formatDate(r.end)}`)].filter(Boolean).join(' · ') : formatDate(r.end)) },
    { title: 'Care manager', key: 'c', render: (_, r) => owner(r.owner) }, { title: 'Payer', dataIndex: 'payer' }, { title: 'Plan number', key: 'ref', render: (_, r) => r.reference ?? '' }, { title: 'Request', key: 't', render: (_, r) => option('auth_type', r.type)?.label ?? '' },
  ];
  const assign = async (v: { subject: string; assignee_id?: string; due_on?: string }) => { setBusy(true); try { const r = await act<{ made: number }>('assign_authorization_work', { authorization_ids: picked, ...v }); void message.success(`${r.made} ${r.made === 1 ? 'task' : 'tasks'} added`); setPicked([]); setAssigning(false); void client.invalidateQueries({ queryKey: ['tasks'] }); } catch (e) { void message.error(said(e)); } finally { setBusy(false); } };
  const saveRows = useSaveRows(); const save = () => { if (!saveRows) return; const name = `authorizations-${show}.csv`; if (show === 'outside') saveRows(name, ['Member', 'Date of service', 'Charge', 'Payer', 'Reason', 'Care manager'], (d?.outside ?? []).filter(hit).map((r) => [r.member, r.on, r.charge, r.payer, option('auth_flag_why', r.why)?.label ?? r.why, r.owner])); else saveRows(name, ['Member', 'Authorization', 'Plan number', 'Payer', 'Status', 'Start', 'End', 'Units approved', 'Units used', 'Units booked', 'Units left', 'Days left', 'Units run out about', 'Due', 'Care manager'], rows.map((r) => [r.member, r.number, r.reference, r.payer, STATE[r.state]?.label ?? r.state, r.start, r.end, r.approved, r.used, r.booked ?? '', r.left ?? '', r.days_left, r.runs_out ?? '', r.due, r.owner])); };
  const items = [{ key: 'all', label: <Link to="/o/authorization">All authorizations and saved views</Link> }, { key: 'flags', label: <Link to="/o/auth_flag">Services without an authorization, including resolved ones</Link> }, ...(can('payer.view') ? [{ key: 'arr', label: <Link to="/o/streamlined_arrangement">Streamlined arrangements</Link> }] : []), ...(can('data.export&authorization.export') && show !== 'file' ? [{ key: 'csv', label: 'Export this list', onClick: save }] : []), ...(can('setup.agency') ? [{ key: 'set', label: 'Reminders', onClick: () => setSettings(true) }] : [])];
  return (
    <Page className="ss-list ls-led">
      <ListHead title="Authorizations" about={one && !phone ? `${count(rows.length, 'authorization')} ${(STATE[one]?.label ?? one).toLowerCase()}` : undefined} view={<ViewSwitch value={show} onChange={(v) => { setPicked([]); setParams(v === 'attention' ? {} : { show: v }, { replace: true }); }} views={[view('attention', 'Needs attention', true), view('waiting', 'With the plan'), view('outside', 'Services without authorization', true), view('file', 'From plan files'), view('active', 'Active'), view('ended', 'Ended'), view('denied', 'Denied or withdrawn')]} />} actions={<MoreActions items={items} />}>
        <ListSearch what="authorizations" value={q} onChange={setQ} />
        {show !== 'file' && <MoreFilters active={mine ? 1 : 0}>{whose}</MoreFilters>}
      </ListHead>
      {picked.length > 0 && <div className="ss-bulk-bar" role="region" aria-label="Actions for selected authorizations"><b>{picked.length} selected</b><Button size="small" onClick={() => { form.resetFields(); setAssigning(true); }}>Add {count(picked.length, 'task')}</Button><span className="ss-toolbar-spacer" /><Button className="ss-clear" size="small" type="text" onClick={() => setPicked([])}>Clear</Button></div>}
      {work.error ? <Nothing title="Authorizations could not be loaded" action={<Button onClick={() => void work.refetch()}>Try again</Button>}>{said(work.error)}</Nothing> : show === 'file' ? <PlanFileAuthorizations find={find} /> : show === 'outside' ? (
        <DataTable<Outside> rowKey="id" size="middle" loading={work.isLoading} dataSource={(d?.outside ?? []).filter(hit)} opens={{ to: (r) => `/billing/charges?charge=${r.line_id}` }} cards={['Reason', 'Date of service']} pagination={{ pageSize: 25, hideOnSinglePage: true }} locale={{ emptyText: <Nothing title="No services without an authorization" /> }} columns={[
          { title: 'Member', key: 'm', render: (_, r) => <Named name={r.member} number={r.charge} /> }, { title: 'Reason', key: 'why', className: 'ls-wide', render: (_, r) => <Cut>{option('auth_flag_why', r.why)?.label ?? r.why}</Cut> }, { title: 'Date of service', sorter: (a, b) => a.on.localeCompare(b.on), render: (_, r) => <>{formatDate(r.on)}<span className="bl-under">{count(r.age, 'day')} ago</span></> }, { title: 'Care manager', key: 'c', render: (_, r) => owner(r.owner) }, { title: 'Payer', dataIndex: 'payer' }, { title: 'Note', key: 'n', render: (_, r) => r.note_id && <Link to={`/notes/${r.note_id}`}>Note</Link> },
          ...(d?.can_clear ? [{ title: '', key: 'x', render: (_: unknown, r: Outside) => <Button size="small" onClick={() => setClearing(r)}>None needed</Button> }] : []),
        ]} />
      ) : <DataTable<Row> rowKey="id" size="middle" loading={work.isLoading} dataSource={rows} opens={{ to: (r) => `/o/authorization/${r.id}` }} columns={columns} cards={['Status', show === 'waiting' ? 'Due' : 'End date', 'Units used']} rowSelection={can('task.create') ? { selectedRowKeys: picked, onChange: (k) => setPicked(k as string[]) } : undefined} pagination={{ pageSize: 25, hideOnSinglePage: true }} locale={{ emptyText: <Nothing title="No authorizations" /> }} />}
      {clearing && <ClearDialog flag={clearing} onClose={() => setClearing(null)} />}{settings && <AuthorizationReminders days={d?.settings.alertDays ?? [30, 14, 7]} percent={d?.settings.unitPercent ?? 80} onClose={() => setSettings(false)} />}
      <Modal open={assigning} title="Add tasks" okText="Add tasks" confirmLoading={busy} onOk={() => form.submit()} onCancel={() => setAssigning(false)} destroyOnHidden>
        <Form form={form} layout="vertical" onFinish={(v) => void assign(v as { subject: string })}><Form.Item name="subject" label="Task" rules={[{ required: true, whitespace: true, message: 'Task is required.' }]}><Input maxLength={160} placeholder="Ask the plan for its decision" /></Form.Item><Form.Item name="due_on" label="Due date"><DateInput /></Form.Item><Form.Item name="assignee_id" label="Assigned to" extra="If blank, each task goes to the care manager."><UserInput /></Form.Item></Form>
      </Modal>
    </Page>
  );
}

function ClearDialog({ flag, onClose }: { flag: Outside; onClose: () => void }) {
  const { message } = App.useApp(); const { picklist } = useMeta(); const client = useQueryClient(); const [form] = Form.useForm(); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null);
  const save = async (v: { basis: string; reference: string }) => { setBusy(true); setProblem(null); try { await act('clear_outside_authorization', { flag_id: flag.id, ...v }); void message.success('Cleared'); void client.invalidateQueries(); onClose(); } catch (e) { setProblem(said(e)); } finally { setBusy(false); } };
  return (
    <Modal open title="No authorization needed" okText="Clear flag" okButtonProps={{ loading: busy }} onOk={() => form.submit()} onCancel={onClose} destroyOnHidden>
      <Notice of={[problem && { tone: 'bad', title: problem }]} /><p>{flag.member}, {formatDate(flag.on)}, charge {flag.charge}</p>
      <Form form={form} layout="vertical" onFinish={(v) => void save(v as { basis: string; reference: string })}>
        <Form.Item name="basis" label="Basis" rules={[{ required: true, message: 'Basis is required.' }]}><Select options={(picklist('auth_flag_basis')?.options ?? []).map((o) => ({ value: o.value, label: o.label }))} /></Form.Item>
        <Form.Item name="reference" label="Reference" extra="Plan rule, or who at the plan said so and when" rules={[{ required: true, whitespace: true, message: 'Reference is required.' }]}><Input.TextArea rows={3} maxLength={500} /></Form.Item>
      </Form>
    </Modal>
  );
}
