// Institutional details of one claim: what the 837I and UB-04 carry beyond a professional claim, where each value came from,
// and the drawer that changes them on a draft. Laid out like the institutional claim entry of the leading clearinghouse portals.
import { App, Button, Drawer, Form, Input, Select, Switch, type FormInstance } from 'antd';
import { useState, type ReactNode } from 'react';
import { formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DateInput, DateSince } from '../../platform/FieldInput';
import { billingPatch, useBillingRefresh } from './data';
import { billTypeRule, MissingTables, CodeInput, CodeWords, CodeRows, CodeTags, HourInput, ProviderInput, providerRule, type FacilityValues, type Provider } from './facilityShared';
import { Facts, Section } from '../../ui/Page';
import { FormError, money, placeError, useFieldFocus } from './shared';
import type { Claim, ClaimDoc, FacilityForm } from './types';

const SOURCE: Record<string, string> = { contract: 'from the payer contract', site: 'from the site', agency: 'agency default', charges: 'from the charges', episode: 'from the episode', member: 'from the member record' };
const span = (from?: string | null, to?: string | null) => (!to || to === from ? formatDate(from) : `${formatDate(from)} to ${formatDate(to)}`);
const POA = [{ value: 'Y', label: 'Y: Yes' }, { value: 'N', label: 'N: No' }, { value: 'U', label: 'U: Unknown' }, { value: 'W', label: 'W: Clinically undetermined' }, { value: '1', label: '1: Exempt' }];
const plain = (code: string) => code.replace(/\./g, '').toUpperCase();

