// Unbilled charges, payments by period, authorization use and productivity by staff.
import { useQuery } from '@tanstack/react-query';
import { Alert, InputNumber, Table, Tag, Typography } from 'antd';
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
  ready: { label: 'Ready to bill', to: `${paths.charges}?status=ready` }, encounter_only: { label: 'Encounter only (reported, nothing expected)', to: `${paths.charges}?status=encounter_only` },
  held: { label: 'On hold', to: `${paths.charges}?status=held` }, on_draft_claim: { label: 'On a draft claim', to: `${paths.claims}?status=draft` }, approved_not_sent: { label: 'On an approved claim, not sent', to: `${paths.claims}?status=approved` },
};
const stageLabel = (stage: string) => STAGES[stage]?.label ?? stage.replace(/_/g, ' ');

export function UnbilledReportTab() {
  const pick = usePickLabel();
  const report = useReport<UnbilledReport>('unbilled');
  const u = report.data;
  const exportCsv = u?.charges.length ? () => saveCsv(csvName('unbilled'), ['Charge', 'Member', 'Payer', 'Service date', 'Code', 'Units', 'Charge', 'Expected', 'Stage', 'Hold reason', 'Claim', 'Filing deadline', 'Days to deadline', 'Days since service', 'Amount at risk'],
    u.charges.map((c) => [c.number, c.member, c.payer, c.service_date, c.service_code, c.units, c.charge, c.expected, stageLabel(c.stage), pick('hold_reason', c.hold_reason), c.claim_number, c.filing_deadline, c.daysToDeadline, c.daysSinceService, c.amountAtRisk])) : null;
  return (
    <div className="bl-stack">
      <ReportCard title="Unbilled charges" about={u ? `Services delivered but not yet sent to a payer, as of ${formatDate(u.asOf)}.` : undefined} onExport={exportCsv}>
        <Loaded query={report} title="Could not load unbilled charges">
          {(r) => (
            <div className="bl-stack">
              <Table
                size="small" rowKey="stage" dataSource={r.summary} pagination={false} scroll={{ x: 'max-content' }}
                columns={[
                  { title: 'Where it is waiting', render: (_, row) => (STAGES[row.stage] && row.charges ? <Link to={STAGES[row.stage]!.to}>{stageLabel(row.stage)}</Link> : stageLabel(row.stage)) },
                  { title: 'Share', width: 140, render: (_, row) => <StackBar name={`${stageLabel(row.stage)} share`} total={r.summary.reduce((s, x) => s + x.charges, 0)} parts={[{ key: 'a', label: 'Charges', value: row.charges, tone: row.stage === 'held' ? 'warn' : 'info' }]} /> },
                  { title: 'Charges', align: 'right', dataIndex: 'charges' },
                  { title: 'Amount', align: 'right', render: (_, row) => <Money value={row.amount} /> },
                  { title: 'No rate entered', align: 'right', render: (_, row) => (row.noRate ? <Tag color="orange" variant="filled">{row.noRate} left out of the amount</Tag> : 0) },
                ]}
              />
              <Stats items={[
                { label: 'Close to the filing deadline', value: r.deadlineRisk.charges, hint: <Money value={r.deadlineRisk.amount} /> },
                { label: 'Past the filing deadline', value: r.deadlineRisk.pastDeadline },
                { label: 'Amount at risk', value: <Money value={r.deadlineRisk.amountAtRisk} />, hint: 'what late filing would cost under the contract terms on file' },
              ]} />

              {r.signedNotesWithoutCharge.length > 0 && (
                <div>
                  <Typography.Title level={5} className="bl-rep-subtitle">Signed billable notes with no charge</Typography.Title>
                  <Table
                    size="small" rowKey="id" dataSource={r.signedNotesWithoutCharge} pagination={{ pageSize: 10, hideOnSinglePage: true }} scroll={{ x: 'max-content' }}
                    columns={[
                      { title: 'Note', render: (_, row) => <Link to={paths.record('note', row.id)}>{row.number}</Link> },
                      { title: 'Service date', render: (_, row) => formatDate(row.service_date) },
                      { title: 'Member', render: (_, row) => <Link to={paths.record('member', row.member_id)}>Open the member</Link> },
                    ]}
                  />
                </div>
              )}

              <div>
                <Typography.Title level={5} className="bl-rep-subtitle">Each unbilled charge</Typography.Title>
                <Table<UnbilledCharge>
                  size="small" rowKey="id" dataSource={r.charges} pagination={{ pageSize: 25, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} locale={{ emptyText: <NothingHere text="Everything delivered has been billed" /> }}
                  columns={[
                    { title: 'Charge', render: (_, row) => <Link to={`${paths.charges}?charge=${row.id}`}>{row.number}</Link> },
                    { title: 'Service date', render: (_, row) => formatDate(row.service_date), sorter: (a, b) => a.service_date.localeCompare(b.service_date) },
                    { title: 'Member', render: (_, row) => <Link to={paths.record('member', row.member_id)}>{row.member}</Link> },
                    { title: 'Payer', dataIndex: 'payer' },
                    { title: 'Code', render: (_, row) => <span className="bl-code">{row.service_code}</span> },
                    { title: 'Where', render: (_, row) => <>{stageLabel(row.stage)}{row.hold_reason && <div className="bl-hint">{pick('hold_reason', row.hold_reason)}</div>}</> },
                    { title: 'Charge', align: 'right', render: (_, row) => (row.charge === null ? <Tag variant="filled">Rate not entered</Tag> : <Money value={row.charge} />) },
                    { title: 'File by', render: (_, row) => <DeadlineTag date={row.filing_deadline} />, sorter: (a, b) => (a.daysToDeadline ?? 99999) - (b.daysToDeadline ?? 99999) },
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
    <ReportCard title="Charges and payments by month" about={`Services by date of service and money by the date it was posted, ${formatDate(from)} to ${formatDate(to)}.`} onExport={exportCsv}>
      <Loaded query={report} title="Could not load payments">
        {(r) => (!r.rows.length ? <NothingHere text="Nothing was billed or paid in this period" /> : (
          <div className="bl-stack">
            <ColumnChart
              name="Charges, payments and adjustments by month" format={(v) => v.toLocaleString('en-US', { style: 'currency', currency: 'USD' })}
              series={[{ key: 'charges', label: 'Charges', tone: 'info' }, { key: 'payments', label: 'Payer payments', tone: 'good' }, { key: 'adjustments', label: 'Adjustments', tone: 'warn' }, { key: 'writeOffs', label: 'Write-offs', tone: 'bad' }]}
              rows={r.rows.map((row) => ({ label: monthLabel(row.period), values: { charges: row.charges, payments: row.payments, adjustments: row.adjustments, writeOffs: row.writeOffs } }))}
            />
            <Table<ActivityRow>
              size="small" rowKey={(row) => row.period ?? 'x'} dataSource={r.rows} pagination={false} scroll={{ x: 'max-content' }}
              columns={[
                { title: 'Month', fixed: 'left', render: (_, row) => monthLabel(row.period) },
                { title: 'Services', align: 'right', dataIndex: 'services' },
                ...columns.map((c) => ({ title: c.label, align: 'right' as const, render: (_: unknown, row: ActivityRow) => <Money value={row[c.key]} /> })),
              ]}
              summary={() => (
                <Table.Summary.Row>
                  <Table.Summary.Cell index={0}><Typography.Text strong>Total</Typography.Text></Table.Summary.Cell>
                  <Table.Summary.Cell index={1} align="right">{r.totals.services}</Table.Summary.Cell>
                  {columns.map((c, i) => <Table.Summary.Cell key={c.key} index={i + 2} align="right"><Money value={r.totals[c.key]} strong /></Table.Summary.Cell>)}
                </Table.Summary.Row>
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
  used_up: { label: 'Units used up', color: 'red' }, nearly_used: { label: 'Units nearly used', color: 'orange' }, expired: { label: 'Ended', color: 'red' }, ending_soon: { label: 'Ending soon', color: 'orange' },
};
export function AuthFlags({ flags }: { flags: string[] }) {
  const shown = flags.filter(Boolean);
  if (!shown.length) return <Tag color="green" variant="filled">On track</Tag>;
  return <span className="ss-tags">{shown.map((f) => <Tag key={f} color={FLAGS[f]?.color} variant="filled">{FLAGS[f]?.label ?? f.replace(/_/g, ' ')}</Tag>)}</span>;
}
/** Used, on hold and left, as one bar with the numbers in words beside it. */
export function UnitsBar({ row }: { row: Pick<AuthUseRow, 'units_authorized' | 'units_used' | 'units_held' | 'units_remaining' | 'number'> }) {
  if (row.units_authorized === null || row.units_authorized === undefined) return <Typography.Text type="secondary">No unit limit entered. {row.units_used} used.</Typography.Text>;
  const left = Math.max(0, (row.units_remaining ?? row.units_authorized - row.units_used) - row.units_held);
  return (
    <div className="bl-rep-units">
      <StackBar
        name={`Units of ${row.number}`} total={Math.max(row.units_authorized, row.units_used + row.units_held)}
        parts={[{ key: 'used', label: 'Used', value: row.units_used, tone: 'info' }, { key: 'held', label: 'On held charges', value: row.units_held, tone: 'warn' }, { key: 'left', label: 'Left', value: left, tone: 'track' }]}
      />
      <span className="bl-hint">{row.units_used} used{row.units_held ? `, ${row.units_held} on held charges` : ''}, {row.units_remaining ?? 0} left of {row.units_authorized}</span>
    </div>
  );
}

export function AuthorizationsReportTab() {
  const { get, set } = useReportParams();
  const warnPercent = Math.min(100, Math.max(1, Number(get('warnPercent')) || 80));
  const warnDays = Math.min(365, Math.max(0, get('warnDays') === null ? 30 : Number(get('warnDays')) || 0));
  const report = useReport<AuthUseReport>('authorization-utilization', `warnPercent=${warnPercent}&warnDays=${warnDays}`);
  const r = report.data;
  const exportCsv = r?.rows.length ? () => saveCsv(csvName('authorization-use'), ['Authorization', 'Plan number', 'Member', 'Payer', 'Code', 'Status', 'Start', 'End', 'Days left', 'Units authorized', 'Used', 'On held charges', 'Left', 'Used %', 'Warnings'],
    r.rows.map((a) => [a.number, a.plan_reference, a.member, a.payer, a.service_code, a.status, a.start_date, a.end_date, a.days_left, a.units_authorized, a.units_used, a.units_held, a.units_remaining, a.percent_used, a.flags.filter(Boolean).map((f) => FLAGS[f]?.label ?? f).join('; ')])) : null;
  return (
    <ReportCard
      title="Authorization use" about="Units used against what each plan authorized, so a renewal is asked for before the units or the dates run out." onExport={exportCsv}
      controls={(
        <>
          <label className="bl-rep-inline">Warn at <InputNumber aria-label="Warn when this percent of units is used" min={1} max={100} value={warnPercent} onChange={(v) => set({ warnPercent: String(v ?? 80) })} suffix="%" className="bl-rep-small-input" /> used</label>
          <label className="bl-rep-inline">or <InputNumber aria-label="Warn when this many days are left" min={0} max={365} value={warnDays} onChange={(v) => set({ warnDays: String(v ?? 30) })} className="bl-rep-small-input" /> days left</label>
        </>
      )}
    >
      <Loaded query={report} title="Could not load authorization use">
        {(data) => (!data.rows.length ? <NothingHere text="No authorizations are in force" /> : (
          <>
            <Legend items={[{ tone: 'info', label: 'Used' }, { tone: 'warn', label: 'On held charges' }, { tone: 'track', label: 'Left' }]} />
            <Table<AuthUseRow>
              size="small" rowKey="id" dataSource={data.rows} pagination={{ pageSize: 25, hideOnSinglePage: true }} scroll={{ x: 'max-content' }}
              columns={[
                { title: 'Authorization', render: (_, row) => <><Link to={paths.record('authorization', row.id)}>{row.number}</Link>{row.plan_reference && <div className="bl-hint">Plan number {row.plan_reference}</div>}</> },
                { title: 'Member', render: (_, row) => <Link to={paths.record('member', row.member_id)}>{row.member}</Link> },
                { title: 'Payer', dataIndex: 'payer' },
                { title: 'Code', render: (_, row) => <span className="bl-code">{row.service_code ?? 'Any'}</span> },
                { title: 'Units', width: 240, render: (_, row) => <UnitsBar row={row} />, sorter: (a, b) => (a.percent_used ?? 0) - (b.percent_used ?? 0) },
                { title: 'Ends', render: (_, row) => <DeadlineTag date={row.end_date} warnDays={data.warnDays} />, sorter: (a, b) => (a.days_left ?? 99999) - (b.days_left ?? 99999) },
                { title: 'Standing', render: (_, row) => <AuthFlags flags={row.flags} /> },
                { title: 'Status', render: (_, row) => <PickTag list="auth_status" value={row.status} /> },
              ]}
            />
          </>
        ))}
      </Loaded>
    </ReportCard>
  );
}

// ----- Productivity by staff -----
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
        if (!rows.has(key)) rows.set(key, { id: key, name: id ? labels[id] ?? personName(id) : 'No staff member recorded', services: 0, units: 0, minutes: 0, charge: 0, expected: 0, paid: 0, held: 0, notBillable: 0 });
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
  const exportCsv = rows.length ? () => saveCsv(csvName('productivity-by-staff', from, to), ['Staff member', ...metrics.map((m) => m.label), 'On hold', 'Not billable'],
    rows.map((r) => [r.name, ...metrics.map((m) => r[m.key]), r.held, r.notBillable])) : null;
  if (!allowed) return <Alert type="info" showIcon title="Your role cannot see charges" description="Ask your agency administrator if you need access." />;
  return (
    <ReportCard title="Productivity by staff member" about={`Billable services by the person who delivered them, by date of service from ${formatDate(from)} to ${formatDate(to)}. Services marked not billable are counted apart.`} onExport={exportCsv}>
      {query.isLoading ? <Table loading dataSource={[]} columns={[]} /> : query.error ? <LoadError error={query.error} onRetry={() => void query.refetch()} /> : !rows.length ? <NothingHere text="No services in this period" /> : (
        <div className="bl-stack">
          {!showMoney && <Alert type="info" showIcon title="Amounts are hidden" description="Your role cannot see rates, so this report shows counts, units and minutes only." />}
          <Table<StaffRow>
            size="small" rowKey="id" dataSource={rows} pagination={false} scroll={{ x: 'max-content' }}
            columns={[
              { title: 'Staff member', fixed: 'left', dataIndex: 'name' },
              { title: 'Share of services', width: 140, render: (_, row) => <StackBar name={`${row.name} share of services`} total={total('services')} parts={[{ key: 'a', label: 'Services', value: row.services, tone: 'info' }]} /> },
              ...metrics.map((m) => ({
                title: m.label, align: 'right' as const, sorter: (a: StaffRow, b: StaffRow) => a[m.key] - b[m.key],
                render: (_: unknown, row: StaffRow) => ('money' in m ? <Money value={row[m.key]} /> : <span className="ss-num">{row[m.key].toLocaleString('en-US')}</span>),
              })),
              { title: 'On hold', align: 'right', render: (_, row) => (row.held ? <Link to={`${paths.charges}?status=held&staff=${row.id}`}>{row.held}</Link> : 0) },
              { title: 'Not billable', align: 'right', dataIndex: 'notBillable' },
            ]}
            summary={() => (
              <Table.Summary.Row>
                <Table.Summary.Cell index={0}><Typography.Text strong>Total, {count(rows.length, 'person', 'people')}</Typography.Text></Table.Summary.Cell>
                <Table.Summary.Cell index={1} />
                {metrics.map((m, i) => <Table.Summary.Cell key={m.key} index={i + 2} align="right">{'money' in m ? <Money value={total(m.key)} strong /> : <Typography.Text strong className="ss-num">{total(m.key).toLocaleString('en-US')}</Typography.Text>}</Table.Summary.Cell>)}
                <Table.Summary.Cell index={metrics.length + 2} align="right">{total('held')}</Table.Summary.Cell>
                <Table.Summary.Cell index={metrics.length + 3} align="right">{total('notBillable')}</Table.Summary.Cell>
              </Table.Summary.Row>
            )}
          />
        </div>
      )}
    </ReportCard>
  );
}
