// Assistant catalog: Go-live readiness per health plan and program (/api/readiness).
import { route, skip } from '../catalog.js';

route('GET /api/readiness', 'list_readiness_cells', 'Get go-live readiness', 'read', 'Lists the agency\'s health plan and program checklists, requests and legal approvals. Administrators only.');
route('POST /api/readiness/requests', 'request_readiness_program', 'Request a plan and program', 'final', 'Asks SupportSync to add a health plan and program.', { fields: { planId: 'health plan id', program: 'program key' } });
route('GET /api/readiness/cells/:cell', 'get_readiness_checklist', 'Get a go-live checklist', 'read', 'Returns one health plan and program checklist with its history. cell: the checklist id.');
route('PUT /api/readiness/cells/:cell/facts/:fact', 'set_readiness_fact', 'Set a readiness fact', 'final', 'Records whether the contract, route or users are confirmed, with evidence. cell: the checklist; fact: contract, route or users.', { input: { type: 'object', required: ['status'], properties: { status: { type: 'string', enum: ['unknown', 'confirmed'] }, documentRef: { type: 'string' }, note: { type: 'string' }, reason: { type: 'string' } } } });
route('POST /api/readiness/cells/:cell/checks/:item', 'check_readiness_item', 'Check off a readiness item', 'final', 'Marks a checklist item done with its evidence. cell: the checklist; item: the item key.', { fields: { evidenceRef: 'where the evidence is' } });
route('POST /api/readiness/legal/:key', 'record_readiness_legal_approval', 'Record a lawyer\'s approval', 'final', 'Records that a lawyer approved a legal document version. key: the document key.');
skip('the person signs on the screen', 'POST /api/readiness/cells/:cell/approve');
