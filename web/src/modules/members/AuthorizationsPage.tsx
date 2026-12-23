// Authorizations to work on: where each one stands, what is left, and the services given without one. Precedent: the prior
// authorization worklists of athenahealth and Waystar: one row per authorization, its state, its clock and its owner.
import { UnorderedListOutlined } from '@ant-design/icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Button, Form, Input, Modal, Progress, Segmented, Select, Space, Tag, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { api, ApiError } from '../../lib/api';
import { formatDate, formatDateTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import type { RecordRow } from '../../lib/types';
import { DataTable } from '../../platform/DataTable';
import { act } from '../cards/data';
import { MemberLink, PickTag } from '../clinical/shared';
import { PlanFileAuthorizations, usePlanFileAuthorizations } from './PlanFileAuthorizations';
import '../../styles/members.css';

type State = 'draft' | 'proposed' | 'waiting' | 'more_info' | 'future' | 'active' | 'low_units' | 'ending' | 'used_up' | 'lapsed' | 'expired' | 'denied' | 'cancelled';
const STATE: Record<State, { label: string; color?: string }> = {
  draft: { label: 'Not sent' }, proposed: { label: 'From plan file, not confirmed', color: 'gold' }, waiting: { label: 'Awaiting decision', color: 'blue' }, more_info: { label: 'More information requested', color: 'gold' }, future: { label: 'Starts later', color: 'blue' }, active: { label: 'Active', color: 'green' }, low_units: { label: 'Low on units', color: 'gold' }, ending: { label: 'Ending soon', color: 'gold' },
  used_up: { label: 'Units used up', color: 'red' }, lapsed: { label: 'Lapsed, renewal pending', color: 'orange' }, expired: { label: 'Expired', color: 'red' }, denied: { label: 'Denied', color: 'red' }, cancelled: { label: 'Cancelled' },
};
export const StateTag = ({ state }: { state: State }) => <Tag color={STATE[state]?.color}>{STATE[state]?.label ?? state}</Tag>;
interface Row { id: string; number: string; member_id: string; member: string; payer: string; type: string | null; state: State; reference: string | null; start: string | null; end: string | null; approved: number | null; used: number; days_left: number | null; due: string | null; owner: string | null; closed: boolean; renewed: boolean; coverage_ended_on: string | null }
interface Outside { id: string; member_id: string; member: string; payer: string; on: string; age: number; why: string; line_id: string; charge: string; owner: string | null }
interface Work { rows: Row[]; outside: Outside[]; today: string; can_clear: boolean }
type Show = 'file' | 'waiting' | 'attention' | 'active' | 'ended' | 'denied' | 'outside';
/** What still needs somebody: an open case whose authorization is ending, low, used up, lapsed or expired and not renewed. */
const TEST: Record<Exclude<Show, 'outside' | 'file'>, (r: Row) => boolean> = {
  waiting: (r) => ['draft', 'waiting', 'more_info'].includes(r.state), attention: (r) => !r.closed && !r.renewed && (['low_units', 'ending', 'used_up', 'lapsed', 'expired'].includes(r.state) || Boolean(r.coverage_ended_on)),
  active: (r) => ['active', 'low_units', 'ending', 'future'].includes(r.state), ended: (r) => ['used_up', 'lapsed', 'expired'].includes(r.state), denied: (r) => r.state === 'denied' || r.state === 'cancelled',
};
const units = (r: { approved: number | null; used: number }) => (r.approved === null ? <Typography.Text type="secondary">Not stated by plan</Typography.Text> : <span>{r.used} of {r.approved}</span>);
const said = (e: unknown) => (e instanceof ApiError ? e.message : 'Not saved. Try again.');

export function AuthorizationsPage() {
  const [params, setParams] = useSearchParams(); const [mine, setMine] = useState(false); const [q, setQ] = useState(''); const [clearing, setClearing] = useState<Outside | null>(null);
  const work = useQuery({ queryKey: ['authorizations', 'worklist', mine], queryFn: () => api<Work>(`/api/authorizations/worklist${mine ? '?mine=1' : ''}`) });
  const files = usePlanFileAuthorizations();
  const show = (['file', 'waiting', 'attention', 'active', 'ended', 'denied', 'outside'].includes(params.get('show') ?? '') ? params.get('show') : 'attention') as Show; const d = work.data;
  const find = q.trim().toLowerCase(); const hit = (r: { member: string; payer: string; number?: string; reference?: string | null }) => !find || [r.member, r.payer, r.number, r.reference].some((x) => String(x ?? '').toLowerCase().includes(find));
  const n = (k: Show) => { const c = k === 'file' ? files.data?.rows.length : k === 'outside' ? d?.outside.length : d?.rows.filter(TEST[k as Exclude<Show, 'outside' | 'file'>]).length; return c ? ` (${c})` : ''; };
  const columns: ColumnsType<Row> = [
    { title: 'Member', key: 'm', fixed: 'left', sorter: (a, b) => a.member.localeCompare(b.member), render: (_, r) => <MemberLink id={r.member_id} name={r.member} /> }, { title: 'Authorization', render: (_, r) => <><strong>{r.number}</strong>{r.reference && <div><Typography.Text type="secondary">{r.reference}</Typography.Text></div>}</> }, { title: 'Payer', dataIndex: 'payer' }, { title: 'Type', render: (_, r) => <PickTag list="auth_type" value={r.type} /> },
    { title: 'Where it stands', render: (_, r) => <Space size={4} wrap><StateTag state={r.state} />{r.coverage_ended_on && <Tag color="red">Coverage ended</Tag>}</Space> }, { title: 'Units used', render: (_, r) => units(r) },
    ...(show === 'waiting' ? [{ title: 'Due', sorter: (a: Row, b: Row) => (a.due ?? '9').localeCompare(b.due ?? '9'), render: (_: unknown, r: Row) => <>{formatDate(r.due)} {r.due && d && r.due < d.today && <Tag color="red">Overdue</Tag>}</> }] : [{ title: 'End date', sorter: (a: Row, b: Row) => (a.end ?? '9').localeCompare(b.end ?? '9'), render: (_: unknown, r: Row) => <>{formatDate(r.end) || 'No end date'}{r.days_left !== null && r.days_left >= 0 && r.days_left <= 60 && <div><Typography.Text type="secondary">{r.days_left} {r.days_left === 1 ? 'day' : 'days'} left</Typography.Text></div>}</> }]),
    { title: 'Care manager', render: (_, r) => r.owner ?? <Tag color="gold">Unassigned</Tag> },
  ];
  return (
    <div className="ss-page">
      <header className="ss-page-head"><Typography.Title level={3} className="ss-page-title">Authorizations</Typography.Title><Link to="/o/authorization"><Button icon={<UnorderedListOutlined />}>All authorizations</Button></Link></header>
      <Space wrap className="ss-gap-bottom"><Segmented aria-label="Scope" value={mine ? 'mine' : 'all'} onChange={(v) => setMine(v === 'mine')} options={[{ value: 'all', label: 'All' }, { value: 'mine', label: 'Mine' }]} /><Input.Search allowClear placeholder="Member, payer, or number" aria-label="Search authorizations" value={q} onChange={(e) => setQ(e.target.value)} /></Space>
      <div className="cs-scroll ss-gap-bottom"><Segmented<Show> aria-label="Status" value={show} onChange={(v) => setParams(v === 'attention' ? {} : { show: v }, { replace: true })} options={[
        { value: 'attention', label: `Needs attention${n('attention')}` }, { value: 'file', label: `From plan files${n('file')}` }, { value: 'waiting', label: `With the plan${n('waiting')}` }, { value: 'outside', label: `Services outside authorization${n('outside')}` }, { value: 'active', label: 'Active' }, { value: 'ended', label: 'Ended' }, { value: 'denied', label: 'Denied or cancelled' }]} /></div>
      {work.error && <Alert type="error" showIcon title={said(work.error)} />}
      {show === 'file' ? <PlanFileAuthorizations find={find} /> : show === 'outside' ? (
        <DataTable<Outside> rowKey="id" loading={work.isLoading} dataSource={(d?.outside ?? []).filter(hit)} opens={{ to: (r) => `/billing/charges?charge=${r.line_id}` }} scroll={{ x: 'max-content' }} pagination={{ pageSize: 25, hideOnSinglePage: true }} locale={{ emptyText: 'No services outside an authorization' }} columns={[
          { title: 'Member', key: 'm', fixed: 'left', render: (_, r) => <MemberLink id={r.member_id} name={r.member} /> }, { title: 'Date of service', sorter: (a, b) => a.on.localeCompare(b.on), render: (_, r) => <>{formatDate(r.on)} <Typography.Text type="secondary">{r.age} {r.age === 1 ? 'day' : 'days'} ago</Typography.Text></> }, { title: 'Charge', render: (_, r) => <strong>{r.charge}</strong> }, { title: 'Payer', dataIndex: 'payer' }, { title: 'Reason', render: (_, r) => <PickTag list="auth_flag_why" value={r.why} /> }, { title: 'Care manager', render: (_, r) => r.owner ?? <Tag color="gold">Unassigned</Tag> },
          ...(d?.can_clear ? [{ title: '', key: 'x', render: (_: unknown, r: Outside) => <Button size="small" onClick={() => setClearing(r)}>No authorization needed</Button> }] : []),
        ]} />
      ) : <DataTable<Row> rowKey="id" loading={work.isLoading} dataSource={(d?.rows ?? []).filter(TEST[show]).filter(hit)} opens={{ to: (r) => `/o/authorization/${r.id}` }} columns={columns} scroll={{ x: 'max-content' }} pagination={{ pageSize: 25, hideOnSinglePage: true }} locale={{ emptyText: 'No authorizations' }} />}
      {clearing && <ClearDialog flag={clearing} onClose={() => setClearing(null)} />}
    </div>
  );
}

function ClearDialog({ flag, onClose }: { flag: Outside; onClose: () => void }) {
  const { message } = App.useApp(); const { picklist } = useMeta(); const client = useQueryClient(); const [form] = Form.useForm(); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null);
  const save = async (v: { basis: string; reference: string }) => { setBusy(true); setProblem(null); try { await act('clear_outside_authorization', { flag_id: flag.id, ...v }); void message.success('Cleared'); void client.invalidateQueries(); onClose(); } catch (e) { setProblem(said(e)); } finally { setBusy(false); } };
  return (
    <Modal open title="No authorization needed" okText="Clear flag" okButtonProps={{ loading: busy }} onOk={() => form.submit()} onCancel={onClose} destroyOnHidden>
      <p>{flag.member}, {formatDate(flag.on)}, charge {flag.charge}</p>{problem && <Alert type="error" showIcon title={problem} className="ss-gap-bottom" />}
      <Form form={form} layout="vertical" requiredMark="optional" onFinish={(v) => void save(v as { basis: string; reference: string })}>
        <Form.Item name="basis" label="Basis" rules={[{ required: true, message: 'Basis is required.' }]}><Select options={(picklist('auth_flag_basis')?.options ?? []).map((o) => ({ value: o.value, label: o.label }))} /></Form.Item>
        <Form.Item name="reference" label="Reference" extra="The rule, or who at the plan said so and when." rules={[{ required: true, whitespace: true, message: 'Reference is required.' }]}><Input.TextArea rows={3} maxLength={500} /></Form.Item>
      </Form>
    </Modal>
  );
}

