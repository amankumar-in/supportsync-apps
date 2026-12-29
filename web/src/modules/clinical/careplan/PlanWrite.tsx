// Writing one goal of a care plan, laid out as our own assessment interview (../interview): first what the goal is, on a page of its own, then its steps,
// each with what gets it done. Large labels, one column of calm width, answers to pick or one place to write. What is typed is saved by itself (useWords).
// Precedents: our assessment interview; the owner approved the drawings of these pages.
import { Button, Checkbox, Input, Popover, Radio, Select } from 'antd';
import dayjs from 'dayjs';
import { useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { DateInput } from '../../../platform/FieldInput';
import { formatDate } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { Face } from '../../../ui/Face';
import { Icon } from '../../../ui/Icon';
import { Fold, Folds, Notice } from '../../../ui/Page';
import { useSize } from '../../../ui/size';
import { useToday } from '../api';
import { saveRow, underSteps, type ActionRow, type GoalRow, type PlanRow, stepId } from './data';
import { fromPlain, keyOf } from './plan-doc';
import { PartContext } from './PlanSteps';
import { GoalMore, useTools } from './Slots';
import { Making, SuggestButton, useWriting, Waiting, type SuggestField } from './suggest';
import type { useWords } from './useWords';

type Words = ReturnType<typeof useWords>;
export interface NewLine { after: string; id: string; kind: 'objective' | 'action' }

/** One place to write. It keeps what is typed here until the record says the same. */
function Text({ words, at, value, label, rows = 1, hint, disabled }: { words: Words; at: string; value: string; label: string; rows?: number; hint?: string; disabled: boolean }) {
  const [text, setText] = useState(value); const mine = words.mine(at);
  useEffect(() => { if (!mine) setText(value); }, [value, mine]);
  return <Input.TextArea aria-label={label} data-part={at} autoFocus={at.startsWith('new:')} autoSize={{ minRows: rows, maxRows: 12 }} placeholder={hint} disabled={disabled} value={text}
    onChange={(e) => { setText(e.target.value); words.onChange({ type: 'doc', content: [{ type: 'part', attrs: { key: at }, content: fromPlain(e.target.value) }] }); }} />;
}
/** A field of the goal that the document does not hold: saved a moment after the typing stops, and at once when it is left. */
function Saved({ goal, field, label, disabled }: { goal: GoalRow; field: 'measurable'; label: string; disabled: boolean }) {
  const t = useTools(); const value = String(goal[field] ?? ''); const [text, setText] = useState(value); const dirty = useRef(false); const latest = useRef(value); const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => { if (!dirty.current) setText(value); }, [value]);
  const save = () => { if (timer.current) clearTimeout(timer.current); timer.current = null; if (!dirty.current) return; const words = latest.current; dirty.current = false; void t.run(() => saveRow('care_plan_goal', goal.id, { [field]: words.trim() || null })).then((ok) => { if (!ok && latest.current === words) dirty.current = true; }); };
  const now = useRef(save); useEffect(() => { now.current = save; });
  useEffect(() => () => now.current(), []);
  return <Input.TextArea aria-label={label} autoSize={{ minRows: 1, maxRows: 8 }} disabled={disabled} value={text} onBlur={save}
    onChange={(e) => { setText(e.target.value); latest.current = e.target.value; dirty.current = true; if (timer.current) clearTimeout(timer.current); timer.current = setTimeout(() => now.current(), 1500); }} />;
}
/** A field with its name, the button that asks the AI for it, and what waits for it. */
function Ask({ label, goal, field, children }: { label: string; goal?: GoalRow; field?: SuggestField; children: ReactNode }) {
  const t = useTools(); const mark = goal && field ? `plan=${t.view.plan.id};goal=${goal.id};field=${field}` : undefined;
  // The box of the AI stands where its words will arrive: in place of a single answer, under a list it adds to.
  const place = goal && field ? { goal_id: goal.id, field } : null; const writing = useWriting(t.view.plan.id, place ?? {});
  const one = field === 'goal' || field === 'reason' || field === 'measurable' || field === 'due_date';
  return <div data-ask={mark}>
    <div className="cpw-label"><p className="cl-ff-label l-m0">{label}</p>{goal && field && <SuggestButton words goal={goal.id} field={field} name={`Suggest: ${label}`} />}</div>
    {!(writing && one) && children}
    {place && <Making place={place} />}
    {goal && field && <Waiting goal={goal} field={field} />}
  </div>;
}

