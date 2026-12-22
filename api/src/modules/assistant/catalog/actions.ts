// Assistant catalog: /api/actions routes.
import { route, skip } from '../catalog.js';

skip('the assistant has its own way to do this', 'GET /api/actions', 'POST /api/actions/:name');
