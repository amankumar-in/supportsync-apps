// The AI on the writing page: a button by each field, by the goal and by the plan, and what it proposes waiting beside its place until the person
// uses, changes or dismisses it (platform/Suggested). The server plans from everything on file (api ai/plan-suggest). “Ask” fills the same places.
import { useIsMutating, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Input, Select } from 'antd';
import dayjs from 'dayjs';
import { useState } from 'react';
import { count, formatDate } from '../../../lib/format';
import { firstName } from '../../../lib/to-you';
import { DateInput } from '../../../platform/FieldInput';
import { AiWorking } from '../../../platform/AiWorking';
import { Suggested, type SuggestedSource } from '../../../platform/Suggested';
import { Spark } from '../../assistant/Panel';
import { AiButton } from '../../ai/AiButton';
import { useAssistant } from '../../assistant/Panel';
import { act } from '../../cards/data';
import { errorText, useToday } from '../api';
import { usePickLabel } from '../shared';
import { saveRow, type GoalRow, type PlanView, stepId } from './data';
import { useTools } from './Slots';

export type SuggestField = 'goal' | 'reason' | 'due_date' | 'step' | 'action' | 'assignee' | 'core_services' | 'member_words' | 'found' | 'new_goal';
export interface Suggestion {
  id: string; goal_id: string | null; field: SuggestField; value: string; why: string; sources: SuggestedSource[]; made_from: string; date?: string | null; action_id?: string | null; /** For a suggested action: the number of the goal’s step it gets done. */ step?: number; /** Lines that could not be checked against the record. */ doubts?: Array<{ line: string; why: string }>;
  who?: { responsible_type: string; responsible_user_id: string | null; name: string } | null;
  core_services?: Array<{ value: string; label: string }>; member_words?: { text: string; from: string } | null; findings?: Array<{ label: string; quote: string | null; path: string | null }>;
  goal?: { domain: string; area?: string; problem: string | null; measurable: string | null; objectives: string[]; step_dates?: string[]; actions: Array<{ what: string; who: string; date?: string | null; step?: number }> } | null;
}
const HEADS: Record<SuggestField, string> = { goal: 'Suggested goal', reason: 'Suggested reason', due_date: 'Suggested due date', step: 'Suggested step', action: 'Suggested action', assignee: 'Suggested person', new_goal: 'Suggested new goal', core_services: 'ECM core services', member_words: 'What the member said', found: 'What the assessment found' };
/** Taken as they stand: they are words and facts of the record. */
const AS_IS: SuggestField[] = ['due_date', 'assignee', 'core_services', 'member_words', 'found'];

/** One press of a button: for the whole plan, a goal or a field. */
interface Ask { goal_id?: string | null; field?: SuggestField | null; ask?: string | null; more?: boolean }
interface Working extends Ask { answering: boolean; added: number; phase?: 'reading' | 'waiting' | 'writing' | 'rest'; seconds?: number }
interface Listed { suggestions: Suggestion[]; shows?: Array<{ domain: string; words: string }>; working?: Working[]; failed?: Array<Ask & { message: string }>; left?: number; nothing?: Ask[]; open?: Array<{ label: string; why: string }> }
const at = (a: Ask) => `${a.goal_id ?? ''}:${a.field ?? ''}`;

