// The appointment's billing fields and the agency's own fields, as the agency named them: a label, "required" and "hidden"
// set under Admin, Fields apply here too.
import { Form, Tag } from 'antd';
import { useMeta } from '../../lib/meta';
import type { FieldDef } from '../../lib/types';
import { FieldInput } from '../../platform/FieldInput';

export const BILLING_FIELDS = ['payer_id', 'payer_2_id', 'payer_3_id', 'service_code', 'place_of_service', 'referring_provider_id', 'billable', 'self_pay', 'copay'];

export function useEditorFields() {
  const { object, meta } = useMeta();
  const def = object('calendar_event');
  // Copay and self-pay mean nothing where the agency does not bill members.
  const bills = Boolean((meta.agency.settings as { billing?: { memberBilling?: { on?: boolean } } } | null)?.billing?.memberBilling?.on);
  const shown = new Set(def?.sections.flatMap((s) => s.fields) ?? []);
  // The order the agency set under Admin, Fields (SCHD-247); a field the layout does not name keeps its place at the end.
  const layout = def?.sections.flatMap((s) => s.fields) ?? [];
  const byLayout = (x: FieldDef, y: FieldDef) => (layout.indexOf(x.key) + 1 || layout.length + 1) - (layout.indexOf(y.key) + 1 || layout.length + 1);
  const billing = BILLING_FIELDS.map((k) => def?.fields.find((f) => f.key === k)).filter((f): f is FieldDef => Boolean(f) && shown.has(f!.key) && (bills || !['self_pay', 'copay'].includes(f!.key))).sort(byLayout);
  const custom = (def?.fields ?? []).filter((f) => f.custom && !f.readOnly && f.type !== 'autonumber').sort(byLayout);
  // Fields the editor draws in their own places still take the agency's label, "required" and "hidden".
  const field = (key: string) => def?.fields.find((f) => f.key === key);
  const hidden = (key: string) => shown.size > 0 && !shown.has(key);
  const named = (key: string, standard: string) => field(key)?.label ?? standard;
  const needed = (key: string) => Boolean(field(key)?.required) && !hidden(key);
  const names = ['authorization_id', 'description', 'appointment_type_id', 'location_type'].map(field).filter((f): f is FieldDef => Boolean(f) && !hidden(f!.key));
  return { billing, custom, named, hidden, needed, required: names };
}

export const missingField = (fields: FieldDef[], values: Record<string, unknown>) => fields.find((f) => f.required && f.type !== 'boolean' && (values[f.key] === undefined || values[f.key] === null || values[f.key] === '' || (Array.isArray(values[f.key]) && !(values[f.key] as unknown[]).length)));

export function EditorFields({ fields, values, labels, onChange }: { fields: FieldDef[]; values: Record<string, unknown>; labels?: Record<string, unknown>; onChange: (key: string, value: unknown) => void }) {
  return (
    <div className="cal-editor-fields">
      {fields.filter((f) => !f.visibleWhen || f.visibleWhen.in.includes(values[f.visibleWhen.field])).map((f) => (
        <Form.Item key={f.key} layout="vertical" label={<>{f.label}{f.required && <Tag variant="filled" className="cal-inline-tag">Required</Tag>}</>} htmlFor={`ev-${f.key}`} tooltip={f.help} className={f.type === 'textarea' ? 'cal-editor-field-wide' : undefined}>
          <FieldInput id={`ev-${f.key}`} field={f.key === 'referring_provider_id' ? { ...f, placeholder: 'Search contacts' } : f} value={values[f.key] ?? (f.key === 'billable' ? true : undefined)} initialLabel={typeof labels?.[f.key] === 'string' ? (labels[f.key] as string) : undefined} onChange={(v) => onChange(f.key, v)} />
        </Form.Item>
      ))}
    </div>
  );
}
