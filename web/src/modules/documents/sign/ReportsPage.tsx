// The tab Reports of Signature requests (FORM-230; a page of its own until 2026-12-26): how many requests stand where, how long they take, and who sent them.
import { useQuery } from '@tanstack/react-query';
import { App, Button, Skeleton } from 'antd';
import { useState } from 'react';
import { api, download } from '../../../lib/api';
import { formatDate } from '../../../lib/format';
import { DataTable } from '../../../platform/DataTable';
import { useSize } from '../../../ui/size';
import { DateInput } from '../../../platform/FieldInput';
import { Facts, Nothing, Section } from '../../../ui/Page';
import { errorText } from '../api';
import { RequestStatus } from './parts';
import '../../../styles/documents-sign.css';

interface Line { name: string; sent: number; completed: number; waiting: number; closed: number; median_hours: number | null }
interface Report { from: string; to: string; total: Line; by_sender: Line[]; rows: Array<{ id: string; number: string; title: string; who: string | null; status: string; sender: string; sent_at: string; completed_at: string | null; hours: number | null; signers: number; signed: number }> }
const took = (hours: number | null) => (hours === null ? '' : hours < 1 ? 'Under 1 hour' : hours < 48 ? `${Math.round(hours)} hours` : `${Math.round(hours / 24)} days`);

export function SigningReport() {
  const { message } = App.useApp();
  const [from, setFrom] = useState<string | null>(null);
  const [to, setTo] = useState<string | null>(null);
  const phone = useSize() === 'phone';
  const query = new URLSearchParams({ ...(from ? { from } : {}), ...(to ? { to } : {}) }).toString();
  const { data, error, isLoading, refetch } = useQuery({ queryKey: ['signing-report', query], queryFn: () => api<Report>(`/api/esign/report?${query}`) });
  return (
    <div className="dx-sheet">
      <div className="sg-dates">
        <DateInput aria-label="Sent from" placeholder="From" value={from ?? data?.from} onChange={setFrom} />
        <DateInput aria-label="Sent to" placeholder="To" value={to ?? data?.to} onChange={setTo} />
        <Button disabled={!data?.rows.length} onClick={() => void download(`/api/esign/report.csv?${query}`).catch((e: unknown) => message.error(errorText(e)))}>Export CSV</Button>
      </div>
      {error ? <Nothing title="The report could not load" action={<Button onClick={() => void refetch()}>Try again</Button>}>{errorText(error)}</Nothing> : isLoading || !data ? <Skeleton active /> : !data.rows.length ? <Nothing title="No requests sent in this period" /> : (
        <>
          <Facts items={[['Sent', String(data.total.sent)], ['Completed', String(data.total.completed)], ['Waiting', String(data.total.waiting)], ['Declined, expired, or voided', String(data.total.closed)], ['Typical time to complete', took(data.total.median_hours) || 'None completed']]} />
          {data.by_sender.length > 1 && <Section title="By sender">
            <DataTable<Line> opens={null} rowKey="name" dataSource={data.by_sender} pagination={false} columns={phone ? [{ title: 'Sender', key: 'name', render: (_, r) => <div className="sg-name"><b>{r.name}</b><small>{[`${r.sent} sent`, `${r.completed} completed`, r.waiting && `${r.waiting} waiting`, r.closed && `${r.closed} closed`, took(r.median_hours)].filter(Boolean).join(' · ')}</small></div> }] : [
              { title: 'Sender', key: 'name', render: (_, r) => <b>{r.name}</b> }, { title: 'Sent', dataIndex: 'sent', align: 'right' }, { title: 'Completed', dataIndex: 'completed', align: 'right' }, { title: 'Waiting', dataIndex: 'waiting', align: 'right' },
              { title: 'Declined, expired, or voided', dataIndex: 'closed', align: 'right' }, { title: 'Typical time', dataIndex: 'median_hours', align: 'right', render: took },
            ]} />
          </Section>}
          <Section title="Requests" count={data.rows.length}>
            <DataTable<Report['rows'][number]> opens={{ to: (r) => `/documents/signing/${r.id}` }} rowKey="id" dataSource={data.rows} pagination={data.rows.length > 25 ? { pageSize: 25 } : false} columns={phone ? [{ title: 'Name', key: 'title', render: (_, r) => <div className="sg-name"><b>{r.who || r.title}</b><small>{r.title}</small><span className="sg-line"><RequestStatus value={r.status} /><small>{[r.sender, formatDate(r.sent_at), `${r.signed} of ${r.signers} signed`].join(' · ')}</small></span></div> }] : [
              { title: 'Name', key: 'title', render: (_, r) => <div className="sg-name"><b>{r.who || r.title}</b><small>{r.title} · {r.number}</small></div> }, { title: 'Status', dataIndex: 'status', render: (v: string) => <RequestStatus value={v} /> }, { title: 'Sender', dataIndex: 'sender' },
              { title: 'Sent', dataIndex: 'sent_at', render: (v: string) => formatDate(v) }, { title: 'Signed', key: 'signed', render: (_, r) => `${r.signed} of ${r.signers}` }, ...(data.rows.some((r) => r.hours !== null) ? [{ title: 'Time to complete', dataIndex: 'hours', align: 'right' as const, render: took }] : []),
            ]} />
          </Section>
        </>
      )}
    </div>
  );
}
