// Assistant catalog: browser error reports (/api/client-errors).
import { route, skip } from '../catalog.js';

skip('telemetry', 'POST /api/client-errors', 'GET /api/client-errors');
