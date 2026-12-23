// Denial analysis (what payers refused and why) and charges on hold by reason.
import { Alert, Typography } from 'antd';
import { Link } from 'react-router';
import { formatDate } from '../../lib/format';
import { useReport } from './data';
import { csvName, ReportCard, StackBar, Stats, useReportParams } from './reportShared';
import { count, Loaded, Money, NothingHere, paths, percent, saveCsv, usePickLabel } from './shared';
import type { HoldRow } from './types';
import { DataTable } from '../../platform/DataTable';

interface DenialReport {
  from: string; to: string; linesAdjudicated: number; linesDenied: number; denialRate: number | null; amountAdjudicated: number; amountDenied: number; denialRateByAmount: number | null;
  topReasons: Array<{ code: string; meaning: string; lines: number; amount: number }>; byPayer: Array<{ id: string; name: string; lines: number; denied: number; denialRate: number | null }>;
  rootCauses: Array<{ root_cause: string | null; items: number; amount: number; closed: number; recovered: number }>; rejections: number; note: string;
}
interface CleanRate { sent: number; decided: number; right: number; firstPassRate: number | null; answered: number; takenIn: number; cleanClaimRate: number | null; note: string }

export function DenialsReportTab() {
  const { from, to, periodQuery } = useReportParams();
  const pick = usePickLabel();
  const report = useReport<DenialReport>('denials', periodQuery);
  const clean = useReport<CleanRate>('clean-claim-rate', periodQuery);
  const d = report.data;
  const exportCsv = d && (d.topReasons.length || d.byPayer.length || d.rootCauses.length) ? () => saveCsv(csvName('denials', from, to), ['Section', 'Name', 'Meaning', 'Lines or items', 'Denied', 'Amount', 'Rate %', 'Recovered'], [
    ...d.topReasons.map((r) => ['Payer reason', r.code, r.meaning, r.lines, r.lines, r.amount, '', '']),
    ...d.byPayer.map((p) => ['Payer', p.name, '', p.lines, p.denied, '', p.denialRate ?? '', '']),
    ...d.rootCauses.map((c) => ['Root cause', pick('denial_root_cause', c.root_cause) || 'None', '', c.items, '', c.amount, '', c.recovered]),
    ['Rejections', 'Claims rejected before adjudication', '', d.rejections, '', '', '', ''],
  ]) : null;

  return (
    <div className="bl-stack">
      <ReportCard title="Denials" onExport={exportCsv}>
        <Loaded query={report} title="Could not load denial report">
          {(r) => (
            <div className="bl-stack">
              <Stats items={[
                { label: 'Denial rate by lines', value: percent(r.denialRate), hint: `${r.linesDenied} of ${count(r.linesAdjudicated, 'line')} adjudicated` },
                { label: 'Denial rate by amount', value: percent(r.denialRateByAmount), hint: <><Money value={r.amountDenied} /> denied</> },
                { label: 'Clean claim rate', value: clean.data ? percent(clean.data.cleanClaimRate) : '…', hint: clean.data ? `${clean.data.takenIn} of ${count(clean.data.answered, 'claim')} taken in without a rejection` : undefined },
                { label: 'First-pass rate', value: clean.data ? percent(clean.data.firstPassRate) : '…', hint: clean.data ? `${clean.data.right} of ${count(clean.data.decided, 'claim')} with an answer were right the first time` : undefined },
                { label: 'Rejections', value: r.rejections, hint: <Link to={`${paths.followUp}?type=rejection`}>View rejections</Link> },
              ]} />
              <Alert type="info" showIcon title={r.note} description={clean.data?.note} />

              <div>
                <Typography.Title level={5} className="bl-rep-subtitle">Top denial reasons</Typography.Title>
                <DataTable opens={null}
                  size="small" rowKey="code" dataSource={r.topReasons} pagination={false} scroll={{ x: 'max-content' }} locale={{ emptyText: <NothingHere text="No denials in this period" /> }}
                  columns={[
                    { title: 'Code', render: (_, row) => <span className="bl-code">{row.code}</span> },
                    { title: 'Description', dataIndex: 'meaning', render: (text: string) => <span className="bl-rep-wrap">{text}</span> },
                    { title: 'Share', width: 140, render: (_, row) => <StackBar name={`${row.code} share of denied amount`} total={r.amountDenied || row.amount} parts={[{ key: 'a', label: 'Denied', value: row.amount, tone: 'bad' }]} /> },
                    { title: 'Lines', align: 'right', dataIndex: 'lines' },
                    { title: 'Amount', align: 'right', render: (_, row) => <Money value={row.amount} strong /> },
                    { title: '', render: () => <Link to={`${paths.followUp}?type=denial`}>View denials</Link> },
                  ]}
                />
              </div>

              <div className="bl-rep-two">
                <div>
                  <Typography.Title level={5} className="bl-rep-subtitle">By payer</Typography.Title>
                  <DataTable opens={null}
                    size="small" rowKey="id" dataSource={r.byPayer} pagination={false} scroll={{ x: 'max-content' }} locale={{ emptyText: <NothingHere text="No adjudicated lines in this period" /> }}
                    columns={[
                      { title: 'Payer', render: (_, row) => <Link to={paths.record('payer', row.id)}>{row.name}</Link> },
                      { title: 'Lines adjudicated', align: 'right', dataIndex: 'lines' },
                      { title: 'Denied', align: 'right', dataIndex: 'denied' },
                      { title: 'Denial rate', align: 'right', render: (_, row) => percent(row.denialRate) },
                    ]}
                  />
                </div>
                <div>
                  <Typography.Title level={5} className="bl-rep-subtitle">Root causes</Typography.Title>
                  <DataTable opens={null}
                    size="small" rowKey={(row) => row.root_cause ?? 'none'} dataSource={r.rootCauses} pagination={false} scroll={{ x: 'max-content' }} locale={{ emptyText: <NothingHere text="No denial items in this period" /> }}
                    columns={[
                      { title: 'Root cause', render: (_, row) => pick('denial_root_cause', row.root_cause) || 'None' },
                      { title: 'Items', align: 'right', dataIndex: 'items' },
                      { title: 'Closed', align: 'right', dataIndex: 'closed' },
                      { title: 'Amount', align: 'right', render: (_, row) => <Money value={row.amount} /> },
                      { title: 'Recovered', align: 'right', render: (_, row) => <Money value={row.recovered} /> },
                    ]}
                  />
                </div>
              </div>
            </div>
          )}
        </Loaded>
      </ReportCard>
    </div>
  );
}

