// The institutional (837I, UB-04) fields, one control each, used on a claim, a payer contract and the agency's claim settings.
// Follows the facility claim entry of the leading clearinghouse portals: the code with its form locator, looked up in the
// code table when the agency has loaded one, and typed when it has not.
import { AutoComplete, Button, Checkbox, Form, Input, InputNumber, Select } from 'antd';
import { Link } from 'react-router';
import { useState } from 'react';
import { DateInput, UserInput } from '../../platform/FieldInput';
import { Icon } from '../../ui/Icon';
import { useBilling } from './data';
import { paths } from './shared';

export interface DatedCode { code: string; date: string }
export interface Provider { user_id?: string | null; first_name?: string | null; last_name?: string | null; npi?: string | null; taxonomy?: string | null }
export interface FacilityValues {
  bill_type?: string | null; statement_from?: string | null; statement_to?: string | null; admission_date?: string | null; admission_hour?: string | null; admission_type?: string | null; point_of_origin?: string | null;
  discharge_hour?: string | null; discharge_status?: string | null; medical_record_number?: string | null; condition_codes?: string[]; occurrences?: DatedCode[]; occurrence_spans?: Array<{ code: string; from: string; to: string }>;
  values?: Array<{ code: string; amount: number }>; accident_state?: string | null; admitting_diagnosis?: string | null; visit_reasons?: string[]; external_causes?: string[]; present_on_admission?: Record<string, string>; drg?: string | null;
  principal_procedure?: DatedCode | null; other_procedures?: DatedCode[]; attending?: Provider | null; operating?: Provider | null; other_operating?: Provider | null; referring?: Provider | null; report_rendering?: boolean | null; revenue_code?: string | null;
}
type Control<T> = { value?: T; onChange?: (value: T) => void; id?: string; disabled?: boolean };

/** A code typed by hand, with matches from the code table in force under it. */
export function CodeInput({ set, value, onChange, id, disabled, max, label }: Control<string | null> & { set: string; max: number; label: string }) {
  const [q, setQ] = useState('');
  const found = useBilling<{ codes: Array<{ code: string; description: string }> }>(['code-sets', set, q, ''], `/code-sets/${set}/codes${q ? `?q=${encodeURIComponent(q)}` : ''}`, { keep: true, enabled: !disabled });
  return (
    <AutoComplete
      id={id} disabled={disabled} className="ss-full" value={value ?? ''} aria-label={label} popupMatchSelectWidth={false} allowClear
      onChange={(v: string | undefined) => { const text = (v ?? '').toUpperCase().slice(0, max); setQ(text); onChange?.(text || null); }}
      options={(found.data?.codes ?? []).slice(0, 40).map((c) => ({ value: c.code, label: <span><span className="bl-code">{c.code}</span> {c.description}</span> }))}
    />
  );
}

/** A code with its meaning from the code table in force; the code alone when the agency has no table for it. */
export function CodeWords({ set, code }: { set: string; code: string }) {
  const found = useBilling<{ codes: Array<{ code: string; description: string }> }>(['code-sets', set, code, ''], `/code-sets/${set}/codes?q=${encodeURIComponent(code)}`, { staleTime: 600_000 });
  const words = found.data?.codes.find((c) => c.code === code)?.description; return <><span className="bl-code">{code}</span>{words && ` ${words}`}</>;
}

const TABLES: Array<[string, keyof FacilityValues]> = [['admission_type', 'admission_type'], ['point_of_origin', 'point_of_origin'], ['discharge_status', 'discharge_status'], ['condition_code', 'condition_codes'], ['occurrence_code', 'occurrences'], ['occurrence_span_code', 'occurrence_spans'], ['value_code', 'values']];
/** Says once, for a whole claim, that code tables are missing, and leads to where they are loaded. */
export function MissingTables({ values }: { values: FacilityValues }) {
  const sets = useBilling<{ can_load: boolean; sets: Array<{ key: string; label: string; in_force: unknown }> }>(['code-sets'], '/code-sets', { staleTime: 600_000 }).data;
  const missing = TABLES.filter(([set, field]) => { const v = values[field]; return (Array.isArray(v) ? v.length > 0 : Boolean(v)) && sets?.sets.some((s) => s.key === set && !s.in_force); }).map(([set]) => sets!.sets.find((s) => s.key === set)!.label.replace(/ codes$/, '').toLowerCase());
  if (!missing.length) return null;
  return <p className="ss-quiet">Code descriptions appear after the agency loads the code tables: {missing.join(', ')}. {sets!.can_load ? <Link to={paths.setupAt('tables')}>Load code tables</Link> : 'An administrator loads them in Billing setup, under Code tables.'}</p>;
}

