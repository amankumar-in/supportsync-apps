// Inputs used all over the builder: text with a Spanish variant, the visual rule builder, labelled rows.
import { DeleteOutlined, PlusOutlined } from '@ant-design/icons';
import { Button, Checkbox, Input, InputNumber, Select, Tag, Tooltip, Typography } from 'antd';
import { useMemo, type ReactNode } from 'react';
import type { Condition, ConditionOp, FormDefinition, LText } from '../forms-eval';
import { CONTEXT_FACTS, OPERATORS, conditionTargets, describeCondition, esText, setLText, text, type Target } from './defs';

/** One labelled setting. */
export function Row({ label, help, children, htmlFor }: { label: ReactNode; help?: ReactNode; children: ReactNode; htmlFor?: string }) {
  return (
    <div className="clb-row">
      <label className="clb-row-label" htmlFor={htmlFor}>{label}</label>
      {children}
      {help && <div className="clb-row-help">{help}</div>}
    </div>
  );
}

/** Text shown to people. When the form has Spanish, a second box holds the Spanish wording. */
export function TextField({ label, value, onChange, spanish, multiline, help, id, placeholder, disabled }: { label: ReactNode; value: LText | undefined; onChange: (value: LText | undefined) => void; spanish: boolean; multiline?: boolean; help?: ReactNode; id: string; placeholder?: string; disabled?: boolean }) {
  const Box = multiline ? Input.TextArea : Input;
  const extra = multiline ? { autoSize: { minRows: 2, maxRows: 8 } } : {};
  return (
    <Row label={label} help={help} htmlFor={id}>
      <Box id={id} disabled={disabled} placeholder={placeholder} value={text(value)} onChange={(e) => onChange(setLText(value, 'en', e.target.value, spanish))} {...extra} />
      {spanish && (
        <div className="clb-es">
          <Tag className="clb-es-tag">Spanish</Tag>
          <Box aria-label={`${typeof label === 'string' ? label : 'Text'} in Spanish`} lang="es" disabled={disabled} placeholder="Spanish wording" value={esText(value)} onChange={(e) => onChange(setLText(value, 'es', e.target.value, spanish))} {...extra} />
        </div>
      )}
    </Row>
  );
}

// ----- Rule builder -----
interface Group { mode: 'all' | 'any'; items: Condition[] }
const toGroup = (c: Condition | undefined): Group => (!c ? { mode: 'all', items: [] } : 'all' in c ? { mode: 'all', items: c.all } : 'any' in c ? { mode: 'any', items: c.any } : { mode: 'all', items: [c] });
const fromGroup = (g: Group): Condition | undefined => (!g.items.length ? undefined : g.items.length === 1 && g.mode === 'all' ? g.items[0] : g.mode === 'all' ? { all: g.items } : { any: g.items });
const isGroup = (c: Condition): c is { all: Condition[] } | { any: Condition[] } => 'all' in c || 'any' in c;
const blankLeaf = (targets: Target[], avoid?: string): Condition => ({ field: targets.find((t) => t.value !== avoid && t.kind === 'field')?.value ?? targets[0]?.value ?? '', op: 'eq', value: undefined });

function ValueInput({ target, op, value, onChange, disabled }: { target: Target | undefined; op: ConditionOp; value: unknown; onChange: (value: unknown) => void; disabled?: boolean }) {
  const list = op === 'in' || op === 'not_in';
  const field = target?.field;
  const label = 'Value to compare with';
  if (field?.type === 'yes_no') return <Select aria-label={label} disabled={disabled} className="clb-rule-value" placeholder="Choose" value={value as string | undefined} onChange={onChange} options={[{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }]} />;
  if (field?.options?.length && target?.kind !== 'score' && op !== 'contains' || (field?.type === 'multi_choice' && field.options?.length)) {
    return <Select aria-label={label} disabled={disabled} className="clb-rule-value" placeholder="Choose" mode={list ? 'multiple' : undefined} value={(list ? (Array.isArray(value) ? value : value === undefined ? [] : [value]) : value) as never} onChange={onChange} options={(field!.options ?? []).map((o) => ({ value: o.value, label: text(o.label) }))} />;
  }
  if (list) return <Select aria-label={label} disabled={disabled} className="clb-rule-value" mode="tags" placeholder="Type a value and press Enter" value={(Array.isArray(value) ? value : []) as string[]} onChange={onChange} />;
  const numeric = ['gt', 'gte', 'lt', 'lte'].includes(op) && field?.type !== 'date' || field?.type === 'number' || field?.type === 'scale' || field?.type === 'calculated' || (target?.kind === 'score' && !/\.(band|result)$/.test(target.value)) || CONTEXT_FACTS.find((f) => f.value === target?.value)?.kind === 'number';
  if (numeric) return <InputNumber aria-label={label} disabled={disabled} className="clb-rule-value" placeholder="Number" value={typeof value === 'number' ? value : value === undefined || value === null || value === '' ? null : Number(value)} onChange={(v) => onChange(v ?? undefined)} />;
  return <Input aria-label={label} disabled={disabled} className="clb-rule-value" placeholder={field?.type === 'date' ? 'YYYY-MM-DD' : 'Value'} value={(value as string) ?? ''} onChange={(e) => onChange(e.target.value)} />;
}