interface HoldsReport { asOf: string; total: number; amount: number; byFirstReason: HoldRow[]; byAnyReason: Array<{ reason: string; charges: number }> }

export function HoldsReportTab() {
  const pick = usePickLabel();
  const report = useReport<HoldsReport>('holds');
  const h = report.data;
  const any = new Map((h?.byAnyReason ?? []).map((r) => [r.reason, r.charges]));
  const exportCsv = h?.byFirstReason.length ? () => saveCsv(csvName('holds'), ['Reason', 'Charges (main reason)', 'Charges (any reason)', 'Amount', 'Oldest date of service', 'Oldest (days)'],
    h.byFirstReason.map((r) => [pick('hold_reason', r.reason), r.charges, any.get(r.reason) ?? r.charges, r.amount, r.oldest_service, r.oldestDays])) : null;
  return (
    <ReportCard title="Charges on hold" about={h ? `As of ${formatDate(h.asOf)}` : undefined} onExport={exportCsv}>
      <Loaded query={report} title="Could not load holds">
        {(r) => (!r.byFirstReason.length ? <NothingHere text="No charges on hold" /> : (
          <div className="bl-stack">
            <Stats items={[{ label: 'Charges on hold', value: r.total }, { label: 'Amount on hold', value: <Money value={r.amount} /> }]} />
            <DataTable<HoldRow> opens={null}
              size="small" rowKey="reason" dataSource={r.byFirstReason} pagination={false} scroll={{ x: 'max-content' }}
              columns={[
                { title: 'Reason', render: (_, row) => <Link to={`${paths.charges}?status=held&hold=${row.reason}`}>{pick('hold_reason', row.reason)}</Link> },
                { title: 'Share', width: 140, render: (_, row) => <StackBar name={`${pick('hold_reason', row.reason)} share of held charges`} total={r.total} parts={[{ key: 'a', label: 'Charges', value: row.charges, tone: 'warn' }]} /> },
                { title: 'Charges', align: 'right', dataIndex: 'charges' },
                { title: 'With this reason', align: 'right', render: (_, row) => any.get(row.reason) ?? row.charges },
                { title: 'Amount', align: 'right', render: (_, row) => <Money value={row.amount} /> },
                { title: 'Oldest date of service', render: (_, row) => formatDate(row.oldest_service) },
                { title: 'Oldest', align: 'right', render: (_, row) => (row.oldestDays === null ? '—' : count(row.oldestDays, 'day')) },
              ]}
            />
          </div>
        ))}
      </Loaded>
    </ReportCard>
  );
}
