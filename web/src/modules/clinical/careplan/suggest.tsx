// The AI on the writing page: a button by each field, by the goal and by the plan, and what it proposes waiting beside its place until the person
// uses, changes or dismisses it (platform/Suggested). A whole goal is read on a page of its own, one at a time, and the plan being written says where it
// stands. The server plans from everything on file (api ai/plan-suggest). “Ask” fills the same places.
import { useIsMutating, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, ConfigProvider } from 'antd';
import dayjs from 'dayjs';
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { count, formatDate } from '../../../lib/format';
import { useSize } from '../../../ui/size';
import { Face } from '../../../ui/Face';
import { Icon } from '../../../ui/Icon';
import { firstName } from '../../../lib/to-you';
import { AiWorking } from '../../../platform/AiWorking';
import { Suggested, type SuggestedSource } from '../../../platform/Suggested';
import { Spark } from '../../assistant/Panel';
import { AiButton } from '../../ai/AiButton';
import { useAssistant } from '../../assistant/Panel';
import { act } from '../../cards/data';
import { errorText, useToday } from '../api';
import { usePickLabel } from '../shared';
import { saveRow, type GoalRow, type PlanView, stepId } from './data';
import { useShortDay } from './fields';
import type { Part } from './PlanSteps';
import { useTools } from './Slots';

export type SuggestField = 'goal' | 'reason' | 'measurable' | 'due_date' | 'step' | 'action' | 'assignee' | 'core_services' | 'member_words' | 'found' | 'new_goal';
export interface Suggestion {
  id: string; goal_id: string | null; field: SuggestField; value: string; why: string; sources: Array<SuggestedSource & { question?: string }>; made_from: string; date?: string | null; action_id?: string | null; /** For a suggested action: the number of the goal’s step it gets done. */ step?: number; /** Lines that could not be checked against the record. */ doubts?: Array<{ line: string; why: string }>;
  who?: { responsible_type: string; responsible_user_id: string | null; name: string } | null;
  core_services?: Array<{ value: string; label: string }>; member_words?: { text: string; from: string } | null; findings?: Array<{ label: string; quote: string | null; path: string | null }>;
  goal?: { domain: string; topic?: string | null; area?: string; problem: string | null; measurable: string | null; objectives: string[]; step_dates?: string[]; actions: Array<{ what: string; who: string; date?: string | null; step?: number }> } | null;
}
const HEADS: Record<SuggestField, string> = { goal: 'Suggested goal', reason: 'Suggested reason', measurable: 'Suggested way to know it works', due_date: 'Suggested due date', step: 'Suggested step', action: 'Suggested action', assignee: 'Suggested person', new_goal: 'Suggested new goal', core_services: 'ECM core services', member_words: 'What the member said', found: 'What the assessment found' };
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
  const gone = async (s: Suggestion, used: boolean) => {
    // What was asked for one field of a suggested goal goes with that goal.
    const its = s.field === 'new_goal' ? (client.getQueryData<Listed>(key)?.suggestions ?? []).filter((x) => x.goal_id === s.id) : [];
    for (const x of its) await act('decide_plan_suggestion', { id: x.id, used: false });
    await act('decide_plan_suggestion', { id: s.id, used }); client.setQueryData<Listed>(key, (was) => ({ ...was, suggestions: (was?.suggestions ?? []).filter((x) => x.id !== s.id && x.goal_id !== s.id) }));
  };
  const stop = async () => { await act('stop_plan_suggestions', { plan_id: planId }); await client.invalidateQueries({ queryKey: key }); };
  const working = q.data?.working ?? [];
  return { on, pressing: pressed ? ask.variables ?? null : null, list: q.data?.suggestions ?? [], shows: q.data?.shows ?? [], working, failed: q.data?.failed ?? [], left: q.data?.left ?? 0, uncovered: q.data?.open ?? [], nothing: q.data?.nothing ?? [], pressed, ask, gone, stop, busy: (a: Ask) => working.some((w) => at(w) === at(a)) };
}

