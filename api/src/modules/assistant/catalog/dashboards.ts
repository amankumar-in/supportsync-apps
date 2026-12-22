// Assistant catalog: dashboard routes (/api/dashboards).
import { route, skip } from '../catalog.js';

route('GET /api/dashboards/home', 'get_home_dashboard', 'Get my home dashboard', 'read', 'Returns the dashboard shown on the current user\'s home.');
route('POST /api/dashboards', 'create_dashboard', 'Create a dashboard', 'final', 'Saves a new dashboard, with who can see it.', { fields: { definition: 'widgets and filters', visibility: 'who can see it', sharedRoles: 'role keys it is shared with', defaultRoles: 'roles that get it as home' } });
route('GET /api/dashboards/:id', 'get_dashboard', 'Get a dashboard', 'read', 'Returns a dashboard\'s definition. id: the dashboard.');
route('PATCH /api/dashboards/:id', 'update_dashboard', 'Change or share a dashboard', 'final', 'Changes a dashboard\'s widgets or who can see it. id: the dashboard.', { fields: { visibility: 'who can see it', sharedRoles: 'role keys', defaultRoles: 'roles that get it as home' } });
route('DELETE /api/dashboards/:id', 'delete_dashboard', 'Delete a dashboard', 'final', 'Deletes a dashboard. id: the dashboard.');
route('POST /api/dashboards/:id/duplicate', 'copy_dashboard', 'Copy a dashboard', 'change', 'Makes a private copy of a dashboard. id: the dashboard.');
route('GET /api/dashboards/filter-options', 'list_dashboard_filter_options', 'List dashboard filter choices', 'read', 'Lists programs, health plans, teams and staff that dashboards can filter by.');
route('POST /api/dashboards/period-text', 'get_period_wording', 'Describe a date period', 'read', 'Returns the wording of a date period.', { fields: { date: 'period name, or a from and to pair' } });

skip('file download', 'POST /api/dashboards/:id/export');
skip('screen preferences', 'POST /api/dashboards/home', 'POST /api/dashboards/:id/favorite');
