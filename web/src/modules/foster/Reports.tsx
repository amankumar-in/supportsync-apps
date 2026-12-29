// Foster care reports for a period: the family log the Department asks for each month, caseloads, capacity, and placements.
import { DownloadOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Button, Skeleton } from 'antd';
import { useState } from 'react';
import { api } from '../../lib/api';
import { useSaveRows } from '../../platform/save-rows';
import { agencyToday, formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DataTable } from '../../platform/DataTable';
import { DateInput } from '../../platform/FieldInput';
import { Nothing, Section, Status } from '../../ui/Page';

type Row = Record<string, string | number | null>;
interface Data {
  limit: number; log_due: string; log: Array<Row & { key: string }>; workers: Array<{ user_id: string; name: string; child_count: number; homes: number }>; ends: Array<{ reason: string; n: number }>; requests: Array<{ urgency: string; received: number; placed: number; not_placed: number; days: number | null }>;
  placements: { started: number; ended: number; moved: number; now: number; children: number }; siblings: { yes: number; no: number }; capacity: { homes: number; capacity: number; placed: number; open: number };
}
type Column = { title: string; read: (r: Row) => string | number | null; show?: (r: Row) => React.ReactNode; number?: boolean };

export function Reports() {
  const save = useSaveRows(); const { option } = useMeta(); const today = agencyToday(); const last = new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 1, 0)).toISOString().slice(0, 10);
  const [from, setFrom] = useState(`${last.slice(0, 7)}-01`); const [to, setTo] = useState(last);
  const q = useQuery({ queryKey: ['foster', 'reports', from, to], queryFn: () => api<Data>(`/api/foster/reports?from=${from}&to=${to}`), enabled: Boolean(from && to && from <= to) }); const d = q.data;
  const col = (title: string, key: string, show?: Column['show']): Column => ({ title, read: (r) => (key.endsWith('_on') || key === 'on' ? formatDate(r[key]) : r[key] ?? null), show });
  const num = (title: string, key: string, show?: Column['show']): Column => ({ ...col(title, key, show), number: true });
  const block = (title: string, rows: Row[], columns: Column[], opens: ((r: Row) => string) | null = null, lead?: React.ReactNode, empty: { title: string; says?: string } = { title: 'Nothing in this period' }) => (
    <Section title={title} extra={save && rows.length ? <Button type="text" icon={<DownloadOutlined />} onClick={() => save(`${title} ${from} to ${to}`, columns.map((c) => c.title), rows.map((r) => columns.map((c) => c.read(r))))}>Export</Button> : null}>
      {rows.length ? lead : null}
      {rows.length ? <DataTable<Row> size="small" rowKey={(r) => JSON.stringify(r)} dataSource={rows} opens={opens ? { to: opens } : null} pagination={{ pageSize: 25, hideOnSinglePage: true }} columns={columns.map((c, i) => ({ title: c.title, align: i && c.number ? 'right' as const : undefined, render: (_: unknown, r: Row) => (c.show ? c.show(r) : i ? c.read(r) : <strong>{c.read(r)}</strong>) }))} /> : <Nothing title={empty.title}>{empty.says}</Nothing>}
    </Section>
  );
  const figures: Row[] = d ? [
    { measure: 'Children in placement during the period', value: d.placements.children }, { measure: 'Placements started', value: d.placements.started }, { measure: 'Placements ended', value: d.placements.ended }, { measure: 'Moves to another home', value: d.placements.moved },
    { measure: 'Placements today', value: d.placements.now }, { measure: 'Approved homes today', value: d.capacity.homes }, { measure: 'Approved capacity today', value: d.capacity.capacity }, { measure: 'Open beds today', value: d.capacity.open }, { measure: 'Siblings placed together today', value: d.siblings.yes }, { measure: 'Siblings placed apart today', value: d.siblings.no },
  ] : [];
  return (
    <>
      <div className="cp-range l-flex l-wrap l-g16 ss-gap-bottom"><label className="cp-inline">From date <DateInput value={from} onChange={(v) => v && setFrom(String(v))} /></label><label className="cp-inline">To date <DateInput value={to} onChange={(v) => v && setTo(String(v))} /></label></div>
      {!d ? <Skeleton active /> : <>
        {block('Family log', d.log, [col('Family', 'name'), col('Number', 'number'), col('Address', 'address'), col('Change', 'event'), col('Date', 'on')], null, <p className="ss-gap-bottom"><Status tone="warn">Send to the Department by {formatDate(d.log_due)}</Status> <span className="l-quiet">State system: Not connected</span></p>, { title: 'No changes to report in this period', says: `The log is due to the Department by ${formatDate(d.log_due)}. State system: Not connected.` })}
        {block('Placements and capacity', figures, [col('Measure', 'measure'), num('Total', 'value')])}
        {block('Caseloads', d.workers as unknown as Row[], [col('Social worker', 'name'), num('Children', 'child_count', (r) => <>{r.child_count} {Number(r.child_count) >= d.limit && <Status tone="warn">At the limit of {d.limit}</Status>}</>), num('Homes', 'homes')])}
        {block('Placement requests', d.requests as unknown as Row[], [{ title: 'Urgency', read: (r) => option('foster_urgency', r.urgency)?.label ?? r.urgency! }, num('Received', 'received'), num('Placed', 'placed'), num('Not placed', 'not_placed'), num('Average days to placement', 'days')])}
        {block('Reasons placements ended', d.ends as unknown as Row[], [{ title: 'Reason', read: (r) => option('foster_end_reason', r.reason)?.label ?? r.reason! }, num('Placements', 'n')])}
      </>}
    </>
  );
}
