// Authorizations to work on: where each one stands, what is left, and the services given without one. Precedent: the prior
// authorization worklists of athenahealth and Waystar: one row per authorization, its state, its clock and its owner. A page of cards
// (docs/design-rules.md, 14): the states as chips with counts, one search, and each row with the one thing to do about it.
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
import { memberAddress } from '../../lib/member-places';
import { Choose } from '../../ui/Choose';
import { Face } from '../../ui/Face';
import { Icon } from '../../ui/Icon';
import { FilterLines, ListViews } from '../../ui/ListBar';
import { useSize } from '../../ui/size';
import { PlaceHelp } from '../help/PlaceHelp';
import { Head, MoreActions, Nothing, Notice, Page, Panel, Status } from '../../ui/Page';
import { act } from '../cards/data';
import { MemberLink } from '../clinical/shared';
import { useSaveRows } from '../../platform/save-rows';
import { STATE, StateTag, type State } from './AuthorizationHead';
import { AuthorizationReminders } from './AuthorizationRenewal';
import { Helped } from './GroupsPage';
import { PlanFileAuthorizations, usePlanFileAuthorizations } from './PlanFileAuthorizations';
import '../../styles/members.css';
import '../../styles/member-list.css';

interface Row { id: string; number: string; member_id: string; member: string; payer: string; type: string | null; state: State; reference: string | null; start: string | null; end: string | null; approved: number | null; used: number; booked?: number | null; left?: number | null; runs_out?: string | null; days_left: number | null; due: string | null; owner: string | null; closed: boolean; renewed: boolean; coverage_ended_on: string | null; imported?: boolean }
interface Outside { id: string; member_id: string; member: string; payer: string; on: string; age: number; why: string; line_id: string; charge: string; owner: string | null; note_id?: string | null }
interface Work { rows: Row[]; outside: Outside[]; today: string; can_clear: boolean; settings: { alertDays: number[]; unitPercent: number } }
type Show = 'file' | 'waiting' | 'attention' | 'active' | 'ended' | 'denied' | 'outside';
/** What still needs somebody: an open case whose authorization is ending, low, used up, lapsed or expired and not renewed. */
const TEST: Record<Exclude<Show, 'outside' | 'file'>, (r: Row) => boolean> = {
  waiting: (r) => ['draft', 'waiting', 'more_info'].includes(r.state), attention: (r) => !r.closed && !r.renewed && (['low_units', 'ending', 'used_up', 'lapsed', 'expired'].includes(r.state) || Boolean(r.coverage_ended_on) || r.imported === true),
  active: (r) => ['active', 'low_units', 'ending', 'future'].includes(r.state), ended: (r) => ['used_up', 'lapsed', 'expired'].includes(r.state), denied: (r) => ['denied', 'cancelled', 'withdrawn', 'replaced'].includes(r.state),
};
/** The one thing to do about it, in a word, and the place on the member where it is done. */
const DO: Partial<Record<State, string>> = { draft: 'Send to the plan', waiting: 'Record decision', more_info: 'Record reply', ending: 'Renew', low_units: 'Renew', used_up: 'Renew', expired: 'Renew' };
const next = (r: Row): [string | undefined, string] => (r.closed ? [undefined, ''] : r.imported ? ['Confirm', `/o/authorization/${r.id}`] : r.coverage_ended_on && !DO[r.state] ? ['Check coverage', memberAddress(r.member_id, 'coverage')] : [DO[r.state], memberAddress(r.member_id, 'authorization')]);
/** Who it is about, as in every list of people. */
const Who = ({ id, name, note }: { id: string; name: string; note?: string }) => <span className="lk-who"><Face name={name} /><span className="lk-words"><strong><MemberLink id={id} name={name} /></strong>{note && <small>{note}</small>}</span></span>;
const said = (e: unknown) => (e instanceof ApiError ? e.message : 'Not saved. Try again.');

