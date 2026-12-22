// Funding home. Follows the Grants Management home of Salesforce Nonprofit Cloud (awards with spent and remaining)
// and the Blackbaud Grantmaking grantee dashboard (award, payments, reports due): one table of grants with burn rate
// against the time elapsed, the next deliverable and open duplicate-funding flags, and the deliverables due next.
import { PlusOutlined, SearchOutlined } from '@ant-design/icons';
import { Button, Input, Progress, Select, Space, Statistic, Table, Tag, Tooltip, Typography } from 'antd';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { formatDate } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { RecordForm } from '../../../platform/RecordForm';
import { fundingPaths, useFunding, type Overview, type OverviewGrant } from './data';
import { DeadlineTag, elapsedPercent, FundingFrame, Loaded, Money, NoAccess, NothingHere, pct, PickTag, usePhone } from './shared';

/** Spent as a share of the award (the budget when no award amount is typed), against the share of the period that has passed. */
export function pace(g: Pick<OverviewGrant, 'award_amount' | 'actual' | 'percent_used' | 'period_start' | 'period_end' | 'status'>, today: string) {
  const award = Number(g.award_amount ?? 0);
  const used = award > 0 ? Math.round((Number(g.actual) / award) * 1000) / 10 : g.percent_used;
  const elapsed = elapsedPercent(g.period_start, g.period_end, today);
  const live = ['active', 'closing'].includes(g.status);
  let verdict: { text: string; color?: string } | null = null;
  if (live && used !== null && elapsed !== null) verdict = used - elapsed > 10 ? { text: 'Ahead of time', color: 'red' } : elapsed - used > 25 ? { text: 'Behind time', color: 'blue' } : { text: 'On pace', color: 'green' };
  return { used, elapsed, verdict };
}

