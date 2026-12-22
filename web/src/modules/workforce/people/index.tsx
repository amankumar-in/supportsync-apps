// Staff: people records (directory, profiles), credentialing, training, supervision, time off and onboarding.
import { lazy } from 'react';
import { registerModule } from '../../registry';

const page = <T extends string>(load: () => Promise<Record<T, React.ComponentType>>, name: T) => lazy(() => load().then((m) => ({ default: m[name] })));

registerModule({
  routes: [
    { path: '/workforce', element: page(() => import('./HomePage'), 'StaffHomePage') },
    { path: '/workforce/staff', element: page(() => import('./DirectoryPage'), 'DirectoryPage') },
    { path: '/workforce/staff/:userId', element: page(() => import('./StaffPage'), 'StaffPage') },
    { path: '/workforce/credentials', element: page(() => import('./CredentialsPage'), 'CredentialsPage') },
  ],
});