export function useSuggestions(planId: string) {
  const on = useAssistant().data?.problem === null; const client = useQueryClient(); const { message } = App.useApp();
  const key = ['assistant', 'plan-suggestions', planId]; const press = ['plan-suggest', planId];
  const pressed = useIsMutating({ mutationKey: press }) > 0;
  // While the AI works the list is asked again and again, so that each suggestion shows as soon as it is whole. A press of an earlier visit counts too.
  const q = useQuery({ queryKey: key, queryFn: () => act<Listed>('list_plan_suggestions', { plan_id: planId }), enabled: on, refetchInterval: (x) => (pressed || x.state.data?.working?.length ? 1500 : false) });
  const ask = useMutation({
    mutationKey: press, mutationFn: (v: Ask) => act<{ added: number; suggestions: Suggestion[] }>('suggest_for_plan', { plan_id: planId, ...v, later: true }),
    onSuccess: async () => { await client.invalidateQueries({ queryKey: key }); void client.invalidateQueries({ queryKey: ['ai-jobs'] }); },
    // What went wrong stands on the page, with what had arrived; a refusal before anything began is said here.
    onError: async (e) => { await client.invalidateQueries({ queryKey: key }); if (!client.getQueryData<Listed>(key)?.failed?.length) void message.error(errorText(e)); },
  });
  const gone = async (s: Suggestion, used: boolean) => { await act('decide_plan_suggestion', { id: s.id, used }); client.setQueryData<Listed>(key, (was) => ({ ...was, suggestions: (was?.suggestions ?? []).filter((x) => x.id !== s.id) })); };
  const stop = async () => { await act('stop_plan_suggestions', { plan_id: planId }); await client.invalidateQueries({ queryKey: key }); };
  const working = q.data?.working ?? [];
  return { on, pressing: pressed ? ask.variables ?? null : null, list: q.data?.suggestions ?? [], shows: q.data?.shows ?? [], working, failed: q.data?.failed ?? [], left: q.data?.left ?? 0, uncovered: q.data?.open ?? [], nothing: q.data?.nothing ?? [], pressed, ask, gone, stop, busy: (a: Ask) => working.some((w) => at(w) === at(a)) };
}

/** What is being done now, from where the server says it stands. */
function doing(w: Working, name: string): string {
  if (w.phase === 'reading') return `Reading ${name}’s record`;
  if (w.phase === 'rest') return 'Looking again at what has no goal yet';
  if (w.phase !== 'writing') return `Record read. Thinking about what ${name} needs`;
  const one: Partial<Record<SuggestField, string>> = { goal: 'the goal', reason: 'the reason', due_date: 'the due date', step: 'steps', action: 'actions', assignee: 'who does it', new_goal: 'a new goal' };
  return w.field ? `Writing ${one[w.field] ?? 'a suggestion'}` : w.goal_id ? 'Writing for this goal' : `Writing goal ${w.added + 1}`;
}

/** What the AI is doing, said as it is: with a way to stop it, and after a failure a way to go on from there. With `place` it speaks only of that button. */
export function Making({ place }: { place?: Ask }) {
  const t = useTools(); const s = useSuggestions(t.view.plan.id);
  if (!t.edit) return null;
  const name = firstName((t.view.plan._labels as Record<string, string> | undefined)?.member_id) || 'the member';
  const mine = <T extends Ask>(list: T[]) => list.filter((x) => !place || at(x) === at(place));
  const working = mine(s.working); const failed = mine(s.failed);
  // A press that the server has not listed yet counts too, so that something moves the moment the button is pressed.
  const starting = !working.length && !failed.length && s.pressing && (!place || at(s.pressing) === at(place)) ? s.pressing : null;
  const nothing = mine(s.nothing);
  if (!working.length && !failed.length && !starting && !nothing.length && (place || !s.left)) return null;
  const lines = (w: Ask) => (w.field ? 2 : 3);
  return <div className="sg-making">
    {starting && <AiWorking words={doing({ ...starting, answering: false, added: 0, phase: 'reading' }, name)} lines={lines(starting)} />}
    {working.map((w) => <AiWorking key={at(w)} words={doing(w, name)} seconds={w.seconds} lines={lines(w)} onStop={() => void t.run(s.stop)} note={`${w.added ? `${count(w.added, 'suggestion')} ready. ` : w.field || w.goal_id ? '' : 'A whole plan takes a minute or two. '}You can leave this page; you will be notified.`} />)}
    {nothing.map((n) => <p key={at(n)} className="l-quiet">Nothing to suggest from what is on file.</p>)}
    {failed.map((f) => <p key={at(f)} className="l-flex l-mid l-wrap l-g8"><span className="sg-open">{f.message} What had arrived is kept.</span><Button type="text" onClick={() => s.ask.mutate({ goal_id: f.goal_id, field: f.field, ask: f.ask, more: true })}>Try again</Button></p>)}
    {!place && s.left > 0 && !working.length && <p className="l-quiet">{count(s.left, 'suggestion')} left out: it could not be checked against the record.</p>}
  </div>;
}

