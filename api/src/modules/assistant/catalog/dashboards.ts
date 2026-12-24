// Assistant catalog: dashboard routes (/api/dashboards).
import { FILE, card, route, takes } from '../catalog.js';

route('GET /api/dashboards/home', 'get_home_dashboard', 'Get my home dashboard', 'read', 'Returns the dashboard shown on the current user\'s home.');
route('POST /api/dashboards', 'create_dashboard', 'Create a dashboard', 'final', 'Saves a new dashboard, with who can see it.', { fields: { definition: 'widgets and filters', visibility: 'who can see it', sharedRoles: 'role keys it is shared with', defaultRoles: 'roles that get it as home' } });
route('GET /api/dashboards/:id', 'get_dashboard', 'Get a dashboard', 'read', 'Returns a dashboard\'s definition. id: the dashboard.');
route('PATCH /api/dashboards/:id', 'update_dashboard', 'Change or share a dashboard', 'final', 'Changes a dashboard\'s widgets or who can see it. id: the dashboard.', { fields: { visibility: 'who can see it', sharedRoles: 'role keys', defaultRoles: 'roles that get it as home' } });
route('DELETE /api/dashboards/:id', 'delete_dashboard', 'Delete a dashboard', 'final', 'Deletes a dashboard. id: the dashboard.');
route('POST /api/dashboards/:id/duplicate', 'copy_dashboard', 'Copy a dashboard', 'change', 'Makes a private copy of a dashboard. id: the dashboard.');
route('GET /api/dashboards/filter-options', 'list_dashboard_filter_options', 'List dashboard filter choices', 'read', 'Lists programs, health plans, teams and staff that dashboards can filter by.');
route('POST /api/dashboards/period-text', 'get_period_wording', 'Describe a date period', 'read', 'Returns the wording of a date period.', { fields: { date: 'period name, or a from and to pair' } });
card('POST /api/dashboards/:id/export', 'export_dashboard', 'Export a dashboard', 'A dashboard as a PDF. id: the dashboard.', { does: 'file', button: 'Download' });
route('POST /api/dashboards/home', 'show_dashboard_on_home', 'Show a dashboard on my Home', 'change', 'Puts a dashboard on the person’s own Home page. dashboardId: the dashboard, or null to take it off.');
route('POST /api/dashboards/:id/favorite', 'favorite_dashboard', 'Mark a dashboard as favorite', 'change', 'Adds a dashboard to the person’s favorites or takes it off. id: the dashboard.');
card('POST /api/dashboards/images', 'upload_dashboard_picture', 'Add a picture for a dashboard', 'The person chooses the picture. Then put it on the dashboard with update_dashboard, as a widget of the kind image.', { does: 'upload', button: 'Upload picture', asks: [FILE('Picture', 'image/png,image/jpeg,image/webp')], tell: ['id'] }, { input: takes({}) });
card('GET /api/dashboards/images/:id', 'open_dashboard_picture', 'Open a picture of a dashboard', 'id: the picture.', { does: 'file', button: 'Open' });
route('POST /api/dashboards/run-widget', 'get_dashboard_widget', 'Get the numbers of a dashboard widget', 'read', 'Returns what one widget of a dashboard shows. dashboardId and widgetId: a saved one, as get_dashboard lists them.', { fields: { filters: 'date, program, payer, careManager, team, site or scope', compare: 'previous or year' } });
