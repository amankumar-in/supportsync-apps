// The day's work in one large line over the list: how much stands under Late, Do today and the other sections of now, counted as the sections count, and the way to go through all of it one by one.
// After the head of Basecamp's and Any.do's day: words on the ground, no box. It names no task, because the first one stands right under it.
import { Button } from 'antd';
import { Face } from '../../ui/Face';
import { TaskSummaryButton } from './Summary';

export interface DayCounts { urgent: number; read: number; late: number; today: number }

/** At the foot of the list that stands beside the open task: the two ways through the day. */
export const ListFoot = ({ onStart }: { onStart?: () => void }) => <div className="tk-foot">{onStart && <Button onClick={onStart}>Start queue</Button>}<TaskSummaryButton purpose="first" /></div>;

/** On a phone the first task leads the page as a card of its own (Asana's Home): whose it is, how late, and the way in. */
export function LeadTask({ subject, who, late, more, onOpen, onStart }: { subject: string; who: string | null; late: string | null; more: string | null; onOpen: () => void; onStart?: () => void }) {
  return (
    <section className="tk-first" aria-label="First task">
      <div>{late && <small className="is-late">{late}</small>}<h2>{subject}</h2><p>{[who, more].filter(Boolean).join(' · ')}</p></div>
      {who && <Face name={who} size="head" />}
      <div className="tk-first-do pg-lead-do">{onStart && <Button onClick={onStart}>Start queue</Button>}<Button type="primary" onClick={onOpen}>Open</Button></div>
    </section>
  );
}

export function UpNext({ day, approve, fix, onStart }: { /** What the sections of the list hold; not there until the list is loaded. */ day?: DayCounts; approve: number; fix: number; /** Not given while the queue is already being worked through. */ onStart?: () => void }) {
  const parts = day ? [day.urgent && [`${day.urgent} urgent`, true], day.read && [`${day.read} to read`, true], day.late && [`${day.late} late`, true], approve && [`${approve} to approve`], fix && [`${fix} to fix`], day.today && [`${day.today} to do today`]].filter(Boolean) as Array<[string, boolean?]> : [];
  return (
    <section className="tk-up" aria-label="Today">
      <h2>{parts.length ? parts.map(([words, now], i) => <span key={words} className={now ? 'is-now' : undefined}>{words}{i < parts.length - 1 ? ', ' : ''}</span>) : 'Today’s tasks'}</h2>
      <div className="tk-up-do pg-lead-do">
        <TaskSummaryButton purpose="first" />
        {onStart && <Button type="primary" className="tk-up-go" onClick={onStart}>Start queue</Button>}
      </div>
    </section>
  );
}
