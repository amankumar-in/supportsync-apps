// Coverage changes: the list of open decisions, and one page per change with what differs, what it touches and the steps. Precedent:
// athenahealth's coverage discovery (the payer's details beside the record's, taken one by one).
import { useQuery } from '@tanstack/react-query';
import { Alert, Space, Tag, Typography } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { api } from '../../lib/api';
import { formatDate, formatDateTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import type { RecordRow } from '../../lib/types';
import { DataTable } from '../../platform/DataTable';
import { MemberLink, PickTag } from '../clinical/shared';
import type { OpenStep } from '../compliance/types';
import { CaseFrame, Side } from '../foster/CaseFrame';
import { Choose } from '../../ui/Choose';
import { Status } from '../../ui/Page';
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
    <div className="elig-show"><Choose label="Status" value={status} onChange={(v) => setStatus(v as 'open' | 'resolved')} options={[{ value: 'open', label: 'Open' }, { value: 'resolved', label: 'Resolved' }]} /></div>
    <DataTable<ChangeRow> rowKey="id" loading={list.isLoading} dataSource={list.data?.rows ?? []} opens={{ to: (r) => `/eligibility/changes/${r.id}` }} cards={['Change', 'Payer']} pagination={{ pageSize: 25, hideOnSinglePage: true }} locale={{ emptyText: status === 'open' ? 'No open coverage changes' : 'No resolved coverage changes' }} columns={[
      { title: 'Member', key: 'm', fixed: 'left', render: (_, r) => <MemberLink id={String(r.member_id)} name={label(r, 'member_id')} /> }, { title: 'Change', render: (_, r) => <Kinds value={r.kinds} /> }, { title: 'Payer', render: (_, r) => label(r, 'payer_id') },
      { title: 'Found', render: (_, r) => <>{formatDate(r.found_on)} {status === 'open' && days(String(r.found_on), list.data!.today) > 0 && <div><Status tone={r.urgent ? 'bad' : 'none'}>{count(days(String(r.found_on), list.data!.today), 'day')} open</Status></div>}</> },
      { title: 'Owner', render: (_, r) => (r.owner_user_id ? personName(String(r.owner_user_id)) : <Tag color="gold">Unassigned</Tag>) }, ...(status === 'resolved' ? [{ title: 'Outcome', render: (_: unknown, r: ChangeRow) => <PickTag list="coverage_change_outcome" value={r.outcome} /> }, { title: 'Resolved', render: (_: unknown, r: ChangeRow) => formatDate(r.resolved_on) }] : []),
    ]} />
  </>;
}

interface Proposal { key: string; label: string; from: string | null; to: string; state: 'open' | 'accepted' | 'declined'; by?: string }
interface Detail {
  record: RecordRow; steps: OpenStep[]; can_edit: boolean; coverage: RecordRow | null; claims: Array<{ id: string; number: string; from: string; status: string; total: number | null }>; charges: Array<{ id: string; number: string; on: string; status: string }>;
  visits: number; authorizations: Array<{ id: string; number: string; status: string; end: string | null }>; check: { id: string; number: string; headline: string } | null; from: string; needs_supervisor: boolean;
}
const AREA = { path: (id: string) => `/api/eligibility/changes/${id}`, home: '/eligibility?tab=changes', homeName: 'coverage changes' };
const shown = (v: string | null) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? formatDate(v) : v) || <span className="ss-empty">Empty</span>;