const SPANS = [[1, '1 month'], [3, '3 months'], [6, '6 months']] as const;
function DueDate({ goal }: { goal: GoalRow }) {
  const t = useTools(); const today = useToday(); const value = goal.target_date ? String(goal.target_date).slice(0, 10) : null;
  const day = (months: number): string => dayjs(today).add(months, 'month').format('YYYY-MM-DD');
  const picked = SPANS.find(([m]) => day(m) === value)?.[0] ?? (value ? 0 : undefined); const [other, setOther] = useState(false);
  const save = (target_date: string | null) => void t.run(() => saveRow('care_plan_goal', goal.id, { target_date }));
  return <Ask label="Due date" goal={goal} field="due_date">
    <Radio.Group aria-label="Due date" className="cpw-spans" disabled={!t.edit} value={other ? 0 : picked} onChange={(e) => { const m = Number(e.target.value); setOther(m === 0); if (m) save(day(m)); }}>
      {SPANS.map(([m, w]) => <Radio key={m} value={m}>{w}</Radio>)}
      <Radio value={0}>{picked === 0 && !other ? formatDate(value) : 'Another date'}</Radio>
    </Radio.Group>
    {other && <DateInput value={value ?? undefined} onChange={(v) => { save((v as string | null) ?? null); setOther(false); }} />}
  </Ask>;
}

const Remove = ({ label, onClick }: { label: string; onClick: () => void }) => <Button type="text" size="small" className="cpw-x" icon={<Icon name="close" />} aria-label={label} onClick={onClick} />;
/** A day of a step or an action: said short where it stands, and changed there. */
function Day({ label, value, on, save }: { label: string; value: string | null | undefined; on: boolean; save: (v: string | null) => void }) {
  const [open, setOpen] = useState(false); const today = useToday();
  // The year is said only when it is not the one that runs or the next.
  const words = value ? formatDate(value).replace(Number(String(value).slice(0, 4)) <= Number(today.slice(0, 4)) + 1 ? /, \d{4}$/ : /$^/, '') : 'No date';
  if (!on) return <span className="cpw-day"><Icon name="calendar" />{words}</span>;
  return <Popover trigger="click" open={open} onOpenChange={setOpen} title={label} content={<DateInput open value={value ?? undefined} onChange={(v) => { save((v as string | null) ?? null); setOpen(false); }} />}>
    <button type="button" className="cpw-day" aria-label={`${label}: ${value ? formatDate(value) : 'No date'}`}><Icon name="calendar" />{words}</button>
  </Popover>;
}

/** Who does it, with their initials: picked where it stands. */
function Who({ action, label }: { action: ActionRow; label: string }) {
  const t = useTools(); const { meta } = useMeta(); const member = t.view.head.member ?? 'The member';
  const assign = (v: string) => { if (v === 'other') { t.actionForm(action); return; } void t.run(() => saveRow('care_plan_intervention', action.id, v === 'member' ? { responsible_type: 'member', responsible_user_id: null, responsible_name: null, care_team_member_id: null } : { responsible_type: 'staff', responsible_user_id: v, responsible_name: null, care_team_member_id: null })); };
  const who = action.responsible_type === 'member' ? 'member' : action.responsible_user_id ? String(action.responsible_user_id) : undefined;
  const other = who ? undefined : action.responsible_name ? String(action.responsible_name) : action.responsible_type && action.responsible_type !== 'staff' ? action.responsible_type === 'family' ? 'Family or helper' : 'Outside provider' : undefined;
  const name = who === 'member' ? member : who ? meta.people.find((p) => p.id === who)?.name ?? action.responsible_user_name ?? '' : other;
  return <span className="cpw-who">{name ? <Face name={name} size="small" /> : <span className="cpw-nobody" aria-hidden><Icon name="staff" /></span>}
    <Select aria-label={`${label}: assigned to`} variant="borderless" popupMatchSelectWidth={false} disabled={!t.edit} showSearch={{ optionFilterProp: 'label' }} placeholder="Choose who" value={who ?? (other ? 'other' : undefined)} onChange={assign} suffixIcon={null}
      options={[{ value: 'member', label: member }, ...meta.people.filter((p) => p.status === 'active').map((p) => ({ value: p.id, label: p.name })), { value: 'other', label: other ?? 'Someone else' }]} />
  </span>;
}

