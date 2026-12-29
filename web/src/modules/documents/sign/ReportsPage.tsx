// The tab Reports of Signature requests (FORM-230; a page of its own until 2026-12-26): how many requests stand where, how long they take, and who sent them.
import { useQuery } from '@tanstack/react-query';
import { App, Button, Skeleton } from 'antd';
import { useState } from 'react';
import { api, download } from '../../../lib/api';
import { formatDate } from '../../../lib/format';
import { DataTable } from '../../../platform/DataTable';
import { useSize } from '../../../ui/size';
import { DateInput } from '../../../platform/FieldInput';
import { Nothing, Section, Sums } from '../../../ui/Page';
import { useMeta } from '../../../lib/meta';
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
  // What every listed request shares is said once above the list, not in a column.
  const listed = data?.rows ?? []; const alike = (of: (r: Report['rows'][number]) => string) => (listed.length > 1 && listed.every((r) => of(r) === of(listed[0]!)) ? of(listed[0]!) : null);
  const one = { status: alike((r) => r.status), sender: alike((r) => r.sender), sent: alike((r) => formatDate(r.sent_at)) };
  const { option } = useMeta();
  const same = [one.status && `All ${(option('signature_status', one.status)?.label ?? one.status).toLowerCase()}`, one.sender && `by ${one.sender}`, one.sent && `on ${one.sent}`].filter((x): x is string => Boolean(x));
  return (
    <div className="dx-sheet">
      <div className="sg-dates">
        <label>From<DateInput aria-label="Sent from" value={from ?? data?.from} onChange={setFrom} /></label>
        <label>To<DateInput aria-label="Sent to" value={to ?? data?.to} onChange={setTo} /></label>
        <Button disabled={!data?.rows.length} onClick={() => void download(`/api/esign/report.csv?${query}`).catch((e: unknown) => message.error(errorText(e)))}>Export CSV</Button>
      </div>
      {error ? <Nothing title="The report could not load" action={<Button onClick={() => void refetch()}>Try again</Button>}>{errorText(error)}</Nothing> : isLoading || !data ? <Skeleton active /> : !data.rows.length ? <Nothing title="No requests sent in this period" /> : (
        <>
          <Sums of={[['Sent', String(data.total.sent)], ['Completed', String(data.total.completed)], ['Waiting', String(data.total.waiting)], ['Declined, expired, voided', String(data.total.closed)], ...(data.total.median_hours === null ? [] : [['Typical time', took(data.total.median_hours)] as [string, string]])]} />
          {data.by_sender.length > 1 && <Section title="By sender">
            <DataTable<Line> opens={null} rowKey="name" dataSource={data.by_sender} pagination={false} columns={phone ? [{ title: 'Sender', key: 'name', render: (_, r) => <div className="sg-name"><b>{r.name}</b><small>{[`${r.sent} sent`, `${r.completed} completed`, r.waiting && `${r.waiting} waiting`, r.closed && `${r.closed} closed`, took(r.median_hours)].filter(Boolean).join(' · ')}</small></div> }] : [
              { title: 'Sender', key: 'name', render: (_, r) => <b>{r.name}</b> }, { title: 'Sent', dataIndex: 'sent', align: 'right' }, { title: 'Completed', dataIndex: 'completed', align: 'right' }, { title: 'Waiting', dataIndex: 'waiting', align: 'right' },
              { title: 'Declined, expired, or voided', dataIndex: 'closed', align: 'right' }, { title: 'Typical time', dataIndex: 'median_hours', align: 'right', render: took },
            ]} />
          </Section>}
          <Section title="Requests" count={data.rows.length}>
            {same.length > 0 && <p className="dx-quiet">{same.join(' · ')}</p>}
            <DataTable<Report['rows'][number]> opens={{ to: (r) => `/documents/signing/${r.id}` }} rowKey="id" dataSource={data.rows} pagination={data.rows.length > 25 ? { pageSize: 25 } : false} columns={phone ? [{ title: 'Name', key: 'title', render: (_, r) => <div className="sg-name"><b>{r.who || r.title}</b><small>{r.title}</small><span className="sg-line">{!one.status && <RequestStatus value={r.status} />}<small>{[!one.sender && r.sender, !one.sent && formatDate(r.sent_at), `${r.signed} of ${r.signers} signed`].filter(Boolean).join(' · ')}</small></span></div> }] : [
              { title: 'Name', key: 'title', render: (_, r) => <div className="sg-name"><b>{r.who || r.title}</b><small>{r.title} · {r.number}</small></div> }, ...(one.status ? [] : [{ title: 'Status', dataIndex: 'status', render: (v: string) => <RequestStatus value={v} /> }]), ...(one.sender ? [] : [{ title: 'Sender', dataIndex: 'sender' }]),
              ...(one.sent ? [] : [{ title: 'Sent', dataIndex: 'sent_at', render: (v: string) => formatDate(v) }]), { title: 'Signed', key: 'signed', align: 'right' as const, render: (_, r) => `${r.signed} of ${r.signers}` }, ...(data.rows.some((r) => r.hours !== null) ? [{ title: 'Time to complete', dataIndex: 'hours', align: 'right' as const, render: took }] : []),
            ]} />
          </Section>
        </>
      )}
    </div>
  );
}
