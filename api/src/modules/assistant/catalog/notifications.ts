// Assistant catalog: notification bell routes (/api/notifications).
import { route, skip } from '../catalog.js';

route('GET /api/notifications', 'get_recent_notifications', 'Get recent notifications', 'read', 'Returns the current user\'s latest notifications and unread count.');

skip('read receipts', 'POST /api/notifications/read');
