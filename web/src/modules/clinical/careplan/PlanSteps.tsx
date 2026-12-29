// A draft is written the way the assessment is taken (../interview): the goals at the left, one goal in the middle (first what it is, then its steps),
// what the assessment holds at the right, Back and Continue at the foot. The suggestions of the AI stand on the same frame, one goal at a time.
// Precedents: our own assessment interview, which follows Mercury's application; the owner approved the drawings of these pages.
import { Button, Drawer } from 'antd';
import { createContext, useEffect, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router';
import { formatDate } from '../../../lib/format';
import { memberAddress } from '../../../lib/member-places';
import { useRecord } from '../../../lib/records';
import { firstName } from '../../../lib/to-you';
import { Icon } from '../../../ui/Icon';
import { useSize } from '../../../ui/size';
import { usePickLabel } from '../shared';
import { DraftWrite } from './DraftWrite';
import { goalNamed } from './PlanSide';
import type { PlanView } from './data';
import { useTools } from './Slots';
import { SuggestedContext, SuggestedSide, useDrafts, useSuggestedItems, useSuggestions, useUseAll, WritingPlan } from './suggest';
import { WriteHead } from './WriteHead';
import '../../../styles/interview.css';
import '../../../styles/careplan-write.css';
import { SosBell } from '../../../shell/SosBell';

export interface Topic { key: string; label: string; title: string; missing: number; full?: boolean }
/** Where each line of what is missing is put right. */
export const topicOf = (view: PlanView, words: string) => { const goal = goalNamed(view, words); return goal ? `goal:${goal.id}` : /at least one goal/i.test(words) ? 'goals' : /area/i.test(words) ? 'team' : 'finish'; };
export function topicsOf(view: PlanView, blockers: string[], /** How many suggestions wait. */ suggested = 0, /** The AI is at work, or stopped short: the page where it says so is there. */ making = false): Topic[] {
  const missing = (key: string) => blockers.filter((b) => topicOf(view, b) === key).length;
  const goals = view.goals.length ? view.goals.map((g, i) => ({ key: `goal:${g.id}`, label: g.goal || `Goal ${i + 1}`, title: `Goal ${i + 1}`, full: Boolean(g.goal && g.interventions.length && (!view.levels.objective.shown || g.objectives?.length)) })) : [{ key: 'goals', label: 'Goals', title: 'Goals' }];
  return [...goals, ...(suggested || making ? [{ key: 'suggested', label: suggested ? `Suggestions (${suggested})` : 'Suggestions', title: 'Suggested plan' }] : []), { key: 'about', label: 'About the member', title: 'About the member' }, { key: 'team', label: 'Care team', title: 'Care areas and team' }, { key: 'finish', label: 'Sign', title: 'Sign and submit' }].map((t) => ({ ...t, missing: missing(t.key) }));
}

/** A goal is written on two pages: what it is, then its steps with who does what. */
export type Part = 'goal' | 'steps';
export const PartContext = createContext<Part>('goal');

/** A goal is named in the list by its topic, never by its sentence: its area, or where two goals share one, what it is about where that is on file. */
export function useGoalNames(view: PlanView): (goal: { id: string; domain: string; goal: string; topic?: string | null }) => string {
  const label = usePickLabel();
  return (goal) => { const area = label('care_domain', goal.domain); return (view.goals.filter((g) => g.domain === goal.domain).length > 1 && goal.topic) || area || goal.goal; };
}

/** What the assessment holds, beside the goals: what the member said, which goal answers which need, and what helps. */
function Heard({ view, at, waiting }: { view: PlanView; at: string; /** The suggested goal that is being changed: its own words and need stand here. */ waiting?: { name: string; number: number; words?: string } }) {
  const record = useRecord('form_response', view.plan.assessment_id ?? undefined).data; const name = useGoalNames(view); const label = usePickLabel();
  const goal = view.goals.find((g) => `goal:${g.id}` === at); // A goal’s page shows its own words and its own need, never another goal’s; without words of its own there is no quote.
  const said = waiting ? waiting.words : goal ? goal.member_words : view.plan.member_words || view.goals.find((g) => g.member_words)?.member_words;
  const found = view.goals.flatMap((g) => g.found_in ?? []).find((f) => /^Assessment /.test(f.label))?.label;
  const day = record?.signed_at ? formatDate(record.signed_at).replace(/, \d{4}$/, '') : /signed (\w{3} \d+)/.exec(found ?? '')?.[1];
  const open = goal || waiting ? [] : view.domainCoverage.filter((d) => d.state === 'missing' && d.findings.length);
  const needs = view.goals.map((g, n) => ({ g, n })).filter(({ g }) => !waiting && (!goal || g.id === goal.id));
  const strengths = [...new Set([view.plan.strengths, ...view.goals.map((g) => g.strengths)].filter((s): s is string => Boolean(s?.trim())))];
  if (!said && !waiting && !view.goals.length && !strengths.length && !open.length && !day) return null;
  return (
    <div className="cpw-heard">
      {(day || view.plan.assessment_id) && <h2>Assessment{day ? `, ${day}` : ''}</h2>}
      {said && <blockquote>{`“${said.replace(/^["“]+|["”]+$/g, '')}”`}</blockquote>}
      {(needs.length > 0 || open.length > 0 || waiting) && <section><h3>Needs</h3><ul>
        {waiting && <li><span>{waiting.name}</span><small>Goal {waiting.number}</small></li>}
        {needs.map(({ g, n }) => <li key={g.id}><span>{name(g)}</span><small>Goal {n + 1}</small></li>)}
        {open.map((d) => <li key={d.key}><span>{d.label || label('care_domain', d.key)}</span><small>No goal</small></li>)}
      </ul></section>}
      {strengths.length > 0 && <section><h3>Strengths</h3><ul>{strengths.map((s) => <li key={s}><span className="l-pre">{s}</span></li>)}</ul></section>}
    </div>
  );
}

export function PlanSteps({ view, blockers, topics, at, go, onAddGoal, suggest, submit, saved, notice, held, allRef, onAll, children }: { view: PlanView; blockers: string[]; topics: Topic[]; at: string; go: (key: string) => void; onAddGoal?: () => void; /** Asks for suggestions for the whole plan. */ suggest?: ReactNode; /** The button of the last step. */ submit: ReactNode; saved: ReactNode; /** What is in the way of the page: it stands under its head. */ notice?: ReactNode; /** Another window writes: Take over in the notice is the one way on. */ held?: boolean; /** Using every sure suggestion stands in the page’s “…”. */ allRef: { current: () => void }; onAll: (words: string | null) => void; /** What the member said; it stands at the right here. */ opening?: ReactNode; children: ReactNode }) {
  const locked = !useTools().edit; // Somebody else writes, or this person may only read: nothing looks ready to be done.
  const size = useSize(); const narrow = size !== 'web'; const phone = size === 'phone'; const navigate = useNavigate(); const [list, setList] = useState(false);
  const i = Math.max(0, topics.findIndex((t) => t.key === at)); const step = topics[i]!; const last = i === topics.length - 1;
  const goals = view.goals; const name = useGoalNames(view);
  const isGoal = step.key.startsWith('goal:'); const n = goals.findIndex((g) => `goal:${g.id}` === step.key);
  // Which of a goal’s two pages is open. Another goal starts at its first page, unless Back led there.
  const [page, setPage] = useState<{ at: string; part: Part }>({ at: step.key, part: 'goal' }); const part = page.at === step.key ? page.part : 'goal';
  const twoPages = isGoal && (view.levels.objective.shown || view.levels.action.shown);
  const to = (key: string, p: Part = 'goal') => { setList(false); setPage({ at: key, part: p }); if (key !== step.key) go(key); else window.scrollTo({ top: 0 }); };
  const next = () => (twoPages && part === 'goal' ? to(step.key, 'steps') : to(topics[i + 1]!.key));
  const back = () => { if (twoPages && part === 'steps') return to(step.key, 'goal'); const before = topics[i - 1]!; return to(before.key, before.key.startsWith('goal:') ? 'steps' : 'goal'); };

  const s = useSuggestions(view.plan.id); const items = useSuggestedItems(view, s.list);
  const [sel, setSel] = useState<string | null>(null);
  const suggested = step.key === 'suggested';
  const whole = s.working.find((w) => !w.goal_id && !w.field) ?? (s.pressing && !s.pressing.goal_id && !s.pressing.field ? { phase: 'reading' as const, added: 0, seconds: 0 } : null);
  const writing = suggested && Boolean(whole) && sel === null;
  // A phone’s list of parts closes when the writing starts from it.
  useEffect(() => { if (writing) setList(false); }, [writing]);
  const current = items.find((x) => x.id === sel) ?? items[0] ?? null;
  // What waited before this run is replaced by its first goal: until then it is not shown as written.
  const arrived = whole?.added ? items : [];
  const drafts = useDrafts(); const all = useUseAll(view, items, drafts);
  const allWords = suggested && !writing && !all.busy ? all.words : null;
  useEffect(() => { allRef.current = all.press; });
  useEffect(() => { onAll(allWords); return () => onAll(null); }, [allWords, onAll]);
  // Change opens the two writing pages for the suggested goal that is read; going to another one closes them.
  const [changeAt, setChangeAt] = useState<{ id: string; part: Part } | null>(null); const changing = suggested && current?.whole && changeAt?.id === current.id ? changeAt.part : null;
  const change = (to: Part | null) => { setList(false); setChangeAt(to && current ? { id: current.id, part: to } : null); window.scrollTo({ top: 0 }); };
  const draftPages = view.levels.objective.shown || view.levels.action.shown;
  useEffect(() => { if (sel && !items.some((x) => x.id === sel)) setSel(null); }, [items, sel]);
  // While the plan is being written the list shows the writing, and each goal as it arrives.
  const choose = (id: string | null) => { setList(false); setSel(id); if (!suggested) go('suggested'); window.scrollTo({ top: 0 }); };

  const finish = topics.filter((t) => ['about', 'team', 'finish'].includes(t.key));
  const dot = (content: ReactNode, full = false) => <span className={`iv-dot${full ? ' is-full' : ''}`}>{full ? <Icon name="check" size={12} /> : content}</span>;
  const row = (key: string, mark: ReactNode, words: ReactNode, here: boolean, press: () => void, left: number | string = 0) => (
    <li key={key} className={here ? 'is-here' : undefined}><button type="button" aria-current={here ? 'step' : undefined} onClick={press}>{mark}<span><span className="l-clamp">{words}</span>{Boolean(left) && <span className="pl-left">{typeof left === 'string' ? left : `${left} left`}</span>}</span></button></li>);
  const finishRows = (from: number, icons?: boolean) => finish.map((t, k) => { const here = !suggested && t.key === step.key; const done = !t.missing && topics.indexOf(t) < i; // A step that is behind and lacks nothing carries the tick.
    // What Sign lacks stands on its page, under “Before you submit”.
    const left = t.key === 'finish' ? 0 : t.missing;
    return row(t.key, dot(icons ? <Icon name={t.key === 'finish' ? 'edit' : t.key === 'team' ? 'members' : 'quote'} size={12} /> : from + k, done), t.label, here, () => to(t.key), left); });

  const rail = suggested ? (
    <nav className="iv-topics cpw-rail" aria-label="Parts of the plan">
      <h2>{writing ? 'Goals' : 'Suggested goals'}</h2>
      <ol>
        {writing ? <>
          {goals.map((g) => row(g.id, dot(null, true), name(g), false, () => to(`goal:${g.id}`)))}
          {arrived.map((x) => row(x.id, dot(null, true), x.label, false, () => choose(x.id)))}
          {whole!.phase === 'writing' && <li className="cpw-writing"><Icon name="ai" size={20} className="ss-icon-ai" /><span>Writing goal {goals.length + arrived.length + 1}</span></li>}
        </> : <>
          {goals.map((g) => row(g.id, dot(null, true), name(g), false, () => to(`goal:${g.id}`)))}
          {items.map((x, k) => { const here = x.id === current?.id; const item = row(x.id, dot(goals.length + k + 1), x.label, here, () => { setChangeAt(null); choose(x.id); });
            return here && changing ? <li key={x.id} className="is-here">{item.props.children}{draftPages && <ol>{(['goal', 'steps'] as const).map((p) => <li key={p}><button type="button" aria-current={changing === p ? 'step' : undefined} onClick={() => change(p)}>{p === 'goal' ? view.levels.goal.label : view.levels.objective.shown ? 'Steps' : 'Actions'}</button></li>)}</ol>}</li> : item; })}
          {whole?.phase === 'writing' && <li className="cpw-writing"><button type="button" onClick={() => choose(null)}><Icon name="ai" size={20} className="ss-icon-ai" /><span>Writing goal {goals.length + items.length + 1}</span></button></li>}
        </>}
      </ol>
      {!writing && !whole && suggest && <div className="cpw-add">{suggest}</div>}
      <h2>{writing ? 'Finish' : 'Then'}</h2>
      <ol>{finishRows(1, !writing)}</ol>
    </nav>
  ) : (
    <nav className="iv-topics cpw-rail" aria-label="Parts of the plan">
      <h2>Goals</h2>
      <ol>
        {goals.map((g, k) => { const t = topics.find((x) => x.key === `goal:${g.id}`)!; const here = t.key === step.key; return (
          <li key={g.id} className={here ? 'is-here' : undefined}>
            <button type="button" aria-current={here && !twoPages ? 'step' : undefined} onClick={() => to(t.key)}>{dot(k + 1, Boolean(t.full) && !t.missing && !here)}<span><span className="l-clamp">{name(g)}</span>{t.missing > 0 && <span className="pl-left">{t.missing} left</span>}</span></button>
            {here && twoPages && <ol>{(['goal', 'steps'] as const).map((p) => <li key={p}><button type="button" aria-current={part === p ? 'step' : undefined} onClick={() => to(t.key, p)}>{p === 'goal' ? view.levels.goal.label : view.levels.objective.shown ? 'Steps' : 'Actions'}</button></li>)}</ol>}
          </li>); })}
        {!goals.length && row('goals', dot(1), 'Goals', step.key === 'goals', () => to('goals'))}
      </ol>
      <div className="cpw-add">
        {onAddGoal && <Button type="text" icon={<Icon name="plus" />} onClick={() => { setList(false); onAddGoal(); }}>Add goal</Button>}
        {!items.length && suggest}
        {items.length > 0 && <Button type="text" icon={<Icon name="ai" />} onClick={() => choose(null)}>{items.length === 1 ? '1 suggestion' : `${items.length} suggestions`}</Button>}
      </div>
      <h2>Finish</h2>
      <ol>{finishRows(Math.max(goals.length, 1) + 1)}</ol>
    </nav>
  );

  // The phone says where one is in its head.
  const of = goals.length + items.length;
  const position = suggested ? goals.length + Math.max(0, items.findIndex((x) => x.id === current?.id)) + 1 : n + 1;
  const title = writing ? 'Writing the plan' : changing ? `Goal ${position} of ${of}${changing === 'steps' ? ', steps' : ''}` : suggested ? (current ? `Suggested goal ${position} of ${of}` : 'Suggestions') : isGoal ? `Goal ${n + 1} of ${goals.length}${part === 'steps' ? ', steps' : ''}` : step.title;
  // The line shows the goals, and after them the three closing steps: the one that is open and the ones behind in black, the coming ones in gray.
  const closing = finish.findIndex((t) => t.key === step.key);
  const bars = writing ? 0 : suggested ? of : closing >= 0 ? finish.length : goals.length;
  const here = suggested ? position - 1 : closing >= 0 ? closing : n;
  const who = view.head.member ? `${view.head.member}’s care plan` : 'Care plan';
  const own = changing && current ? { name: current.label, number: position, words: current.list[0]!.member_words?.text } : undefined;
  const side = !suggested || writing || changing ? <Heard view={view} at={step.key} waiting={own} /> : <SuggestedSide />;
  return (
    <SuggestedContext value={{ items, current, choose, drafts, all, changing, change }}>
      <PartContext value={part}>
        <div className={`iv cpw${suggested ? ' is-suggested' : ''}${writing ? ' is-writing' : ''}${locked ? ' is-locked' : ''}`}>
          {!phone && <WriteHead view={view} />}
          {phone && <header className="cpw-top">
            <Button type="text" icon={<Icon name="close" />} aria-label="Save and finish later" onClick={() => void navigate(memberAddress(String(view.plan.member_id), 'care-plan'))} />
            <button type="button" onClick={() => setList(true)}><strong>{title}</strong><span>{who}</span></button>
            <SosBell />
            {bars > 0 && <div className="cpw-bars" aria-hidden>{Array.from({ length: bars }, (_, k) => <i key={k} className={k === here ? 'is-here' : k < here ? 'is-past' : undefined} />)}</div>}
          </header>}
          {phone && notice}
          {!narrow && <aside className="iv-left">{rail}</aside>}
          <div className="iv-main">
            {!phone && notice}
            {narrow && !phone && <div className="iv-top"><button type="button" onClick={() => setList(true)}><strong>{title}</strong><span>Parts of the plan<Icon name="down" size={12} /></span></button></div>}
            <section className={`cpw-card${isGoal ? ' is-goal' : ''}${suggested ? ' is-ai' : ''}`} aria-label={step.title}>
              {writing ? <WritingPlan name={firstName((view.plan._labels as Record<string, string> | undefined)?.member_id) || 'the member'} run={whole!} number={goals.length + arrived.length + 1} />
                : changing ? <DraftWrite key={current!.id} x={current!.list[0]!} area={current!.label} number={position} part={changing} draft={drafts.of(current!.list[0]!)} change={drafts.change(current!.list[0]!)} /> : children}
            </section>
            {changing && <footer className="iv-foot cpw-foot">
              <Button size="large" type="text" shape="round" onClick={() => change(changing === 'steps' ? 'goal' : null)}>Back</Button>
              <span className="iv-saved">Not on the plan yet</span>
              <Button size="large" type="primary" shape="round" onClick={() => change(changing === 'goal' && draftPages ? 'steps' : null)}>Continue</Button>
            </footer>}
            {!suggested && <footer className="iv-foot cpw-foot">
              {i === 0 && part === 'goal' ? <span /> : <Button size="large" type="text" shape="round" onClick={back}>Back</Button>}
              <span className="iv-saved">{locked ? '' : typeof saved === 'string' && saved.startsWith('Saved ') ? 'Saved' : saved}</span>
              {last && !(twoPages && part === 'goal') ? (held ? <span /> : submit) : <Button size="large" type={locked ? 'default' : 'primary'} className={locked ? 'cpw-gray' : undefined} shape="round" onClick={next}>{held ? 'Next' : 'Continue'}</Button>}
            </footer>}
          </div>
          {!narrow && <aside className="cpw-right">{side}</aside>}
          {narrow && <Drawer open={list} onClose={() => setList(false)} placement="bottom" title="Parts of the plan" size="large"><div className="iv-sheet">{rail}{!suggested && <Heard view={view} at={step.key} />}{blockers.length > 0 && <p className="l-quiet">{blockers.length} still to do, listed under Sign.</p>}</div></Drawer>}
        </div>
      </PartContext>
    </SuggestedContext>
  );
}
