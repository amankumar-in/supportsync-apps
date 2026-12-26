// Pieces that the workflow's editors share: a length of time and what it counts from, where a rule comes from, and a list whose lines can be moved.
import { Button, Checkbox, Dropdown, Form, InputNumber, Select } from 'antd';
import type { ReactNode } from 'react';
import { useFieldChoices } from '../shared/ConditionEditor';
import { SOURCE_LABELS, type Anchor, type ClockUnit, type SourceLabel } from '../types';
import { Choose, searchBox } from '../../../ui/Choose';
import { Icon } from '../../../ui/Icon';
import { Status } from '../../../ui/Page';
import { GONE } from '../shared/words';
import { ruleWords, UNIT_WORDS, useEditor, type Length } from './model';

/** Steps to choose from, under the phase they are in. */
export function useStepChoices(skip?: string) {
  const { body } = useEditor();
  return [...body.phases].sort((a, b) => a.n - b.n).map((p) => ({ label: `${p.n}. ${p.title}`, options: body.steps.filter((s) => s.phase === p.key && s.key !== skip).map((s) => ({ value: s.key, label: s.title })) })).filter((g) => g.options.length);
}

/** What a length counts from is complete: the kind is chosen, and the step, field or deadline it asks for. */
export function lengthProblem(value: Length): string | null {
  const a = value.anchor;
  if (value.amount === null || value.amount === undefined) return 'Length is required.';
  if (!a) return 'Start date field is required.';
  return a.type === 'step_done' && !a.step ? 'Step is required.' : a.type === 'date_field' && !a.path ? 'Date field is required.' : a.type === 'clock' && !a.clock ? 'Deadline is required.' : null;
}

function AnchorInput({ value, onChange, skipClock, skipStep, wrong }: { value: Anchor | null | undefined; onChange: (anchor: Anchor | null) => void; skipClock?: string; skipStep?: string; wrong?: boolean }) {
  const { body, options, subject, aliases } = useEditor(); const steps = useStepChoices(skipStep); const dates = useFieldChoices(subject, aliases, (f) => f.type === 'date' || f.type === 'datetime');
  const keyOf = (a: { type?: string; name?: string }) => (a.type === 'named' ? `named:${a.name}` : String(a.type)); const list = (options?.anchors ?? []).map((a) => ({ value: keyOf(a), label: a.label! }));
  const choose = (key: string) => onChange(key.startsWith('named:') ? { type: 'named', name: key.slice(6) } : key === 'step_done' ? { type: 'step_done', step: '' } : key === 'date_field' ? { type: 'date_field', path: '' } : key === 'clock' ? { type: 'clock', clock: '' } : { type: key as 'workflow_started' });
  const path = value?.type === 'date_field' ? value.path.replace(/^(record|subject)\./, '') : ''; const known = dates.some((g) => g.options.some((o) => o.value === path)); const clocks = body.clocks.filter((c) => c.key !== skipClock).map((c) => ({ value: c.key, label: c.name }));
  const at = value ? keyOf(value) : undefined; const status = wrong ? 'error' as const : undefined;
  return (
    <>
      <Select placeholder="Counted from" aria-label="Counted from" status={value ? undefined : status} value={at} onChange={choose} options={at && !list.some((o) => o.value === at) ? [...list, { value: at, label: 'A date that no longer exists' }] : list} showSearch={searchBox(list.length)} />
      {value?.type === 'step_done' && <Select placeholder="Step" aria-label="Step" status={value.step ? undefined : status} value={value.step || undefined} onChange={(step: string) => onChange({ type: 'step_done', step })} options={steps} showSearch={{ optionFilterProp: 'label' }} />}
      {value?.type === 'date_field' && <Select placeholder="Date field" aria-label="Date field" status={path ? undefined : status} value={path || undefined} onChange={(p: string) => onChange({ type: 'date_field', path: p.includes('.') ? p : `subject.${p}` })} options={path && !known ? [...dates, { label: 'Not in use', options: [{ value: path, label: GONE.field }] }] : dates} showSearch={{ optionFilterProp: 'label' }} />}
      {value?.type === 'clock' && <Select placeholder="Deadline" aria-label="Deadline" status={value.clock ? undefined : status} value={value.clock || undefined} onChange={(clock: string) => onChange({ type: 'clock', clock })} options={clocks} showSearch={searchBox(clocks.length)} />}
    </>
  );
}

