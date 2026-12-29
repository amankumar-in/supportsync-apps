// Changing a suggested goal before it is used: the same two pages as writing a goal by hand (PlanWrite), with the suggested words in them. What is
// changed stands on the page only; nothing is written to the plan until Use goal.
import { Button, Input, Select } from 'antd';
import type { ReactNode } from 'react';
import { Face } from '../../../ui/Face';
import { Icon } from '../../../ui/Icon';
import { useSize } from '../../../ui/size';
import { Day, Remove, Spans } from './fields';
import type { Part } from './PlanSteps';
import { useTools } from './Slots';
import { DraftWaiting, Making, SuggestButton, useWhoName, useWriting, WHO, type Draft, type Suggestion, type SuggestField } from './suggest';

function Field({ label, of, field, draft, change, children }: { label: string; of: string; field: SuggestField; draft: Draft; change: (d: Partial<Draft>) => void; children: ReactNode }) {
  const t = useTools(); const writing = useWriting(t.view.plan.id, { goal_id: of, field }); const one = field !== 'step';
  return <div>
    <div className="cpw-label"><p className="cl-ff-label l-m0">{label}</p><SuggestButton words goal={of} field={field} name={`Suggest: ${label}`} /></div>
    {!(writing && one) && children}
    <Making place={{ goal_id: of, field }} />
    <DraftWaiting of={of} field={field} draft={draft} change={change} />
  </div>;
}

const Words = ({ label, value, onChange, hint, focus, disabled }: { label: string; value: string; onChange: (v: string) => void; hint?: string; focus?: boolean; disabled: boolean }) =>
  <Input.TextArea key={disabled ? 'read' : 'write'} aria-label={label} autoSize={{ minRows: 1, maxRows: 12 }} value={value} placeholder={disabled ? 'Not recorded' : hint} autoFocus={focus} disabled={disabled} onChange={(e) => onChange(e.target.value)} />;

export function DraftWrite({ x, area, number, part, draft, change }: { x: Suggestion; /** Its topic, as the list names it. */ area: string; number: number; part: Part; draft: Draft; change: (d: Partial<Draft>) => void }) {
  const t = useTools(); const phone = useSize() === 'phone'; const name = useWhoName(); const levels = t.view.levels; const off = !t.edit;
  const put = { draft, change, of: x.id };
  const step = (i: number, d: Partial<Draft['steps'][number]>) => change({ steps: draft.steps.map((v, j) => (j === i ? { ...v, ...d } : v)) });
  const act = (i: number, d: Partial<Draft['actions'][number]>) => change({ actions: draft.actions.map((v, j) => (j === i ? { ...v, ...d } : v)) });
  const drop = (i: number) => change({ actions: draft.actions.filter((_, j) => j !== i) });
  // The actions keep to their steps when a step before them goes.
  const dropStep = (i: number) => change({ steps: draft.steps.filter((_, j) => j !== i), actions: draft.actions.map((a) => ({ ...a, step: !a.step || a.step === i + 1 ? undefined : a.step > i + 1 ? a.step - 1 : a.step })) });
  const line = (a: Draft['actions'][number], i: number) => <li key={i} className={a.date && a.date === draft.steps[(a.step ?? 0) - 1]?.date ? 'cpw-action is-same' : 'cpw-action'}>
    <Words label={`Action ${i + 1}`} value={a.what} hint="What is done" focus={!a.what} disabled={off} onChange={(what) => act(i, { what })} />
    <span className="cpw-who">{a.who === 'outside_provider' ? <span className="cpw-nobody" aria-hidden><Icon name="office" /></span> : <Face name={name(a.who)} size="small" />}
      <Select aria-label={`Action ${i + 1}: assigned to`} variant="borderless" popupMatchSelectWidth={false} suffix={null} disabled={off} value={a.who} options={WHO.map((w) => ({ value: w.value, label: name(w.value) }))} onChange={(who) => act(i, { who })} /></span>
    <Day label={`Action ${i + 1}: due date`} on={!off} value={a.date} save={(date) => act(i, { date })} />
    {!off && <Remove label={`Remove action ${i + 1}`} onClick={() => drop(i)} />}
  </li>;
  const addRow = (n?: number) => !off && <Button type="text" className="cpw-more" icon={<Icon name="plus" />} onClick={() => change({ actions: [...draft.actions, { what: '', who: 'staff', date: n ? draft.steps[n - 1]?.date ?? null : null, step: n }] })}>Add action</Button>;
  const actions = draft.actions.map((a, i) => ({ a, i })); const loose = actions.filter(({ a }) => !a.step || !draft.steps[a.step - 1]);
  if (part === 'steps') return <div className="cpw-write">
    <h2 className="cpw-goal">{draft.value || `Goal ${number}`}</h2>
    <Field label="Steps" field="step" {...put}>
      {draft.steps.map((v, n) => <div className="cpw-step ss-box" key={n}>
        <div className="cpw-stephead">
          <Words label={`Step ${n + 1}`} value={v.text} hint="What is reached" focus={!v.text} disabled={off} onChange={(text) => step(n, { text })} />
          <Day label={`Step ${n + 1}: due date`} on={!off} value={v.date} save={(date) => step(n, { date })} />
          {!off && <Remove label={`Remove step ${n + 1}`} onClick={() => dropStep(n)} />}
        </div>
        <ul>{actions.filter(({ a }) => a.step === n + 1).map(({ a, i }) => line(a, i))}</ul>
        {addRow(n + 1)}
      </div>)}
      {loose.length > 0 && <div className="cpw-step ss-box">{draft.steps.length > 0 && <p className="cpw-loose">Actions without a step</p>}<ul>{loose.map(({ a, i }) => line(a, i))}</ul>{addRow()}</div>}
      {!off && <Button className="cpw-addstep" shape="round" icon={<Icon name="plus" />} onClick={() => change({ steps: [...draft.steps, { text: '', date: draft.date }] })}>Add step</Button>}
    </Field>
  </div>;
  return <div className="cpw-write">
    <div className="cpw-title"><h2>{phone && area ? area : `Goal ${number}${area ? `: ${area}` : ''}`}</h2>{!phone && <SuggestButton pill goal={x.id}>Suggest this goal</SuggestButton>}</div>
    <Making place={{ goal_id: x.id }} />
    <Field label={levels.goal.label} field="goal" {...put}><Words label={levels.goal.label} value={draft.value} disabled={off} onChange={(value) => change({ value })} /></Field>
    {levels.need.shown && <Field label="Reason" field="reason" {...put}><Words label="Reason" value={draft.reason} disabled={off} onChange={(reason) => change({ reason })} /></Field>}
    <Field label="How we will know it is working" field="measurable" {...put}><Words label="How we will know it is working" value={draft.measurable} disabled={off} onChange={(measurable) => change({ measurable })} /></Field>
    <Field label="Due date" field="due_date" {...put}><Spans value={draft.date} disabled={off} onChange={(date) => change({ date })} /></Field>
  </div>;
}
