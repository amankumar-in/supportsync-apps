// Assistant catalog: connected app approval pages (/api/connect).
import { skip } from '../catalog.js';
// The page of an outside app that asks to be let in. The person comes to it from that app, with that app's request.
skip('recipient', 'GET /api/connect/:id', 'GET /api/connect/:id/member', 'POST /api/connect/:id/member', 'GET /api/connect/:id/staff', 'POST /api/connect/:id/staff');
