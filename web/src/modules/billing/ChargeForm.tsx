// Entering a charge by hand and correcting one. The form starts with what the member's case, coverage and authorizations already say, offers the
// diagnosis codes on file with their source, and shows the units, the amount and a repeat before anything is saved.
import { numberProblem } from '../../ui/number';
import { useQuery } from '@tanstack/react-query';
import { App, Button, Checkbox, Drawer, Form, Input, InputNumber, Select, type FormInstance } from 'antd';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router';
import { agencyToday, formatDate, formatMoney } from '../../lib/format';
import { listRecords } from '../../lib/records';
import type { RecordRow } from '../../lib/types';
import { DateInput, LookupInput, PicklistInput, TimeInput, UserInput, DateSince } from '../../platform/FieldInput';
import { Choose, searchBox } from '../../ui/Choose';
import { Fold, Notice } from '../../ui/Page';
import { act } from '../cards/data';
import { cGet } from '../clinical/api';
import { FavoriteStar, lineWords, TemplatePicker, useFavorites, type ChargeTemplate } from './chargeTemplates';
import { billingPatch, billingPost, useBillingRefresh } from './data';
import { count, FormError, label, paths, placeError, ReasonField, required } from './shared';
import type { Charge } from './types';

export interface DiagnosisChoice { code: string; description: string; source: string; from_plan: boolean; to: string | null; social: boolean }
interface Defaults {
  /** The member is marked self-pay and the agency bills members. */ member_pays?: boolean;
  episode_id: string | null; program_id: string | null; payer_id: string | null; site_id: string | null; place_of_service: string | null; rendering_user_id: string | null; supervising_user_id: string | null; referring_provider: { id: string; name: string } | null; more_cases: boolean; diagnoses: DiagnosisChoice[];
  names: { episode: string | null; program: string | null; site: string | null };
  coverages: Array<{ id: string; payer_id: string; payer: string; rank: number | null; member_number: string | null }>; authorizations: Array<{ id: string; number: string; payer_id: string | null; payer: string | null; start_date: string | null; end_date: string | null; service_code: string | null; units_authorized: number | null; units_used: number | null }>;
}
interface Preview { code: 'known' | 'unknown_code' | 'unlisted_modifiers'; name: string | null; units: number | null; charge: number | null; priced: boolean; differs: string | null; duplicates: Array<{ id: string; number: string }>; scope?: string | null }

const MOD = /^[A-Za-z0-9]{2}$/; const DX = /^[A-TV-Za-tv-z][0-9][0-9A-Za-z](\.?[0-9A-Za-z]{1,4})?$/;
/** A procedure code, unless the charge has a revenue code alone (institutional billing). */
const codeRule = (form: FormInstance) => ({ validator: async (_: unknown, v?: string | null) => { if (v ? !/^[A-Za-z0-9]\d{3}[A-Za-z0-9]$/.test(v) : !form.getFieldValue('revenue_code')) throw new Error('Enter a 5-character code.'); } });
const revenueRule = { pattern: /^\d{4}$/, message: 'Enter 4 digits.' };
export const modifierRule = { validator: async (_: unknown, v: string[] = []) => { if (v.length > 4) throw new Error('Enter up to 4 modifiers.'); if (v.some((m) => !MOD.test(m))) throw new Error('A modifier has 2 letters or numbers.'); } };
export const diagnosisRule = { validator: async (_: unknown, v: string[] = []) => { if (v.length > 4) throw new Error('Enter up to 4 diagnosis codes.'); const bad = v.find((d) => !DX.test(d) && !/^•+$/.test(d)); if (bad) throw new Error(`${bad} is not an ICD-10-CM code.`); } };
export const upper = (v?: string[]) => (v ?? []).map((m) => m.trim().toUpperCase()).filter(Boolean);
export const ModifierInput = (p: { id?: string; value?: string[]; onChange?: (v: string[]) => void }) => <Select {...p} mode="tags" tokenSeparators={[' ', ',']} open={false} suffix={null} className="bl-mono" placeholder="U1 GQ" />;

