// Writing a medication order, or a change to one. The directions are built from the parts of the order and shown before saving,
// as in PointClickCare order entry, so nobody types a schedule as free text.
import { DrugName } from '../../platform/DrugName';
import { useQuery } from '@tanstack/react-query';
import { App, Button, Checkbox, Drawer, Form, Input, InputNumber, Select, Skeleton, Space } from 'antd';
import { useDeferredValue, useState } from 'react';
import { api } from '../../lib/api';
import { agencyToday, ageFrom } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import type { RecordRow } from '../../lib/types';
import { DateInput, LookupInput, PicklistInput, TimeInput } from '../../platform/FieldInput';
import { Choose, searchBox } from '../../ui/Choose';
import { Icon } from '../../ui/Icon';
import { Notice } from '../../ui/Page';
import { RestrictedMatch } from '../security/RestrictedMatch';
import { problem } from './parts';
import { nameOf, type MedSettings, type Person } from './types';
import { AllergyLine, type Allergies } from './AllergyLine';

interface FormData { settings: MedSettings; allergies: Allergies | null; prescribers: Person[]; programs: Person[]; in_program: string[]; medications: RecordRow[] }
interface Warning { kind: string; text: string; match_id?: string }
const WEEK = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((label, value) => ({ label, value }));
const COPIED = ['program_id', 'name', 'strength', 'route', 'dose_amount', 'dose_unit', 'units_per_dose', 'stock_unit', 'instructions', 'indication', 'schedule', 'times', 'repeat', 'weekdays', 'every_days', 'month_day', 'prn_symptoms', 'prn_min_hours', 'prn_max_doses', 'prn_ability', 'prn_stop_when', 'method', 'med_class', 'controlled_schedule', 'two_person', 'check_before', 'hold_when', 'origin', 'prescriber_id', 'prescriber_name', 'prescriber_phone', 'authorization', 'authorization_on', 'authorization_expires', 'sensitive'];
const NUMBERS = ['dose_amount', 'units_per_dose', 'every_days', 'month_day', 'prn_min_hours', 'prn_max_doses'];
const MEASURED = ['mg', 'mcg'];
const need = (label: string) => [{ required: true, message: `${label} is required.` }];

