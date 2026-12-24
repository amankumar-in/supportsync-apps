// The next open task of each member, beside the name in the members list. Late in red, today in amber, as on the task list.
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { agencyToday, formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { hideName, usePrivacy } from '../../lib/privacy';
import { listRecords } from '../../lib/records';
import type { RecordRow } from '../../lib/types';

/** Every open task of these members, soonest first, however many pages that takes. */
async function openTasks(ids: string[]) {
  const rows: RecordRow[] = [];
  for (let page = 1; ; page++) {
    const got = await listRecords('task', { filters: [{ field: 'member_id', op: 'in', value: ids }, { field: 'status', op: 'in', value: ['open', 'in_progress', 'waiting'] }], match: 'and', sort: [{ field: 'due_date', dir: 'asc' }], page, pageSize: 200 });
    rows.push(...got.records);
    if (got.records.length === 0 || rows.length >= got.total) return rows;
  }
}

export function useNextStep(ids: string[]) {
  const [privacy] = usePrivacy(); const { can } = useMeta(); const on = can('task.view');
  const tasks = useQuery({ queryKey: ['records', 'task', 'next-step', ids], queryFn: () => openTasks(ids), enabled: on && ids.length > 0, staleTime: 30_000 });
  if (!on) return null;
  const next = new Map<string, RecordRow>();
  for (const t of tasks.data ?? []) { const id = String(t.member_id); const had = next.get(id); if (!had || (!had.due_date && t.due_date)) next.set(id, t); }
  const today = agencyToday();
  return (id: string) => {
    if (tasks.isError) return <span className="ss-quiet">Not loaded</span>;
    const t = next.get(id); if (!t) return tasks.data ? <span className="ss-quiet">None</span> : null;
    const due = t.due_date ? String(t.due_date).slice(0, 10) : null;
    return <Link to={`/tasks?task=${t.id}`} className={`ls-next${due && due < today ? ' is-late' : due === today ? ' is-today' : ''}`}><span>{privacy ? hideName(String(t.subject), t._labels?.member_id) : String(t.subject)}</span><small>{!due ? 'No due date' : due < today ? `Late, due ${formatDate(due).replace(/, \d{4}$/, '')}` : due === today ? 'Today' : formatDate(due).replace(/, \d{4}$/, '')}</small></Link>;
  };
}