/** What the institutional claim carries, on the claim page. Empty values are left out; what the claim lacks stands in its findings. */
export function FacilitySection({ claim, form, document, onEdit }: { claim: Claim; form: FacilityForm; document: ClaimDoc; onEdit?: () => void }) {
  const { meta } = useMeta(); const v = form.values;
  const show = (key: keyof FacilityValues, text: ReactNode) => { const s = form.sources[key]; return text ? <>{text}{s && s !== 'claim' && <span className="ss-quiet">, {SOURCE[s]}</span>}</> : null; };
  const person = (p?: Provider | null) => (!p ? null : p.user_id ? meta.people.find((x) => x.id === p.user_id)?.name ?? 'Former staff member' : `${[p.first_name, p.last_name].filter(Boolean).join(' ')} · NPI ${p.npi ?? ''}`);
  const list = (items?: string[]) => (items?.length ? <span className="bl-code">{items.join(', ')}</span> : null);
  const words = (set: string, items?: Array<{ code: string; after?: string }>) => (items?.length ? <ul className="bl-plain-list">{items.map((x, i) => <li key={i}><CodeWords set={set} code={x.code} />{x.after && `, ${x.after}`}</li>)}</ul> : null);
  const poa = document.diagnoses.map((d) => ({ d, v: v.present_on_admission?.[plain(d)] })).filter((x) => x.v).map((x) => `${x.d} ${x.v}`);
  const group = (title: string, items: Array<[string, ReactNode]>) => { const filled = items.filter(([, x]) => x); return filled.length ? <><h3>{title}</h3><Facts items={filled} /></> : null; };
  return (
    <Section title="Institutional details" className="bl-fac" extra={onEdit && <Button size="small" onClick={onEdit}>Edit</Button>}>
      <MissingTables values={v} />
      {group('Bill', [
        ['Type of bill', show('bill_type', v.bill_type && <CodeWords set="type_of_bill" code={claim.frequency && claim.frequency !== '1' ? `${v.bill_type.slice(0, 3)}${claim.frequency}` : v.bill_type} />)],
        ['Statement period', show('statement_from', v.statement_from && span(v.statement_from, v.statement_to))],
        ['Medical record number', show('medical_record_number', v.medical_record_number)],
        ['DRG', show('drg', v.drg)],
      ])}
      {group('Admission and discharge', [
        ['Admission or start of care', show('admission_date', v.admission_date && `${formatDate(v.admission_date)}${v.admission_hour ? `, hour ${v.admission_hour}` : ''}`)],
        ['Admission type', show('admission_type', v.admission_type && <CodeWords set="admission_type" code={v.admission_type} />)],
        ['Point of origin', show('point_of_origin', v.point_of_origin && <CodeWords set="point_of_origin" code={v.point_of_origin} />)],
        ['Discharge hour', show('discharge_hour', v.discharge_hour)],
        ['Patient discharge status', show('discharge_status', v.discharge_status && <CodeWords set="discharge_status" code={v.discharge_status} />)],
      ])}
      {group('Codes', [
        ['Condition codes', show('condition_codes', words('condition_code', v.condition_codes?.map((code) => ({ code }))))],
        ['Occurrence codes', show('occurrences', words('occurrence_code', v.occurrences?.map((o) => ({ code: o.code, after: formatDate(o.date) }))))],
        ['Occurrence span codes', show('occurrence_spans', words('occurrence_span_code', v.occurrence_spans?.map((o) => ({ code: o.code, after: span(o.from, o.to) }))))],
        ['Value codes', show('values', words('value_code', v.values?.map((x) => ({ code: x.code, after: money(x.amount) }))))],
        ['Accident state', show('accident_state', v.accident_state)],
      ])}
      {group('Diagnoses and procedures', [
        ['Admitting diagnosis', show('admitting_diagnosis', v.admitting_diagnosis)],
        ['Reason for visit', show('visit_reasons', list(v.visit_reasons))],
        ['Present on admission', show('present_on_admission', list(poa))],
        ['External causes', show('external_causes', list(v.external_causes))],
        ['Principal procedure', show('principal_procedure', v.principal_procedure && `${v.principal_procedure.code} ${formatDate(v.principal_procedure.date)}`)],
        ['Other procedures', show('other_procedures', list(v.other_procedures?.map((p) => `${p.code} ${formatDate(p.date)}`)))],
      ])}
      {group('Providers', [
        ['Attending provider', show('attending', person(v.attending))],
        ['Operating provider', show('operating', person(v.operating))],
        ['Other operating provider', show('other_operating', person(v.other_operating))],
        ['Referring provider', show('referring', person(v.referring))],
        ['Report rendering provider', show('report_rendering', v.report_rendering ? 'Yes' : 'No')],
      ])}
    </Section>
  );
}

