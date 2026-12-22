// How a deadline looks wherever it is shown.
import { Tag } from 'antd';
import { agencyToday } from '../../../lib/format';

export interface Clock { key: string; label: string; due: string | null; done: string | null; state: 'waiting' | 'due' | 'late' | 'met' | 'met_late' | 'moved'; required: boolean; note: string | null }
const days = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);
export function ClockTag({ clock: c }: { clock: Clock }) {
  if (c.state === 'met') return <Tag color="green">{c.key === 'support' ? 'Closed' : 'On time'}</Tag>;
  if (c.state === 'met_late') return <Tag color="orange">Late</Tag>;
  if (c.state === 'moved') return <Tag>Moved</Tag>;
  if (c.state === 'waiting' || !c.due) return <Tag>Not started</Tag>;
  const left = days(agencyToday(), c.due); const word = (n: number) => `${n} day${n === 1 ? '' : 's'}`;
  if (c.key === 'support') return left > 0 ? <Tag>{word(left)} left</Tag> : <Tag color="gold">Ready to review</Tag>;
  if (c.state === 'late') return <Tag color={c.required ? 'red' : 'gold'}>Overdue by {word(-left)}</Tag>;
  return <Tag color={left <= 2 ? 'gold' : 'blue'}>{left === 0 ? 'Due today' : `${word(left)} left`}</Tag>;
}
