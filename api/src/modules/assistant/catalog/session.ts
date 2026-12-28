// Assistant catalog: /api/session routes.
import { skip } from '../catalog.js';
skip('own_way', 'GET /api/session', 'GET /api/session/doors', 'GET /api/session/places');
skip('by_itself', 'POST /api/session/lock', 'GET /api/session/unlock', 'POST /api/session/unlock', 'GET /api/session/confirm', 'POST /api/session/confirm');