const HOURS = Array.from({ length: 24 }, (_, h) => { const v = String(h).padStart(2, '0'); return { value: v, label: `${v} (${h % 12 || 12} ${h < 12 ? 'AM' : 'PM'})` }; });
export const HourInput = ({ value, onChange, id, disabled }: Control<string | null>) => <Select id={id} disabled={disabled} allowClear showSearch value={value ?? undefined} onChange={(v) => onChange?.(v ?? null)} options={HOURS} />;

/** Several short codes, typed one after another. */
export const CodeTags = ({ value, onChange, id, disabled, placeholder }: Control<string[]> & { placeholder?: string }) => (
  <Select id={id} disabled={disabled} mode="tags" open={false} suffix={null} tokenSeparators={[' ', ',']} className="bl-mono" placeholder={placeholder} value={value ?? []} onChange={(v: string[]) => onChange?.(v.map((x) => x.trim().toUpperCase()).filter(Boolean))} />
);

/** A provider: someone on staff, or a person outside the agency by name and NPI. */
export function ProviderInput({ value, onChange, id, disabled }: Control<Provider | null>) {
  const [outside, setOutside] = useState(Boolean(value?.last_name));
  const other = outside || Boolean(value?.last_name);
  const set = (patch: Provider) => { const next = { first_name: value?.first_name ?? null, last_name: value?.last_name ?? null, npi: value?.npi ?? null, ...patch }; onChange?.(next.first_name || next.last_name || next.npi ? next : null); };
  return (
    <div className="bl-stack-tight l-grid l-g8">
      {other ? (
        <div className="bl-fac-provider">
          <Input aria-label="Last name" placeholder="Last name" disabled={disabled} id={id} value={value?.last_name ?? ''} onChange={(e) => set({ last_name: e.target.value || null })} />
          <Input aria-label="First name" placeholder="First name" disabled={disabled} value={value?.first_name ?? ''} onChange={(e) => set({ first_name: e.target.value || null })} />
          <Input aria-label="NPI" placeholder="NPI" maxLength={10} disabled={disabled} value={value?.npi ?? ''} onChange={(e) => set({ npi: e.target.value.replace(/\D/g, '') || null })} />
        </div>
      ) : <UserInput id={id} disabled={disabled} value={value?.user_id ?? undefined} onChange={(v) => onChange?.(typeof v === 'string' && v ? { user_id: v } : null)} />}
      {!disabled && <span><Button size="small" type="link" className="bl-link-flat" onClick={() => { setOutside(!other); onChange?.(null); }}>{other ? 'Choose from staff' : 'Provider outside the agency'}</Button></span>}
    </div>
  );
}
export const providerRule = { validator: async (_: unknown, v?: Provider | null) => { if (v && !v.user_id && !(v.last_name && /^\d{10}$/.test(v.npi ?? ''))) throw new Error('Enter a last name and a 10-digit NPI.'); } };

