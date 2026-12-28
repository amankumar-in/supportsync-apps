import { Button, Input, InputNumber, Segmented, Select, Space, Typography } from 'antd';
import { SYSTEM_FIELDS, useMeta } from '../lib/meta';
import type { FieldDef, Filter, FilterOp, FilterSet, ObjectDef } from '../lib/types';
import { Icon } from '../ui/Icon';
import { DateInput, LookupInput, PicklistInput, UserInput } from './FieldInput';

/** The questions that can be asked of each kind of field. */
export const OPS: Record<string, Array<{ value: FilterOp; label: string }>> = {
  text: [{ value: 'contains', label: 'contains' }, { value: 'not_contains', label: 'does not contain' }, { value: 'eq', label: 'equals' }, { value: 'ne', label: 'does not equal' }, { value: 'starts_with', label: 'starts with' }, { value: 'is_empty', label: 'is empty' }, { value: 'is_not_empty', label: 'is not empty' }],
  number: [{ value: 'eq', label: 'equals' }, { value: 'ne', label: 'does not equal' }, { value: 'gt', label: 'is greater than' }, { value: 'gte', label: 'is at least' }, { value: 'lt', label: 'is less than' }, { value: 'lte', label: 'is at most' }, { value: 'between', label: 'is between' }, { value: 'is_empty', label: 'is empty' }, { value: 'is_not_empty', label: 'is not empty' }],
  date: [{ value: 'relative', label: 'is in' }, { value: 'eq', label: 'is on' }, { value: 'lt', label: 'is before' }, { value: 'gt', label: 'is after' }, { value: 'between', label: 'is between' }, { value: 'is_empty', label: 'is empty' }, { value: 'is_not_empty', label: 'is not empty' }],
  choice: [{ value: 'in', label: 'is any of' }, { value: 'not_in', label: 'is none of' }, { value: 'is_empty', label: 'is empty' }, { value: 'is_not_empty', label: 'is not empty' }],
  boolean: [{ value: 'eq', label: 'is' }],
  // Stored encrypted: a number is found by the whole number, a file by whether it is there.
  whole: [{ value: 'eq', label: 'equals' }, { value: 'ne', label: 'does not equal' }, { value: 'is_empty', label: 'is empty' }, { value: 'is_not_empty', label: 'is not empty' }],
  kept: [{ value: 'is_empty', label: 'is empty' }, { value: 'is_not_empty', label: 'is not empty' }],
};

export const RELATIVE_DATES = [
  ['today', 'Today'], ['yesterday', 'Yesterday'], ['tomorrow', 'Tomorrow'], ['this_week', 'This week'], ['last_week', 'Last week'], ['next_week', 'Next week'],
  ['this_month', 'This month'], ['last_month', 'Last month'], ['next_month', 'Next month'], ['this_quarter', 'This quarter'], ['this_year', 'This year'], ['last_year', 'Last year'],
  ['last_7_days', 'Last 7 days'], ['last_30_days', 'Last 30 days'], ['last_90_days', 'Last 90 days'], ['next_7_days', 'Next 7 days'], ['next_30_days', 'Next 30 days'], ['next_90_days', 'Next 90 days'],
  ['past', 'Past'], ['before_now', 'Before now'], ['future', 'Future'],
] as const;

export function opKind(field: FieldDef): keyof typeof OPS {
  if (field.sealed) return field.sealed === true ? 'whole' : 'kept';
  if (['number', 'currency', 'percent'].includes(field.type)) return 'number';
  if (field.type === 'date' || field.type === 'datetime') return 'date';
  if (['picklist', 'multipicklist', 'lookup', 'user', 'tags'].includes(field.type)) return 'choice';
  if (field.type === 'boolean') return 'boolean';
  return 'text';
}

