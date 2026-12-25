// The fields of a record: the filled ones, by section, each changed where it stands (precedent: Salesforce inline edit). The form in Edit holds the same rules.
import { formatDateTime, youngerThan } from '../lib/format';
import { App, Button, Collapse, Descriptions, Tooltip, Typography } from 'antd';
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { ApiError } from '../lib/api';
import { SYSTEM_FIELDS, useMeta } from '../lib/meta';
import { usePreference } from '../lib/preference';
import { useSaveRecord } from '../lib/records';
import type { FieldDef, ObjectDef, RecordRow } from '../lib/types';
import { Icon } from '../ui/Icon';
import { inStage } from '../lib/pipeline';
import { CoveredValue } from './CoveredValue';
import { FieldInput } from './FieldInput';
import { FieldValue } from './FieldValue';
import { editableFields, isNeeded } from './RecordForm';

/** `kept`: a record that only the product's own steps make. There a plain No says nothing. */
export const isFilled = (record: RecordRow, f: FieldDef, kept = false) => { const v = kept && record[f.key] === false ? null : record[f.key]; return Boolean(record._masked?.includes(f.key)) || !(v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length)); };
/** The sections with the fields this person may see. A link the software made to a record their role cannot open is left out. */
export function sectionsOf(def: ObjectDef, record: RecordRow, can: (permission: string) => boolean) {
  const visible = (field: FieldDef) => !(field.readOnly && field.ref && !can(`${field.ref}.view`)) && (!field.visibleWhen || field.visibleWhen.in.includes(record[field.visibleWhen.field] ?? null) || (record[field.key] !== null && record[field.key] !== undefined)) && (!field.underAge || youngerThan(record[field.underAge.field], field.underAge.years));
  return def.sections.map((s) => ({ ...s, fields: s.fields.map((k) => def.fields.find((f) => f.key === k) ?? SYSTEM_FIELDS[k]).filter((f): f is FieldDef => Boolean(f) && visible(f!)) })).filter((s) => s.fields.length);
}
const isLong = (field: FieldDef) => field.type === 'textarea' || field.type === 'richtext' || field.type === 'json';

/** One value and its pencil. */
export function EditableValue({ def, field, record, onOwner }: { def: ObjectDef; field: FieldDef; record: RecordRow; onOwner: () => void }) {
  const [open, setOpen] = useState(false); const start = () => { if (field.key === 'owner_id') onOwner(); else setOpen(true); };
  if (open) return <FieldEditor def={def} field={field} record={record} onClose={() => setOpen(false)} />;
  return (
    <div className="rd-value" onDoubleClick={start}>
      <FieldValue field={field} record={record} />
      <button type="button" className="rd-pencil" aria-label={`Edit ${field.label}`} onClick={start}><Icon name="edit" size={16} /></button>
    </div>
  );
}

/** The input for one value, with Save and Cancel. A save that fails keeps what was typed, with the reason under it. */
export function FieldEditor({ def, field, record, onClose }: { def: ObjectDef; field: FieldDef; record: RecordRow; onClose: () => void }) {
  const { message } = App.useApp(); const { picklist } = useMeta(); const save = useSaveRecord(def.key); const [value, setValue] = useState<unknown>(record[field.key] ?? undefined); const [error, setError] = useState<string | null>(null);
  // What a change of this value has to name, such as its source, is asked right here.
  const along = def.fields.filter((f) => f.requiredWhen?.some((w) => w.changed && w.field === field.key)); const [said, setSaid] = useState<Record<string, unknown>>({});
  const parent = field.dependsOn && def.fields.find((f) => f.key === field.dependsOn!.field); const at = parent ? record[parent.key] : undefined;
  const stages = field.picklist && !parent ? inStage(picklist(field.picklist)?.options, record.stage) : null;
  const among = !parent ? (stages ? { among: stages } : {}) : at === undefined || at === null || at === '' ? { first: parent.label } : { among: field.dependsOn!.map[String(at)] ?? null };
  // The pencil is pressed to type: the cursor is in the field as soon as it opens.
  const box = useRef<HTMLDivElement>(null); useEffect(() => { box.current?.querySelector<HTMLElement>('input:not([type="hidden"]), textarea, [contenteditable="true"]')?.focus(); }, []);
  const apply = async () => {
    const next = value === undefined || value === '' ? null : value;
    if (isNeeded(field, record) && (next === null || (Array.isArray(next) && !next.length))) { setError(`${field.label} is required.`); return; }
    if (JSON.stringify(record[field.key] ?? null) === JSON.stringify(next)) { onClose(); return; }
    const lacks = along.find((f) => !String(said[f.key] ?? '').trim()); if (lacks) { setError(`${lacks.label} is required.`); return; }
    // A choice that goes with this one and no longer fits is taken out with it.
    const values: Record<string, unknown> = { [field.key]: next, ...said, _version: record.updated_at };
    for (const child of def.fields) if (child.dependsOn?.field === field.key && isFilled(record, child)) { const fits = next === null ? [] : child.dependsOn.map[String(next)]; const had = record[child.key]; if (!fits) continue; const left = Array.isArray(had) ? had.filter((v) => fits.includes(String(v))) : fits.includes(String(had)) ? had : null; if (JSON.stringify(left) !== JSON.stringify(had)) values[child.key] = left; }
    values._was = Object.fromEntries(Object.keys(values).filter((k) => k !== '_version').map((k) => [k, record[k] ?? null]));
    try {
      const saved = await save.mutateAsync({ id: record.id, values }); const pending = (saved as { _pending?: unknown })._pending;
      if (typeof pending === 'string') message.info(pending, 8); else message.success(`${field.label} saved`);
      onClose();
    } catch (e) {
      const own = e instanceof ApiError ? e.fields.find((f) => f.path === field.key)?.message.replace(/^[^:]+:\s*/, '') : undefined;
      setError((own ?? (e instanceof Error ? e.message : 'Could not save.')).replace(/^./, (c) => c.toUpperCase()));
    }
  };
  const keys = (e: KeyboardEvent) => {
    const el = e.target as HTMLElement; if (el.closest('.ant-picker, .ant-select, button')) return;
    if (e.key === 'Escape') { e.stopPropagation(); onClose(); }
    if (e.key === 'Enter' && el.tagName !== 'TEXTAREA') { e.preventDefault(); void apply(); }
  };
  return (
    <div ref={box} className="rd-edit" data-own-action onKeyDown={keys} role="group" aria-label={field.label}>
      <FieldInput id={`rd-${field.key}`} field={field} {...among} value={value as never} initialLabel={record._labels?.[field.key]} onChange={(v: unknown) => { setValue(v); setError(null); }} />
      {along.map((f) => <div key={f.key} className="rd-along"><label htmlFor={`rd-${f.key}`}>{f.label}</label><FieldInput id={`rd-${f.key}`} field={f} value={said[f.key] as never} onChange={(v: unknown) => { setSaid({ ...said, [f.key]: v }); setError(null); }} /></div>)}
      {error && <p className="rd-error" role="alert">{error}</p>}
      <div><Button size="small" type="primary" loading={save.isPending} onClick={() => void apply()}>Save</Button><Button size="small" disabled={save.isPending} onClick={onClose}>Cancel</Button></div>
    </div>
  );
}

