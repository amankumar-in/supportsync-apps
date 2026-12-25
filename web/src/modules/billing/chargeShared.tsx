// What every charge screen shares: the words, what stands in the way of a charge and where it is fixed, and the dialogs that act on one charge or many.
// Follows the charge review queues of the leading practice systems: the reason stands beside the charge and leads to its place.
import { WhyHeld } from './WhyHeld';
import { useQuery } from '@tanstack/react-query';
import { App, Button, Checkbox, Form, Input, InputNumber } from 'antd';
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { PicklistInput } from '../../platform/FieldInput';
import { Choose } from '../../ui/Choose';
import type { Situation } from '../../ui/Page';
import { act } from '../cards/data';
import { billingPost, useBillingRefresh } from './data';
import { fixFor, type Fix } from './fixes';
import { listFees } from './memberData';
import { codeText, count, FormDialog, FormError, money, paths, ReasonField, required } from './shared';
import type { Charge, Finding } from './types';

export const OPEN_STATUSES = ['ready', 'held', 'encounter_only'];
export const isOpen = (c: Pick<Charge, 'status' | 'claim_id' | 'voided_at'>) => OPEN_STATUSES.includes(c.status) && !c.claim_id && !c.voided_at;
/** Diagnosis codes as written on screen, with their decimal point. */
export const diagnosesOf = (row: Pick<Charge, 'diagnosis_1' | 'diagnosis_2' | 'diagnosis_3' | 'diagnosis_4'>) => [row.diagnosis_1, row.diagnosis_2, row.diagnosis_3, row.diagnosis_4].filter(Boolean) as string[];
export const openFindings = (charge: Charge) => (charge.check_results?.findings ?? []).filter((f) => !f.overridden);
export const blocking = (charge: Charge) => openFindings(charge).filter((f) => f.level === 'hold' || f.level === 'refuse');
export const warningsOf = (charge: Charge) => openFindings(charge).filter((f) => f.level === 'warning');
/** The words of a charge in one line, for the title of a dialog. */
export const chargeWords = (c: Charge) => `${codeText(c) || 'No code'}, ${formatDate(c.service_date)}`;

const UNITS = ['units_changed', 'unit_rule_missing'];
/** One finding as a line of the page's notice: what is wrong, who fixes it, and the place where it is fixed. */
export function findingSituation(charge: Charge, f: Finding, o: { canCorrect: boolean; onCorrect: (field: string) => void; onAccept?: (f: Finding) => void; other?: ReactNode; /** The agency's own words for a hold reason (Billing setup, Lists). */ tells?: (reason: string) => string | undefined }): Situation {
  const fix = fixFor(f, charge, { canCorrect: o.canCorrect });
  return {
    tone: f.level === 'refuse' ? 'bad' : f.level === 'hold' ? 'warn' : 'info', title: f.message, why: [f.level === 'hold' && f.reason && o.tells?.(f.reason), f.owner && `To fix: ${f.owner}`].filter(Boolean).join(' ') || undefined,
    action: <>{f.level !== 'warning' && <WhyHeld charge={charge} finding={f} next={fix?.label ?? null} />}{o.other}{fix?.field && <Button size="small" onClick={() => o.onCorrect(fix.field!)}>{fix.label}</Button>}{fix?.to && <Link className="ant-btn ant-btn-default ant-btn-sm" to={fix.to}>{fix.label}</Link>}{o.onAccept && f.overridable && f.level !== 'warning' && <Button size="small" onClick={() => o.onAccept!(f)}>{UNITS.includes(f.code) ? 'Confirm units' : 'Accept'}</Button>}</>,
  };
}
export type { Fix };

// ----- Steps on one charge or many -----
export interface BulkResult { done: number; ready: number; skipped: Array<{ id: string; number: string; reason: string }> }
/** Runs a step on charges and says how it went: how many, and the first reason when some were left out. */
export function useChargeStep() {
  const { message, modal } = App.useApp(); const refresh = useBillingRefresh();
  return async (name: string, input: Record<string, unknown> & { charge_ids: string[] }, word: string) => {
    const r = await act<BulkResult>(name, input); refresh();
    if (r.skipped.length && !r.done) throw new Error(r.skipped[0]!.reason);
    if (r.skipped.length) modal.info({ title: `${count(r.done, 'charge')} ${word}, ${r.skipped.length} left as they were`, okText: 'Close', content: <ul className="bl-plain-list">{r.skipped.slice(0, 20).map((s) => <li key={s.id}><b>{s.number}</b> {s.reason}</li>)}</ul> });
    else message.success(input.charge_ids.length === 1 ? `Charge ${word}` : `${count(r.done, 'charge')} ${word}`);
    return r;
  };
}

