// Money owed by payers, by how long it has been owed. Every number opens the claims or charges behind it.
import { Button, Drawer, Segmented, Table, Typography } from 'antd';
import dayjs from 'dayjs';
import { useState } from 'react';
import { Link } from 'react-router';
import { formatDate } from '../../lib/format';
import { useRecords } from '../../lib/records';
import type { Filter } from '../../lib/types';
import { useReport } from './data';
import { csvName, Legend, ReportCard, StackBar, useReportParams } from './reportShared';
import { codeText, count, label, Loaded, LoadError, Money, money, NothingHere, paths, PickTag, saveCsv } from './shared';
import type { AgingKey, Charge, Claim } from './types';

interface AgingRow extends Record<AgingKey | 'total', number> { id: string | null; name: string; claims: number; charges: number }
interface AgingReport { asOf: string; by: 'payer' | 'program'; basis: 'submission' | 'service'; buckets: Array<{ key: AgingKey; label: string }>; rows: AgingRow[]; totals: Record<AgingKey | 'total', number> }
interface DaysInAr { asOf: string; outstanding: number; chargesLast90Days: number; averageDailyCharges: number; daysInAr: number | null; daysToPayment: { median: number | null; p90: number | null; claims: number } }

const TONES: Record<AgingKey, string> = { '0_30': 'good', '31_60': 'info', '61_90': 'warn', '91_120': 'high', over_120: 'bad' };
const WINDOWS: Record<AgingKey, [number, number | null]> = { '0_30': [0, 30], '31_60': [31, 60], '61_90': [61, 90], '91_120': [91, 120], over_120: [121, null] };

interface Drill { row: AgingRow; bucket: AgingKey | null }

/** The date window of one age bucket, counted back from the report date. */
function windowFilters(field: string, asOf: string, bucket: AgingKey | null, endOfDay: boolean): Filter[] {
  if (!bucket) return [];
  const [min, max] = WINDOWS[bucket];
  const day = (n: number) => dayjs(asOf).subtract(n, 'day').format('YYYY-MM-DD');
  const filters: Filter[] = [];
  // 0 to 30 days has no upper date limit: the server counts anything newer than 31 days there.
  if (min > 0) filters.push({ field, op: 'lte', value: endOfDay ? `${day(min)}T23:59:59` : day(min) });
  if (max !== null) filters.push({ field, op: 'gte', value: day(max) });
  return filters;
}

