// Correcting a claim that was sent from the prior system: a replacement or a void that cites the payer's own number of that claim. It starts a draft; nothing is sent.
// Precedent: "resubmission code and original reference number" on the claim in Tebra and AdvancedMD, and legacy receivable work in Waystar (MIGR-057).
import { useQuery } from '@tanstack/react-query';
import { App, Button, Checkbox, Drawer, Form, Input, InputNumber, Radio, Skeleton, type FormInstance } from 'antd';
import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { ApiError } from '../../lib/api';
import { formatMoney } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import type { RecordRow } from '../../lib/types';
import { DateInput, LookupInput, UserInput } from '../../platform/FieldInput';
import { Notice } from '../../ui/Page';
import { act } from '../cards/data';
import { DiagnosisCodes, diagnosisRule, ModifierInput, modifierRule, upper, type DiagnosisChoice } from './ChargeForm';
import { useBillingRefresh } from './data';
import { FormError, paths, placeError, ReasonField, required } from './shared';

interface Service { prior_claim_id: string; service_date: string; service_code: string | null; modifiers: string[]; units: number | null; charge: number | null; rendering_user_id: string | null; rendering_name: string | null }
interface Prior { claim_number: string; payer_claim_number: string | null; payer: string | null; member_id: string; paid: number | null; stop: string | null; correction: { claim_id: string | null; claim: string | null; charge: string; charge_id: string; status: string } | null; services: Service[] }
interface Values { kind: 'replace' | 'void'; payer_claim_number: string; reason: string; diagnoses: string[]; program_id?: string | null; services: Array<Service & { remove?: boolean }> }
interface Done { claim_id: string | null; message: string; waiting: string[] }

export function PriorClaimButton({ claim }: { claim: RecordRow }) {
  const { can } = useMeta(); const [open, setOpen] = useState(false);
  if (!can('billing.correct') || claim.status === 'void') return null;
  return <><Button onClick={() => setOpen(true)}>Correct claim</Button>{open && <Correct id={claim.id} onClose={() => setOpen(false)} />}</>;
}

