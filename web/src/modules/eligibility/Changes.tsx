// Coverage changes: the list of open decisions, and one page per change with what differs, what it touches and the steps. Precedent:
// athenahealth's coverage discovery (the payer's details beside the record's, taken one by one).
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Dropdown, Skeleton, Timeline, Typography } from 'antd';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { api } from '../../lib/api';
import { formatDate, formatDateTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import type { RecordRow } from '../../lib/types';
import { DataTable } from '../../platform/DataTable';
import { ClaimStatus } from '../billing/shared';
import { MemberLink, PickTag } from '../clinical/shared';
import type { OpenStep, StepLine } from '../compliance/types';
import { StepDialog, type Dialog } from '../compliance/StepDialog';
import { RecordFiles } from '../documents/files/RecordFiles';
import { RecordHistory } from '../../platform/RecordPage';
import { States } from '../billing/PaymentsFrame';
import { Band } from '../../ui/Cards';
import { Icon } from '../../ui/Icon';
import { Columns, Facts, Fold, Folds, Head, Nothing, Notice, Page, Section, Side, Status } from '../../ui/Page';
import { count } from './shared';
import { CheckDrawer } from './CheckDrawer';
import type { ChangeRow } from './types';

const label = (r: RecordRow, key: string) => (r._labels as Record<string, string> | undefined)?.[key] ?? '';
export const Kinds = ({ value }: { value: unknown }) => <>{((value as string[] | null) ?? []).map((k) => <PickTag key={k} list="coverage_change_kind" value={k} />)}</>;
const days = (from: string, to: string) => Math.max(0, Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000));

export function ChangesTab() {
  const { personName } = useMeta(); const [status, setStatus] = useState<'open' | 'resolved'>('open');
  const list = useQuery({ queryKey: ['eligibility', 'changes', status], queryFn: () => api<{ rows: ChangeRow[]; today: string }>(`/api/eligibility/changes?status=${status}`) });
  return <>
    <States value={status} go={setStatus} options={[{ value: 'open', label: 'Open' }, { value: 'resolved', label: 'Resolved' }]} />
    <DataTable<ChangeRow> className="pg-rows" rowKey="id" loading={list.isLoading} dataSource={list.data?.rows ?? []} opens={{ to: (r) => `/eligibility/changes/${r.id}` }} cards={['Change', 'Payer']} pagination={{ pageSize: 25, hideOnSinglePage: true }} locale={{ emptyText: <Nothing sign="check" title={status === 'open' ? 'No open coverage changes' : 'No resolved coverage changes'} /> }} columns={[
      { title: 'Member', key: 'm', fixed: 'left', render: (_, r) => <b>{label(r, 'member_id')}</b> }, { title: 'Change', render: (_, r) => <Kinds value={r.kinds} /> }, { title: 'Payer', render: (_, r) => label(r, 'payer_id') },
      { title: 'Found', render: (_, r) => <>{formatDate(r.found_on)} {status === 'open' && days(String(r.found_on), list.data!.today) > 0 && <div><Status tone={r.urgent ? 'bad' : 'none'}>{count(days(String(r.found_on), list.data!.today), 'day')} open</Status></div>}</> },
      { title: 'Owner', render: (_, r) => (r.owner_user_id ? personName(String(r.owner_user_id)) : <Status tone="warn">Unassigned</Status>) }, ...(status === 'resolved' ? [{ title: 'Outcome', render: (_: unknown, r: ChangeRow) => <PickTag list="coverage_change_outcome" value={r.outcome} /> }, { title: 'Resolved', render: (_: unknown, r: ChangeRow) => formatDate(r.resolved_on) }] : []),
    ]} />
  </>;
}

interface Proposal { key: string; label: string; from: string | null; to: string; state: 'open' | 'accepted' | 'declined'; by?: string }
interface Detail {
  record: RecordRow; steps: OpenStep[]; can_edit: boolean; coverage: RecordRow | null; claims: Array<{ id: string; number: string; from: string; status: string; payer_decision?: string | null; total: number | null }>; charges: Array<{ id: string; number: string; on: string; status: string }>;
  visits: number; authorizations: Array<{ id: string; number: string; status: string; end: string | null }>; check: { id: string; number: string; headline: string } | null; from: string; needs_supervisor: boolean;
}
const AREA = { path: (id: string) => `/api/eligibility/changes/${id}`, home: '/eligibility?tab=changes', homeName: 'coverage changes' };
const shown = (v: string | null) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? formatDate(v) : v) || <span className="ss-empty">Empty</span>;

