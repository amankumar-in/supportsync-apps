// Small pieces of the report builder: the list that is put in order by dragging or from its menu, the field picker with descriptions, and the rows of filters.
// Precedent: the outline panel of Salesforce Lightning report builder.
import { Button, Dropdown, Input, Select, Space } from 'antd';
import { useMemo, useState, type ReactNode } from 'react';
import type { FieldDef, Filter } from '../../../lib/types';
import { filterIsComplete, opKind, OPS, ValueInput } from '../../../platform/FilterBuilder';
import { Choose } from '../../../ui/Choose';
import { Icon } from '../../../ui/Icon';
import type { ReportDefinition, ReportFilter } from '../api';
import { fieldChoices, KIND_WORDS, pathInfo, type FieldChoice, type ValueKind } from '../fields';
import type { ReportObjects } from './objects';

export const without = <T,>(list: T[], index: number) => list.filter((_, i) => i !== index);
export const replaced = <T,>(list: T[], index: number, patch: Partial<T>) => list.map((item, i) => (i === index ? { ...item, ...patch } : item));
const moved = <T,>(list: T[], from: number, to: number) => { const next = [...list]; const [item] = next.splice(from, 1); next.splice(to, 0, item!); return next; };

export interface Entry { key: string; name: ReactNode; /** The name in words, for the labels of the buttons. */ label: string; note?: ReactNode; wrong?: string; /** What opens under the entry. */ settings?: ReactNode; /** Opens somewhere else instead. */ onOpen?: () => void }
/** Entries in an order that a person sets: dragged by the grip, or moved from the … menu with the keyboard. */
export function Entries<T>({ items, entry, onChange, word, fixed }: { items: T[]; entry: (item: T, index: number) => Entry; onChange: (next: T[]) => void; word: string; /** Their order means nothing. */ fixed?: boolean }) {
  const [open, setOpen] = useState<string | null>(null); const [over, setOver] = useState<number | null>(null); const [from, setFrom] = useState<number | null>(null); const [grip, setGrip] = useState<number | null>(null);
  if (!items.length) return null;
  return (
    <ul className="rb-entries">
      {items.map((item, i) => {
        const e = entry(item, i); const isOpen = open === e.key && Boolean(e.settings); const act = e.onOpen ?? (e.settings ? () => setOpen(isOpen ? null : e.key) : undefined);
        return (
          <li key={e.key} className={over === i && from !== i ? 'is-over' : undefined} draggable={grip === i}
            onDragStart={(ev) => { setFrom(i); ev.dataTransfer.effectAllowed = 'move'; ev.dataTransfer.setData('text/plain', e.key); }} onDragEnd={() => { setFrom(null); setOver(null); setGrip(null); }}
            onDragOver={(ev) => { if (from !== null) { ev.preventDefault(); setOver(i); } }} onDrop={(ev) => { ev.preventDefault(); if (from !== null && from !== i) onChange(moved(items, from, i)); setFrom(null); setOver(null); setGrip(null); }}>
            <div className="rb-entry">
              {!fixed && items.length > 1 && <span className="rb-grip" aria-hidden="true" onPointerDown={() => setGrip(i)} onPointerUp={() => setGrip(null)}><Icon name="list" /></span>}
              {act ? <button type="button" className="rb-entry-name" onClick={act} aria-expanded={e.settings ? isOpen : undefined}><b>{e.name}</b>{e.note && <small>{e.note}</small>}</button> : <span className="rb-entry-name"><b>{e.name}</b>{e.note && <small>{e.note}</small>}</span>}
              <Dropdown trigger={['click']} menu={{ items: [
                ...(act ? [{ key: 'edit', label: isOpen ? 'Close' : 'Change', onClick: act }] : []),
                ...(fixed ? [] : [{ key: 'up', label: 'Move up', disabled: i === 0, onClick: () => onChange(moved(items, i, i - 1)) }, { key: 'down', label: 'Move down', disabled: i === items.length - 1, onClick: () => onChange(moved(items, i, i + 1)) }]),
                { type: 'divider' }, { key: 'remove', label: 'Remove', danger: true, onClick: () => onChange(without(items, i)) },
              ] }}><Button type="text" icon={<Icon name="more" />} aria-label={`More actions for ${e.label || word}`} /></Dropdown>
            </div>
            {e.wrong && <p className="rb-wrong">{e.wrong}</p>}
            {isOpen && <div className="rb-settings">{e.settings}</div>}
          </li>
        );
      })}
    </ul>
  );
}

export const useFields = (o: ReportObjects, d: Pick<ReportDefinition, 'object' | 'calcs' | 'buckets' | 'related'>) => useMemo(() => fieldChoices(o.getObject, o.can, d), [o, d.object, d.calcs, d.buckets, d.related]); // eslint-disable-line react-hooks/exhaustive-deps

/** A field, found by its name or by its description. */
export function FieldSelect({ fields, kinds, value, onChange, placeholder = 'Select field', label, leaveOut, id }: { fields: FieldChoice[]; kinds?: ValueKind[]; value?: string | null; onChange?: (field: string) => void; placeholder?: ReactNode; label?: string; leaveOut?: string[]; id?: string }) {
  const options = useMemo(() => fields.filter((f) => (!kinds || kinds.includes(f.kind)) && (f.value === value || !leaveOut?.includes(f.value))), [fields, kinds, leaveOut, value]);
  return (
    <Select id={id} className="ss-full" value={value ?? null} placeholder={placeholder} aria-label={label} status={value && !options.some((o) => o.value === value) ? 'error' : undefined} popupMatchSelectWidth={360} listItemHeight={44}
      showSearch={{ filterOption: (text, option) => `${option?.label ?? ''} ${option?.help ?? ''}`.toLowerCase().includes(text.toLowerCase()) }} options={options} onChange={(v: string | null) => v && onChange?.(v)}
      optionRender={(o) => <span className="rb-field"><b>{o.data.label}</b><small>{[KIND_WORDS[o.data.kind], o.data.help].filter(Boolean).join('. ')}</small></span>} />
  );
}
/** Adds one: the picker empties itself again. */
export const AddField = ({ fields, kinds, onAdd, children, leaveOut }: { fields: FieldChoice[]; kinds?: ValueKind[]; onAdd: (field: string) => void; children: string; leaveOut?: string[] }) => <FieldSelect fields={fields} kinds={kinds} leaveOut={leaveOut} value={null} onChange={onAdd} label={children} placeholder={<><Icon name="plus" /> {children}</>} />;

