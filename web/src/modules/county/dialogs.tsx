// The short questions of a county referral. Each names what it records; the server keeps the rules.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Checkbox, Form, Input, InputNumber, Modal } from 'antd';
import { useState, type ReactNode } from 'react';
import type { RecordRow } from '../../lib/types';
import { listRecords } from '../../lib/records';
import { DateInput, LookupInput, UserInput } from '../../platform/FieldInput';
import { Choose } from '../../ui/Choose';
import { act } from '../cards/data';
import { DocumentField } from './DocumentField';
import { OriginFields } from './ReferralFields';
import type { Detail } from './types';

const need = (label: string) => [{ required: true, message: `${label} is required.` }];
function Ask({ title, ok, done, onClose, run, children, initial, wide }: { title: string; ok: string; done: string; onClose: () => void; run: (v: Record<string, any>) => Promise<unknown>; children: ReactNode; initial?: Record<string, unknown>; wide?: boolean }) { // eslint-disable-line @typescript-eslint/no-explicit-any
  const [form] = Form.useForm(); const { message } = App.useApp(); const client = useQueryClient(); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null);
  const save = async () => { const v = await form.validateFields().catch(() => null); if (!v) return; setBusy(true); setProblem(null); try { await run(v); await client.invalidateQueries({ queryKey: ['county'] }); void message.success(done); onClose(); } catch (e) { setProblem(e instanceof Error ? e.message : 'This could not be saved. Try again.'); setBusy(false); } };
  return <Modal open title={title} width={wide ? 640 : 480} destroyOnHidden onCancel={onClose} okText={ok} okButtonProps={{ loading: busy }} onOk={() => void save()}><Form form={form} layout="vertical" requiredMark={false} initialValues={initial}>{children}</Form>{problem && <Alert type="error" showIcon title={problem} />}</Modal>;
}
const day = (v: unknown) => (v ? String(v).slice(0, 10) : undefined);

