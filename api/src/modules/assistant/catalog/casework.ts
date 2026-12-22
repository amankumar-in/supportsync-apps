// Assistant catalog: Casework settings (/api/casework).
import { route, skip } from '../catalog.js';

route('PUT /api/casework/authorization-alert-days', 'set_authorization_alert_days', 'Set authorization alert days', 'change', 'Sets how many days before an authorization ends staff are alerted.', { fields: { days: 'days before the end date' } });
