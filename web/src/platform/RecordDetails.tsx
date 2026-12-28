// The fields of a record: the filled ones, by section, each changed where it stands (precedent: Salesforce inline edit). The form in Edit holds the same rules.
import { useSize } from '../ui/size';
import { formatDateTime, youngerThan } from '../lib/format';
import { App, Button, Collapse, Descriptions, Input, Tooltip, Typography } from 'antd';
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { ApiError } from '../lib/api';
import { SYSTEM_FIELDS, useMeta } from '../lib/meta';
import { usePreference } from '../lib/preference';
import { useSaveRecord } from '../lib/records';
import type { FieldDef, ObjectDef, RecordRow } from '../lib/types';
import { REACH, REACH_FIRST } from '../lib/member-reach';
import { Icon } from '../ui/Icon';
import { Said } from '../ui/ListBar';
import { Panel } from '../ui/Page';
import { inStage } from '../lib/pipeline';
import '../styles/member-papers.css';
import { CoveredValue } from './CoveredValue';
import { FieldInput } from './FieldInput';
import { FieldValue } from './FieldValue';
import { useInPlace } from './Places';
import { editableFields, isNeeded } from './RecordForm';

/** `kept`: a record that only the product's own steps make. There a plain No says nothing. */
export const isFilled = (record: RecordRow, f: FieldDef, kept = false) => { const v = kept && record[f.key] === false ? null : record[f.key]; return Boolean(record._masked?.includes(f.key)) || !(v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length)); };
/** The sections with the fields this person may see. A link the software made to a record their role cannot open is left out. */
export function sectionsOf(def: ObjectDef, record: RecordRow, can: (permission: string) => boolean) {
  const visible = (field: FieldDef) => !(field.readOnly && field.ref && !can(`${field.ref}.view`)) && (!field.visibleWhen || field.visibleWhen.in.includes(record[field.visibleWhen.field] ?? null) || (record[field.key] !== null && record[field.key] !== undefined)) && (!field.underAge || youngerThan(record[field.underAge.field], field.underAge.years));
  return def.sections.map((s) => ({ ...s, fields: s.fields.map((k) => def.fields.find((f) => f.key === k) ?? SYSTEM_FIELDS[k]).filter((f): f is FieldDef => Boolean(f) && visible(f!)) })).filter((s) => s.fields.length);
}
const isLong = (field: FieldDef) => field.type === 'textarea' || field.type === 'richtext' || field.type === 'json';