export function FundingHome() {
  const { can, picklist } = useMeta();
  const navigate = useNavigate();
  const phone = usePhone();
  const allowed = can('grant.view');
  const query = useFunding<Overview>(['overview'], '/overview', allowed);
  const [status, setStatus] = useState<string | undefined>();
  const [funder, setFunder] = useState<string | undefined>();
  const [search, setSearch] = useState('');
  const [adding, setAdding] = useState(false);
  if (!allowed) return <FundingFrame title="Funding"><NoAccess what="see grants" /></FundingFrame>;
  return (
    <FundingFrame
      title="Funding"
      actions={query.data?.can.create ? <Button type="primary" icon={<PlusOutlined />} onClick={() => setAdding(true)}>New grant</Button> : undefined}
    >
      <Loaded query={query} rows={8} title="Could not load funding">
        {(data) => {
          const funders = [...new Map(data.grants.filter((g) => g.funder_id).map((g) => [g.funder_id!, g.funder_name ?? 'Unknown funder'])).entries()];
          const q = search.trim().toLowerCase();
          const rows = data.grants.filter((g) => (!status || g.status === status) && (!funder || g.funder_id === funder) && (!q || `${g.name} ${g.number ?? ''} ${g.funder_name ?? ''}`.toLowerCase().includes(q)));
          const t = data.totals;
          return (
            <>
              <div className="wf-fund-stats">
                <Statistic title="Active grants" value={t.active} />
                <Statistic title="Awarded" value={t.awarded} formatter={(v) => <Money value={v} />} />
                <Statistic title="Spent" value={t.spent} formatter={(v) => <Money value={v} />} />
                <Statistic title="Open deliverables" value={t.open_deliverables} suffix={t.overdue ? <Tag color="red" variant="filled">{t.overdue} overdue</Tag> : undefined} />
                <Statistic title="Duplicate funding flags" value={t.review_flags + t.watch_flags} suffix={t.review_flags ? <Tag color="red" variant="filled">{t.review_flags} to review</Tag> : undefined} />
              </div>
              <div className="wf-fund-toolbar">
                <Input allowClear className="wf-fund-search" prefix={<SearchOutlined />} placeholder="Search grants" aria-label="Search grants" value={search} onChange={(e) => setSearch(e.target.value)} />
                <Select allowClear className="wf-fund-filter" placeholder="Status" aria-label="Status" value={status} onChange={setStatus} options={(picklist('grant_status')?.options ?? []).map((o) => ({ value: o.value, label: o.label }))} />
                <Select allowClear className="wf-fund-filter" placeholder="Funder" aria-label="Funder" value={funder} onChange={setFunder} showSearch={{ optionFilterProp: 'label' }} options={funders.map(([value, label]) => ({ value, label }))} />
                {(status || funder || search) && <Button type="link" onClick={() => { setStatus(undefined); setFunder(undefined); setSearch(''); }}>Clear filters</Button>}
              </div>
              <Table<OverviewGrant>
                size="small" rowKey="id" dataSource={rows} pagination={{ pageSize: 25, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} rowClassName="wf-fund-row"
                locale={{ emptyText: <NothingHere text={data.grants.length ? 'No grants match these filters' : 'No grants'}>{data.can.create && !data.grants.length && <Button type="primary" onClick={() => setAdding(true)}>New grant</Button>}</NothingHere> }}
                columns={[
                  { title: 'Grant', key: 'name', sorter: (a, b) => a.name.localeCompare(b.name), render: (_, g) => <div className="wf-fund-grant"><Link to={fundingPaths.grant(g.id)}>{g.name}</Link>{g.number && <Typography.Text type="secondary"> {g.number}</Typography.Text>}</div>, fixed: phone ? undefined : 'left' },
                  { title: 'Funder', key: 'funder', sorter: (a, b) => (a.funder_name ?? '').localeCompare(b.funder_name ?? ''), render: (_, g) => g.funder_name ?? '—' },
                  { title: 'Status', key: 'status', render: (_, g) => <PickTag list="grant_status" value={g.status} />, sorter: (a, b) => a.status.localeCompare(b.status) },
                  { title: 'Period', key: 'period', sorter: (a, b) => String(a.period_end ?? '').localeCompare(String(b.period_end ?? '')), render: (_, g) => <span className="ss-nowrap">{formatDate(g.period_start)} – {formatDate(g.period_end)}</span> },
                  { title: 'Award', key: 'award', align: 'right', sorter: (a, b) => Number(a.award_amount ?? 0) - Number(b.award_amount ?? 0), render: (_, g) => <Money value={g.award_amount} /> },
                  { title: 'Spent', key: 'spent', align: 'right', sorter: (a, b) => a.actual - b.actual, render: (_, g) => <Money value={g.actual} /> },
                  { title: 'Remaining', key: 'remaining', align: 'right', sorter: (a, b) => (Number(a.award_amount ?? a.budgeted) - a.actual) - (Number(b.award_amount ?? b.budgeted) - b.actual), render: (_, g) => <Money value={Number(g.award_amount ?? g.budgeted) - g.actual} strong /> },
                  {
                    title: 'Burn rate', key: 'burn', width: 200, sorter: (a, b) => (pace(a, data.today).used ?? -1) - (pace(b, data.today).used ?? -1),
                    render: (_, g) => {
                      const p = pace(g, data.today);
                      if (p.used === null) return <span className="ss-empty">—</span>;
                      return (
                        <div className="wf-fund-burn">
                          <Progress percent={Math.min(100, p.used)} size="small" status={p.used > 100 ? 'exception' : 'normal'} format={() => pct(p.used)} aria-label={`${g.name} spent`} />
                          <span className="wf-fund-burn-note">{p.elapsed !== null ? `${pct(p.elapsed)} of period elapsed` : ''} {p.verdict && <Tag color={p.verdict.color} variant="filled">{p.verdict.text}</Tag>}</span>
                        </div>
                      );
                    },
                  },
                  {
                    title: 'Next deliverable', key: 'next', sorter: (a, b) => String(a.next_due ?? '9999').localeCompare(String(b.next_due ?? '9999')),
                    render: (_, g) => (g.next_due ? <Space orientation="vertical" size={0}><DeadlineTag date={g.next_due} /><Typography.Text type="secondary">{g.open_deliverables} open</Typography.Text></Space> : <span className="ss-empty">None open</span>),
                  },
                  {
                    title: 'Duplicate funding', key: 'flags', sorter: (a, b) => b.review_flags + b.watch_flags - (a.review_flags + a.watch_flags),
                    render: (_, g) => (g.review_flags || g.watch_flags
                      ? <Link to={`${fundingPaths.flags}?grant=${g.id}`}><Space size={4}>{g.review_flags > 0 && <Tag color="red" variant="filled">{g.review_flags} review</Tag>}{g.watch_flags > 0 && <Tag color="gold" variant="filled">{g.watch_flags} watch</Tag>}</Space></Link>
                      : <span className="ss-empty">None</span>),
                  },
                ]}
                onRow={(g) => ({ onDoubleClick: () => navigate(fundingPaths.grant(g.id)) })}
              />
              <Typography.Title level={5} className="wf-fund-section-title">Deliverables due next</Typography.Title>
              <Table
                size="small" rowKey="id" dataSource={data.upcoming} pagination={false} scroll={{ x: 'max-content' }}
                locale={{ emptyText: <NothingHere text="No open deliverables" /> }}
                columns={[
                  { title: 'Deliverable', key: 'title', render: (_, d) => <Link to={fundingPaths.grantTab(d.grant_id, 'deliverables')}>{d.title}</Link> },
                  { title: 'Grant', key: 'grant', render: (_, d) => <Link to={fundingPaths.grant(d.grant_id)}>{d.grant_name}</Link> },
                  { title: 'Type', key: 'type', render: (_, d) => <PickTag list="grant_duty_type" value={d.type} /> },
                  { title: 'Owner', key: 'owner', render: (_, d) => d.assignee_name ?? <Tag variant="filled">Unassigned</Tag> },
                  { title: 'Due', key: 'due', sorter: (a, b) => a.due_date.localeCompare(b.due_date), render: (_, d) => <DeadlineTag date={d.due_date} /> },
                ]}
              />
              {data.settings.budgetAlertPercent !== null && t.budget_alerts > 0 && (
                <Tooltip title={`Grants with a budget line or total at ${data.settings.budgetAlertPercent}% or more of budget`}><Tag className="wf-fund-alert" color="orange" variant="filled">{t.budget_alerts} over the {data.settings.budgetAlertPercent}% budget alert</Tag></Tooltip>
              )}
            </>
          );
        }}
      </Loaded>
      <RecordForm object="grant" open={adding} onClose={() => setAdding(false)} onSaved={(r) => navigate(fundingPaths.grant(r.id))} />
    </FundingFrame>
  );
}
