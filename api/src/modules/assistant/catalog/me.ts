// Assistant catalog: the signed-in person's own routes (/api/me).
import { card, route } from '../catalog.js';

route('GET /api/me/access-hours', 'get_my_access_hours', 'Get my allowed sign-in hours', 'read', 'Returns the hours the current user may use the app.');
route('GET /api/me/profile', 'get_my_profile', 'Get my profile', 'read', 'Returns the current user\'s name, title, role and contact details.');
route('PATCH /api/me/profile', 'update_my_profile', 'Change my profile', 'change', 'Changes the current user\'s own name, preferred name, pronouns, phone or languages.');
route('PATCH /api/me/preferences', 'change_my_preferences', 'Change my own settings', 'change', 'Changes how the app looks and behaves for the signed-in person. Send only what changes, by the names that the person’s settings use.', { input: { type: 'object', additionalProperties: true, properties: { theme: { type: 'string', enum: ['light', 'dark', 'system'], description: 'Color theme.' } } } });
route('GET /api/me/sessions', 'list_my_sessions', 'List where I am signed in', 'read', 'The devices and browsers where the signed-in person is signed in, and when each was last used.');
route('GET /api/me/devices', 'list_my_devices', 'List my devices', 'read', 'The devices the signed-in person signed in on in the last 90 days, with place and last use.');
card('POST /api/me/devices/:id/remove', 'remove_my_device', 'Remove one of my devices', 'Ends the sign-ins on one of the person’s own devices, and what it keeps for offline work can no longer be read. id: from list_my_devices.', { does: 'decide', button: 'Remove device' });
card('POST /api/me/sessions/:id/revoke', 'sign_out_my_session', 'Sign out one of my devices', 'Ends one of the person’s own sessions. id: the session, from list_my_sessions.', { does: 'decide', button: 'Sign out' });
route('GET /api/me/sign-in', 'get_my_password_expiry', 'See when my password expires', 'read', 'Says whether the person’s password expires soon. They change it on /settings/security.');