function DrillDrawer({ drill, report, onClose }: { drill: Drill | null; report: AgingReport; onClose: () => void }) {
  const byCharges = report.basis === 'service' || report.by === 'program';
  const exactWindow = report.basis === 'service' || report.by === 'payer';
  const key = report.by === 'program' ? 'program_id' : 'payer_id';
  const who: Filter = drill?.row.id ? { field: key, op: 'eq', value: drill.row.id } : { field: key, op: 'is_empty' };
  const claims = useRecords('claim', {
    filters: [who, { field: 'balance', op: 'gt', value: 0 }, { field: 'status', op: 'in', value: ['submitted', 'accepted', 'rejected', 'adjudicated'] }, { field: 'submitted_at', op: 'is_not_empty' }, ...windowFilters('submitted_at', report.asOf, drill?.bucket ?? null, true)],
    sort: [{ field: 'submitted_at', dir: 'asc' }], pageSize: 100,
  }, Boolean(drill) && !byCharges);
  const charges = useRecords('service_line', {
    filters: [who, { field: 'balance', op: 'gt', value: 0 }, { field: 'status', op: 'in', value: ['on_claim', 'denied'] }, { field: 'claim_id', op: 'is_not_empty' }, ...(report.basis === 'service' ? windowFilters('service_date', report.asOf, drill?.bucket ?? null, false) : [])],
    sort: [{ field: 'service_date', dir: 'asc' }], pageSize: 100,
  }, Boolean(drill) && byCharges);
  const bucketLabel = drill?.bucket ? report.buckets.find((b) => b.key === drill.bucket)?.label : 'all ages';
  const query = byCharges ? charges : claims;
  return (
    <Drawer open={Boolean(drill)} onClose={onClose} size="large" title={drill ? `${drill.row.name}: ${bucketLabel}` : ''} destroyOnHidden>
      {drill && (
        <div className="bl-stack">
          <Typography.Text type="secondary">
            {byCharges ? 'Charges on sent claims that still have a balance.' : 'Sent claims that still have a balance.'}
            {drill.bucket && !exactWindow && ' Ages by date sent cannot be narrowed for a program here, so every open charge of the program is listed.'}
          </Typography.Text>
          {query.error ? <LoadError error={query.error} onRetry={() => void query.refetch()} /> : byCharges ? (
            <Table<Charge>
              size="small" rowKey="id" loading={charges.isLoading} dataSource={(charges.data?.records ?? []) as Charge[]} pagination={false} scroll={{ x: 'max-content' }}
              locale={{ emptyText: <NothingHere text="No open charges here" /> }}
              columns={[
                { title: 'Charge', render: (_, r) => (r.claim_id ? <Link to={paths.claim(r.claim_id)}>{r.number}</Link> : r.number) },
                { title: 'Service date', render: (_, r) => formatDate(r.service_date) },
                { title: 'Member', render: (_, r) => label(r, 'member_id') },
                { title: 'Code', render: (_, r) => <span className="bl-code">{codeText(r)}</span> },
                { title: 'Status', render: (_, r) => <PickTag list="line_status" value={r.status} /> },
                { title: 'Balance', align: 'right', render: (_, r) => <Money value={r.balance} strong /> },
              ]}
            />
          ) : (
            <Table<Claim>
              size="small" rowKey="id" loading={claims.isLoading} dataSource={(claims.data?.records ?? []) as Claim[]} pagination={false} scroll={{ x: 'max-content' }}
              locale={{ emptyText: <NothingHere text="No open claims here" /> }}
              columns={[
                { title: 'Claim', render: (_, r) => <Link to={paths.claim(r.id)}>{r.number}</Link> },
                { title: 'Member', render: (_, r) => label(r, 'member_id') },
                { title: 'Sent', render: (_, r) => formatDate(r.submitted_at) },
                { title: 'Status', render: (_, r) => <PickTag list="claim_status" value={r.status} /> },
                { title: 'Billed', align: 'right', render: (_, r) => <Money value={r.total_charge} /> },
                { title: 'Balance', align: 'right', render: (_, r) => <Money value={r.balance} strong /> },
              ]}
            />
          )}
          {(query.data?.total ?? 0) > 100 && <Typography.Text type="secondary">Showing the oldest 100 of {query.data!.total}.</Typography.Text>}
        </div>
      )}
    </Drawer>
  );
}

