// Assistant catalog: Go-live readiness per health plan and program (/api/readiness).
import { route, skip } from '../catalog.js';

route('GET /api/readiness', 'list_readiness_cells', 'Get go-live readiness', 'read', 'Lists the agency\'s health plans and programs with their level, what the plan has not confirmed yet, what stays locked by it and the next step, with requests and legal approvals. Administrators only.');
route('POST /api/readiness/requests', 'request_readiness_program', 'Add a plan and program', 'final', 'Adds a health plan and program. Staff can work by hand at once, and SupportSync is asked to confirm the order.', { fields: { planId: 'health plan id', program: 'program key' } });
route('GET /api/readiness/cells/:cell', 'get_readiness_checklist', 'Get a go-live checklist', 'read', 'Returns one health plan and program checklist with its history. cell: the checklist id.');
route('PUT /api/readiness/cells/:cell/facts/:fact', 'set_readiness_fact', 'Set a readiness fact', 'final', 'Records whether the contract, route or users are confirmed, with evidence. cell: the checklist; fact: contract, route or users.', { input: { type: 'object', required: ['status'], properties: { status: { type: 'string', enum: ['unknown', 'confirmed'] }, documentRef: { type: 'string' }, note: { type: 'string' }, reason: { type: 'string' } } } });
route('POST /api/readiness/cells/:cell/checks/:item', 'check_readiness_item', 'Check off a readiness item', 'final', 'Marks a checklist item done with its evidence. cell: the checklist; item: the item key.', { fields: { evidenceRef: 'where the evidence is' } });
route('POST /api/readiness/legal/:key', 'record_readiness_legal_approval', 'Record a lawyer\'s approval', 'final', 'Records that a lawyer approved a legal document version. key: the document key.');
skip('file download', 'GET /api/readiness/export');
skip('the person signs on the screen', 'POST /api/readiness/cells/:cell/approve');