/** Diagnosis codes in order (A to D). Offers the codes on file with where each was documented, the person's favorites, and the whole ICD-10-CM list by search. */
export function DiagnosisCodes({ id, value, onChange, choices }: { id?: string; value?: string[]; onChange?: (v: string[]) => void; choices: DiagnosisChoice[] }) {
  const [q, setQ] = useState(''); const favorites = useFavorites();
  const found = useQuery({ queryKey: ['clinical', 'icd10', q], enabled: q.trim().length >= 2, staleTime: 60_000, retry: false, queryFn: () => cGet<{ results: Array<{ code: string; description: string; billable: boolean }> }>(`/icd10?q=${encodeURIComponent(q.trim())}&limit=20`) });
  const has = (text: string) => !q.trim() || text.toLowerCase().includes(q.trim().toLowerCase()); const seen = new Set<string>(); const once = (code: string) => !seen.has(code) && Boolean(seen.add(code));
  const line = (code: string, words: string, note?: string) => ({ value: code, label: <span className="bl-dx"><b className="bl-code">{code}</b><span>{words}</span>{note && <small>{note}</small>}</span> });
  const groups = [
    { label: 'On file for the member', options: choices.filter((c) => has(`${c.code} ${c.description}`) && once(c.code)).map((c) => line(c.code, c.description, `${c.source}${c.from_plan ? ' (from the plan)' : ''}`)) },
    { label: 'Favorites', options: (favorites.data?.codes ?? []).filter((f) => f.kind === 'diagnosis' && has(`${f.code} ${f.label ?? ''}`) && once(f.code)).map((f) => line(f.code, f.label ?? '')) },
    { label: 'ICD-10-CM', options: (found.data?.results ?? []).filter((r) => r.billable && once(r.code)).map((r) => line(r.code, r.description)) },
  ].filter((g) => g.options.length);
  return <Select id={id} mode="tags" value={value} onChange={(v) => { onChange?.(v.map((x) => x.toUpperCase())); setQ(''); }} tokenSeparators={[' ', ',']} showSearch={{ filterOption: false, onSearch: setQ }} options={groups} placeholder="Code or description" tagRender={(t) => <span className="bl-dx-tag"><b>{String.fromCharCode(65 + Math.max(0, (value ?? []).indexOf(String(t.value))))}</b><span className="bl-code">{t.value}</span><button type="button" aria-label={`Remove ${t.value}`} onMouseDown={(e) => e.stopPropagation()} onClick={t.onClose}>×</button></span>} notFoundContent={q.trim().length < 2 ? 'Search by code or description' : found.isFetching ? 'Searching…' : 'No matching codes'} />;
}

// ----- Correct a charge -----
interface CorrectValues { service_date: string; service_to?: string | null; service_code?: string | null; revenue_code?: string | null; non_covered?: number | null; modifiers: string[]; units: number; minutes?: number | null; start_time?: string | null; end_time?: string | null; charge?: number | null; place_of_service?: string | null; diagnoses: string[]; supervising_user_id?: string | null; authorization_id?: string | null; line_note?: string | null; reason: string }
const four = (c: Charge, key: 'modifier' | 'diagnosis') => [1, 2, 3, 4].map((i) => (c as unknown as Record<string, string | null>)[`${key}_${i}`]).filter(Boolean) as string[];
/** A field of the charge, as the form names it. */
const formField = (f: string | null | undefined) => (f?.startsWith('modifier') ? 'modifiers' : f?.startsWith('diagnosis') ? 'diagnoses' : f ?? undefined);

