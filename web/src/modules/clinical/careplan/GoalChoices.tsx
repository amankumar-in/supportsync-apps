// The goals that our own assessment suggests, each beside its first tasks, in this order: what is about safety, the few to start with, and then, not chosen, the member’s other goals, what they want help with now, what else was found, and what can wait.
// Keep, change or drop each one; nothing is saved before the button at the top. Precedent: Linear's project plan, where a goal stands at the left and its issues at the right.
import { Button, Checkbox } from 'antd';
import { Link } from 'react-router';
import { Icon, type IconName } from '../../../ui/Icon';
import type { GoalDraft } from './GoalFields';
import { GoalTasks } from './GoalTasks';

export interface Choice extends GoalDraft { key: string; wants?: 'now' | 'later' | 'no' | null; next?: string | null; private?: boolean; /** More tasks that fit, offered under “Add task”. */ ideas?: string[]; first?: boolean; steps_for?: string | null; sources: Array<{ kind: string; label: string; quote?: string | null; path?: string | null }> }
interface Props<T extends Choice> { goals: T[]; own: (g: T) => boolean; keep: string[]; start: string; lead?: string; onKeep: (key: string, on: boolean) => void; onEdit: (g: T) => void; onSteps: (g: T) => void; onChange: (key: string, interventions: GoalDraft['interventions']) => void }

export function GoalChoices<T extends Choice>({ goals, own, keep, start, lead, onKeep, onEdit, onSteps, onChange }: Props<T>) {
  const waits = (g: T) => g.wants === 'later' || g.wants === 'no';
  const safety = (g: T) => !waits(g) && (g.key === 'f_safety_plan' || g.domain === 'safety');
  const rest = goals.filter((g) => !g.first && !safety(g));
  const groups: Array<[string, IconName, T[]]> = [['Safety first', 'shield', goals.filter(safety)], ['Start with these', 'flag', goals.filter((g) => g.first && !safety(g))], ['More in the member’s own words', 'chat', rest.filter(own)], ['Wants help now', 'hand', rest.filter((g) => !own(g) && g.wants === 'now')], ['Also found', 'search', rest.filter((g) => !own(g) && !g.wants)], ['Can wait', 'clock', rest.filter((g) => !own(g) && waits(g))]];
  const time = (days: number) => (days >= 180 ? `${Math.round(days / 30)} months` : `${days} days`);
  const topics = (g: T) => g.sources.map((s) => ({ path: s.path, name: s.label.split(': ').at(-1)! })).filter((s, i, all) => all.findIndex((o) => o.name === s.name) === i);
  return (
    <div className="gc">
      {groups.map(([title, icon, list]) => list.length > 0 && (
        <section key={title} aria-label={title}>
          <h2><span className="gc-mark"><Icon name={icon} size={20} /></span>{title}</h2>
          <ul>{list.map((g) => { const on = keep.includes(g.key); return (
            <li key={g.key} className={on ? undefined : 'is-off'}>
              <Checkbox aria-label={`Keep: ${g.text}`} checked={on} onChange={(e) => onKeep(g.key, e.target.checked)} />
              <div className="gc-goal">
                <h3>{g.text}</h3>
                {g.problem && <p>{g.problem}</p>}
                <p className="gc-from">{Boolean(g.target_days) && <span>{time(g.target_days!)}</span>}{own(g) && g.first && <span>In the member’s own words</span>}{!g.sources.length && <span>Every plan has a health goal</span>}{waits(g) && <span>{g.wants === 'no' ? 'Said no thanks' : 'Wants it later'}</span>}{g.private && <span><Icon name="lock" size={12} /> Told in private</span>}{topics(g).map((s) => <span key={s.name}>{s.path ? <>From <Link to={s.path}>{s.name}</Link></> : `From ${s.name}`}</span>)}</p>
                {g.steps_for && <Button size="small" onClick={() => onSteps(g)}>Review steps</Button>}
              </div>
              <Button className="gc-edit" type="text" icon={<Icon name="edit" size={16} />} aria-label={`Edit goal: ${g.text}`} onClick={() => onEdit(g)} />
              {on && <GoalTasks goal={g} ideas={g.ideas ?? []} start={start} onChange={(interventions) => onChange(g.key, interventions)} />}
            </li>); })}</ul>
        </section>))}
      <p className="gc-when">Tasks go on {lead ? `${lead}’s` : 'the care manager’s'} list when the plan is approved. Needs you leave out stay on the plan for later.</p>
    </div>
  );
}
