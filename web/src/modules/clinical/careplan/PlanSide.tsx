// Beside the care plan: the one next step with its button, whom the plan was given to, its versions and how far the goals are. Under the page on a small screen.
import { Button, Dropdown, Progress, Space } from 'antd';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { formatDate, formatDateTime } from '../../../lib/format';
import { memberAddress } from '../../../lib/member-places';
import { useMeta } from '../../../lib/meta';
import { Icon } from '../../../ui/Icon';
import { Side } from '../../../ui/Page';
import { cPost, useToday } from '../api';
import { usePickLabel } from '../shared';
import { useAssessmentState, type MissingAssessment } from './assessment-state';
import { gathered, isOpenGoal, overdue, SHARED_WAYS, type GoalRow, type PlanView } from './data';
import { Why } from '../../../platform/Why';

type Run = (work: () => Promise<unknown>, done?: string) => Promise<boolean>;
const step = (title: ReactNode, detail?: ReactNode, tone?: 'late' | 'warn') => <p className={`pl-step${tone ? ` is-${tone}` : ''}`}>{tone && <Icon name={tone === 'late' ? 'late' : 'warning'} />}<span><b>{title}</b>{detail && <span>{detail}</span>}</span></p>;

const see = (selector: string) => { const el = document.querySelector<HTMLElement>(`.pl ${selector}`); el?.scrollIntoView({ behavior: 'smooth', block: 'center' }); };
/** What is missing, as the way to where it is put right. */
/** The goal that a line of what is missing speaks of. */
export const goalNamed = (view: PlanView, words: string) => view.goals.find((g) => words.startsWith(`“${g.goal.trim().length <= 60 ? g.goal.trim() : g.goal.trim().slice(0, 60).replace(/\s+\S*$/, '')}`));
const Go = () => <Icon name="right" />;
export function Fix({ words, view, shown = words, assessment, onGoal }: { words: string; view: PlanView; shown?: string; assessment: MissingAssessment | null; onGoal?: (goal: PlanView['goals'][number]) => void }) {
  if (/assessment/i.test(words)) return assessment ? <>{assessment.to ? <Link to={assessment.to}>{assessment.title}<Go /></Link> : assessment.title}<span className="pl-line">{assessment.why}</span></> : <Link to={memberAddress(String(view.plan.member_id), 'assessments')}>{shown}<Go /></Link>;
  const goal = goalNamed(view, words); const to = goal && /another wording/.test(words) ? `[data-part="care_plan_goal:${goal.id}:goal"] ~ .is-steps` : goal ? `[data-part="care_plan_goal:${goal.id}:goal"]` : /participation/i.test(words) ? '.is-participation' : /suggestion/i.test(words) ? '.dc-insertion, .dc-deletion' : /area/i.test(words) ? '.pl-missing' : '.pl-add.is-goal';
  // The member’s words of a goal stand in its form and nowhere on the page: the line opens that form.
  if (goal && onGoal && /member’s words/.test(words)) return <button type="button" className="pl-fix" onClick={() => onGoal(goal)}>{shown}<Go /></button>;
  return <button type="button" className="pl-fix" onClick={() => see(to)}>{shown}<Go /></button>;
}


/** What one line of the server asks for, as the act a person does: "Choose a core service", for the goal it belongs to. */
const ACT: Array<[RegExp, string]> = [[/at least one ECM core service/i, 'Choose a core service'], [/add at least one action/i, 'Add a first action'], [/choose the area of need/i, 'Choose the area of need'], [/target date is before/i, 'Set a target date after the start'], [/^Add at least one goal/i, 'Add the first goal'], [/^Member participation/i, 'Say whether the member helped make the plan']];
export const actOf = (words: string) => ACT.find(([is]) => is.test(words))?.[1] ?? `${words.charAt(0).toUpperCase()}${words.slice(1).replace(/\.$/, '')}`;
/** The same line in short, for the list beside the plan: the goal is named by where the line leads. */
export const short = (words: string) => { const areas = /^For each area,.*?: (.+?)\.?$/s.exec(words)?.[1]?.split(', ').length; if (areas) return areas === 1 ? 'Go through the last area of need' : `Go through ${areas} more areas of need`; return actOf(/^(?:“.*”|\d+ goals): (.+)$/s.exec(words)?.[1] ?? words); };

