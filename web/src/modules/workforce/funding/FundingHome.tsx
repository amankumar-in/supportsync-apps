// Grants the agency has won, with the services a plan and a grant may both pay for as its last tab.
// Grants the agency has won, split by where they stand, and what is due to the funders. Each row says how much is used beside how much of the period has passed.
// Follows the award lists of the leading grants products.
import { useSize } from '../../../ui/size';
import { Button, Input, Select } from 'antd';
import { PartsFrame } from '../../../platform/PartsFrame';
import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { formatDate } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { DataTable } from '../../../platform/DataTable';
import { RecordForm } from '../../../platform/RecordForm';
import { searchBox } from '../../../ui/Choose';
import { Icon } from '../../../ui/Icon';
import { MoreActions, Nothing, Page, Status, type Tone } from '../../../ui/Page';
import { fundingPaths, useFunding, type Overview, type OverviewGrant } from './data';
import { Flags } from './Flags';
import { count, DeadlineTag, elapsedPercent, Loaded, Money, NoAccess, pct, PickTag } from './shared';

/** Used as a share of the award (the budget when no award amount is typed), against the share of the period that has passed. */
export function pace(g: Pick<OverviewGrant, 'award_amount' | 'actual' | 'percent_used' | 'period_start' | 'period_end' | 'status'>, today: string) {
  const award = Number(g.award_amount ?? 0); const used = award > 0 ? Math.round((Number(g.actual) / award) * 1000) / 10 : g.percent_used; const elapsed = elapsedPercent(g.period_start, g.period_end, today);
  let verdict: { text: string; tone: Tone } | null = null;
  if (['active', 'closing'].includes(g.status) && used !== null && elapsed !== null) verdict = used > 100 ? { text: 'Over the award', tone: 'bad' } : used - elapsed > 10 ? { text: 'Used faster than planned', tone: 'warn' } : null;
  return { used, elapsed, verdict };
}
const IN: Record<string, string[]> = { active: ['active', 'closing'], draft: ['draft'], ended: ['closed', 'declined', 'withdrawn'] };