export function CoverageChangePage() {
  const { personName, can } = useMeta(); const [check, setCheck] = useState<string | null>(null);
  return <CaseFrame<Detail> object="coverage_change" area={AREA} back="/eligibility?tab=changes">{(d, step) => {
    const r = d.record; const c = d.coverage; const proposals = (r.proposals as Proposal[] | null) ?? []; const lines = String(r.summary ?? '').split('\n').filter(Boolean); const newest = label(r, 'new_coverage_id');
    return {
      title: label(r, 'payer_id') || undefined, noEdit: !d.can_edit,
      banner: d.needs_supervisor && <Alert className="ss-gap-bottom" type="info" showIcon title="A supervisor confirms a new plan or ends coverage." />,
      tabs: [{ key: 'change', label: 'Change', children: <>
        <section className="cp-part"><div className="cp-report-head"><Typography.Title level={5}>What changed</Typography.Title><Space wrap>{step('end')}{step('new_plan')}{step('other')}{step('recheck')}</Space></div><ul className="elig-list">{lines.map((x) => <li key={x}>{x}</li>)}</ul></section>
        {proposals.length > 0 && <section className="cp-part"><div className="cp-report-head"><Typography.Title level={5}>Details that differ</Typography.Title>{step('use')}</div><DataTable<Proposal> rowKey="key" size="small" opens={null} pagination={false} dataSource={proposals} scroll={{ x: 'max-content' }} columns={[
          { title: 'Detail', render: (_, p) => <strong>{p.label}</strong> }, { title: 'On file', render: (_, p) => shown(p.from) }, { title: 'From the payer', render: (_, p) => shown(p.to) }, { title: 'Decision', render: (_, p) => (p.state === 'open' ? <Tag color="gold">Open</Tag> : <>{p.state === 'accepted' ? <Tag color="green">Accepted</Tag> : <Tag>Not used</Tag>} {p.by}</>) },
        ]} /></section>}
        <section className="cp-part"><div className="cp-report-head"><Typography.Title level={5}>Affected from {formatDate(d.from)}</Typography.Title></div>
          {!d.claims.length && !d.charges.length && !d.authorizations.length && <Typography.Text type="secondary">No claims, charges or authorizations</Typography.Text>}
          {d.claims.length > 0 && <DataTable rowKey="id" size="small" className="ss-gap-bottom" pagination={false} dataSource={d.claims} opens={{ to: (x) => `/billing/claims/${x.id}` }} columns={[{ title: 'Claim', render: (_, x) => <strong>{x.number}</strong> }, { title: 'Date of service', render: (_, x) => formatDate(x.from) }, { title: 'Status', render: (_, x) => <PickTag list="claim_status" value={x.status} /> }]} />}
          {d.charges.length > 0 && <DataTable rowKey="id" size="small" className="ss-gap-bottom" pagination={false} dataSource={d.charges} opens={{ to: (x) => `/billing/charges?charge=${x.id}` }} columns={[{ title: 'Unbilled charge', render: (_, x) => <strong>{x.number}</strong> }, { title: 'Date of service', render: (_, x) => formatDate(x.on) }, { title: 'Status', render: (_, x) => <PickTag list="service_line_status" value={x.status} /> }]} />}
          {d.authorizations.length > 0 && <DataTable rowKey="id" size="small" pagination={false} dataSource={d.authorizations} opens={{ to: (x) => `/o/authorization/${x.id}` }} columns={[{ title: 'Authorization', render: (_, x) => <strong>{x.number}</strong> }, { title: 'Status', render: (_, x) => <PickTag list="auth_status" value={x.status} /> }, { title: 'End date', render: (_, x) => formatDate(x.end) || 'No end date' }]} />}
        </section>
      </> }],
      side: <>
        <Side label="Member"><MemberLink id={String(r.member_id)} name={label(r, 'member_id')} /></Side><Side label="Change"><Kinds value={r.kinds} /></Side><Side label="Source"><PickTag list="coverage_change_source" value={r.source} /></Side>
        <Side label="Found">{formatDate(r.found_on)}</Side><Side label="Date asked about">{formatDate(r.service_date)}</Side><Side label="Coverage ended">{formatDate(r.ended_on)}</Side><Side label="Plan the source names">{String(r.new_plan_name ?? '')}</Side>
        {c && <Side label="Coverage on file">{[label(c, 'payer_id'), c.member_number_text].filter(Boolean).join(', ')}<div><Typography.Text type="secondary">{formatDate(c.effective_date) || 'No start date'} to {formatDate(c.end_date) || 'no end date'}</Typography.Text></div></Side>}
        {newest && <Side label="New coverage">{newest}</Side>}
        {d.check && <Side label="Eligibility check"><Typography.Link onClick={() => setCheck(d.check!.id)}>{d.check.number}</Typography.Link></Side>}
        {d.visits > 0 && <Side label="Upcoming appointments"><Link to={`/calendar?member=${String(r.member_id)}`}>{d.visits}</Link></Side>}
        <Side label="Owner">{r.owner_user_id ? personName(String(r.owner_user_id)) : <Tag color="gold">Unassigned</Tag>}</Side><Side label="Backup">{r.backup_user_id ? personName(String(r.backup_user_id)) : null}</Side><Side label="Escalated">{r.escalated_at ? formatDateTime(r.escalated_at) : null}</Side>
        {r.status === 'resolved' && <Side label="Outcome"><PickTag list="coverage_change_outcome" value={r.outcome} />{r.resolved_by ? ` ${personName(String(r.resolved_by))},` : ''} {formatDate(r.resolved_on)}<div className="ss-longtext">{String(r.outcome_note ?? '')}</div></Side>}
        {can('eligibility_check.view') && <CheckDrawer checkId={check} onClose={() => setCheck(null)} onOpenCheck={setCheck} />}
      </>,
    };
  }}</CaseFrame>;
}
