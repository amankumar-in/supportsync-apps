// "3 days left" or "2 days late" beside each open item of a register. The server works out which deadline comes next for an item.
import { useQuery } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { Status } from '../../ui/Page';

export function useTimeLeft(ids: string[]) {
  const q = useQuery({ queryKey: ['compliance', 'items', 'left'], enabled: ids.length > 0, queryFn: () => api<{ items: Array<{ id: string; days_left: number | null }> }>('/api/compliance/items') });
  return (id: string) => {
    const left = q.data?.items.find((x) => x.id === id)?.days_left; if (left === undefined) return q.data ? '—' : null; if (left === null) return 'No due date';
    const days = (n: number) => `${n} ${n === 1 ? 'day' : 'days'}`;
    return left < 0 ? <Status tone="bad">{days(-left)} late</Status> : left === 0 ? <Status tone="warn">Due today</Status> : left <= 3 ? <Status tone="warn">{days(left)} left</Status> : <>{days(left)} left</>;
  };
}