interface Line { at: string; a: ActionRow | null; id: string }
/** The steps of a goal, each a card with what gets it done. An action that names no step stands in a card of its own, so that none is left out. */
function StepList({ goal, words, fresh }: { goal: GoalRow; words: Words; fresh: NewLine[] }) {
  const t = useTools(); const stepped = t.view.levels.objective.shown; const acted = t.view.levels.action.shown;
  const list = stepped ? goal.objectives ?? [] : [];
  const setDate = (i: number, target_date: string | null) => void t.run(() => saveRow('care_plan_goal', goal.id, { objectives: (goal.objectives ?? []).map((o, j) => (j === i ? { ...o, target_date } : o)) }));
  const newSteps = fresh.filter((f) => f.kind === 'objective'); const newActions = fresh.filter((f) => f.kind === 'action');
  const actions = goal.interventions.filter((a) => a.status !== 'cancelled'); const { under, other } = underSteps(list, actions);
  // A new action is written before it is a record; the step it was added under is kept until it can be named.
  const wanted = useRef<number | null>(null); const places = useRef(new Map<string, number>()); const sent = useRef(new Set<string>());
  for (const f of newActions) if (wanted.current !== null) { places.current.set(f.id, wanted.current); wanted.current = null; }
  const born = (a: ActionRow) => words.was(keyOf('care_plan_intervention', a.id, 'description'))?.split(':')[1];
  useEffect(() => {
    for (const a of actions) { const id = born(a); const n = id ? places.current.get(id) : undefined; if (n === undefined || a.step_id || sent.current.has(a.id)) continue; sent.current.add(a.id);
      void t.run(async () => saveRow('care_plan_intervention', a.id, { step_id: await stepId(goal, n) })); }
  });
  const add = (step: number | null) => { const waiting = newActions[0]; if (step === null) { if (waiting) places.current.delete(waiting.id); wanted.current = null; } else if (waiting) places.current.set(waiting.id, step); else wanted.current = step; t.add('action', goal.id); };
  const line = ({ at, a, id }: Line, label: string) => (
    <li key={words.was(at) ?? at} className="cpw-action">
      <Text words={words} at={at} value={a?.description ?? ''} label={label} hint="What is done" disabled={!t.edit} />
      {a ? <Who action={a} label={label} /> : <span className="cpw-who" />}
      {a ? <Day label={`${label}: due date`} on={t.edit} value={a.due_date} save={(due_date) => void t.run(() => saveRow('care_plan_intervention', a.id, { due_date }))} /> : <span />}
      {t.edit && <Remove label={`Remove ${label.toLowerCase()}`} onClick={() => (a ? t.remove({ action: a }) : t.drop(id))} />}
      {a && t.edit && Boolean(list.length) && !list.some((o) => o.id && o.id === a.step_id) && <Select className="cpw-forstep" allowClear placeholder="For which step" aria-label={`${label}: for step`} onChange={(n: number | undefined) => { if (n) void t.run(async () => saveRow('care_plan_intervention', a.id, { step_id: await stepId(goal, n - 1) })); }} options={list.map((o, k) => ({ value: k + 1, label: `Step ${k + 1}: ${o.text}` }))} />}
      {a && <Waiting goal={goal} field="assignee" action={a.id} />}
    </li>);
  const lineOf = (a: ActionRow): Line => ({ at: keyOf('care_plan_intervention', a.id, 'description'), a, id: a.id });
  const nameOf = (a: ActionRow) => `Action ${actions.indexOf(a) + 1}`;
  const at = (n: number) => newActions.filter((f) => places.current.get(f.id) === n);
  const loose = [...other.map((a) => ({ ...lineOf(a), label: nameOf(a) })), ...newActions.filter((f) => { const n = places.current.get(f.id); return n === undefined || n >= list.length; }).map((f) => ({ at: `new:${f.id}:action/${goal.id}`, a: null, id: f.id, label: 'New action' }))];
  const addRow = (step: number | null) => t.edit && acted && <Button type="text" className="cpw-more" icon={<Icon name="plus" />} onClick={() => add(step)}>Add action</Button>;
  return <Ask label={stepped ? 'Steps' : 'Actions'} goal={goal} field={stepped ? 'step' : 'action'}>
    {list.map((o, i) => { const key = keyOf('care_plan_goal', goal.id, `objectives.${i}`); return (
      <div className="cpw-step ss-box" key={words.was(key) ?? key}>
        <div className="cpw-stephead">
          <Text words={words} at={key} value={o.text} label={`Step ${i + 1}`} disabled={!t.edit} />
          <Day label={`Step ${i + 1}: due date`} on={t.edit} value={o.target_date} save={(v) => setDate(i, v)} />
          {t.edit && <Remove label={`Remove step ${i + 1}`} onClick={() => t.remove({ goal, objective: i })} />}
        </div>
        <ul>{under[i]!.map((a) => line(lineOf(a), nameOf(a)))}{at(i).map((f) => line({ at: `new:${f.id}:action/${goal.id}`, a: null, id: f.id }, 'New action'))}</ul>
        {addRow(i)}
      </div>); })}
    {newSteps.map((f) => <div className="cpw-step ss-box" key={f.id}><div className="cpw-stephead"><Text words={words} at={`new:${f.id}:objective/${goal.id}`} value="" label={`Step ${list.length + 1}`} hint="What is reached" disabled={!t.edit} /><span />{t.edit && <Remove label="Remove the new step" onClick={() => t.drop(f.id)} />}</div></div>)}
    {acted && (loose.length > 0 || !list.length) && <div className="cpw-step ss-box">
      {list.length > 0 && <p className="cpw-loose">Actions for no one step</p>}
      <ul>{loose.map((l) => line(l, l.label))}</ul>
      {addRow(null)}
    </div>}
    {stepped && <Waiting goal={goal} field="action" />}
    {stepped && <Making place={{ goal_id: goal.id, field: 'action' }} />}
    {t.edit && stepped && <div className="l-flex l-wrap l-g8"><Button type="text" className="cpw-more" icon={<Icon name="plus" />} onClick={() => t.add('objective', goal.id)}>Add step</Button><Button type="text" onClick={() => t.steps(goal)}>Ideas</Button></div>}
  </Ask>;
}

