// Writing a prescription, in the order a prescriber thinks: medication, directions, quantity, pharmacy. Directions are built
// from parts or typed, and can start from a favorite or the member's list. Precedent: DoseSpot and Epic prescription writing.
import { Notice } from '../../ui/Page';
import { DrugName } from '../../platform/DrugName';
import { AllergyLine } from '../meds/AllergyLine';
import { useQuery } from '@tanstack/react-query';
import { Alert, App, Button, Checkbox, Drawer, Form, Input, InputNumber, Select, Skeleton, Space, Typography } from 'antd';
import { useDeferredValue, useEffect, useState } from 'react';
import { count, formatDate, formatPhone } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import type { RecordRow } from '../../lib/types';
import { DateInput, LookupInput, PicklistInput } from '../../platform/FieldInput';
import { Choose, searchBox } from '../../ui/Choose';
import { Icon } from '../../ui/Icon';
import { act, problem, type FormData, type Pharmacy } from './types';
import '../../styles/rx.css';

const need = (label: string) => [{ required: true, message: `${label} is required.` }];
const NUMBERS = ['dose_amount', 'duration_days', 'dose_per_kg', 'quantity', 'days_supply', 'refills'];
/** Doses a day of each frequency, as modules/rx/rules.ts counts them. */
const PER_DAY: Record<string, number> = { daily: 1, bid: 2, tid: 3, qid: 4, q4h: 6, q6h: 4, q8h: 3, q12h: 2, bedtime: 1, every_other_day: 1 / 2, weekly: 1 / 7, monthly: 1 / 30 };
const COPIED = ['member_id', 'prescriber_id', 'kind', 'name', 'strength', 'ingredients', 'sig_text', 'dose_amount', 'dose_unit', 'route', 'frequency', 'duration_days', 'as_needed', 'prn_reason', 'steps_schedule', 'dose_per_kg', 'quantity', 'quantity_unit', 'days_supply', 'refills', 'daw', 'earliest_fill_on', 'pharmacy_note', 'indication', 'controlled_schedule', 'pharmacy_id', 'site_id', 'medication_id', 'med_order_id', 'replaces_id', 'sensitive'];
const from = (r: Record<string, unknown>) => Object.fromEntries(COPIED.filter((k) => r[k] !== null && r[k] !== undefined).map((k) => [k, NUMBERS.includes(k) ? Number(r[k]) : k === 'earliest_fill_on' ? String(r[k]).slice(0, 10) : r[k]]));
const way = (r: Record<string, unknown> | undefined) => (r?.sig_text ? 'typed' : (r?.steps_schedule as unknown[] | null | undefined)?.length ? 'taper' : 'parts');

