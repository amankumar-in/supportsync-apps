// Assistant catalog: Insurance eligibility checks (/api/eligibility).
import { route, skip } from '../catalog.js';

route('GET /api/eligibility/options', 'get_eligibility_options', 'Get eligibility options', 'read', 'Returns health plans, service types, statuses and settings used to run checks.');
route('GET /api/eligibility/overview', 'get_eligibility_overview', 'Get eligibility overview', 'read', 'Returns counts of verified, unverified and problem coverages.');
route('POST /api/eligibility/checks', 'run_eligibility_check', 'Run an eligibility check', 'final', 'Sends an eligibility inquiry to the health plan for one member and records the answer.', { fields: { memberId: 'member id', coverageId: 'coverage id', payerId: 'health plan id', serviceTypes: 'X12 service type codes', force: 'true to check again today', idempotencyKey: 'repeat key' } });
route('POST /api/eligibility/checks/:id/recheck', 'recheck_eligibility', 'Check eligibility again', 'final', 'Sends the same inquiry again for a date. id: the earlier check.');
route('GET /api/eligibility/checks/:id', 'get_eligibility_check', 'Get an eligibility check', 'read', 'Returns one check with its answer, changes and the previous check. id: the check.');
route('GET /api/eligibility/members/:memberId/history', 'get_member_eligibility_history', 'Get member eligibility history', 'read', 'Returns a member\'s coverages and past checks. memberId: the member.', { fields: { payerId: 'health plan id' } });
route('POST /api/eligibility/manual', 'record_manual_eligibility_check', 'Record an eligibility check by hand', 'final', 'Records what a health plan\'s portal, phone or letter showed, with a note of the evidence.', { fields: { memberId: 'member id', coverageId: 'coverage id', payerId: 'health plan id', shareOfCost: 'dollars' } });
route('POST /api/eligibility/parse', 'read_eligibility_message', 'Read an eligibility response message', 'read', 'Explains pasted 271, 999 or TA1 text. Nothing is stored.', { fields: { x12: 'the message text' } });
route('POST /api/eligibility/batches', 'run_eligibility_batch', 'Run eligibility checks in bulk', 'final', 'Starts checks with health plans for chosen members, upcoming appointments, unverified or monthly lists.', { fields: { memberIds: 'member ids', days: 'days of appointments ahead', payerId: 'health plan id' } });
route('GET /api/eligibility/batches', 'list_eligibility_batches', 'List eligibility batches', 'read', 'Lists eligibility check batches.');
route('GET /api/eligibility/batches/:id', 'get_eligibility_batch', 'Get an eligibility batch', 'read', 'Returns a batch, its members and progress. id: the batch.');
route('POST /api/eligibility/batches/:id/cancel', 'cancel_eligibility_batch', 'Stop an eligibility batch', 'change', 'Stops the checks still waiting in a batch. id: the batch.');
route('POST /api/eligibility/batches/:id/retry', 'retry_eligibility_batch', 'Retry an eligibility batch', 'final', 'Sends a batch\'s unfinished or failed checks again. id: the batch.');