export function FacilityDrawer({ claim, form: saved, diagnoses, focus, onClose }: { claim: Claim; form: FacilityForm; diagnoses: string[]; focus?: string; onClose: () => void }) {
  const [form] = Form.useForm<FacilityValues>(); const bill = String(Form.useWatch('bill_type', form) ?? '').slice(0, 3); const needs = (what: 'admission' | 'diagnosis') => Boolean(saved.needed_for?.[what].includes(bill));
  const { message, modal } = App.useApp(); useFieldFocus(form as FormInstance, focus);
  const refresh = useBillingRefresh();
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const send = async (body: Record<string, unknown>, done: string) => {
    setBusy(true); setError(null);
    try { await billingPatch(`/claims/${claim.id}/facility`, body); message.success(done); refresh(); onClose(); }
    catch (e) { setError(placeError(form, e)); } finally { setBusy(false); }
  };
  const save = async () => {
    const v = await form.validateFields().catch((e: { errorFields?: Array<{ name: Array<string | number> }> }) => { const first = e.errorFields?.[0]; if (first) form.scrollToField(first.name, { behavior: 'smooth', block: 'center' }); return null; });
    if (!v) return;
    const lists = ['condition_codes', 'occurrences', 'occurrence_spans', 'values', 'visit_reasons', 'external_causes', 'other_procedures'];
    const facility: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(v)) facility[key] = lists.includes(key) ? value ?? [] : key === 'present_on_admission' ? Object.fromEntries(Object.entries((value ?? {}) as Record<string, string | undefined>).filter(([, x]) => x)) : value === undefined || value === '' ? null : value;
    const main = v.principal_procedure;
    facility.principal_procedure = main?.code ? main : null;
    await send({ facility }, 'Institutional details saved');
  };
  const close = () => { if (dirty) modal.confirm({ title: 'Discard changes?', okText: 'Discard', cancelText: 'Keep editing', onOk: onClose }); else onClose(); };
  const reset = () => modal.confirm({ title: 'Use the default values?', content: 'Everything entered on this claim is replaced by the values from the payer contract, site, and agency settings.', okText: 'Use defaults', onOk: () => send({ reset: true }, 'Default values restored') });
  const icd = { pattern: /^[A-TV-Za-tv-z]\d[0-9A-Za-z](\.?[0-9A-Za-z]{1,4})?$/, message: 'Enter a valid ICD-10 code.' };
  const pcs = { pattern: /^[0-9A-Za-z]{7}$/, message: 'Enter a 7-character ICD-10 procedure code.' };
  const pair = (other: 'code' | 'date', what: string) => ({ validator: async (_: unknown, x?: string | null) => { if (!x && form.getFieldValue(['principal_procedure', other])) throw new Error(`${what} is required.`); } });
  return (
    <Drawer
      open onClose={close} size={640} rootClassName="bl-phone-drawer ss-form-drawer" title="Institutional details" destroyOnHidden
      footer={<><FormError>{error}</FormError><div className="ss-drawer-footer"><Button disabled={busy} onClick={reset}>Use defaults</Button><span className="ss-toolbar-spacer" /><Button onClick={close}>Cancel</Button><Button type="primary" loading={busy} onClick={() => void save()}>Save details</Button></div></>}
    >
      <Form name="facility" form={form} layout="vertical" requiredMark="optional" initialValues={saved.values} onValuesChange={() => setDirty(true)}>
        <h3 className="bl-form-title">Bill</h3>
        <div className="bl-set-form-grid">
          <Form.Item name="bill_type" label="Type of bill" required rules={[billTypeRule]}><CodeInput set="type_of_bill" max={4} label="Type of bill" /></Form.Item>
          <Form.Item name="medical_record_number" label="Medical record number"><Input maxLength={24} /></Form.Item>
          <Form.Item name="statement_from" label="Statement from" required><DateInput /></Form.Item>
          <Form.Item name="statement_to" label="Statement through" required dependencies={['statement_from']} rules={[{ validator: async (_, x?: string) => { const f = form.getFieldValue('statement_from') as string | undefined; if (x && f && x < f) throw new Error('The statement period ends before it starts.'); } }]}><DateSince since="statement_from" what="Statement through" /></Form.Item>
          <Form.Item name="drg" label="DRG" rules={[{ pattern: /^\d{3,4}$/, message: 'Enter 3 or 4 digits.' }]}><Input maxLength={4} /></Form.Item>
        </div>
        <h3 className="bl-form-title">Admission and discharge</h3>
        <div className="bl-set-form-grid">
          <Form.Item name="admission_date" label="Admission or start of care date" required={needs('admission')}><DateInput /></Form.Item>
          <Form.Item name="admission_hour" label="Admission hour"><HourInput /></Form.Item>
          <Form.Item name="admission_type" label="Admission type" required rules={[{ pattern: /^\d$/, message: 'Enter 1 digit.' }]}><CodeInput set="admission_type" max={1} label="Admission type" /></Form.Item>
          <Form.Item name="point_of_origin" label="Point of origin" required><CodeInput set="point_of_origin" max={1} label="Point of origin" /></Form.Item>
          <Form.Item name="discharge_hour" label="Discharge hour"><HourInput /></Form.Item>
          <Form.Item name="discharge_status" label="Patient discharge status" required rules={[{ pattern: /^\d{2}$/, message: 'Enter 2 digits.' }]}><CodeInput set="discharge_status" max={2} label="Patient discharge status" /></Form.Item>
        </div>
        <h3 className="bl-form-title">Codes</h3>
        <div className="bl-set-form-grid">
          <Form.Item name="condition_codes" label="Condition codes"><CodeTags /></Form.Item>
          <Form.Item name="accident_state" label="Accident state" rules={[{ pattern: /^[A-Za-z]{2}$/, message: 'Enter a 2-letter state.' }]}><Input maxLength={2} /></Form.Item>
        </div>
        <Form.Item label="Occurrence codes"><CodeRows name="occurrences" set="occurrence_code" kind="date" label="Occurrence codes" add="Add occurrence code" /></Form.Item>
        <Form.Item label="Occurrence span codes"><CodeRows name="occurrence_spans" set="occurrence_span_code" kind="span" label="Occurrence span codes" add="Add occurrence span" /></Form.Item>
        <Form.Item label="Value codes"><CodeRows name="values" set="value_code" kind="amount" label="Value codes" add="Add value code" /></Form.Item>
        <h3 className="bl-form-title">Diagnoses and procedures</h3>
        <div className="bl-set-form-grid">
          <Form.Item name="admitting_diagnosis" label="Admitting diagnosis" required={needs('diagnosis')} rules={[icd]}><Input maxLength={8} className="bl-mono" /></Form.Item>
          <Form.Item name="visit_reasons" label="Patient’s reason for visit"><CodeTags /></Form.Item>
          <Form.Item name="external_causes" label="External cause of injury"><CodeTags /></Form.Item>
          {diagnoses.map((d) => <Form.Item key={d} name={['present_on_admission', plain(d)]} label={`Present on admission: ${d}`}><Select allowClear options={POA} /></Form.Item>)}
          <Form.Item name={['principal_procedure', 'code']} label="Principal procedure" dependencies={[['principal_procedure', 'date']]} rules={[pcs, pair('date', 'Principal procedure')]}><Input maxLength={7} className="bl-mono" /></Form.Item>
          <Form.Item name={['principal_procedure', 'date']} label="Principal procedure date" dependencies={[['principal_procedure', 'code']]} rules={[pair('code', 'Principal procedure date')]}><DateInput /></Form.Item>
        </div>
        <Form.Item label="Other procedures">
          <Form.List name="other_procedures">
            {(rows, { add, remove }) => (
              <div className="bl-stack-tight l-grid l-g8">
                {rows.map((row) => (
                  <div key={row.key} className="bl-fac-row">
                    <Form.Item name={[row.name, 'code']} label="Procedure" rules={[{ required: true, message: 'Procedure is required.' }, pcs]}><Input maxLength={7} className="bl-mono" /></Form.Item>
                    <Form.Item name={[row.name, 'date']} label="Date" rules={[{ required: true, message: 'Date is required.' }]}><DateInput /></Form.Item>
                    <Button type="text" onClick={() => remove(row.name)}>Remove</Button>
                  </div>
                ))}
                {rows.length < 24 && <span><Button size="small" onClick={() => add({})}>Add procedure</Button></span>}
              </div>
            )}
          </Form.List>
        </Form.Item>
        <h3 className="bl-form-title">Providers</h3>
        <div className="bl-set-form-grid">
          <Form.Item name="attending" label="Attending provider" required rules={[providerRule]}><ProviderInput /></Form.Item>
          <Form.Item name="operating" label="Operating provider" rules={[providerRule]}><ProviderInput /></Form.Item>
          <Form.Item name="other_operating" label="Other operating provider" rules={[providerRule]}><ProviderInput /></Form.Item>
          <Form.Item name="referring" label="Referring provider" rules={[providerRule]}><ProviderInput /></Form.Item>
          <Form.Item name="report_rendering" label="Report rendering provider" valuePropName="checked"><Switch /></Form.Item>
        </div>
      </Form>
    </Drawer>
  );
}