export type ChargeStep = 'hold' | 'release' | 'not_billable' | 'accept' | 'change';
/** The dialog of one step, for the charge in the panel or the ones chosen in the list. */
export function ChargeStepDialog({ step, charges, finding, onClose, onDone }: { step: ChargeStep; charges: Charge[]; /** The check to accept, when it was picked in the notice. */ finding?: Finding | null; onClose: () => void; onDone?: () => void }) {
  const run = useChargeStep(); const { picklist } = useMeta(); const ids = charges.map((c) => c.id); const n = count(ids.length, 'charge'); const one = ids.length === 1; const base = { onClose };
  const go = async (name: string, input: Record<string, unknown>, word: string) => { await run(name, { charge_ids: ids, ...input }, word); onDone?.(); };
  if (step === 'hold') return (
    <FormDialog<{ reason: string; note?: string }> {...base} title={one ? 'Put on hold' : `Put ${n} on hold`} ok="Put on hold" onSave={(v) => go('hold_charges', { reason: v.reason, note: v.note?.trim() || null }, 'put on hold')}>
      <Form.Item name="reason" label="Reason" rules={[{ required: true, message: 'Reason is required.' }]}><PicklistInput picklist="hold_reason" /></Form.Item>
      <Form.Item name="note" label="Waiting for"><Input maxLength={200} /></Form.Item>
    </FormDialog>
  );
  if (step === 'release') return <FormDialog<{ reason: string }> {...base} title={one ? 'Release from hold' : `Release ${n} from hold`} ok="Release" onSave={(v) => go('release_charges', { reason: v.reason.trim() }, 'released')}><ReasonField /></FormDialog>;
  if (step === 'not_billable') return (
    <FormDialog<{ why: string; note?: string }> {...base} title={one ? 'Mark not billable' : `Mark ${n} not billable`} ok="Mark not billable" about="The service stays in the member’s record. No claim is made for it."
      onSave={(v) => { const label = picklist('non_billable_reason')?.options.find((o) => o.value === v.why)?.label ?? v.why; return go('mark_charges_not_billable', { reason: v.note?.trim() ? `${label}: ${v.note.trim()}` : label }, 'marked not billable'); }}>
      {(form) => <><Form.Item name="why" label="Reason" rules={[{ required: true, message: 'Reason is required.' }]}><PicklistInput picklist="non_billable_reason" /></Form.Item>
        <Form.Item noStyle dependencies={['why']}>{() => <Form.Item name="note" label="Comments" rules={/^other$/i.test(String(form.getFieldValue('why') ?? '')) ? [required('Comments')] : undefined}><Input.TextArea autoSize={{ minRows: 2, maxRows: 6 }} maxLength={200} /></Form.Item>}</Form.Item></>}
    </FormDialog>
  );
  if (step === 'accept') return <AcceptDialog charges={charges} finding={finding ?? null} onClose={onClose} onSave={(code, reason, basis) => go('accept_charge_checks', { code, reason, ...(basis ? { basis } : {}) }, 'accepted')} />;
  return <ChangeDialog n={n} onClose={onClose} onSave={(v) => go('correct_charges', v, 'corrected')} />;
}

function AcceptDialog({ charges, finding, onClose, onSave }: { charges: Charge[]; finding: Finding | null; onClose: () => void; onSave: (code: string, reason: string, basis?: string) => Promise<void> }) {
  const { can } = useMeta();
  // The checks that a person may accept, with how many of the chosen charges each one holds.
  const found = new Map<string, { message: string; n: number }>();
  for (const c of charges) for (const f of blocking(c)) if (f.overridable && (f.code !== 'no_authorization' || can('billing.release_held'))) found.set(f.code, { message: f.message, n: (found.get(f.code)?.n ?? 0) + 1 });
  const list = [...found].map(([value, x]) => ({ value, label: x.message, note: charges.length > 1 ? count(x.n, 'charge') : undefined }));
  return (
    <FormDialog<{ code: string; reason: string; basis?: string }> wide={!finding} title={finding ? (UNITS.includes(finding.code) ? 'Confirm units' : 'Accept check') : `Accept a check on ${count(charges.length, 'charge')}`} ok={finding && UNITS.includes(finding.code) ? 'Confirm units' : 'Accept'} about={finding?.message ?? (list.length ? undefined : 'None of the selected charges has a check you can accept.')} disabled={!finding && !list.length}
      initial={{ code: finding?.code ?? list[0]?.value }} onClose={onClose} onSave={(v) => onSave(finding?.code ?? v.code, v.reason.trim(), v.basis?.trim())}>
      {!finding && list.length > 0 && <Form.Item name="code" label="Check"><Choose options={list} /></Form.Item>}
      {(finding || list.length > 0) && <Form.Item noStyle dependencies={['code']}>{(form) => (finding?.code ?? form.getFieldValue('code')) === 'no_authorization'
        ? <Form.Item name="basis" label="Payer rule or answer" rules={[{ required: true, min: 10, message: 'Enter the payer rule or answer.' }]}><Input.TextArea autoSize={{ minRows: 2, maxRows: 4 }} maxLength={500} /></Form.Item> : null}</Form.Item>}
      {(finding || list.length > 0) && <ReasonField label="Reason for accepting" />}
    </FormDialog>
  );
}

