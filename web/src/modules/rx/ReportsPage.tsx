// The controlled substance reports a prescriber reads: every event, the incidents of one day, and the prescriptions written.
import { useQuery } from '@tanstack/react-query';
import { Button, Skeleton, Space, Tabs } from 'antd';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { LeftOut } from '../../platform/LeftOut';
import { agencyToday, formatDate, formatDateTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DataTable } from '../../platform/DataTable';
import { DateInput } from '../../platform/FieldInput';
import { Head, Nothing, Page } from '../../ui/Page';
import { RxStatus } from './parts';
import { act, problem } from './types';
import '../../styles/rx.css';

interface Event { id: string; at: string; label: string; detail: string; incident: boolean; user_name: string; prescriber: string | null; prescription_id: string | null; member: string | null }
interface Written { id: string; number: string; member: string; name: string; schedule: string; written_on: string; status: string; prescriber: string; dea_number: string | null }

export function ReportsPage() {
  const { option } = useMeta(); const [params, setParams] = useSearchParams(); const tab = ['incidents', 'prescriptions'].includes(params.get('tab') ?? '') ? params.get('tab')! : 'events';
  const today = agencyToday(); const [from, setFrom] = useState(`${today.slice(0, 7)}-01`); const [to, setTo] = useState(today); const [day, setDay] = useState(today);
  const incidents = tab === 'incidents';
  const q = useQuery({ queryKey: ['rx', 'report', incidents ? day : from, incidents ? day : to, incidents], queryFn: () => act<{ events: Event[]; prescriptions: Written[] }>('get_controlled_report', { from: incidents ? day : from, to: incidents ? day : to, incidents_only: incidents }) });
  return (
    <Page>
      <Head title="Controlled substance reports" tab="Controlled substance reports" back={{ to: '/prescriptions', label: 'Prescriptions' }} />
      <Tabs activeKey={tab} onChange={(k) => setParams(k === 'events' ? {} : { tab: k }, { replace: true })} items={[{ key: 'events', label: 'Audit' }, { key: 'incidents', label: 'Daily incidents' }, { key: 'prescriptions', label: 'Prescriptions' }]} />
      <div className="rx-bar"><Space wrap>{incidents ? <DateInput aria-label="Day" className="rx-date" value={day} onChange={(v) => v && setDay(v)} /> : <><DateInput aria-label="From" className="rx-date" value={from} onChange={(v) => v && setFrom(v)} /><DateInput aria-label="To" className="rx-date" value={to} onChange={(v) => v && setTo(v)} /></>}</Space></div>
      <LeftOut />
      {q.error ? <Nothing title="The report could not be loaded" action={<Button onClick={() => void q.refetch()}>Try again</Button>}>{problem(q.error)}</Nothing> : !q.data ? <Skeleton active /> : tab === 'prescriptions'
        ? <DataTable<Written> rowKey="id" dataSource={q.data.prescriptions} opens={{ to: (r) => `/prescriptions/${r.id}` }} pagination={{ pageSize: 50, hideOnSinglePage: true }} locale={{ emptyText: 'No prescriptions' }} columns={[
          { title: 'Medication', render: (_, r) => <strong>{r.name}</strong> }, { title: 'Member', dataIndex: 'member' }, { title: 'Schedule', render: (_, r) => option('med_schedule_class', r.schedule)?.label }, { title: 'Status', render: (_, r) => <RxStatus value={r.status} /> }, { title: 'Prescriber', dataIndex: 'prescriber' }, { title: 'DEA number', dataIndex: 'dea_number' }, { title: 'Written', render: (_, r) => formatDate(r.written_on) }, { title: 'Number', dataIndex: 'number' }]} />
        : <DataTable<Event> rowKey="id" dataSource={q.data.events} opens={{ to: (r) => (r.prescription_id ? `/prescriptions/${r.prescription_id}` : null) }} pagination={{ pageSize: 50, hideOnSinglePage: true }} locale={{ emptyText: incidents ? 'No incidents' : 'No events' }} columns={[
          { title: 'Event', render: (_, r) => <strong>{r.label}</strong> }, { title: 'Details', dataIndex: 'detail' }, { title: 'Member', dataIndex: 'member' }, { title: 'Prescriber', dataIndex: 'prescriber' }, { title: 'Staff', dataIndex: 'user_name' }, { title: 'Date and time', render: (_, r) => formatDateTime(r.at) }]} />}
    </Page>
  );
}
