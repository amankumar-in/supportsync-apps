// Assistant catalog: sales requests to SupportSync (/api/sales).
import { route, skip } from '../catalog.js';

route('GET /api/sales/requests', 'list_demo_requests', 'List demo requests for an opportunity', 'read', 'Lists demo workspace requests for an opportunity; only the vendor company workspace has them.', { fields: { opportunity: 'id of the opportunity' } });
route('POST /api/sales/requests', 'request_demo_workspace', 'Ask for a demo workspace', 'final', 'Sends a request to the platform operators for a demo for an opportunity; only in the vendor company workspace.', { fields: { opportunityId: 'id of the opportunity', days: 'how many days, 1 to 90' } });
route('GET /api/sales/papers', 'list_sale_papers', 'Show the order form and BAA of a sale', 'read', 'Says whether the order form and the BAA of an opportunity are on file and signed; only in the vendor company workspace.', { fields: { opportunity: 'id of the opportunity' } });
route('GET /api/sales/account', 'show_customer_account', 'Show a customer organization’s account', 'read', 'Shows the agencies, requests and renewal of a customer organization; only in the vendor company workspace.', { fields: { organization: 'id of the organization' } });