/** "5 business days after the step is ready": a length, before or after, and what it counts from. */
export function LengthFields({ value, onChange, skipClock, skipStep, check }: { value: Length; onChange: (patch: Length) => void; skipClock?: string; skipStep?: string; check?: boolean }) {
  const editor = useEditor(); const units = editor.options?.clockUnits ?? (Object.keys(UNIT_WORDS) as ClockUnit[]); const problem = check ? lengthProblem(value) : null; const business = value.unit === 'business_days' || value.unit === 'working_days';
  return (
    <>
      <Form.Item label="Length" required validateStatus={problem === 'Length is required.' ? 'error' : undefined} help={problem === 'Length is required.' ? problem : undefined}>
        <div className="wfb-length l-top l-flex l-wrap l-g8">
          <InputNumber min={0} max={10000} precision={0} aria-label="Length" value={value.amount ?? null} onChange={(amount) => onChange({ amount: amount ?? null })} />
          <Select aria-label="Unit" value={value.unit ?? 'calendar_days'} onChange={(unit) => onChange({ unit })} options={units.map((u) => ({ value: u, label: UNIT_WORDS[u][1] }))} />
          <Choose label="Before or after" value={value.direction ?? 'after'} onChange={(direction) => onChange({ direction })} options={[{ value: 'after', label: 'After' }, { value: 'before', label: 'Before' }]} />
        </div>
      </Form.Item>
      <Form.Item label="Counted from" required validateStatus={problem && problem !== 'Length is required.' ? 'error' : undefined} help={problem && problem !== 'Length is required.' ? problem : undefined}
        extra={value.anchor && value.amount !== null && value.amount !== undefined ? `${ruleWords(value, editor)}${business ? '. Weekends and agency holidays are left out.' : ''}` : undefined}>
        <div className="wfb-anchor"><AnchorInput value={value.anchor} onChange={(anchor) => onChange({ anchor })} skipClock={skipClock} skipStep={skipStep} wrong={Boolean(problem)} /></div>
      </Form.Item>
    </>
  );
}

export const sourceWords = (labels: SourceLabel[]) => [...new Set(labels.filter((l) => l !== 'TV').map((l) => SOURCE_LABELS[l].text))].join(', ') || 'Not known';
export const NotConfirmed = () => <Status tone="warn">Not confirmed</Status>;

/** Days before a date, typed one after another. */
export function DaysInput({ value, onChange, id, label }: { value?: number[]; onChange?: (days: number[]) => void; id?: string; label: string }) {
  const clean = (values: string[]) => [...new Set(values.map(Number).filter((n) => Number.isInteger(n) && n >= 0 && n <= 365))].sort((a, b) => b - a);
  return <Select id={id} aria-label={label} mode="tags" open={false} suffix={null} tokenSeparators={[',', ' ']} value={(value ?? []).map(String)} onChange={(values: string[]) => onChange?.(clean(values))} />;
}

/** Lines that can be added, moved and removed. The move and remove choices are in the menu of each line. */
export function Lines<T>({ items, onChange, render, add, addLabel, empty, readOnly, numbered, name, most }: { items: T[]; onChange: (items: T[]) => void; render: (item: T, update: (item: T) => void, index: number) => ReactNode; add: () => T; addLabel: string; empty: string; readOnly?: boolean; numbered?: boolean; /** What one line is called: "answer". */ name: string; /** No more lines than this. */ most?: number }) {
  const move = (index: number, by: number) => { const next = [...items]; const [one] = next.splice(index, 1); next.splice(index + by, 0, one!); onChange(next); };
  return (
    <div className="wfb-lines l-grid l-g12 l-left">
      {!items.length && <span className="au-cond-none">{empty}</span>}
      {items.length > 0 && <ol>{items.map((item, index) => (
        <li key={index}>
          {numbered && <i aria-hidden>{index + 1}</i>}
          <div>{render(item, (next) => onChange(items.map((x, i) => (i === index ? next : x))), index)}</div>
          {!readOnly && <Dropdown trigger={['click']} menu={{ items: [
            { key: 'up', label: 'Move up', disabled: index === 0, onClick: () => move(index, -1) }, { key: 'down', label: 'Move down', disabled: index === items.length - 1, onClick: () => move(index, 1) },
            { type: 'divider' }, { key: 'remove', label: 'Remove', danger: true, onClick: () => onChange(items.filter((_, i) => i !== index)) },
          ] }}><Button type="text" icon={<Icon name="more" />} aria-label={`Actions for ${name} ${index + 1}`} /></Dropdown>}
        </li>
      ))}</ol>}
      {!readOnly && (!most || items.length < most) && <Button icon={<Icon name="plus" />} onClick={() => onChange([...items, add()])}>{addLabel}</Button>}
    </div>
  );
}

/** Where a rule comes from, and whether somebody confirmed it against the document. */
export function SourceFields({ labels, onLabels, confirmed, onConfirmed, single }: { labels: SourceLabel[]; onLabels: (labels: SourceLabel[]) => void; confirmed: boolean; onConfirmed: (yes: boolean) => void; single?: boolean }) {
  // A rule of the product's own design is a setting the agency may change, so it reads as one (TASK-126).
  const shown = [...new Set(labels.filter((l) => l !== 'TV').map((l) => (l === 'SS' ? 'AGENCY' : l)))]; const all = (['LAW', 'PLAN', 'AGENCY'] as SourceLabel[]).map((l) => ({ value: l, label: SOURCE_LABELS[l].text }));
  return (
    <>
      <Form.Item label="Source" required>{single
        ? <Choose<SourceLabel> label="Source" value={shown[0] ?? null} onChange={(l) => onLabels([l])} options={all} />
        : <Checkbox.Group aria-label="Source" value={shown} options={all} onChange={(l) => onLabels(l as SourceLabel[])} />}</Form.Item>
      <Form.Item className="wfb-tick" extra={confirmed ? undefined : 'Staff see “Not confirmed”, and the date never becomes a due date.'}><Checkbox checked={confirmed} disabled={!shown.length} onChange={(e) => onConfirmed(e.target.checked)}>Confirmed in the source’s own document</Checkbox></Form.Item>
    </>
  );
}