export function CoverageChangePage() {
  const { id } = useParams(); const navigate = useNavigate(); const client = useQueryClient(); const { message } = App.useApp(); const { personName, can, option } = useMeta(); const [check, setCheck] = useState<string | null>(null); const [dialog, setDialog] = useState<Dialog | null>(null);
  const key = ['case', 'case', 'coverage_change', id]; const q = useQuery({ queryKey: key, queryFn: () => api<Detail>(AREA.path(id!)), enabled: Boolean(id) }); const d = q.data;
  if (q.isLoading) return <Page cards parts><Skeleton active paragraph={{ rows: 10 }} /></Page>;
  if (!d) return <Page cards parts><Nothing title="This coverage change could not be loaded" action={<Button onClick={() => void q.refetch()}>Try again</Button>}>{(q.error as Error | null)?.message}</Nothing></Page>;
  const r = d.record; const c = d.coverage; const proposals = (r.proposals as Proposal[] | null) ?? []; const words = String(r.summary ?? '').split('\n').filter(Boolean); const newest = label(r, 'new_coverage_id'); const open = r.status !== 'resolved'; const number = String(r.number ?? '');
  const start = (step: OpenStep) => setDialog({ ...step, run: async (values) => { const done = await api<{ go?: string | null; detail?: Detail | null }>(`${AREA.path(id!)}/steps/${step.key}`, { json: values }); if (done.detail) client.setQueryData(key, done.detail); void client.invalidateQueries({ queryKey: ['eligibility'] }); void message.success(`${step.label}: saved`); if (done.go) navigate(done.go); } });
  // The decision is the next step, asking the payer again comes second.
  const again = d.steps.find((x) => x.key === 'recheck'); const decisions = d.steps.filter((x) => x !== again).sort((a, b) => Number(Boolean(b.primary)) - Number(Boolean(a.primary))); // Closing it without a change never leads: the loss of coverage would be waved through.
  const lead = decisions[0]?.primary ? decisions[0] : again ?? null; const rest = [...(again && again !== lead ? [again] : []), ...decisions.filter((x) => x !== lead)]; const trail = [...((r.steps as StepLine[] | null) ?? [])].reverse();
  return (
    <Page cards parts>
      <Head tab={`Coverage change ${number}`} back={{ to: '/eligibility?tab=changes', label: 'Coverage changes' }} title={((r.kinds as string[] | null) ?? []).map((k) => option('coverage_change_kind', k)?.label ?? '').filter(Boolean).join(', ') || label(r, 'payer_id') || number} status={<PickTag list="coverage_change_status" value={r.status} />}
        about={<span className="pg-who"><MemberLink id={String(r.member_id)} name={label(r, 'member_id')} /><span>{label(r, 'payer_id')}</span><span>Found {formatDate(r.found_on)}</span><span>{number}</span></span>} />
      <Notice of={[open && !r.owner_user_id && { tone: 'warn', title: 'Unassigned' }, Boolean(r.escalated_at) && open && { tone: 'warn', title: `Escalated ${formatDateTime(r.escalated_at)}` }]} />
      <Band calm mark={<Icon name={open ? 'warning' : 'ok'} size={24} className={open ? undefined : 'is-good'} />} title={words[0] ?? <Kinds value={r.kinds} />} actions={decisions.length > 0 || again ? <>{rest.length > 2 ? <Dropdown trigger={['click']} menu={{ items: rest.map((x) => ({ key: x.key, label: x.label, onClick: () => start(x) })) }}><Button>Other steps<Icon name="down" size={12} /></Button></Dropdown> : rest.map((x) => <Button key={x.key} onClick={() => start(x)}>{x.label}</Button>)}{lead && <Button type="primary" onClick={() => start(lead)}>{lead.label}</Button>}</> : undefined}>{(words.length > 1 || d.needs_supervisor) && <>{words.slice(1).map((x) => <div key={x}>{x}</div>)}{d.needs_supervisor && 'A supervisor decides whether to end the coverage or confirm a new plan.'}</>}</Band>
      <Columns side={<>
        <Side title="About"><Facts items={[
          ['Source', option('coverage_change_source', r.source)?.label], Boolean(r.service_date) && ['Date asked about', formatDate(r.service_date)], Boolean(r.ended_on) && !String(r.summary ?? '').includes(formatDate(r.ended_on) as string) && ['Coverage ended', formatDate(r.ended_on)], Boolean(r.new_plan_name) && ['Plan reported by source', String(r.new_plan_name)],
          c && ['Coverage on file', label(c, 'payer_id')], Boolean(c?.member_number_text) && ['Member ID', String(c!.member_number_text)], c && ['Starts', formatDate(c.effective_date) || 'No start date'], c && ['Ends', formatDate(c.end_date) || 'No end date'], newest && ['New coverage', newest],
          d.check && ['Eligibility check', can('eligibility_check.view') ? <Typography.Link key="e" onClick={() => setCheck(d.check!.id)}>{d.check.number}</Typography.Link> : d.check.number], d.visits > 0 && ['Upcoming appointments', <Link key="v" to={`/calendar?member=${String(r.member_id)}`}>{d.visits}</Link>],
          ['Owner', r.owner_user_id ? personName(String(r.owner_user_id)) : 'Unassigned'], Boolean(r.backup_user_id) && ['Backup', personName(String(r.backup_user_id))],
          !open && ['Outcome', <span key="o"><PickTag list="coverage_change_outcome" value={r.outcome} /> {[r.resolved_by && personName(String(r.resolved_by)), formatDate(r.resolved_on)].filter(Boolean).join(', ')}{r.outcome_note ? <span className="ss-longtext"><br />{String(r.outcome_note)}</span> : null}</span>],
        ]} /></Side>
        {trail.length > 0 && <Side title="Steps">{ <Timeline items={trail.map((l) => ({ key: l.at, content: <><strong>{l.label}</strong><div><Typography.Text type="secondary">{l.by_name}, {formatDateTime(l.at)}</Typography.Text></div>{l.note ? <div className="ss-longtext">{l.note}</div> : null}</> }))} />}</Side>}
      </>}>
        {proposals.length > 0 && <Section title="Details that differ"><DataTable<Proposal> rowKey="key" className="pg-rows" opens={null} pagination={false} dataSource={proposals} cards={['On file', 'From the payer', 'Decision']} columns={[
          { title: 'Detail', key: 'detail', render: (_, p) => <strong>{p.label}</strong> }, { title: 'On file', key: 'from', render: (_, p) => shown(p.from) }, { title: 'From the payer', key: 'to', render: (_, p) => shown(p.to) }, { title: 'Decision', key: 'state', render: (_, p) => <><Status tone={p.state === 'open' ? 'warn' : p.state === 'accepted' ? 'good' : 'none'}>{p.state === 'open' ? 'Open' : p.state === 'accepted' ? 'Accepted' : 'Not applied'}</Status>{p.state !== 'open' && p.by ? ` ${p.by}` : ''}</> },
        ]} /></Section>}
        <Section title={`Affected from ${formatDate(d.from)}`} count={d.claims.length + d.charges.length + d.authorizations.length || undefined}>
          {!d.claims.length && !d.charges.length && !d.authorizations.length && <Typography.Text type="secondary">No claims, charges or authorizations</Typography.Text>}
          {d.claims.length > 0 && <DataTable rowKey="id" className="pg-rows ss-gap-bottom" pagination={false} dataSource={d.claims} opens={{ to: (x) => `/billing/claims/${x.id}` }} columns={[{ title: 'Claim', render: (_, x) => <strong>{x.number}</strong> }, { title: 'Date of service', render: (_, x) => formatDate(x.from) }, { title: 'Status', render: (_, x) => <ClaimStatus claim={x} /> }]} />}
          {d.charges.length > 0 && <DataTable rowKey="id" className="pg-rows ss-gap-bottom" pagination={false} dataSource={d.charges} opens={{ to: (x) => `/billing/charges?charge=${x.id}` }} columns={[{ title: 'Unbilled charge', render: (_, x) => <strong>{x.number}</strong> }, { title: 'Date of service', render: (_, x) => formatDate(x.on) }, { title: 'Status', render: (_, x) => <PickTag list="service_line_status" value={x.status} /> }]} />}
          {d.authorizations.length > 0 && <DataTable rowKey="id" className="pg-rows" pagination={false} dataSource={d.authorizations} opens={{ to: (x) => `/o/authorization/${x.id}` }} columns={[{ title: 'Authorization', render: (_, x) => <strong>{x.number}</strong> }, { title: 'Status', render: (_, x) => <PickTag list="auth_status" value={x.status} /> }, { title: 'End date', render: (_, x) => formatDate(x.end) || 'No end date' }]} />}
        </Section>
        <Folds><Fold title="Files" summary="Notices and screenshots"><RecordFiles object="coverage_change" id={r.id} label={number} /></Fold><Fold title="History" summary="Edit history"><RecordHistory object="coverage_change" id={r.id} /></Fold></Folds>
      </Columns>
      {dialog && <StepDialog step={dialog} onClose={() => setDialog(null)} />}{can('eligibility_check.view') && <CheckDrawer checkId={check} onClose={() => setCheck(null)} onOpenCheck={setCheck} />}
    </Page>
  );
}
