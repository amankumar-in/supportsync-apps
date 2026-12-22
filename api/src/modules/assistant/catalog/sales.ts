// Assistant catalog: sales requests to SupportSync (/api/sales).
import { route, skip } from '../catalog.js';

route('GET /api/sales/requests', 'list_demo_requests', 'List demo requests for an opportunity', 'read', 'Lists demo workspace requests for an opportunity; only the vendor company workspace has them.', { fields: { opportunity: 'id of the opportunity' } });
route('POST /api/sales/requests', 'request_demo_workspace', 'Ask for a demo workspace', 'final', 'Sends a request to the platform operators for a demo for an opportunity; only in the vendor company workspace.', { fields: { opportunityId: 'id of the opportunity', days: 'how many days, 1 to 90' } });
