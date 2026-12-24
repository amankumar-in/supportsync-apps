// What a professional claim can say beyond its services: an accident, illness and hospital dates, a referral, a program, a note to the payer.
import { App, Checkbox, Form, Input, InputNumber, Select } from 'antd';
import { Fragment, type ReactNode } from 'react';
import { formatTime, formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DateInput, TimeInput } from '../../platform/FieldInput';
import { act } from '../cards/data';
import { useBillingRefresh } from './data';
import { FormDialog, money } from './shared';
import type { Claim } from './types';

const DATES: Array<[string, string]> = [['onset_date', 'Illness or injury date'], ['initial_treatment_date', 'First treatment date'], ['unable_from', 'Unable to work from'], ['unable_to', 'Unable to work to'], ['admitted_on', 'Hospital admission'], ['discharged_on', 'Hospital discharge']];
const TIMES = { admitted_on: ['admitted_at', 'Admission time'], discharged_on: ['discharged_at', 'Discharge time'] } as Record<string, [string, string] | undefined>;
type Values = Record<string, string | number | boolean | null | undefined>;

/** What is filled in, as facts for the claim page. */
export function extraFacts(claim: Claim, pick: (list: string, v: unknown) => string): Array<[string, ReactNode]> {
  const c = claim as unknown as Values; const related = [pick('claim_accident', c.accident_type), c.accident_state, c.accident_date ? formatDate(String(c.accident_date)) : ''].filter(Boolean).join(', ');
  return ([['Related to', related], ...DATES.map(([k, l]) => [l, c[k] ? [formatDate(String(c[k])), TIMES[k] && c[TIMES[k][0]] ? formatTime(String(c[TIMES[k][0]])) : ''].filter(Boolean).join(', ') : '']), ['Outside laboratory', c.outside_lab ? `${money(Number(c.outside_lab_amount))}, NPI ${String(c.outside_lab_npi ?? '')}` : ''], ['Referral number', c.referral_number], ['EPSDT', c.epsdt ? pick('claim_epsdt_referral', c.epsdt_referral) || 'Yes' : ''], ['Special program', pick('claim_special_program', c.special_program)], ['Note to the payer', c.claim_note]] as Array<[string, string]>).filter(([, v]) => v);
}

export function ClaimExtra({ claim, focus, onClose }: { claim: Claim; focus?: string; onClose: () => void }) {
  const { picklist } = useMeta(); const { message } = App.useApp(); const refresh = useBillingRefresh(); const c = claim as unknown as Values; const options = (k: string) => (picklist(k)?.options ?? []).map((o) => ({ value: o.value, label: o.label }));
  const keys = ['accident_type', 'accident_date', 'accident_state', ...DATES.map(([k]) => k), 'admitted_at', 'discharged_at', 'outside_lab', 'outside_lab_amount', 'outside_lab_npi', 'referral_number', 'epsdt', 'epsdt_referral', 'special_program', 'claim_note'];
  const initial = Object.fromEntries(keys.map((k) => [k, /_date$|_on$|^unable/.test(k) && c[k] ? String(c[k]).slice(0, 10) : c[k] ?? undefined]));
  const save = async (v: Values) => { await act('save_claim_information', { claim_id: claim.id, ...Object.fromEntries(keys.filter((k) => k !== 'epsdt' && k !== 'outside_lab').map((k) => [k, v[k] === undefined || v[k] === '' ? null : typeof v[k] === 'string' ? String(v[k]).trim() : v[k]])), epsdt: v.epsdt === true, outside_lab: v.outside_lab === true }); message.success('Details saved'); refresh(); };
  return (
    <FormDialog<Values> wide focus={focus} title="Accident, hospital, laboratory and referral details" ok="Save details" initial={initial} onClose={onClose} onSave={save}>
      {(form) => (
        <div className="bl-extra-form">
          <Form.Item name="accident_type" label="Related to"><Select allowClear placeholder="Not an accident" options={options('claim_accident')} /></Form.Item>
          <Form.Item noStyle dependencies={['accident_type']}>{() => (form.getFieldValue('accident_type') ? <Form.Item name="accident_date" label="Accident date" rules={[{ required: true, message: 'Accident date is required.' }]}><DateInput what="Accident date" max="today" /></Form.Item> : <span />)}</Form.Item>
          <Form.Item noStyle dependencies={['accident_type']}>{() => (form.getFieldValue('accident_type') === 'auto' ? <Form.Item name="accident_state" label="Accident state" normalize={(v?: string) => v?.toUpperCase()} rules={[{ required: true, pattern: /^[A-Z]{2}$/, message: 'Enter the two-letter state.' }]}><Input maxLength={2} /></Form.Item> : null)}</Form.Item>
          {DATES.slice(0, 4).map(([k, l]) => <Form.Item key={k} name={k} label={l}><DateInput what={l} max={k === 'onset_date' || k === 'initial_treatment_date' ? 'today' : undefined} /></Form.Item>)}
          {DATES.slice(4).map(([k, l]) => <Fragment key={k}><Form.Item name={k} label={l} dependencies={k === 'admitted_on' ? ['discharged_on'] : undefined} rules={k === 'admitted_on' ? [{ validator: async (_, v?: string | null) => { if (!v && form.getFieldValue('discharged_on')) throw new Error(`${l} is required.`); } }] : undefined}><DateInput what={l} max={k === 'admitted_on' ? 'today' : undefined} /></Form.Item><Form.Item noStyle dependencies={[k]}>{() => (form.getFieldValue(k) ? <Form.Item name={TIMES[k]![0]} label={TIMES[k]![1]}><TimeInput /></Form.Item> : <span />)}</Form.Item></Fragment>)}
          <Form.Item name="referral_number" label="Referral number"><Input maxLength={50} /></Form.Item>
          <Form.Item name="special_program" label="Special program"><Select allowClear placeholder="None" options={options('claim_special_program')} /></Form.Item>
          <Form.Item name="outside_lab" valuePropName="checked" className="bl-extra-wide"><Checkbox>Outside laboratory services</Checkbox></Form.Item>
          <Form.Item noStyle dependencies={['outside_lab']}>{() => (form.getFieldValue('outside_lab') ? <><Form.Item name="outside_lab_amount" label="Laboratory charge" rules={[{ required: true, message: 'Laboratory charge is required.' }]}><InputNumber className="ss-full" min={0.01} precision={2} prefix="$" /></Form.Item><Form.Item name="outside_lab_npi" label="Laboratory NPI" rules={[{ required: true, message: 'Laboratory NPI is required.' }, { pattern: /^\d{10}$/, message: 'An NPI has 10 digits.' }]}><Input maxLength={10} inputMode="numeric" /></Form.Item></> : null)}</Form.Item>
          <Form.Item name="epsdt" valuePropName="checked" className="bl-extra-wide"><Checkbox>Services from an early screening visit (EPSDT)</Checkbox></Form.Item>
          <Form.Item noStyle dependencies={['epsdt']}>{() => (form.getFieldValue('epsdt') ? <Form.Item name="epsdt_referral" label="EPSDT referral" className="bl-extra-wide"><Select allowClear placeholder="None" options={options('claim_epsdt_referral')} /></Form.Item> : null)}</Form.Item>
          <Form.Item name="claim_note" label="Note to the payer" className="bl-extra-wide"><Input maxLength={80} /></Form.Item>
        </div>
      )}
    </FormDialog>
  );
}