export function AuthorizationsPage() {
  const phone = useSize() === 'phone'; const [params, setParams] = useSearchParams(); const [mine, setMine] = useState(false); const [q, setQ] = useState(''); const [clearing, setClearing] = useState<Outside | null>(null); const [picked, setPicked] = useState<string[]>([]); const [assigning, setAssigning] = useState(false); const [settings, setSettings] = useState(false); const { can, option } = useMeta(); const { message } = App.useApp(); const client = useQueryClient(); const [form] = Form.useForm(); const [busy, setBusy] = useState(false);
  const work = useQuery({ queryKey: ['authorizations', 'worklist', mine], queryFn: () => api<Work>(`/api/authorizations/worklist${mine ? '?mine=1' : ''}`) }); const files = usePlanFileAuthorizations(); const d = work.data;
  const show = (['file', 'waiting', 'attention', 'active', 'ended', 'denied', 'outside'].includes(params.get('show') ?? '') ? params.get('show') : 'attention') as Show;
  const find = q.trim().toLowerCase(); const hit = (r: { member: string; payer: string; number?: string; reference?: string | null }) => !find || [r.member, r.payer, r.number, r.reference].some((x) => String(x ?? '').toLowerCase().includes(find));
  const n = (k: Show) => (k === 'file' ? files.data?.rows.length : k === 'outside' ? d?.outside.length : d?.rows.filter(TEST[k as Exclude<Show, 'outside' | 'file'>]).length) ?? 0; const late = (day: string | null) => Boolean(day && d && day < d.today);
  const rows = show === 'file' || show === 'outside' ? [] : (d?.rows ?? []).filter(TEST[show]).filter(hit); const pick = (v: Show) => { setPicked([]); setParams(v === 'attention' ? {} : { show: v }, { replace: true }); }; const tab = (key: Show, label: string, late?: boolean) => ({ key, label, late, count: d || key === 'file' ? n(key) : undefined, on: show === key, onPick: () => pick(key) });
  const columns: ColumnsType<Row> = [
    { title: 'Member', key: 'm', sorter: (a, b) => a.member.localeCompare(b.member), render: (_, r) => <Who id={r.member_id} name={r.member} note={r.payer} /> }, { title: 'Status', render: (_, r) => <><StateTag state={r.state} />{r.coverage_ended_on && <div><Status tone="bad">Coverage ended</Status></div>}{r.imported && <div><Status tone="warn">Imported, not confirmed</Status></div>}</> },
    { title: 'Authorization', render: (_, r) => <span className="lk-words"><span>{r.number}</span><small>{[r.reference, r.type && option('auth_type', r.type)?.label].filter(Boolean).join(', ')}</small></span> }, { title: 'Units used', align: 'right', render: (_, r) => (r.approved === null ? 'Not stated' : `${r.used} of ${r.approved}`) },
    ...(show === 'active' ? [{ title: 'Booked', align: 'right' as const, render: (_: unknown, r: Row) => r.booked ?? '' }, { title: 'Left', align: 'right' as const, render: (_: unknown, r: Row) => r.left ?? '' }, { title: 'Units run out about', render: (_: unknown, r: Row) => formatDate(r.runs_out ?? null) }] : []),
    show === 'waiting' ? { title: 'Due', sorter: (a, b) => (a.due ?? '9').localeCompare(b.due ?? '9'), render: (_, r) => <>{formatDate(r.due)}{late(r.due) && <div><Status tone="bad">Overdue</Status></div>}</> } : { title: 'End date', sorter: (a, b) => (a.end ?? '9').localeCompare(b.end ?? '9'), render: (_, r) => phone ? [r.end ? `Ends ${formatDate(r.end)}` : 'No end date', r.days_left !== null && r.days_left >= 0 && r.days_left <= 60 && `${r.days_left} ${r.days_left === 1 ? 'day' : 'days'} left`, r.payer].filter(Boolean).join(', ') : <>{formatDate(r.end) || 'No end date'}{r.days_left !== null && r.days_left >= 0 && r.days_left <= 60 && <div>{r.days_left} {r.days_left === 1 ? 'day' : 'days'} left</div>}</> },
    { title: 'Care manager', render: (_, r) => r.owner ?? <Status tone="warn">Unassigned</Status> },
    ...(['attention', 'waiting'].includes(show) && can('member.view') ? [{ title: <span className="ss-sr-only">What to do</span>, key: 'do', render: (_: unknown, r: Row) => { const [words, to] = next(r); return words && <Link to={to}><Button size="small">{words}</Button></Link>; } }] : []),
  ];
  const assign = async (v: { subject: string; assignee_id?: string; due_on?: string }) => { setBusy(true); try { const r = await act<{ made: number }>('assign_authorization_work', { authorization_ids: picked, ...v }); void message.success(`${r.made} ${r.made === 1 ? 'task' : 'tasks'} added`); setPicked([]); setAssigning(false); void client.invalidateQueries({ queryKey: ['tasks'] }); } catch (e) { void message.error(said(e)); } finally { setBusy(false); } };
  const saveRows = useSaveRows(); const save = () => { if (!saveRows) return; const name = `authorizations-${show}.csv`; if (show === 'outside') saveRows(name, ['Member', 'Date of service', 'Charge', 'Payer', 'Reason', 'Care manager'], (d?.outside ?? []).filter(hit).map((r) => [r.member, r.on, r.charge, r.payer, option('auth_flag_why', r.why)?.label ?? r.why, r.owner])); else saveRows(name, ['Member', 'Authorization', 'Plan number', 'Payer', 'Status', 'Start', 'End', 'Units approved', 'Units used', 'Units booked', 'Units left', 'Days left', 'Units run out about', 'Due', 'Care manager'], rows.map((r) => [r.member, r.number, r.reference, r.payer, STATE[r.state]?.label ?? r.state, r.start, r.end, r.approved, r.used, r.booked ?? '', r.left ?? '', r.days_left, r.runs_out ?? '', r.due, r.owner])); };
  const items = [{ key: 'all', label: <Link to="/o/authorization">All authorizations and saved views</Link> }, { key: 'flags', label: <Link to="/o/auth_flag">Services without an authorization, including resolved ones</Link> }, ...(can('payer.view') ? [{ key: 'arr', label: <Link to="/o/streamlined_arrangement">Streamlined arrangements</Link> }] : []), ...(can('data.export&authorization.export') && show !== 'file' ? [{ key: 'csv', label: 'Export this list', onClick: save }] : []), ...(can('setup.agency') ? [{ key: 'set', label: 'Reminders', onClick: () => setSettings(true) }] : [])];
  const none: Record<Exclude<Show, 'file'>, [string, string?]> = { attention: ['Nothing needs attention', 'An authorization shows here when it ends soon, runs low on units or ended without a renewal.'], waiting: ['Nothing waits for a plan', 'Requests that are not sent, not decided or need more information show here.'], outside: ['No services without an authorization'], active: ['No active authorizations'], ended: ['No ended authorizations'], denied: ['No denied or withdrawn requests'] };
  // Nothing at all to work on: then no states and no search stand over it.
  const bare = Boolean(d) && !d!.rows.length && !d!.outside.length && !n('file') && !files.isLoading && !mine && show !== 'file';
  const empty = (key: Exclude<Show, 'file'>) => (find ? <Nothing title="No authorizations found" action={<Button onClick={() => setQ('')}>Clear search</Button>} /> : <Nothing sign="seal" title={none[key][0]}>{none[key][1]}</Nothing>);
  const whose = <Choose view label="Whose" value={mine ? 'mine' : 'all'} onChange={(v) => setMine(v === 'mine')} options={[{ value: 'all', label: 'Everyone’s' }, { value: 'mine', label: 'My members' }]} />;
  return (
    <Page cards className="lk">
      <Helped place="authorizations"><Head title="Authorizations" actions={phone && !bare ? undefined : <MoreActions items={items} />} /></Helped>
      {!bare && <ListViews label="Authorizations" help={<PlaceHelp object="member" place="authorizations" />} items={[tab('attention', 'Needs attention', true), tab('waiting', 'With the plan'), tab('outside', 'Services without authorization', true), ...(show === 'file' || n('file') > 0 ? [tab('file', 'From plan files')] : []), tab('active', 'Active'), tab('ended', 'Ended'), tab('denied', 'Denied or withdrawn')]} />}
      {picked.length > 0 && <div className="ss-bulk-bar" role="region" aria-label="Actions for selected authorizations"><b aria-live="polite">{picked.length} selected</b><Button size="small" type="text" onClick={() => setPicked([])}>Clear</Button><Button size="small" type="text" icon={<Icon name="tasks" />} onClick={() => { form.resetFields(); setAssigning(true); }}>{picked.length === 1 ? 'Add a task' : `Add ${picked.length} tasks`}</Button></div>}
      {bare ? <Panel className="lk-card is-rows"><Nothing sign="seal" title="No authorizations yet" action={can('member.view') && <Link to="/o/member"><Button>Go to members</Button></Link>}>One added on a member’s page shows here with its days and units left.</Nothing></Panel> : <Panel className="lk-card">
        <div className="ss-list-toolbar lk-bar">
          <Input className="lk-search" allowClear prefix={<Icon name="search" />} placeholder="Member, payer or number" aria-label="Search authorizations" value={q} onChange={(e) => setQ(e.target.value)} />
          {show !== 'file' && (phone ? <FilterLines set={mine ? 1 : 0} lines={[{ label: 'Members', children: whose }]} /> : whose)}
          <span className="ls-sort-slot" />
          {phone && <MoreActions items={items} />}
        </div>
        {work.error && show !== 'file' ? <Nothing title="Authorizations could not be loaded" action={<Button onClick={() => void work.refetch()}>Try again</Button>}>{said(work.error)}</Nothing> : show === 'file' ? <PlanFileAuthorizations find={find} /> : show === 'outside' ? (
          <DataTable<Outside> rowKey="id" size="middle" className="ml-people" loading={work.isLoading} dataSource={(d?.outside ?? []).filter(hit)} opens={{ to: (r) => `/billing/charges?charge=${r.line_id}` }} cards={['Reason', 'Date of service']} scroll={{ x: 'max-content' }} pagination={{ pageSize: 25, hideOnSinglePage: true }} locale={{ emptyText: empty('outside') }} columns={[
            { title: 'Member', key: 'm', render: (_, r) => <Who id={r.member_id} name={r.member} note={r.payer} /> }, { title: 'Date of service', sorter: (a, b) => a.on.localeCompare(b.on), render: (_, r) => <>{formatDate(r.on)}<div>{r.age} {r.age === 1 ? 'day' : 'days'} ago</div></> }, { title: 'Reason', render: (_, r) => option('auth_flag_why', r.why)?.label ?? r.why }, { title: 'Charge', render: (_, r) => <>{r.charge}{r.note_id && <div><Link to={`/notes/${r.note_id}`}>Note</Link></div>}</> }, { title: 'Care manager', render: (_, r) => r.owner ?? <Status tone="warn">Unassigned</Status> },
            ...(d?.can_clear ? [{ title: '', key: 'x', render: (_: unknown, r: Outside) => <Button size="small" onClick={() => setClearing(r)}>None needed</Button> }] : []),
          ]} />
        ) : <DataTable<Row> rowKey="id" size="middle" className="ml-people" loading={work.isLoading} dataSource={rows} opens={{ to: (r) => `/o/authorization/${r.id}` }} columns={columns} cards={['Status', show === 'waiting' ? 'Due' : 'End date', 'Authorization']} scroll={{ x: 'max-content' }} rowSelection={can('task.create') ? { selectedRowKeys: picked, onChange: (k) => setPicked(k as string[]), getCheckboxProps: (r) => ({ 'aria-label': `Select ${r.member}, ${r.number}` }) as object } : undefined} pagination={{ pageSize: 25, hideOnSinglePage: true }} locale={{ emptyText: empty(show) }} />}
      </Panel>}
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