export function MedOrderDrawer({ member, replaces, from, onClose, onSaved }: { member?: { id: string; name: string }; replaces?: RecordRow; /** A line of the medication list to start from. */ from?: string; onClose: () => void; onSaved: (r: RecordRow) => void }) {
  const { meta, option, picklist } = useMeta(); const { modal } = App.useApp(); const [form] = Form.useForm(); const [busy, setBusy] = useState(false); const [dirty, setDirty] = useState(false); const [failed, setFailed] = useState<string | null>(null); const [soon] = useState(() => new Date(Math.ceil(Date.now() / 300_000) * 300_000).toISOString());
  const v = (Form.useWatch([], form) ?? {}) as Record<string, unknown>; const memberId = (member?.id ?? v.member_id) as string | undefined;
  const q = useQuery({ queryKey: ['meds', 'form', memberId], queryFn: () => api<FormData>(`/api/meds/form${memberId ? `?member_id=${memberId}` : ''}`), placeholderData: (old) => old }); const who = useQuery({ queryKey: ['record', 'member', memberId], queryFn: () => api<{ record: RecordRow }>(`/api/o/member/${memberId}`), enabled: Boolean(memberId) });
  const age = ageFrom(who.data?.record?.date_of_birth); const minor = age !== null && age < 18; const s = q.data?.settings; const schedule = v.schedule as string; const repeat = v.repeat as string; const name = useDeferredValue(String(v.name ?? '').trim());
  const checks = useQuery({ queryKey: ['meds', 'check', memberId, name, replaces?.id, v.medication_id], queryFn: () => api<{ warnings: Warning[]; by_hand: string | null }>('/api/meds/check', { json: { member_id: memberId, name, replaces_id: replaces?.id ?? null, medication_id: (v.medication_id as string | undefined) ?? null } }), enabled: Boolean(memberId && name.length > 2) }); const warnings = checks.data?.warnings ?? [];
  const clean = (x: Record<string, unknown>) => ({ ...x, times: ((x.times as Array<string | null> | undefined) ?? []).filter(Boolean) });
  const parts = JSON.stringify(clean(Object.fromEntries(['route', 'dose_amount', 'dose_unit', 'units_per_dose', 'stock_unit', 'schedule', 'times', 'repeat', 'weekdays', 'every_days', 'month_day', 'start_at', 'end_at', 'prn_symptoms', 'prn_min_hours', 'prn_max_doses'].map((k) => [k, v[k] ?? undefined])))); const ready = Boolean(v.route && v.dose_amount && v.dose_unit && v.schedule && v.start_at);
  const preview = useQuery({ queryKey: ['meds', 'directions', parts], queryFn: () => api<{ text: string | null; problem: string | null }>('/api/meds/directions', { json: JSON.parse(parts) as unknown }), enabled: ready, placeholderData: (old) => old });
  const start = { schedule: 'scheduled', repeat: 'daily', times: [null], method: 'assisted', origin: q.data?.prescribers.length ? 'staff' : 'written', ordered_on: agencyToday(), start_at: soon };
  // The list's dose is typed text: it fills the dose only when it reads as a number and one of the units. How often is shown, never turned into times.
  const doseOf = (text: unknown) => { const found = /^\s*([\d.]+)\s*([a-z%]+?)s?\s*$/i.exec(String(text ?? '')); const unit = found && picklist('med_unit')?.options.find((o) => [o.label, o.value].some((x) => x.toLowerCase().replace(/s$/, '') === found[2]!.toLowerCase()))?.value; return found && unit ? { dose_amount: Number(found[1]), dose_unit: unit } : {}; };
  const taken = (m: FormData['medications'][number]) => ({ name: m.name, route: m.route, indication: m.indication, prescriber_name: m.prescriber, ...doseOf(m.dose), ...(m.as_needed ? { schedule: 'prn' } : {}) }); const listed = from ? q.data?.medications.find((x) => x.id === from) : undefined;
  const initial = replaces ? { ...start, ...Object.fromEntries(COPIED.map((k) => [k, NUMBERS.includes(k) && replaces[k] != null ? Number(replaces[k]) : replaces[k] ?? undefined])), medication_id: replaces.medication_id, ...(replaces.stock_unit ? {} : { units_per_dose: undefined }) } : { ...start, ...(listed ? { medication_id: listed.id, ...taken(listed) } : {}), program_id: q.data?.programs.find((p) => q.data!.in_program.includes(p.id))?.id ?? (q.data?.programs.length === 1 ? q.data.programs[0]!.id : undefined), prescriber_id: q.data?.prescribers.some((p) => p.id === meta.user.id) ? meta.user.id : q.data?.prescribers.length === 1 ? q.data.prescribers[0]!.id : undefined };
  const fill = (id: string | null) => { const m = q.data?.medications.find((x) => x.id === id); if (m) form.setFieldsValue(taken(m)); };
  const save = async (x: Record<string, unknown>) => {
    setBusy(true); setFailed(null);
    try { const r = await api<{ record: RecordRow }>('/api/meds/orders', { json: { ...clean(x), member_id: memberId, replaces_id: replaces?.id ?? null } }); onSaved(r.record); } catch (e) { setFailed(problem(e)); document.querySelector('.md-drawer .ant-drawer-body')?.scrollTo({ top: 0 }); } finally { setBusy(false); }
  };
  const close = () => (dirty ? modal.confirm({ title: 'Discard changes?', okText: 'Discard', okButtonProps: { danger: true }, cancelText: 'Keep editing', onOk: onClose }) : onClose()); const number = (key: string, label: string, required = true, suffix?: string) => <Form.Item name={key} label={label} rules={required ? need(label) : []}><InputNumber min={0} className="ss-full" suffix={suffix} /></Form.Item>;
  return (
    <Drawer open size={720} rootClassName="md-drawer" className="ss-form-drawer" title={replaces ? `Change order for ${nameOf(replaces)}` : 'New medication order'} onClose={close} footer={<div className="md-foot"><Button onClick={close}>Cancel</Button><Button type="primary" loading={busy} disabled={!q.data} onClick={() => form.submit()}>{v.origin === 'staff' ? 'Save for signature' : 'Save order'}</Button></div>}>
      {!q.data ? (q.error ? <Notice of={[{ tone: 'bad', title: problem(q.error, 'The order form could not be loaded.') }]} /> : <Skeleton active />) : (
        <Form form={form} layout="vertical" initialValues={initial} onValuesChange={() => setDirty(true)} onFinish={(x) => void save(x as Record<string, unknown>)} scrollToFirstError>
          <Notice of={[failed && { tone: 'bad', title: failed }]} />{replaces && <p className="md-quiet">The new order replaces {String(replaces.number)} when it is confirmed.</p>}
          <div className="md-two">
            {!member && !replaces && <Form.Item name="member_id" label="Member" rules={need('Member')}><LookupInput object="member" /></Form.Item>}
            <Form.Item name="program_id" label="Program" rules={need('Program')}><Select options={q.data.programs.map((p) => ({ value: p.id, label: p.name }))} /></Form.Item>
          </div>
          {memberId && q.data.allergies && <div className="md-line"><AllergyLine a={q.data.allergies} memberId={memberId} away />{checks.data?.by_hand && checks.data.by_hand !== q.data.allergies.by_hand && <div className="md-quiet">{checks.data.by_hand}</div>}</div>}
          <h3 className="md-part">Medication</h3>
          {!replaces && q.data.medications.length > 0 && <Form.Item name="medication_id" label="From the medication list"><Select allowClear showSearch={searchBox(q.data.medications.length)} onChange={fill} options={q.data.medications.map((m) => ({ value: m.id, label: [m.name, m.dose, m.frequency].filter(Boolean).join(', ') }))} /></Form.Item>}
          <div className="md-two">
            <Form.Item name="name" label="Medication" rules={need('Medication')}><DrugName kind="drug" disabled={Boolean(replaces)} /></Form.Item><Form.Item name="strength" label="Strength"><Input maxLength={60} placeholder="10 mg" /></Form.Item>
            <Form.Item label="Dose" required><Space.Compact className="ss-full"><Form.Item name="dose_amount" noStyle rules={need('Dose')}><InputNumber min={0} aria-label="Dose" /></Form.Item><Form.Item name="dose_unit" noStyle rules={need('Dose unit')}><PicklistInput picklist="med_unit" /></Form.Item></Space.Compact></Form.Item><Form.Item name="route" label="Route" rules={need('Route')}><PicklistInput picklist="med_route" /></Form.Item>
            {MEASURED.includes(String(v.dose_unit)) && <Form.Item label="One dose from the container" required extra="How many tablets, capsules or milliliters. It is taken off the count."><Space.Compact className="ss-full"><Form.Item name="units_per_dose" noStyle rules={need('One dose from the container')}><InputNumber min={0} aria-label="One dose from the container" /></Form.Item><Form.Item name="stock_unit" noStyle rules={need('Counted in')}><PicklistInput picklist="med_unit" /></Form.Item></Space.Compact></Form.Item>}
            <Form.Item name="indication" label="Reason for the medication" rules={need('Reason for the medication')}><Input maxLength={300} /></Form.Item><Form.Item name="med_class" label="Medication class"><PicklistInput picklist="med_class" /></Form.Item>
            <Form.Item name="controlled_schedule" label="Controlled substance"><PicklistInput picklist="med_schedule_class" /></Form.Item><Form.Item name="method" label="How it is given" rules={need('How it is given')}><PicklistInput picklist="med_method" /></Form.Item>
          </div>
          {checks.isError && <Notice of={[{ tone: 'bad', title: 'This medication could not be compared with the chart. Check the allergies and medications yourself.' }]} />}
          <p className="md-quiet">Allergies are compared by name and by common drug families. Interactions, conditions and dose range are not checked here.</p>
          {warnings.length > 0 && <><Notice of={warnings.map((w) => ({ tone: 'warn' as const, title: w.text, action: w.match_id ? <RestrictedMatch id={w.match_id} /> : undefined }))} /><Form.Item name="override_reason" label="Reason for continuing" rules={need('Reason for continuing')}><Input maxLength={500} /></Form.Item></>}
          <h3 className="md-part">Schedule</h3>
          <Form.Item name="schedule" rules={need('Schedule')}><Choose label="Schedule" options={[{ value: 'scheduled', label: 'Scheduled' }, { value: 'prn', label: 'As needed' }, { value: 'once', label: 'One time' }]} /></Form.Item>
          {schedule === 'scheduled' && <>
            <div className="md-two"><Form.Item name="repeat" required label="Repeats"><PicklistInput picklist="med_repeat" /></Form.Item>{repeat === 'interval' && number('every_days', 'Days between doses', true, 'days')}{repeat === 'monthly' && <Form.Item name="month_day" label="Day of the month" rules={need('Day of the month')}><InputNumber min={1} max={31} className="ss-full" /></Form.Item>}</div>
            {repeat === 'weekdays' && <Form.Item name="weekdays" label="Days" rules={need('Days')}><Checkbox.Group options={WEEK} /></Form.Item>}
            <Form.List name="times">{(rows, { add, remove }) => <Form.Item label="Times" required><div className="md-times l-flex l-wrap l-g8">{rows.map((r) => <span key={r.key}><Form.Item name={r.name} noStyle rules={need('Time')}><TimeInput /></Form.Item>{rows.length > 1 && <Button type="text" aria-label="Remove time" icon={<Icon name="close" />} onClick={() => remove(r.name)} />}</span>)}<Button icon={<Icon name="plus" />} onClick={() => add(null)}>Add time</Button></div></Form.Item>}</Form.List>
          </>}
          {schedule === 'prn' && <>
            <Form.Item name="prn_symptoms" label="Indicated symptoms" rules={need('Indicated symptoms')}><Input maxLength={500} /></Form.Item>
            <div className="md-two">{number('prn_min_hours', 'Hours between doses', true, 'hours')}{number('prn_max_doses', 'Maximum doses in 24 hours')}<Form.Item name="prn_ability" label="Member can request it" rules={s?.community_care ? need('Member can request it') : []}><PicklistInput picklist="med_ability" /></Form.Item><Form.Item name="prn_stop_when" label="When to stop and call the prescriber"><Input maxLength={500} /></Form.Item></div>
          </>}
          <div className="md-two"><Form.Item name="start_at" label={schedule === 'once' ? 'Administration times' : 'Start'} rules={need('Start')}><DateInput showTime /></Form.Item>{schedule !== 'once' && <Form.Item name="end_at" label="End"><DateInput showTime /></Form.Item>}</div>
          {(preview.data?.text || preview.data?.problem) && ready && <p className={preview.data.problem ? 'md-preview is-bad' : 'md-preview'} role="status">{preview.data.problem ?? preview.data.text}</p>}
          <Form.Item name="instructions" label="Special instructions"><Input maxLength={1000} placeholder="With food" /></Form.Item>
          <div className="md-two"><Form.Item name="check_before" label="Readings before the dose"><PicklistInput picklist="med_vital" multiple /></Form.Item><Form.Item name="hold_when" label="Hold the dose when"><Input maxLength={300} placeholder="Pulse below 60" /></Form.Item></div>
          <Form.Item name="two_person" valuePropName="checked"><Checkbox>A second person checks each dose</Checkbox></Form.Item>
          <h3 className="md-part">Prescriber</h3>
          <div className="md-two">
            <Form.Item name="origin" label="Order received" rules={need('Order received')}><PicklistInput picklist="med_origin" /></Form.Item><Form.Item name="ordered_on" label="Order date" rules={need('Order date')}><DateInput what="Order date" max="today" /></Form.Item>
            {v.origin === 'staff' ? <Form.Item name="prescriber_id" label="Prescriber" rules={need('Prescriber')}><Select options={q.data.prescribers.map((p) => ({ value: p.id, label: p.name }))} notFoundContent="No one’s role can sign orders" /></Form.Item> : <><Form.Item name="prescriber_name" label="Prescriber" rules={need('Prescriber')}><Input maxLength={160} /></Form.Item><Form.Item name="prescriber_phone" label="Prescriber phone"><Input maxLength={40} /></Form.Item></>}
          </div>
          {v.origin === 'phone' && <Form.Item name="read_back" valuePropName="checked" rules={[{ validator: (_, x) => (x ? Promise.resolve() : Promise.reject(new Error('Read the order back to the prescriber first.'))) }]}><Checkbox>I read the order back to the prescriber</Checkbox></Form.Item>}
          {v.med_class === 'psychotropic' && minor && <><h3 className="md-part">{option('med_class', 'psychotropic')?.label} medication for a minor</h3><div className="md-two"><Form.Item name="authorization" label="Authorization" rules={need('Authorization')}><PicklistInput picklist="med_authorization" /></Form.Item><Form.Item name="authorization_on" label="Authorization date" rules={need('Authorization date')}><DateInput what="Authorization date" max="today" /></Form.Item><Form.Item name="authorization_expires" label="Authorization expiration"><DateInput /></Form.Item></div></>}
          <Form.Item name="sensitive" valuePropName="checked"><Checkbox>Restricted</Checkbox></Form.Item>
        </Form>
      )}
    </Drawer>
  );
}