/** What the groups that can filter this list are of: its own records, or the members its records are about. */
const groupOf = (def: ObjectDef): string | null => (['member', 'contact', 'lead', 'organization'].includes(def.key) ? def.key : def.fields.some((f) => f.key === 'member_id' && f.ref === 'member') ? 'member' : null);
export function filterableFields(def: ObjectDef): FieldDef[] {
  return [...def.fields.filter((f) => f.type !== 'json' && !f.sensitive), SYSTEM_FIELDS.owner_id!, SYSTEM_FIELDS.created_at!, SYSTEM_FIELDS.updated_at!, SYSTEM_FIELDS.created_by!,
    ...(['contact', 'lead'].includes(def.key) ? [SYSTEM_FIELDS.campaign_member!] : []),
    ...(groupOf(def) ? [SYSTEM_FIELDS.member_group!] : [])];
}

export function ValueInput({ field, filter, groups = null, relative, onChange }: { /** The list is read by whoever opens it, so "me" and "my team" can stand in it. */ relative?: boolean; field: FieldDef; filter: Filter; groups?: string | null; onChange: (value: unknown) => void }) {
  if (filter.op === 'is_empty' || filter.op === 'is_not_empty') return null;
  const kind = opKind(field);
  if (kind === 'boolean') return <Select className="ss-filter-value" value={filter.value as boolean} onChange={onChange} options={[{ value: true, label: 'Yes' }, { value: false, label: 'No' }]} />;
  if (kind === 'date') {
    if (filter.op === 'relative') return <Select className="ss-filter-value" showSearch={{ optionFilterProp: 'label' }} value={filter.value as string} onChange={onChange} options={RELATIVE_DATES.map(([value, label]) => ({ value, label }))} placeholder="Select" />;
    if (filter.op === 'between') {
      const [from, to] = (filter.value as [string?, string?]) ?? [];
      return <Space.Compact className="ss-filter-value"><DateInput value={from} onChange={(v) => onChange([v, to])} /><DateInput value={to} onChange={(v) => onChange([from, v])} /></Space.Compact>;
    }
    return <span className="ss-filter-value"><DateInput value={filter.value as string} onChange={onChange} /></span>;
  }
  if (kind === 'number') {
    if (filter.op === 'between') {
      const [from, to] = (filter.value as [number?, number?]) ?? [];
      return <Space.Compact className="ss-filter-value"><InputNumber placeholder="From" value={from} onChange={(v) => onChange([v, to])} /><InputNumber placeholder="To" value={to} onChange={(v) => onChange([from, v])} /></Space.Compact>;
    }
    return <InputNumber className="ss-filter-value" value={filter.value as number} onChange={onChange} />;
  }
  if (kind === 'choice') {
    if (field.type === 'user') return <span className="ss-filter-value"><UserInput multiple relative={relative} value={(filter.value as string[]) ?? []} onChange={onChange} /></span>;
    if (field.type === 'lookup') return <span className="ss-filter-value"><LookupInput object={field.ref!} filters={field.key === 'member_group' && groups ? [{ field: 'of_object', op: 'in', value: [groups] }] : undefined} value={((filter.value as string[]) ?? [])[0]} onChange={(v) => onChange(v ? [v] : [])} /></span>;
    if (field.type === 'tags') return <Select className="ss-filter-value" mode="tags" value={(filter.value as string[]) ?? []} onChange={onChange} placeholder="Tag" />;
    return <span className="ss-filter-value"><PicklistInput picklist={field.picklist!} multiple value={(filter.value as string[]) ?? []} onChange={onChange} /></span>;
  }
  return <Input className="ss-filter-value" value={(filter.value as string) ?? ''} onChange={(e) => onChange(e.target.value)} placeholder="Value" allowClear />;
}

export function filterIsComplete(filter: Filter): boolean {
  if (filter.op === 'is_empty' || filter.op === 'is_not_empty') return true;
  if (Array.isArray(filter.value)) return filter.value.some((v) => v !== undefined && v !== null && v !== '');
  return filter.value !== undefined && filter.value !== null && filter.value !== '';
}