function GroupEditor({ group, onChange, targets, depth, disabled, avoid }: { group: Group; onChange: (g: Group) => void; targets: Target[]; depth: number; disabled?: boolean; avoid?: string }) {
  const setItem = (index: number, item: Condition | null) => onChange({ ...group, items: item ? group.items.map((x, i) => (i === index ? item : x)) : group.items.filter((_, i) => i !== index) });
  const options = useMemo(() => targets.filter((t) => t.value !== avoid).map((t) => ({ value: t.value, label: t.label })), [targets, avoid]);
  return (
    <div className={`clb-rule-group${depth ? ' clb-rule-nested' : ''}`}>
      {group.items.length > 1 && (
        <div className="clb-rule-mode">
          <Select aria-label="How the lines combine" disabled={disabled} size="small" value={group.mode} onChange={(mode) => onChange({ ...group, mode })} options={[{ value: 'all', label: 'All of these are true' }, { value: 'any', label: 'Any of these is true' }]} />
        </div>
      )}
      {group.items.map((raw, index) => {
        const negated = 'not' in raw;
        const item = negated ? raw.not : raw;
        const put = (next: Condition) => setItem(index, negated ? { not: next } : next);
        const remove = <Tooltip title="Remove this line"><Button type="text" size="small" danger disabled={disabled} icon={<DeleteOutlined />} aria-label="Remove this line" onClick={() => setItem(index, null)} /></Tooltip>;
        const not = <Checkbox disabled={disabled} checked={negated} onChange={(e) => setItem(index, e.target.checked ? { not: item } : item)}>Not</Checkbox>;
        if (isGroup(item)) {
          return (
            <div key={index} className="clb-rule-line clb-rule-line-group">
              <GroupEditor group={toGroup(item)} onChange={(g) => { const next = g.items.length ? (g.mode === 'all' ? { all: g.items } : { any: g.items }) : null; if (next) put(next); else setItem(index, null); }} targets={targets} depth={depth + 1} disabled={disabled} avoid={avoid} />
              <div className="clb-rule-tools">{not}{remove}</div>
            </div>
          );
        }
        if ('not' in item) return null;
        const target = targets.find((t) => t.value === item.field);
        const op = OPERATORS.find((o) => o.value === item.op) ?? OPERATORS[0]!;
        return (
          <div key={index} className="clb-rule-line">
            <Select aria-label="Question, score or fact" disabled={disabled} className="clb-rule-field" showSearch={{ optionFilterProp: 'label' }} placeholder="Choose a question" value={item.field || undefined} options={target || !item.field ? options : [...options, { value: item.field, label: `${item.field} (not in the form)` }]} onChange={(field) => put({ field, op: item.op, value: undefined })} />
            <Select aria-label="Comparison" disabled={disabled} className="clb-rule-op" value={item.op} options={OPERATORS.map((o) => ({ value: o.value, label: o.label }))} onChange={(next: ConditionOp) => { const info = OPERATORS.find((o) => o.value === next)!; put({ field: item.field, op: next, ...(info.needsValue ? { value: info.list ? (Array.isArray(item.value) ? item.value : item.value === undefined ? [] : [item.value]) : Array.isArray(item.value) ? item.value[0] : item.value } : {}) }); }} />
            {op.needsValue && <ValueInput target={target} op={item.op} value={item.value} disabled={disabled} onChange={(value) => put({ ...item, value })} />}
            <div className="clb-rule-tools">{not}{remove}</div>
          </div>
        );
      })}
      {!disabled && (
        <div className="clb-rule-add">
          <Button size="small" icon={<PlusOutlined />} disabled={!targets.length} onClick={() => onChange({ ...group, items: [...group.items, blankLeaf(targets, avoid)] })}>Add a condition</Button>
          {depth < 2 && group.items.length > 0 && <Button size="small" type="text" onClick={() => onChange({ ...group, items: [...group.items, { any: [blankLeaf(targets, avoid)] }] })}>Add a group</Button>}
        </div>
      )}
    </div>
  );
}

/** Builds a rule from questions, scores and facts about the member, with "all / any / not" groups. */
export function ConditionEditor({ def, value, onChange, disabled, emptyText = 'Always', avoid }: { def: FormDefinition; value: Condition | undefined; onChange: (value: Condition | undefined) => void; disabled?: boolean; emptyText?: string; avoid?: string }) {
  const targets = useMemo(() => conditionTargets(def), [def]);
  const group = toGroup(value);
  return (
    <div className="clb-rule">
      {!group.items.length && <Typography.Text type="secondary" className="clb-rule-empty">{emptyText}</Typography.Text>}
      <GroupEditor group={group} onChange={(g) => onChange(fromGroup(g))} targets={targets} depth={0} disabled={disabled} avoid={avoid} />
      {group.items.length > 0 && <div className="clb-rule-sentence">When {describeCondition(def, value)}.</div>}
    </div>
  );
}
