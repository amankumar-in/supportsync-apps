// Assistant catalog: agency setup routes (/api/setup).
import { route, skip } from '../catalog.js';

route('PATCH /api/setup/agency', 'update_agency_details', 'Change agency details', 'final', 'Changes the agency\'s name, NPI, tax ID, time zone, address, phone, branding or settings. Needs the permission to set up the agency.', { fields: { npi: '10 digits', taxId: '9 digits', settings: 'agency settings keys to replace' } });
route('DELETE /api/setup/invitations/:id', 'cancel_staff_invitation', 'Cancel a staff invitation', 'final', 'Cancels an invitation so the person can no longer join with it. id: the invitation.');
route('PATCH /api/setup/users/:id', 'update_staff_access', 'Change a staff member\'s access', 'final', 'Changes a person\'s role, team, supervisor, email, credentials or whether they are active; deactivating signs them out. id: the staff membership.', { fields: { roleId: 'id of the role', teamId: 'id of the team', supervisorUserId: 'user id of the supervisor', status: 'active or deactivated', npi: '10 digits' } });
route('GET /api/setup/roles', 'list_roles', 'List staff roles', 'read', 'Lists roles; people who manage users or roles also see their permissions.');
route('POST /api/setup/roles', 'create_role', 'Create a role', 'final', 'Creates a role with permissions and record access. Needs the permission to manage roles.', { fields: { permissions: 'permission keys (see the permissions list)', recordAccess: 'own, team or all' } });
route('PATCH /api/setup/roles/:id', 'update_role', 'Change what a role allows', 'final', 'Changes a role\'s name, permissions or record access; it affects everyone with the role. id: the role.', { fields: { permissions: 'the whole list of permission keys', recordAccess: 'own, team or all' } });
route('DELETE /api/setup/roles/:id', 'delete_role', 'Delete a custom role', 'final', 'Permanently deletes a custom role nobody has. id: the role.');
route('POST /api/setup/teams', 'create_team', 'Create a team', 'change', 'Creates a staff team.', { fields: { leadUserId: 'user id of the lead' } });
route('PATCH /api/setup/teams/:id', 'update_team', 'Change a team', 'change', 'Renames a team or changes its lead. id: the team.', { fields: { leadUserId: 'user id of the lead' } });
route('DELETE /api/setup/teams/:id', 'delete_team', 'Delete a team', 'final', 'Permanently deletes a team. id: the team.');
route('GET /api/setup/objects/:object', 'get_record_type_setup', 'Get a record type\'s customization', 'read', 'Returns a record type\'s fields, layout changes and custom fields. object: the record type key.');
route('PUT /api/setup/objects/:object', 'update_record_type_layout', 'Change a record type\'s layout', 'change', 'Replaces the agency\'s labels, hidden and required fields, sections and list columns for a record type. Read the current setup first. object: the record type key.');
route('POST /api/setup/objects/:object/fields', 'add_custom_field', 'Add a custom field', 'change', 'Adds an agency field to a record type. object: the record type key.', { fields: { picklist: 'key of an existing dropdown list', options: 'options of a new dropdown', ref: 'record type a lookup points to' } });
route('PATCH /api/setup/fields/:id', 'update_custom_field', 'Change a custom field', 'final', 'Changes a custom field\'s label, help, required, sensitive or active state. Sensitive changes who can see it. id: the custom field.');
route('PUT /api/setup/picklists/:key', 'update_dropdown_list', 'Change a dropdown list', 'change', 'Replaces a dropdown list\'s options; standard values left out are retired, not removed. Locked lists cannot change. key: the list key.', { fields: { options: 'the whole list of options' } });
route('DELETE /api/setup/picklists/:key', 'reset_dropdown_list', 'Reset a dropdown list', 'final', 'Removes the agency\'s changes to a standard dropdown list. key: the list key.');

skip('shows invitation links', 'GET /api/setup/users', 'POST /api/setup/invitations');
skip('makes a password reset link', 'POST /api/setup/users/:id/reset-password');