/** What is being done now, from where the server says it stands. */
function doing(w: Working, name: string): string {
  if (w.phase === 'reading') return `Reading ${name}’s record`;
  if (w.phase === 'rest') return 'Looking again at what has no goal yet';
  if (w.phase !== 'writing') return `Record read. Thinking about what ${name} needs`;
  const one: Partial<Record<SuggestField, string>> = { goal: 'the goal', reason: 'the reason', measurable: 'how to know it works', due_date: 'the due date', step: 'steps', action: 'actions', assignee: 'who does it', new_goal: 'a new goal' };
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

/** A button by a field says “Suggest”; by a goal or the plan it says what it does. */
export function SuggestButton({ goal, field, words, pill, children = 'Suggest', name, after, row }: { goal?: string; field?: SuggestField; /** The sign with the word, at the right of a field. */ words?: boolean; /** By the goal’s own heading. */ pill?: boolean; children?: string; /** What a screen reader calls it. */ name?: string; after?: () => void; /** In a list of rows, the size of the row beside it. */ row?: boolean }) {
  const t = useTools(); const s = useSuggestions(t.view.plan.id);
  if (!s.on || !t.edit) return null;
  const mine = { goal_id: goal, field }; const busy = s.busy(mine);
  // While it writes, a press on the same button leads to what is being written and starts nothing.
  // Nothing waits for the answer here: the whole plan opens its page at once, where each goal arrives.
  const press = () => { if (!busy) s.ask.mutate(mine); after?.(); };
  return <AiButton type={pill ? 'default' : 'text'} size={row || pill || words ? undefined : 'small'} shape={pill ? 'round' : undefined} className={words ? 'cpw-ask' : pill ? 'cpw-pill' : undefined} aria-label={name} loading={busy && !after} onClick={press}>{busy && after ? 'The AI is writing…' : children}</AiButton>;
}

/** A new goal as it will be written: every part can be changed or emptied before it is used. */
export interface Draft { value: string; reason: string; measurable: string; date: string | null; steps: Array<{ text: string; date: string | null }>; actions: Array<{ what: string; who: string; date?: string | null; step?: number }> }
const draftOf = (s: Suggestion): Draft => ({ value: s.value, reason: s.goal?.problem ?? '', measurable: s.goal?.measurable ?? '', date: s.date ?? null, steps: (s.goal?.objectives ?? []).map((text, i) => ({ text, date: s.goal?.step_dates?.[i] ?? null })), actions: s.goal?.actions ?? [] });
export const WHO = [{ value: 'staff', label: 'Care manager' }, { value: 'member', label: 'Member' }, { value: 'family', label: 'Family or helper' }, { value: 'outside_provider', label: 'Outside provider' }];
/** Who an action of a suggested goal names, by their name: the lead care manager and the member stand for their kind. */
export function useWhoName(): (who: string) => string {
  const t = useTools(); const lead = t.view.lead?.name ?? t.view.head.lead?.split(',')[0] ?? 'Care manager';
  return (who) => (who === 'staff' ? lead : who === 'member' ? t.view.head.member ?? 'The member' : WHO.find((w) => w.value === who)?.label ?? who);
}

/** Writes what was kept into the plan, the same way as typing it would. */
const apply = (view: PlanView, s: Suggestion, goal: GoalRow | undefined, d: Draft, today: string) => {
  const plan = view.plan; const value = d.value.trim();
  if (s.field === 'new_goal') {
    const steps = d.steps.filter((x) => x.text.trim());
    /* The plan counts days from its start. */ const after = (date?: string | null) => (date ? Math.max(1, dayjs(date).diff(dayjs(String(plan.start_date ?? today).slice(0, 10)), 'day')) : undefined);
    return act('start_care_plan', { episode_id: plan.episode_id, care_plan_id: plan.id, goals: [{ domain: s.goal!.domain, topic: s.goal!.topic ?? null, text: value, problem: d.reason.trim() || null, measurable: d.measurable.trim() || null, member_words: s.member_words?.text ?? null, core_services: (s.core_services ?? []).map((c) => c.value), found_in: s.findings ?? [], objectives: steps.map((x) => ({ text: x.text, days: after(x.date) })), interventions: d.actions.filter((a) => a.what.trim()).map((a) => ({ description: a.what, responsible_type: a.who, days: after(a.date), step: (a.step ? steps.indexOf(d.steps[a.step - 1]!) + 1 : 0) || null })), target_days: after(d.date) }] });
  }
  if (!goal) throw new Error('This goal is no longer on the plan. Dismiss the suggestion.');
  if (s.field === 'goal') return saveRow('care_plan_goal', goal.id, { goal: value });
  if (s.field === 'reason') return saveRow('care_plan_goal', goal.id, { problem: value });
  if (s.field === 'measurable') return saveRow('care_plan_goal', goal.id, { measurable: value });
  if (s.field === 'due_date') return saveRow('care_plan_goal', goal.id, { target_date: s.date });
  if (s.field === 'core_services') return saveRow('care_plan_goal', goal.id, { core_services: (s.core_services ?? []).map((c) => c.value) });
  if (s.field === 'member_words') return saveRow('care_plan_goal', goal.id, { member_words: s.member_words!.text });
  if (s.field === 'found') return saveRow('care_plan_goal', goal.id, { found_in: s.findings });
  if (s.field === 'step') return saveRow('care_plan_goal', goal.id, { objectives: [...(goal.objectives ?? []), { text: value, status: 'not_started' }] });
  const who = s.who ? { responsible_type: s.who.responsible_type, responsible_user_id: s.who.responsible_user_id, responsible_name: null, care_team_member_id: null } : {};
  if (s.field === 'action') return (s.step ? stepId(goal, s.step - 1) : Promise.resolve(null)).then((step_id) => saveRow('care_plan_intervention', undefined, { care_plan_id: plan.id, member_id: plan.member_id, goal_id: goal.id, step_id, description: value, ...who }));
  return saveRow('care_plan_intervention', s.action_id!, who);
};

/** One suggestion for one field, with its Use and Dismiss. A whole goal has a page of its own (NewGoal). */
function One({ x, goal, draft, change }: { x: Suggestion; goal?: GoalRow; draft: Draft; change: (d: Partial<Draft>) => void }) {
  const t = useTools(); const s = useSuggestions(t.view.plan.id); const today = useToday();
  const asIs = AS_IS.includes(x.field);
  const shown = x.field === 'due_date' ? formatDate(x.date) : x.field === 'assignee' ? x.who?.name ?? x.value : x.value;
  return (
    <Suggested label={HEADS[x.field]} value={shown} why={x.why} sources={x.sources} fixed={asIs} onText={(value) => change({ value })}
      onUse={(value) => t.run(async () => { await apply(t.view, x, goal, { ...draft, value: asIs ? x.value : value }, today); await s.gone(x, true); })} onDismiss={() => t.run(() => s.gone(x, false))}>
      {x.field === 'action' && x.who && <p className="sg-why">Assigned to: {x.who.name}</p>}
      {x.doubts?.length ? <p>{x.doubts.map((d) => <span key={d.why} className="sg-open">Check this: {d.why} </span>)}</p> : null}
    </Suggested>);
}

/** What was asked for a field of a suggested goal that is being changed: Use puts it into the words on the page, not yet onto the plan. */
export function DraftWaiting({ of, field, draft, change }: { of: string; field: SuggestField; draft: Draft; change: (d: Partial<Draft>) => void }) {
  const t = useTools(); const s = useSuggestions(t.view.plan.id);
  if (!t.edit) return null;
  const take = (x: Suggestion, value: string) => change(x.field === 'goal' ? { value } : x.field === 'reason' ? { reason: value } : x.field === 'measurable' ? { measurable: value } : x.field === 'due_date' ? { date: x.date ?? null }
    : x.field === 'step' ? { steps: [...draft.steps, { text: value, date: draft.date }] } : x.field === 'action' ? { actions: [...draft.actions, { what: value, who: x.who?.responsible_type ?? 'staff', date: null, step: x.step }] } : {});
  return <>{s.list.filter((x) => x.goal_id === of && x.field === field).map((x) => <Suggested key={x.id} label={HEADS[x.field]} value={x.field === 'due_date' ? formatDate(x.date) : x.value} why={x.why} sources={x.sources} fixed={AS_IS.includes(x.field)}
    onUse={async (value) => { take(x, value); await s.gone(x, true); }} onDismiss={() => t.run(() => s.gone(x, false))} />)}</>;
}

export interface Drafts { of: (x: Suggestion) => Draft; change: (x: Suggestion) => (d: Partial<Draft>) => void }
export function useDrafts(): Drafts {
  const [edits, setEdits] = useState<Record<string, Draft>>({});
  const of = (x: Suggestion) => edits[x.id] ?? draftOf(x);
  return { of, change: (x) => (d) => setEdits((was) => ({ ...was, [x.id]: { ...(was[x.id] ?? draftOf(x)), ...d } })) };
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

/** What waits, one page each: every new goal, then what would change in a goal there is. */
export interface Waits { id: string; label: string; list: Suggestion[]; whole: boolean; goal?: GoalRow; number?: number }
export function useSuggestedItems(view: PlanView, list: Suggestion[]): Waits[] {
  const label = usePickLabel();
  const area = (x: Suggestion) => label('care_domain', x.goal?.domain) || x.value;
  const fresh = list.filter((x) => x.field === 'new_goal');
  return [
    ...fresh.map((x): Waits => ({ id: x.id, label: ((fresh.filter((y) => area(y) === area(x)).length > 1 || view.goals.some((g) => label('care_domain', g.domain) === area(x))) && x.goal?.topic) || area(x), list: [x], whole: true })),
    ...view.goals.map((g, n): Waits => ({ id: `changes:${g.id}`, label: `Goal ${n + 1} changes`, list: list.filter((x) => x.field !== 'new_goal' && x.goal_id === g.id), whole: false, goal: g, number: n + 1 })).filter((c) => c.list.length),
  ];
}
/** Uses every suggestion that has nothing to check. One with a line to check is used by itself, after the person looked. */
export function useUseAll(view: PlanView, items: Waits[], d: Drafts) {
  const t = useTools(); const s = useSuggestions(view.plan.id); const today = useToday(); const [busy, setBusy] = useState(false);
  const every = items.flatMap((x) => x.list); const sure = every.filter((x) => !x.doubts?.length);
  const press = async () => { setBusy(true); try { await t.run(async () => { for (const x of sure) { await apply(t.view, x, t.view.goals.find((g) => g.id === x.goal_id), d.of(x), today); await s.gone(x, true); } }); } finally { setBusy(false); } };
  return { busy, press: () => void press(), words: t.edit && sure.length > 1 && !s.working.length ? (sure.length === every.length ? `Use all ${sure.length}` : `Use the ${sure.length} with nothing to check`) : null, count: sure.length };
}
export interface Suggesting { items: Waits[]; current: Waits | null; choose: (id: string | null) => void; drafts: Drafts; all: ReturnType<typeof useUseAll>; /** Which writing page of a suggested goal is open instead of the reading of it. */ changing: Part | null; change: (part: Part | null) => void }
export const SuggestedContext = createContext<Suggesting | null>(null);

/** The words of the record a suggestion stands on: the question and its answer where it is one, with where it is from. */
function Quotes({ list }: { list: Suggestion['sources'] }) {
  return <ul className="cpw-quotes">{list.map((q, i) => <li key={i}>
    {q.question && <span className="cpw-question">{q.question}</span>}
    <q>{q.quote}</q>
    {q.path ? <Link to={q.path}>{q.label}</Link> : <span>{q.label}</span>}
  </li>)}</ul>;
}
export function SuggestedSide({ phone }: { phone?: boolean }) {
  const current = useContext(SuggestedContext)?.current; const [open, setOpen] = useState(false);
  useEffect(() => { setOpen(false); }, [current?.id]);
  if (!current?.whole) return null;
  const x = current.list[0]!;
  return <div className="cpw-from">
    {x.why && <section><h2>For staff</h2><p>{x.why}</p></section>}
    {x.sources.length > 0 && <section>
      {phone ? <button type="button" className="cpw-fold" aria-expanded={open} onClick={() => setOpen(!open)}><h2>From the record</h2><span>{count(x.sources.length, 'quote')}<Icon name={open ? 'up' : 'down'} size={12} /></span></button> : <h2>From the record</h2>}
      {(!phone || open) && <Quotes list={x.sources} />}
    </section>}
  </div>;
}

const NO_ACTION = 'No action gets this step done yet.';
/** A new goal as it will stand on the plan, to read; Change opens the writing pages with its words. */
function NewGoal({ x, draft, change }: { x: Suggestion; draft: Draft; change: (d: Partial<Draft>) => void }) {
  const t = useTools(); const s = useSuggestions(t.view.plan.id); const today = useToday(); const [busy, setBusy] = useState(false); const size = useSize();
  const ctx = useContext(SuggestedContext)!; const name = useWhoName(); const day = useShortDay();
  /* Beside a line that could not be checked: why, until the line is changed. */
  const check = (line: string) => x.doubts?.filter((d) => d.line === line && d.why !== NO_ACTION).map((d) => <span key={d.why} className="cpw-doubt">Check this: {d.why}</span>);
  const steps = draft.steps.map((v, n) => ({ ...v, n })).filter((v) => v.text.trim());
  const loose = draft.actions.filter((a) => a.what.trim() && !(a.step && draft.steps[a.step - 1]?.text.trim()));
  const action = (a: Draft['actions'][number], i: number) => <li key={i}>
    {a.who === 'outside_provider' ? <span className="cpw-nobody" aria-hidden><Icon name="office" /></span> : <Face name={name(a.who)} size="small" />}
    <span className="cpw-name">{name(a.who)}</span>
    <span className="cpw-what">{a.what}{check(a.what)}</span>
    <span className="cpw-when">{day(a.date)}</span>
  </li>;
  const add = (step: number) => { change({ actions: [...draft.actions, { what: '', who: 'staff', date: draft.steps[step - 1]?.date ?? null, step }] }); ctx.change('steps'); };
  const use = async () => { setBusy(true); try { await t.run(async () => { await apply(t.view, x, undefined, draft, today); await s.gone(x, true); }); } finally { setBusy(false); } };
  return <>
    <article className="cpw-sg" aria-label="Suggested new goal">
      <h3>{draft.value}</h3>
      {check(draft.value)}
      {draft.reason && <p>{draft.reason}</p>}
      {check(draft.reason)}
      {draft.date && <p className="cpw-due"><Icon name="calendar" />Due {formatDate(draft.date)}</p>}
      {steps.length > 0 && <ol className="cpw-steps">{steps.map((v, i) => { const mine = draft.actions.filter((a) => a.step === v.n + 1 && a.what.trim()); return <li key={v.n}>
        <span className="cpw-n">{i + 1}</span><strong>{v.text}{check(v.text)}</strong><span className="cpw-by">{day(v.date)}</span>
        {mine.length > 0 ? <ul>{mine.map(action)}</ul> : <div className="cpw-check"><Icon name="error" on /><p><b>Check this</b>{NO_ACTION}</p><Button shape="round" className="cpw-gray" disabled={!t.edit} icon={<Icon name="plus" />} onClick={() => add(v.n + 1)}>Add action</Button></div>}
      </li>; })}</ol>}
      {loose.length > 0 && <div className="cpw-rest"><h4>{steps.length ? 'Other actions' : 'Actions'}</h4><ul>{loose.map(action)}</ul></div>}
      {draft.measurable && <div className="cpw-rest"><h4>How we will know it is working</h4><p>{draft.measurable}</p>{check(draft.measurable)}</div>}
    </article>
    {size === 'phone' && <SuggestedSide phone />}
    <div className="cpw-decide">
      <Button size="large" type="text" disabled={busy || !t.edit} onClick={() => void t.run(() => s.gone(x, false))}>Dismiss</Button>
      <Button size="large" className="cpw-gray" shape="round" disabled={busy || !t.edit} onClick={() => ctx.change('goal')}>Change</Button>
      <Button size="large" type="primary" shape="round" loading={busy} disabled={!t.edit || !draft.value.trim()} onClick={() => void use()}>Use goal</Button>
    </div>
  </>;
}

/** What no goal and no suggestion covers. It is about the whole plan, so it stands at Sign, or where nothing waits, never under one goal. */
export function StillOpen({ open = [], title = 'Still open' }: { title?: string; /** The areas the plan has neither a goal nor an answer for. */ open?: string[] }) {
  const t = useTools(); const s = useSuggestions(t.view.plan.id); const label = usePickLabel();
  const covered = new Set(s.list.map((x) => (x.goal ? label('care_domain', x.goal.area ?? x.goal.domain) : ''))); const left = open.filter((a) => !covered.has(a));
  const lines: string[] = s.uncovered.length ? s.uncovered.map((u) => `${u.label}. ${u.why}`)
    : left.map((area) => { const seen = [...new Set(s.shows.filter((f) => label('care_domain', f.domain) === area).map((f) => f.words.replace(/\.$/, '')))]; return `${area}: ${seen.length ? `the assessment shows a need (“${seen.join('”, “')}”) and no goal covers it yet.` : 'nothing on file.'}`; });
  if (!lines.length || s.working.length) return null;
  return <div className="cpw-open"><b><Icon name="error" on />{title}</b><ul>{lines.map((l) => <li key={l}>{l}</li>)}</ul>{!s.uncovered.length && <p>Add a goal, or record “No need identified” where there is none.</p>}</div>;
}

/** The page of what waits: one new goal at a time, or what would change in one goal. Somebody who only reads along sees the same, with nothing to press. */
export function SuggestedPlan({ open = [] }: { /** The areas the plan has neither a goal nor an answer for. */ open?: string[] }) {
  const t = useTools(); const s = useSuggestions(t.view.plan.id); const size = useSize();
  const { items, current, drafts: d } = useContext(SuggestedContext)!;
  const number = current ? t.view.goals.length + items.indexOf(current) + 1 : 0; const of = t.view.goals.length + items.length;
  return (
    <div className="cpw-write">
      {!current && <Making />}
      {!current && !s.working.length && !s.pressed && <p className="l-quiet">Nothing is waiting.</p>}
      {current && <div className="cpw-title">
        {/* A phone says which one in its head already. */}
        <h2 className={size === 'phone' && current.whole ? 'ss-sr-only' : undefined}><Icon name="ai" size={20} className="ss-icon-ai" />{current.whole ? `Suggested goal ${number} of ${of}` : `Changes to goal ${current.number}`}</h2>
      </div>}
      {current?.whole && <NewGoal key={current.id} x={current.list[0]!} draft={d.of(current.list[0]!)} change={d.change(current.list[0]!)} />}
      {current && !current.whole && <><p className="cpw-goal">{current.goal!.goal}</p><ConfigProvider componentDisabled={t.edit ? undefined : true}>{current.list.map((x) => <One key={x.id} x={x} goal={current.goal} draft={d.of(x)} change={d.change(x)} />)}</ConfigProvider></>}
      {current && <Making />}
      {!current && <StillOpen open={open} />}
    </div>
  );
}

const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
function Elapsed({ from }: { from: number }) {
  const [seconds, setSeconds] = useState(from);
  useEffect(() => { const start = Date.now() - from * 1000; const i = setInterval(() => setSeconds(Math.round((Date.now() - start) / 1000)), 1000); return () => clearInterval(i); }, []); // eslint-disable-line react-hooks/exhaustive-deps -- counted from the moment the card appeared
  return <span className="ai-work-time" aria-hidden>{clock(Math.max(0, seconds))}</span>;
}
/** The whole plan being written: where it stands now, step by step, with the lines to come and a way to stop. */
export function WritingPlan({ name, run, number }: { name: string; run: { phase?: 'reading' | 'waiting' | 'writing' | 'rest'; seconds?: number }; /** The goal that is being written. */ number: number }) {
  const t = useTools(); const s = useSuggestions(t.view.plan.id); const phone = useSize() === 'phone'; const [busy, setBusy] = useState(false);
  const phase = run.phase ?? 'reading'; const at = phase === 'reading' ? 0 : phase === 'waiting' ? 1 : 2;
  const steps: ReactNode[] = [`Reading ${name}’s record`, `Thinking about what ${name} needs`, phase === 'rest' ? 'Looking again at what has no goal yet' : `Writing goal ${number}`].slice(0, at + 1);
  const stop = <Button shape="round" size={phone ? 'large' : undefined} className={phone ? 'cpw-gray' : undefined} loading={busy} onClick={() => { setBusy(true); void t.run(s.stop).finally(() => setBusy(false)); }}>Stop</Button>;
  return <div className="cpw-making">
    <h2>{phone ? 'This takes a minute or two' : `Writing ${name}’s care plan`}</h2>
    <p>{phone ? '' : 'This takes a minute or two. '}You can leave, and a message tells you when it is ready.</p>
    <div className="ai-work cpw-work">
      {!phone && <div className="cpw-clock"><Elapsed from={run.seconds ?? 0} />{stop}</div>}
      <ul role="status">{steps.map((w, i) => <li key={i} className={i < at ? 'is-done' : 'is-now'}>{i < at ? <span className="cpw-done"><Icon name="check" size={12} /></span> : <Icon name="ai" size={20} className="ss-icon-ai" />}<span>{w}</span></li>)}</ul>
      {[0, 1, 2].map((i) => <div key={i} className="ai-work-lines" aria-hidden><i /><i /><i /></div>)}
    </div>
    {phone && <div className="cpw-decide">{stop}</div>}
  </div>;
}
