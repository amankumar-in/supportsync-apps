// The top of one authorization: where it stands and the next step, what is left, what does not fit, the services it could cover, and every step so far.
// Precedent: Waystar's and athenahealth's authorization page (state first, then the units, then the trail with the payer).
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Form, Input, Modal, Select, Timeline } from 'antd';
import dayjs from 'dayjs';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { api, ApiError } from '../../lib/api';
import { formatDate, formatDateTime, formatMoney } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { useRecords } from '../../lib/records';
import type { RecordRow } from '../../lib/types';
import { DataTable } from '../../platform/DataTable';
import { DateInput, UserInput } from '../../platform/FieldInput';
import type { IconName } from '../../ui/Icon';
import { Choose, searchBox } from '../../ui/Choose';
import { Facts, Fold, Folds, Lead, Notice, Section, Status, type Tone } from '../../ui/Page';
import { act } from '../cards/data';

export type State = 'draft' | 'proposed' | 'waiting' | 'more_info' | 'future' | 'active' | 'low_units' | 'ending' | 'used_up' | 'lapsed' | 'expired' | 'denied' | 'cancelled' | 'withdrawn' | 'replaced';
export const STATE: Record<State, { label: string; tone: Tone }> = {
  draft: { label: 'Not sent', tone: 'none' }, proposed: { label: 'From plan file, not confirmed', tone: 'warn' }, waiting: { label: 'Awaiting decision', tone: 'info' }, more_info: { label: 'More information requested', tone: 'warn' }, future: { label: 'Starts later', tone: 'info' }, active: { label: 'Active', tone: 'good' }, low_units: { label: 'Low on units', tone: 'warn' }, ending: { label: 'Ending soon', tone: 'warn' },
  used_up: { label: 'Units used up', tone: 'bad' }, lapsed: { label: 'Lapsed, renewal pending', tone: 'warn' }, expired: { label: 'Expired', tone: 'bad' }, denied: { label: 'Denied', tone: 'bad' }, cancelled: { label: 'Canceled', tone: 'none' }, withdrawn: { label: 'Withdrawn', tone: 'none' }, replaced: { label: 'Replaced', tone: 'none' },
};
export const StateTag = ({ state }: { state: State }) => <Status tone={STATE[state]?.tone ?? 'none'}>{STATE[state]?.label ?? state}</Status>;
const said = (e: unknown) => (e instanceof ApiError ? e.message : 'This was not saved. Try again.'); const n = (k: number, one: string) => `${k} ${k === 1 ? one : `${one}s`}`;

interface Use {
  state: State; units: { approved: number | null; used: number; booked: number | null; left: number | null }; days_left: number | null; runs_out: string | null; overlaps: Array<{ id: string; number: string }>; number_warning: string | null; coverage_ended_on: string | null; can_link: boolean; may_edit: boolean; ecm: boolean;
  limits: { day: number | null; week: number | null; month: number | null; amount: number | null }; services: Array<{ id: string; number: string; on: string; units: number }>; visits: Array<{ id: string; at: string; title: string; status: string }>; flags: Array<{ id: string; on: string; charge: string; code: string | null; units: number }>;
}
interface Step { step: string; on: string | null; at: string | null; by: string | null; detail: string | null }
export const useAuthorization = (id: string) => useQuery({ queryKey: ['authorizations', 'use', id], queryFn: () => api<Use>(`/api/authorizations/${id}/use`) });

