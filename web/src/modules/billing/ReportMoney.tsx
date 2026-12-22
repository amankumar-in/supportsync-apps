// Unbilled charges, payments by period, authorization use and productivity by staff.
import { useQuery } from '@tanstack/react-query';
import { Alert, InputNumber, Tag, Typography } from 'antd';
import { Link } from 'react-router';
import { api } from '../../lib/api';
import { formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import type { AggregateResult } from '../../lib/records';
import type { Filter } from '../../lib/types';
import { useReport } from './data';
import { ColumnChart, csvName, Legend, monthLabel, ReportCard, StackBar, Stats, useReportParams } from './reportShared';
import { count, DeadlineTag, Loaded, LoadError, Money, NothingHere, paths, PickTag, saveCsv, usePickLabel } from './shared';
import type { ActivityRow, FilingState } from './types';
import { DataTable } from '../../platform/DataTable';

// ----- Unbilled -----
interface UnbilledCharge {
  id: string; number: string; member_id: string; member: string; service_date: string; service_code: string; units: number; charge: number | null; expected: number | null; status: string; hold_reason: string | null; hold_detail: string | null;
  filing_deadline: string | null; payer: string | null; filing: FilingState | null; claim_number: string | null; claim_status: string | null; stage: string; daysToDeadline: number | null; daysSinceService: number | null; atRisk: boolean; amountAtRisk: number;
}
interface UnbilledReport {
  asOf: string; summary: Array<{ stage: string; charges: number; amount: number; noRate: number }>; deadlineRisk: { charges: number; amount: number; pastDeadline: number; amountAtRisk: number };
  signedNotesWithoutCharge: Array<{ id: string; number: string; service_date: string; member_id: string }>; charges: UnbilledCharge[];
}
const STAGES: Record<string, { label: string; to: string }> = {
  ready: { label: 'Ready to bill', to: `${paths.charges}?status=ready` }, encounter_only: { label: 'Encounter only', to: `${paths.charges}?status=encounter_only` },
  held: { label: 'On hold', to: `${paths.charges}?status=held` }, on_draft_claim: { label: 'On draft claim', to: `${paths.claims}?status=draft` }, approved_not_sent: { label: 'On approved claim, not submitted', to: `${paths.claims}?status=approved` },
};
const stageLabel = (stage: string) => STAGES[stage]?.label ?? stage.replace(/_/g, ' ');

export function UnbilledReportTab() {
  const pick = usePickLabel();
  const report = useReport<UnbilledReport>('unbilled');
  const u = report.data;
  const exportCsv = u?.charges.length ? () => saveCsv(csvName('unbilled'), ['Charge', 'Member', 'Payer', 'Date of service', 'Code', 'Units', 'Charge amount', 'Expected', 'Stage', 'Hold reason', 'Claim', 'Filing deadline', 'Days to deadline', 'Days since service', 'Amount at risk'],
    u.charges.map((c) => [c.number, c.member, c.payer, c.service_date, c.service_code, c.units, c.charge, c.expected, stageLabel(c.stage), pick('hold_reason', c.hold_reason), c.claim_number, c.filing_deadline, c.daysToDeadline, c.daysSinceService, c.amountAtRisk])) : null;
  return (
    <div className="bl-stack">
      <ReportCard title="Unbilled charges" about={u ? `As of ${formatDate(u.asOf)}` : undefined} onExport={exportCsv}>
        <Loaded query={report} title="Could not load unbilled charges">
          {(r) => (
            <div className="bl-stack">
              <DataTable opens={null}
                size="small" rowKey="stage" dataSource={r.summary} pagination={false} scroll={{ x: 'max-content' }}
                columns={[
                  { title: 'Stage', render: (_, row) => (STAGES[row.stage] && row.charges ? <Link to={STAGES[row.stage]!.to}>{stageLabel(row.stage)}</Link> : stageLabel(row.stage)) },
                  { title: 'Share', width: 140, render: (_, row) => <StackBar name={`${stageLabel(row.stage)} share`} total={r.summary.reduce((s, x) => s + x.charges, 0)} parts={[{ key: 'a', label: 'Charges', value: row.charges, tone: row.stage === 'held' ? 'warn' : 'info' }]} /> },
                  { title: 'Charges', align: 'right', dataIndex: 'charges' },
                  { title: 'Amount', align: 'right', render: (_, row) => <Money value={row.amount} /> },
                  { title: 'No rate', align: 'right', render: (_, row) => (row.noRate ? <Tag color="orange" variant="filled">{row.noRate} excluded from amount</Tag> : 0) },
                ]}
              />
              <Stats items={[
                { label: 'Near timely filing limit', value: r.deadlineRisk.charges, hint: <Money value={r.deadlineRisk.amount} /> },
                { label: 'Past timely filing limit', value: r.deadlineRisk.pastDeadline },
                { label: 'Amount at risk', value: <Money value={r.deadlineRisk.amountAtRisk} />, hint: 'Late filing cost under contract terms' },
              ]} />

              {r.signedNotesWithoutCharge.length > 0 && (
                <div>
                  <Typography.Title level={5} className="bl-rep-subtitle">Signed notes without a charge</Typography.Title>
                  <DataTable opens={{ to: (row) => `/notes/${row.id}` }}
                    size="small" rowKey="id" dataSource={r.signedNotesWithoutCharge} pagination={{ pageSize: 10, hideOnSinglePage: true }} scroll={{ x: 'max-content' }}
                    columns={[
                      { title: 'Note', render: (_, row) => <Link to={`/notes/${row.id}`} className="ss-row-link">{row.number}</Link> },
                      { title: 'Date of service', render: (_, row) => formatDate(row.service_date) },
                      { title: 'Member', render: (_, row) => <Link to={paths.record('member', row.member_id)}>Open member</Link> },
                    ]}
                  />
                </div>
              )}

              <div>
                <Typography.Title level={5} className="bl-rep-subtitle">Charges</Typography.Title>
                <DataTable<UnbilledCharge> opens={{ to: (row) => `${paths.charges}?charge=${row.id}` }}
                  size="small" rowKey="id" dataSource={r.charges} pagination={{ pageSize: 25, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} locale={{ emptyText: <NothingHere text="No unbilled charges" /> }}
                  columns={[
                    { title: 'Charge', render: (_, row) => <Link to={`${paths.charges}?charge=${row.id}`} className="ss-row-link">{row.number}</Link> },
                    { title: 'Date of service', render: (_, row) => formatDate(row.service_date), sorter: (a, b) => a.service_date.localeCompare(b.service_date) },
                    { title: 'Member', render: (_, row) => <Link to={paths.record('member', row.member_id)}>{row.member}</Link> },
                    { title: 'Payer', dataIndex: 'payer' },
                    { title: 'Code', render: (_, row) => <span className="bl-code">{row.service_code}</span> },
                    { title: 'Stage', render: (_, row) => <>{stageLabel(row.stage)}{row.hold_reason && <div className="bl-hint">{pick('hold_reason', row.hold_reason)}</div>}</> },
                    { title: 'Charge', align: 'right', render: (_, row) => (row.charge === null ? <Tag variant="filled">No rate</Tag> : <Money value={row.charge} />) },
                    { title: 'Filing deadline', render: (_, row) => <DeadlineTag date={row.filing_deadline} />, sorter: (a, b) => (a.daysToDeadline ?? 99999) - (b.daysToDeadline ?? 99999) },
                    { title: 'At risk', align: 'right', render: (_, row) => (row.amountAtRisk ? <Money value={row.amountAtRisk} strong /> : <span className="ss-empty">—</span>) },
                  ]}
                />
              </div>
            </div>
          )}
        </Loaded>
      </ReportCard>
    </div>
  );
}

// ----- Payments by period -----
interface ActivityReport { from: string; to: string; rows: ActivityRow[]; totals: ActivityRow }

export function PaymentsReportTab() {
  const { from, to, periodQuery } = useReportParams();
  const report = useReport<ActivityReport>('activity', periodQuery);
  const a = report.data;
  const columns: Array<{ key: keyof ActivityRow; label: string }> = [
    { key: 'charges', label: 'Charges' }, { key: 'expected', label: 'Expected' }, { key: 'payments', label: 'Payer payments' }, { key: 'memberPayments', label: 'Member payments' },
    { key: 'adjustments', label: 'Adjustments' }, { key: 'writeOffs', label: 'Write-offs' }, { key: 'interest', label: 'Interest' }, { key: 'providerAdjustments', label: 'Provider-level adjustments' },
  ];
  const exportCsv = a?.rows.length ? () => saveCsv(csvName('payments-by-month', from, to), ['Month', 'Services', ...columns.map((c) => c.label)],
    [...a.rows.map((r) => [r.period, r.services, ...columns.map((c) => r[c.key] as number)]), ['Total', a.totals.services, ...columns.map((c) => a.totals[c.key] as number)]]) : null;
  return (
    <ReportCard title="Payments by month" onExport={exportCsv}>
      <Loaded query={report} title="Could not load payments">
        {(r) => (!r.rows.length ? <NothingHere text="No charges or payments in this period" /> : (
          <div className="bl-stack">
            <ColumnChart
              name="Charges, payments and adjustments by month" format={(v) => v.toLocaleString('en-US', { style: 'currency', currency: 'USD' })}
              series={[{ key: 'charges', label: 'Charges', tone: 'info' }, { key: 'payments', label: 'Payer payments', tone: 'good' }, { key: 'adjustments', label: 'Adjustments', tone: 'warn' }, { key: 'writeOffs', label: 'Write-offs', tone: 'bad' }]}
              rows={r.rows.map((row) => ({ label: monthLabel(row.period), values: { charges: row.charges, payments: row.payments, adjustments: row.adjustments, writeOffs: row.writeOffs } }))}
            />
            <DataTable<ActivityRow> opens={null}
              size="small" rowKey={(row) => row.period ?? 'x'} dataSource={r.rows} pagination={false} scroll={{ x: 'max-content' }}
              columns={[
                { title: 'Month', fixed: 'left', render: (_, row) => monthLabel(row.period) },
                { title: 'Services', align: 'right', dataIndex: 'services' },
                ...columns.map((c) => ({ title: c.label, align: 'right' as const, render: (_: unknown, row: ActivityRow) => <Money value={row[c.key]} /> })),
              ]}
              summary={() => (
                <DataTable.Summary.Row>
                  <DataTable.Summary.Cell index={0}><Typography.Text strong>Total</Typography.Text></DataTable.Summary.Cell>
                  <DataTable.Summary.Cell index={1} align="right">{r.totals.services}</DataTable.Summary.Cell>
                  {columns.map((c, i) => <DataTable.Summary.Cell key={c.key} index={i + 2} align="right"><Money value={r.totals[c.key]} strong /></DataTable.Summary.Cell>)}
                </DataTable.Summary.Row>
              )}
            />
          </div>
        ))}
      </Loaded>
    </ReportCard>
  );
}

// ----- Authorization use -----
export interface AuthUseRow {
  id: string; number: string; plan_reference: string | null; member_id: string; member: string; payer_id: string | null; payer: string | null; service_code: string | null; status: string; start_date: string | null; end_date: string | null;
  units_authorized: number | null; units_used: number; units_held: number; units_remaining: number | null; percent_used: number | null; days_left: number | null; flags: string[];
}
export interface AuthUseReport { asOf: string; warnPercent: number; warnDays: number; rows: AuthUseRow[] }
const FLAGS: Record<string, { label: string; color: string }> = {
  used_up: { label: 'Units exhausted', color: 'red' }, nearly_used: { label: 'Units low', color: 'orange' }, expired: { label: 'Ended', color: 'red' }, ending_soon: { label: 'Ending soon', color: 'orange' },
};
export function AuthFlags({ flags }: { flags: string[] }) {
  const shown = flags.filter(Boolean);
  if (!shown.length) return <Tag color="green" variant="filled">On track</Tag>;
  return <span className="ss-tags">{shown.map((f) => <Tag key={f} color={FLAGS[f]?.color} variant="filled">{FLAGS[f]?.label ?? f.replace(/_/g, ' ')}</Tag>)}</span>;
}
/** Used, on hold and left, as one bar with the numbers in words beside it. */
export function UnitsBar({ row }: { row: Pick<AuthUseRow, 'units_authorized' | 'units_used' | 'units_held' | 'units_remaining' | 'number'> }) {
  if (row.units_authorized === null || row.units_authorized === undefined) return <Typography.Text type="secondary">No unit limit · {row.units_used} used</Typography.Text>;
  const left = Math.max(0, (row.units_remaining ?? row.units_authorized - row.units_used) - row.units_held);
  return (
    <div className="bl-rep-units">
      <StackBar
        name={`Units of ${row.number}`} total={Math.max(row.units_authorized, row.units_used + row.units_held)}
        parts={[{ key: 'used', label: 'Used', value: row.units_used, tone: 'info' }, { key: 'held', label: 'Held', value: row.units_held, tone: 'warn' }, { key: 'left', label: 'Remaining', value: left, tone: 'track' }]}
      />
      <span className="bl-hint">{row.units_used} used{row.units_held ? ` · ${row.units_held} held` : ''} · {row.units_remaining ?? 0} remaining of {row.units_authorized}</span>
    </div>
  );
}

export function AuthorizationsReportTab() {
  const { get, set } = useReportParams();
  const warnPercent = Math.min(100, Math.max(1, Number(get('warnPercent')) || 80));
  const warnDays = Math.min(365, Math.max(0, get('warnDays') === null ? 30 : Number(get('warnDays')) || 0));
  const report = useReport<AuthUseReport>('authorization-utilization', `warnPercent=${warnPercent}&warnDays=${warnDays}`);
  const r = report.data;
  const exportCsv = r?.rows.length ? () => saveCsv(csvName('authorization-use'), ['Authorization', 'Plan reference', 'Member', 'Payer', 'Code', 'Status', 'Start date', 'End date', 'Days remaining', 'Units authorized', 'Used', 'Held', 'Remaining', 'Used %', 'Warnings'],
    r.rows.map((a) => [a.number, a.plan_reference, a.member, a.payer, a.service_code, a.status, a.start_date, a.end_date, a.days_left, a.units_authorized, a.units_used, a.units_held, a.units_remaining, a.percent_used, a.flags.filter(Boolean).map((f) => FLAGS[f]?.label ?? f).join('; ')])) : null;
  return (
    <ReportCard
      title="Authorization utilization" onExport={exportCsv}
      controls={(
        <>
          <label className="bl-rep-inline">Units warning <InputNumber aria-label="Units used warning percent" min={1} max={100} value={warnPercent} onChange={(v) => set({ warnPercent: String(v ?? 80) })} suffix="%" className="bl-rep-small-input" /></label>
          <label className="bl-rep-inline">Date warning <InputNumber aria-label="Days remaining warning" min={0} max={365} value={warnDays} onChange={(v) => set({ warnDays: String(v ?? 30) })} suffix="days" className="bl-rep-small-input" /></label>
        </>
      )}
    >
      <Loaded query={report} title="Could not load authorization utilization">
        {(data) => (!data.rows.length ? <NothingHere text="No active authorizations" /> : (
          <>
            <Legend items={[{ tone: 'info', label: 'Used' }, { tone: 'warn', label: 'Held' }, { tone: 'track', label: 'Remaining' }]} />
            <DataTable<AuthUseRow> opens={{ to: (row) => paths.record('authorization', row.id) }}
              size="small" rowKey="id" dataSource={data.rows} pagination={{ pageSize: 25, hideOnSinglePage: true }} scroll={{ x: 'max-content' }}
              columns={[
                { title: 'Authorization', render: (_, row) => <><Link to={paths.record('authorization', row.id)} className="ss-row-link">{row.number}</Link>{row.plan_reference && <div className="bl-hint">Plan reference {row.plan_reference}</div>}</> },
                { title: 'Member', render: (_, row) => <Link to={paths.record('member', row.member_id)}>{row.member}</Link> },
                { title: 'Payer', dataIndex: 'payer' },
                { title: 'Code', render: (_, row) => <span className="bl-code">{row.service_code ?? 'Any'}</span> },
                { title: 'Units', width: 240, render: (_, row) => <UnitsBar row={row} />, sorter: (a, b) => (a.percent_used ?? 0) - (b.percent_used ?? 0) },
                { title: 'End date', render: (_, row) => <DeadlineTag date={row.end_date} warnDays={data.warnDays} />, sorter: (a, b) => (a.days_left ?? 99999) - (b.days_left ?? 99999) },
                { title: 'Alerts', render: (_, row) => <AuthFlags flags={row.flags} /> },
                { title: 'Status', render: (_, row) => <PickTag list="auth_status" value={row.status} /> },
              ]}
            />
          </>
        ))}
      </Loaded>
    </ReportCard>
  );
}

// ----- Productivity -----
const METRICS = [
  { key: 'services', metric: 'count', label: 'Services' }, { key: 'units', metric: 'sum:units', label: 'Units' }, { key: 'minutes', metric: 'sum:minutes', label: 'Minutes' },
  { key: 'charge', metric: 'sum:charge', label: 'Charges', money: true }, { key: 'expected', metric: 'sum:expected', label: 'Expected', money: true }, { key: 'paid', metric: 'sum:paid', label: 'Paid', money: true },
] as const;
type MetricKey = typeof METRICS[number]['key'];
interface StaffRow extends Record<MetricKey, number> { id: string; name: string; held: number; notBillable: number }

export function ProductivityReportTab() {
  const { from, to } = useReportParams();
  const { can, personName } = useMeta();
  const showMoney = can('rate.view');
  const allowed = can('service_line.view');
  const period: Filter[] = [{ field: 'service_date', op: 'gte', value: from }, { field: 'service_date', op: 'lte', value: to }];
  const query = useQuery({
    queryKey: ['billing', 'report', 'productivity', from, to, showMoney], enabled: allowed,
    queryFn: async () => {
      const ask = (metric: string, filters: Filter[]) => api<AggregateResult>('/api/o/service_line/aggregate', { json: { groupBy: ['rendering_user_id'], metric, filters } });
      const billable: Filter[] = [...period, { field: 'status', op: 'ne', value: 'non_billable' }];
      const metrics = METRICS.filter((m) => showMoney || !('money' in m));
      const [held, notBillable, ...results] = await Promise.all([
        ask('count', [...period, { field: 'status', op: 'eq', value: 'held' }]), ask('count', [...period, { field: 'status', op: 'eq', value: 'non_billable' }]), ...metrics.map((m) => ask(m.metric, billable)),
      ]);
      const rows = new Map<string, StaffRow>();
      const row = (id: string | null, labels: Record<string, string>) => {
        const key = id ?? 'none';
        if (!rows.has(key)) rows.set(key, { id: key, name: id ? labels[id] ?? personName(id) : 'No rendering provider', services: 0, units: 0, minutes: 0, charge: 0, expected: 0, paid: 0, held: 0, notBillable: 0 });
        return rows.get(key)!;
      };
      metrics.forEach((m, i) => { for (const r of results[i]!.rows) row(r.groups[0] ?? null, results[i]!.labels)[m.key] = r.value; });
      for (const r of held!.rows) row(r.groups[0] ?? null, held!.labels).held = r.value;
      for (const r of notBillable!.rows) row(r.groups[0] ?? null, notBillable!.labels).notBillable = r.value;
      return [...rows.values()].sort((a, b) => b.services - a.services);
    },
  });
  const metrics = METRICS.filter((m) => showMoney || !('money' in m));
  const rows = query.data ?? [];
  const total = (key: MetricKey | 'held' | 'notBillable') => rows.reduce((s, r) => s + r[key], 0);
  const exportCsv = rows.length ? () => saveCsv(csvName('productivity', from, to), ['Rendering provider', ...metrics.map((m) => m.label), 'On hold', 'Not billable'],
    rows.map((r) => [r.name, ...metrics.map((m) => r[m.key]), r.held, r.notBillable])) : null;
  if (!allowed) return <Alert type="info" showIcon title="Your role can’t see charges" description="Ask an administrator for access." />;
  return (
    <ReportCard title="Productivity" onExport={exportCsv}>
      {query.isLoading ? <DataTable opens={null} loading dataSource={[]} columns={[]} /> : query.error ? <LoadError error={query.error} onRetry={() => void query.refetch()} /> : !rows.length ? <NothingHere text="No services in this period" /> : (
        <div className="bl-stack">
          {!showMoney && <Alert type="info" showIcon title="Amounts are hidden" description="Your role can’t see rates." />}
          <DataTable<StaffRow> opens={null}
            size="small" rowKey="id" dataSource={rows} pagination={false} scroll={{ x: 'max-content' }}
            columns={[
              { title: 'Rendering provider', fixed: 'left', dataIndex: 'name' },
              { title: 'Share', width: 140, render: (_, row) => <StackBar name={`${row.name} share of services`} total={total('services')} parts={[{ key: 'a', label: 'Services', value: row.services, tone: 'info' }]} /> },
              ...metrics.map((m) => ({
                title: m.label, align: 'right' as const, sorter: (a: StaffRow, b: StaffRow) => a[m.key] - b[m.key],
                render: (_: unknown, row: StaffRow) => ('money' in m ? <Money value={row[m.key]} /> : <span className="ss-num">{row[m.key].toLocaleString('en-US')}</span>),
              })),
              { title: 'On hold', align: 'right', render: (_, row) => (row.held ? <Link to={`${paths.charges}?status=held&staff=${row.id}`}>{row.held}</Link> : 0) },
              { title: 'Not billable', align: 'right', dataIndex: 'notBillable' },
            ]}
            summary={() => (
              <DataTable.Summary.Row>
                <DataTable.Summary.Cell index={0}><Typography.Text strong>Total · {count(rows.length, 'provider')}</Typography.Text></DataTable.Summary.Cell>
                <DataTable.Summary.Cell index={1} />
                {metrics.map((m, i) => <DataTable.Summary.Cell key={m.key} index={i + 2} align="right">{'money' in m ? <Money value={total(m.key)} strong /> : <Typography.Text strong className="ss-num">{total(m.key).toLocaleString('en-US')}</Typography.Text>}</DataTable.Summary.Cell>)}
                <DataTable.Summary.Cell index={metrics.length + 2} align="right">{total('held')}</DataTable.Summary.Cell>
                <DataTable.Summary.Cell index={metrics.length + 3} align="right">{total('notBillable')}</DataTable.Summary.Cell>
              </DataTable.Summary.Row>
            )}
          />
        </div>
      )}
    </ReportCard>
  );
}
