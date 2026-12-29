// County referrals as a work queue: what waits to be verified, what is in use and what is finished, each with its one next step. Precedent: the referral queues of Salesforce
// Health Cloud and CaseWorthy (state tabs, next step and due date in the row).
import { useQuery } from '@tanstack/react-query';
import { Button, Input, Select, Skeleton } from 'antd';
import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DataTable } from '../../platform/DataTable';
import { Choose } from '../../ui/Choose';
import { Icon } from '../../ui/Icon';
import { MoreActions, Nothing, Page, Status, Panel } from '../../ui/Page';
import { NewButton, ViewHead } from '../../ui/ListBar';
import { useSize } from '../../ui/size';
import { act } from '../cards/data';
import { CountyReports } from './dialogs';
import { NewReferral } from './NewReferral';
import type { Queue, Row, Tab } from './types';

export function QueuePage() {
  const [params, setParams] = useSearchParams(); const navigate = useNavigate(); const { can } = useMeta(); const tab = (['verify', 'active', 'closed'] as const).find((t) => t === params.get('tab')) ?? 'active'; const page = Number(params.get('page') ?? 1);
  const [text, setText] = useState(params.get('q') ?? ''); const q = params.get('q') ?? ''; const service = params.get('service'); const mine = params.get('mine') === '1'; const [adding, setAdding] = useState(false); const [reports, setReports] = useState(false); const phone = useSize() === 'phone';
  const put = (next: Record<string, string | null>) => setParams((p) => { const n = new URLSearchParams(p); n.delete('page'); for (const [k, v] of Object.entries(next)) { if (v) n.set(k, v); else n.delete(k); } return n; }, { replace: true });
  useEffect(() => { const t = setTimeout(() => { if (text.trim() !== q) put({ q: text.trim() || null }); }, 300); return () => clearTimeout(t); });
  const list = useQuery({ queryKey: ['county', 'queue', tab, q, service, mine, page], queryFn: () => act<Queue>('list_county_referrals', { tab, q: q || undefined, service, mine, page }), placeholderData: (p) => p }); const d = list.data; const filtered = Boolean(q || service || mine);
  const label = (t: Tab, name: string) => ({ key: t, name, count: d?.counts[t] });
  return (
    <Page cards className={phone ? 'ss-list ls-led' : undefined}>
      <ViewHead title="County referrals" value={tab} onChange={(t) => put({ tab: t })} views={[label('verify', 'To verify'), { ...label('active', 'Active'), title: 'Active cases' }, { ...label('closed', 'Closed'), title: 'Closed cases' }]}
        actions={<><MoreActions items={[...(can('reports.build') ? [{ key: 'reports', icon: <Icon name="reports" />, label: 'Schedule county reports', onClick: () => setReports(true) }] : []), { key: 'all', icon: <Icon name="table" />, label: 'All fields and export', onClick: () => navigate('/o/county_authorization') }]} />{d?.can_add && <NewButton words="New referral" onClick={() => setAdding(true)} />}</>} />
      <Panel className={d && !d.rows.length && !filtered ? 'cy-bare' : undefined}>
      {!(d && !d.rows.length && !filtered) && <div className="cy-filters l-flex l-wrap l-g8 ss-gap-bottom">
        <Input allowClear prefix={<Icon name="search" />} aria-label="Search county referrals" placeholder="Search" value={text} onChange={(e) => setText(e.target.value)} />
        <Select allowClear aria-label="Service" placeholder="Service" value={service ?? undefined} onChange={(v) => put({ service: v ?? null })} options={d?.services ?? []} />
        <Choose view label="Member filter" value={mine ? 'mine' : 'all'} onChange={(v) => put({ mine: v === 'mine' ? '1' : null })} options={[{ value: 'all', label: 'All' }, { value: 'mine', label: 'Mine' }]} />
      </div>}
      {list.isLoading ? <Skeleton active paragraph={{ rows: 8 }} /> : list.error || !d ? <Nothing title="County referrals could not be loaded." action={<Button onClick={() => void list.refetch()}>Try again</Button>} /> : (
        <DataTable<Row> rowKey="id" dataSource={d.rows} opens={{ to: (r) => `/county-referrals/${r.id}` }} cards={['service', 'step']} pagination={d.total > 50 ? { current: page, pageSize: 50, total: d.total, showSizeChanger: false, onChange: (n) => setParams((p) => { const x = new URLSearchParams(p); x.set('page', String(n)); return x; }) } : false}
          locale={{ emptyText: <Nothing title={filtered ? 'No county referrals match' : tab === 'verify' ? 'No referrals to verify' : tab === 'active' ? 'No active county referrals' : 'No closed county referrals'} sign={filtered ? undefined : 'file'} action={filtered ? <Button onClick={() => { setText(''); put({ q: null, service: null, mine: null }); }}>Clear filters</Button> : tab === 'active' && d?.can_add ? <Button onClick={() => setAdding(true)}>New referral</Button> : undefined}>{filtered ? null : tab === 'active' ? 'A county referral stays here while there is something to do on it: the next step, its units and its last day.' : tab === 'verify' ? 'A referral that was read from a county document waits here until a person checks it.' : 'A county referral moves here when it is closed.'}</Nothing> }}
          columns={[
            { title: 'Participant', key: 'member', render: (_, r) => <><b>{r.member ?? 'No member yet'}</b><small className="cy-sub">{r.referral_number}{r.version > 1 ? `, version ${r.version}` : ''}</small></> },
            { title: 'Service', key: 'service', render: (_, r) => <>{r.service}<small className="cy-sub">{r.county}</small></> },
            ...(tab === 'closed' ? [] : [{ title: 'Next step', key: 'step', render: (_: unknown, r: Row) => (r.step ? <>{r.step.title}{r.step.due && <small className="cy-sub">{r.step.late ? <Status tone="bad">Due {formatDate(r.step.due)}</Status> : `Due ${formatDate(r.step.due)}`}</small>}</> : <span className="cy-quiet">Nothing to do</span>) }]),
            ...(phone ? [] : [
              { title: 'Units used', key: 'units', align: 'right' as const, render: (_: unknown, r: Row) => `${r.used} of ${r.units}` },
              { title: 'Received', key: 'received', render: (_: unknown, r: Row) => formatDate(r.received) }, { title: 'Ends', key: 'end', render: (_: unknown, r: Row) => formatDate(r.end_date) },
            ]),
            ...(tab === 'closed' ? [{ title: 'Status', key: 'status', render: (_: unknown, r: Row) => <Status tone="none">{r.status === 'closed' ? 'Closed' : 'Earlier version'}</Status> }] : []),
          ]} />
      )}
      </Panel>
      {adding && <NewReferral services={d?.services ?? []} onClose={() => setAdding(false)} onSaved={(id) => navigate(`/county-referrals/${id}`)} />}
      {reports && <CountyReports onClose={() => setReports(false)} />}
    </Page>
  );
}
