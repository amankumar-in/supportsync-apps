// Moving a member's credit, and expected charges for booked visits.
import { useQuery } from '@tanstack/react-query';
import { App, Button, Form, Input, InputNumber, Segmented } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { formatDate, formatDateTime } from '../../lib/format';
import { DataTable } from '../../platform/DataTable';
import { LookupInput } from '../../platform/FieldInput';
import { act } from '../cards/data';
import { useBillingRefresh } from './data';
import { csvName, ReportCard } from './reportShared';
import { count, FormDialog, LoadError, Money, paths, required, saveCsv } from './shared';
import { Status } from '../../ui/Page';

/** Moves a member's unapplied credit to another member, for example when one person paid for both. */
export function TransferCreditButton({ memberId, credit }: { memberId: string; credit: number }) {
  const { message } = App.useApp(); const refresh = useBillingRefresh(); const [open, setOpen] = useState(false);
  return (
    <>
      <Button size="small" onClick={() => setOpen(true)}>Transfer credit</Button>
      {open && <FormDialog<{ to_member_id: string; amount: number; reason: string }> title="Transfer credit" ok="Transfer credit" initial={{ amount: credit }} onClose={() => setOpen(false)} onSave={async (v) => { await act('transfer_member_credit', { from_member_id: memberId, ...v }); message.success('Credit transferred'); refresh(); }}>
        <Form.Item name="to_member_id" label="To member" rules={[{ required: true, message: 'Member is required.' }]}><LookupInput object="member" /></Form.Item>
        <Form.Item name="amount" label="Amount" rules={[{ required: true, message: 'Amount is required.' }]}><InputNumber min={0.01} max={credit} precision={2} prefix="$" className="ss-full" /></Form.Item>
        <Form.Item name="reason" label="Reason" extra="Shown on both accounts. Do not name the other member." rules={[required('Reason')]}><Input maxLength={150} /></Form.Item>
      </FormDialog>}
    </>
  );
}

interface Visit { event_id: string; start: string; date: string; member_id: string; member: string; member_number: string; code: string | null; modifiers: string[]; units: number | null; payer: string | null; charge: number | null; expected: number | null; missing: string | null }
interface Expected { from: string; to: string; weeks: Array<{ from: string; to: string; visits: number; priced: number; charge: number; expected: number }>; visits: Visit[]; hidden: number }
export function ExpectedChargesTab() {
  const [days, setDays] = useState(28); const [only, setOnly] = useState<'all' | 'missing'>('all');
  const q = useQuery({ queryKey: ['billing', 'expected', days], queryFn: () => act<Expected>('get_expected_charges', { days }) }); const r = q.data; const missing = r?.visits.filter((v) => v.missing && v.missing !== 'Self-pay') ?? []; const shown = only === 'missing' ? missing : r?.visits ?? [];
  const exportCsv = r?.visits.length ? () => saveCsv(csvName('expected-charges', r.from, r.to), ['Date', 'Member number', 'Code', 'Modifiers', 'Units', 'Payer', 'Charge', 'Expected', 'Missing'], r.visits.map((v) => [v.date, v.member_number, v.code, v.modifiers.join(' '), v.units, v.payer, v.charge, v.expected, v.missing])) : null;
  if (q.error) return <LoadError error={q.error} onRetry={() => void q.refetch()} title="Could not load expected charges" />;
  return (
    <ReportCard title="Expected charges" about={r ? `${formatDate(r.from)} to ${formatDate(r.to)}` : undefined} onExport={exportCsv} controls={<Segmented value={days} onChange={setDays} options={[{ value: 14, label: '2 weeks' }, { value: 28, label: '4 weeks' }, { value: 84, label: '12 weeks' }]} />}>
      <div className="bl-stack">
        <DataTable opens={null} size="small" rowKey="from" loading={q.isPending} dataSource={r?.weeks ?? []} pagination={false} scroll={{ x: 'max-content' }}
          columns={[
            { title: 'Week', render: (_, w) => `${formatDate(w.from)} – ${formatDate(w.to)}` }, { title: 'Visits', align: 'right', dataIndex: 'visits' }, { title: 'With a price', align: 'right', dataIndex: 'priced' },
            { title: 'Charges', align: 'right', render: (_, w) => <Money value={w.charge} /> }, { title: 'Expected payment', align: 'right', render: (_, w) => <Money value={w.expected} /> },
          ]} />
        <Segmented value={only} onChange={setOnly} options={[{ value: 'all', label: `Visits ${r?.visits.length ?? ''}` }, { value: 'missing', label: `Missing setup ${missing.length}` }]} className="bl-fit" />
        <DataTable<Visit> opens={{ to: (v) => `/calendar?date=${v.date}&event=${v.event_id}` }} size="small" rowKey={(v) => `${v.event_id}|${v.start}|${v.member_id}`} loading={q.isPending} dataSource={shown} pagination={{ pageSize: 25, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} locale={{ emptyText: only === 'missing' ? 'No visits missing setup' : 'No billable visits' }}
          columns={[
            { title: 'Member', render: (_, v) => <Link to={paths.record('member', v.member_id)}><strong>{v.member}</strong></Link> }, { title: 'Visit', render: (_, v) => formatDateTime(v.start) }, { title: 'Code', render: (_, v) => <span className="bl-code">{[v.code, ...v.modifiers].filter(Boolean).join(' ')}</span> }, { title: 'Units', align: 'right', dataIndex: 'units' },
            { title: 'Payer', dataIndex: 'payer' }, { title: 'Charge', align: 'right', render: (_, v) => (v.charge === null ? '' : <Money value={v.charge} />) }, { title: 'Expected payment', align: 'right', render: (_, v) => (v.expected === null ? '' : <Money value={v.expected} />) },
            { title: 'Missing', render: (_, v) => (v.missing ? <Status tone={v.missing === 'Self-pay' ? 'none' : 'warn'}>{v.missing}</Status> : '') },
          ]} />
        {Boolean(r?.hidden) && <p className="bl-hint">{count(r!.hidden, 'visit')} not shown: you do not have access to the member.</p>}
      </div>
    </ReportCard>
  );
}