const MODIFIERS = /^\s*([A-Za-z0-9]{2}[\s,]*){1,4}$/;
function ChangeDialog({ n, onClose, onSave }: { n: string; onClose: () => void; onSave: (v: Record<string, unknown>) => Promise<void> }) {
  const [what, setWhat] = useState<'place_of_service' | 'diagnosis_1' | 'modifiers' | 'supervising_user_id'>('place_of_service'); const { meta } = useMeta();
  return (
    <FormDialog<Record<string, string>> wide title={`Correct ${n}`} ok="Save correction" onClose={onClose} onSave={(v) => onSave({ reason: v.reason!.trim(), [what]: what === 'modifiers' ? v.value!.toUpperCase().split(/[\s,]+/).filter(Boolean) : what === 'diagnosis_1' ? v.value!.trim().toUpperCase() : v.value })}>
      <Form.Item required label="Change"><Choose<typeof what> label="Change" value={what} onChange={setWhat} options={[{ value: 'place_of_service', label: 'Place of service' }, { value: 'diagnosis_1', label: 'First diagnosis' }, { value: 'modifiers', label: 'Modifiers' }, { value: 'supervising_user_id', label: 'Supervisor' }]} /></Form.Item>
      <Form.Item key={what} name="value" label="New value" rules={[required('New value'), ...(what === 'modifiers' ? [{ pattern: MODIFIERS, message: 'Enter up to 4 modifiers of 2 letters or numbers.' }] : [])]}>
        {what === 'place_of_service' ? <PicklistInput picklist="place_of_service" /> : what === 'supervising_user_id' ? <Choose options={meta.people.filter((p) => p.status === 'active').map((p) => ({ value: p.id, label: p.name }))} /> : <Input className="bl-mono" maxLength={what === 'modifiers' ? 14 : 8} placeholder={what === 'modifiers' ? 'U1 GQ' : 'Z59.01'} />}
      </Form.Item>
      <ReasonField />
    </FormDialog>
  );
}

