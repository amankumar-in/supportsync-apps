// Assistant catalog: notification bell routes (/api/notifications).
import { route } from '../catalog.js';

route('GET /api/notifications', 'get_recent_notifications', 'Get recent notifications', 'read', 'Returns the current user\'s latest notifications and unread count.');
route('POST /api/notifications/read', 'mark_notifications_read', 'Mark my notifications as read', 'change', 'Marks the person’s own notifications as read. ids: only these; left out: all.');
