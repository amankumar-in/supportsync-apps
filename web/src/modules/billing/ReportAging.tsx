// Money owed by payers, by how long it has been owed. Every number opens the claims or charges behind it.
import { useSize } from '../../ui/size';
import { Button, Drawer, Segmented, Typography } from 'antd';
import dayjs from 'dayjs';
import { useState } from 'react';
import { Link } from 'react-router';
import { formatDate } from '../../lib/format';
import { useRecords } from '../../lib/records';
import type { Filter } from '../../lib/types';
import { Service } from './Service';
import { useReport } from './data';
import { csvName, Legend, ReportCard, StackBar, useReportParams } from './reportShared';
import { count, label, Loaded, LoadError, Money, money, NothingHere, paths, PickTag, saveCsv } from './shared';
import type { AgingKey, Charge, Claim } from './types';
import { DataTable } from '../../platform/DataTable';

interface AgingRow extends Record<AgingKey | 'total', number> { id: string | null; name: string; claims: number; charges: number }
interface AgingReport { asOf: string; by: 'payer' | 'program'; basis: 'submission' | 'service'; buckets: Array<{ key: AgingKey; label: string }>; rows: AgingRow[]; totals: Record<AgingKey | 'total', number> }
interface DaysInAr { asOf: string; outstanding: number; chargesLast90Days: number; averageDailyCharges: number; daysInAr: number | null; daysToPayment: { median: number | null; p90: number | null; claims: number } }