/** The button by a goal or the plan says what it does; by a single field it is only the sign, so that the fields stay quiet. */
export function SuggestButton({ goal, field, small, children = 'Suggest', name, after, row }: { goal?: string; field?: SuggestField; small?: boolean; children?: string; /** What a screen reader calls it. */ name?: string; after?: () => void; /** In a list of rows, the size of the row beside it. */ row?: boolean }) {
  const t = useTools(); const s = useSuggestions(t.view.plan.id);
  if (!s.on || !t.edit) return null;
  const mine = { goal_id: goal, field }; const busy = s.busy(mine);
  // While it writes, a press on the same button leads to what is being written and starts nothing.
  // Nothing waits for the answer here: the whole plan opens its page at once, where each goal arrives.
  const press = () => { if (!busy) s.ask.mutate(mine); after?.(); };
  return small
    ? <AiButton plain type="text" size="small" shape="circle" icon={<Spark />} hint={children} aria-label={name ?? children} loading={busy} onClick={press} />
    : <AiButton type="text" size={row ? undefined : 'small'} aria-label={name} loading={busy && !after} onClick={press}>{busy && after ? 'The AI is writing…' : children}</AiButton>;
}

/** A new goal as it will be written: every part can be changed or emptied before it is used. */
interface Draft { value: string; reason: string; date: string | null; steps: Array<{ text: string; date: string | null }>; actions: Array<{ what: string; who: string; date?: string | null; step?: number }> }
const draftOf = (s: Suggestion): Draft => ({ value: s.value, reason: s.goal?.problem ?? '', date: s.date ?? null, steps: (s.goal?.objectives ?? []).map((text, i) => ({ text, date: s.goal?.step_dates?.[i] ?? null })), actions: s.goal?.actions ?? [] });
const WHO = [{ value: 'staff', label: 'Care manager' }, { value: 'member', label: 'Member' }, { value: 'family', label: 'Family or helper' }, { value: 'outside_provider', label: 'Outside provider' }];

/** Writes what was kept into the plan, the same way as typing it would. */
const apply = (view: PlanView, s: Suggestion, goal: GoalRow | undefined, d: Draft, today: string) => {
  const plan = view.plan; const value = d.value.trim();
  if (s.field === 'new_goal') {
    const steps = d.steps.filter((x) => x.text.trim());
    /* The plan counts days from its start. */ const after = (date?: string | null) => (date ? Math.max(1, dayjs(date).diff(dayjs(String(plan.start_date ?? today).slice(0, 10)), 'day')) : undefined);
    return act('start_care_plan', { episode_id: plan.episode_id, care_plan_id: plan.id, goals: [{ domain: s.goal!.domain, text: value, problem: d.reason.trim() || null, measurable: s.goal!.measurable, member_words: s.member_words?.text ?? null, core_services: (s.core_services ?? []).map((c) => c.value), found_in: s.findings ?? [], objectives: steps.map((x) => ({ text: x.text, days: after(x.date) })), interventions: d.actions.filter((a) => a.what.trim()).map((a) => ({ description: a.what, responsible_type: a.who, days: after(a.date), step: (a.step ? steps.indexOf(d.steps[a.step - 1]!) + 1 : 0) || null })), target_days: after(d.date) }] });
  }
  if (!goal) throw new Error('This goal is no longer on the plan. Dismiss the suggestion.');
  if (s.field === 'goal') return saveRow('care_plan_goal', goal.id, { goal: value });
  if (s.field === 'reason') return saveRow('care_plan_goal', goal.id, { problem: value });
  if (s.field === 'due_date') return saveRow('care_plan_goal', goal.id, { target_date: s.date });
  if (s.field === 'core_services') return saveRow('care_plan_goal', goal.id, { core_services: (s.core_services ?? []).map((c) => c.value) });
  if (s.field === 'member_words') return saveRow('care_plan_goal', goal.id, { member_words: s.member_words!.text });
  if (s.field === 'found') return saveRow('care_plan_goal', goal.id, { found_in: s.findings });
  if (s.field === 'step') return saveRow('care_plan_goal', goal.id, { objectives: [...(goal.objectives ?? []), { text: value, status: 'not_started' }] });
  const who = s.who ? { responsible_type: s.who.responsible_type, responsible_user_id: s.who.responsible_user_id, responsible_name: null, care_team_member_id: null } : {};
  if (s.field === 'action') return (s.step ? stepId(goal, s.step - 1) : Promise.resolve(null)).then((step_id) => saveRow('care_plan_intervention', undefined, { care_plan_id: plan.id, member_id: plan.member_id, goal_id: goal.id, step_id, description: value, ...who }));
  return saveRow('care_plan_intervention', s.action_id!, who);
};

