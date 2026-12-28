// Compliance reports for a period, and the yearly breach log the federal form asks for.
import { useQuery } from '@tanstack/react-query';
import { Select } from 'antd';
import { useState } from 'react';
import { api } from '../../lib/api';
import { useSaveRows } from '../../platform/save-rows';
import { agencyToday, formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DataTable } from '../../platform/DataTable';
import { MoreActions, Section } from '../../ui/Page';
import { GrievanceReport } from './GrievanceReport';
import { IncidentReport } from './IncidentReport';
import { DateInput } from '../../platform/FieldInput';
import { useSize } from '../../ui/size';
import { Figures } from './Figures';

type Row = Record<string, string | number | null | string[]>;
interface Data { note: string; incidents: Row[]; privacy: Row[]; requests: Row[] }
type Column = [title: string, key: string, list?: string];

export function Reports() {
  const save = useSaveRows(); const phone = useSize() === 'phone'; const { option } = useMeta(); const today = agencyToday(); const year = Number(today.slice(0, 4));
  const [from, setFrom] = useState(`${year}-01-01`); const [to, setTo] = useState(today); const [logYear, setLogYear] = useState(year);
  const q = useQuery({ queryKey: ['compliance', 'reports', from, to], queryFn: () => api<Data>(`/api/compliance/reports?from=${from}&to=${to}`), enabled: Boolean(from && to) });
  const log = useQuery({ queryKey: ['compliance', 'breach-log', logYear], queryFn: () => api<{ rows: Row[] }>(`/api/compliance/breach-log?year=${logYear}`) });
  const block = (title: string, rows: Row[] | undefined, columns: Column[], loading: boolean, extra?: React.ReactNode) => {
    const read = (r: Row, [, key, list]: Column) => (list ? option(list, r[key])?.label ?? r[key] : key.endsWith('_on') || key.endsWith('_notice') ? formatDate(r[key]) : r[key]) as string | number | null;
    return (
      <Section title={title} extra={<span className="l-flex l-mid l-g4">{extra}{save && <MoreActions items={[{ key: 'export', label: 'Export this table', disabled: !rows?.length, onClick: () => save(title, columns.map((c) => c[0]), [...(rows ?? []).map((r) => columns.map((c) => ((r.not_shown as string[] | undefined)?.includes(c[1]) ? 'Not shown' : read(r, c)))), ...(rows?.some((r) => (r.not_shown as string[] | undefined)?.length) ? [[q.data?.note ?? '']] : [])]) }]} />}</span>}>
        {phone && rows?.length ? <Figures heads={columns.map((c) => c[0])} rows={rows.map((r) => columns.map((c) => read(r, c)))} /> : <DataTable<Row> rowKey={(r) => JSON.stringify(r)} loading={loading} pagination={{ pageSize: 25, hideOnSinglePage: true }} dataSource={rows ?? []} opens={null} scroll={{ x: 'max-content' }} locale={{ emptyText: `No ${title.toLowerCase()}` }} columns={columns.map((c, i) => ({ title: c[0], align: i && typeof rows?.[0]?.[c[1]] === 'number' ? 'right' as const : undefined, render: (_: unknown, r: Row) => (i === 0 ? <strong>{read(r, c)}</strong> : read(r, c) ?? '—') }))} />}
      </Section>
    );
  };
  return (
    <>
      <div className="cp-bar cp-range"><label className="cp-inline">From date <DateInput value={from} onChange={(v) => v && setFrom(String(v))} /></label><label className="cp-inline">To date <DateInput value={to} onChange={(v) => v && setTo(String(v))} /></label></div>
      <GrievanceReport from={from} to={to} />
      <IncidentReport from={from} to={to} />
      {block('Privacy incidents', q.data?.privacy, [['Category', 'category', 'privacy_category'], ['Reported', 'total'], ['Breaches', 'breaches'], ['Members affected', 'members'], ['Closed', 'closed']], q.isLoading)}
      {block('Records requests', q.data?.requests, [['Type', 'kind', 'records_kind'], ['Received', 'total'], ['Completed', 'completed'], ['On time', 'on_time'], ['Late', 'late'], ['With records withheld', 'withheld'], ['Average days', 'average_days']], q.isLoading)}
      {block('Breaches under 500 members', log.data?.rows, [['Number', 'number'], ['Incident date', 'occurred_on'], ['Discovery date', 'discovered_on'], ['Category', 'category', 'privacy_category'], ['Members affected', 'affected_count'], ['First notice', 'first_notice'], ['Last notice', 'last_notice'], ['Containment', 'containment'], ['Lessons learned', 'lessons']], log.isLoading,
        <Select size="small" value={logYear} onChange={setLogYear} aria-label="Year" options={[0, 1, 2, 3, 4, 5].map((n) => ({ value: year - n, label: String(year - n) }))} />)}
    </>
  );
}
