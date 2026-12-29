// The AI on the writing page: a button by each field, by the goal and by the plan, and what it proposes waiting beside its place until the person
// uses, changes or dismisses it (platform/Suggested). The server plans from everything on file (api ai/plan-suggest). “Ask” fills the same places.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { App } from 'antd';
import { formatDate } from '../../../lib/format';
import { Suggested, type SuggestedSource } from '../../../platform/Suggested';
import { AiButton } from '../../ai/AiButton';
import { useAssistant } from '../../assistant/Panel';
import { act } from '../../cards/data';
import { errorText } from '../api';
import { saveRow, type GoalRow, type PlanView } from './data';
import { useTools } from './Slots';

export type SuggestField = 'goal' | 'reason' | 'due_date' | 'step' | 'action' | 'assignee' | 'new_goal';
export interface Suggestion {
  id: string; goal_id: string | null; field: SuggestField; value: string; why: string; sources: SuggestedSource[]; made_from: string; date?: string | null; action_id?: string | null;
  who?: { responsible_type: string; responsible_user_id: string | null; name: string } | null;
  goal?: { domain: string; problem: string | null; measurable: string | null; objectives: string[]; actions: Array<{ what: string; who: string }> } | null;
}
const HEADS: Record<SuggestField, string> = { goal: 'Suggested goal', reason: 'Suggested reason', due_date: 'Suggested due date', step: 'Suggested step', action: 'Suggested action', assignee: 'Suggested person', new_goal: 'Suggested new goal' };

export function useSuggestions(planId: string) {
  const on = useAssistant().data?.problem === null; const client = useQueryClient(); const { message } = App.useApp();
  const key = ['assistant', 'plan-suggestions', planId];
  const q = useQuery({ queryKey: key, queryFn: () => act<{ suggestions: Suggestion[] }>('list_plan_suggestions', { plan_id: planId }), enabled: on });
  const ask = useMutation({
    mutationFn: (v: { goal_id?: string; field?: SuggestField }) => act<{ added: number; suggestions: Suggestion[] }>('suggest_for_plan', { plan_id: planId, ...v }),
    onSuccess: (r) => { client.setQueryData(key, { suggestions: r.suggestions }); if (!r.added) void message.info('Nothing to suggest from what is on file.'); },
    onError: (e) => void message.error(errorText(e)),
  });
  const gone = async (s: Suggestion, used: boolean) => { await act('decide_plan_suggestion', { id: s.id, used }); client.setQueryData<{ suggestions: Suggestion[] }>(key, (was) => ({ suggestions: (was?.suggestions ?? []).filter((x) => x.id !== s.id) })); };
  return { on, list: q.data?.suggestions ?? [], ask, gone };
}

/** The button by a field, a goal or the plan. */
export function SuggestButton({ goal, field, children = 'Suggest', name }: { goal?: string; field?: SuggestField; children?: string; /** What a screen reader calls it. */ name?: string }) {
  const t = useTools(); const s = useSuggestions(t.view.plan.id);
  if (!s.on || !t.edit) return null;
  return <AiButton type="text" size="small" aria-label={name} loading={s.ask.isPending} onClick={() => void t.run(() => s.ask.mutateAsync({ goal_id: goal, field }))}>{children}</AiButton>;
}

/** Writes what was kept into the plan, the same way as typing it would. */
const apply = (view: PlanView, s: Suggestion, goal: GoalRow | undefined, value: string) => {
  const plan = view.plan;
  if (s.field === 'new_goal') return act('start_care_plan', { episode_id: plan.episode_id, care_plan_id: plan.id, goals: [{ domain: s.goal!.domain, text: value, problem: s.goal!.problem, measurable: s.goal!.measurable, objectives: s.goal!.objectives.map((text) => ({ text })), interventions: s.goal!.actions.map((a) => ({ description: a.what, responsible_type: a.who })) }] });
  if (!goal) throw new Error('This goal is no longer on the plan. Dismiss the suggestion.');
  if (s.field === 'goal') return saveRow('care_plan_goal', goal.id, { goal: value });
  if (s.field === 'reason') return saveRow('care_plan_goal', goal.id, { problem: value });
  if (s.field === 'due_date') return saveRow('care_plan_goal', goal.id, { target_date: s.date });
  if (s.field === 'step') return saveRow('care_plan_goal', goal.id, { objectives: [...(goal.objectives ?? []), { text: value, status: 'not_started' }] });
  const who = s.who ? { responsible_type: s.who.responsible_type, responsible_user_id: s.who.responsible_user_id, responsible_name: null, care_team_member_id: null } : {};
  if (s.field === 'action') return saveRow('care_plan_intervention', undefined, { care_plan_id: plan.id, member_id: plan.member_id, goal_id: goal.id, description: value, ...who });
  return saveRow('care_plan_intervention', s.action_id!, who);
};

/** What waits for one place of the page. */
export function Waiting({ goal, field, action }: { goal?: GoalRow; field: SuggestField; action?: string }) {
  const t = useTools(); const s = useSuggestions(t.view.plan.id);
  if (!t.edit) return null;
  const mine = s.list.filter((x) => x.field === field && (field === 'new_goal' || x.goal_id === goal?.id) && (field !== 'assignee' || x.action_id === action));
  return <>{mine.map((x) => {
    const shown = x.field === 'due_date' ? formatDate(x.date) : x.field === 'assignee' ? x.who?.name ?? x.value : x.value;
    return (
      <Suggested key={x.id} label={HEADS[x.field]} value={shown} why={x.why} sources={x.sources} fixed={x.field === 'due_date' || x.field === 'assignee'}
        onUse={(value) => t.run(async () => { await apply(t.view, x, goal, value); await s.gone(x, true); })} onDismiss={() => t.run(() => s.gone(x, false))}>
        {x.field === 'action' && x.who && <p className="sg-why">Assigned to: {x.who.name}</p>}
        {x.goal && <ul className="sg-why">{x.goal.problem && <li>Reason: {x.goal.problem}</li>}{x.goal.objectives.map((o) => <li key={o}>Step: {o}</li>)}{x.goal.actions.map((a) => <li key={a.what}>Action: {a.what}</li>)}</ul>}
      </Suggested>);
  })}</>;
}
