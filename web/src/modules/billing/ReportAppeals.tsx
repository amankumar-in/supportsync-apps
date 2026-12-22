// Disputes and appeals (what was sent, how payers decided, what was overturned) and write-offs by reason.
import { App, Button, Tag, Typography } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { billingPost, useBillingRefresh, useReport } from './data';
import { csvName, ReportCard, Stats, useReportParams } from './reportShared';
import { count, errorText, Loaded, Money, NothingHere, paths, percent, ReasonModal, saveCsv, usePickLabel, type ReasonRequest } from './shared';
import { DataTable } from '../../platform/DataTable';

interface AppealRow { payer_id: string | null; payer: string | null; kind: string; level: number; sent: number; decided: number; overturned: number; upheld: number; waiting: number; amount: number; days: number | null }
interface AppealReport {
  from: string; to: string; rows: AppealRow[]; total: { sent: number; decided: number; overturned: number; upheld: number; waiting: number; amount: number };
  causes: Array<{ cause: string | null; items: number; amount: number; recovered: number }>;
}
interface WriteOffEntry { id: string; number: string; posted_on: string; amount: number; write_off_reason: string | null; notes: string | null; claim_id: string | null; claim_number: string | null; payer: string | null; reverses_id: string | null; reversed: boolean }
interface WriteOffReport { from: string; to: string; byReason: Array<{ reason: string | null; entries: number; amount: number; reversed: number; net: number }>; total: number; entries: WriteOffEntry[] }

const KIND: Record<string, string> = { dispute: 'Payment dispute', appeal: 'Appeal', reconsideration: 'Reconsideration' };

export function AppealsReportTab() {
  const { from, to, periodQuery } = useReportParams();
  const pick = usePickLabel();
  const report = useReport<AppealReport>('appeals', periodQuery);
  const d = report.data;
  const exportCsv = d && (d.rows.length || d.causes.length) ? () => saveCsv(csvName('appeals', from, to), ['Section', 'Payer or cause', 'Type', 'Level', 'Sent or items', 'Decided', 'Overturned', 'Upheld', 'Pending', 'Amount overturned or at risk', 'Average days to decision', 'Recovered'], [
    ...d.rows.map((r) => ['Disputes and appeals', r.payer ?? 'No payer', KIND[r.kind] ?? r.kind, r.level, r.sent, r.decided, r.overturned, r.upheld, r.waiting, r.amount, r.days ?? '', '']),
    ...d.causes.map((c) => ['Root cause at close', pick('denial_close_cause', c.cause) || 'None', '', '', c.items, '', '', '', '', c.amount, '', c.recovered]),
  ]) : null;
  return (
    <div className="bl-stack">
      <ReportCard title="Appeals and disputes" onExport={exportCsv}>
        <Loaded query={report} title="Could not load appeals report">
          {(r) => (
            <div className="bl-stack">
              <Stats items={[
                { label: 'Sent', value: r.total.sent, hint: `${count(r.total.waiting, 'decision')} pending` },
                { label: 'Overturned', value: r.total.overturned, hint: r.total.decided ? `${percent(Math.round((r.total.overturned / r.total.decided) * 1000) / 10)} of ${count(r.total.decided, 'decision')}` : 'No decisions' },
                { label: 'Upheld', value: r.total.upheld },
                { label: 'Amount overturned', value: <Money value={r.total.amount} strong /> },
              ]} />
              <DataTable opens={null}
                size="small" rowKey={(row) => `${row.payer_id}-${row.kind}-${row.level}`} dataSource={r.rows} pagination={false} scroll={{ x: 'max-content' }} locale={{ emptyText: <NothingHere text="No appeals or disputes in this period" /> }}
                columns={[
                  { title: 'Payer', render: (_, row) => (row.payer_id ? <Link to={paths.record('payer', row.payer_id)}>{row.payer}</Link> : '—') },
                  { title: 'Type', render: (_, row) => `${KIND[row.kind] ?? row.kind} · Level ${row.level}` },
                  { title: 'Sent', align: 'right', dataIndex: 'sent' },
                  { title: 'Overturned', align: 'right', dataIndex: 'overturned' },
                  { title: 'Upheld', align: 'right', dataIndex: 'upheld' },
                  { title: 'Pending', align: 'right', dataIndex: 'waiting' },
                  { title: 'Average days to decision', align: 'right', render: (_, row) => row.days ?? '—' },
                  { title: 'Amount overturned', align: 'right', render: (_, row) => <Money value={row.amount} strong /> },
                ]}
              />
              <div>
                <Typography.Title level={5} className="bl-rep-subtitle">Root cause at close</Typography.Title>
                <DataTable opens={null}
                  size="small" rowKey={(row) => row.cause ?? 'none'} dataSource={r.causes} pagination={false} scroll={{ x: 'max-content' }} locale={{ emptyText: <NothingHere text="No items closed in this period" /> }}
                  columns={[
                    { title: 'Root cause', render: (_, row) => pick('denial_close_cause', row.cause) || 'None' },
                    { title: 'Closed items', align: 'right', dataIndex: 'items' },
                    { title: 'Amount at risk', align: 'right', render: (_, row) => <Money value={row.amount} /> },
                    { title: 'Recovered', align: 'right', render: (_, row) => <Money value={row.recovered} strong /> },
                  ]}
                />
              </div>
            </div>
          )}
        </Loaded>
      </ReportCard>
      <WriteOffs />
    </div>
  );
}

