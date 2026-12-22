// Compliance reports for a period, and the yearly breach log the federal form asks for.
import { DownloadOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Button, Select, Space, Typography } from 'antd';
import { useState } from 'react';
import { api } from '../../lib/api';
import { agencyToday, formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DataTable } from '../../platform/DataTable';
import { DateInput } from '../../platform/FieldInput';

type Row = Record<string, string | number | null>;
interface Data { grievances: Row[]; incidents: Row[]; privacy: Row[]; requests: Row[] }
type Column = [title: string, key: string, list?: string];

const cell = (v: unknown) => { const s = v === null || v === undefined ? '' : String(v); return /[",\n]/.test(s) || /^[=+\-@]/.test(s) ? `"${/^[=+\-@]/.test(s) ? "'" : ''}${s.replace(/"/g, '""')}"` : s; };
function save(name: string, columns: string[], rows: unknown[][]) {
  const link = document.createElement('a'); link.href = URL.createObjectURL(new Blob([[columns, ...rows].map((r) => r.map(cell).join(',')).join('\r\n')], { type: 'text/csv' })); link.download = `${name}.csv`; link.click(); URL.revokeObjectURL(link.href);
}

export function Reports() {
  const { option } = useMeta(); const today = agencyToday(); const year = Number(today.slice(0, 4));
  const [from, setFrom] = useState(`${year}-01-01`); const [to, setTo] = useState(today); const [logYear, setLogYear] = useState(year);
  const q = useQuery({ queryKey: ['compliance', 'reports', from, to], queryFn: () => api<Data>(`/api/compliance/reports?from=${from}&to=${to}`), enabled: Boolean(from && to) });
  const log = useQuery({ queryKey: ['compliance', 'breach-log', logYear], queryFn: () => api<{ rows: Row[] }>(`/api/compliance/breach-log?year=${logYear}`) });
  const block = (title: string, rows: Row[] | undefined, columns: Column[], loading: boolean, extra?: React.ReactNode) => {
    const read = (r: Row, [, key, list]: Column) => (list ? option(list, r[key])?.label ?? r[key] : key.endsWith('_on') || key.endsWith('_notice') ? formatDate(r[key]) : r[key]);
    return (
      <section className="cp-part">
        <div className="cp-report-head"><Typography.Title level={5}>{title}</Typography.Title><Space>{extra}<Button size="small" icon={<DownloadOutlined />} disabled={!rows?.length} onClick={() => save(title, columns.map((c) => c[0]), (rows ?? []).map((r) => columns.map((c) => read(r, c))))}>Export</Button></Space></div>
        <DataTable<Row> size="small" rowKey={(r) => JSON.stringify(r)} loading={loading} pagination={{ pageSize: 25, hideOnSinglePage: true }} dataSource={rows ?? []} opens={null} scroll={{ x: 'max-content' }} locale={{ emptyText: `No ${title.toLowerCase()}` }} columns={columns.map((c) => ({ title: c[0], render: (_: unknown, r: Row) => read(r, c) }))} />
      </section>
    );
  };
  return (
    <>
      <div className="cp-bar"><Space wrap><label className="cp-inline">From date <DateInput value={from} onChange={(v) => v && setFrom(String(v))} /></label><label className="cp-inline">To date <DateInput value={to} onChange={(v) => v && setTo(String(v))} /></label></Space></div>
      {block('Grievances and appeals', q.data?.grievances, [['Category', 'category', 'grievance_category'], ['Type', 'kind', 'grievance_kind'], ['Received', 'total'], ['Resolved', 'resolved'], ['Substantiated', 'substantiated'], ['Median days', 'median_days'], ['On time', 'on_time'], ['Late', 'late']], q.isLoading)}
      {block('Incident reports', q.data?.incidents, [['Type', 'type', 'incident_type'], ['Severity', 'severity', 'incident_severity'], ['Submitted', 'total'], ['Closed', 'closed'], ['Reported outside', 'reported_outside']], q.isLoading)}
      {block('Privacy incidents', q.data?.privacy, [['Category', 'category', 'privacy_category'], ['Reported', 'total'], ['Breaches', 'breaches'], ['Members affected', 'members'], ['Closed', 'closed']], q.isLoading)}
      {block('Records requests', q.data?.requests, [['Type', 'kind', 'records_kind'], ['Received', 'total'], ['Completed', 'completed'], ['On time', 'on_time'], ['Late', 'late'], ['With records withheld', 'withheld'], ['Average days', 'average_days']], q.isLoading)}
      {block('Breaches under 500 members', log.data?.rows, [['Number', 'number'], ['Incident date', 'occurred_on'], ['Discovery date', 'discovered_on'], ['Category', 'category', 'privacy_category'], ['Members affected', 'affected_count'], ['First notice', 'first_notice'], ['Last notice', 'last_notice'], ['Containment', 'containment'], ['Lessons learned', 'lessons']], log.isLoading,
        <Select size="small" value={logYear} onChange={setLogYear} aria-label="Year" options={[0, 1, 2, 3, 4, 5].map((n) => ({ value: year - n, label: String(year - n) }))} />)}
    </>
  );
}