function Correct({ id, onClose }: { id: string; onClose: () => void }) {
  const [form] = Form.useForm<Values>(); const { message, modal } = App.useApp(); const go = useNavigate(); const refresh = useBillingRefresh(); const [busy, setBusy] = useState(false); const [error, setError] = useState<string | null>(null);
  const q = useQuery({ queryKey: ['billing', 'prior-claim', id], queryFn: () => act<Prior>('get_prior_claim_correction', { claim_id: id }), gcTime: 0 }); const p = q.data; const day = p?.services[0]?.service_date;
  const d = useQuery({ queryKey: ['billing', 'charge-defaults', p?.member_id, day], enabled: Boolean(p && day && !p.stop && !p.correction), queryFn: () => act<{ program_id: string | null; names: { program: string | null }; diagnoses: DiagnosisChoice[] }>('get_charge_defaults', { member_id: p!.member_id, date: day }) });
  const program = d.data?.program_id; useEffect(() => { if (program && !form.isFieldTouched('program_id')) form.setFieldValue('program_id', program); }, [program, form]);
  const kind = Form.useWatch('kind', form) ?? 'replace'; const services = (Form.useWatch('services', form) ?? []) as Values['services']; const closed = Boolean(p?.stop || p?.correction);
  const cancel = () => { if (form.isFieldsTouched()) modal.confirm({ title: 'Discard this correction?', okText: 'Discard', cancelText: 'Keep editing', onOk: onClose }); else onClose(); };
  const save = async () => {
    if (!(await form.validateFields().catch(() => null))) return; const v = form.getFieldsValue(true) as Values; setBusy(true); setError(null);
    try {
      const r = await act<Done>('correct_prior_claim', { claim_id: id, kind: v.kind, payer_claim_number: v.payer_claim_number, reason: v.reason, diagnoses: upper(v.diagnoses), ...(v.program_id ? { program_id: v.program_id } : {}),
        services: v.services.map((s) => ({ prior_claim_id: s.prior_claim_id, service_date: s.service_date.slice(0, 10), service_code: s.service_code ?? '', modifiers: upper(s.modifiers), units: s.units, ...(s.charge === null || s.charge === undefined ? {} : { charge: s.charge }), rendering_user_id: s.rendering_user_id ?? '', remove: v.kind === 'replace' && Boolean(s.remove) })) });
      refresh(); onClose(); if (r.claim_id) { message.success(r.message); go(paths.claim(r.claim_id)); } else modal.warning({ title: 'The charges need work first', okText: 'Go to charges', onOk: () => go(`${paths.charges}?tab=held`), content: <ul className="bl-plain-list">{(r.waiting.length ? r.waiting : [r.message]).map((w) => <li key={w}>{w}</li>)}</ul> });
    } catch (e) { const list = e instanceof ApiError ? e.fields.find((f) => f.path.startsWith('services')) : undefined; setError(list?.message ?? placeError(form as unknown as FormInstance, e)); setBusy(false); }
  };
  const other = p?.correction;
  return (
    <Drawer open onClose={cancel} size={640} rootClassName="bl-phone-drawer" title={p ? `Correct claim ${p.claim_number}` : 'Correct claim'}
      footer={closed || !p ? <div className="ss-drawer-footer"><Button onClick={onClose}>Close</Button></div> : <><FormError>{error}</FormError><div className="ss-drawer-footer"><Button onClick={cancel}>Cancel</Button><Button type="primary" loading={busy} onClick={() => void save()}>{kind === 'void' ? 'Start void' : 'Start replacement'}</Button></div></>}>
      <Notice of={[q.error && { tone: 'bad', title: 'The claim could not be read', action: <Button size="small" onClick={() => void q.refetch()}>Try again</Button> }, other && { tone: 'info', title: `Already corrected with ${other.claim ?? other.charge}`, action: <Link className="ant-btn ant-btn-default ant-btn-sm" to={other.claim_id ? paths.claim(other.claim_id) : `${paths.charges}?tab=all&charge=${other.charge_id}`}>{other.claim_id ? 'Open claim' : 'Open charge'}</Link> }, !other && p?.stop && { tone: 'warn', title: p.stop },
        !closed && kind === 'void' && Number(p?.paid ?? 0) > 0 && { tone: 'warn', title: `The payer paid ${formatMoney(p!.paid)}`, why: 'The void opens an overpayment for this amount.' }]} />
      {q.isLoading && <Skeleton active />}
      {p && !closed && (
        <Form form={form} layout="vertical" requiredMark="optional" className="bl-form" initialValues={{ kind: 'replace', payer_claim_number: p.payer_claim_number ?? '', diagnoses: [], services: p.services }}>
          <Form.Item name="kind" label="Correction"><Radio.Group options={[{ value: 'replace', label: 'Replace claim' }, { value: 'void', label: 'Void claim' }]} /></Form.Item>
          <div className="bl-form-row">
            <Form.Item name="payer_claim_number" label="Payer claim number" rules={[required('Payer claim number')]}><Input maxLength={50} className="bl-mono" /></Form.Item>
            <Form.Item name="program_id" label="Program"><LookupInput object="program" initialLabel={d.data?.names.program ?? undefined} /></Form.Item>
          </div>
          <Form.Item name="diagnoses" label="Diagnoses" rules={[required('Diagnoses'), diagnosisRule]}><DiagnosisCodes choices={d.data?.diagnoses ?? []} /></Form.Item>
          <Form.List name="services">{(rows) => rows.map((row, i) => { const s = services[i]; const off = kind === 'replace' && Boolean(s?.remove); return (
            <section key={row.key}>
              <h3>{rows.length > 1 ? `Service ${i + 1}` : 'Service'}</h3>
              <div className="bl-form-row">
                <Form.Item name={[row.name, 'service_date']} label="Date of service" rules={[required('Date of service')]}><DateInput disabled={off} /></Form.Item>
                <Form.Item name={[row.name, 'rendering_user_id']} label="Rendering provider" rules={off ? [] : [required('Rendering provider')]} extra={p.services[i]?.rendering_name ? `In prior system: ${p.services[i]!.rendering_name}` : undefined}><UserInput /></Form.Item>
              </div>
              <div className="bl-form-row is-four">
                <Form.Item name={[row.name, 'service_code']} label="Procedure code" rules={[{ required: true, pattern: /^[A-Za-z0-9]\d{3}[A-Za-z0-9]$/, message: 'Enter a 5-character code.' }]}><Input maxLength={5} className="bl-mono" disabled={off} /></Form.Item>
                <Form.Item name={[row.name, 'modifiers']} label="Modifiers" rules={[modifierRule]}><ModifierInput /></Form.Item>
                <Form.Item name={[row.name, 'units']} label="Units" rules={[required('Units')]}><InputNumber min={0.01} max={999} className="ss-full" disabled={off} /></Form.Item>
                <Form.Item name={[row.name, 'charge']} label="Charge amount" rules={kind === 'void' ? [required('Charge amount')] : []}><InputNumber min={0} precision={2} prefix="$" className="ss-full" disabled={off} placeholder={kind === 'void' ? undefined : 'From the contract'} /></Form.Item>
              </div>
              {kind === 'replace' && rows.length > 1 && <Form.Item name={[row.name, 'remove']} valuePropName="checked"><Checkbox>Leave off the replacement</Checkbox></Form.Item>}
            </section>); })}</Form.List>
          <ReasonField label="Reason for the correction" />
        </Form>
      )}
    </Drawer>
  );
}
