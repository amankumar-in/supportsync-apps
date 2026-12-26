// "Only when…": conditions on the record, on the records it links to and on the ones a workflow reads. Every condition is the same row: a field by its
// name, a question that fits the kind of field, and an answer chosen from what the field can hold (the shared filter's inputs). An answer can also be today,
// the person who made the change, or another field. Precedent: the condition rows of the leading CRM automation builders.
import { Button, Dropdown, Segmented, Select } from 'antd';
import { useMemo } from 'react';
import { useMeta } from '../../../lib/meta';
import type { FieldDef, Filter, FilterOp } from '../../../lib/types';
import { filterableFields, opKind, OPS, ValueInput } from '../../../platform/FilterBuilder';
import { Icon } from '../../../ui/Icon';
import { isGroup, type Condition, type ConditionGroup, type ConditionOp } from '../types';
import { GONE, NO_VALUE, opWords, pathIn, useWords, type Alias } from './words';

export interface ConditionEditorProps {
  object: string; value: ConditionGroup | undefined; onChange: (value: ConditionGroup | undefined) => void;
  /** Said when there is no condition: "Always". */
  emptyText?: string;
  /** Offer "changed", "changed to" and "changed from" (only meaningful when a record was just saved). Default true. */
  allowChanged?: boolean;
  /** Only the record's own fields: what a workflow step waits for is read from the record that was saved. */
  own?: boolean;
  /** Records a workflow reads besides its own. */
  aliases?: Alias[];
  /** Mark what is missing: set when somebody tried to save. */
  check?: boolean;
  disabled?: boolean; depth?: number;
}
const NONE: Alias[] = [];
const isBlank = (v: unknown): boolean => v === undefined || v === null || v === '' || (Array.isArray(v) && !v.some((x) => !isBlank(x)));

/** The field choices: the record's own first, then those of each record it leads to. A member group is asked for in lists only: a rule has one record at hand. */
export function useFieldChoices(object: string, aliases: Alias[] = NONE, keep: (f: FieldDef) => boolean = () => true) {
  const { object: def } = useMeta(); const words = useWords(aliases);
  return useMemo(() => {
    const own = def(object); if (!own) return [];
    const usable = (key: string) => { const d = def(key); return d ? filterableFields(d).filter((f) => f.key !== 'member_group' && keep(f)) : []; };
    const linked = own.fields.filter((f) => f.type === 'lookup' && f.ref && f.key.endsWith('_id') && def(f.ref)).map((f) => ({ alias: f.key.slice(0, -3), object: f.ref! }));
    const others = [...aliases, ...linked.filter((l) => !aliases.some((a) => a.alias === l.alias))];
    return [{ label: own.label, options: usable(object).map((f) => ({ value: f.key, label: f.label })) },
      ...others.map((o) => { const name = words.aliasName(object, o.alias); return { label: name, options: usable(o.object).map((f) => ({ value: `${o.alias}.${f.key}`, label: `${name}: ${f.label}` })) }; })].filter((g) => g.options.length);
    // `keep` is a fixed test at every caller.
  }, [def, object, aliases, words]); // eslint-disable-line react-hooks/exhaustive-deps
}

/** How a stored condition reads in the row: a list of one stands for a single choice. */
function shown(c: Condition, field: FieldDef | null): Condition {
  if (!field || opKind(field) !== 'choice') return c;
  const op = c.op === 'eq' ? 'in' : c.op === 'ne' ? 'not_in' : c.op;
  return NO_VALUE.has(op) || pathIn(c.value) || c.value === '$me' ? { ...c, op } : { ...c, op, value: isBlank(c.value) ? [] : Array.isArray(c.value) ? c.value : [c.value] };
}

type From = 'value' | 'today' | 'me' | 'field';
const fromOf = (v: unknown): From => { const first = Array.isArray(v) && v.length === 1 ? v[0] : v; return first === '$today' || first === '{{today}}' ? 'today' : first === '$me' || first === 'me' ? 'me' : pathIn(v) !== null || (typeof v === 'string' && v === '{{}}') ? 'field' : 'value'; };

