// A plan that is not being written is read as goals, one card each: closed to its name and what comes next, open to why, how we will know, and the steps with who does what.
// The first one is open. Drawn in design/member-pages (careplan_*). Precedents on Mobbin (2026-12-29): Asana's and Lattice's goal overviews.
import { useState, type ReactNode } from 'react';
import { formatDate } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { quoted } from '../../../lib/quote';
import { whole } from '../../../ui/whole';
import { Face } from '../../../ui/Face';
import { Icon } from '../../../ui/Icon';
import { Status } from '../../../ui/Page';
import { useToday } from '../api';
import { usePickLabel } from '../shared';
import { Beside, type Proposals } from './ai';
import { isOpenGoal, OBJECTIVE_STATUS, overdue, responsibleText, underSteps, type ActionRow, type GoalRow, type Objective, type PlanView } from './data';

const day = (value: unknown) => String(value).slice(0, 10);
/** A date within the coming months is said without its year. */
const near = (value: string, today: string) => (Math.abs(Date.parse(day(value)) - Date.parse(today)) < 300 * 86_400_000 ? formatDate(value).replace(/,? \d{4}$/, '') : formatDate(value));
/** An action is done by the day of the step it gets done, whatever its own day says. */
const actionDay = (a: ActionRow, step?: Objective) => (a.due_date && step?.target_date && day(a.due_date) > day(step.target_date) ? step.target_date : a.due_date);
const byDay = (x: string | null | undefined, y: string | null | undefined) => (x ? day(x) : '9999').localeCompare(y ? day(y) : '9999');

/** Goals still worked on first, each group by its due date; a goal without a date stands last. */
const inOrder = (goals: GoalRow[]) => [...goals].sort((a, b) => Number(isOpenGoal(b)) - Number(isOpenGoal(a)) || byDay(a.target_date, b.target_date));
/** The goal that is due next, when that is within a month from the agency's today. One already past says so by its color. */
function dueSoon(goals: GoalRow[], today: string): string | undefined {
  const end = new Date(`${today}T00:00:00Z`); end.setUTCMonth(end.getUTCMonth() + 1);
  const until = end.toISOString().slice(0, 10);
  return inOrder(goals).find((g) => isOpenGoal(g) && g.target_date && day(g.target_date) >= today && day(g.target_date) <= until)?.id;
}

interface Props { view: PlanView; onRate?: (goal: GoalRow, step: number) => void; proposals: Proposals }

function Actions({ view, list, step }: { view: PlanView; list: ActionRow[]; step?: Objective }) {
  const label = usePickLabel(); const { personName } = useMeta(); const today = useToday();
  const member = view.head.member ?? view.levels.need.label;
  const who = (a: ActionRow) => (a.responsible_type === 'member' ? view.head.member ?? label('responsible_type', 'member') : responsibleText(a, personName, (v) => label('responsible_type', v)));
  const seen = new Set<string>();
  const rows = [...list].sort((a, b) => byDay(actionDay(a, step), actionDay(b, step))).filter((a) => { const key = `${who(a)}|${a.description.trim().toLowerCase().replace(/\.$/, '')}`; if (seen.has(key)) return false; seen.add(key); return true; });
  if (!rows.length) return null;
  return (
    <ul className="pr-actions" aria-label={`${view.levels.action.label}, ${member}`}>{rows.map((a) => {
      const due = actionDay(a, step); const when = a.status === 'done' ? 'Done' : due ? near(due, today) : a.frequency ?? ''; const name = who(a);
      const person = a.responsible_type === 'member' || (a.responsible_type === 'staff' && Boolean(a.responsible_user_id)) || Boolean(a.responsible_name);
      return (
        <li key={a.id}>
          {person ? <Face name={a.responsible_type === 'member' ? name : String(a.responsible_user_id ? name : a.responsible_name)} size="small" /> : <span className="pr-org" aria-hidden><Icon name="office" size={12} /></span>}
          <span className="pr-who">{name}</span>
          <span className="pr-what">{a.description.replace(/\.$/, '')}</span>
          <span className="pr-when">{when}</span>
          <span className="pr-under">{[name, when].filter(Boolean).join(', ')}</span>
        </li>
      );
    })}</ul>
  );
}

