// Writing one goal of a care plan, laid out as our own assessment interview (../interview): large labels, one column of calm width, answers to pick or one
// place to write, and what is rarely needed folded at the foot. What is typed is saved by itself (useWords). Precedents: our assessment interview.
import { Button, Checkbox, Input, Radio, Select } from 'antd';
import dayjs from 'dayjs';
import { useEffect, useState, type ReactNode } from 'react';
import { DateInput } from '../../../platform/FieldInput';
import { formatDate } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { Icon } from '../../../ui/Icon';
import { Fold, Folds, Notice } from '../../../ui/Page';
import { useToday } from '../api';
import { saveRow, type ActionRow, type GoalRow, type PlanRow, stepId } from './data';
import { fromPlain, keyOf } from './plan-doc';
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
/** The goal's own words, which have no label under the heading. What is asked for the whole goal arrives first here. */
function GoalWords({ goal, children }: { goal: GoalRow; children: ReactNode }) {
  const t = useTools(); const place = { goal_id: goal.id, field: 'goal' as const }; const writing = useWriting(t.view.plan.id, place);
  return <>
    {!writing && children}
    <Making place={place} />
    <Making place={{ goal_id: goal.id }} />
    <Waiting goal={goal} field="goal" />
  </>;
}
/** A field with its name, the button that asks the AI for it, and what waits for it. */
function Ask({ label, goal, field, children }: { label: string; goal?: GoalRow; field?: SuggestField; children: ReactNode }) {
  const t = useTools(); const mark = goal && field ? `plan=${t.view.plan.id};goal=${goal.id};field=${field}` : undefined;
  // The box of the AI stands where its words will arrive: in place of a single answer, under a list it adds to. What is asked for the whole goal
  // arrives first under the goal itself.
  const place = goal && field ? { goal_id: goal.id, field } : null; const writing = useWriting(t.view.plan.id, place ?? {});
  const one = field === 'reason' || field === 'due_date';
  return <div data-ask={mark}>
    <div className="l-flex l-mid l-between l-g8 ss-gap-bottom"><p className="cl-ff-label l-m0">{label}</p>{goal && field && <SuggestButton small goal={goal.id} field={field} name={`Suggest: ${label}`} />}</div>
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
    <Radio.Group aria-label="Due date" className="cl-choices is-4" disabled={!t.edit} value={other ? 0 : picked} onChange={(e) => { const m = Number(e.target.value); setOther(m === 0); if (m) save(day(m)); }}>
      {SPANS.map(([m, w]) => <Radio key={m} value={m} className="cl-choice">{w}</Radio>)}
      <Radio value={0} className="cl-choice">{picked === 0 && !other ? formatDate(value) : 'Another date'}</Radio>
    </Radio.Group>
    {other && <DateInput value={value ?? undefined} onChange={(v) => { save((v as string | null) ?? null); setOther(false); }} />}
  </Ask>;
}

const Remove = ({ label, onClick }: { label: string; onClick: () => void }) => <Button type="text" size="small" icon={<Icon name="close" />} aria-label={label} onClick={onClick} />;

function StepList({ goal, words, fresh }: { goal: GoalRow; words: Words; fresh: NewLine[] }) {
  const t = useTools(); const list = goal.objectives ?? [];
  const set = (i: number, target_date: string | null) => void t.run(() => saveRow('care_plan_goal', goal.id, { objectives: list.map((o, j) => (j === i ? { ...o, target_date } : o)) }));
  const rows: Array<{ at: string; text: string; date?: string | null; i: number; id: string }> = [...list.map((o, i) => ({ at: keyOf('care_plan_goal', goal.id, `objectives.${i}`), text: o.text, date: o.target_date, i, id: '' })), ...fresh.map((f) => ({ at: `new:${f.id}:objective/${goal.id}`, text: '', date: null, i: -1, id: f.id }))];
  return <Ask label="Steps" goal={goal} field="step">
    <ol className="pl-lines">{rows.map((r, n) => (
      <li key={words.was(r.at) ?? r.at}>
        <span className="pl-n">{n + 1}</span>
        <Text words={words} at={r.at} value={r.text} label={`Step ${n + 1}`} disabled={!t.edit} />
        {r.i >= 0 && <span className="pl-date"><DateInput aria-label={`Step ${n + 1}: due date`} disabled={!t.edit} value={r.date ?? undefined} onChange={(v) => set(r.i, (v as string | null) ?? null)} /></span>}
        {t.edit && <Remove label={`Remove step ${n + 1}`} onClick={() => (r.id ? t.drop(r.id) : t.remove({ goal, objective: r.i }))} />}
      </li>))}</ol>
    {t.edit && <div className="l-flex l-wrap l-g8"><Button type="text" icon={<Icon name="plus" />} onClick={() => t.add('objective', goal.id)}>Add step</Button><Button type="text" onClick={() => t.steps(goal)}>Ideas</Button></div>}
  </Ask>;
}

