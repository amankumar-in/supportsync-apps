// Assistant catalog: report routes (/api/reports).
import { route, skip } from '../catalog.js';

route('GET /api/reports/home', 'list_reports', 'List reports and dashboards', 'read', 'Lists the reports, dashboards and folders the user can see, with report settings.');
route('GET /api/reports/settings', 'get_report_settings', 'Get report settings', 'read', 'Returns the fiscal year start and the small-number hiding threshold.');
route('PUT /api/reports/settings', 'update_report_settings', 'Change report settings', 'change', 'Changes the fiscal year start or raises the small-number threshold. Needs the permission to customize setup.', { fields: { fiscalStart: 'first month, 1 to 12', suppressThreshold: 'counts below this are hidden' } });
route('GET /api/reports/formula-help', 'get_report_formula_help', 'Get report formula help', 'read', 'Lists the functions report formulas can use.');
route('GET /api/reports/library', 'list_report_library', 'List the built-in report library', 'read', 'Lists built-in reports, packs and dashboards and which are installed.');
route('POST /api/reports/library/install', 'install_library_reports', 'Install built-in reports', 'change', 'Installs or restores built-in reports and dashboards; without keys, all of them.', { fields: { keys: 'library keys' } });
route('POST /api/reports/run', 'get_unsaved_report_results', 'Run an unsaved report', 'read', 'Runs a report definition without saving it.', { fields: { definition: 'report definition: object, columns, filters, groups, measures' } });
route('POST /api/reports/:id/run', 'get_report_results', 'Run a saved report', 'read', 'Runs a saved report and returns its rows and totals. id: the report.', { fields: { extraFilters: 'filters added for this run', drill: 'group to open into records', compare: 'compare with an earlier period' } });
route('POST /api/reports', 'create_report', 'Save a new report', 'final', 'Saves a new report, with who can see it.', { fields: { definition: 'report definition', visibility: 'who can see it', sharedRoles: 'role keys it is shared with', outsideSharing: 'true when totals may leave the agency' } });
route('GET /api/reports/:id', 'get_report', 'Get a saved report', 'read', 'Returns a report\'s definition and release status. id: the report.');
route('PATCH /api/reports/:id', 'update_report', 'Change or share a report', 'final', 'Changes a report\'s definition, folder or who can see it. id: the report.', { fields: { visibility: 'who can see it', sharedRoles: 'role keys it is shared with' } });
route('DELETE /api/reports/:id', 'delete_report', 'Delete a report', 'final', 'Deletes a report. id: the report.');
route('POST /api/reports/:id/duplicate', 'copy_report', 'Copy a report', 'change', 'Makes a private copy of a report. id: the report.');
route('GET /api/reports/:id/versions', 'list_report_versions', 'List report versions', 'read', 'Lists earlier versions of a report. id: the report.');
route('GET /api/reports/:id/versions/:version', 'get_report_version', 'Get an earlier report version', 'read', 'Returns one earlier version. id: the report. version: the version number.');
route('POST /api/reports/:id/versions/:version/restore', 'restore_report_version', 'Restore an earlier report version', 'change', 'Puts an earlier version of a report back. id: the report. version: the version number.');
route('POST /api/reports/folders', 'create_report_folder', 'Create a report folder', 'change', 'Creates a folder for reports.', { fields: { parentId: 'id of the parent folder' } });
route('PATCH /api/reports/folders/:id', 'update_report_folder', 'Rename or move a report folder', 'change', 'Renames or moves a report folder. id: the folder.', { fields: { parentId: 'id of the parent folder' } });
route('DELETE /api/reports/folders/:id', 'delete_report_folder', 'Delete a report folder', 'final', 'Deletes a report folder. id: the folder.');
route('POST /api/reports/:id/release-requests', 'request_report_release', 'Ask to share a report outside', 'change', 'Asks for approval to share a report\'s totals with an outside recipient. id: the report.', { fields: { recipient: 'who will receive it', purpose: 'why' } });
route('POST /api/reports/how-counted', 'explain_report_numbers', 'Explain how a report is counted', 'read', 'Says how each number of a report is counted: the records, the conditions, what a rate is out of, the period and what is left out.', { fields: { reportId: 'the saved report', definition: 'an unsaved report definition, in place of reportId' } });
route('GET /api/reports/releases', 'list_report_release_requests', 'List report release requests', 'read', 'Lists requests to share reports outside.');
route('POST /api/reports/releases/:id/decide', 'decide_report_release', 'Approve or refuse a report release', 'final', 'The approver allows or refuses sharing a report outside. id: the request.', { fields: { expiresOn: 'date the approval ends, YYYY-MM-DD' } });

route('GET /api/reports/schedules', 'list_report_schedules', 'List report schedules', 'read', 'Lists scheduled report deliveries you own or receive.');
route('POST /api/reports/schedules', 'create_report_schedule', 'Schedule a report', 'final', 'Sets up repeated delivery of a report or dashboard to active staff, in the app or by email.', { fields: { targetKind: 'report or dashboard', targetId: 'id of the report or dashboard', spec: 'how often and when', recipients: 'users: list of staff user ids; roles: list of role keys. Each person gets only what their own role may see.', alert: 'only send when a measure crosses a value' } });
route('PATCH /api/reports/schedules/:id', 'update_report_schedule', 'Change or pause a schedule', 'final', 'Send only paused to pause or resume; otherwise send the whole schedule. Only its owner or a role manager. id: the schedule.', { input: { type: 'object', additionalProperties: true, properties: { paused: { type: 'boolean' }, name: { type: 'string' }, targetKind: { type: 'string', enum: ['report', 'dashboard'] }, targetId: { type: 'string' }, spec: { type: 'object' }, recipients: { type: 'object' }, format: { type: 'string' }, deliverInApp: { type: 'boolean' }, deliverEmail: { type: 'boolean' } } } });
route('DELETE /api/reports/schedules/:id', 'delete_report_schedule', 'Delete a report schedule', 'change', 'Removes a schedule so it stops running. id: the schedule.');
route('POST /api/reports/schedules/:id/run-now', 'deliver_scheduled_report_now', 'Deliver a scheduled report now', 'final', 'Runs a schedule now and delivers it to its recipients. id: the schedule.');
route('POST /api/reports/schedules/preview', 'get_schedule_run_times', 'Preview schedule run times', 'read', 'Shows the next three times a schedule would run.', { fields: { spec: 'how often and when' } });
route('POST /api/reports/schedules/recipients', 'check_schedule_recipients', 'Check who can open a scheduled report', 'read', 'Says which of the chosen people or roles could not open the report, and why.', { fields: { targetKind: 'report or dashboard', targetId: 'id of the report or dashboard', recipients: 'users: staff user ids; roles: role keys' } });
route('GET /api/reports/runs', 'list_report_runs', 'List report deliveries', 'read', 'Lists past scheduled report runs.', { fields: { scheduleId: 'id of the schedule' } });
route('GET /api/reports/runs/:id', 'get_report_run', 'Get a report delivery', 'read', 'Returns one run\'s status and counts. id: the run.');
route('POST /api/reports/ecm-summary', 'get_ecm_summary', 'Get the ECM summary', 'read', 'Returns Enhanced Care Management figures for a period.', { fields: { from: 'YYYY-MM-DD', to: 'YYYY-MM-DD', programId: 'program id', payerId: 'health plan id' } });

skip('file download', 'POST /api/reports/export', 'POST /api/reports/:id/export', 'GET /api/reports/runs/:id/file', 'GET /api/reports/releases/:id/file', 'POST /api/reports/ecm-summary/export');
skip('screen preferences', 'POST /api/reports/:id/favorite');
