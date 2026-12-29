// Foster care reports for a period: the family log the Department asks for each month, caseloads, capacity, and placements.
import { DownloadOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { App, Button, Skeleton } from 'antd';
import { useState } from 'react';
import { act } from '../../lib/act';
import { api, ApiError } from '../../lib/api';
import { useSaveRows } from '../../platform/save-rows';
import { agencyToday, formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DataTable } from '../../platform/DataTable';
import { DateInput } from '../../platform/FieldInput';
import { Facts, Nothing, Section, Status } from '../../ui/Page';

type Row = Record<string, string | number | null>;
interface Data {
  limit: number; today: string; log_due: string; log_month: string; log_sent: string | null; may_record: boolean; log: Array<Row & { key: string }>; workers: Array<{ user_id: string; name: string; child_count: number; homes: number }>; ends: Array<{ reason: string; n: number }>; requests: Array<{ urgency: string; received: number; placed: number; not_placed: number; days: number | null }>;
  placements: { started: number; ended: number; moved: number; now: number; children: number }; siblings: { yes: number; no: number }; capacity: { homes: number; capacity: number; placed: number; open: number };
}
type Column = { title: string; read: (r: Row) => string | number | null; show?: (r: Row) => React.ReactNode; number?: boolean };

export function Reports() {
  const save = useSaveRows(); const { option } = useMeta(); const { modal, message } = App.useApp(); const today = agencyToday(); const last = new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 1, 0)).toISOString().slice(0, 10);
  const [from, setFrom] = useState(`${last.slice(0, 7)}-01`); const [to, setTo] = useState(last);
  const q = useQuery({ queryKey: ['foster', 'reports', from, to], queryFn: () => api<Data>(`/api/foster/reports?from=${from}&to=${to}`), enabled: Boolean(from && to && from <= to) }); const d = q.data;
  const col = (title: string, key: string, show?: Column['show']): Column => ({ title, read: (r) => (key.endsWith('_on') || key === 'on' ? formatDate(r[key]) : r[key] ?? null), show });
  const num = (title: string, key: string, show?: Column['show']): Column => ({ ...col(title, key, show), number: true });
  const exported = (title: string, heads: string[], rows: Array<Array<string | number | null>>) => (save && rows.length ? <Button type="text" icon={<DownloadOutlined />} onClick={() => save(`${title} ${from} to ${to}`, heads, rows)}>Export</Button> : null);
  const table = (rows: Row[], columns: Column[], empty: string) => (rows.length ? <DataTable<Row> size="small" rowKey={(r) => JSON.stringify(r)} dataSource={rows} opens={null} pagination={{ pageSize: 25, hideOnSinglePage: true }} columns={columns.map((c, i) => ({ title: c.title, align: i && c.number ? 'right' as const : undefined, render: (_: unknown, r: Row) => (c.show ? c.show(r) : i ? c.read(r) : <strong>{c.read(r)}</strong>) }))} /> : <Nothing title={empty} />);
  const values = (rows: Row[], columns: Column[]) => rows.map((r) => columns.map((c) => c.read(r)));
  const block = (title: string, rows: Row[], columns: Column[]) => <Section title={title} extra={exported(title, columns.map((c) => c.title), values(rows, columns))}>{table(rows, columns, 'Nothing in this period')}</Section>;
  const logColumns = [col('Family', 'name'), col('Number', 'number'), col('Address', 'address'), col('Change', 'event'), col('Date', 'on')];
  const month = d ? new Date(`${d.log_month}T00:00:00Z`).toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' }) : '';
  const record = () => modal.confirm({ title: `Record the ${month} family log as sent?`, content: 'This says that you sent it to the Department.', okText: 'Record as sent', onOk: async () => { try { await act('record_family_log_sent', { month: d!.log_month }); void message.success('Family log recorded as sent'); await q.refetch(); } catch (e) { void message.error(e instanceof ApiError ? e.message : 'Not saved.'); } } });
  // Where the month's log stands comes first, with the one thing to do about it.
  const stands = d && d.log_month.slice(0, 7) < d.today.slice(0, 7) && <div className="l-flex l-mid l-wrap l-g12 ss-gap-bottom">
    {d.log_sent ? <Status tone="good">{month} log sent {formatDate(d.log_sent)}</Status> : d.today > d.log_due ? <Status tone="bad">{month} log overdue since {formatDate(d.log_due)}</Status> : <Status tone="warn">{month} log due {formatDate(d.log_due)}</Status>}
    {!d.log_sent && d.may_record && <Button type="primary" onClick={record}>Record as sent</Button>}
    <span className="l-quiet">State system: Not connected</span>
  </div>;
  const during: Array<[string, number]> = d ? [['Children in placement', d.placements.children], ['Placements started', d.placements.started], ['Placements ended', d.placements.ended], ['Moves to another home', d.placements.moved]] : [];
  const current: Array<[string, number]> = d ? [['Placements', d.placements.now], ['Approved homes', d.capacity.homes], ['Approved capacity', d.capacity.capacity], ['Open beds', d.capacity.open], ['Siblings placed together', d.siblings.yes], ['Siblings placed apart', d.siblings.no]] : [];
  const figures = (title: string, rows: Array<[string, number]>) => <Section title={title} extra={exported(title, ['Measure', 'Total'], rows)}><Facts items={rows} /></Section>;
  return (
    <>
      <div className="cp-range l-flex l-wrap l-g16 ss-gap-bottom"><label className="cp-inline">From date <DateInput value={from} onChange={(v) => v && setFrom(String(v))} /></label><label className="cp-inline">To date <DateInput value={to} onChange={(v) => v && setTo(String(v))} /></label></div>
      {!d ? <Skeleton active /> : <>
        <Section title="Family log" extra={exported('Family log', logColumns.map((c) => c.title), values(d.log, logColumns))}>
          {stands}
          {table(d.log, logColumns, 'No changes to report in this period')}
        </Section>
        {figures('During this period', during)}
        {figures('Today', current)}
        {block('Caseloads', d.workers as unknown as Row[], [col('Social worker', 'name'), num('Children', 'child_count', (r) => <>{r.child_count} {Number(r.child_count) >= d.limit && <Status tone="warn">At the limit of {d.limit}</Status>}</>), num('Homes', 'homes')])}
        {block('Placement requests', d.requests as unknown as Row[], [{ title: 'Urgency', read: (r) => option('foster_urgency', r.urgency)?.label ?? r.urgency! }, num('Received', 'received'), num('Placed', 'placed'), num('Not placed', 'not_placed'), num('Average days to placement', 'days')])}
        {block('Reasons placements ended', d.ends as unknown as Row[], [{ title: 'Reason', read: (r) => option('foster_end_reason', r.reason)?.label ?? r.reason! }, num('Placements', 'n')])}
      </>}
    </>
  );
}
