// Billing home: the revenue-cycle work queues.
//
// What each part follows (a real product, not a template):
// - One dense table with a row per work queue, its item count, dollars at stake and the age of its oldest item:
//   Epic Resolute's workqueue list (workqueue, items, total amount, oldest item) and athenaOne's billing work buckets.
// - Queues grouped by where the money is (charges, claims, the payer's answer, payments, follow-up), in the order money moves:
//   the claim lifecycle tabs of the Waystar and Availity claim worklists.
// - Empty queues hidden by default with a "Show empty queues" switch, instead of a card for each:
//   Epic lets a user hide workqueues with no items from the list.
// - Hold reasons as sub-rows of "Charges on hold": Epic keeps a charge review workqueue per edit or hold type.
// - Due-soon and overdue counts beside the age: Waystar's denial worklist shows the appeal deadline next to the age.
// - A thin row of revenue-cycle measures and the A/R aging by payer as a table (0–30 … over 120 days):
//   the aging buckets every practice-management system uses (AdvancedMD, Tebra, Waystar analytics). No success banner.
import { ReloadOutlined, RightOutlined } from '@ant-design/icons';
import { Button, Card, Col, Row, Skeleton, Space, Switch, Table, Tag, Tooltip, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { useMeta } from '../../lib/meta';
import { useBilling, useReport } from './data';
import { BillingPage, count, LoadError, Money, NoAccess, paths, percent, TestModeTag, usePhone, usePickLabel } from './shared';
import { PeriodPicker, useReportParams } from './reportShared';
import type { Dashboard } from './types';

interface Child { key: string; label: string; count: number; amount: number; oldest: string | null }
interface Queue { key: string; stage: string; label: string; about: string; owner: string; count: number; amount: number; oldest: string | null; dueSoon: number; overdue: number; children?: Child[] }
interface QueueRow { id: string; key: string; stage: string; label: string; about: string; owner: string; count: number; amount: number; oldest: string | null; dueSoon: number; overdue: number; to: string; parent?: string; children?: QueueRow[] }

const STAGES: Record<string, string> = { charges: 'Charges', claims: 'Claims', payer: 'Payer response', payments: 'Payments', follow_up: 'Follow-up' };
const LINKS: Record<string, string> = {
  held: `${paths.charges}?show=held`, eligibility: '/eligibility', deadline: `${paths.charges}?show=deadline`, ready: `${paths.charges}?show=ready`,
  draft: `${paths.claims}?show=draft`, approved: `${paths.claims}?show=approved`, batches: `${paths.batches}?show=prepared`,
  waiting999: `${paths.batches}?show=waiting`, rejected: `${paths.claims}?show=rejected`, no_answer: `${paths.claims}?show=no_response`,
  to_post: `${paths.remittances}?show=to-post`, unmatched: `${paths.remittances}?show=unmatched`, deposits: `${paths.remittances}?show=unreconciled`,
  denials: `${paths.followUp}?type=denial`, underpaid: `${paths.followUp}?type=underpayment`, appeals: `${paths.followUp}?type=appealed`,
  balance: `${paths.claims}?show=balance`, write_offs: `${paths.followUp}?view=write-offs`, overpayments: `${paths.followUp}?view=overpayments`,
};

const days = (date: string | null) => (date ? Math.round((Date.now() - Date.parse(`${date.slice(0, 10)}T00:00:00`)) / 86400000) : null);
const usd = (v: number | null | undefined) => Number(v ?? 0).toLocaleString('en-US', { style: 'currency', currency: 'USD' });

/** Age of the oldest item with the usual aging colors (31–60, 61–90, over 90). The deadline queue shows the days left instead. */
function Oldest({ row }: { row: QueueRow }) {
  if (!row.count || !row.oldest) return <span className="ss-empty">—</span>;
  if (row.key === 'deadline') {
    const left = -(days(row.oldest) ?? 0);
    return <Tag color={left < 0 ? 'red' : 'orange'} variant="filled">{left < 0 ? `${count(-left, 'day')} past` : `due in ${count(left, 'day')}`}</Tag>;
  }
  const d = Math.max(0, days(row.oldest) ?? 0);
  return <Tag color={d > 90 ? 'red' : d > 60 ? 'volcano' : d > 30 ? 'orange' : undefined} variant="filled">{d === 0 ? 'today' : count(d, 'day')}</Tag>;
}

interface AgingRow { id: string | null; name: string; '0_30': number; '31_60': number; '61_90': number; '91_120': number; over_120: number; total: number }
interface AgingReport { rows: AgingRow[] }
const BUCKETS: Array<['0_30' | '31_60' | '61_90' | '91_120' | 'over_120', string]> = [['0_30', '0–30'], ['31_60', '31–60'], ['61_90', '61–90'], ['91_120', '91–120'], ['over_120', 'Over 120']];

function Kpi({ label, value, hint }: { label: string; value: ReactNode; hint: string }) {
  return <div className="bl-kpi"><dt>{label}</dt><dd>{value}</dd><span className="bl-hint">{hint}</span></div>;
}

export function BillingHome() {
  const { can } = useMeta();
  const pick = usePickLabel();
  const phone = usePhone();
  const { from, to, set } = useReportParams();
  const [showEmpty, setShowEmpty] = useState(false);
  const canView = can('claim.view') || can('service_line.view');
  const canReports = can('reports.view');
  const queues = useBilling<{ asOf: string; queues: Queue[] }>(['work-queues'], '/work-queues', { enabled: canView });
  const dash = useBilling<Dashboard>(['dashboard', from, to], `/reports/dashboard?from=${from}&to=${to}`, { enabled: canView && canReports, keep: true });
  const aging = useReport<AgingReport>('ar-aging', 'by=payer', canView && canReports);
  if (!canView) return <BillingPage title="Work queues"><NoAccess what="see billing" /></BillingPage>;

  const all = queues.data?.queues ?? [];
  const rows: QueueRow[] = all.filter((q) => showEmpty || q.count > 0).map((q) => {
    const to = LINKS[q.key] ?? paths.home;
    const children = q.children?.length
      ? q.children.map((c): QueueRow => ({ id: `${q.key}:${c.key}`, key: c.key, stage: q.stage, label: pick('hold_reason', c.key) || c.key, about: '', owner: '', count: c.count, amount: c.amount, oldest: c.oldest, dueSoon: 0, overdue: 0, to: `${paths.charges}?show=held&hold=${c.key}`, parent: q.key }))
      : undefined;
    return { ...q, id: q.key, to, children };
  });
  const empty = all.filter((q) => q.count === 0).length;
  const open = all.filter((q) => q.count > 0);
  const atStake = open.filter((q) => q.key !== 'ready').reduce((s, q) => s + q.amount, 0);

  const columns: ColumnsType<QueueRow> = [
    { title: 'Work queue', key: 'label', render: (_, r) => (
      <Tooltip title={r.about || undefined} placement="right" mouseEnterDelay={0.5}>
        <Link to={r.to} className={r.parent ? undefined : 'ss-row-link'}>{r.label}</Link>
      </Tooltip>
    ) },
    ...(phone ? [] : [{ title: 'Stage', key: 'stage', render: (_: unknown, r: QueueRow) => (r.parent ? null : STAGES[r.stage] ?? r.stage) }]),
    { title: 'Items', key: 'count', align: 'right', render: (_, r) => <span className={r.count ? 'bl-wq-count' : 'bl-muted'}>{r.count}</span> },
    { title: 'At stake', key: 'amount', align: 'right', render: (_, r) => (r.count ? <Money value={r.amount} /> : <span className="ss-empty">—</span>) },
    { title: 'Oldest', key: 'oldest', render: (_, r) => <Oldest row={r} /> },
    ...(phone ? [] : [
      { title: 'Due soon / overdue', key: 'due', render: (_: unknown, r: QueueRow) => (r.dueSoon || r.overdue ? <Space size={4}>{r.dueSoon ? <Tag color="orange" variant="filled">{r.dueSoon} due soon</Tag> : null}{r.overdue ? <Tag color="red" variant="filled">{r.overdue} overdue</Tag> : null}</Space> : <span className="ss-empty">—</span>) },
      { title: 'Usually worked by', key: 'owner', render: (_: unknown, r: QueueRow) => <span className="bl-hint">{r.owner}</span> },
    ]),
    { title: '', key: 'go', render: (_, r) => <Link to={r.to} aria-label={`Open ${r.label}`}><RightOutlined /></Link> },
  ];

  const d = dash.data;
  return (
    <BillingPage
      title="Work queues" wide tag={d ? <TestModeTag mode={d.ediMode} /> : null}
      about={queues.data ? `${count(open.length, 'queue')} with work · ${usd(atStake)} at stake outside ready to bill · as of ${queues.data.asOf}` : 'Billing work, queue by queue, in the order money moves.'}
      actions={<Button icon={<ReloadOutlined />} onClick={() => { void queues.refetch(); void dash.refetch(); void aging.refetch(); }}>Refresh</Button>}
    >
      <div className="bl-toolbar">
        <Space><Switch size="small" checked={showEmpty} onChange={setShowEmpty} aria-label="Show empty queues" /><span>Show empty queues{empty ? ` (${empty})` : ''}</span></Space>
      </div>
      {queues.error ? <LoadError error={queues.error} onRetry={() => void queues.refetch()} title="Could not load the work queues" /> : phone ? (
        <ul className="bl-wq-list" aria-label="Work queues">
          {queues.isLoading && <Skeleton active />}
          {!queues.isLoading && !rows.length && <Typography.Text type="secondary">No queue has work in it.</Typography.Text>}
          {rows.flatMap((r) => [r, ...(r.children ?? [])]).map((r) => (
            <li key={r.id} className={r.parent ? 'bl-wq-sub' : undefined}>
              <Link to={r.to} className="bl-wq-item">
                <span className="bl-wq-item-name">{r.label}</span>
                <span className="bl-wq-count">{r.count}</span>
                <span className="bl-wq-item-meta">{r.count ? <><Money value={r.amount} /> · <Oldest row={r} /></> : <span className="ss-empty">empty</span>}{r.overdue ? <Tag color="red" variant="filled">{r.overdue} overdue</Tag> : null}</span>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <Table<QueueRow>
          className="bl-table bl-wq" size="small" rowKey="id" loading={queues.isLoading} dataSource={rows} columns={columns} pagination={false} scroll={{ x: 'max-content' }}
          expandable={{ indentSize: 16 }}
          locale={{ emptyText: <Typography.Text type="secondary">No queue has work in it. Turn on “Show empty queues” to see them all.</Typography.Text> }}
        />
      )}

      {canReports && (
        <>
          <div className="bl-row-spread ss-gap-top ss-gap-bottom">
            <Typography.Title level={5} className="bl-section-title">Revenue cycle measures</Typography.Title>
            <PeriodPicker from={from} to={to} onChange={(f, t) => set({ from: f, to: t })} />
          </div>
          {dash.error ? <LoadError error={dash.error} onRetry={() => void dash.refetch()} title="Could not load the measures" /> : !d ? <Skeleton active paragraph={{ rows: 2 }} /> : (
            <dl className="bl-kpis">
              <Kpi label="Days in A/R" value={d.daysInAr === null ? '—' : Number(d.daysInAr).toLocaleString('en-US', { maximumFractionDigits: 1 })} hint="Open balance ÷ average daily charges, last 90 days" />
              <Kpi label="Clean claim rate" value={percent(d.cleanClaimRate)} hint="Passed every check the first time" />
              <Kpi label="First-pass acceptance" value={percent(d.firstPassAcceptanceRate)} hint="Accepted for processing on the first try" />
              <Kpi label="Denial rate" value={percent(d.denialRate)} hint="Lines denied in the period" />
              <Kpi label="Days to payment" value={d.daysToPayment.median === null ? '—' : String(d.daysToPayment.median)} hint={d.daysToPayment.claims ? `Median of ${count(d.daysToPayment.claims, 'paid claim')}` : 'No paid claims yet'} />
              <Kpi label="Open A/R" value={usd(d.aging.total)} hint="Owed on sent claims" />
            </dl>
          )}
          <Row gutter={[16, 16]} className="ss-gap-top">
            <Col xs={24} xl={15}>
              <Card size="small" title="Accounts receivable by payer and age (days since sent)" extra={<Link to={`${paths.reports}?tab=aging`}>Aging report</Link>}>
                {aging.error ? <LoadError error={aging.error} onRetry={() => void aging.refetch()} /> : (
                  <Table<AgingRow>
                    size="small" className="bl-table" rowKey={(r) => r.id ?? r.name} pagination={false} loading={aging.isLoading} dataSource={aging.data?.rows ?? []} scroll={{ x: 'max-content' }}
                    locale={{ emptyText: <Typography.Text type="secondary">Nothing is owed on sent claims.</Typography.Text> }}
                    columns={[
                      { title: 'Payer', key: 'name', render: (_, r) => r.name },
                      ...BUCKETS.map(([k, l]) => ({ title: l, key: k, align: 'right' as const, render: (_: unknown, r: AgingRow) => (Number(r[k]) ? <Money value={r[k]} /> : <span className="ss-empty">—</span>) })),
                      { title: 'Total', key: 'total', align: 'right', render: (_, r) => <Money value={r.total} strong /> },
                    ]}
                  />
                )}
              </Card>
            </Col>
            <Col xs={24} xl={9}>
              <Card size="small" title="Top denial reasons" extra={<Link to={`${paths.reports}?tab=denials&from=${from}&to=${to}`}>Denials report</Link>}>
                <Table
                  size="small" pagination={false} rowKey="code" dataSource={d?.topDenialReasons ?? []} className="bl-table" loading={!d}
                  locale={{ emptyText: <Typography.Text type="secondary">No denials in this period.</Typography.Text> }}
                  columns={[
                    { title: 'Reason', key: 'r', render: (_, r) => <Tooltip title={r.meaning}><span className="bl-wq-reason"><Tag className="bl-code">{r.code}</Tag>{r.meaning}</span></Tooltip> },
                    { title: 'Lines', key: 'l', align: 'right', render: (_, r) => r.lines },
                    { title: 'Amount', key: 'a', align: 'right', render: (_, r) => <Money value={r.amount} /> },
                  ]}
                />
              </Card>
            </Col>
          </Row>
        </>
      )}
    </BillingPage>
  );
}