const LEAD: Partial<Record<State, { icon: IconName; tone?: 'good' | 'bad' | 'warn' | 'here' }>> = { draft: { icon: 'next', tone: 'here' }, waiting: { icon: 'clock' }, more_info: { icon: 'warning', tone: 'warn' }, active: { icon: 'ok', tone: 'good' }, future: { icon: 'clock' }, low_units: { icon: 'warning', tone: 'warn' }, ending: { icon: 'warning', tone: 'warn' }, used_up: { icon: 'error', tone: 'bad' }, expired: { icon: 'error', tone: 'bad' }, lapsed: { icon: 'warning', tone: 'warn' }, denied: { icon: 'error', tone: 'bad' } };
interface Version { number: number; at: string; by: string | null; changed: string[]; values: Record<string, unknown>; units_counted: number }
interface UnitEntry { id: string; at: string; charge: string | null; line_id: string; on: string | null; units: number; reason: string; by: string | null }
export function AuthorizationStanding({ authorization: a }: { authorization: RecordRow }) {
  const { message } = App.useApp(); const client = useQueryClient(); const [picked, setPicked] = useState<string[] | null>(null); const [busy, setBusy] = useState(false); const [list, setList] = useState<'used' | 'booked' | null>(null); const [ask, setAsk] = useState<'appeal' | 'confirm' | null>(null); const steps = useQuery({ queryKey: ['authorizations', 'steps', a.id], queryFn: () => act<{ steps: Step[]; expected: Step[] }>('get_authorization_steps', { authorization_id: a.id }) }); const u = useAuthorization(a.id).data;
  const history = useQuery({ queryKey: ['authorizations', 'history', a.id], queryFn: () => act<{ versions: Version[]; units: UnitEntry[] }>('get_authorization_history', { authorization_id: a.id }) }); const { option } = useMeta(); if (!u) return null; const chosen = picked ?? u.flags.map((f) => f.id); const d = (k: string) => (a[k] ? formatDate(String(a[k])) : ''); const day = LEAD[u.state] ?? { icon: 'info' as IconName };
  const link = async () => { setBusy(true); try { const r = await act<{ linked: number }>('link_services_to_authorization', { authorization_id: a.id, flag_ids: chosen }); void message.success(`${n(r.linked, 'service')} linked`); setPicked(null); void client.invalidateQueries(); } catch (e) { void message.error(said(e)); } finally { setBusy(false); } };
  const title: Record<State, string> = { draft: 'Not sent to the plan yet', proposed: 'From the plan’s file. Not yet confirmed.', waiting: 'The plan has not decided', more_info: 'The plan requested more information', future: `Starts ${d('start_date')}`, active: 'Covers services', low_units: `${u.units.left ?? 0} of ${u.units.approved ?? 0} units left`, ending: u.days_left === 0 ? 'Ends today' : `Ends in ${n(u.days_left ?? 0, 'day')}`, used_up: 'All units are used', lapsed: `Ended ${d('end_date')}. The renewal is with the plan.`, expired: `Ended ${d('end_date')}`, denied: `Denied ${d('decision_on')}`, cancelled: 'The request was canceled', withdrawn: `Withdrawn ${d('withdrawn_on')}`, replaced: 'Replaced by a newer authorization' };
  const why = u.state === 'waiting' ? (a.decision_due ? `Expected by ${d('decision_due')}. Source: state law, 5 working days or 72 hours when expedited. This is the plan’s duty, not a deadline for the agency.` : null) : u.state === 'more_info' ? [String(a.info_requested ?? ''), a.info_due && `Reply due ${d('info_due')}`].filter(Boolean).join('. ') : u.state === 'denied' ? `${String(a.denial_reason ?? '')}. The plan sends the member its notice with appeal rights.` : u.state === 'withdrawn' ? String(a.withdrawn_reason ?? '') : a.start_date || a.end_date ? `${d('start_date') || 'No start date'} to ${d('end_date') || 'no end date'}` : null;
  const toCase = u.ecm && a.member_id && ['draft', 'waiting', 'more_info', 'ending', 'low_units', 'used_up', 'expired'].includes(u.state); const imported = a.imported_unverified === true;
  return (
    <div className="cs-auth-top">
      <Notice of={[
        imported && { tone: 'warn', title: 'Imported, not compared with the plan’s record', why: 'It covers no charge until someone confirms it.', action: u.may_edit ? <Button data-saves size="small" onClick={() => setAsk('confirm')}>Confirm</Button> : undefined }, u.coverage_ended_on && { tone: 'warn', title: `The coverage behind it was reported as ended ${formatDate(u.coverage_ended_on)}` },
        u.overlaps.length > 0 && { tone: 'warn', title: <>Overlaps with {u.overlaps.map((o, i) => <span key={o.id}>{i > 0 && ', '}<Link to={`/o/authorization/${o.id}`}>{o.number}</Link></span>)} for the same service</> }, u.number_warning && { tone: 'info', title: u.number_warning },
      ]} />
      <Lead icon={day.icon} tone={day.tone} title={title[u.state]} actions={toCase ? <Link to={`/o/member/${String(a.member_id)}?tab=case-authorization`}><Button type="primary">{u.state === 'draft' ? 'Open the request' : u.state === 'waiting' ? 'Record decision' : u.state === 'more_info' ? 'Record reply' : 'Open renewal'}</Button></Link> : u.state === 'denied' && u.may_edit && !a.appeal_kind ? <Button type="primary" onClick={() => setAsk('appeal')}>Record appeal</Button> : undefined}>{why}{a.appeal_kind ? ` ${a.appeal_kind === 'reconsideration' ? 'Reconsideration' : 'Appeal'} due ${d('appeal_due')}.` : ''}</Lead>
      {['active', 'low_units', 'ending', 'used_up', 'expired', 'lapsed', 'future'].includes(u.state) && <Facts items={[
        ['Units approved', u.units.approved ?? 'Not stated by the plan'], ['Used', u.services.length ? <Button key="u" type="link" size="small" onClick={() => setList('used')}>{u.units.used}</Button> : u.units.used], u.units.booked !== null && ['Booked', u.visits.length ? <Button key="b" type="link" size="small" onClick={() => setList('booked')}>{u.units.booked}</Button> : u.units.booked], u.units.left !== null && !['low_units', 'used_up'].includes(u.state) && ['Left', <strong key="l">{u.units.left}</strong>],
        [u.limits.day !== null && `${u.limits.day} per day`, u.limits.week !== null && `${u.limits.week} per week`, u.limits.month !== null && `${u.limits.month} per month`, u.limits.amount !== null && formatMoney(u.limits.amount)].some(Boolean) && ['Plan’s limits', [u.limits.day !== null && `${u.limits.day} per day`, u.limits.week !== null && `${u.limits.week} per week`, u.limits.month !== null && `${u.limits.month} per month`, u.limits.amount !== null && `${formatMoney(u.limits.amount)} in all`].filter(Boolean).join(', ')],
        u.days_left !== null && u.state === 'active' && ['Days left', u.days_left], Boolean(u.runs_out) && u.state !== 'used_up' && ['Units expected to run out around', formatDate(u.runs_out)],
      ]} />}
      {u.flags.length > 0 && <Section title="Services it could cover" count={u.flags.length} extra={u.can_link ? <Button size="small" loading={busy} disabled={!chosen.length} onClick={() => void link()}>Link {n(chosen.length, 'service')}</Button> : undefined}>
        <DataTable rowKey="id" size="middle" opens={null} cards={['Charge', 'Units']} pagination={false} dataSource={u.flags} rowSelection={u.can_link ? { selectedRowKeys: chosen, onChange: (k) => setPicked(k.map(String)) } : undefined} columns={[{ title: 'Date of service', render: (_, f) => <strong>{formatDate(f.on)}</strong> }, { title: 'Charge', dataIndex: 'charge' }, { title: 'Code', dataIndex: 'code' }, { title: 'Units', dataIndex: 'units', align: 'right' }]} />
      </Section>}
      {(steps.data?.steps.length ?? 0) > 0 && <Folds><Fold title="Steps" summary={(() => { const x = steps.data!.steps.at(-1)!; return [x.step, x.on ? formatDate(x.on) : x.at && formatDateTime(x.at), x.by].filter(Boolean).join(' · '); })()}>
        <Timeline items={[...steps.data!.expected.map((x) => ({ color: 'gray', content: <><b>{x.step}</b><div>Expected {formatDate(x.on)}. {x.detail}</div></> })), ...[...steps.data!.steps].reverse().map((x) => ({ color: 'gray', content: <><b>{x.step}</b><div>{[x.on && formatDate(x.on), x.at && `recorded ${formatDateTime(x.at)}`, x.by].filter(Boolean).join(' · ')}</div>{x.detail && <div>{x.detail}</div>}</> }))]} />
      </Fold></Folds>}
      {((history.data?.units.length ?? 0) > 0) && <Folds><Fold title="Units history" summary={`${history.data!.units.length} ${history.data!.units.length === 1 ? 'entry' : 'entries'}`}>
        <DataTable<UnitEntry> rowKey="id" size="small" opens={{ to: (x) => `/billing/charges?charge=${x.line_id}` }} cards={['Units', 'What happened']} pagination={{ pageSize: 10, hideOnSinglePage: true }} dataSource={history.data!.units} columns={[{ title: 'Charge', render: (_, x) => <><strong>{x.charge}</strong>{x.on && <div>{formatDate(x.on)}</div>}</> }, { title: 'Units', align: 'right', render: (_, x) => (x.units > 0 ? `+${x.units}` : x.units) }, { title: 'What happened', dataIndex: 'reason' }, { title: 'Recorded', render: (_, x) => <>{formatDateTime(x.at)}<div>{x.by ?? 'SupportSync (automatic)'}</div></> }]} />
      </Fold></Folds>}
      {(history.data?.versions.length ?? 0) > 1 && <Folds><Fold title="Earlier versions" summary={n(history.data!.versions.length - 1, 'version')}>
        <Timeline items={history.data!.versions.slice(1).map((v) => ({ color: 'gray', content: <><b>Version {v.number}</b><div>{[formatDateTime(v.at), v.by].filter(Boolean).join(' · ')}</div><div>{[option('auth_status', String(v.values.status ?? ''))?.label, v.values.plan_reference && `Reference ${String(v.values.plan_reference)}`, v.values.service_code && String(v.values.service_code), (v.values.start_date || v.values.end_date) && `${v.values.start_date ? formatDate(String(v.values.start_date)) : 'No start'} to ${v.values.end_date ? formatDate(String(v.values.end_date)) : 'no end'}`, v.values.units_authorized != null && `${n(Number(v.values.units_authorized), 'unit')} approved`, v.units_counted > 0 && `${v.units_counted} used`].filter(Boolean).join(' · ')}</div></> }))} />
      </Fold></Folds>}
      <Modal open={list !== null} title={list === 'used' ? 'Charges behind the units used' : 'Booked appointments'} footer={<Button onClick={() => setList(null)}>Close</Button>} width={640} onCancel={() => setList(null)}>
        {list === 'used' ? <DataTable rowKey="id" size="middle" pagination={{ pageSize: 10, hideOnSinglePage: true }} dataSource={u.services} opens={{ to: (x) => `/billing/charges?charge=${x.id}` }} columns={[{ title: 'Charge', render: (_, x) => <strong>{x.number}</strong> }, { title: 'Date of service', render: (_, x) => formatDate(x.on) }, { title: 'Units', dataIndex: 'units', align: 'right' }]} />
          : <DataTable rowKey="id" size="middle" pagination={{ pageSize: 10, hideOnSinglePage: true }} dataSource={u.visits} opens={{ to: (v) => `/calendar?event=${v.id}` }} columns={[{ title: 'Appointment', render: (_, v) => <strong>{v.title}</strong> }, { title: 'When', render: (_, v) => formatDateTime(v.at) }]} />}
      </Modal>
      {ask && <AskDialog kind={ask} a={a} onClose={() => setAsk(null)} />}
    </div>
  );
}

