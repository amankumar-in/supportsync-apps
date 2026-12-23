// Assistant catalog: security administration routes (/api/admin).
import { route, skip } from '../catalog.js';

route('GET /api/admin/security', 'get_security_policy', 'Get the security policy', 'read', 'Returns the sign-in and password policy and each person\'s sign-in status.');
route('PUT /api/admin/security', 'update_security_policy', 'Change the security policy', 'final', 'Changes password, idle time, two-step, lockout and access hour rules for everyone. Needs the permission to customize setup.', { fields: { idleMinutes: 'minutes before sign-out', maxHours: 'longest session in hours', requireTwoStep: 'who must use two-step verification', accessHours: 'allowed days and hours' } });
route('GET /api/admin/sign-ins', 'list_sign_in_history', 'List sign-in history', 'read', 'Lists recent successful and failed sign-ins.', { fields: { outcome: 'success or failed', userId: 'user id', before: 'only before this date and time' } });

skip('sign-in sessions and two-step keys', 'POST /api/admin/users/:id/reset-two-step', 'POST /api/admin/users/:id/sign-out');
skip('a person proves who they are and signs themselves', 'POST /api/security/signing/check', 'POST /api/security/signing/pin', 'GET /api/security/signing');
