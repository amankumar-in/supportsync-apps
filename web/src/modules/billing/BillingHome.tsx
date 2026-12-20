// Billing home: the biller's work queue. What needs a person today, in the order money moves, and how the revenue cycle is doing.
import { ArrowRightOutlined, ReloadOutlined } from '@ant-design/icons';
import { Alert, Button, Card, Col, Row, Skeleton, Table, Tag, Typography } from 'antd';
import { Link } from 'react-router';
import { useMeta } from '../../lib/meta';
import { useRecords } from '../../lib/records';
import { useBilling, useQueue } from './data';
import { BillingPage, count, LoadError, Money, NoAccess, paths, percent, TestModeTag, usePickLabel } from './shared';
import { Legend, PeriodPicker, StackBar, Stats, useReportParams } from './reportShared';
import type { Dashboard } from './types';

interface Step { key: string; title: string; about: string; n: number; amount?: number | null; to: string; action: string; tone?: 'warn' | 'bad'; show: boolean }

const AGING = [
  { key: '0_30', label: '0–30 days', tone: 'good' }, { key: '31_60', label: '31–60', tone: 'info' }, { key: '61_90', label: '61–90', tone: 'warn' },
  { key: '91_120', label: '91–120', tone: 'high' }, { key: 'over_120', label: 'Over 120', tone: 'bad' },
] as const;

