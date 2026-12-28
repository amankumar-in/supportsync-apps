// How a deadline looks wherever it is shown.
import { agencyToday } from '../../../lib/format';
import { Status } from '../../../ui/Page';

export interface Clock { key: string; label: string; due: string | null; done: string | null; state: 'waiting' | 'due' | 'late' | 'met' | 'met_late' | 'moved'; required: boolean; note: string | null }
const days = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);
export function ClockTag({ clock: c }: { clock: Clock }) {
  if (c.state === 'met') return <Status tone="good">{c.key === 'support' ? 'Closed' : 'On time'}</Status>;
  if (c.state === 'met_late') return <Status tone="warn">Late</Status>;
  if (c.state === 'moved') return <Status tone="none">Moved</Status>;
  if (c.state === 'waiting' || !c.due) return <Status tone="none">Not started</Status>;
  const left = days(agencyToday(), c.due); const word = (n: number) => `${n} day${n === 1 ? '' : 's'}`;
  if (c.key === 'support') return left > 0 ? <Status tone="none">{word(left)} left</Status> : <Status tone="warn">Ready to review</Status>;
  if (c.state === 'late') return <Status tone="bad">Overdue by {word(-left)}</Status>;
  return <Status tone={left <= 2 ? 'warn' : 'none'}>{left === 0 ? 'Due today' : `${word(left)} left`}</Status>;
}