// ----- Money from the member, and the drug -----
/** Billing the member: only where member billing is on, and never for Medi-Cal (the server refuses it). */
export function BillMemberDialog({ charge, onClose }: { charge: Charge; onClose: () => void }) {
  const { message } = App.useApp(); const refresh = useBillingRefresh();
  // With a sliding fee the server works out the amount from what was measured for this member.
  const fees = useQuery({ queryKey: ['billing', 'sliding-fees', charge.member_id, charge.id], queryFn: () => listFees({ member_id: String(charge.member_id), charge_id: charge.id }) }); const fee = fees.data?.charge ?? null;
  return (
    <FormDialog<{ financial_class: string; amount?: number; reason: string; anyway?: boolean }> title="Bill member" ok="Bill member" about="No claim is made for this charge. A Medi-Cal member cannot be billed." initial={{ financial_class: 'self_pay', amount: charge.charge ?? undefined }} onClose={onClose}
      onSave={async (v) => { const own = v.financial_class === 'sliding_fee' && fee; await billingPost(`/charges/${charge.id}/self-pay`, { financial_class: v.financial_class, ...(own ? {} : { amount: v.amount }), reason: v.reason.trim(), anyway: Boolean(v.anyway) }); message.success('Member billed'); refresh(); }}>
      <Form.Item name="financial_class" label="Price"><Choose options={[{ value: 'self_pay', label: 'Self-pay' }, { value: 'sliding_fee', label: 'Sliding fee' }]} /></Form.Item>
      <Form.Item noStyle dependencies={['financial_class']}>{(f) => (f.getFieldValue('financial_class') !== 'sliding_fee' || (!fee && !fees.data?.scales) ? <Form.Item name="amount" label="Amount" rules={[{ required: true, message: 'Amount is required.' }]}><InputNumber className="ss-full" prefix="$" min={0.01} precision={2} /></Form.Item>
        : fee ? <div className="bl-worked"><b>{money(fee.amount)}</b><span>{fee.pays}, by the member’s sliding fee.</span></div> : <FormError>No sliding fee is set for this member on the date of service. <Link to={paths.memberAccount(String(charge.member_id))}>Set it on the account</Link></FormError>)}</Form.Item>
      <ReasonField placeholder="No coverage on the date of service" />
      {/* The server asks for it when a plan covers the date of service; it finds the plan by itself, so the tick is always offered. */}
      <Form.Item name="anyway" valuePropName="checked"><Checkbox>Bill the member anyway, if a plan covers this date</Checkbox></Form.Item>
    </FormDialog>
  );
}
export function BillPayerDialog({ charge, onClose }: { charge: Charge; onClose: () => void }) {
  const { message } = App.useApp(); const refresh = useBillingRefresh();
  return <FormDialog<{ reason: string }> title="Bill payer" ok="Bill payer" about="The member no longer owes this charge. It will be rechecked for a claim." onClose={onClose} onSave={async (v) => { await billingPost(`/charges/${charge.id}/self-pay/undo`, { reason: v.reason.trim() }); message.success('Charge goes to the payer'); refresh(); }}><ReasonField /></FormDialog>;
}
export function CopayDialog({ charge, onClose }: { charge: Charge; onClose: () => void }) {
  const { message } = App.useApp(); const refresh = useBillingRefresh(); const on = Number(charge.copay_due) > 0;
  const save = async (amount: number) => { await billingPost(`/charges/${charge.id}/copay`, { amount }); message.success(amount ? 'Copay saved' : 'Copay removed'); refresh(); };
  return (
    <FormDialog<{ amount: number }> title={on ? 'Edit copay' : 'Add copay'} ok="Save copay" initial={{ amount: on ? Number(charge.copay_due) : undefined }} onClose={onClose} onSave={(v) => save(v.amount)} extra={on && <Button danger onClick={() => void save(0).then(onClose, (e: Error) => message.error(e.message))}>Remove copay</Button>}>
      <Form.Item name="amount" label="Copay" rules={[{ required: true, message: 'Copay is required.' }]}><InputNumber className="ss-full" prefix="$" min={0.01} precision={2} autoFocus /></Form.Item>
    </FormDialog>
  );
}
/** Drug codes start with J or Q; other charges offer it once a drug is on file. */
export const takesDrug = (c: Charge) => Boolean(c.ndc) || /^[JQ]/.test(String(c.service_code ?? ''));
export function DrugDialog({ charge, onClose }: { charge: Charge; onClose: () => void }) {
  const { message } = App.useApp(); const refresh = useBillingRefresh();
  const save = async (v: { ndc: string | null; quantity?: number; unit?: string }) => { await act('set_charge_drug', { charge_id: charge.id, ...v }); message.success(v.ndc ? 'Drug saved' : 'Drug removed'); refresh(); };
  return (
    <FormDialog<{ ndc: string; quantity: number; unit: string }> title={charge.ndc ? 'Edit drug' : 'Add drug'} ok="Save drug" initial={{ ndc: charge.ndc ?? undefined, quantity: charge.ndc_quantity ?? undefined, unit: charge.ndc_unit ?? undefined }} onClose={onClose} onSave={save}
      extra={charge.ndc && <Button danger onClick={() => void save({ ndc: null }).then(onClose, (e: Error) => message.error(e.message))}>Remove drug</Button>}>
      <Form.Item name="ndc" label="NDC" extra="11 digits, 5-4-2" rules={[required('NDC')]}><Input maxLength={14} inputMode="numeric" /></Form.Item>
      <div className="bl-drug-row"><Form.Item name="quantity" label="Quantity" rules={[{ required: true, message: 'Quantity is required.' }]}><InputNumber min={0} className="ss-full" /></Form.Item><Form.Item name="unit" label="Unit" rules={[{ required: true, message: 'Unit is required.' }]}><PicklistInput picklist="drug_unit" /></Form.Item></div>
    </FormDialog>
  );
}
/** Why a restricted service may be told to the payer: kept with the charge before it can go on a claim. */
export function DisclosureDialog({ charge, onClose }: { charge: Charge; onClose: () => void }) {
  const { message } = App.useApp(); const refresh = useBillingRefresh();
  return (
    <FormDialog<{ basis: string; detail: string }> wide title="Record disclosure basis" ok="Save basis" onClose={onClose} onSave={async (v) => { await act('record_disclosure_basis', { charge_id: charge.id, basis: v.basis, detail: v.detail.trim() }); message.success('Basis saved'); refresh(); }}>
      <Form.Item name="basis" label="Basis" rules={[{ required: true, message: 'Basis is required.' }]}><Choose options={[{ value: 'consent', label: 'Consent for this payer', note: 'The member signed a release that names the payer.' }, { value: 'part2_payment_consent', label: 'Consent for payment, 42 CFR Part 2', note: 'One consent for treatment, payment and operations.' }, { value: 'required_by_law', label: 'Required by law' }, { value: 'other', label: 'Other' }]} /></Form.Item>
      <Form.Item name="detail" label="Date and document" rules={[required('Date and document')]}><Input maxLength={300} /></Form.Item>
    </FormDialog>
  );
}
