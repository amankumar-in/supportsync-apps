// A plan that is not being written is read at a glance: each goal a card, side by side, with its steps and actions. What comes next, with its button,
// stands beside them; who agreed and who is in the team follow underneath. Precedents on Mobbin (2026-12-29): Asana's and Lattice's goal overviews.
import { Button, Progress } from 'antd';
import type { ReactNode } from 'react';
import { formatDate } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { Icon } from '../../../ui/Icon';
import { Status } from '../../../ui/Page';
import { useToday } from '../api';
import { Beside, type Proposals } from './ai';
import { usePickLabel } from '../shared';
import { isOpenGoal, OBJECTIVE_STATUS, overdue, responsibleText, underSteps, type ActionRow, type GoalRow, type PlanView } from './data';

const WORDS = [['member_words', 'Member’s words'], ['summary', 'Summary'], ['preferences', 'Preferences'], ['culture', 'Culture, language and beliefs'], ['strengths', 'Strengths'], ['barriers', 'Barriers'], ['graduation', 'Graduation criteria']] as const;

function Goal({ view, goal, n, onRecord, proposals }: { view: PlanView; goal: GoalRow; n: number; onRecord?: (goal: GoalRow) => void; proposals: Proposals }) {
  const label = usePickLabel(); const { personName } = useMeta(); const today = useToday(); const late = isOpenGoal(goal) && overdue(goal.target_date, today); const pct = Math.round(Number(goal.progress_pct ?? 0));
  const actions = goal.interventions.filter((x) => x.status !== 'cancelled');
  const steps = view.levels.objective.shown ? goal.objectives ?? [] : [];
  const { under, other } = underSteps(steps, actions);
  const line = (a: ActionRow) => <li key={a.id}>{a.status === 'done' ? <Icon name="ok" /> : <span aria-hidden>•</span>}<span>{a.description}<small>{[responsibleText(a, personName, (v) => label('responsible_type', v)), a.frequency, a.due_date && `due ${formatDate(a.due_date)}`].filter(Boolean).join(', ')}</small></span></li>;
  return (
    <article className="ss-box pl-goalcard" data-part={`care_plan_goal:${goal.id}:goal`}>
      <p className="pl-over"><span>{view.levels.goal.label} {n}, {label('care_domain', goal.domain)}</span>{(['active', 'superseded', 'closed'].includes(view.plan.status) || goal.status !== 'not_started') && <Status tone={goal.status === 'met' ? 'good' : goal.status === 'not_started' ? 'none' : 'info'}>{label('goal_status', goal.status)}</Status>}</p>
      <h3>{goal.goal}</h3>
      {goal.member_words && <p className="pl-said">“{goal.member_words}”</p>}
      <p className={late ? 'pl-late' : 'l-quiet l-m0'}>{late && <Icon name="late" />}{goal.target_date ? `Due ${formatDate(goal.target_date)}` : 'No due date'}</p>
      {pct > 0 && <Progress percent={pct} size="small" aria-label={`${pct} percent`} />}
      {steps.length > 0 && <><h4>Steps</h4><ul>{steps.map((o, i) => <li key={i} className={o.status === 'met' ? 'is-met' : undefined}><Icon name={o.status === 'met' ? 'ok' : 'todo'} /><div>{o.text}<small>{[o.target_date && `By ${formatDate(o.target_date)}`, o.status && o.status !== 'not_started' && OBJECTIVE_STATUS.find((s) => s.value === o.status)?.label].filter(Boolean).join(', ')}</small>{under[i]!.length > 0 && <ul>{under[i]!.map(line)}</ul>}</div></li>)}</ul></>}
      {other.length > 0 && <><h4>{other.length < actions.length ? 'Other actions' : 'Actions'}</h4><ul>{other.map(line)}</ul></>}
      <Beside p={proposals} goalId={goal.id} />
      {onRecord && <Button className="pl-record" onClick={() => onRecord(goal)}>Record progress</Button>}
    </article>
  );
}

export function PlanRead({ view, next, foot, rest, onRecord, proposals }: { view: PlanView; proposals: Proposals; /** What to do now, with its button. */ next: ReactNode; foot: ReactNode; rest: ReactNode; onRecord?: (goal: GoalRow) => void }) {
  const words = WORDS.filter(([key]) => view.plan[key]);
  return (
    <div className="pl-read">
      <div className="pl-now pg-side ss-box pl-more-box">{next}</div>
      <div className="pl-readmain">
        {proposals.bar}
        <div className="pl-goals">{view.goals.map((g, i) => <Goal key={g.id} view={view} goal={g} n={i + 1} onRecord={onRecord} proposals={proposals} />)}</div>
        <Beside p={proposals} goalId={null} />
        {!view.goals.length && <p className="l-quiet">No goals.</p>}
        {words.length > 0 && <section className="ss-box pl-more-box pl-wordsbox">{words.map(([key, title]) => <div key={key}><h4>{title}</h4><p className="l-pre l-m0">{view.plan[key]}</p></div>)}</section>}
        <section className="ss-box pl-more-box">{foot}</section>
      </div>
      <div className="pl-rest pg-side ss-box pl-more-box">{rest}</div>
    </div>
  );
}
