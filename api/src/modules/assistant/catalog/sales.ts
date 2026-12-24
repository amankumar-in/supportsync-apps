// Assistant catalog: sales requests to SupportSync (/api/sales).
import { route, skip } from '../catalog.js';

route('GET /api/sales/requests', 'list_demo_requests', 'List demo requests for an opportunity', 'read', 'Lists demo workspace requests for an opportunity; only the vendor company workspace has them.', { fields: { opportunity: 'id of the opportunity' } });
route('GET /api/sales/papers', 'get_sale_papers', 'See the order form and BAA of a sale', 'read', 'For an opportunity: the order form and the business associate agreement, their signature requests, and whether both sides have signed; only the vendor company workspace has them.', { fields: { opportunity: 'id of the opportunity' } });
route('GET /api/sales/account', 'get_customer_account', 'See the account of a customer', 'read', 'For an organization that bought: package, end of the term, seats, go-live of each program, onboarding, open requests and the renewal; only in the vendor company workspace, and nothing about members.', { fields: { organization: 'id of the organization' } });
route('POST /api/sales/requests', 'request_demo_workspace', 'Ask for a demo workspace', 'final', 'Sends a request to the platform operators for a demo for an opportunity; only in the vendor company workspace.', { fields: { opportunityId: 'id of the opportunity', days: 'how many days, 1 to 90' } });
