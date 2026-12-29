// A draft is written the way the assessment is taken (../interview): the topics at the left, one of them in the middle with its fields, the plan so far at
// the right, Back and Continue at the foot. It takes the interview's own frame. Precedents: our own assessment interview, which follows Mercury's application.
import { Button, Drawer } from 'antd';
import { Fragment, useState, type ReactNode } from 'react';
import { Icon } from '../../../ui/Icon';
import { Spark } from '../../assistant/Panel';
import { useSize } from '../../../ui/size';
import { openAsk } from '../../../platform/ask-focus';
import { goalNamed } from './PlanSide';
import { gathered, type PlanView } from './data';
import '../../../styles/interview.css';

export interface Topic { key: string; label: string; title: string; missing: number; full?: boolean }
/** Where each line of what is missing is put right. */
export const topicOf = (view: PlanView, words: string) => { const goal = goalNamed(view, words); return goal ? `goal:${goal.id}` : /at least one goal/i.test(words) ? 'goals' : /area/i.test(words) ? 'team' : 'finish'; };
export function topicsOf(view: PlanView, blockers: string[], /** How many suggestions wait. */ suggested = 0, /** The AI is at work, or stopped short: the page where it says so is there. */ making = false): Topic[] {
  const missing = (key: string) => blockers.filter((b) => topicOf(view, b) === key).length;
  const goals = view.goals.length ? view.goals.map((g, i) => ({ key: `goal:${g.id}`, label: g.goal || `Goal ${i + 1}`, title: `Goal ${i + 1}`, full: Boolean(g.goal && g.interventions.length && (!view.levels.objective.shown || g.objectives?.length)) })) : [{ key: 'goals', label: 'Goals', title: 'Goals' }];
  return [...goals, ...(suggested || making ? [{ key: 'suggested', label: suggested ? `Suggestions (${suggested})` : 'Suggestions', title: 'Suggested plan' }] : []), { key: 'about', label: 'About the member', title: 'About the member' }, { key: 'team', label: 'Care areas and team', title: 'Care areas and team' }, { key: 'finish', label: 'Sign and submit', title: 'Sign and submit' }].map((t) => ({ ...t, missing: missing(t.key) }));
}
const many = (n: number, word: string) => `${n} ${n === 1 ? word : `${word}s`}`;

export function PlanSteps({ view, blockers, topics, at, go, onAddGoal, suggest, ask, submit, saved, opening, children }: { view: PlanView; blockers: string[]; topics: Topic[]; at: string; go: (key: string) => void; onAddGoal?: () => void; /** Asks for suggestions for the whole plan. */ suggest?: ReactNode; /** The assistant is on. */ ask?: boolean; /** The button of the last step. */ submit: ReactNode; saved: ReactNode; /** What the member said, over the fields, as each topic of the assessment opens. */ opening?: ReactNode; children: ReactNode }) {
  const size = useSize(); const narrow = size !== 'web'; const [list, setList] = useState(false); const i = Math.max(0, topics.findIndex((t) => t.key === at)); const step = topics[i]!; const last = i === topics.length - 1;
  const to = (key: string) => { setList(false); go(key); };
  const rail = (
    <nav className="iv-topics" aria-label="Parts of the plan"><ol>{topics.map((t, n) => { const done = t.full && !t.missing && t.key !== step.key; const goal = t.key === 'goals' || t.key.startsWith('goal:') || t.key === 'suggested'; return (
      <Fragment key={t.key}>
        <li className={t.key === step.key ? 'is-here' : undefined}><button type="button" aria-current={t.key === step.key ? 'step' : undefined} onClick={() => to(t.key)}><span className={`iv-dot${done ? ' is-full' : ''}`}>{done ? <Icon name="check" size={12} /> : n + 1}</span><span><span className="l-clamp">{t.label}</span>{t.missing > 0 && <span className="pl-left">{t.missing} left</span>}</span></button></li>
        {/* A new goal is added where it will stand: under the last one. */}
        {onAddGoal && goal && topics[n + 1]?.key === 'about' && <li className="l-grid l-left"><Button type="text" icon={<Icon name="plus" />} onClick={() => { setList(false); onAddGoal(); }}>Add goal</Button>{suggest}</li>}
      </Fragment>); })}</ol></nav>
  );
  const sofar = view.goals.length > 0 && (
    <div className="iv-notes">
      <section className="iv-heard"><h2>Plan so far</h2><ul>{view.goals.map((g) => <li key={g.id}><span>{g.goal}</span><small>{[view.levels.objective.shown && many(g.objectives?.length ?? 0, 'step'), many(g.interventions.filter((a) => a.status !== 'cancelled').length, 'action')].filter(Boolean).join(', ')}</small></li>)}</ul></section>
      {blockers.length > 0 && <section className="iv-heard"><h2>Still to do</h2><ul>{gathered(blockers).map((b) => <li key={b.words}><span>{b.words.replace(/^“.*”: /, '')}</span></li>)}</ul></section>}
    </div>
  );
  return (
    <div className="iv">
      {!narrow && <aside className="iv-left">{rail}</aside>}
      <div className="iv-main">
        {narrow && <div className="iv-top">{ask && size === 'phone' && <Button shape="circle" type="text" icon={<Spark />} aria-label="Ask the assistant" className="pl-ask-top" onClick={openAsk} />}<button type="button" onClick={() => setList(true)}><strong>{step.title}</strong><span>{i + 1} of {topics.length}<Icon name="down" size={12} /></span></button><div className="iv-bars" aria-hidden>{topics.map((t, n) => <i key={t.key} className={n < i ? 'is-past' : n === i ? 'is-here' : undefined} />)}</div></div>}
        {opening}
        <section className="iv-card ss-box" aria-label={step.title}>{children}</section>
        <footer className="iv-foot">
          <Button size="large" type="text" disabled={i === 0} onClick={() => go(topics[i - 1]!.key)}>Back</Button>
          <span className="iv-saved">{saved}</span>
          {last ? submit : <Button size="large" type="primary" onClick={() => go(topics[i + 1]!.key)}>Continue</Button>}
        </footer>
      </div>
      {!narrow && <aside className="iv-right">{sofar}</aside>}
      {narrow && <Drawer open={list} onClose={() => setList(false)} placement="bottom" title="Parts of the plan" size="large"><div className="iv-sheet">{rail}{sofar}</div></Drawer>}
    </div>
  );
}