function ActionList({ goal, words, fresh }: { goal: GoalRow; words: Words; fresh: NewLine[] }) {
  const t = useTools(); const { meta } = useMeta();
  const rows = [...goal.interventions.filter((a) => a.status !== 'cancelled').map((a) => ({ at: keyOf('care_plan_intervention', a.id, 'description'), a: a as ActionRow | null, id: a.id })), ...fresh.map((f) => ({ at: `new:${f.id}:action/${goal.id}`, a: null, id: f.id }))];
  const assign = (a: ActionRow, v: string) => { if (v === 'other') { t.actionForm(a); return; } void t.run(() => saveRow('care_plan_intervention', a.id, v === 'member' ? { responsible_type: 'member', responsible_user_id: null, responsible_name: null, care_team_member_id: null } : { responsible_type: 'staff', responsible_user_id: v, responsible_name: null, care_team_member_id: null })); };
  const who = (a: ActionRow) => (a.responsible_type === 'member' ? 'member' : a.responsible_user_id ? String(a.responsible_user_id) : a.responsible_name ? 'other' : undefined);
  return <Ask label="Actions" goal={goal} field="action">
    <ul className="pl-lines is-actions">{rows.map(({ at, a, id }, n) => (
      <li key={words.was(at) ?? at}>
        <Text words={words} at={at} value={a?.description ?? ''} label={`Action ${n + 1}`} disabled={!t.edit} />
        {a && <div className="pl-who-when">
          {Boolean(goal.objectives?.length) && t.view.levels.objective.shown && <label><span>For step</span><Select allowClear disabled={!t.edit} placeholder="Choose" value={goal.objectives!.findIndex((o) => o.id && o.id === a.step_id) + 1 || undefined} onChange={(n) => void t.run(async () => saveRow('care_plan_intervention', a.id, { step_id: n ? await stepId(goal, n - 1) : null }))} options={goal.objectives!.map((_, i) => ({ value: i + 1, label: `Step ${i + 1}` }))} /></label>}
          <label><span>Assigned to</span><Select disabled={!t.edit} showSearch={{ optionFilterProp: 'label' }} placeholder="Choose" value={who(a)} onChange={(v) => assign(a, v)} options={[{ value: 'member', label: 'The member' }, ...meta.people.filter((p) => p.status === 'active').map((p) => ({ value: p.id, label: p.name })), { value: 'other', label: a.responsible_name ? String(a.responsible_name) : 'Someone else' }]} /></label>
          <label><span>{a.frequency && !a.due_date ? `Due date (${a.frequency.toLowerCase()})` : 'Due date'}</span><DateInput aria-label={`Action ${n + 1}: due date`} disabled={!t.edit} value={a.due_date ?? undefined} onChange={(v) => void t.run(() => saveRow('care_plan_intervention', a.id, { due_date: (v as string | null) ?? null }))} /></label>
        </div>}
        {a && <Waiting goal={goal} field="assignee" action={a.id} />}
        {t.edit && <Remove label={`Remove action ${n + 1}`} onClick={() => (a ? t.remove({ action: a }) : t.drop(id))} />}
      </li>))}</ul>
    {t.edit && <Button type="text" icon={<Icon name="plus" />} onClick={() => t.add('action', goal.id)}>Add action</Button>}
  </Ask>;
}