export function FundingHome() {
  const phone = useSize() === 'phone';
  const { can } = useMeta(); const navigate = useNavigate(); const [params] = useSearchParams(); const allowed = can('grant.view'); const flagsToo = can('funding_flag.view'); const query = useFunding<Overview>(['overview'], '/overview', allowed);
  const [q, setQ] = useState(''); const [funder, setFunder] = useState<string | undefined>(); const [adding, setAdding] = useState(false); const asked = params.get('tab') ?? 'active'; const tab = flagsToo && (asked === 'flags' || !allowed) ? 'flags' : asked === 'due' || IN[asked] ? asked : 'active';
  if (!allowed && !flagsToo) return <Page><NoAccess what="see grants" /></Page>;
  const data = query.data; const flags = data ? data.totals.review_flags + data.totals.watch_flags : 0; const add = data?.can.create && <Button type="primary" onClick={() => setAdding(true)}>New grant</Button>; const n = (k: string) => (data?.grants ?? []).filter((g) => IN[k]!.includes(g.status)).length;
  return (
    <PartsFrame title="Grants" by="tab" className="ss-list" views={[...(allowed ? [{ key: 'active', label: 'Active' }, { key: 'due', label: 'Due to funders' }, { key: 'draft', label: 'Drafts' }, { key: 'ended', label: 'Ended' }] : []), ...(flagsToo ? [{ key: 'flags', label: 'Duplicate funding' }] : [])]}
      count={{ active: n('active'), due: data?.upcoming.length ?? 0, draft: n('draft'), ended: 0, flags }} actions={<>{allowed && <MoreActions items={[{ key: 'c', label: 'Funding sources and cost codes', onClick: () => navigate(fundingPaths.sources) }]} />}{add}</>}>
      {tab === 'flags' ? <Flags /> :
      <Loaded query={query} rows={8} title="Could not load the grants">{(d) => {
        if (tab === 'due') return (
          <DataTable opens={{ to: (r) => fundingPaths.grantTab(r.grant_id, 'deliverables') }} rowKey="id" dataSource={d.upcoming} pagination={false} cards={['Due', 'Grant']} scroll={{ x: 'max-content' }} locale={{ emptyText: <Nothing title="Nothing is due" /> }} columns={[
            { title: 'Deliverable', key: 't', render: (_, r) => <><b>{r.title}</b><span className="bl-under"><PickTag list="grant_duty_type" value={r.type} /></span></> }, { title: 'Grant', key: 'g', render: (_, r) => r.grant_name }, { title: 'Owner', key: 'o', render: (_, r) => r.assignee_name ?? 'No one' }, { title: 'Due', key: 'd', render: (_, r) => <DeadlineTag date={r.due_date} /> },
          ]} />
        );
        const mine = d.grants.filter((g) => IN[tab]!.includes(g.status)); const funders = [...new Map(d.grants.filter((g) => g.funder_id).map((g) => [g.funder_id!, g.funder_name ?? 'Unknown funder'])).entries()]; const words = q.trim().toLowerCase();
        const rows = mine.filter((g) => (!funder || g.funder_id === funder) && (!words || `${g.name} ${g.number ?? ''} ${g.funder_name ?? ''}`.toLowerCase().includes(words)));
        return <>
          <div className="ss-list-toolbar">
            <Input allowClear className="bl-search" prefix={<Icon name="search" />} placeholder="Grant or funder" aria-label="Search grants" value={q} onChange={(e) => setQ(e.target.value)} />
            {funders.length > 1 && <Select allowClear className="bl-filter" placeholder="Funder" aria-label="Funder" value={funder} onChange={setFunder} showSearch={searchBox(funders.length)} options={funders.map(([value, l]) => ({ value, label: l }))} />}
            {(q || funder) && <Button type="text" onClick={() => { setQ(''); setFunder(undefined); }}>Clear</Button>}
          </div>
          <DataTable<OverviewGrant> opens={{ to: (g) => fundingPaths.grant(g.id) }} rowKey="id" dataSource={rows} cards={['Used', 'Award', 'Period ends', 'Next due']} scroll={{ x: 'max-content' }} pagination={{ pageSize: 50, hideOnSinglePage: true, showTotal: (t) => count(t, 'grant') }}
            locale={{ emptyText: <Nothing title={mine.length ? 'No grants match' : tab === 'draft' ? 'No drafts' : tab === 'ended' ? 'No ended grants' : 'No active grants'} /> }} columns={[
              { title: 'Grant', key: 'n', render: (_, g) => <><b>{g.name}</b><span className="bl-under">{[g.number, g.funder_name].filter(Boolean).join(', ')}</span></> },
              ...(tab === 'active' ? [] : [{ title: 'Status', key: 's', render: (_: unknown, g: OverviewGrant) => <PickTag list="grant_status" value={g.status} /> }]),
              { title: 'Period ends', key: 'p', render: (_, g) => <span className="ss-keep">{formatDate(g.period_end)}</span> },
              ...(tab === 'active' ? [{ title: 'Next due', key: 'd', render: (_: unknown, g: OverviewGrant) => (g.next_due ? <DeadlineTag date={g.next_due} /> : 'Nothing') }, { title: 'Duplicate funding', key: 'f', render: (_: unknown, g: OverviewGrant) => (g.review_flags + g.watch_flags ? <Status tone={g.review_flags ? 'bad' : 'warn'}>{g.review_flags ? `${g.review_flags} to review` : `${g.watch_flags} to watch`}</Status> : 'None') }] : []),
              { title: 'Used', key: 'u', align: 'right', render: (_, g) => { const p = pace(g, d.today); return <><Money value={g.actual} />{phone && g.award_amount !== null && <> used of <Money value={g.award_amount} /></>}{p.used !== null && (!phone || tab === 'active') && <span className="bl-under">{pct(p.used)}{p.elapsed !== null && tab === 'active' ? `, ${pct(p.elapsed)} of the period passed` : ''}</span>}{p.verdict && <Status tone={p.verdict.tone}>{p.verdict.text}</Status>}</>; } },
              { title: 'Award', key: 'a', align: 'right', render: (_, g) => (g.award_amount === null ? 'Not entered' : <Money value={g.award_amount} strong />) },
            ]} />
        </>;
      }}</Loaded>}
      <RecordForm object="grant" open={adding} onClose={() => setAdding(false)} onSaved={(r) => navigate(fundingPaths.grant(r.id))} />
    </PartsFrame>
  );
}