export function RxDrawer({ member, record, onClose, onSaved }: { member?: { id: string; name: string }; /** A prescription being changed. */ record?: RecordRow; onClose: () => void; onSaved: (id: string) => void }) {
  const { meta } = useMeta(); const { modal, message } = App.useApp(); const [form] = Form.useForm(); const [dirty, setDirty] = useState(false); const [busy, setBusy] = useState<string | null>(null); const [failed, setFailed] = useState<string | null>(null);
  const [only, setOnly] = useState<string[]>([]); const [mode, setMode] = useState(way(record));
  const v = (Form.useWatch([], form) ?? {}) as Record<string, unknown>; const memberId = (member?.id ?? record?.member_id ?? v.member_id) as string | undefined;
  const written = useDeferredValue(String(Form.useWatch('name', form) ?? '').trim());
  const q = useQuery({ queryKey: ['rx', 'form', memberId, written], queryFn: () => act<FormData>('get_prescription_form', { member_id: memberId ?? null, name: written || null }), placeholderData: (old) => old });
  const d = q.data;
  const taken = (m: RecordRow) => ({ medication_id: m.id, name: m.name, indication: m.indication ?? undefined, route: m.route ?? undefined, sensitive: m.sensitive === true });
  const primary = d?.preferred.find((p) => p.is_primary)?.pharmacy_id;
  const initial = record ? from(record) : {
    kind: 'medication', refills: 0, daw: false, pharmacy_id: primary,
    prescriber_id: d?.prescribers.some((p) => p.id === meta.user.id) ? meta.user.id : d?.prescribers.length === 1 ? d.prescribers[0]!.id : undefined, site_id: d?.sites.length === 1 ? d.sites[0]!.id : undefined,
  };
  const start = (key: string) => {
    const [kind, id] = key.split(':'); const line = kind === 'list' ? d?.medications.find((m) => m.id === id) : undefined; const favorite = kind === 'favorite' ? d?.favorites.find((f) => f.id === id) : undefined;
    if (line) form.setFieldsValue(taken(line)); if (favorite) { form.setFieldsValue(favorite.body); setMode(way(favorite.body)); } setDirty(true);
  };
  const shown = (d?.pharmacies ?? []).filter((p) => only.every((k) => p[k as keyof Pharmacy]) || p.id === v.pharmacy_id);
  const preferredIds = d?.preferred.map((p) => p.pharmacy_id) ?? [];
  const words = (p: Pharmacy) => [p.name, p.city, p.zip, p.phone ? formatPhone(p.phone) : null].filter(Boolean).join(', ');
  const scheduleTwo = v.controlled_schedule === '2';
  // The quantity and the days' supply follow from the dose, how often and for how long. What the prescriber types stays.
  const perDay = mode === 'parts' && !v.as_needed ? PER_DAY[String(v.frequency)] : undefined; const dose = Number(v.dose_amount);
  const counted = !v.quantity_unit || v.quantity_unit === v.dose_unit;
  useEffect(() => {
    if (!perDay || !(dose > 0) || !v.dose_unit || !counted || !(Number(v.duration_days) > 0)) return;
    const days = Number(v.duration_days); const quantity = Math.ceil(dose * perDay * days - 1e-9);
    const mine = (key: string) => !form.isFieldTouched(key) && (!record || record[key] == null);
    form.setFieldsValue({ ...(mine('days_supply') ? { days_supply: days } : {}), ...(mine('quantity') && !['mg', 'mcg'].includes(String(v.dose_unit)) ? { quantity, quantity_unit: v.dose_unit } : {}) });
  }, [perDay, dose, v.dose_unit, v.duration_days, counted, form, record]);
  const lasts = perDay && dose > 0 && v.dose_unit && v.quantity_unit === v.dose_unit && Number(v.quantity) > 0 ? Math.floor(Number(v.quantity) / (dose * perDay) + 1e-9) : null;
  const self = v.prescriber_id === meta.user.id;

  const save = async (send: boolean) => {
    if (!(await form.validateFields().then(() => true, () => false))) return;
    const { more, ...rest } = form.getFieldsValue(true) as Record<string, unknown> & { more?: Array<Record<string, unknown>> };
    const input: Record<string, unknown> = { ...rest, member_id: memberId, refills: scheduleTwo ? 0 : rest.refills ?? 0, sig_text: mode === 'typed' ? rest.sig_text : null, steps_schedule: mode === 'taper' ? rest.steps_schedule : null, ...(mode === 'parts' ? {} : { dose_amount: null, frequency: null, dose_per_kg: null }) };
    setBusy(send ? 'send' : 'draft'); setFailed(null);
    try {
      let id: string;
      if (record) { await act('update_prescription', { ...input, prescription_id: record.id }); if (send && record.status === 'draft') await act('submit_prescription', { prescription_id: record.id }); id = record.id; }
      else if (scheduleTwo && more?.length) id = (await act<{ records: RecordRow[] }>('prepare_prescription_series', { ...input, fills: [{ days_supply: input.days_supply, quantity: input.quantity, earliest_fill_on: input.earliest_fill_on ?? null }, ...more] })).records[0]!.id;
      else id = (await act<{ record: RecordRow }>('prepare_prescription', { ...input, send_for_approval: send })).record.id;
      void message.success(send && !self ? 'Submitted for approval' : 'Prescription saved'); onSaved(id);
    } catch (e) { setFailed(problem(e)); document.querySelector('.rxd .ant-drawer-body')?.scrollTo({ top: 0 }); } finally { setBusy(null); }
  };
  const close = () => (dirty ? modal.confirm({ title: 'Discard changes?', okText: 'Discard', okButtonProps: { danger: true }, cancelText: 'Keep editing', onOk: onClose }) : onClose());
  const number = (name: string, label: string, min = 0, max = 100_000, required = true) => <Form.Item name={name} label={label} rules={required ? need(label) : []}><InputNumber min={min} max={max} className="ss-full" /></Form.Item>;

  return (
    <Drawer open size={720} rootClassName="rxd" className="ss-form-drawer" title={record ? `Change ${String(record.number)}` : 'New prescription'} onClose={close}
      footer={<div className="rxd-foot l-flex l-wrap l-g8 l-between">{(!record || record.status === 'draft') && <Button data-saves loading={busy === 'draft'} disabled={!d} onClick={() => void save(false)}>Save draft</Button>}<Space><Button onClick={close}>Cancel</Button><Button type="primary" loading={busy === 'send'} disabled={!d} onClick={() => void save(true)}>{record && record.status !== 'draft' ? 'Save prescription' : self ? 'Save for signature' : 'Submit for approval'}</Button></Space></div>}>
      {!d ? <Skeleton active /> : (
        <Form form={form} layout="vertical" requiredMark="optional" initialValues={initial} onValuesChange={() => setDirty(true)} scrollToFirstError>
          {failed && <Alert type="error" showIcon title={failed} className="ss-gap-bottom" />}
          {!member && !record && <Form.Item name="member_id" label="Member" rules={need('Member')}><LookupInput object="member" /></Form.Item>}
          <Form.Item name="prescriber_id" label="Prescriber" rules={need('Prescriber')}><Select options={d.prescribers.map((p) => ({ value: p.id, label: p.name }))} /></Form.Item>
          {!record && (d.favorites.length > 0 || d.medications.length > 0) && <Form.Item label="Start from"><Select allowClear aria-label="Start from" showSearch={searchBox(d.favorites.length + d.medications.length)} onChange={(k: string | undefined) => k && start(k)} placeholder="Current medication or favorite" options={[{ label: 'Current medications', options: d.medications.map((m) => ({ value: `list:${m.id}`, label: [m.name, m.dose].filter(Boolean).join(', ') })) }, { label: 'Favorites and order sets', options: d.favorites.map((f) => ({ value: `favorite:${f.id}`, label: [f.name, f.drug, f.strength].filter(Boolean).join(', ') })) }]} /></Form.Item>}
          {memberId && d.allergies && <div className="md-line"><AllergyLine a={d.allergies} memberId={memberId} away /></div>}
          <Typography.Title level={5}>Medication</Typography.Title>
          <Form.Item name="kind" label="Type"><Choose options={[{ value: 'medication', label: 'Medication' }, { value: 'supply', label: 'Supply' }, { value: 'compound', label: 'Compound' }]} /></Form.Item>
          <div className="rxd-two">
            <Form.Item name="name" label="Medication" rules={need('Medication')}><DrugName kind="drug" /></Form.Item><Form.Item name="strength" label="Strength"><Input maxLength={80} placeholder="10 mg" /></Form.Item>
          </div>
          {/* The warning stands right under the name, in sight while the medication is chosen, on a phone too. */}
          {written && d.warnings.length > 0 && <Notice of={d.warnings.map((w) => ({ tone: 'warn' as const, title: w.text }))} />}
          <div className="rxd-two">
            <Form.Item name="controlled_schedule" label="Controlled substance"><PicklistInput picklist="med_schedule_class" /></Form.Item><Form.Item name="indication" label="Reason for the medication"><Input maxLength={300} /></Form.Item>
          </div>
          {v.kind === 'compound' && <Form.Item name="ingredients" label="Ingredients" rules={need('Ingredients')}><Input.TextArea maxLength={2000} autoSize={{ minRows: 2 }} /></Form.Item>}
          <Typography.Title level={5}>Directions</Typography.Title>
          <Form.Item><Choose label="How to write the directions" value={mode} onChange={(m) => { setMode(m); setDirty(true); }} options={[{ value: 'parts', label: 'Build' }, { value: 'typed', label: 'Type' }, { value: 'taper', label: 'Taper or titration' }]} /></Form.Item>
          {mode === 'typed' ? <Form.Item name="sig_text" label="Directions" rules={need('Directions')}><Input.TextArea maxLength={1000} autoSize={{ minRows: 2 }} /></Form.Item> : <>
            <div className="rxd-two">
              {mode === 'parts' && !v.dose_per_kg && number('dose_amount', 'Dose')}<Form.Item name="dose_unit" label="Dose unit" rules={need('Dose unit')}><PicklistInput picklist="med_unit" /></Form.Item><Form.Item name="route" label="Route"><PicklistInput picklist="med_route" /></Form.Item>
              {mode === 'parts' && <><Form.Item name="frequency" label="Frequency" rules={need('Frequency')}><PicklistInput picklist="rx_frequency" /></Form.Item>{number('duration_days', 'Duration in days', 1, 365, false)}
                <Form.Item name="dose_per_kg" label="Dose per kilogram" extra={v.dose_per_kg ? (d.weight ? `Weight: ${d.weight.weight_lb} lb, ${formatDate(d.weight.on)}` : 'No weight recorded') : undefined}><InputNumber min={0} className="ss-full" /></Form.Item></>}
            </div>
            {mode === 'taper' && <Form.List name="steps_schedule" initialValue={[{}, {}]}>{(fields, { add, remove }) => <>
              {fields.map((f, i) => <div key={f.key} className="rxd-step">
                <Form.Item name={[f.name, 'dose_amount']} label={i ? undefined : 'Dose'} rules={need('Dose')}><InputNumber min={0} aria-label={`Dose, step ${i + 1}`} className="ss-full" /></Form.Item>
                <Form.Item name={[f.name, 'frequency']} label={i ? undefined : 'Frequency'} rules={need('Frequency')}><PicklistInput picklist="rx_frequency" /></Form.Item>
                <Form.Item name={[f.name, 'days']} label={i ? undefined : 'Days'} rules={need('Days')}><InputNumber min={1} max={365} aria-label={`Days, step ${i + 1}`} className="ss-full" /></Form.Item>
                <Button type="text" icon={<Icon name="close" />} aria-label={`Remove step ${i + 1}`} onClick={() => remove(f.name)} />
              </div>)}
              <Button onClick={() => add({})}>Add step</Button>
            </>}</Form.List>}
            <Form.Item name="as_needed" valuePropName="checked"><Checkbox>As needed</Checkbox></Form.Item>
            {Boolean(v.as_needed) && <Form.Item name="prn_reason" label="As needed for" rules={need('As needed for')}><Input maxLength={200} /></Form.Item>}
          </>}
          <Typography.Title level={5}>Quantity</Typography.Title>
          <div className="rxd-two">
            {number('quantity', 'Quantity')}<Form.Item name="quantity_unit" label="Quantity unit" rules={need('Quantity unit')}><PicklistInput picklist="med_unit" /></Form.Item>
            {number('days_supply', 'Days’ supply', 1, 365)}{!scheduleTwo && number('refills', 'Refills', 0, 12)}
            <Form.Item name="earliest_fill_on" label="Earliest fill date"><DateInput /></Form.Item>
          </div>
          {lasts !== null && Number(v.days_supply) > 0 && lasts !== Number(v.days_supply) && <Alert type="warning" showIcon className="ss-gap-bottom" title={`At this dose the quantity lasts ${count(lasts, 'day')}, not ${Number(v.days_supply)}.`} />}
          <Form.Item name="daw" valuePropName="checked"><Checkbox>Dispense as written</Checkbox></Form.Item>
          {scheduleTwo && !record && <Form.List name="more">{(fields, { add, remove }) => <>
            {fields.map((f, i) => <div key={f.key} className="rxd-step">
              <Form.Item name={[f.name, 'earliest_fill_on']} label={i ? undefined : 'Earliest fill date'} rules={need('Earliest fill date')}><DateInput /></Form.Item>
              <Form.Item name={[f.name, 'days_supply']} label={i ? undefined : 'Days’ supply'} rules={need('Days’ supply')}><InputNumber min={1} max={90} aria-label={`Days’ supply, prescription ${i + 2}`} className="ss-full" /></Form.Item>
              <Form.Item name={[f.name, 'quantity']} label={i ? undefined : 'Quantity'} rules={need('Quantity')}><InputNumber min={0} aria-label={`Quantity, prescription ${i + 2}`} className="ss-full" /></Form.Item>
              <Button type="text" icon={<Icon name="close" />} aria-label={`Remove prescription ${i + 2}`} onClick={() => remove(f.name)} />
            </div>)}
            {fields.length < 5 && <Button onClick={() => add({})}>Add a prescription for later</Button>}
          </>}</Form.List>}
          <Typography.Title level={5}>Pharmacy</Typography.Title>
          <Checkbox.Group aria-label="Show pharmacies that are" value={only} onChange={(x) => setOnly(x as string[])} options={[{ value: 'open_24_hours', label: 'Open 24 hours' }, { value: 'mail_order', label: 'Mail order' }, { value: 'specialty', label: 'Specialty' }]} />
          <Form.Item name="pharmacy_id" label="Pharmacy"><Select allowClear showSearch={searchBox(shown.length)} placeholder={shown.length > 7 ? 'Name, ZIP code, or phone' : 'Select'} notFoundContent="No pharmacies" options={[...(preferredIds.length ? [{ label: 'Preferred', options: shown.filter((p) => preferredIds.includes(p.id)).map((p) => ({ value: p.id, label: words(p) })) }] : []), { label: 'All pharmacies', options: shown.filter((p) => !preferredIds.includes(p.id)).map((p) => ({ value: p.id, label: words(p) })) }]} /></Form.Item>
          <Form.Item name="pharmacy_note" label="Note to the pharmacist"><Input.TextArea maxLength={500} autoSize={{ minRows: 2 }} /></Form.Item>
          <Form.Item name="site_id" label="Prescribing location" rules={v.controlled_schedule ? need('Prescribing location') : []}><Select allowClear options={d.sites.map((s) => ({ value: s.id, label: s.name }))} /></Form.Item>
          <Form.Item name="sensitive" valuePropName="checked"><Checkbox>Restricted</Checkbox></Form.Item>
        </Form>
      )}
    </Drawer>
  );
}