function ConditionRow({ object, condition, onChange, onRemove, choices, aliases, allowChanged, check, disabled }: { object: string; condition: Condition; onChange: (next: Condition) => void; onRemove: () => void; choices: ReturnType<typeof useFieldChoices>; aliases: Alias[]; allowChanged: boolean; check?: boolean; disabled?: boolean }) {
  const words = useWords(aliases); const place = condition.field ? words.place(object, condition.field) : null; const field = place?.field ?? null; const c = shown(condition, field);
  const kind = field ? opKind(field) : 'text'; const from = fromOf(c.value);
  const base = OPS[kind]!.map((o) => ({ value: o.value as ConditionOp, label: opWords(o.value, field) }));
  const dates: ConditionOp[] = kind === 'date' ? ['gte', 'lte'] : []; const moved: ConditionOp[] = allowChanged && (!place || place.own) ? ['changed', 'changed_to', 'changed_from'] : [];
  const ops = [...base, ...[...dates, ...moved].map((op) => ({ value: op, label: opWords(op, field) }))]; if (!ops.some((o) => o.value === c.op)) ops.push({ value: c.op, label: opWords(c.op, field) });
  const compares = !NO_VALUE.has(c.op) && c.op !== 'relative' && c.op !== 'between'; const starts: From[] = kind === 'date' ? ['value', 'today', 'field'] : field?.type === 'user' ? ['value', 'me', 'field'] : ['value', 'field'];
  const pickFrom = (next: From) => onChange({ ...c, value: next === 'today' ? '$today' : next === 'me' ? '$me' : next === 'field' ? '{{}}' : undefined });
  const same = useFieldChoices(object, aliases, (f) => Boolean(field) && opKind(f) === kind && (kind !== 'choice' || (f.type === field!.type && f.picklist === field!.picklist && f.ref === field!.ref)));
  const gone = Boolean(condition.field) && !field; const empty = !NO_VALUE.has(c.op) && (isBlank(c.value) || c.value === '{{}}');
  const wrong = check ? (!condition.field ? 'Field is required.' : gone ? 'This field no longer exists. Choose another one.' : empty ? 'Value is required.' : null) : gone ? 'This field no longer exists. Choose another one.' : null;
  const all = choices.flatMap((g) => g.options); const at = place && field ? place.path : condition.field || undefined;
  const fieldOptions = at && !all.some((o) => o.value === at) ? [...choices, { label: 'Not in use', options: [{ value: at, label: place?.label ?? GONE.field }] }] : choices;
  return (
    <div className="au-cond-row">
      <Select className="au-cond-field" aria-label="Field" placeholder="Field" disabled={disabled} popupMatchSelectWidth={320} status={wrong && (!condition.field || gone) ? 'error' : undefined} showSearch={{ optionFilterProp: 'label' }} value={at} options={fieldOptions}
        onChange={(path) => { const next = words.place(object, path).field; onChange({ field: path, op: next ? (OPS[opKind(next)]![0]!.value as ConditionOp) : 'is_not_empty' }); }} />
      {condition.field && !gone && <Select className="au-cond-op" aria-label="Condition" disabled={disabled} popupMatchSelectWidth={false} value={c.op} options={ops} onChange={(op) => onChange({ field: condition.field, op, ...(op === 'relative' || op === 'between' || NO_VALUE.has(op) || ['relative', 'between'].includes(c.op) ? {} : { value: c.value }) })} />}
      {field && compares && (starts.length > 2 || from !== 'value') && <Select className="au-cond-from" aria-label="Compared with" disabled={disabled} popupMatchSelectWidth={false} value={from} onChange={pickFrom} options={starts.map((f) => ({ value: f, label: { value: kind === 'date' ? 'A date' : field.type === 'user' ? 'Chosen people' : 'A value', today: 'Today', me: 'The person who made the change', field: 'Another field' }[f] }))} />}
      {field && !NO_VALUE.has(c.op) && (from === 'field'
        ? <Select className="au-cond-value" aria-label="Other field" placeholder="Field" disabled={disabled} popupMatchSelectWidth={320} status={wrong ? 'error' : undefined} showSearch={{ optionFilterProp: 'label' }} value={pathIn(c.value) || undefined} options={same} onChange={(path) => onChange({ ...c, value: `{{${path}}}` })} />
        : from === 'value' && <div role="group" className={`au-cond-value${wrong ? ' is-wrong' : ''}`} aria-label="Value"><ValueInput field={field} filter={{ field: c.field, op: (['changed_to', 'changed_from'].includes(c.op) ? OPS[kind]!.find((o) => o.value !== 'relative')!.value : c.op) as FilterOp, value: c.value } as Filter} onChange={(value) => onChange({ ...c, value })} /></div>)}
      {!disabled && <Dropdown trigger={['click']} menu={{ items: [...(field && compares && starts.length === 2 && from === 'value' ? [{ key: 'field', label: 'Compare with another field', onClick: () => pickFrom('field') }] : []), { key: 'remove', label: 'Remove condition', onClick: onRemove }] }}><Button type="text" icon={<Icon name="more" />} aria-label="Condition actions" /></Dropdown>}
      {wrong && <div className="au-cond-wrong" role="alert">{wrong}</div>}
    </div>
  );
}