/** Changes the coding of a charge that is not billed yet, or that is on a draft claim. The old values and the reason stay in its history. Returns the parts, so that it can stand in the charge panel or in one of its own. */
export function useCorrection(charge: Charge, field: string | null | undefined, onClose: () => void) {
  const [form] = Form.useForm<CorrectValues>(); const { message, modal } = App.useApp(); const refresh = useBillingRefresh(); const [busy, setBusy] = useState(false); const [error, setError] = useState<string | null>(null);
  const dx = useQuery({ queryKey: ['billing', 'charge-diagnoses', charge.id], queryFn: () => act<{ diagnoses: DiagnosisChoice[] }>('get_charge_diagnoses', { charge_id: charge.id }) });
  const first: Partial<CorrectValues> = {
    service_date: charge.service_date?.slice(0, 10), service_to: charge.service_to ?? null, service_code: charge.service_code, revenue_code: charge.revenue_code ?? null, non_covered: charge.non_covered ?? null, modifiers: four(charge, 'modifier'), units: Number(charge.units ?? 0), minutes: charge.minutes, start_time: charge.start_time ?? null, end_time: charge.end_time ?? null, charge: charge.charge,
    place_of_service: charge.place_of_service, diagnoses: four(charge, 'diagnosis'), supervising_user_id: charge.supervising_user_id ?? null, authorization_id: charge.authorization_id, line_note: charge.line_note ?? null,
  };
  const at = formField(field);
  useEffect(() => { if (!at) return undefined; const t = setTimeout(() => { form.scrollToField(at, { block: 'center' }); (form.getFieldInstance(at as never) as { focus?: () => void } | undefined)?.focus?.(); }, 200); return () => clearTimeout(t); }, [at, form]);
  // What the person typed, as against what stands in a box because the preview put it there: the form itself cannot tell the two apart.
  const [typed, setTyped] = useState<string[]>([]);
  const cancel = () => { if (form.isFieldsTouched()) modal.confirm({ title: 'Discard changes?', okText: 'Discard', cancelText: 'Keep editing', onOk: onClose }); else onClose(); };
  // What changed, as it is saved.
  const changes = (values: CorrectValues) => {
    const { reason: _reason, modifiers, diagnoses, ...rest } = values; const next: Record<string, unknown> = { ...rest, service_code: rest.service_code?.toUpperCase() || null, revenue_code: rest.revenue_code || null, line_note: rest.line_note?.trim() || null };
    [0, 1, 2, 3].forEach((i) => { next[`modifier_${i + 1}`] = upper(modifiers)[i] ?? null; next[`diagnosis_${i + 1}`] = upper(diagnoses)[i] ?? null; });
    const was = charge as unknown as Record<string, unknown>; const flat = (k: string, v: unknown) => { const s = v === null || v === undefined ? '' : String(v); return k.startsWith('service_date') || k === 'service_to' ? s.slice(0, 10) : k.endsWith('_time') ? s.slice(0, 5) : s; };
    return Object.fromEntries(Object.entries(next).filter(([k, v]) => flat(k, v) !== flat(k, was[k])));
  };
  // The units and amount that saving would give, shown before it is saved: the minutes, the code or the date change them.
  const w = Form.useWatch((v) => v, form) as CorrectValues | undefined;
  const COUNTS = ['service_date', 'service_code', 'revenue_code', 'modifier_1', 'modifier_2', 'modifier_3', 'modifier_4', 'units', 'minutes', 'charge'];
  const counted = w ? Object.fromEntries(Object.entries(changes({ ...first, ...w } as CorrectValues)).filter(([k]) => COUNTS.includes(k))) : {};
  // Only what a person typed is theirs; what stands there from the last answer is not sent back as typed.
  for (const k of ['units', 'charge']) if (!typed.includes(k)) delete counted[k];
  const [asked, setAsked] = useState(counted); const key = JSON.stringify(counted);
  useEffect(() => { const t = setTimeout(() => setAsked(JSON.parse(key) as typeof counted), 300); return () => clearTimeout(t); }, [key]);
  const after = useQuery({ queryKey: ['billing', 'correction-preview', charge.id, asked], enabled: Object.keys(asked).length > 0, retry: false, queryFn: () => act<{ units: number | null; charge: number | null; differs: string | null }>('preview_correction', { charge_id: charge.id, ...asked }) });
  const shown = Object.keys(counted).length ? after.data : undefined;
  useEffect(() => {
    for (const k of ['units', 'charge'] as const) if (!typed.includes(k)) form.setFieldValue(k, shown?.[k] ?? (k === 'units' ? first.units : first.charge));
  }, [shown?.units, shown?.charge]); // eslint-disable-line react-hooks/exhaustive-deps
  const save = async () => {
    if (!(await form.validateFields().catch(() => null))) return;
    const values = form.getFieldsValue(true) as CorrectValues; const { reason } = values; const patch = changes(values);
    // Units and amount that the person did not type are left to the server, which works them out as the preview did.
    for (const k of ['units', 'charge']) if (!typed.includes(k)) delete patch[k];
    if (!Object.keys(patch).length) { setError('Nothing was changed.'); return; }
    setBusy(true); setError(null);
    try { await billingPatch(`/charges/${charge.id}/correct`, { ...patch, reason: reason.trim() }); message.success('Correction saved'); refresh(); setBusy(false); onClose(); }
    catch (e) { setError(placeError(form as unknown as FormInstance, e)); setBusy(false); }
  };
  const body = (
    <Form form={form} layout="vertical" requiredMark="optional" initialValues={first} className="bl-form" onValuesChange={(v) => setTyped((was) => [...new Set([...was, ...Object.keys(v as object)])])}>
      <div className="bl-form-row">
        <Form.Item name="service_date" label="Date of service" rules={[{ required: true, message: 'Date of service is required.' }]}><DateInput what="Date of service" max="today" /></Form.Item>
        <Form.Item name="service_to" label="End date (if multiple days)"><DateSince since="service_date" what="End date (if multiple days)" /></Form.Item>
      </div>
      <div className="bl-form-row">
        <Form.Item name="service_code" required label="Procedure code" dependencies={['revenue_code']} rules={[codeRule(form as unknown as FormInstance)]}><Input maxLength={5} className="bl-mono" /></Form.Item>
        <Form.Item name="modifiers" label="Modifiers" rules={[modifierRule]}><ModifierInput /></Form.Item>
      </div>
      <Form.Item name="diagnoses" label="Diagnoses" rules={[diagnosisRule]}><DiagnosisCodes choices={dx.data?.diagnoses ?? []} /></Form.Item>
      <div className="bl-form-row is-four">
        <Form.Item name="start_time" label="Start"><TimeInput /></Form.Item><Form.Item name="end_time" label="End"><TimeInput /></Form.Item>
        <Form.Item name="minutes" label="Minutes"><InputNumber min={0} max={1440} className="ss-full" /></Form.Item><Form.Item name="units" label="Units" extra={shown?.differs} rules={[{ required: true, message: 'Units is required.' }]}><InputNumber min={0} max={999} className="ss-full" /></Form.Item>
      </div>
      <div className="bl-form-row">
        <Form.Item name="place_of_service" label="Place of service"><PicklistInput picklist="place_of_service" /></Form.Item>
        <Form.Item name="supervising_user_id" label="Supervising provider"><UserInput /></Form.Item>
        <Form.Item name="authorization_id" label="Authorization"><LookupInput object="authorization" initialLabel={label(charge, 'authorization_id', undefined)} filters={[{ field: 'member_id', op: 'eq', value: charge.member_id }]} /></Form.Item>
        <Form.Item name="charge" label="Charge amount"><InputNumber min={0} precision={2} prefix="$" className="ss-full" /></Form.Item>
        <Form.Item name="revenue_code" label="Revenue code" required={field === 'revenue_code'} rules={[revenueRule]}><Input maxLength={4} className="bl-mono" /></Form.Item>
        <Form.Item name="non_covered" label="Not covered"><InputNumber min={0} precision={2} prefix="$" className="ss-full" /></Form.Item>
      </div>
      <Form.Item name="line_note" label="Line note"><Input maxLength={80} /></Form.Item>
      <ReasonField label="Reason for the correction" />
    </Form>
  );
  const footer = <><FormError>{error}</FormError><div className="ss-drawer-footer"><Button onClick={cancel}>Cancel</Button><Button type="primary" loading={busy} onClick={() => void save()}>Save correction</Button></div></>;
  return { body, footer, cancel };
}
export function CorrectChargeDrawer({ charge, field = null, onClose }: { charge: Charge | null; /** The field to start at. */ field?: string | null; onClose: () => void }) { return charge ? <CorrectOne key={charge.id} charge={charge} field={field} onClose={onClose} /> : null; }
function CorrectOne({ charge, field, onClose }: { charge: Charge; field: string | null; onClose: () => void }) {
  const c = useCorrection(charge, field, onClose);
  return <Drawer open onClose={c.cancel} size={640} rootClassName="bl-phone-drawer" title={`Correct charge ${charge.number}`} footer={c.footer}>{c.body}</Drawer>;
}

