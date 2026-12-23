// Assistant catalog: joining by invitation link (/api/invitations).
import { skip } from '../catalog.js';
skip('invitation link and password', 'GET /api/invitations/:token', 'POST /api/invitations/:token/accept');