/** What this version needs now, and what only the member can clear up. */
export function PlanNext({ view, blockers, soon, asks, waitsFor, signs, onGoal, act }: { /** The button of this step. */ act?: ReactNode; /** That button asks for the signature: it is not said a second time. */ signs?: boolean; /** Sent back: its author changes it, and this person reads along. */ waitsFor?: string | null; view: PlanView; blockers: string[]; soon: boolean; asks: ReactNode[]; onGoal?: (goal: PlanView['goals'][number]) => void }) {
  const { plan, review } = view; const { personName } = useMeta(); const today = useToday();
  const late = view.goals.filter((g) => isOpenGoal(g) && overdue(g.target_date, today)).length;
  /* The assessment is one thing to do, however many rules ask for it. */ const todo = gathered(blockers.filter((x, i) => !/assessment/i.test(x) || blockers.findIndex((y) => /assessment/i.test(y)) === i)); const waits = blockers.some((b) => /assessment/i.test(b)); const assessment = useAssessmentState(waits ? { id: String(plan.episode_id), member_id: plan.member_id } : undefined, view.head.member ?? 'the member').missing;
  const next = waitsFor ? step(`${waitsFor} changes the plan and sends it again`, plan.returned_at ? `Returned ${formatDateTime(plan.returned_at)}` : undefined) : view.can.edit ? (blockers.length ? <><ul className="pl-todo">{todo.map((b) => <li key={b.words}><Fix words={b.first} shown={short(b.words)} view={view} assessment={assessment} onGoal={onGoal} /></li>)}</ul><div className="pl-why"><Why rule="care_plan.complete" /></div></> : step('Ready to submit', plan.member_signed_at || plan.member_declined_signature ? 'The plan is complete' : 'The member has not signed yet. That can follow later.'))
    : plan.status === 'in_review' ? (view.can.approve ? step('Read the plan, then approve or return it', `Submitted by ${personName(plan.submitted_by)} on ${formatDateTime(plan.submitted_at)}`) : step(plan.reviewer_id ? `${personName(plan.reviewer_id)} approves or returns it` : 'A supervisor approves or returns it', `Submitted ${formatDateTime(plan.submitted_at)}`))
    : plan.status === 'active' ? (review.overdue ? step('Review the plan with the member', `Was due ${formatDate(review.due)}`, 'late') : soon ? step('Review the plan with the member', `Due ${formatDate(review.due)}`, 'warn') : !plan.member_signed_at && !plan.member_declined_signature ? (signs ? null : step('Get the member’s signature', <span className="pl-wide">The plan is approved. The member has not signed it.</span>)) : step(review.due ? `Review the plan by ${formatDate(review.due)}` : 'No review date', review.due ? undefined : 'Record a review to set one'))
    : plan.status === 'superseded' ? step('A newer version is in effect', plan.superseded_on ? `Since ${formatDate(plan.superseded_on)}` : undefined) : null;
  return (
    <>
      {(next || act || late > 0) && <div className="pl-next" tabIndex={-1}><Side title={view.can.edit && !waitsFor && todo.length ? (todo.length === 1 ? '1 thing to do before you submit' : `${todo.length} things to do before you submit`) : next || act ? 'Next step' : 'Needs attention'}>{next}{late > 0 && step(<button type="button" className="pl-fix" onClick={() => see(`[data-part="care_plan_goal:${view.goals.find((g) => isOpenGoal(g) && overdue(g.target_date, today))!.id}:goal"]`)}>{late === 1 ? '1 goal is past its target date' : `${late} goals are past their target date`}</button>, undefined, 'late')}{view.head.due && plan.status !== 'active' && step(`Due ${formatDate(view.head.due)}`, 'Health plan timing, not yet confirmed', view.head.due < today ? 'late' : undefined)}{act && <div className="l-flex l-wrap l-g8 l-mt12">{act}</div>}</Side></div>}
      {asks.length > 0 && <Side title="Ask the member">{asks.map((a, i) => <div key={i} className="pl-ask">{a}</div>)}</Side>}
    </>
  );
}

export function PlanRest({ view, run, onOpenPlan, onCompare, onRecord, onSend }: { onSend: () => void; view: PlanView; run: Run; onOpenPlan: (id: string) => void; onCompare: () => void; onRecord: (g: GoalRow) => void }) {
  const { plan } = view; const { can } = useMeta(); const label = usePickLabel(); const current = !['superseded', 'closed'].includes(plan.status);
  return (
    <>
      {view.goals.some((g) => Number(g.progress_pct ?? 0) > 0 || g.status === 'met') && <Side title="Progress"><ul className="pl-progress">{view.goals.map((g, i) => { const pct = Math.round(Number(g.progress_pct ?? 0)); const words = <><span>Goal {i + 1}</span><span>{g.status === 'met' ? 'Met' : `${pct}%`}</span><Progress percent={pct} size="small" showInfo={false} aria-label={`Goal ${i + 1}: ${pct} percent`} /></>; return <li key={g.id}>{plan.status === 'active' && can('care_plan_goal.edit') ? <button type="button" title={`Record progress: ${g.goal}`} onClick={() => onRecord(g)}>{words}</button> : <div title={g.goal}>{words}</div>}</li>; })}</ul></Side>}
      {(plan.status === 'active' || Boolean(plan.summary_shared_at)) && <Side title="Member copy" extra={can('feature.print') && <Link to={`/care-plans/${plan.id}/print`}>Print</Link>}>
        {plan.summary_shared_at ? step(String(plan.summary_shared_how), formatDateTime(plan.summary_shared_at)) : step('Not given yet')}
        <Space wrap size={8}>{plan.status === 'active' && can('care_plan.edit') && <Button data-saves size="small" onClick={onSend}>Send summary</Button>}
        {current && can('care_plan.edit') && <Dropdown trigger={['click']} menu={{ items: SHARED_WAYS.map((how) => ({ key: how, label: how, onClick: () => void run(() => cPost(`/care-plans/${plan.id}/summary-shared`, { how }), 'Recorded') })) }}><Button data-saves size="small">Record delivery<Icon name="down" size={12} /></Button></Dropdown>}</Space>
      </Side>}
      {view.versions.length > 1 && <Side title="Versions" extra={<Button type="link" size="small" onClick={onCompare}>Compare</Button>}>
        <ul className="pl-versions">{view.versions.map((v) => <li key={v.id} aria-current={v.id === plan.id ? 'true' : undefined}>{v.id === plan.id ? <b>Version {v.version}</b> : <button type="button" onClick={() => onOpenPlan(v.id)}>Version {v.version}</button>}<span>{v.approved_at ? `Approved ${formatDate(v.approved_at)}${v.superseded_on ? `, replaced ${formatDate(v.superseded_on)}` : ''}` : label('care_plan_status', v.status)}</span>{v.change_reason && <span>{v.change_reason}</span>}</li>)}</ul>
      </Side>}
    </>
  );
}
