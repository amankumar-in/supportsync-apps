// Assistant catalog: joining by invitation link (/api/invitations).
import { skip } from '../catalog.js';
// Whoever is invited opens these from the invitation, before they have a sign-in.
skip('recipient', 'GET /api/invitations/:token', 'POST /api/invitations/:token/accept');
