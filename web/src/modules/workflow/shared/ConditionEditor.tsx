// Edits a group of conditions for one record type ("only when…"). Simple conditions on the record's own
// fields use the same filter builder as every list. Conditions the filter builder cannot show (a field on a
// related record such as referral.origin, or "changed to") get their own row, and groups can be nested.
// Nothing the editor cannot show is ever dropped.
import { DeleteOutlined, PlusOutlined } from '@ant-design/icons';
import { AutoComplete, Button, Dropdown, Input, Segmented, Select, Typography } from 'antd';
import { useMeta } from '../../../lib/meta';
import type { Filter, FilterOp, ObjectDef } from '../../../lib/types';
import { FilterBuilder, filterableFields, opKind, RELATIVE_DATES } from '../../../platform/FilterBuilder';
import { isGroup, type Condition, type ConditionGroup, type ConditionOp } from '../types';

export interface ConditionEditorProps {
  object: string; value: ConditionGroup | undefined; onChange: (value: ConditionGroup | undefined) => void; emptyText?: string;
  /** Offer "changed", "changed to" and "changed from" (only meaningful when a record was just saved). Default true. */
  allowChanged?: boolean;
  /** Extra field paths to suggest, for example aliases a workflow declares ("authorization.status"). */
  extraFields?: Array<{ value: string; label: string }>;
  depth?: number;
}

const LIST_OPS = new Set<string>(['eq', 'ne', 'contains', 'not_contains', 'starts_with', 'in', 'not_in', 'gt', 'gte', 'lt', 'lte', 'between', 'is_empty', 'is_not_empty', 'relative']);
export const OP_WORDS: Record<ConditionOp, string> = {
  eq: 'is', ne: 'is not', contains: 'contains', not_contains: 'does not contain', starts_with: 'starts with', in: 'is any of', not_in: 'is none of', gt: 'is more than', gte: 'is at least',
  lt: 'is less than', lte: 'is at most', between: 'is between', is_empty: 'is empty', is_not_empty: 'is filled in', relative: 'is in', changed: 'has just changed', changed_to: 'has just changed to', changed_from: 'has just changed from',
};
const NO_VALUE = new Set<string>(['is_empty', 'is_not_empty', 'changed']);

export const humanize = (key: string) => key.replace(/^subject\./, '').replace(/_id\b/g, '').replace(/[._]/g, ' ').replace(/\s+/g, ' ').trim();