/** One value and its pencil. `press`: a press on the value opens it on every screen, and an empty one is the word "Add". */
export function EditableValue({ def, field, record, onOwner, press }: { def: ObjectDef; field: FieldDef; record: RecordRow; onOwner: () => void; press?: boolean }) {
  // On a phone there is no pencil: a tap on the value opens it, and a number or address in it keeps its own tap.
  const phone = useSize() === 'phone' || Boolean(press);
  const [open, setOpen] = useState(false); const start = () => { if (field.key === 'owner_id') onOwner(); else setOpen(true); };
  if (open) return <FieldEditor def={def} field={field} record={record} onClose={() => setOpen(false)} />;
  if (press && !isFilled(record, field)) return <Button type="link" size="small" className="rd-add" aria-label={`Add ${field.label.toLowerCase()}`} onClick={start}>Add</Button>;
  return (
    <div className="rd-value" onDoubleClick={start} onClick={phone ? (e) => { if (!(e.target as HTMLElement).closest('a, button')) start(); } : undefined}>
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

const WRITTEN = ['street', 'unit', 'city', 'state', 'zip'];
/** `said`: fields the page's own head already states. */
/** When the record was made and last changed, by whom, and the ID that never changes (SCRM-012). */
export function Stamps({ record }: { record: RecordRow }) {
  const by = (key: 'created_by' | 'updated_by') => (record._labels as Record<string, string> | undefined)?.[key];
  const line = (word: string, at: unknown, who: string | undefined) => (at ? `${word} ${formatDateTime(String(at))}${who ? ` by ${who}` : ''}` : null);
  return (
    <Typography.Paragraph type="secondary" className="ss-gap-top">
      {[line('Created', record.created_at, by('created_by')), line('Last changed', record.updated_at, by('updated_by'))].filter(Boolean).join('. ')}. Record ID <Typography.Text type="secondary" copyable>{record.id}</Typography.Text>
    </Typography.Paragraph>
  );
}

export interface FieldGroup { key: string; label: ReactNode; fields: FieldDef[]; /** What stands behind the title, such as a button that shows a hidden address. */ extra?: ReactNode }
/** Groups of fields inside a card: the name over the value, and a press on the value changes it. `always` stand also when they are empty, with "Add". */
export function FieldGroups({ def, record, groups, canEdit, onOwner, always = [], every }: { def: ObjectDef; record: RecordRow; groups: FieldGroup[]; canEdit: boolean; onOwner: () => void; always?: string[]; /** The empty ones too. */ every?: boolean }) {
  const may = canEdit ? editableFields(def, false) : new Map<string, FieldDef>(); const editable = (f: FieldDef) => may.has(f.key) && f.key !== def.stageField && !record._masked?.includes(f.key);
  const shown = groups.map((g) => ({ ...g, fields: g.fields.filter((f) => isFilled(record, f, def.kept) || every || (always.includes(f.key) && editable(f))) })).filter((g) => g.fields.length || g.extra);
  return (
    <div className="rd-groups">
      {shown.map((g) => (
        <section key={g.key} aria-label={typeof g.label === 'string' ? g.label : undefined}>
          {(g.label || g.extra) && <header>{g.label && <h3>{g.label}</h3>}{g.extra}</header>}
          <dl>{g.fields.map((f) => (
            <div key={f.key} className={isLong(f) ? 'is-wide' : undefined}>
              <dt>{f.help ? <Said words={f.help}>{f.label}</Said> : f.label}</dt>
              <dd>{record._masked?.includes(f.key) && (f.kind || f.display === 'masked') ? <CoveredValue field={f} object={def.key} record={record} /> : editable(f) ? <EditableValue def={def} field={f} record={record} onOwner={onOwner} press /> : <FieldValue field={f} record={record} />}</dd>
            </div>
          ))}</dl>
        </section>
      ))}
    </div>
  );
}

/** All fields of a record that stands on one of its places (platform/Places.tsx), as one card: the filled ones by group, and the empty ones behind "Add more details", with a search, because there are many. */
function PlacedDetails({ def, record, said, offered, canEdit, onOwner }: { def: ObjectDef; record: RecordRow; said: string[]; /** Empty ones that another card of the place offers to fill in. */ offered: string[]; canEdit: boolean; onOwner: () => void }) {
  const { can } = useMeta(); const [more, setMore] = useState(false); const [q, setQ] = useState(''); const want = q.trim().toLowerCase();
  const all: FieldGroup[] = sectionsOf(def, record, can).map((s) => ({ key: s.key, label: s.label, fields: s.fields })); const groups = all.map((g) => ({ ...g, fields: g.fields.filter((f) => !said.includes(f.key)) }));
  const may = canEdit ? editableFields(def, false) : new Map<string, FieldDef>(); const empty = all.map((g) => ({ ...g, fields: g.fields.filter((f) => !isFilled(record, f, def.kept) && may.has(f.key) && !offered.includes(f.key)) })).filter((g) => g.fields.length);
  const found = want ? empty.map((g) => ({ ...g, fields: g.fields.filter((f) => `${f.label} ${String(g.label)}`.toLowerCase().includes(want)) })).filter((g) => g.fields.length) : empty; const n = empty.reduce((t, g) => t + g.fields.length, 0);
  return (
    <div className="plc-stack">
      <Panel title="All other details">
        <FieldGroups def={def} record={record} groups={groups} canEdit={canEdit} onOwner={onOwner} />
        <Stamps record={record} />
      </Panel>
      {n > 0 && !def.kept && (
        <Panel title="Add more details" extra={<Button type="link" aria-expanded={more} onClick={() => setMore(!more)}>{more ? 'Hide' : `Show ${n} empty ${n === 1 ? 'field' : 'fields'}`}</Button>}>
          {more && <>{n > 7 && <Input prefix={<Icon name="search" size={16} />} allowClear placeholder="Find a detail" aria-label="Find a detail" value={q} onChange={(e) => setQ(e.target.value)} />}{found.length ? <FieldGroups def={def} record={record} groups={found} canEdit={canEdit} onOwner={onOwner} every /> : <p role="status">Nothing by that name. Try another word.</p>}</>}
        </Panel>
      )}
    </div>
  );
}

/** `beside`: the narrow column of a record page, where the label stands beside its value and when the record was made is under the page's menu. */
export function RecordDetails(props: { def: ObjectDef; record: RecordRow; said?: string[]; canEdit: boolean; onOwner: () => void; beside?: boolean }) {
  // On a place of a person: cards, and without what the first card of that place says already (modules/members/Reach.tsx).
  const placed = useInPlace(); if (placed && !props.beside) return <PlacedDetails def={props.def} record={props.record} said={[...(props.said ?? []), ...(props.def.key === 'member' ? REACH : [])]} offered={props.def.key === 'member' ? REACH_FIRST : []} canEdit={props.canEdit} onOwner={props.onOwner} />;
  return <Details {...props} />;
}
function Details({ def, record, said = [], canEdit, onOwner, beside }: { def: ObjectDef; record: RecordRow; said?: string[]; canEdit: boolean; onOwner: () => void; beside?: boolean }) {
  const { can } = useMeta(); const [all = false, setAll] = usePreference<boolean>('show_empty_fields');
  const given = sectionsOf(def, record, can).map((s) => ({ ...s, fields: s.fields.filter((f) => !said.includes(f.key)) }));
  // In the narrow column, how to reach it comes first: address, phone, email, website. The other facts follow in their groups; a group named like the record itself needs no title.
  // Only a record that has a street, a city or a ZIP code has an address: a field named unit is elsewhere the unit of a result.
  const placed = def.fields.some((f) => ['street', 'city', 'zip'].includes(f.key));
  const reach = (f: FieldDef) => ['phone', 'email', 'url'].includes(f.type) || (placed && (WRITTEN.includes(f.key) || f.key === 'county'));
  const place = (f: FieldDef) => (WRITTEN.includes(f.key) ? 0 : f.key === 'county' ? 1 : 2);
  const left = beside ? [{ key: 'reach', label: 'Contact', columns: 1, fields: given.flatMap((s) => s.fields.filter(reach)).sort((a, b) => place(a) - place(b)) }, ...given.map((s) => ({ ...s, label: s.label === def.label ? '' : s.label, fields: s.fields.filter((f) => !reach(f)) }))] as typeof given : given;
  const empty = left.reduce((n, s) => n + s.fields.filter((f) => !isFilled(record, f, def.kept)).length, 0);
  const sections = left.map((s) => (all && !def.kept ? s : { ...s, fields: s.fields.filter((f) => isFilled(record, f, def.kept)) })).filter((s) => s.fields.length);
  const may = canEdit ? editableFields(def, false) : new Map<string, FieldDef>();
  // The stage is moved on the line above, which asks for what the stage needs; a hidden value is only replaced in the form.
  const editable = (f: FieldDef) => may.has(f.key) && f.key !== def.stageField && !record._masked?.includes(f.key);
  const value = (field: FieldDef): ReactNode => (record._masked?.includes(field.key) && (field.kind || field.display === 'masked') ? <CoveredValue field={field} object={def.key} record={record} /> : editable(field) ? <EditableValue def={def} field={field} record={record} onOwner={onOwner} /> : <FieldValue field={field} record={record} />);
  // In the narrow column an address stands as a person writes it: one line, not five facts. Each part is changed in the form.
  const part = (end: string) => left.flatMap((x) => x.fields).find((f) => f.key === end && isFilled(record, f));
  const parts = beside && !all && placed ? WRITTEN.map(part) : [];
  // A result and its unit are read together: "96 mg/dL".
  const unitOf = beside && !all && !placed && isFilled(record, def.fields.find((f) => f.key === 'result' || f.key === 'value') ?? ({ key: '' } as FieldDef)) ? def.fields.find((f) => f.key === 'unit' && isFilled(record, f)) : undefined;
  const written = new Set(parts.filter((f): f is FieldDef => Boolean(f)).map((f) => f.key));
  const say = (f?: FieldDef) => (f ? String(record[f.key] ?? '') : '');
  // A line of the address breaks after a comma, never inside "CA 93454".
  const address = [[say(parts[0]), say(parts[1])].filter(Boolean).join(' '), say(parts[2]), [say(parts[3]), say(parts[4])].filter(Boolean).join(' ')].filter(Boolean).map((x) => x.replace(/ /g, '\u00a0')).join(', ');
  return (
    <>
      <Collapse
        ghost className={beside ? 'ss-details rd-beside' : 'ss-details'} key={String(all)}
        defaultActiveKey={sections.filter((s, i) => all || !s.collapsed || i === 0).map((s) => s.key)}
        items={sections.map((section) => ({
          key: section.key,
          label: <Typography.Text strong>{section.label}</Typography.Text>, className: section.label ? undefined : 'rd-untitled',
          children: (
            <Descriptions
              size="small" layout={beside ? 'horizontal' : 'vertical'} colon={false}
              column={beside ? 1 : { xs: 1, sm: section.columns === 1 ? 1 : 2, lg: section.columns ?? 2, xl: section.columns ?? 2 }}
              items={[
                ...section.fields.filter((f) => (!written.has(f.key) || f.key === [...written][0]) && f.key !== unitOf?.key).map((field) => (written.has(field.key) ? { key: 'address', label: 'Address', span: 1, children: address } : {
                  key: field.key,
                  label: field.help ? <Tooltip title={field.help}><span className="ss-help-label">{field.label}</span></Tooltip> : field.label,
                  span: isLong(field) ? 'filled' as const : 1, className: beside && isLong(field) ? (field.label === section.label ? 'rd-under rd-same' : 'rd-under') : undefined,
                  children: unitOf && (field.key === 'result' || field.key === 'value') ? <span className="rd-pair">{value(field)}<span>{String(record[unitOf.key])}</span></span> : value(field),
                })),
              ]}
            />
          ),
        }))}
      />
      {empty > 0 && !def.kept && <Button type="text" className="rd-empty" onClick={() => setAll(!all)}>{all ? 'Hide empty fields' : `Show ${empty} empty ${empty === 1 ? 'field' : 'fields'}`}</Button>}
      {!beside && <Stamps record={record} />}
    </>
  );
}