const TONES: Record<AgingKey, string> = { '0_30': 's1', '31_60': 's2', '61_90': 's3', '91_120': 's4', over_120: 's5' };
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
  const bucketLabel = drill?.bucket ? report.buckets.find((b) => b.key === drill.bucket)?.label : 'All ages';
  const query = byCharges ? charges : claims;
  return (
    <Drawer open={Boolean(drill)} onClose={onClose} size="large" title={drill ? `${drill.row.name}: ${bucketLabel}` : ''} destroyOnHidden>
      {drill && (
        <div className="bl-stack">
          {query.error ? <LoadError error={query.error} onRetry={() => void query.refetch()} /> : byCharges ? (
            <DataTable<Charge> opens={{ to: (r) => (r.claim_id ? paths.claim(r.claim_id) : null) }}
              size="small" rowKey="id" loading={charges.isLoading} dataSource={(charges.data?.records ?? []) as Charge[]} pagination={false} scroll={{ x: 'max-content' }}
              locale={{ emptyText: <NothingHere text="No open charges" /> }}
              columns={[
                { title: 'Charge', render: (_, r) => (r.claim_id ? <Link to={paths.claim(r.claim_id)} className="ss-row-link">{r.number}</Link> : r.number) },
                { title: 'Date of service', render: (_, r) => formatDate(r.service_date) },
                { title: 'Member', render: (_, r) => label(r, 'member_id') },
                { title: 'Code', render: (_, r) => <Service row={r} short /> },
                { title: 'Status', render: (_, r) => <PickTag list="line_status" value={r.status} /> },
                { title: 'Balance', align: 'right', render: (_, r) => <Money value={r.balance} strong /> },
              ]}
            />
          ) : (
            <DataTable<Claim> opens={{ to: (r) => paths.claim(r.id) }}
              size="small" rowKey="id" loading={claims.isLoading} dataSource={(claims.data?.records ?? []) as Claim[]} pagination={false} scroll={{ x: 'max-content' }}
              locale={{ emptyText: <NothingHere text="No open claims" /> }}
              columns={[
                { title: 'Claim', render: (_, r) => <Link to={paths.claim(r.id)} className="ss-row-link">{r.number}</Link> },
                { title: 'Member', render: (_, r) => label(r, 'member_id') },
                { title: 'Submitted', render: (_, r) => formatDate(r.submitted_at) },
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
  const narrow = useSize() === 'upright';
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
        title="A/R aging" about={data ? `As of ${formatDate(data.asOf)}` : undefined} onExport={exportCsv}
        controls={(
          <>
            <Segmented aria-label="Group by" value={by} onChange={(value) => set({ by: String(value) })} options={[{ value: 'payer', label: 'By payer' }, { value: 'program', label: 'By program' }]} />
            <Segmented aria-label="Aging basis" value={basis} onChange={(value) => set({ basis: String(value) })} options={[{ value: 'submission', label: 'Date submitted' }, { value: 'service', label: 'Date of service' }]} />
          </>
        )}
      >
        <Loaded query={report} title="Could not load A/R aging">
          {(r) => (!r.rows.length ? <NothingHere text="No open A/R" /> : (
            <>
              <Legend items={r.buckets.map((b) => ({ tone: TONES[b.key], label: b.label }))} />
              <DataTable<AgingRow> opens={{ run: (row) => setDrill({ row, bucket: null }) }}
                className="bl-rep-table" size="small" rowKey={(row) => row.id ?? 'none'} dataSource={r.rows} pagination={false} scroll={{ x: 'max-content' }}
                columns={[
                  { title: r.by === 'program' ? 'Program' : 'Payer', fixed: 'left', render: (_, row) => <span className="bl-stack-tight"><Button type="link" className="bl-rep-linkbutton" onClick={() => setDrill({ row, bucket: null })}>{row.name}</Button>{narrow && <small className="bl-hint">{count(row.claims, 'claim')}, {count(row.charges, 'charge')}</small>}</span> },
                  ...(narrow ? [] : [{ title: 'Distribution', width: 180, render: (_: unknown, row: AgingRow) => <StackBar name={`${row.name} by age`} total={row.total} parts={r.buckets.map((b) => ({ key: b.key, label: b.label, value: row[b.key], tone: TONES[b.key] }))} /> }]),
                  ...r.buckets.map((b) => ({
                    title: narrow ? b.label.replace(' days', '') : b.label, align: 'right' as const,
                    render: (_: unknown, row: AgingRow) => (row[b.key] ? <Button type="link" className="bl-rep-linkbutton ss-num" aria-label={`${row.name}, ${b.label}: ${money(row[b.key])}. View details.`} onClick={() => setDrill({ row, bucket: b.key })}>{money(row[b.key])}</Button> : <span className="ss-empty">—</span>),
                  })),
                  { title: 'Total', align: 'right', render: (_, row) => <Money value={row.total} strong /> },
                  ...(narrow ? [] : [{ title: 'Claims', align: 'right' as const, dataIndex: 'claims' }, { title: 'Charges', align: 'right' as const, dataIndex: 'charges' }]),
                ]}
                summary={() => (
                  <DataTable.Summary.Row>
                    <DataTable.Summary.Cell index={0}><Typography.Text strong>Total</Typography.Text></DataTable.Summary.Cell>
                    {!narrow && <DataTable.Summary.Cell index={1}><StackBar name="All by age" total={r.totals.total} parts={r.buckets.map((b) => ({ key: b.key, label: b.label, value: r.totals[b.key], tone: TONES[b.key] }))} /></DataTable.Summary.Cell>}
                    {r.buckets.map((b, i) => <DataTable.Summary.Cell key={b.key} index={i + 2} align="right"><Money value={r.totals[b.key]} strong /></DataTable.Summary.Cell>)}
                    <DataTable.Summary.Cell index={r.buckets.length + 2} align="right"><Money value={r.totals.total} strong /></DataTable.Summary.Cell>
                    {!narrow && <><DataTable.Summary.Cell index={r.buckets.length + 3} align="right">{r.rows.reduce((s, row) => s + row.claims, 0)}</DataTable.Summary.Cell>
                    <DataTable.Summary.Cell index={r.buckets.length + 4} align="right">{r.rows.reduce((s, row) => s + row.charges, 0)}</DataTable.Summary.Cell></>}
                  </DataTable.Summary.Row>
                )}
              />
              <DrillDrawer drill={drill} report={r} onClose={() => setDrill(null)} />
            </>
          ))}
        </Loaded>
      </ReportCard>

      <ReportCard title="Collection metrics">
        <Loaded query={days} rows={2} title="Could not load days in AR">
          {(d) => (
            <>
              <dl className="bl-money-strip" aria-label="Collection metrics">
                <div><dt>Days in AR</dt><dd>{d.daysInAr === null ? 'Not enough data' : d.daysInAr.toLocaleString('en-US', { maximumFractionDigits: 1 })} <span className="bl-hint">{money(d.outstanding)} open A/R</span></dd></div>
                <div><dt>Charges, last 90 days</dt><dd>{money(d.chargesLast90Days)} <span className="bl-hint">{money(d.averageDailyCharges)} per day</span></dd></div>
                <div><dt>Days to payment (median)</dt><dd>{d.daysToPayment.median === null ? 'Not enough data' : count(d.daysToPayment.median, 'day')}</dd></div>
                <div><dt>Days to payment (90th percentile)</dt><dd>{d.daysToPayment.p90 === null ? 'Not enough data' : count(d.daysToPayment.p90, 'day')}</dd></div>
              </dl>
              <Typography.Text type="secondary" className="bl-hint">Based on {count(d.daysToPayment.claims, 'paid claim')}{d.daysToPayment.claims > 0 && d.daysToPayment.claims < 20 ? ' · Small sample' : ''}</Typography.Text>
            </>
          )}
        </Loaded>
      </ReportCard>
    </div>
  );
}