export function ContactDialog({ r, onClose }: { r: RecordRow; onClose: () => void }) {
  return (
    <Ask title="Record contact" ok="Save contact" done="Contact saved" onClose={onClose} initial={{ first_attempt_at: r.first_attempt_at, reached_at: r.reached_at, booked_at: r.booked_at }} run={(v) => act('record_county_contact', { id: r.id, first_attempt_at: v.first_attempt_at ?? null, reached_at: v.reached_at ?? null, booked_at: v.booked_at ?? null })}>
      <Form.Item name="first_attempt_at" label="First attempt"><DateInput showTime /></Form.Item><Form.Item name="reached_at" label="Reached"><DateInput showTime /></Form.Item><Form.Item name="booked_at" label="First session booked"><DateInput showTime /></Form.Item>
    </Ask>
  );
}
export function ExtensionDialog({ r, onClose }: { r: RecordRow; onClose: () => void }) {
  return (
    <Ask title="Request extension" ok="Save request" done="Request saved" onClose={onClose} run={(v) => act('request_county_extension', { id: r.id, units: v.units, end_date: v.end_date ?? null })}>
      <p className="cy-lead">Record what you asked the county for. The authorized units change only after the county approves.</p>
      <Form.Item name="units" label="More units" rules={need('More units')}><InputNumber min={1} max={999} className="ss-full" /></Form.Item><Form.Item name="end_date" label="New end date"><DateInput /></Form.Item>
    </Ask>
  );
}
export function AnswerDialog({ r, onClose, onVersion }: { r: RecordRow; onClose: () => void; onVersion: (id: string) => void }) {
  const [approved, setApproved] = useState<boolean | null>(null); const [doc, setDoc] = useState<{ id: string; name?: string } | null>(null);
  return (
    <Ask title="Record the county’s answer" ok="Save answer" done="Answer saved" onClose={onClose} run={async (v) => { const out = await act<{ version_id: string | null }>('record_county_extension_answer', { id: r.id, approved: v.approved === 'yes', reference: v.reference, document_id: doc?.id ?? null }); if (out.version_id) onVersion(out.version_id); }}>
      <Form.Item name="approved" label={`Did the county approve ${String(r.extension_units)} more units?`} rules={need('Answer')}><Choose options={[{ value: 'yes', label: 'Approved' }, { value: 'no', label: 'Denied' }]} onChange={(x) => setApproved(x === 'yes')} /></Form.Item>
      <Form.Item name="reference" label="How the answer came" rules={need('County’s answer')}><Input maxLength={250} placeholder="Email from the county, Jan 5, 2027" /></Form.Item>
      {approved && <Form.Item label="County’s approval" extra="It is verified as the next version of this referral."><DocumentField value={doc?.id} name={doc?.name} onChange={(id, name) => setDoc(id ? { id, name } : null)} /></Form.Item>}
    </Ask>
  );
}
export function VersionDialog({ r, onClose, onVersion }: { r: RecordRow; onClose: () => void; onVersion: (id: string) => void }) {
  const [doc, setDoc] = useState<{ id: string; name?: string } | null>(null);
  return (
    <Ask wide title="Add version" ok="Add version" done="Version added" onClose={onClose} initial={{ units: Number(r.units), start_date: day(r.start_date), people: r.people, referral_number: r.referral_number }} run={async (v) => { if (!doc) throw new Error('Attach the county’s document.'); onVersion((await act<{ id: string }>('revise_county_referral', { id: r.id, ...v, referral_number: v.referral_number || undefined, document_id: doc.id })).id); }}>
      <Form.Item label="County’s document"><DocumentField value={doc?.id} name={doc?.name} onChange={(id, name) => setDoc(id ? { id, name } : null)} /></Form.Item>
      <div className="cy-pair"><Form.Item name="start_date" label="Start date" rules={need('Start date')}><DateInput /></Form.Item><Form.Item name="end_date" label="End date" rules={need('End date')}><DateInput /></Form.Item></div>
      <div className="cy-pair"><Form.Item name="units" label="Authorized units" extra="All units, with the ones already used." rules={need('Authorized units')}><InputNumber min={0} max={999} className="ss-full" /></Form.Item><Form.Item name="referral_number" label="County referral number"><Input maxLength={60} /></Form.Item></div>
      <Form.Item name="people" label="Authorized people" rules={need('Authorized people')}><Input maxLength={300} /></Form.Item>
    </Ask>
  );
}
export function CloseDialog({ d, onClose }: { d: Detail; onClose: () => void }) {
  const left = d.ledger.remaining;
  return (
    <Ask title="Close referral" ok="Close referral" done="Referral closed" onClose={onClose} initial={{ done: [] }} run={(v) => act('close_county_referral', { id: d.record.id, done: v.done })}>
      <p className="cy-lead">{left > 0 ? `${left} ${left === 1 ? 'unit is' : 'units are'} not used and can’t be used afterwards. ` : ''}A participant who returns needs a new referral. Closing can’t be undone.</p>
      {d.ledger.undecided > 0 && <Alert type="warning" showIcon className="ss-gap-bottom" title={`Decide on ${d.ledger.undecided} ${d.ledger.undecided === 1 ? 'session' : 'sessions'} first`} description="Attendance, units or the invoice line is missing." />}
      <Form.Item name="done" label="Done" rules={[{ validator: (_, v: string[]) => (v?.length === d.closing.length ? Promise.resolve() : Promise.reject(new Error('Each step must be done first.'))) }]}><Checkbox.Group className="cy-steps" options={d.closing} /></Form.Item>
    </Ask>
  );
}
export function EditDialog({ r, member, onClose }: { r: RecordRow; member: string | null; onClose: () => void }) {
  const keys = ['member_id', 'source', 'received_at', 'referral_number', 'client_number', 'worker_name', 'worker_phone', 'worker_email', 'reporting', 'owner_id', 'notes'];
  return (
    <Ask wide title="Edit details" ok="Save details" done="Details saved" onClose={onClose} initial={Object.fromEntries(keys.map((k) => [k, r[k] ?? undefined]))} run={async (v) => { const { api } = await import('../../lib/api'); await api(`/api/o/county_authorization/${r.id}`, { method: 'PATCH', json: Object.fromEntries(keys.filter((k) => k in v && (v[k] ?? null) !== (r[k] ?? null)).map((k) => [k, v[k] ?? null])) }); }}>
      <OriginFields member={member} settled={Boolean(r.member_id) && r.status !== 'received'} /><Form.Item name="owner_id" label="Owner"><UserInput /></Form.Item><Form.Item name="notes" label="Notes"><Input.TextArea autoSize={{ minRows: 2, maxRows: 8 }} /></Form.Item>
    </Ask>
  );
}
/** The three monthly outputs for a county, put on the schedule of required reports. */
export function CountyReports({ onClose }: { onClose: () => void }) {
  const set = useQuery({ queryKey: ['county', 'setup'], queryFn: async () => { const [p, c] = await Promise.all([listRecords('program', { filters: [{ field: 'type', op: 'eq', value: 'capts' }], pageSize: 2 }), listRecords('payer', { filters: [{ field: 'type', op: 'eq', value: 'county' }], pageSize: 2 })]); return { program: p.records, county: c.records }; } }).data;
  return set ? (
    <Ask title="Schedule county reports" ok="Schedule reports" done="Reports scheduled" onClose={onClose} initial={{ program_id: set.program.length === 1 ? set.program[0]!.id : undefined, payer_id: set.county.length === 1 ? set.county[0]!.id : undefined }} run={(v) => act('start_county_reports', { program_id: v.program_id, payer_id: v.payer_id, owner_user_id: v.owner ?? null })}>
      <p className="cy-lead">Each month: a progress report, the attendance exhibit and the invoice evidence. They appear under Required reports, and a person sends each one.</p>
      <Form.Item name="program_id" label="Program" rules={need('Program')}><LookupInput object="program" initialLabel={set.program[0]?._name as string | undefined} filters={[{ field: 'type', op: 'eq', value: 'capts' }]} /></Form.Item>
      <Form.Item name="payer_id" label="County" rules={need('County')}><LookupInput object="payer" initialLabel={set.county[0]?._name as string | undefined} filters={[{ field: 'type', op: 'eq', value: 'county' }]} /></Form.Item>
      <Form.Item name="owner" label="Who prepares them"><UserInput /></Form.Item>
    </Ask>
  ) : null;
}
