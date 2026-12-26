// Tasks: the one to-do list. Manual tasks and the tasks workflows make for their steps live together.
import { lazy } from '../../lib/ahead';
import { Navigate, useSearchParams } from 'react-router';
import { registerModule } from '../registry';

function OldWorkPage() { return <Navigate to="/tasks" replace />; }
/** Approvals and My billing fixes were pages of their own; what waits there stands in the list of Tasks now, and their other lists are views of Tasks. The words of the address go along. */
const APPROVALS: Record<string, string> = { mine: 'view=asked', history: 'view=finished', scheduling: 'view=scheduling', releases: 'view=releases' };
function ToTasks({ from }: { from: 'approvals' | 'fixes' }) {
  const [params] = useSearchParams(); const rest = new URLSearchParams(params); const tab = rest.get('tab'); rest.delete('tab');
  const to = from === 'fixes' ? (tab === 'services' ? 'view=services' : 'kind=fix') : APPROVALS[tab ?? ''] ?? 'kind=approve';
  return <Navigate to={`/tasks?${to}${rest.toString() ? `&${rest}` : ''}`} replace />;
}

registerModule({
  routes: [
    { path: '/tasks', element: lazy(() => import('./TasksPage').then((m) => ({ default: m.TasksPage }))) },
    // My day was folded into Home; old links and bookmarks still arrive.
    { path: '/my-day', element: () => <Navigate to="/" replace /> },
    // The former "Workflow work" page now lives inside Tasks.
    { path: 'work', element: OldWorkPage },
    { path: '/approvals', element: () => <ToTasks from="approvals" /> },
    { path: '/billing/fixes', element: () => <ToTasks from="fixes" /> },
  ],
});