// ----- Enter a charge by hand -----
interface NewValues {
  member_id?: string; service_date: string; service_to?: string | null; service_code?: string | null; revenue_code?: string | null; modifiers: string[]; units?: number | null; minutes?: number | null; start_time?: string | null; end_time?: string | null; diagnoses: string[];
  rendering_user_id?: string | null; supervising_user_id?: string | null; referring_provider_id?: string | null; place_of_service?: string | null; site_id?: string | null; coverage?: string | null; payer_id?: string | null; authorization_id?: string | null; program_id?: string | null; episode_id?: string | null;
  charge?: number | null; line_note?: string | null; claim_form?: string | null; telehealth?: boolean; is_outreach?: boolean; no_claim?: boolean;
}
interface CodeRow extends RecordRow { code?: string; modifiers?: string | null; description?: string | null }
const OTHER = 'other'; const MEMBER = 'member';
/** Kept for the next charge of the same visit when several are entered one after another. */
const PER_LINE: Partial<NewValues> = { service_code: undefined, revenue_code: undefined, modifiers: [], units: null, minutes: null, charge: null, start_time: null, end_time: null, line_note: null };

export interface NewChargeProps { open: boolean; onClose: () => void; memberId?: string | null; /** The appointment the charge is for, with what it already says. */ visit?: { event_id: string; values: Record<string, unknown> }; onCreated?: (charge: Charge) => void }
export function NewChargeDrawer(props: NewChargeProps) { return props.open ? <NewCharge {...props} /> : null; }
function NewCharge({ onClose, memberId, visit, onCreated }: NewChargeProps) {
  const [form] = Form.useForm<NewValues>(); const { message, modal } = App.useApp(); const refresh = useBillingRefresh(); const [busy, setBusy] = useState<'one' | 'more' | null>(null); const [error, setError] = useState<string | null>(null);
  const [template, setTemplate] = useState<ChargeTemplate | null>(null); const many = template && template.lines.length > 1 ? template : null; const favorites = useFavorites(); const [codeSearch, setCodeSearch] = useState('');
  const w = Form.useWatch((v) => v, form) as NewValues | undefined; const set = (v: Partial<NewValues>) => form.setFieldsValue(v as never);
  const member = w?.member_id ?? memberId ?? undefined; const day = w?.service_date;
  const defaults = useQuery({ queryKey: ['billing', 'charge-defaults', member, day], enabled: Boolean(member && day), queryFn: () => act<Defaults>('get_charge_defaults', { member_id: member, date: day }) }); const d = defaults.data;

  // Whether the number in Units was typed (or given by a template), as against put there from the preview.
  const [typedUnits, setTypedUnits] = useState(false);
  // What the member's case says is filled in where the person (or the appointment) has not said something else.
  const given = useRef(new Set(Object.keys(visit?.values ?? {})));
  useEffect(() => {
    if (!d) return; const free = (k: keyof NewValues) => !given.current.has(k) && !form.isFieldTouched(k); const next: Partial<NewValues> = {};
    const fill = <K extends keyof NewValues>(k: K, v: NewValues[K]) => { if (free(k)) next[k] = v; };
    fill('episode_id', d.episode_id); fill('program_id', d.program_id); fill('site_id', d.site_id); fill('place_of_service', d.place_of_service); fill('rendering_user_id', d.rendering_user_id); fill('supervising_user_id', d.supervising_user_id); fill('referring_provider_id', d.referring_provider?.id ?? null);
    const payer = (form.getFieldValue('payer_id') as string | null) ?? d.payer_id; if (free('coverage')) { const c = d.coverages.find((x) => x.payer_id === payer); next.coverage = c?.id ?? (d.member_pays ? MEMBER : payer ? OTHER : null); if (!c && !d.member_pays) next.payer_id = payer; }
    set(next); // eslint-disable-next-line react-hooks/exhaustive-deps -- runs when the answer for this member and date arrives
  }, [d]);
  const coverage = d?.coverages.find((c) => c.id === w?.coverage) ?? null; const payerId = coverage?.payer_id ?? w?.payer_id ?? null; const code = w?.service_code || w?.revenue_code || '';
  const auths = (d?.authorizations ?? []).filter((a) => !a.payer_id || !payerId || a.payer_id === payerId);
  useEffect(() => { if (form.isFieldTouched('authorization_id')) return; const fit = auths.filter((a) => !a.service_code || !code || a.service_code === code.toUpperCase()); set({ authorization_id: fit.length === 1 ? fit[0]!.id : null }); }, [auths.map((a) => a.id).join(), code]); // eslint-disable-line react-hooks/exhaustive-deps

  // The price waits while a number on the form is one the form does not take; the field says which.
  const fits = !numberProblem(w?.units ?? null, { min: 0, max: 999 }) && !numberProblem(w?.minutes ?? null, { min: 0, max: 1440 });
  // Units count as typed only when a person, a template or the appointment gave them. Otherwise they are the rule's, shown in the box and left to the server.
  const own = typedUnits || visit?.values.units !== undefined ? w?.units ?? null : null;
  // Everything that saving sends, so that the amount shown is the amount saved.
  const ask = member && day && code.length >= 4 && !many && fits ? { member_id: member, service_date: day, service_code: code, modifiers: upper(w?.modifiers).filter((m) => MOD.test(m)).slice(0, 4), units: own, minutes: w?.minutes ?? null, payer_id: payerId, program_id: w?.program_id ?? null, rendering_user_id: w?.rendering_user_id ?? null,
    coverage_id: coverage?.id ?? null, authorization_id: w?.authorization_id ?? null, episode_id: w?.episode_id ?? null, site_id: w?.site_id ?? null, place_of_service: w?.place_of_service ?? null, diagnoses: upper(w?.diagnoses).filter((x) => DX.test(x)).slice(0, 4), telehealth: Boolean(w?.telehealth), is_outreach: Boolean(w?.is_outreach), service_to: w?.service_to ?? null } : null;
  const [asked, setAsked] = useState(ask); const key = JSON.stringify(ask);
  useEffect(() => { const t = setTimeout(() => setAsked(JSON.parse(key) as typeof ask), 300); return () => clearTimeout(t); }, [key]);
  const preview = useQuery({ queryKey: ['billing', 'charge-preview', asked], enabled: Boolean(asked), retry: false, queryFn: () => act<Preview>('preview_charge', asked!) }); const p = ask ? preview.data : undefined;

  const ruled = p?.priced ? p.units : null;
  useEffect(() => { if (ruled !== null && !typedUnits && !given.current.has('units')) set({ units: ruled }); }, [ruled]); // eslint-disable-line react-hooks/exhaustive-deps

  // The code library by code or words, favorites first.
  const library = useQuery({ queryKey: ['records', 'service_code', 'pick', codeSearch], queryFn: () => listRecords('service_code', { q: codeSearch || undefined, pageSize: 30, sort: [{ field: 'code', dir: 'asc' }] }) });
  const codeOptions = useMemo(() => {
    const starred = (favorites.data?.codes ?? []).filter((f) => f.kind === 'service'); const q = codeSearch.trim().toLowerCase(); const seen = new Set<string>();
    const row = (c: string, mods: string, words: string, on: boolean) => { const value = `${c}|${mods}`; if (!c || seen.has(value)) return null; seen.add(value); return { value, label: <span className="bl-code-option l-mid l-flex l-g8 l-between"><span><b className="bl-code">{[c, mods].filter(Boolean).join(' ')}</b> {words}</span><FavoriteStar kind="service" code={c} modifiers={mods} label={words} on={on} /></span> }; };
    return [...starred.filter((f) => !q || `${f.code} ${f.modifiers} ${f.label ?? ''}`.toLowerCase().includes(q)).map((f) => row(f.code, f.modifiers, f.label ?? '', true)), ...((library.data?.records ?? []) as CodeRow[]).map((c) => row(String(c.code ?? ''), String(c.modifiers ?? '').trim(), String(c.name ?? c.description ?? ''), false))].filter((x) => x !== null);
  }, [library.data, favorites.data, codeSearch]);

  const pickTemplate = (t: ChargeTemplate | null) => { setTemplate(t); const l = t?.lines[0]; if (t?.program_id) set({ program_id: t.program_id }); if (t && l && t.lines.length === 1) { setTypedUnits(l.units !== null); set({ units: l.units }); } if (t && l && t.lines.length === 1) set({ service_code: l.service_code, modifiers: l.modifiers, ...(l.pointers?.length ? { diagnoses: l.pointers.map((p) => upper((form.getFieldValue('diagnoses') as string[] | undefined) ?? [])[p - 1]).filter((x): x is string => Boolean(x)) } : {}), ...(l.place_of_service ? { place_of_service: l.place_of_service } : {}), telehealth: l.telehealth }); };
  const cancel = () => { if (form.isFieldsTouched()) modal.confirm({ title: 'Discard this charge?', okText: 'Discard', cancelText: 'Keep editing', onOk: onClose }); else onClose(); };
  const save = async (more: boolean) => {
    if (!(await form.validateFields().catch(() => null))) return; const v = form.getFieldsValue(true) as NewValues; setBusy(more ? 'more' : 'one'); setError(null);
    try {
      if (many) {
        const r = await act<{ charges: Array<{ number: string; status: string }> }>('add_template_charges', { template_id: many.id, member_id: v.member_id, service_date: v.service_date, diagnoses: upper(v.diagnoses), rendering_user_id: v.rendering_user_id ?? null, minutes: v.minutes ?? null, payer_id: payerId, program_id: v.program_id ?? null, episode_id: v.episode_id ?? null, place_of_service: v.place_of_service ?? null });
        const held = r.charges.filter((c) => c.status === 'held').length; message.success(`${count(r.charges.length, 'charge')} saved${held ? `, ${held} on hold` : ''}`); refresh(); if (more) { setTemplate(null); setBusy(null); } else onClose(); return;
      }
      const { charge } = await billingPost<{ charge: Charge }>('/charges', {
        member_id: v.member_id, service_date: v.service_date, service_to: v.service_to || null, service_code: v.service_code?.toUpperCase() || null, revenue_code: v.revenue_code || null, modifiers: upper(v.modifiers), ...((typedUnits || given.current.has('units')) && v.units !== null && v.units !== undefined ? { units: v.units } : {}), minutes: v.minutes ?? null, start_time: v.start_time ?? null, end_time: v.end_time ?? null,
        payer_id: v.coverage === MEMBER ? null : payerId, coverage_id: coverage?.id ?? null, authorization_id: v.authorization_id ?? null, program_id: v.program_id ?? null, episode_id: v.episode_id ?? null, site_id: v.site_id ?? null, place_of_service: v.place_of_service ?? null, diagnoses: upper(v.diagnoses), rendering_user_id: v.rendering_user_id ?? null, supervising_user_id: v.supervising_user_id ?? null, referring_provider_id: v.referring_provider_id ?? null,
        line_note: v.line_note?.trim() || null, claim_form: v.claim_form || null, no_claim: Boolean(v.no_claim), ...(v.coverage === MEMBER ? { member_pays: true } : {}), ...(v.charge !== null && v.charge !== undefined ? { charge: v.charge } : {}), telehealth: Boolean(v.telehealth), is_outreach: Boolean(v.is_outreach), ...(visit ? { calendar_event_id: visit.event_id } : {}),
      });
      message.success(`Charge ${charge.number} saved${charge.status === 'held' ? ', on hold' : charge.status === 'ready' ? ', ready to bill' : ''}`); refresh(); onCreated?.(charge);
      if (more) { setTypedUnits(false); set(PER_LINE); form.setFields([...Object.keys(PER_LINE)].map((name) => ({ name: name as never, touched: false, errors: [] }))); setBusy(null); } else onClose();
    } catch (e) { setError(placeError(form as unknown as FormInstance, e)); setBusy(null); }
  };
  const codeNote = p?.code === 'unknown_code' ? 'This code is not in Service codes. Add it there first.' : p?.code === 'unlisted_modifiers' ? 'Service codes do not list this code with these modifiers.' : p?.name;

  return (
    <Drawer open onClose={cancel} size={640} rootClassName="bl-phone-drawer" title="Add charge" destroyOnHidden
      footer={<><FormError>{error}</FormError>{p && !many && p.units !== null && <p className="bl-form-sum"><span>{count(p.units, 'unit')}</span><b>{w?.charge !== null && w?.charge !== undefined ? formatMoney(w.charge) : p.charge === null ? 'No rate on file' : formatMoney(p.charge)}</b></p>}
        <div className="bl-dialog-foot"><span>{!visit && <Button data-saves loading={busy === 'more'} disabled={busy === 'one'} onClick={() => void save(true)}>Save and add another</Button>}</span><Button onClick={cancel}>Cancel</Button><Button type="primary" loading={busy === 'one'} disabled={busy === 'more'} onClick={() => void save(false)}>{many ? `Save ${count(many.lines.length, 'charge')}` : 'Save charge'}</Button></div></>}>
      <Notice of={[Boolean(p?.duplicates.length) && { tone: 'warn', title: 'The member has this service on this date already', why: 'A duplicate is held until someone approves it.', action: p!.duplicates.map((x) => <Link key={x.id} to={`${paths.charges}?charge=${x.id}`} target="_blank">{x.number}</Link>) }, p?.scope && { tone: 'warn', title: p.scope }, defaults.error && { tone: 'warn', title: 'The member’s case and coverage could not be read', why: 'Fill in the fields, or try again.', action: <Button size="small" onClick={() => void defaults.refetch()}>Try again</Button> }, d?.more_cases && !w?.episode_id && { tone: 'info', title: 'The member has more than one open case', why: 'Choose the case this service belongs to.' }]} />
      <Form form={form} layout="vertical" requiredMark="optional" className="bl-form" onValuesChange={(v) => { if ('units' in (v as object)) setTypedUnits(true); }} initialValues={{ member_id: memberId ?? undefined, service_date: agencyToday(), modifiers: [], diagnoses: [], ...visit?.values }}>
        <div className="bl-form-row">
          <Form.Item name="member_id" label="Member" rules={[{ required: true, message: 'Member is required.' }]}><LookupInput object="member" placeholder="Name or member number" /></Form.Item>
          <Form.Item name="service_date" label="Date of service" rules={[{ required: true, message: 'Date of service is required.' }]}><DateInput what="Date of service" max="today" /></Form.Item>
        </div>
        <h3>Service</h3>
        <TemplatePicker value={template?.id ?? null} onPick={pickTemplate} />
        {many ? <ul className="bl-plain-list bl-form-lines">{many.lines.map((l, i) => <li key={i}><b className="bl-code">{lineWords(l)}</b> {l.units === null ? 'Units from minutes' : count(l.units, 'unit')}</li>)}</ul> : (
          <>
            <Form.Item label="Find a code"><Select value={null} aria-label="Find a code" showSearch={{ filterOption: false, onSearch: setCodeSearch }} placeholder="Code or description" options={codeOptions} notFoundContent={library.isFetching ? 'Searching…' : 'No matching codes'} onChange={(v: string | null) => { const [c, mods] = String(v ?? '').split('|'); set({ service_code: c, modifiers: (mods ?? '').split(/\s+/).filter(Boolean) }); void form.validateFields(['service_code', 'modifiers']).catch(() => undefined); }} /></Form.Item>
            <div className="bl-form-row">
              <Form.Item name="service_code" required label="Procedure code" dependencies={['revenue_code']} rules={[codeRule(form as unknown as FormInstance)]} extra={codeNote}><Input maxLength={5} className="bl-mono" /></Form.Item>
              <Form.Item name="modifiers" label="Modifiers" rules={[modifierRule]}><ModifierInput /></Form.Item>
            </div>
          </>
        )}
        <Form.Item name="diagnoses" label="Diagnoses" rules={[diagnosisRule]}><DiagnosisCodes choices={d?.diagnoses ?? []} /></Form.Item>
        <div className="bl-form-row is-four">
          <Form.Item name="start_time" label="Start"><TimeInput /></Form.Item><Form.Item name="end_time" label="End"><TimeInput /></Form.Item>
          <Form.Item name="minutes" label="Minutes"><InputNumber min={0} max={1440} className="ss-full" /></Form.Item>{!many && <Form.Item name="units" label="Units" extra={p?.differs}><InputNumber min={0} max={999} className="ss-full" placeholder={p?.units != null ? String(p.units) : undefined} /></Form.Item>}
        </div>
        <div className="bl-form-row">
          <Form.Item name="place_of_service" label="Place of service"><PicklistInput picklist="place_of_service" /></Form.Item>
          <div className="bl-form-ticks"><Form.Item name="telehealth" valuePropName="checked" noStyle><Checkbox>Telehealth</Checkbox></Form.Item><Form.Item name="is_outreach" valuePropName="checked" noStyle><Checkbox>Outreach attempt</Checkbox></Form.Item></div>
        </div>
        <h3>Provider</h3>
        <div className="bl-form-row">
          <Form.Item name="rendering_user_id" label="Rendering provider"><UserInput /></Form.Item>
          <Form.Item name="supervising_user_id" label="Supervising provider"><UserInput /></Form.Item>
          <Form.Item name="referring_provider_id" label="Referring provider"><LookupInput object="contact" initialLabel={d?.referring_provider?.name} /></Form.Item>
        </div>
        <h3>Payer</h3>
        <Form.Item name="coverage" label="Coverage" extra={member && d && !d.coverages.length ? 'No active coverage on this date.' : undefined}>
          <Choose placeholder={member ? 'Select' : 'Choose the member first'} disabled={!member} options={[...(d?.coverages ?? []).map((c) => ({ value: c.id, label: c.payer, note: [['', 'Primary', 'Secondary', 'Tertiary'][c.rank ?? 1], c.member_number].filter(Boolean).join(', ') })), ...(d?.member_pays ? [{ value: MEMBER, label: 'The member pays', note: 'Self-pay, no claim' }] : []), { value: OTHER, label: 'Another payer', note: 'Without coverage on file' }]} />
        </Form.Item>
        {w?.coverage === OTHER && <Form.Item name="payer_id" label="Payer" rules={[required('Payer')]}><LookupInput object="payer" /></Form.Item>}
        <Form.Item name="authorization_id" label="Authorization"><Select allowClear placeholder={auths.length ? 'Select' : 'None covers this date'} disabled={!auths.length} showSearch={searchBox(auths.length)} options={auths.map((a) => ({ value: a.id, label: `${a.number}${a.units_authorized ? `, ${a.units_used ?? 0} of ${a.units_authorized} units used` : ''}${a.end_date ? `, to ${formatDate(a.end_date)}` : ''}` }))} /></Form.Item>
        <div className="bl-form-row">
          <Form.Item name="program_id" label="Program"><LookupInput object="program" initialLabel={d?.names.program ?? undefined} /></Form.Item>
          <Form.Item name="episode_id" label="Case"><LookupInput object="episode" initialLabel={d?.names.episode ?? undefined} filters={member ? [{ field: 'member_id', op: 'eq', value: member }] : undefined} placeholder="Search cases" /></Form.Item>
        </div>
        {!many && <Fold title="More" summary="Last day, site, amount, line note, claim type, revenue code">
          <div className="bl-form-row">
            <Form.Item name="service_to" label="End date (if multiple days)"><DateSince since="service_date" what="End date (if multiple days)" /></Form.Item><Form.Item name="site_id" label="Site"><LookupInput object="site" initialLabel={d?.names.site ?? undefined} /></Form.Item>
            <Form.Item name="charge" label="Charge amount"><InputNumber min={0} precision={2} prefix="$" className="ss-full" placeholder="From the contract" /></Form.Item><Form.Item name="revenue_code" label="Revenue code" rules={[revenueRule]}><Input maxLength={4} className="bl-mono" /></Form.Item>
          </div>
          <Form.Item name="claim_form" required label="Claim type"><Choose options={[{ value: '837p', label: 'Professional' }, { value: '837i', label: 'Institutional' }]} /></Form.Item>
          <Form.Item name="line_note" label="Line note"><Input maxLength={80} /></Form.Item>
          <Form.Item name="no_claim" valuePropName="checked"><Checkbox>Record only (no claim)</Checkbox></Form.Item>
        </Fold>}
      </Form>
    </Drawer>
  );
}