function WriteOffs() {
  const { from, to, periodQuery } = useReportParams();
  const { can } = useMeta();
  const { message } = App.useApp();
  const refresh = useBillingRefresh();
  const pick = usePickLabel();
  const report = useReport<WriteOffReport>('write-offs', periodQuery);
  const [reason, setReason] = useState<ReasonRequest | null>(null);
  const d = report.data;
  const exportCsv = d && d.entries.length ? () => saveCsv(csvName('write-offs', from, to), ['Entry', 'Date posted', 'Reason', 'Amount', 'Claim', 'Payer', 'Notes', 'Reversal'], d.entries.map((e) => [e.number, e.posted_on, pick('write_off_reason', e.write_off_reason), e.amount, e.claim_number ?? '', e.payer ?? '', e.notes ?? '', e.reverses_id ? 'Reverses an earlier entry' : e.reversed ? 'Reversed' : ''])) : null;
  return (
    <ReportCard title="Write-offs" onExport={exportCsv}>
      <Loaded query={report} title="Could not load write-off report">
        {(r) => (
          <div className="bl-stack">
            <DataTable opens={null}
              size="small" rowKey={(row) => row.reason ?? 'none'} dataSource={r.byReason} pagination={false} scroll={{ x: 'max-content' }} locale={{ emptyText: <NothingHere text="No write-offs in this period" /> }}
              columns={[
                { title: 'Reason', render: (_, row) => pick('write_off_reason', row.reason) || 'Not set' },
                { title: 'Write-offs', align: 'right', dataIndex: 'entries' },
                { title: 'Written off', align: 'right', render: (_, row) => <Money value={row.amount} /> },
                { title: 'Reversed', align: 'right', render: (_, row) => <Money value={row.reversed} /> },
                { title: 'Net', align: 'right', render: (_, row) => <Money value={row.net} strong /> },
              ]}
              summary={() => (r.byReason.length ? <DataTable.Summary.Row><DataTable.Summary.Cell index={0} colSpan={4}><Typography.Text strong>Total</Typography.Text></DataTable.Summary.Cell><DataTable.Summary.Cell index={4} align="right"><Money value={r.total} strong /></DataTable.Summary.Cell></DataTable.Summary.Row> : null)}
            />
            {r.entries.length > 0 && (
              <DataTable opens={null}
                size="small" rowKey="id" dataSource={r.entries} pagination={r.entries.length > 20 ? { pageSize: 20, showSizeChanger: false } : false} scroll={{ x: 'max-content' }}
                columns={[
                  { title: 'Entry', render: (_, row) => <span className="bl-mono">{row.number}</span> },
                  { title: 'Date posted', render: (_, row) => formatDate(row.posted_on) },
                  { title: 'Reason', render: (_, row) => pick('write_off_reason', row.write_off_reason) || '—' },
                  { title: 'Claim', render: (_, row) => (row.claim_id ? <Link to={paths.claim(row.claim_id)}>{row.claim_number}</Link> : '—') },
                  { title: 'Payer', dataIndex: 'payer', render: (text: string | null) => text ?? '—' },
                  { title: 'Notes', dataIndex: 'notes', render: (text: string | null) => <span className="bl-rep-wrap">{text ?? ''}</span> },
                  { title: 'Amount', align: 'right', render: (_, row) => <Money value={row.amount} strong /> },
                  {
                    title: '', render: (_, row) => (row.reverses_id ? <Tag variant="filled">Reversal</Tag> : row.reversed ? <Tag variant="filled">Reversed</Tag> : can('billing.write_off')
                      ? <Button size="small" onClick={() => setReason({ title: `Reverse write-off ${row.number}`, about: 'Posts a reversing entry today. The balance returns and the closed follow-up item reopens.', okText: 'Reverse', label: 'Reason', onSubmit: async (why) => { try { await billingPost(`/write-offs/${row.id}/reverse`, { reason: why }); message.success('Reversed'); refresh(); } catch (e) { message.error(errorText(e)); throw e; } } })}>Reverse</Button>
                      : null),
                  },
                ]}
              />
            )}
          </div>
        )}
      </Loaded>
      <ReasonModal request={reason} onClose={() => setReason(null)} />
    </ReportCard>
  );
}