const RELATED_OPS = [{ value: 'with', label: 'has any' }, { value: 'without', label: 'has none' }];
const plain = (kind: ValueKind, label: string): FieldDef => ({ key: 'x', label, type: kind === 'number' ? 'number' : kind === 'date' ? 'date' : 'text' }) as FieldDef;
export const isWhole = (f: ReportFilter) => ['with', 'without'].includes(f.op) || filterIsComplete(f as Filter);

/** "Is one value" is shown as "is any of" with that value, the way a person sets it here. */
const asList = (objects: ReportObjects, d: Parameters<typeof pathInfo>[1]) => (f: ReportFilter): ReportFilter => (['eq', 'ne'].includes(f.op) && !Array.isArray(f.value) && f.value !== undefined && ['choice', 'record', 'person'].includes(pathInfo(objects.getObject, d, f.field)?.kind ?? '') ? { ...f, op: f.op === 'eq' ? 'in' : 'not_in', value: [f.value] } : f);

/** The records a report keeps. Any field can be chosen, also one of a linked record, a calculated column or whether related records exist. */
export function FilterRows({ objects, definition, filters, onChange, numbered }: { objects: ReportObjects; definition: Pick<ReportDefinition, 'object' | 'calcs' | 'buckets' | 'related'>; filters: ReportFilter[]; onChange: (next: ReportFilter[]) => void; numbered?: boolean }) {
  const fields = useFields(objects, definition);
  const opsOf = (field: string) => { const info = pathInfo(objects.getObject, definition, field); const base = info ? OPS[opKind(info.field ?? plain(info.kind, info.label))]! : OPS.text!; return field.startsWith('rel:') ? [...RELATED_OPS, ...base.filter((o) => !['is_empty', 'is_not_empty'].includes(o.value))] : base; };
  const start = (field: string): ReportFilter => ({ field, op: opsOf(field)[0]!.value as ReportFilter['op'] });
  return (
    <div className="l-grid l-g12 l-min0">
      {filters.map(asList(objects, definition)).map((f, i) => {
        const info = pathInfo(objects.getObject, definition, f.field); const def = info?.field ?? plain(info?.kind ?? 'text', info?.label ?? ''); const list = def.picklist ? objects.lists[def.picklist] : undefined; const set = (patch: Partial<ReportFilter>) => onChange(filters.map((x, n) => (n === i ? { ...f, ...patch } : x)));
        return (
          <div className="rb-filter l-flex l-g8 l-min0" key={i} role="group" aria-label={`Filter ${i + 1}`}>
            {numbered && <span className="rb-number">{i + 1}</span>}
            <div>
              <Space.Compact block><FieldSelect fields={fields} value={f.field} onChange={(field) => onChange(filters.map((x, n) => (n === i ? start(field) : x)))} label="Field" /><Button icon={<Icon name="close" />} aria-label={`Remove filter ${info?.label ?? ''}`} onClick={() => onChange(without(filters, i))} /></Space.Compact>
              {!info ? <p className="rb-wrong">This field was removed or you don’t have access to it.</p> : (
                <div className="rb-filter-value">
                  <Select value={f.op} options={opsOf(f.field)} aria-label="Condition" onChange={(op) => set({ op: op as ReportFilter['op'], value: undefined })} />
                  {!['with', 'without'].includes(f.op) && (list ? <Select mode="multiple" className="ss-filter-value" value={(f.value as string[]) ?? []} options={list} showSearch={{ optionFilterProp: 'label' }} aria-label="Value" onChange={(value) => set({ value })} /> : <ValueInput field={def} filter={f as Filter} onChange={(value) => set({ value })} />)}
                </div>
              )}
            </div>
          </div>
        );
      })}
      <AddField fields={fields} onAdd={(field) => onChange([...filters, start(field)])}>Add filter</AddField>
    </div>
  );
}

/** All filters, any of them, or the agency's own rule: "1 AND (2 OR 3)". */
export function MatchRule({ match, logic, count, onChange }: { match: 'and' | 'or'; logic?: string; count: number; onChange: (patch: { match?: 'and' | 'or'; logic?: string }) => void }) {
  const [own, setOwn] = useState(Boolean(logic)); if (count < 2) return null;
  return (
    <div className="rb-line">
      <label>Records match</label>
      <Choose label="Records match" value={own ? 'own' : match} options={[{ value: 'and', label: 'All filters' }, { value: 'or', label: 'Any filter' }, { value: 'own', label: 'Custom rule' }]} onChange={(v) => { setOwn(v === 'own'); onChange(v === 'own' ? { logic: `1 ${match === 'or' ? 'OR' : 'AND'} 2` } : { match: v as 'and' | 'or', logic: undefined }); }} />
      {own && <Input value={logic ?? ''} aria-label="Rule" placeholder={`1 AND (2 OR ${Math.min(count, 3)})`} maxLength={200} onChange={(e) => onChange({ logic: e.target.value || undefined })} />}
    </div>
  );
}
