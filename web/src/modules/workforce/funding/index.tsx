// Funding: grants after award. Registers the funding screens: the grants page with duplicate funding as its last tab, the grant page, and funding sources with the reminder days.
import { Navigate, useSearchParams } from 'react-router';
import { lazy } from '../../../lib/ahead';
import { registerModule } from '../../registry';
import '../../../styles/workforce.css';

/** Duplicate funding was a page of its own; it is the last tab of Grants now. Its old tab becomes the state there, and the chosen grant and service go along. */
function ToFlags() {
  const [params] = useSearchParams(); const rest = new URLSearchParams(params); const state = rest.get('tab'); rest.delete('tab'); if (state && state !== 'open') rest.set('state', state);
  return <Navigate to={`/funding?tab=flags${rest.toString() ? `&${rest}` : ''}`} replace />;
}

const page = <T extends string>(load: () => Promise<Record<T, React.ComponentType>>, name: T) => lazy(() => load().then((m) => ({ default: m[name] })));

registerModule({
  routes: [
    { path: '/funding', element: page(() => import('./FundingHome'), 'FundingHome') },
    { path: '/funding/grants/:id', element: page(() => import('./GrantPage'), 'GrantPage') },
    { path: '/funding/flags', element: () => <ToFlags /> },
    { path: '/funding/sources', element: page(() => import('./SourcesPage'), 'SourcesPage') },
    { path: '/funding/settings', element: () => <Navigate to="/funding/sources" replace /> },
  ],
});