function showValue(value: unknown): string {
  if (value === undefined || value === null) return '';
  if (typeof value === 'string') return value;
  if (Array.isArray(value) && value.every((v) => typeof v === 'string' || typeof v === 'number')) return value.join(', ');
  return JSON.stringify(value);
}
function readValue(text: string, op: ConditionOp): unknown {
  const trimmed = text.trim();
  if (!trimmed) return undefined;
  if (['in', 'not_in', 'between'].includes(op)) return trimmed.split(',').map((part) => part.trim()).filter(Boolean);
  if (/^[[{]/.test(trimmed)) { try { return JSON.parse(trimmed); } catch { return text; } }
  if (trimmed === 'true') return true;
  if (trimmed === 'false') return false;
  if (/^-?\d+(\.\d+)?$/.test(trimmed) && ['gt', 'gte', 'lt', 'lte'].includes(op)) return Number(trimmed);
  return text;
}

/** True when the list filter builder can show this condition without losing anything. */
function isSimple(condition: Condition, def: ObjectDef | undefined, known: Set<string>): boolean {
  if (!def || !known.has(condition.field) || !LIST_OPS.has(condition.op)) return false;
  return !(typeof condition.value === 'string' && condition.value.includes('{{'));
}

function SpecialRow({ condition, onChange, onRemove, fieldOptions, allowChanged }: { condition: Condition; onChange: (next: Condition) => void; onRemove: () => void; fieldOptions: Array<{ value: string; label: string }>; allowChanged: boolean }) {
  const ops = (Object.keys(OP_WORDS) as ConditionOp[]).filter((op) => allowChanged || !op.startsWith('changed') || op === condition.op);
  return (
    <div className="au-cond-row">
      <AutoComplete
        className="au-cond-field" value={condition.field} options={fieldOptions} aria-label="Field"
        showSearch={{ filterOption: (input, option) => `${option?.value ?? ''} ${option?.label ?? ''}`.toLowerCase().includes(input.toLowerCase()) }}
        onChange={(field) => onChange({ ...condition, field })} placeholder="Field, for example referral.origin"
      />
      <Select className="au-cond-op" value={condition.op} aria-label="Condition" options={ops.map((op) => ({ value: op, label: OP_WORDS[op] }))} onChange={(op) => onChange({ ...condition, op, value: NO_VALUE.has(op) ? undefined : condition.value })} />
      {!NO_VALUE.has(condition.op) && (
        condition.op === 'relative'
          ? <Select className="au-cond-value" value={condition.value as string} aria-label="Period" options={RELATIVE_DATES.map(([value, label]) => ({ value, label }))} onChange={(value) => onChange({ ...condition, value })} placeholder="Choose a period" />
          : <Input className="au-cond-value" aria-label="Value" value={showValue(condition.value)} onChange={(e) => onChange({ ...condition, value: readValue(e.target.value, condition.op) })} placeholder={['in', 'not_in'].includes(condition.op) ? 'Values, separated by commas' : condition.op === 'between' ? 'From, to' : 'Value (use $today or $me if needed)'} allowClear />
      )}
      <Button type="text" icon={<DeleteOutlined />} aria-label="Remove condition" onClick={onRemove} />
    </div>
  );
}

export function ConditionEditor({ object, value, onChange, emptyText, allowChanged = true, extraFields, depth = 0 }: ConditionEditorProps) {
  const { object: getObject } = useMeta();
  const def = getObject(object);
  const group: ConditionGroup = value ?? { match: 'all', conditions: [] };
  const known = new Set(def ? filterableFields(def).map((f) => f.key) : []);

  const simple: Condition[] = [];
  const special: Array<{ index: number; condition: Condition }> = [];
  const groups: Array<{ index: number; group: ConditionGroup }> = [];
  group.conditions.forEach((item, index) => {
    if (isGroup(item)) groups.push({ index, group: item });
    else if (isSimple(item, def, known)) simple.push(item);
    else special.push({ index, condition: item });
  });

  const emit = (next: ConditionGroup) => onChange(next.conditions.length === 0 && depth === 0 ? undefined : next);
  const rebuild = (nextSimple: Condition[], match = group.match) => emit({ match, conditions: [...nextSimple, ...special.map((s) => s.condition), ...groups.map((g) => g.group)] });
  const replaceAt = (index: number, item: Condition | ConditionGroup | null) => emit({ ...group, conditions: group.conditions.flatMap((c, i) => (i === index ? (item ? [item] : []) : [c])) });
  const add = (item: Condition | ConditionGroup) => emit({ ...group, conditions: [...group.conditions, item] });

  // Suggestions for a field on a related record: every lookup on this record type, by its name without "_id".
  const related = (def?.fields ?? []).filter((f) => f.type === 'lookup' && f.ref && getObject(f.ref)).flatMap((f) => {
    const alias = f.key.replace(/_id$/, '');
    return getObject(f.ref!)!.fields.filter((rf) => rf.type !== 'json' && !rf.sensitive).slice(0, 40).map((rf) => ({ value: `${alias}.${rf.key}`, label: `${f.label}: ${rf.label}` }));
  });
  const fieldOptions = [...(extraFields ?? []), ...(def ? filterableFields(def).map((f) => ({ value: f.key, label: f.label })) : []), ...related];
  const total = group.conditions.length;
  const first = def?.fields.find((f) => f.type !== 'json' && !f.sensitive);
  const firstField = first?.key ?? 'owner_id';
  const firstOp: ConditionOp = first ? ({ text: 'contains', number: 'eq', date: 'relative', choice: 'in', boolean: 'eq' } as const)[opKind(first) as 'text' | 'number' | 'date' | 'choice' | 'boolean'] : 'in';

  return (
    <div className={depth ? 'au-cond au-cond-nested' : 'au-cond'}>
      {total > 1 && (
        <div className="au-cond-match">
          <Typography.Text type="secondary">Continue when</Typography.Text>
          <Segmented size="small" value={group.match} onChange={(match) => emit({ ...group, match: match as 'all' | 'any' })} options={[{ value: 'all', label: 'all of these are true' }, { value: 'any', label: 'any of these is true' }]} />
        </div>
      )}
      {total === 0 && <Typography.Text type="secondary">{emptyText ?? 'No conditions: this always applies.'}</Typography.Text>}
      {def && simple.length > 0 && (
        <FilterBuilder
          object={object} filters={simple as Filter[]} match={group.match === 'any' ? 'or' : 'and'}
          onChange={(filters) => rebuild(filters.map((f) => ({ field: f.field, op: f.op as FilterOp, ...(f.value !== undefined ? { value: f.value } : {}) })))}
        />
      )}
      {special.map(({ index, condition }) => (
        <SpecialRow key={index} condition={condition} fieldOptions={fieldOptions} allowChanged={allowChanged} onChange={(next) => replaceAt(index, next)} onRemove={() => replaceAt(index, null)} />
      ))}
      {groups.map(({ index, group: inner }) => (
        <div className="au-cond-group" key={index}>
          <div className="au-cond-group-head">
            <Typography.Text type="secondary">{group.match === 'all' ? 'and' : 'or'} this group</Typography.Text>
            <Button type="text" size="small" icon={<DeleteOutlined />} aria-label="Remove group" onClick={() => replaceAt(index, null)}>Remove group</Button>
          </div>
          <ConditionEditor object={object} value={inner} depth={depth + 1} allowChanged={allowChanged} extraFields={extraFields} emptyText="Empty group. Add a condition to it." onChange={(next) => replaceAt(index, next ?? { match: 'all', conditions: [] })} />
        </div>
      ))}
      <div className="au-cond-actions">
        <Dropdown
          trigger={['click']}
          menu={{
            items: [
              ...(def ? [{ key: 'field', label: `A field on the ${def.label.toLowerCase()}`, onClick: () => rebuild([...simple, { field: firstField, op: firstOp }]) }] : []),
              { key: 'related', label: 'A field on a linked record (for example the member or referral)', onClick: () => add({ field: related[0]?.value ?? '', op: 'eq' }) },
              ...(allowChanged ? [{ key: 'changed', label: 'A field that has just changed', onClick: () => add({ field: def?.stageField ?? firstField, op: 'changed' }) }] : []),
              ...(depth < 2 ? [{ type: 'divider' as const }, { key: 'group', label: 'A group of conditions (for “either / or”)', onClick: () => add({ match: group.match === 'all' ? 'any' : 'all', conditions: [] }) }] : []),
            ],
          }}
        >
          <Button icon={<PlusOutlined />} size={depth ? 'small' : 'middle'}>Add condition</Button>
        </Dropdown>
        {total > 0 && depth === 0 && <Button type="link" onClick={() => onChange(undefined)}>Clear all</Button>}
      </div>
    </div>
  );
}

/** Removes half-filled rows and empty groups so the server is never sent an unfinished condition. */
export function cleanConditions(value: ConditionGroup | undefined): ConditionGroup | undefined {
  if (!value) return undefined;
  const conditions = value.conditions.flatMap((item): Array<Condition | ConditionGroup> => {
    if (isGroup(item)) { const inner = cleanConditions(item); return inner ? [inner] : []; }
    if (!item.field.trim()) return [];
    if (NO_VALUE.has(item.op)) return [{ field: item.field, op: item.op }];
    const empty = item.value === undefined || item.value === null || item.value === '' || (Array.isArray(item.value) && !item.value.some((v) => v !== undefined && v !== null && v !== ''));
    return empty ? [] : [item];
  });
  return conditions.length ? { match: value.match, conditions } : undefined;
}

const RELATIVE_WORDS = new Map<string, string>(RELATIVE_DATES.map(([key, label]) => [key, label.toLowerCase()]));
function valueWords(value: unknown): string {
  if (value === '$today') return 'today';
  if (value === '$me' || value === 'me') return 'me';
  if (Array.isArray(value)) return value.map(valueWords).join(', ');
  if (typeof value === 'boolean') return value ? 'yes' : 'no';
  if (typeof value === 'string') return /^[a-z0-9_]+$/.test(value) ? value.replace(/_/g, ' ') : value;
  return value === undefined || value === null ? '' : String(value);
}

/** One sentence describing a condition group in plain words, for read-only summaries. */
export function describeConditions(_object: string, value: ConditionGroup | undefined): string {
  if (!value || !value.conditions.length) return '';
  const parts = value.conditions.map((item) => {
    if (isGroup(item)) { const inner = describeConditions(_object, item); return inner ? `(${inner})` : ''; }
    const words = OP_WORDS[item.op] ?? item.op;
    if (NO_VALUE.has(item.op)) return `${humanize(item.field)} ${words}`;
    if (item.op === 'relative') return `${humanize(item.field)} is in ${RELATIVE_WORDS.get(String(item.value)) ?? valueWords(item.value)}`;
    return `${humanize(item.field)} ${words} ${valueWords(item.value)}`;
  }).filter(Boolean);
  return parts.join(value.match === 'all' ? ' and ' : ' or ');
}