type Ask = 'appeal' | 'confirm' | 'withdraw' | 'copy';
function AskDialog({ kind, a, onClose }: { kind: Ask; a: RecordRow; onClose: () => void }) {
  const { message } = App.useApp(); const { picklist } = useMeta(); const client = useQueryClient(); const navigate = useNavigate(); const [form] = Form.useForm(); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null);
  const covers = useRecords('coverage', { filters: [{ field: 'member_id', op: 'eq', value: String(a.member_id) }], pageSize: 50 }, kind === 'copy'); const options = (covers.data?.records ?? []).filter((c) => c.payer_id !== a.payer_id).map((c) => ({ value: String(c.id), label: [c._labels?.payer_id, c.member_number_text].filter(Boolean).join(', ') }));
  // For a member's appeal the plan's own period proposes the last day. The person can change it, and for a reconsideration there is no period on file.
  const period = useQuery({ queryKey: ['authorizations', 'appeal-period', a.id], enabled: kind === 'appeal', queryFn: () => act<{ notice_on: string | null; days: number | null; source: string | null; confirmed: boolean }>('get_authorization_appeal_period', { authorization_id: a.id }) }); const p = period.data; const appealKind = Form.useWatch('kind', form) as string | undefined; const noticeOn = Form.useWatch('notice_on', form) as string | undefined;
  const propose = (k: string | undefined, on: string | undefined) => { if (k === 'member_appeal' && p?.days && on) form.setFieldValue('due_on', dayjs(on).add(p.days, 'day').format('YYYY-MM-DD')); };
  const need = (label: string) => [{ required: true, whitespace: true, message: `${label} is required.` }]; const [title, ok] = { appeal: ['Record appeal', 'Record appeal'], confirm: ['Confirm imported authorization', 'Confirm'], withdraw: [`Withdraw ${String(a.number)}`, 'Withdraw'], copy: ['Copy to another coverage', 'Return to draft'] }[kind] as [string, string];
  const save = async (v: Record<string, unknown>) => {
    setBusy(true); setProblem(null);
    try {
      if (kind === 'copy') { const r = await act<{ authorization_id: string }>('copy_authorization', { authorization_id: a.id, ...v }); onClose(); navigate(`/o/authorization/${r.authorization_id}`); return; }
      if (kind === 'confirm') await act('confirm_imported_authorizations', { authorization_ids: [a.id], ...v }); else await act(kind === 'appeal' ? 'record_authorization_appeal' : 'withdraw_authorization', { authorization_id: a.id, ...v });
      void message.success({ appeal: 'Appeal recorded', confirm: 'Confirmed', withdraw: 'Withdrawn' }[kind]); void client.invalidateQueries(); onClose();
    } catch (e) { setProblem(said(e)); } finally { setBusy(false); }
  };
  return (
    <Modal open title={title} okText={ok} okButtonProps={{ loading: busy, danger: kind === 'withdraw' }} onOk={() => form.submit()} onCancel={onClose} destroyOnHidden>
      <Notice of={[problem && { tone: 'bad', title: problem }, kind === 'copy' && covers.isSuccess && !options.length && { tone: 'info', title: 'The member has no other coverage', action: <Link to={`/o/member/${String(a.member_id)}?tab=eligibility`}><Button size="small">Open coverage</Button></Link> }]} />
      <Form form={form} layout="vertical" onValuesChange={(c: { kind?: string; notice_on?: string }) => { if (kind === 'appeal' && c.kind === 'member_appeal' && !noticeOn && p?.notice_on) form.setFieldValue('notice_on', p.notice_on); if (kind === 'appeal' && (c.kind || c.notice_on)) propose(c.kind ?? appealKind, c.notice_on ?? noticeOn ?? p?.notice_on ?? undefined); }} onFinish={({ notice_on: _n, ...v }) => void save(v as Record<string, unknown>)}>
        {kind === 'appeal' && <><Form.Item name="kind" label="Type" rules={need('Type')}><Choose options={[{ value: 'reconsideration', label: 'Agency reconsideration' }, { value: 'member_appeal', label: 'Appeal filed by member' }]} /></Form.Item>{appealKind === 'member_appeal' && Boolean(p?.days) && <Form.Item name="notice_on" required label="Date of the plan’s notice"><DateInput /></Form.Item>}<Form.Item name="due_on" label={appealKind === 'member_appeal' && p?.days ? 'Last day' : 'Last day, from the plan’s notice'} rules={need('Last day')} extra={appealKind === 'member_appeal' && p?.days ? `${p.days} days from the notice${p.source ? `, ${p.source}` : ''}${p.confirmed ? '' : '. Not confirmed: check the notice'}.` : undefined}><DateInput /></Form.Item><Form.Item name="note" label="Basis for appeal"><Input.TextArea rows={3} maxLength={2000} /></Form.Item><Form.Item name="assignee_id" label="Assigned to" extra="If blank, the care manager gets the task."><UserInput /></Form.Item></>}
        {kind === 'confirm' && <>{!a.plan_reference && <Form.Item name="plan_reference" label="Plan’s authorization number" rules={need('Authorization number')}><Input maxLength={80} /></Form.Item>}<Form.Item name="source" label="Source of the plan record" rules={need('Evidence source')}><Choose options={(picklist('auth_evidence')?.options ?? []).map((o) => ({ value: o.value, label: o.label }))} /></Form.Item><Form.Item name="reference" label="Reference"><Input maxLength={200} /></Form.Item></>}
        {kind === 'withdraw' && <><p>It stays on file, and charges that used it are checked again. Tell the plan yourself.</p><Form.Item name="reason" label="Reason" rules={need('Reason')}><Input.TextArea rows={2} maxLength={500} /></Form.Item></>}
        {kind === 'copy' && options.length > 0 && <Form.Item name="coverage_id" label="Coverage" rules={need('Coverage')} extra="The plan’s number, dates, units and evidence stay empty."><Select showSearch={searchBox(options.length)} options={options} /></Form.Item>}
      </Form>
    </Modal>
  );
}
/** What is done rarely, in the menu of the page. */
export function AuthorizationMenu({ authorization: a }: { authorization: RecordRow }) {
  const { can } = useMeta(); const [ask, setAsk] = useState<Ask | null>(null); if (!can('authorization.edit')) return null; const closed = ['withdrawn', 'cancelled', 'denied', 'expired', 'replaced'].includes(String(a.status));
  return <>{can('authorization.create') && <Button type="text" onClick={() => setAsk('copy')}>Copy to another coverage</Button>}{['denied', 'partial'].includes(String(a.status)) && <Button type="text" onClick={() => setAsk('appeal')}>Record appeal</Button>}{!closed && <Button type="text" danger onClick={() => setAsk('withdraw')}>Withdraw</Button>}{ask && <AskDialog kind={ask} a={a} onClose={() => setAsk(null)} />}</>;
}
export function AuthorizationState({ authorization: a }: { authorization: RecordRow }) { const u = useAuthorization(a.id).data; return u ? <StateTag state={u.state} /> : null; }
export function AuthorizationAbout({ authorization: a }: { authorization: RecordRow }) {
  const { option } = useMeta(); const l = a._labels ?? {}; return <span>{a.member_id ? <Link to={`/o/member/${String(a.member_id)}`}>{l.member_id ?? 'Member'}</Link> : null}{[l.payer_id, option('auth_type', String(a.type ?? ''))?.label, l.program_id].filter(Boolean).map((x) => ` · ${x}`)}</span>;
}
