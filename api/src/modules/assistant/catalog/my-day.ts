// Assistant catalog: the My day list (/api/my-day).
import { route, skip } from '../catalog.js';

route('GET /api/my-day', 'get_my_day', 'Get my day', 'read', 'Returns the current user\'s appointments, video visits and tasks for one day.', { fields: { date: 'YYYY-MM-DD, default today' } });