/** Rows of a code with its date, period or amount. The code and the rest are required together. */
export function CodeRows({ name, set, kind, label, add, max = 24 }: { name: string; set: string; kind: 'date' | 'span' | 'amount'; label: string; add: string; max?: number }) {
  const needed = (what: string) => [{ required: true, message: `${what} is required.` }];
  return (
    <Form.List name={name}>
      {(rows, { add: append, remove }) => (
        <div className="bl-stack-tight l-grid l-g8" role="group" aria-label={label}>
          {rows.map((row) => (
            <div key={row.key} className="bl-fac-row">
              <Form.Item name={[row.name, 'code']} label="Code" rules={needed('Code')}><CodeInput set={set} max={2} label={`${label}: code`} /></Form.Item>
              {kind === 'date' && <Form.Item name={[row.name, 'date']} label="Date" rules={needed('Date')}><DateInput /></Form.Item>}
              {kind === 'span' && <Form.Item name={[row.name, 'from']} label="From" rules={needed('From')}><DateInput /></Form.Item>}
              {kind === 'span' && <Form.Item name={[row.name, 'to']} label="Through" rules={needed('Through')}><DateInput /></Form.Item>}
              {kind === 'amount' && <Form.Item name={[row.name, 'amount']} label="Amount" rules={needed('Amount')}><InputNumber min={0} precision={2} className="ss-full" /></Form.Item>}
              <Button type="text" icon={<Icon name="close" />} aria-label={`Remove ${label.toLowerCase()} ${row.name + 1}`} onClick={() => remove(row.name)} />
            </div>
          ))}
          {rows.length < max && <span><Button size="small" icon={<Icon name="plus" />} onClick={() => append({})}>{add}</Button></span>}
        </div>
      )}
    </Form.List>
  );
}

export const fourDigits = (what: string) => ({ pattern: /^\d{4}$/, message: `${what} has 4 digits.` });
export const billTypeRule = { pattern: /^0\d{2}[0-9A-Z]$/, message: 'Enter 4 digits, starting with 0.' };

/** Standing values for new institutional claims: on the agency, and on a payer contract where they differ. */
export function FacilityDefaults({ value, onChange, disabled }: Control<FacilityValues | null>) {
  const v = value ?? {};
  const set = (key: keyof FacilityValues, next: unknown) => {
    const { [key]: _was, ...rest } = v;
    const empty = next === null || next === undefined || next === '' || next === false || (Array.isArray(next) && !next.length);
    const out = empty ? rest : { ...rest, [key]: next };
    onChange?.(Object.keys(out).length ? out : null);
  };
  const field = (key: keyof FacilityValues, label: string, control: React.ReactNode, help?: string) => <Form.Item key={key} layout="vertical" label={label} htmlFor={`fac-${key}`} extra={help}>{control}</Form.Item>;
  const code = (key: 'bill_type' | 'revenue_code' | 'admission_type' | 'point_of_origin' | 'discharge_status', set_: string, max: number, label: string) => <CodeInput id={`fac-${key}`} set={set_} max={max} label={label} disabled={disabled} value={v[key] ?? null} onChange={(n) => set(key, n)} />;
  return (
    <div className="bl-set-form-grid">
      {field('bill_type', 'Type of bill', code('bill_type', 'type_of_bill', 4, 'Type of bill'))}
      {field('revenue_code', 'Revenue code', code('revenue_code', 'revenue_code', 4, 'Revenue code'), 'Used when the charge, rate, and service code have none.')}
      {field('admission_type', 'Admission type', code('admission_type', 'admission_type', 1, 'Admission type'))}
      {field('point_of_origin', 'Point of origin', code('point_of_origin', 'point_of_origin', 1, 'Point of origin'))}
      {field('discharge_status', 'Patient discharge status', code('discharge_status', 'discharge_status', 2, 'Patient discharge status'))}
      {field('condition_codes', 'Condition codes', <CodeTags id="fac-condition_codes" disabled={disabled} value={v.condition_codes} onChange={(n) => set('condition_codes', n)} />)}
      {field('attending', 'Attending provider', <ProviderInput id="fac-attending" disabled={disabled} value={v.attending ?? null} onChange={(n) => set('attending', n)} />)}
      <Form.Item><Checkbox disabled={disabled} checked={Boolean(v.report_rendering)} onChange={(e) => set('report_rendering', e.target.checked)}>Report the rendering provider</Checkbox></Form.Item>
    </div>
  );
}
