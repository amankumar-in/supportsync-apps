// Asking the plan for units electronically (X12 278) from an authorization, and the requests sent so far.
import { Button, Drawer, Form, Input, InputNumber, Modal } from 'antd';
import dayjs from 'dayjs';
import { useState } from 'react';
import { agencyDay, formatDate, formatDateTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { useRecords } from '../../lib/records';
import type { RecordRow } from '../../lib/types';
import { DataTable } from '../../platform/DataTable';
import { DateInput, DateSince } from '../../platform/FieldInput';
import { Facts, Fold, Folds, Nothing, Notice, Section, Status, type Tone } from '../../ui/Page';
import { billingPost } from './data';
import { useDone } from './memberShared';
import { FormDialog, LoadError, required } from './shared';

interface Values { units: number; startDate: string; endDate: string; serviceCode?: string; diagnosis?: string; note?: string }
const DECISION: Record<string, { label: string; tone: Tone }> = { approved: { label: 'Approved', tone: 'good' }, partial: { label: 'Partly approved', tone: 'warn' }, pended: { label: 'Pended', tone: 'info' }, denied: { label: 'Denied', tone: 'bad' } };
const Decision = ({ r }: { r: RecordRow }) => { const d = DECISION[String(r.decision)]; return <Status tone={d?.tone ?? 'none'}>{d?.label ?? 'No decision'}</Status>; };
const units = (v: unknown) => (v === null || v === undefined ? 'None' : String(v));

export function AuthRequestButton({ authorization: a }: { authorization: RecordRow }) {
  const { can } = useMeta(); const done = useDone(); const [open, setOpen] = useState(false); const [answer, setAnswer] = useState<string | null>(null); if (!can('authorization.edit')) return null;
  const more = ['approved', 'partial'].includes(String(a.status)); const end = a.end_date ? dayjs(String(a.end_date)) : null; const start = end?.isAfter(agencyDay()) ? end.add(1, 'day') : agencyDay();
  return (
    <>
      <Button onClick={() => setOpen(true)}>{more ? 'Request more units' : 'Request authorization'}</Button>
      {open && <FormDialog<Values> wide title={more ? 'Request more units' : 'Request authorization'} ok="Send request" about="Sent to the plan electronically (278)." onClose={() => setOpen(false)}
        initial={{ units: (a.units_requested ?? a.units_authorized ?? undefined) as number, startDate: start.format('YYYY-MM-DD'), endDate: start.add(6, 'month').subtract(1, 'day').format('YYYY-MM-DD'), serviceCode: (a.service_code as string) ?? undefined, diagnosis: (a.diagnosis_code as string) ?? undefined }}
        onSave={async (v) => { const r = await done(billingPost<{ summary: string }>(`/authorizations/${a.id}/request`, { units: v.units, startDate: v.startDate, endDate: v.endDate, serviceCode: v.serviceCode?.trim().toUpperCase() || null, diagnosis: v.diagnosis?.trim().toUpperCase() || null, note: v.note?.trim() || null }), 'Plan response'); setAnswer(r.summary); }}>
        <div className="bl-form-row"><Form.Item name="startDate" label="Start date" rules={[required('Start date')]}><DateInput /></Form.Item><Form.Item name="endDate" label="End date" rules={[required('End date')]}><DateSince since="startDate" what="End date" /></Form.Item></div>
        <div className="bl-form-row"><Form.Item name="units" label="Units requested" rules={[required('Units requested')]}><InputNumber min={1} max={10000} className="ss-full" /></Form.Item><Form.Item name="serviceCode" label="Procedure code" rules={[{ pattern: /^[A-Za-z0-9]\d{3}[A-Za-z0-9]$/, message: 'Enter a 5-character code.' }]}><Input maxLength={5} placeholder="G9008" /></Form.Item></div>
        <Form.Item name="diagnosis" label="Diagnosis"><Input maxLength={8} className="bl-filter" placeholder="Z59.00" /></Form.Item>
        <Form.Item name="note" label="Notes"><Input.TextArea autoSize={{ minRows: 2, maxRows: 6 }} maxLength={1000} /></Form.Item>
      </FormDialog>}
      <Modal open={answer !== null} title="Plan response" onCancel={() => setAnswer(null)} footer={<Button type="primary" onClick={() => setAnswer(null)}>Done</Button>}><p>{answer}</p></Modal>
    </>
  );
}

/** Requests sent for this authorization, newest first. */
export function AuthRequestHistory({ authorization }: { authorization: RecordRow }) {
  const list = useRecords('authorization_request', { filters: [{ field: 'authorization_id', op: 'eq', value: authorization.id }], sort: [{ field: 'sent_at', dir: 'desc' }], pageSize: 100 }); const [r, setOpen] = useState<RecordRow | null>(null);
  if (list.error) return <LoadError error={list.error} onRetry={() => void list.refetch()} title="Could not load requests" />;
  return (
    <Section title="Requests to the plan" count={list.data?.total}>
      <DataTable<RecordRow> opens={{ run: setOpen }} rowKey="id" loading={list.isLoading} dataSource={list.data?.records ?? []} pagination={{ pageSize: 20, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} cards={['Sent', 'Decision', 'Approved']} locale={{ emptyText: <Nothing title="No electronic requests yet" /> }} columns={[
        { title: 'Request', key: 'n', render: (_, x) => <b className="ss-keep">{String(x.number ?? '')}</b> }, { title: 'Sent', key: 'at', render: (_, x) => <span className="ss-keep">{formatDateTime(x.sent_at)}</span> }, { title: 'Dates requested', key: 'dt', render: (_, x) => `${formatDate(x.start_date)} to ${formatDate(x.end_date)}` },
        { title: 'Decision', key: 'd', render: (_, x) => <Decision r={x} /> }, { title: 'Requested', key: 'u', align: 'right', render: (_, x) => units(x.units_requested) }, { title: 'Approved', key: 'p', align: 'right', render: (_, x) => units(x.units_approved) },
      ]} />
      {r && <Drawer open size={640} onClose={() => setOpen(null)} title={<span className="bl-row">Request {String(r.number ?? '')}<Decision r={r} /></span>}>
        <Notice of={[r.source === 'simulator' && { tone: 'warn', title: 'Answered by the plan simulator', why: 'It did not go to the plan.' }]} />
        <Facts items={[['Sent', formatDateTime(r.sent_at)], ['Dates requested', `${formatDate(r.start_date)} to ${formatDate(r.end_date)}`], ['Units requested', units(r.units_requested)], ['Units approved', units(r.units_approved)], Boolean(r.plan_reference) && ['Plan reference', String(r.plan_reference)], Boolean(r.summary) && ['Plan response', String(r.summary)]]} />
        <Folds><Fold title="File sent" summary="278"><pre className="bl-pre">{String(r.request_x12 ?? '')}</pre></Fold><Fold title="File received" summary="278"><pre className="bl-pre">{String(r.response_x12 ?? '')}</pre></Fold></Folds>
      </Drawer>}
    </Section>
  );
}