function Goal({ view, goal, open, toggle, onRate, proposals, soon }: Props & { goal: GoalRow; open: boolean; toggle: () => void; soon: boolean }) {
  const label = usePickLabel(); const today = useToday();
  const actions = goal.interventions.filter((x) => x.status !== 'cancelled');
  const steps = view.levels.objective.shown ? goal.objectives ?? [] : [];
  const { under, other } = underSteps(steps, actions);
  const order = steps.map((_, i) => i).sort((a, b) => byDay(steps[a]!.target_date, steps[b]!.target_date));
  const next = isOpenGoal(goal) ? order.map((i) => steps[i]!).find((o) => o.status !== 'met') : undefined;
  const late = isOpenGoal(goal) && overdue(goal.target_date, today); const pct = Math.round(Number(goal.progress_pct ?? 0));
  const words = goal.member_words && goal.member_words.trim() !== view.plan.member_words?.trim() ? goal.member_words : null;
  return (
    <article className={open ? 'ss-box pr-goal is-open' : 'ss-box pr-goal'} data-part={`care_plan_goal:${goal.id}:goal`}>
      <h3>
        <button type="button" aria-expanded={open} onClick={toggle}>
          <span className="pr-title">{goal.goal}{!open && next && (overdue(next.target_date, today) ? <small className="pr-next is-late"><b>{whole(`Late since ${near(next.target_date!, today)}`)}</b><span>: {whole(next.text)}</span></small> : <small className="pr-next">{whole(next.target_date ? `Next, by ${near(next.target_date, today)}: ` : 'Next: ')}{whole(next.text)}</small>)}</span>
          <span className={late ? 'pr-due is-late' : soon ? 'pr-due is-soon' : 'pr-due'}>{goal.target_date ? `Due ${soon ? 'soon, ' : ''}${formatDate(goal.target_date)}` : 'No due date'}</span>
          <Icon name={open ? 'up' : 'down'} size={16} />
        </button>
      </h3>
      {(goal.status !== 'not_started' || pct > 0 || goal.withheld) && <p className="pr-state">
        {goal.status !== 'not_started' && <Status tone={goal.status === 'met' ? 'good' : 'info'}>{label('goal_status', goal.status)}</Status>}
        {pct > 0 && <span>{pct}%</span>}
        {goal.withheld && <span><Icon name="lock" size={12} />Not in the member’s copy</span>}
      </p>}
      {open && <div className="pr-body">
        <div className="pr-why">
          {view.levels.need.shown && goal.problem && <><h4>Reason</h4><p>{goal.problem}</p></>}
          {words && <><h4>Member’s words</h4><p>{quoted(words)}</p></>}
        </div>
        <div className="pr-steps">
          {order.length > 0 && <ol>{order.map((i) => { const o = steps[i]!; const stepLate = o.status !== 'met' && isOpenGoal(goal) && overdue(o.target_date, today); const met = o.status === 'met'; const state = OBJECTIVE_STATUS.find((s) => s.value === (o.status ?? 'not_started'))?.label ?? '';
            return (
              <li key={o.id ?? i}>
                {onRate ? <button type="button" className={met ? 'pr-mark is-met' : 'pr-mark'} aria-label={`Rate this step, ${state}: ${o.text}`} onClick={() => onRate(goal, i)}>{met && <Icon name="check" size={12} />}</button>
                  : <span className={met ? 'pr-mark is-met' : 'pr-mark'} role="img" aria-label={state}>{met && <Icon name="check" size={12} />}</span>}
                <p className="pr-step">{o.text}{o.status && !['not_started', 'met'].includes(o.status) && <small>{state}</small>}</p>
                <span className={stepLate ? 'pr-by is-late' : 'pr-by'}>{o.target_date ? near(o.target_date, today) : ''}</span>
                <Actions view={view} list={under[i]!} step={o} />
              </li>
            ); })}</ol>}
          {other.length > 0 && <div className="pr-other"><h4>{order.length ? `Other ${view.levels.action.label.toLowerCase()}s` : `${view.levels.action.label}s`}</h4><Actions view={view} list={other} /></div>}
          <Beside p={proposals} goalId={goal.id} />
        </div>
        {(goal.measurable || goal.relevant) && <div className="pr-more">
          {goal.measurable && <><h4>How we will know it is working</h4><p>{goal.measurable}</p></>}
          {goal.relevant && <div className="pr-staff"><h4>For staff</h4><p>{goal.relevant}</p></div>}
        </div>}
      </div>}
    </article>
  );
}

export function PlanRead({ view, onRate, proposals }: Props) {
  // The first goal is open until somebody opens or closes one.
  const [chosen, setChosen] = useState<Record<string, boolean>>({});
  const isOpen = (g: GoalRow, i: number) => chosen[g.id] ?? i === 0;
  const today = useToday(); const soon = dueSoon(view.goals, today);
  const extra: ReactNode = <Beside p={proposals} goalId={null} />;
  return (
    <div className="pr-goals">
      {inOrder(view.goals).map((g, i) => <Goal key={g.id} soon={g.id === soon} view={view} goal={g} open={isOpen(g, i)} toggle={() => setChosen((was) => ({ ...was, [g.id]: !isOpen(g, i) }))} onRate={onRate} proposals={proposals} />)}
      {extra}
      {!view.goals.length && <p className="l-quiet">No goals.</p>}
    </div>
  );
}