/** `said`: fields the page's own head already states. */
/** When the record was made and last changed, by whom, and the ID that never changes (SCRM-012). */
function Stamps({ record }: { record: RecordRow }) {
  const by = (key: 'created_by' | 'updated_by') => (record._labels as Record<string, string> | undefined)?.[key];
  const line = (word: string, at: unknown, who: string | undefined) => (at ? `${word} ${formatDateTime(String(at))}${who ? ` by ${who}` : ''}` : null);
  return (
    <Typography.Paragraph type="secondary" className="ss-gap-top">
      {[line('Created', record.created_at, by('created_by')), line('Last changed', record.updated_at, by('updated_by'))].filter(Boolean).join('. ')}. Record ID <Typography.Text type="secondary" copyable>{record.id}</Typography.Text>
    </Typography.Paragraph>
  );
}

export function RecordDetails({ def, record, said = [], canEdit, onOwner }: { def: ObjectDef; record: RecordRow; said?: string[]; canEdit: boolean; onOwner: () => void }) {
  const { can } = useMeta(); const [all = false, setAll] = usePreference<boolean>('show_empty_fields');
  const left = sectionsOf(def, record, can).map((s) => ({ ...s, fields: s.fields.filter((f) => !said.includes(f.key)) }));
  const empty = left.reduce((n, s) => n + s.fields.filter((f) => !isFilled(record, f, def.kept)).length, 0);
  const sections = left.map((s) => (all && !def.kept ? s : { ...s, fields: s.fields.filter((f) => isFilled(record, f, def.kept)) })).filter((s) => s.fields.length);
  const may = canEdit ? editableFields(def, false) : new Map<string, FieldDef>();
  // The stage is moved on the line above, which asks for what the stage needs; a hidden value is only replaced in the form.
  const editable = (f: FieldDef) => may.has(f.key) && f.key !== def.stageField && !record._masked?.includes(f.key);
  const value = (field: FieldDef): ReactNode => (record._masked?.includes(field.key) && (field.kind || field.display === 'masked') ? <CoveredValue field={field} object={def.key} record={record} /> : editable(field) ? <EditableValue def={def} field={field} record={record} onOwner={onOwner} /> : <FieldValue field={field} record={record} />);
  return (
    <>
      <Collapse
        ghost className="ss-details" key={String(all)}
        defaultActiveKey={sections.filter((s, i) => all || !s.collapsed || i === 0).map((s) => s.key)}
        items={sections.map((section) => ({
          key: section.key,
          label: <Typography.Text strong>{section.label}</Typography.Text>,
          children: (
            <Descriptions
              size="small" layout="vertical" colon={false}
              column={{ xs: 1, sm: section.columns === 1 ? 1 : 2, lg: section.columns ?? 2, xl: section.columns ?? 2 }}
              items={section.fields.map((field) => ({
                key: field.key,
                label: field.help ? <Tooltip title={field.help}><span className="ss-help-label">{field.label}</span></Tooltip> : field.label,
                span: isLong(field) ? 'filled' : 1,
                children: value(field),
              }))}
            />
          ),
        }))}
      />
      {empty > 0 && !def.kept && <Button type="text" className="rd-empty" onClick={() => setAll(!all)}>{all ? 'Hide empty fields' : `Show ${empty} empty ${empty === 1 ? 'field' : 'fields'}`}</Button>}
      <Stamps record={record} />
    </>
  );
}
