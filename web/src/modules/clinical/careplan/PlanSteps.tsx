// A draft is written the way the assessment is taken (../interview): the topics at the left, one of them in the middle with its fields, Continue at the foot.
// What is still needed is marked at its topic and said once, where it is filled in. Precedents: our own assessment interview, which follows Mercury's application.
import { Button, Dropdown } from 'antd';
import type { ReactNode } from 'react';
import { Icon } from '../../../ui/Icon';
import { useSize } from '../../../ui/size';
import { goalNamed } from './PlanSide';
import type { PlanView } from './data';
import '../../../styles/interview.css';

export interface Topic { key: string; label: string; title: string; missing: number }
/** Where each line of what is missing is put right. */
export const topicOf = (view: PlanView, words: string) => { const goal = goalNamed(view, words); return goal ? `goal:${goal.id}` : /at least one goal/i.test(words) ? 'goals' : /area/i.test(words) ? 'team' : 'finish'; };
export function topicsOf(view: PlanView, blockers: string[]): Topic[] {
  const missing = (key: string) => blockers.filter((b) => topicOf(view, b) === key).length;
  const goals = view.goals.length ? view.goals.map((g, i) => ({ key: `goal:${g.id}`, label: g.goal || `Goal ${i + 1}`, title: `Goal ${i + 1} of ${view.goals.length}` })) : [{ key: 'goals', label: 'Goals', title: 'Goals' }];
  return [...goals, { key: 'about', label: 'About the member', title: 'About the member' }, { key: 'team', label: 'Care areas and team', title: 'Care areas and team' }, { key: 'finish', label: 'Sign and submit', title: 'Sign and submit' }].map((t) => ({ ...t, missing: missing(t.key) }));
}

export function PlanSteps({ topics, at, go, onAddGoal, submit, saved, children }: { topics: Topic[]; at: string; go: (key: string) => void; onAddGoal?: () => void; /** The button of the last step. */ submit: ReactNode; saved: ReactNode; children: ReactNode }) {
  const phone = useSize() === 'phone'; const i = Math.max(0, topics.findIndex((t) => t.key === at)); const step = topics[i]!; const last = i === topics.length - 1;
  const mark = (_: Topic, n: number) => <span className="iv-dot">{n + 1}</span>;
  const left = (t: Topic) => t.missing > 0 && <span className="pl-left">{t.missing} left</span>;
  return (
    <div className="pl-run">
      {phone ? <Dropdown trigger={['click']} menu={{ selectedKeys: [step.key], items: [...topics.map((t, n) => ({ key: t.key, label: <>{t.label} {left(t)}</>, icon: mark(t, n), onClick: () => go(t.key) })), ...(onAddGoal ? [{ key: '+', label: 'Add goal', icon: <Icon name="plus" />, onClick: onAddGoal }] : [])] }}><Button block className="pl-pick">{mark(step, i)}<span className="l-cut l-grow">{step.label}</span>{left(step)}<span className="l-quiet">{i + 1} of {topics.length}</span><Icon name="down" size={12} /></Button></Dropdown>
        : <nav className="iv-topics pl-topics" aria-label="Parts of the plan"><ol>{topics.map((t, n) => <li key={t.key} className={t.key === step.key ? 'is-here' : undefined}><button type="button" aria-current={t.key === step.key ? 'step' : undefined} onClick={() => go(t.key)}>{mark(t, n)}<span><span className="l-clamp">{t.label}</span>{left(t)}</span></button></li>)}</ol>
          {onAddGoal && <Button type="text" icon={<Icon name="plus" />} onClick={onAddGoal}>Add goal</Button>}</nav>}
      <div className="iv-main">
        <section className="iv-card ss-box pl-card" aria-label={step.title}>{children}</section>
        <footer className="iv-foot">
          <Button size="large" type="text" disabled={i === 0} onClick={() => go(topics[i - 1]!.key)}>Back</Button>
          <span className="iv-saved">{saved}</span>
          {last ? submit : <Button size="large" type="primary" onClick={() => go(topics[i + 1]!.key)}>Continue</Button>}
        </footer>
      </div>
    </div>
  );
}