export function GoalWrite({ goal, words, fresh }: { goal: GoalRow; words: Words; fresh: NewLine[] }) {
  const t = useTools(); const { picklist, can } = useMeta(); const index = t.view.goals.indexOf(goal); const levels = t.view.levels; const phone = useSize() === 'phone';
  const part = useContext(PartContext); const writing = useWriting(t.view.plan.id, { goal_id: goal.id });
  const options = (key: string) => (picklist(key)?.options ?? []).filter((o) => o.active !== false).map((o) => ({ value: o.value, label: o.label }));
  const set = (v: Record<string, unknown>) => void t.run(() => saveRow('care_plan_goal', goal.id, v));
  const found = goal.found_in ?? []; const services = goal.core_services ?? [];
  const review = t.edit && goal.steps_to_review && <Notice of={[{ tone: 'warn', title: `The steps and actions were made for “${goal.steps_for}”`, action: <Button size="small" onClick={() => t.steps(goal)}>Review</Button> }]} />;
  const ecm = <Ask label="ECM core services" goal={goal} field="core_services"><Checkbox.Group className="cl-choices iv-steps" aria-label="ECM core services" disabled={!t.edit} value={services} onChange={(v) => set({ core_services: v })}>
    {options('ecm_core_service').map((o) => <Checkbox key={o.value} value={o.value} className="cl-choice">{o.label}</Checkbox>)}</Checkbox.Group></Ask>;
  // Asked in the open until it is answered; after that it stands with the rest under More.
  const [askEcm] = useState(() => t.view.ecm && t.edit && !services.length);
  const suggest = <SuggestButton pill goal={goal.id}>Suggest this goal</SuggestButton>;
  if (part === 'steps') return (
    <div className="cpw-write" data-ask={`plan=${t.view.plan.id};goal=${goal.id}`}>
      {review}
      <h2 className="cpw-goal">{goal.goal || `Goal ${index + 1}`}</h2>
      {writing && <Making place={{ goal_id: goal.id }} />}
      <StepList goal={goal} words={words} fresh={fresh.filter((f) => f.after === goal.id)} />
    </div>
  );
  return (
    <div className="cpw-write" data-ask={`plan=${t.view.plan.id};goal=${goal.id}`}>
      {review}
      {!phone && <div className="cpw-title"><h2>Goal {index + 1}</h2>{suggest}</div>}
      <Making place={{ goal_id: goal.id }} />
      <Ask label={levels.goal.label} goal={goal} field="goal"><Text words={words} at={keyOf('care_plan_goal', goal.id, 'goal')} value={goal.goal ?? ''} label={levels.goal.label} disabled={!t.edit} /></Ask>
      {levels.need.shown && <Ask label="Reason" goal={goal} field="reason"><Text words={words} at={keyOf('care_plan_goal', goal.id, 'problem')} value={goal.problem ?? ''} label="Reason" disabled={!t.edit} /></Ask>}
      <Ask label="How we will know it is working" goal={goal} field="measurable"><Saved goal={goal} field="measurable" label="How we will know it is working" disabled={!t.edit} /></Ask>
      <DueDate goal={goal} />
      {askEcm && ecm}
      {t.edit && <Folds><Fold title="More" summary="Care domain, priority, member copy, ratings and notes">
        <div className="pl-who-when">
          <label><span>Care domain</span><Select value={goal.domain} options={options('care_domain')} onChange={(domain) => set({ domain })} /></label>
          <label><span>Priority</span><Select value={goal.priority ?? 'normal'} options={options('priority')} onChange={(priority) => set({ priority })} /></label>
        </div>
        {t.view.ecm && !askEcm && <div className="ss-gap-top">{ecm}</div>}
        <Checkbox className="ss-gap-top" checked={Boolean(goal.withheld)} onChange={(e) => set({ withheld: e.target.checked })}>Leave out of the member’s copy</Checkbox>
        <div className="l-flex l-wrap l-g8 ss-gap-top">
          {phone && suggest}
          <Button onClick={() => t.goalForm(goal)}>All details</Button>
          {can('referral_out.create') && <Button onClick={() => t.refer(goal)}>Refer out</Button>}
          <Button disabled={index === 0} onClick={() => t.move(goal, -1)}>Move up</Button>
          <Button disabled={index === t.view.goals.length - 1} onClick={() => t.move(goal, 1)}>Move down</Button>
          {can('care_plan_goal.delete') && <Button danger type="text" onClick={() => t.remove({ goal })}>Remove goal</Button>}
        </div>
        <GoalMore goal={goal} />
        {found.length > 0 && <p className="iv-source">Source: {found.map((f) => f.label).join('; ')}</p>}
      </Fold></Folds>}
      {!t.edit && <GoalMore goal={goal} />}
    </div>
  );
}

const ABOUT: Array<[keyof PlanRow & string, string]> = [['member_words', 'Member’s words'], ['summary', 'Summary'], ['preferences', 'Preferences'], ['culture', 'Culture, language and beliefs'], ['strengths', 'Strengths'], ['barriers', 'Barriers'], ['graduation', 'Graduation criteria']];
export function AboutWrite({ words }: { words: Words }) {
  const t = useTools();
  return <div className="pl-write">{ABOUT.map(([field, label]) => <Ask key={field} label={label}><Text words={words} at={keyOf('care_plan', t.view.plan.id, field)} value={String(t.view.plan[field] ?? '')} label={label} rows={2} disabled={!t.edit} /></Ask>)}</div>;
}
