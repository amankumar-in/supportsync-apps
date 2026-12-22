// Assistant catalog: connected app approval pages (/api/connect).
import { route, skip } from '../catalog.js';

skip('the person approves app access on the screen', 'GET /api/connect/:id', 'GET /api/connect/:id/member', 'POST /api/connect/:id/member', 'GET /api/connect/:id/staff', 'POST /api/connect/:id/staff');
