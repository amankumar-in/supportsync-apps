// Assistant catalog: the signed-in person's own routes (/api/me).
import { route, skip } from '../catalog.js';

route('GET /api/me/access-hours', 'get_my_access_hours', 'Get my allowed sign-in hours', 'read', 'Returns the hours the current user may use the app.');
route('GET /api/me/profile', 'get_my_profile', 'Get my profile', 'read', 'Returns the current user\'s name, title, role and contact details.');
route('PATCH /api/me/profile', 'update_my_profile', 'Change my profile', 'change', 'Changes the current user\'s own name, preferred name, pronouns, phone or languages.');

skip('screen preferences', 'PATCH /api/me/preferences');
skip('sign-in sessions and passwords', 'GET /api/me/sessions', 'POST /api/me/sessions/:id/revoke', 'GET /api/me/sign-in');