/** One suggestion with its Use and Dismiss. A whole goal is read as text, the goal itself large; its boxes open with Change. */
function One({ x, goal, draft, change }: { x: Suggestion; goal?: GoalRow; draft: Draft; change: (d: Partial<Draft>) => void }) {
  const t = useTools(); const s = useSuggestions(t.view.plan.id); const today = useToday(); const [open, setOpen] = useState(false);
  const asIs = AS_IS.includes(x.field); const whole = x.field === 'new_goal';
  const shown = x.field === 'due_date' ? formatDate(x.date) : x.field === 'assignee' ? x.who?.name ?? x.value : whole ? draft.value : x.value;
  const who = (v: string) => WHO.find((w) => w.value === v)?.label ?? v;
  /* Beside a line that could not be checked: why, until the line is changed. */ const check = (line: string) => x.doubts?.filter((d) => d.line === line).map((d) => <span key={d.why} className="sg-open"> Check this: {d.why}</span>);
  const loose = (a: Draft['actions'][number]) => !(a.step && draft.steps[a.step - 1]?.text.trim());
  const actionLine = (a: Draft['actions'][number], i: number) => a.what.trim() && <li key={i}>{a.what} <span className="sg-who">{who(a.who)}{a.date && `, by ${formatDate(a.date)}`}</span>{check(a.what)}</li>;
  return (
    <Suggested label={HEADS[x.field]} value={shown} why={x.why} sources={x.sources} fixed={asIs || (whole && !open)} onText={(value) => change({ value })}
      onUse={(value) => t.run(async () => { await apply(t.view, x, goal, { ...draft, value: whole ? draft.value : asIs ? x.value : value }, today); await s.gone(x, true); })} onDismiss={() => t.run(() => s.gone(x, false))}
      more={whole && <Button type="text" onClick={() => setOpen(!open)}>{open ? 'Done changing' : 'Change'}</Button>}>
      {x.field === 'action' && x.who && <p className="sg-why">Assigned to: {x.who.name}</p>}
      {!whole && x.doubts?.length ? <p>{check(x.value)}</p> : null}
      {whole && !open && <div className="sg-read">
        {check(draft.value)?.length ? <p>{check(draft.value)}</p> : null}
        {draft.reason && <p>{draft.reason}{check(draft.reason)}</p>}
        {x.goal?.measurable && check(x.goal.measurable)?.length ? <p>{x.goal.measurable}{check(x.goal.measurable)}</p> : null}
        {draft.date && <p className="sg-why">Due {formatDate(draft.date)}</p>}
        {draft.steps.length > 0 && <><h4>Steps</h4><ul>{draft.steps.map((v, n) => v.text.trim() && <li key={n}>{v.text} {v.date && <span className="sg-who">by {formatDate(v.date)}</span>}{check(v.text)}{draft.actions.some((a) => a.step === n + 1) && <ul>{draft.actions.filter((a) => a.step === n + 1).map(actionLine)}</ul>}</li>)}</ul></>}
        {draft.actions.some(loose) && <><h4>{draft.actions.every(loose) ? 'Actions' : 'Other actions'}</h4><ul>{draft.actions.filter(loose).map(actionLine)}</ul></>}
      </div>}
      {whole && open && <>
        <label className="sg-part"><span>Reason</span><Input.TextArea autoSize={{ minRows: 1, maxRows: 6 }} value={draft.reason} onChange={(e) => change({ reason: e.target.value })} /></label>
        <label className="sg-part"><span>Due date</span><DateInput className="" value={draft.date ?? undefined} onChange={(date) => change({ date: (date as string | null) ?? null })} /></label>
        {draft.steps.length > 0 && <div className="sg-part"><span>Steps</span>{draft.steps.map((v, i) => { const put = (d: Partial<typeof v>) => change({ steps: draft.steps.map((y, j) => (j === i ? { ...y, ...d } : y)) }); return <div key={i} className="sg-action">
          <Input.TextArea aria-label={`Step ${i + 1}`} autoSize={{ minRows: 1, maxRows: 4 }} value={v.text} onChange={(e) => put({ text: e.target.value })} />
          <DateInput className="" aria-label={`Due date, step ${i + 1}`} value={v.date ?? undefined} onChange={(date) => put({ date: (date as string | null) ?? null })} />
        </div>; })}</div>}
        {draft.actions.length > 0 && <div className="sg-part"><span>Actions and who does them</span>{draft.actions.map((a, i) => <div key={i} className="sg-action">
          <Input.TextArea aria-label={`Action ${i + 1}`} autoSize={{ minRows: 1, maxRows: 4 }} value={a.what} onChange={(e) => change({ actions: draft.actions.map((y, j) => (j === i ? { ...y, what: e.target.value } : y)) })} />
          <Select aria-label={`Assigned to, action ${i + 1}`} value={a.who} options={WHO} onChange={(w) => change({ actions: draft.actions.map((y, j) => (j === i ? { ...y, who: w } : y)) })} />
          <DateInput className="" aria-label={`Due date, action ${i + 1}`} value={a.date ?? undefined} onChange={(date) => change({ actions: draft.actions.map((y, j) => (j === i ? { ...y, date: (date as string | null) ?? null } : y)) })} />
        </div>)}</div>}
      </>}
      {whole && <dl className="sg-facts">
        <div><dt>Member’s words</dt><dd>{x.member_words ? `“${x.member_words.text}”` : <span className="sg-open">Not on file</span>}</dd></div>
        <div><dt>Core services</dt><dd>{x.core_services?.length ? x.core_services.map((c) => c.label).join(', ') : <span className="sg-open">Not chosen</span>}</dd></div>
        {Boolean(x.findings?.length) && <div><dt>Assessment found</dt><dd>{x.findings!.map((f) => String(f.quote).replace(/\.$/, '')).join('; ')}.</dd></div>}
      </dl>}
    </Suggested>);
}

