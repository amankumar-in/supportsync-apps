// Tasks: the one to-do list. Manual tasks and the tasks workflows make for their steps live together.
import { lazy } from '../../lib/ahead';
import { Navigate } from 'react-router';
import { registerModule } from '../registry';

function OldWorkPage() { return <Navigate to="/tasks" replace />; }

registerModule({
  routes: [
    { path: '/tasks', element: lazy(() => import('./TasksPage').then((m) => ({ default: m.TasksPage }))) },
    // My day was folded into Home; old links and bookmarks still arrive.
    { path: '/my-day', element: () => <Navigate to="/" replace /> },
    // The former "Workflow work" page now lives inside Tasks.
    { path: 'work', element: OldWorkPage },
  ],
});
