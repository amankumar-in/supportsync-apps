// Assistant catalog: /api/session routes.
import { skip } from '../catalog.js';
skip('own_way', 'GET /api/session');
skip('by_itself', 'POST /api/session/lock');
skip('by_itself', 'GET /api/session/unlock');
skip('by_itself', 'POST /api/session/unlock');