export function ConditionEditor({ object, value, onChange, emptyText = 'Always', allowChanged = true, aliases = NONE, own, check, disabled, depth = 0 }: ConditionEditorProps) {
  const all = useFieldChoices(object, aliases); const choices = useMemo(() => (own ? all.slice(0, 1) : all), [own, all]); const words = useWords(aliases);
  const group: ConditionGroup = value ?? { match: 'all', conditions: [] };
  if (disabled) return <p className="au-cond-said">{words.conditions(object, value) || emptyText}</p>;
  const emit = (conditions: ConditionGroup['conditions'], match = group.match) => onChange(conditions.length || depth ? { match, conditions } : undefined);
  const put = (index: number, item: Condition | ConditionGroup | null) => emit(group.conditions.flatMap((c, i) => (i === index ? (item ? [item] : []) : [c])));
  const blank: Condition = { field: '', op: 'eq' };
  return (
    <div className={depth ? 'au-cond l-grid l-g8 l-left l-min0 is-inner' : 'au-cond l-grid l-g8 l-left l-min0'}>
      {group.conditions.length > 1 && <Segmented className="au-cond-match" size="small" aria-label="How the conditions count" value={group.match} onChange={(match) => emit(group.conditions, match as 'all' | 'any')} options={[{ value: 'all', label: 'All must be true' }, { value: 'any', label: 'One is enough' }]} />}
      {!group.conditions.length && <span className="au-cond-none">{emptyText}</span>}
      {group.conditions.map((item, index) => (isGroup(item)
        ? <ConditionEditor key={index} object={object} value={item} depth={depth + 1} allowChanged={allowChanged} aliases={aliases} own={own} check={check} emptyText="No conditions in this group" onChange={(next) => put(index, next && next.conditions.length ? next : null)} />
        : <ConditionRow key={index} object={object} condition={item} choices={choices} aliases={aliases} allowChanged={allowChanged} check={check} onChange={(next) => put(index, next)} onRemove={() => put(index, null)} />))}
      <div className="l-mid l-flex l-g8">
        <Button size="small" icon={<Icon name="plus" />} onClick={() => emit([...group.conditions, blank])}>Add condition</Button>
        {depth < 2 && group.conditions.length > 0 && <Button size="small" type="text" onClick={() => emit([...group.conditions, { match: group.match === 'all' ? 'any' : 'all', conditions: [blank] }])}>Add group</Button>}
      </div>
    </div>
  );
}

/** Whether a condition is not finished: a row without a field or without an answer is said and marked, never left out in silence. */
export function conditionProblem(value: ConditionGroup | undefined | null): string | null {
  for (const item of value?.conditions ?? []) {
    if (isGroup(item)) { const inner = conditionProblem(item); if (inner) return inner; } else if (!item.field) return 'Field is required in every condition.';
    else if (!NO_VALUE.has(item.op) && (isBlank(item.value) || item.value === '{{}}')) return 'Value is required in every condition.';
  }
  return null;
}

/** Without groups that hold nothing. */
export function cleanConditions(value: ConditionGroup | undefined): ConditionGroup | undefined {
  const conditions = (value?.conditions ?? []).flatMap((item): Array<Condition | ConditionGroup> => { if (!isGroup(item)) return [item]; const inner = cleanConditions(item); return inner ? [inner] : []; });
  return conditions.length ? { match: value!.match, conditions } : undefined;
}