export function GoalWrite({ goal, words, fresh }: { goal: GoalRow; words: Words; fresh: NewLine[] }) {
  const t = useTools(); const { picklist, can } = useMeta(); const index = t.view.goals.indexOf(goal); const levels = t.view.levels;
  const options = (key: string) => (picklist(key)?.options ?? []).filter((o) => o.active !== false).map((o) => ({ value: o.value, label: o.label }));
  const set = (v: Record<string, unknown>) => void t.run(() => saveRow('care_plan_goal', goal.id, v));
  const mine = (kind: 'objective' | 'action') => fresh.filter((f) => f.after === goal.id && f.kind === kind);
  const found = goal.found_in ?? [];
  return (
    <div className="pl-write" data-ask={`plan=${t.view.plan.id};goal=${goal.id}`}>
      {t.edit && goal.steps_to_review && <Notice of={[{ tone: 'warn', title: `The steps and actions were made for “${goal.steps_for}”`, action: <Button size="small" onClick={() => t.steps(goal)}>Review</Button> }]} />}
      {/* The heading above says which goal this is. */}
      <div data-ask={`plan=${t.view.plan.id};goal=${goal.id};field=goal`}>
        <GoalWords goal={goal}><Text words={words} at={keyOf('care_plan_goal', goal.id, 'goal')} value={goal.goal ?? ''} label={levels.goal.label} rows={2} disabled={!t.edit} /></GoalWords>
      </div>
      {levels.need.shown && <Ask label="Reason" goal={goal} field="reason"><Text words={words} at={keyOf('care_plan_goal', goal.id, 'problem')} value={goal.problem ?? ''} label="Reason" rows={2} disabled={!t.edit} /></Ask>}
      <DueDate goal={goal} />
      {levels.objective.shown && <StepList goal={goal} words={words} fresh={mine('objective')} />}
      <ActionList goal={goal} words={words} fresh={mine('action')} />
      {t.view.ecm && <Ask label="ECM core services"><Checkbox.Group className="cl-choices iv-steps" aria-label="ECM core services" disabled={!t.edit} value={goal.core_services ?? []} onChange={(v) => set({ core_services: v })}>
        {options('ecm_core_service').map((o) => <Checkbox key={o.value} value={o.value} className="cl-choice">{o.label}</Checkbox>)}</Checkbox.Group></Ask>}
      {t.edit && <Folds><Fold title="More" summary="Care domain, priority, member copy, ratings and notes">
        <div className="pl-who-when">
          <label><span>Care domain</span><Select value={goal.domain} options={options('care_domain')} onChange={(domain) => set({ domain })} /></label>
          <label><span>Priority</span><Select value={goal.priority ?? 'normal'} options={options('priority')} onChange={(priority) => set({ priority })} /></label>
        </div>
        <Checkbox className="ss-gap-top" checked={Boolean(goal.withheld)} onChange={(e) => set({ withheld: e.target.checked })}>Leave out of the member’s copy</Checkbox>
        <div className="l-flex l-wrap l-g8 ss-gap-top">
          <Button onClick={() => t.goalForm(goal)}>All details</Button>
          {can('referral_out.create') && <Button onClick={() => t.refer(goal)}>Refer out</Button>}
          <Button disabled={index === 0} onClick={() => t.move(goal, -1)}>Move up</Button>
          <Button disabled={index === t.view.goals.length - 1} onClick={() => t.move(goal, 1)}>Move down</Button>
          {can('care_plan_goal.delete') && <Button danger type="text" onClick={() => t.remove({ goal })}>Remove goal</Button>}
        </div>
        <GoalMore goal={goal} />
      </Fold></Folds>}
      {!t.edit && <GoalMore goal={goal} />}
      {found.length > 0 && <p className="iv-source">Source: {found.map((f) => f.label).join('; ')}</p>}
    </div>
  );
}

const ABOUT: Array<[keyof PlanRow & string, string]> = [['member_words', 'Member’s words'], ['summary', 'Summary'], ['preferences', 'Preferences'], ['culture', 'Culture, language and beliefs'], ['strengths', 'Strengths'], ['barriers', 'Barriers'], ['graduation', 'Graduation criteria']];
export function AboutWrite({ words }: { words: Words }) {
  const t = useTools();
  return <div className="pl-write">{ABOUT.map(([field, label]) => <Ask key={field} label={label}><Text words={words} at={keyOf('care_plan', t.view.plan.id, field)} value={String(t.view.plan[field] ?? '')} label={label} rows={2} disabled={!t.edit} /></Ask>)}</div>;
}