/** The brackets that ask for something, without the filters that are not finished. */
export function completeSets(sets: FilterSet[]): FilterSet[] {
  return sets.map((s) => ({ match: s.match ?? 'and', filters: s.filters.filter(filterIsComplete), ...(s.within?.length ? { within: completeSets(s.within) } : {}) })).filter((s) => s.filters.length || s.within?.length);
}
export const countFilters = (filters: Filter[], sets: FilterSet[]): number => filters.length + sets.reduce((n, s) => n + countFilters(s.filters, s.within ?? []), 0);

/** `within`: filters in brackets, offered where the caller keeps them. */
export function FilterBuilder({ lines, inPanel, mustFill, object, only, filters, match, within, onChange, deep = 0, onRemove, start }: { /** On a phone: what a list is usually narrowed by stands there as lines to press, and the rest behind one more line, never a lone box (Linktree's filters, looked at on Mobbin). */ lines?: boolean; /** In the filter panel of a list: one filter is two short lines, and the panel says how many there are and clears them. */ inPanel?: boolean; /** The list is acted on and someone tried to go on: a filter without a value says so. */ mustFill?: boolean; /** Opened to filter now: the list of fields stands open at once. */ start?: boolean; object: string; /** The fields that may be chosen here, for a list that must not depend on the others. */ only?: string[]; filters: Filter[]; match: 'and' | 'or'; within?: FilterSet[]; onChange: (filters: Filter[], match: 'and' | 'or', within: FilterSet[]) => void; deep?: number; onRemove?: () => void }) {
  const { object: getObject } = useMeta();
  const def = getObject(object)!;
  const fields = filterableFields(def).filter((f) => !only || only.includes(f.key));
  const byKey = new Map(fields.map((f) => [f.key, f])); const sets = within ?? [];
  const first = fields.find((f) => !f.offFilters) ?? fields[0]!;
  const fresh = (): Filter => ({ field: first.key, op: OPS[opKind(first)]![0]!.value });
  // What people narrow a list by stands first; every other field follows, in the record's own order.
  const usual = [def.stageField, 'status', 'stage', 'case_stages', 'care_manager_id', 'assignee_id', 'programs', 'program_id', 'due_date', 'deadline', 'primary_payer', 'payer_id', 'owner_id'];
  const oftenOf = (all: typeof fields) => usual.flatMap((k, i) => (usual.indexOf(k) === i ? all.filter((f) => f.key === k) : [])).slice(0, 5);
  const choices = (all: typeof fields): Array<{ value: string; label: string }> => {
    const often = oftenOf(all);
    const said = (list: typeof fields) => list.map((f) => ({ value: f.key, label: f.label }));
    return (often.length && all.length > often.length + 3 ? [{ label: 'Often used', options: said(often) }, { label: 'All fields', options: said(all.filter((f) => !often.includes(f))) }] : said(all)) as Array<{ value: string; label: string }>;
  };
  const update = (index: number, patch: Partial<Filter>) => onChange(filters.map((f, i) => (i === index ? { ...f, ...patch } : f)), match, sets);
  const setSets = (next: FilterSet[]) => onChange(filters, match, next);
  const open = fields.filter((f) => !f.offFilters); const add = (key: string) => onChange([...filters, { field: key, op: OPS[opKind(byKey.get(key)!)]![0]!.value }], match, sets);

  return (
    <div className={deep ? 'ss-filter-set' : inPanel ? 'ss-filter-builder is-panel' : 'ss-filter-builder'} role={deep ? 'group' : undefined} aria-label={deep ? 'Filter group' : undefined}>
      {(filters.length + sets.length > 1 || deep > 0) && (
        <div className="ss-filter-match">
          <Typography.Text type="secondary">Match</Typography.Text>
          <Segmented size="small" value={match} onChange={(value) => onChange(filters, value as 'and' | 'or', sets)} options={[{ value: 'and', label: 'all filters' }, { value: 'or', label: 'any filter' }]} />
          {onRemove && <Button type="text" size="small" icon={<Icon name="trash" />} aria-label="Remove group" onClick={onRemove} />}
        </div>
      )}
      {!filters.length && !sets.length && !lines && (start
        ? <Select className="ss-filter-field" autoFocus defaultOpen showSearch={{ optionFilterProp: 'label' }} placeholder="Choose a field" aria-label="Field" options={choices(fields.filter((f) => !f.offFilters))} onChange={(key: string) => onChange([{ field: key, op: OPS[opKind(byKey.get(key)!)]![0]!.value }], match, sets)} />
        : !inPanel && <Typography.Text type="secondary">No filters</Typography.Text>)}
      {lines && start && !filters.length && !sets.length && <ul className="fl-lines">{oftenOf(open).map((f) => <li key={f.key}><button type="button" onClick={() => add(f.key)}>{f.label}<Icon name="right" size={16} /></button></li>)}</ul>}
      {filters.map((filter, index) => {
        const field = byKey.get(filter.field) ?? fields[0]!;
        const ops = OPS[opKind(field)]!;
        return (
          <div className="ss-filter-row" key={index}>
            <Select
              className="ss-filter-field"
              showSearch={{ optionFilterProp: 'label' }}
              value={field.key}
              onChange={(key) => { const next = byKey.get(key)!; update(index, { field: key, op: OPS[opKind(next)]![0]!.value, value: undefined }); }}
              options={choices(fields.filter((f) => !f.offFilters || f.key === field.key))}
              aria-label="Field"
            />
            <Select className="ss-filter-op" value={filter.op} onChange={(op) => update(index, { op, value: undefined })} options={ops} aria-label="Condition" />
            <ValueInput relative={Boolean(within)} groups={groupOf(def)} field={field} filter={filter} onChange={(value) => update(index, { value })} />
            <Button type="text" icon={<Icon name="trash" />} aria-label="Remove filter" onClick={() => onChange(filters.filter((_, i) => i !== index), match, sets)} />
            {mustFill && !filterIsComplete(filter) && <Typography.Text type="danger" className="ss-filter-missing" role="alert">Enter a value or remove this filter.</Typography.Text>}
          </div>
        );
      })}
      {sets.map((set, index) => (
        <FilterBuilder key={index} object={object} only={only} filters={set.filters} match={set.match ?? 'and'} within={set.within ?? []} deep={deep + 1}
          onChange={(f, m, w) => setSets(sets.map((s, i) => (i === index ? { filters: f, match: m, ...(w.length ? { within: w } : {}) } : s)))} onRemove={() => setSets(sets.filter((_, i) => i !== index))} />
      ))}
      {lines && <div className="fl-other"><span>{start && !filters.length ? 'Something else' : 'Another filter'}</span><Select variant="borderless" value={null} placeholder="Choose a field" aria-label="Add a filter" showSearch={{ optionFilterProp: 'label' }} popupMatchSelectWidth={false} options={choices(open) as Array<{ value: string | null; label: string }>} onChange={(key: string | null) => { if (key) add(key); }} /></div>}
      {(!lines || (within && filters.length + sets.length > 0)) && <div className="ss-filter-actions">
        {!lines && (!start || filters.length + sets.length > 0) && <Button size={deep ? 'small' : undefined} type={inPanel ? 'text' : undefined} icon={<Icon name="plus" />} onClick={() => onChange([...filters, fresh()], match, sets)}>Add filter</Button>}
        {within && deep < 2 && filters.length + sets.length > 0 && <Button type="text" size={deep ? 'small' : undefined} icon={<Icon name="plus" />} onClick={() => setSets([...sets, { match: match === 'and' ? 'or' : 'and', filters: [fresh()] }])}>Add group</Button>}
        {!deep && !inPanel && filters.length + sets.length > 0 && <Button type="link" onClick={() => onChange([], 'and', [])}>Clear all</Button>}
      </div>}
    </div>
  );
}
