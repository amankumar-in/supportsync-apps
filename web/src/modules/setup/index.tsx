import { lazy } from 'react';
import { registerModule } from '../registry';

registerModule({
  routes: [
    { path: 'setup/*', element: lazy(() => import('./SetupPage').then((m) => ({ default: m.SetupPage }))) },
    { path: 'account', element: lazy(() => import('./PersonalSettingsPage').then((m) => ({ default: m.AccountRedirect }))) },
    { path: 'settings', element: lazy(() => import('./PersonalSettingsPage').then((m) => ({ default: m.AccountRedirect }))) },
    { path: 'settings/:section', element: lazy(() => import('./PersonalSettingsPage').then((m) => ({ default: m.PersonalSettingsPage }))) },
    { path: 'admin/todo', element: lazy(() => import('./TodoSetupPage').then((m) => ({ default: m.TodoSetupPage }))) },
    { path: 'admin/security', element: lazy(() => import('./AdminSecurityPage').then((m) => ({ default: m.AdminSecurityPage }))) },
    { path: 'admin', element: lazy(() => import('./AdminHomePage').then((m) => ({ default: m.AdminHomePage }))) },
  ],
  nav: [
    { key: 'setup-agency', label: 'Agency', path: '/setup/agency', group: 'setup', permission: 'setup.agency', order: 1 },
    { key: 'setup-users', label: 'Users and teams', path: '/setup/users', group: 'setup', permission: 'setup.users', order: 2 },
    { key: 'setup-roles', label: 'Roles and permissions', path: '/setup/roles', group: 'setup', permission: 'setup.roles', order: 3 },
    { key: 'setup-objects', label: 'Record types and fields', path: '/setup/objects', group: 'setup', permission: 'setup.customize', order: 4 },
    { key: 'setup-lists', label: 'Dropdown lists', path: '/setup/lists', group: 'setup', permission: 'setup.customize', order: 5 },
    { key: 'setup-audit', label: 'Audit trail', path: '/setup/audit', group: 'setup', permission: 'audit.view', order: 9 },
  ],
});
