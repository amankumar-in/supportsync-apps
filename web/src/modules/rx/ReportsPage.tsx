// The controlled substance reports a prescriber reads: every event, the incidents of one day, and the prescriptions written.
import { useQuery } from '@tanstack/react-query';
import { Button, Select, Skeleton } from 'antd';
import { RxFrame } from './Frame';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { LeftOut } from '../../platform/LeftOut';
import { agencyToday, formatDate, formatDateTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DataTable } from '../../platform/DataTable';
import { DateInput } from '../../platform/FieldInput';
import { Nothing } from '../../ui/Page';
import { RxStatus } from './parts';
import { act, problem } from './types';
import '../../styles/rx.css';

interface Event { id: string; at: string; label: string; detail: string; incident: boolean; user_name: string; prescriber: string | null; prescription_id: string | null; member: string | null }
interface Written { id: string; number: string; member: string; name: string; schedule: string; written_on: string; status: string; prescriber: string; dea_number: string | null }

export function ReportsView() {
  const { option } = useMeta(); const [params, setParams] = useSearchParams(); const tab = ['incidents', 'prescriptions'].includes(params.get('tab') ?? '') ? params.get('tab')! : 'events';
  const today = agencyToday(); const [from, setFrom] = useState(`${today.slice(0, 7)}-01`); const [to, setTo] = useState(today); const [day, setDay] = useState(today);
  const incidents = tab === 'incidents'; const span = `from ${from.slice(0, 4) === to.slice(0, 4) ? formatDate(from).replace(/, \d{4}$/, '') : formatDate(from)} to ${formatDate(to)}`;
  const q = useQuery({ queryKey: ['rx', 'report', incidents ? day : from, incidents ? day : to, incidents], queryFn: () => act<{ events: Event[]; prescriptions: Written[] }>('get_controlled_report', { from: incidents ? day : from, to: incidents ? day : to, incidents_only: incidents }) });
  return (
    <RxFrame>
      <div className="rx-bar"><span className="rx-when"><small>Report</small><Select aria-label="Report" className="rx-date" popupMatchSelectWidth={false} value={tab} onChange={(v) => setParams((now) => { const next = new URLSearchParams(now); if (v === 'events') next.delete('tab'); else next.set('tab', v); return next; })} options={[{ value: 'events', label: 'Audit' }, { value: 'incidents', label: 'Daily incidents' }, { value: 'prescriptions', label: 'Written' }]} /></span>{incidents ? <span className="rx-when"><small>Day</small><DateInput aria-label="Day" className="rx-date" value={day} onChange={(v) => v && setDay(v)} /></span> : <><span className="rx-when"><small>From</small><DateInput aria-label="From" className="rx-date" value={from} onChange={(v) => v && setFrom(v)} /></span><span className="rx-when"><small>To</small><DateInput aria-label="To" className="rx-date" value={to} onChange={(v) => v && setTo(v)} /></span></>}</div>
      <LeftOut />
      {q.error ? <Nothing title="The report could not be loaded" action={<Button onClick={() => void q.refetch()}>Try again</Button>}>{problem(q.error)}</Nothing> : !q.data ? <Skeleton active /> : tab === 'prescriptions'
        ? <DataTable<Written> rowKey="id" dataSource={q.data.prescriptions} opens={{ to: (r) => `/prescriptions/${r.id}` }} pagination={{ pageSize: 50, hideOnSinglePage: true }} locale={{ emptyText: <Nothing sign="check" title={`No controlled prescriptions ${span}`} /> }} columns={[
          { title: 'Medication', render: (_, r) => <strong>{r.name}</strong> }, { title: 'Member', dataIndex: 'member' }, { title: 'Schedule', render: (_, r) => option('med_schedule_class', r.schedule)?.label }, { title: 'Status', render: (_, r) => <RxStatus value={r.status} /> }, { title: 'Prescriber', dataIndex: 'prescriber' }, { title: 'DEA number', dataIndex: 'dea_number' }, { title: 'Written', render: (_, r) => formatDate(r.written_on) }, { title: 'Number', dataIndex: 'number' }]} />
        : <DataTable<Event> rowKey="id" dataSource={q.data.events} opens={{ to: (r) => (r.prescription_id ? `/prescriptions/${r.prescription_id}` : null) }} pagination={{ pageSize: 50, hideOnSinglePage: true }} locale={{ emptyText: <Nothing sign="check" title={incidents ? `No incidents on ${formatDate(day)}` : `No events ${span}`} /> }} columns={[
          { title: 'Event', render: (_, r) => <strong>{r.label}</strong> }, { title: 'Details', dataIndex: 'detail' }, { title: 'Member', dataIndex: 'member' }, { title: 'Prescriber', dataIndex: 'prescriber' }, { title: 'Staff', dataIndex: 'user_name' }, { title: 'Date and time', render: (_, r) => formatDateTime(r.at) }]} />}
    </RxFrame>
  );
}