export function BillingHome() {
  const { can } = useMeta();
  const pick = usePickLabel();
  const { from, to, set } = useReportParams();
  const canView = can('claim.view') || can('service_line.view');
  const queue = useQueue(canView);
  const dash = useBilling<Dashboard>(['dashboard', from, to], `/reports/dashboard?from=${from}&to=${to}`, { enabled: canView && can('reports.view'), keep: true });
  const overpaymentCases = useRecords('overpayment_case', { filters: [{ field: 'status', op: 'in', value: ['open', 'confirmed', 'notice_sent'] }], sort: [{ field: 'return_by', dir: 'asc' }], pageSize: 1 }, canView && can('overpayment_case.view'));
  if (!canView) return <BillingPage title="Billing home"><NoAccess what="see billing" /></BillingPage>;
  if (queue.isLoading) return <BillingPage title="Billing home"><Skeleton active paragraph={{ rows: 12 }} /></BillingPage>;
  if (queue.error || !queue.data) return <BillingPage title="Billing home"><LoadError error={queue.error} onRetry={() => void queue.refetch()} title="Could not load the work queue" /></BillingPage>;

  const q = queue.data;
  const d = dash.data;
  const claimCount = (s: string) => q.claims.find((c) => c.status === s)?.count ?? 0;
  const claimAmount = (s: string) => q.claims.find((c) => c.status === s)?.amount ?? 0;
  const followUp = d?.followUp ?? [];
  const denials = followUp.filter((f) => f.type !== 'rejection' && f.type !== 'overpayment');
  const toPost = (d?.remittancesToFinish ?? []).reduce((s, r) => s + r.count, 0);
  const unposted = (d?.remittancesToFinish ?? []).reduce((s, r) => s + r.unposted, 0);

  const steps: Step[] = [
    { key: 'held', title: 'Fix held charges', about: 'Charges a check stopped. Most clear by themselves once the owner saves the fix.', n: q.charges.held, amount: q.charges.held_amount, to: `${paths.charges}?show=held`, action: 'Work holds', tone: q.charges.held ? 'warn' : undefined, show: can('service_line.view') },
    { key: 'deadline', title: 'Bill before the filing deadline', about: 'Unbilled charges close to the payer’s timely filing limit.', n: q.charges.deadline_risk, to: `${paths.charges}?show=deadline`, action: 'See them', tone: q.charges.deadline_risk ? 'bad' : undefined, show: can('service_line.view') },
    { key: 'ready', title: 'Build claims', about: 'Charges that passed every check and are waiting for a claim.', n: q.charges.ready + q.charges.encounter_only, amount: q.charges.ready_amount, to: `${paths.charges}?show=ready`, action: 'Build claims', show: can('service_line.view') },
    { key: 'draft', title: 'Review and approve drafts', about: 'Draft claims need a person to read the checks and confirm the release statement.', n: claimCount('draft'), amount: claimAmount('draft'), to: `${paths.claims}?show=draft`, action: 'Review drafts', show: true },
    { key: 'approved', title: 'Send approved claims', about: 'Approved claims waiting for a batch, a website entry or the mail.', n: claimCount('approved'), amount: claimAmount('approved'), to: `${paths.claims}?show=approved`, action: 'Send', show: true },
    { key: 'rejected', title: 'Correct rejected claims', about: 'Turned back by the clearinghouse or payer before processing. Fix and send again.', n: claimCount('rejected'), amount: claimAmount('rejected'), to: `${paths.claims}?show=rejected`, action: 'Work rejections', tone: claimCount('rejected') ? 'bad' : undefined, show: true },
    { key: 'noanswer', title: 'Follow up on claims with no answer', about: `Sent more than ${d?.noResponse.afterDays ?? 30} days ago with no decision.`, n: d?.noResponse.claims ?? 0, amount: d?.noResponse.amount, to: `${paths.claims}?show=no_response`, action: 'Check status', tone: d?.noResponse.claims ? 'warn' : undefined, show: Boolean(d) },
    { key: 'post', title: 'Post remittances', about: 'Payer payments not fully posted or not yet matched to the bank deposit.', n: toPost, amount: unposted, to: `${paths.remittances}?show=to-post`, action: 'Post payments', show: can('remittance.view') && Boolean(d) },
    { key: 'denials', title: 'Work denials and underpayments', about: 'Open follow-up items with the payer’s reason, the amount at stake and the deadline.', n: denials.reduce((s, f) => s + f.count, 0), amount: denials.reduce((s, f) => s + f.amount, 0), to: paths.followUp, action: 'Open follow-up', tone: denials.some((f) => f.overdue) ? 'bad' : undefined, show: can('work_item.view') && Boolean(d) },
    { key: 'writeoffs', title: 'Approve write-offs', about: 'Requests waiting for a second person with write-off rights.', n: d?.writeOffsWaiting.count ?? 0, amount: d?.writeOffsWaiting.amount, to: `${paths.followUp}?view=write-offs`, action: 'Review', show: (can('billing.write_off') || can('billing.post')) && Boolean(d) },
    { key: 'overpayments', title: 'Return overpayments', about: 'Money the payer paid in error, with the return-by date.', n: overpaymentCases.data?.total ?? 0, to: `${paths.followUp}?view=overpayments`, action: 'Open cases', tone: overpaymentCases.data?.total ? 'warn' : undefined, show: can('overpayment_case.view') },
  ];
  const visible = steps.filter((s) => s.show);
  const open = visible.filter((s) => s.n > 0);

  return (
    <BillingPage
      title="Billing home" wide tag={d ? <TestModeTag mode={d.ediMode} /> : null}
      about={`What needs a person today, in the order money moves. As of ${q.asOf}.`}
      actions={<Button icon={<ReloadOutlined />} onClick={() => { void queue.refetch(); void dash.refetch(); }}>Refresh</Button>}
    >
      {!open.length && <Alert type="success" showIcon className="ss-gap-bottom" title="Nothing is waiting on you" description="Every charge is billed or explained, every claim is out the door, and every payment is posted." />}
      <div className="bl-steps">
        {visible.map((s) => (
          <Link key={s.key} to={s.to} className={`bl-step${s.n ? '' : ' bl-step-done'}${s.tone && s.n ? ` bl-step-${s.tone}` : ''}`}>
            <div className="bl-step-head">
              <span className="bl-step-count">{s.n}</span>
              <span className="bl-step-title">{s.title}</span>
            </div>
            <span className="bl-hint">{s.about}</span>
            <span className="bl-step-foot">{s.amount ? <Money value={s.amount} /> : <span />}<span className="bl-step-action">{s.n ? s.action : 'Nothing waiting'} {s.n ? <ArrowRightOutlined /> : null}</span></span>
          </Link>
        ))}
      </div>

      {can('reports.view') && (
        <>
          <div className="bl-row-spread ss-gap-top ss-gap-bottom">
            <Typography.Title level={4} className="bl-section-title">How billing is doing</Typography.Title>
            <PeriodPicker from={from} to={to} onChange={(f, t) => set({ from: f, to: t })} />
          </div>
          {dash.error ? <LoadError error={dash.error} onRetry={() => void dash.refetch()} title="Could not load the measures" /> : !d ? <Skeleton active /> : (
            <>
              <Stats items={[
                { label: 'Days in A/R', value: d.daysInAr === null ? '—' : Number(d.daysInAr).toLocaleString('en-US', { maximumFractionDigits: 1 }), hint: 'Open balance divided by average daily charges. Lower is better.' },
                { label: 'Clean claim rate', value: percent(d.cleanClaimRate), hint: 'Claims that passed every check the first time.' },
                { label: 'First-pass acceptance', value: percent(d.firstPassAcceptanceRate), hint: 'Claims accepted for processing on the first try.' },
                { label: 'Denial rate', value: percent(d.denialRate), hint: 'Lines denied by the payer in this period.' },
                { label: 'Days to payment', value: d.daysToPayment.median === null ? '—' : `${Number(d.daysToPayment.median).toLocaleString('en-US', { maximumFractionDigits: 1 })} days`, hint: d.daysToPayment.claims ? `Median of ${count(d.daysToPayment.claims, 'paid claim')}; slowest 10% ${d.daysToPayment.p90 ?? '—'} days.` : 'No paid claims yet.' },
              ]} />
              <Row gutter={[16, 16]} className="ss-gap-top">
                <Col xs={24} lg={14}>
                  <Card size="small" title="Accounts receivable by age" extra={<Link to={`${paths.reports}?tab=aging`}>Full aging report</Link>}>
                    <div className="bl-stack">
                      <Typography.Text>Open balance <Money value={d.aging.total} strong /></Typography.Text>
                      <StackBar name="Accounts receivable by age" total={d.aging.total} parts={AGING.map((a) => ({ key: a.key, label: a.label, value: d.aging[a.key], tone: a.tone }))} />
                      <Legend items={AGING.map((a) => ({ tone: a.tone, label: `${a.label}: ${Number(d.aging[a.key] ?? 0).toLocaleString('en-US', { style: 'currency', currency: 'USD' })}` }))} />
                    </div>
                  </Card>
                </Col>
                <Col xs={24} lg={10}>
                  <Card size="small" title="Top denial reasons" extra={<Link to={`${paths.reports}?tab=denials&from=${from}&to=${to}`}>Denials report</Link>}>
                    {d.topDenialReasons.length ? (
                      <Table
                        size="small" pagination={false} rowKey="code" dataSource={d.topDenialReasons} className="bl-table"
                        columns={[
                          { title: 'Reason', key: 'r', render: (_, r) => <span><Tag className="bl-code">{r.code}</Tag>{r.meaning}</span> },
                          { title: 'Lines', key: 'l', align: 'right', render: (_, r) => r.lines },
                          { title: 'Amount', key: 'a', align: 'right', render: (_, r) => <Money value={r.amount} /> },
                        ]}
                      />
                    ) : <Typography.Text type="secondary">No denials in this period.</Typography.Text>}
                  </Card>
                </Col>
                {q.holds.length > 0 && (
                  <Col xs={24}>
                    <Card size="small" title="Why charges are on hold" extra={<Link to={`${paths.reports}?tab=holds`}>Holds report</Link>}>
                      <Table
                        size="small" pagination={false} rowKey="reason" dataSource={q.holds} className="bl-table" scroll={{ x: 'max-content' }}
                        columns={[
                          { title: 'Reason', key: 'r', render: (_, h) => <Link to={`${paths.charges}?show=held&hold=${h.reason}`}>{pick('hold_reason', h.reason) || h.reason}</Link> },
                          { title: 'Charges', key: 'c', align: 'right', render: (_, h) => h.charges },
                          { title: 'Amount', key: 'a', align: 'right', render: (_, h) => <Money value={h.amount} /> },
                          { title: 'Oldest on hold', key: 'o', render: (_, h) => (h.oldestDays !== null ? count(h.oldestDays, 'day') : '—') },
                        ]}
                      />
                    </Card>
                  </Col>
                )}
              </Row>
            </>
          )}
        </>
      )}
    </BillingPage>
  );
}