function useDrafts() {
  const [edits, setEdits] = useState<Record<string, Draft>>({});
  const of = (x: Suggestion) => edits[x.id] ?? draftOf(x);
  return { of, change: (x: Suggestion) => (d: Partial<Draft>) => setEdits((was) => ({ ...was, [x.id]: { ...(was[x.id] ?? draftOf(x)), ...d } })) };
}

/** Whether the AI writes for this place now. */
export function useWriting(planId: string, place: Ask): boolean {
  const s = useSuggestions(planId);
  return s.busy(place) || Boolean(s.pressing && at(s.pressing) === at(place));
}

/** What waits for one place of the page. */
export function Waiting({ goal, field, action }: { goal?: GoalRow; field: SuggestField; action?: string }) {
  const t = useTools(); const s = useSuggestions(t.view.plan.id); const d = useDrafts();
  if (!t.edit) return null;
  const mine = s.list.filter((x) => x.field === field && (field === 'new_goal' || x.goal_id === goal?.id) && (field !== 'assignee' || x.action_id === action));
  return <>{mine.map((x) => <One key={x.id} x={x} goal={goal} draft={d.of(x)} change={d.change(x)} />)}</>;
}

/** Everything that waits, to go through: the new goals first, then what would change in the goals there are. All at once, or one by one. */
export function SuggestedPlan({ open = [] }: { /** The areas the plan has neither a goal nor an answer for. */ open?: string[] }) {
  const t = useTools(); const s = useSuggestions(t.view.plan.id); const d = useDrafts(); const today = useToday(); const [busy, setBusy] = useState(false); const label = usePickLabel();
  if (!t.edit) return null;
  const goalOf = (x: Suggestion) => t.view.goals.find((g) => g.id === x.goal_id);
  const covered = new Set(s.list.map((x) => (x.goal ? label('care_domain', x.goal.area ?? x.goal.domain) : ''))); const left = open.filter((a) => !covered.has(a));
  const fresh = s.list.filter((x) => x.field === 'new_goal');
  const changed = t.view.goals.map((g, n) => ({ g, n, list: s.list.filter((x) => x.field !== 'new_goal' && x.goal_id === g.id) })).filter((c) => c.list.length);
  const ordered = [...fresh, ...changed.flatMap((c) => c.list)];
  // One with a line to check is used by itself, after the person looked.
  const sure = ordered.filter((x) => !x.doubts?.length);
  const all = async () => { setBusy(true); try { await t.run(async () => { for (const x of sure) { await apply(t.view, x, goalOf(x), d.of(x), today); await s.gone(x, true); } }); } finally { setBusy(false); } };
  const one = (x: Suggestion) => <One key={x.id} x={x} goal={goalOf(x)} draft={d.of(x)} change={d.change(x)} />;
  return (
    <div className="pl-write">
      {!ordered.length && <Making />}
      {!ordered.length ? !s.working.length && !s.pressed && <p className="l-quiet">Nothing is waiting.</p> : <p className="l-flex l-mid l-between l-wrap l-g8"><span className="l-quiet">Change any words first, or leave one out with Dismiss.</span>{sure.length > 1 && !s.working.length && <Button className="sg-use" loading={busy} onClick={() => void all()}>{sure.length === ordered.length ? `Use all ${sure.length}` : `Use the ${sure.length} with nothing to check`}</Button>}</p>}
      {s.uncovered.length > 0 && !s.working.length && <div className="sg-why"><b>Still open</b>{s.uncovered.map((u) => <p key={u.label}><span className="sg-open">{u.label}</span>. {u.why}</p>)}</div>}
      {!s.uncovered.length && left.length > 0 && !s.working.length && <div className="sg-why"><b>Still open</b>{left.map((area) => { const seen = [...new Set(s.shows.filter((f) => label('care_domain', f.domain) === area).map((f) => f.words.replace(/\.$/, '')))]; return <p key={area}>{area}: {seen.length ? `the assessment shows a need (“${seen.join('”, “')}”) and no suggestion covers it.` : 'nothing on file.'}</p>; })}<p>Add a goal, or record “No need identified” where there is none.</p></div>}
      {fresh.map(one)}
      {changed.map((c) => <section key={c.g.id}><h3>Changes to goal {c.n + 1}: {c.g.goal}</h3>{c.list.map(one)}</section>)}
      {ordered.length > 0 && <Making />}
    </div>
  );
}
