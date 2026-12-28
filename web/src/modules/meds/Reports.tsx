// Medication reports for a period, counted from the same entries as the monthly record. Precedent: PointClickCare eMAR reports.
import { useQuery } from '@tanstack/react-query';
import { Button, Skeleton } from 'antd';
import { useState } from 'react';
import { api } from '../../lib/api';
import { useSaveRows } from '../../platform/save-rows';
import { agencyToday, formatDateTime } from '../../lib/format';
import { DataTable } from '../../platform/DataTable';
import { DateInput } from '../../platform/FieldInput';
import { Icon } from '../../ui/Icon';
import { Nothing, Section } from '../../ui/Page';
import { problem } from './parts';

type Row = Record<string, string | number | null>;
interface Data { from: string; to: string; members: Row[]; not_recorded: Row[]; prn: Row[]; counts: Row[] }
interface Column { title: string; read: (r: Row) => string | number | null; right?: boolean }
const col = (title: string, key: string): Column => ({ title, read: (r) => (key === 'due_at' || key === 'at' ? formatDateTime(r[key]) : r[key] ?? null), right: typeof key === 'string' && !['member', 'name', 'number', 'program', 'due_at', 'at'].includes(key) });

export function Reports() {
  const save = useSaveRows(); const today = agencyToday(); const [from, setFrom] = useState(`${today.slice(0, 7)}-01`); const [to, setTo] = useState(today);
  const q = useQuery({ queryKey: ['meds', 'reports', from, to], queryFn: () => api<Data>(`/api/meds/reports?from=${from}&to=${to}`), enabled: from <= to }); const d = q.data;
  const block = (title: string, rows: Row[], columns: Column[], opens: ((r: Row) => string) | null) => (
    <Section title={title} extra={save && <Button icon={<Icon name="download" />} disabled={!rows.length} aria-label={`Export ${title.toLowerCase()}`} onClick={() => save(`${title} ${from} to ${to}`, columns.map((c) => c.title), rows.map((r) => columns.map((c) => c.read(r))))}>Export</Button>}>
      <DataTable<Row> className="pg-rows" cards={columns.some((c) => c.title === 'Not recorded') ? ['Not recorded'] : undefined} when={(r) => (r.due_at ? formatDateTime(r.due_at) : null)} rowKey={(r) => JSON.stringify(r)} dataSource={rows} opens={opens ? { to: opens } : null} pagination={{ pageSize: 25, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} locale={{ emptyText: 'Nothing in this period' }} columns={columns.map((c, i) => ({ title: c.title, align: c.right ? 'right' as const : undefined, render: (_: unknown, r: Row) => (i ? c.read(r) : <strong>{c.read(r)}</strong>) }))} />
    </Section>
  );
  const order = (r: Row) => `/medications/orders/${r.order_id}`;
  return (
    <>
      <div className="md-bar"><div className="md-day"><DateInput aria-label="From date" value={from} onChange={(v) => v && setFrom(String(v))} /></div>to<div className="md-day"><DateInput aria-label="To date" value={to} onChange={(v) => v && setTo(String(v))} /></div></div>
      {from > to ? <Nothing title="From date is after To date" /> : q.error ? <Nothing title="Reports could not be loaded" action={<Button onClick={() => void q.refetch()}>Try again</Button>}>{problem(q.error, 'Check the connection and try again.')}</Nothing> : !d ? <Skeleton active /> : <>
        {block('Doses not recorded', d.not_recorded, [col('Member', 'member'), col('Medication', 'name'), col('Order', 'number'), col('Due', 'due_at')], order)}
        {block('Doses by member', d.members, [col('Member', 'member'), col('Due', 'due'), col('On time', 'on_time'), col('Early or late', 'off_time'), col('Refused', 'refused'), col('Missed', 'missed'), col('Not given, other reason', 'other'), col('Not recorded', 'not_recorded')], (r) => `/o/member/${r.member_id}?tab=med-record`)}
        {block('As needed medications', d.prn, [col('Member', 'member'), col('Medication', 'name'), col('Order', 'number'), col('Doses', 'doses'), col('Effective', 'effective'), col('Not effective', 'not_effective'), col('Effect not recorded', 'unchecked')], order)}
        {block('Count differences', d.counts, [col('Count', 'number'), col('Counted', 'at'), col('Program', 'program'), col('Differences', 'differences')], null)}
      </>}
    </>
  );
}