export function AgingReportTab() {
  const { set, get } = useReportParams();
  const by = get('by') === 'program' ? 'program' : 'payer';
  const basis = get('basis') === 'service' ? 'service' : 'submission';
  const report = useReport<AgingReport>('ar-aging', `by=${by}&basis=${basis}`);
  const days = useReport<DaysInAr>('days-in-ar');
  const [drill, setDrill] = useState<Drill | null>(null);
  const data = report.data;

  const exportCsv = data?.rows.length ? () => saveCsv(csvName(`ar-aging-by-${by}`), [by === 'program' ? 'Program' : 'Payer', ...data.buckets.map((b) => b.label), 'Total', 'Claims', 'Charges'],
    [...data.rows.map((r) => [r.name, ...data.buckets.map((b) => r[b.key]), r.total, r.claims, r.charges]), ['Total', ...data.buckets.map((b) => data.totals[b.key]), data.totals.total, '', '']]) : null;

  return (
    <div className="bl-stack">
      <ReportCard
        title="Money owed by payers, by age" about={data ? `Balances on sent claims as of ${formatDate(data.asOf)}. Click a number to see what is behind it.` : 'Balances on sent claims.'} onExport={exportCsv}
        controls={(
          <>
            <Segmented aria-label="Group by" value={by} onChange={(value) => set({ by: String(value) })} options={[{ value: 'payer', label: 'By payer' }, { value: 'program', label: 'By program' }]} />
            <Segmented aria-label="Age counted from" value={basis} onChange={(value) => set({ basis: String(value) })} options={[{ value: 'submission', label: 'From date sent' }, { value: 'service', label: 'From date of service' }]} />
          </>
        )}
      >
        <Loaded query={report} title="Could not load the aging report">
          {(r) => (!r.rows.length ? <NothingHere text="No payer owes anything on a sent claim" /> : (
            <>
              <Legend items={r.buckets.map((b) => ({ tone: TONES[b.key], label: b.label }))} />
              <Table<AgingRow>
                className="bl-rep-table" size="small" rowKey={(row) => row.id ?? 'none'} dataSource={r.rows} pagination={false} scroll={{ x: 'max-content' }}
                columns={[
                  { title: r.by === 'program' ? 'Program' : 'Payer', fixed: 'left', render: (_, row) => <Button type="link" className="bl-rep-linkbutton" onClick={() => setDrill({ row, bucket: null })}>{row.name}</Button> },
                  { title: 'Spread', width: 180, render: (_, row) => <StackBar name={`${row.name} by age`} total={row.total} parts={r.buckets.map((b) => ({ key: b.key, label: b.label, value: row[b.key], tone: TONES[b.key] }))} /> },
                  ...r.buckets.map((b) => ({
                    title: b.label, align: 'right' as const,
                    render: (_: unknown, row: AgingRow) => (row[b.key] ? <Button type="link" className="bl-rep-linkbutton ss-num" aria-label={`${row.name}, ${b.label}: ${money(row[b.key])}. Show what is behind it.`} onClick={() => setDrill({ row, bucket: b.key })}>{money(row[b.key])}</Button> : <span className="ss-empty">—</span>),
                  })),
                  { title: 'Total', align: 'right', render: (_, row) => <Money value={row.total} strong /> },
                  { title: 'Claims', align: 'right', dataIndex: 'claims' },
                  { title: 'Charges', align: 'right', dataIndex: 'charges' },
                ]}
                summary={() => (
                  <Table.Summary.Row>
                    <Table.Summary.Cell index={0}><Typography.Text strong>Total</Typography.Text></Table.Summary.Cell>
                    <Table.Summary.Cell index={1}><StackBar name="All by age" total={r.totals.total} parts={r.buckets.map((b) => ({ key: b.key, label: b.label, value: r.totals[b.key], tone: TONES[b.key] }))} /></Table.Summary.Cell>
                    {r.buckets.map((b, i) => <Table.Summary.Cell key={b.key} index={i + 2} align="right"><Money value={r.totals[b.key]} strong /></Table.Summary.Cell>)}
                    <Table.Summary.Cell index={r.buckets.length + 2} align="right"><Money value={r.totals.total} strong /></Table.Summary.Cell>
                    <Table.Summary.Cell index={r.buckets.length + 3} align="right">{r.rows.reduce((s, row) => s + row.claims, 0)}</Table.Summary.Cell>
                    <Table.Summary.Cell index={r.buckets.length + 4} align="right">{r.rows.reduce((s, row) => s + row.charges, 0)}</Table.Summary.Cell>
                  </Table.Summary.Row>
                )}
              />
              <DrillDrawer drill={drill} report={r} onClose={() => setDrill(null)} />
            </>
          ))}
        </Loaded>
      </ReportCard>

      <ReportCard title="How fast money comes in" about="Days in AR is the money still owed divided by an average day of charges over the last 90 days.">
        <Loaded query={days} rows={2} title="Could not load days in AR">
          {(d) => (
            <>
              <dl className="bl-money-strip" aria-label="How fast money comes in">
                <div><dt>Days in AR</dt><dd>{d.daysInAr === null ? 'Not enough data yet' : d.daysInAr.toLocaleString('en-US', { maximumFractionDigits: 1 })} <span className="bl-hint">{money(d.outstanding)} owed</span></dd></div>
                <div><dt>Charges, last 90 days</dt><dd>{money(d.chargesLast90Days)} <span className="bl-hint">{money(d.averageDailyCharges)} a day</span></dd></div>
                <div><dt>Days to payment, middle claim</dt><dd>{d.daysToPayment.median === null ? 'Not enough data yet' : count(d.daysToPayment.median, 'day')}</dd></div>
                <div><dt>Days to payment, 9 in 10 claims</dt><dd>{d.daysToPayment.p90 === null ? 'Not enough data yet' : `${count(d.daysToPayment.p90, 'day')} or less`}</dd></div>
              </dl>
              <Typography.Text type="secondary" className="bl-hint">Days to payment are from {count(d.daysToPayment.claims, 'paid claim')}{d.daysToPayment.claims > 0 && d.daysToPayment.claims < 20 ? ', too few to rely on yet' : ''}.</Typography.Text>
            </>
          )}
        </Loaded>
      </ReportCard>
    </div>
  );
}