interface Use {
  state: State; units: { approved: number | null; used: number; booked: number | null; left: number | null }; days_left: number | null; runs_out: string | null; overlaps: Array<{ id: string; number: string }>; number_warning: string | null; coverage_ended_on: string | null; can_link: boolean;
  visits: Array<{ id: string; at: string; title: string; status: string }>; flags: Array<{ id: string; on: string; charge: string; code: string | null; units: number }>;
}
/** At the top of one authorization: where it stands, what is left, what does not fit, and the services it could cover. */
export function AuthorizationStanding({ authorization }: { authorization: RecordRow }) {
  const { message } = App.useApp(); const client = useQueryClient(); const [picked, setPicked] = useState<string[] | null>(null); const [busy, setBusy] = useState(false); const [visits, setVisits] = useState(false);
  const q = useQuery({ queryKey: ['authorizations', 'use', authorization.id], queryFn: () => api<Use>(`/api/authorizations/${authorization.id}/use`) }); const u = q.data; if (!u) return null; const chosen = picked ?? u.flags.map((f) => f.id);
  const link = async () => { setBusy(true); try { const r = await act<{ linked: number }>('link_services_to_authorization', { authorization_id: authorization.id, flag_ids: chosen }); void message.success(`${r.linked} ${r.linked === 1 ? 'service' : 'services'} linked`); setPicked(null); void client.invalidateQueries(); } catch (e) { void message.error(said(e)); } finally { setBusy(false); } };
  const fact = (label: string, value: React.ReactNode) => <div><dt>{label}</dt><dd>{value}</dd></div>;
  return (
    <div className="ss-gap-bottom">
      <dl className="cs-standing">
        {fact('Where it stands', <StateTag state={u.state} />)}{fact('Units approved', u.units.approved ?? 'Not stated by plan')}{fact('Used', u.units.used)}
        {u.units.booked !== null && fact('Booked', u.visits.length ? <Typography.Link onClick={() => setVisits(true)}>{u.units.booked}</Typography.Link> : u.units.booked)}{u.units.left !== null && fact('Left', <strong>{u.units.left}</strong>)}
        {u.days_left !== null && fact('Days left', u.days_left < 0 ? 'Ended' : u.days_left)}{u.runs_out && u.state !== 'used_up' && fact('Units run out about', formatDate(u.runs_out))}
      </dl>
      {u.units.approved ? <Progress percent={Math.min(100, Math.round((u.units.used / u.units.approved) * 100))} size="small" showInfo={false} aria-label="Units used" /> : null}
      {u.coverage_ended_on && <Alert className="ss-gap-top" type="warning" showIcon title={`The coverage behind this authorization was reported as ended on ${formatDate(u.coverage_ended_on)}.`} />}
      {u.overlaps.length > 0 && <Alert className="ss-gap-top" type="warning" showIcon title={<>Overlaps with {u.overlaps.map((o, i) => <span key={o.id}>{i > 0 && ', '}<Link to={`/o/authorization/${o.id}`}>{o.number}</Link></span>)} for the same service</>} />}
      {u.number_warning && <Alert className="ss-gap-top" type="info" showIcon title={u.number_warning} />}
      {u.flags.length > 0 && (
        <section className="ss-gap-top" aria-label="Services it could cover">
          <div className="cs-link-head"><Typography.Title level={5}>Services given without an authorization that this one could cover</Typography.Title>{u.can_link && <Button type="primary" loading={busy} disabled={!chosen.length} onClick={() => void link()}>Link {chosen.length} {chosen.length === 1 ? 'service' : 'services'}</Button>}</div>
          <DataTable rowKey="id" size="small" opens={null} pagination={false} dataSource={u.flags} rowSelection={u.can_link ? { selectedRowKeys: chosen, onChange: (k) => setPicked(k.map(String)) } : undefined} columns={[{ title: 'Date of service', render: (_, f) => formatDate(f.on) }, { title: 'Charge', dataIndex: 'charge' }, { title: 'Code', dataIndex: 'code' }, { title: 'Units', dataIndex: 'units' }]} />
        </section>
      )}
      <Modal open={visits} title="Booked appointments" footer={null} onCancel={() => setVisits(false)}><DataTable rowKey="id" size="small" pagination={false} dataSource={u.visits} opens={{ to: (v) => `/calendar?event=${v.id}` }} columns={[{ title: 'When', render: (_, v) => formatDateTime(v.at) }, { title: 'Appointment', dataIndex: 'title' }]} /></Modal>
    </div>
  );
}
