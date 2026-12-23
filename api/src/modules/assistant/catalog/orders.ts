// Assistant catalog: Lab, imaging, equipment and service orders (/api/orders).
import { route, skip } from '../catalog.js';

route('GET /api/orders/form', 'get_clinical_order_form', 'Get order choices for member', 'read', 'Returns prescribers, orderable items, the member\'s episodes and diagnoses.', { fields: { member_id: 'member id' } });
route('GET /api/orders', 'list_clinical_orders', 'List lab and other orders', 'read', 'Lists orders to sign, open, to review, overdue or closed.', { fields: { member_id: 'member id', mine: 'true for mine only' } });
route('GET /api/orders/unmatched', 'list_unmatched_results', 'List results that match no order', 'read', 'Outside records that still hold a result which was not filed with an order, and why.');
route('POST /api/orders', 'create_clinical_order', 'Create a lab or other order', 'change', 'Creates a lab, imaging, equipment, point-of-care or service order. An order from a staff prescriber still needs their signature on screen.', { fields: { member_id: 'member id', episode_id: 'episode id', diagnosis_ids: 'diagnosis ids', ordered_by: 'prescriber\'s staff user id', responsible_id: 'staff user id', organization_id: 'performing organization id', document_id: 'document id', monitoring_id: 'monitoring record id' } });
route('GET /api/orders/:id', 'get_clinical_order', 'Get a lab or other order', 'read', 'Returns an order with results and open steps. id: the order.');
route('POST /api/orders/:id/results', 'record_order_results', 'Record order results', 'change', 'Records results received for an order; a prescriber then reviews them. id: the order.', { fields: { document_id: 'document id', lines: 'per test: test_name, value, unit, flag' } });
route('GET /api/orders/trend/:id', 'get_result_trend', 'Get a test\'s trend', 'read', 'Returns one test\'s results over time. id: the member.', { fields: { test: 'test name' } });
skip('the person signs on the screen', 'POST /api/orders/:id/review');
route('POST /api/orders/:id/steps/:step', 'take_order_step', 'Take an order step', 'final', 'Records collection, sending or completion of an order, changes who is responsible, ends a standing order or cancels it. Read the order first for the open steps and what each asks. id: the order; step: the step. Signing is done on the screen.', { only: { step: ['collect', 'send', 'complete', 'reassign', 'stop_repeat', 'cancel'] }, input: { type: 'object', description: 'Answers the step asks for, by field key.', additionalProperties: true } });
skip('file download', 'GET /api/orders/:id/requisition', 'GET /api/orders/:id/labels');
