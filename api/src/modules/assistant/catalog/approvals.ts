// Assistant catalog: approval processes and requests (/api/approvals).
import { route, skip } from '../catalog.js';

route('GET /api/approvals/processes', 'list_approval_processes', 'List approval processes', 'read', 'Lists the approval processes that records can be sent through.', { fields: { object: 'record type' } });
route('POST /api/approvals/processes', 'create_approval_process', 'Create an approval process', 'final', 'Creates an approval process for a record type, which decides who must approve. Needs the permission to customize setup.', { fields: { object: 'record type', body: 'steps and approvers', gate: 'field values that need approval first' } });
route('PUT /api/approvals/processes/:id', 'update_approval_process', 'Change an approval process', 'final', 'Replaces an approval process. id: the process.', { fields: { body: 'steps and approvers', gate: 'field values that need approval first' } });
route('POST /api/approvals/starter', 'add_starter_approvals', 'Add starter approval processes', 'change', 'Adds the built-in approval processes. Needs the permission to customize setup.');
route('POST /api/approvals/requests', 'submit_for_approval', 'Send a record for approval', 'final', 'Submits a record to its approval process.', { fields: { process: 'approval process key or id', recordId: 'id of the record' } });
route('GET /api/approvals/requests', 'list_approval_requests', 'List approval requests', 'read', 'Lists approval requests; by default those waiting for the current user.', { fields: { scope: 'mine or all', object: 'record type', recordId: 'id of the record', status: 'request status' } });
route('GET /api/approvals/requests/:id', 'get_approval_request', 'Get an approval request', 'read', 'Returns one approval request with its steps and whether you can decide it. id: the request.');
route('POST /api/approvals/requests/:id/approve', 'approve_request', 'Approve a request', 'final', 'Approves the current step of an approval request; only its approvers can. id: the request.');
route('POST /api/approvals/requests/:id/reject', 'reject_request', 'Reject a request', 'final', 'Rejects an approval request at the current step; only its approvers can. id: the request.');
route('POST /api/approvals/requests/:id/recall', 'recall_approval_request', 'Take back an approval request', 'change', 'Withdraws a pending approval request. id: the request.');
