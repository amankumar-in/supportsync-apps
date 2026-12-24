// Funding: grants after award. Registers the funding screens: the grants home, the grant page, possible duplicate funding and settings.
import { lazy } from '../../../lib/ahead';
import { registerModule } from '../../registry';
import '../../../styles/workforce.css';

const page = <T extends string>(load: () => Promise<Record<T, React.ComponentType>>, name: T) => lazy(() => load().then((m) => ({ default: m[name] })));

registerModule({
  routes: [
    { path: '/funding', element: page(() => import('./FundingHome'), 'FundingHome') },
    { path: '/funding/grants/:id', element: page(() => import('./GrantPage'), 'GrantPage') },
    { path: '/funding/flags', element: page(() => import('./FlagsPage'), 'FlagsPage') },
    { path: '/funding/sources', element: page(() => import('./SourcesPage'), 'SourcesPage') },
    { path: '/funding/settings', element: page(() => import('./SettingsPage'), 'SettingsPage') },
  ],
});
