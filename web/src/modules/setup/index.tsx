import { lazy } from '../../lib/ahead';
import { registerModule } from '../registry';

registerModule({
  routes: [
    { path: 'setup/*', element: lazy(() => import('./SetupPage').then((m) => ({ default: m.SetupPage }))) },
    { path: 'account', element: lazy(() => import('./PersonalSettingsPage').then((m) => ({ default: m.AccountRedirect }))) },
    { path: 'settings', element: lazy(() => import('./PersonalSettingsPage').then((m) => ({ default: m.AccountRedirect }))) },
    { path: 'settings/:section', element: lazy(() => import('./PersonalSettingsPage').then((m) => ({ default: m.PersonalSettingsPage }))) },
    { path: 'admin/todo', element: lazy(() => import('./TodoSetupPage').then((m) => ({ default: m.TodoSetupPage }))) },
    { path: 'admin/security', element: lazy(() => import('./AdminSecurityPage').then((m) => ({ default: m.AdminSecurityPage }))) },
    { path: 'admin/support-access', element: lazy(() => import('../security/SupportAccess').then((m) => ({ default: m.SupportAccessPage }))) },
    { path: 'admin', element: lazy(() => import('./AdminHomePage').then((m) => ({ default: m.AdminHomePage }))) },
  ],
  nav: [
    { key: 'setup-agency', label: 'Agency profile', path: '/setup/agency', group: 'setup', permission: 'setup.agency', order: 1 },
    { key: 'setup-teams', label: 'Teams', path: '/setup/teams', group: 'setup', permission: 'setup.users', order: 2 },
    { key: 'setup-roles', label: 'Roles and permissions', path: '/setup/roles', group: 'setup', permission: 'setup.roles', order: 3 },
    { key: 'setup-names', label: 'Names', path: '/setup/names', group: 'setup', permission: 'setup.customize', order: 4 },
    { key: 'setup-languages', label: 'Languages', path: '/setup/languages', group: 'setup', permission: 'setup.customize', order: 4 },
    { key: 'setup-objects', label: 'Object manager', path: '/setup/objects', group: 'setup', permission: 'setup.customize', order: 4 },
    { key: 'setup-lists', label: 'Picklists', path: '/setup/lists', group: 'setup', permission: 'setup.customize', order: 5 },
    { key: 'setup-history', label: 'Setup history', path: '/setup/history', group: 'setup', permission: 'setup.customize', order: 6 },
    { key: 'setup-audit', label: 'Audit log', path: '/setup/audit', group: 'setup', permission: 'audit.view', order: 9 },
  ],
});
