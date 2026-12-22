// Assistant catalog: Authorizations: renewal packet review and the health plan's replies (/api/authorizations).
import { route, skip } from '../catalog.js';

route('POST /api/authorizations/:id/packet-review', 'decide_renewal_packet', 'Approve or return renewal packet', 'final', 'Approves a waiting renewal packet or returns it with a comment. Not by the person who asked. id: the authorization.');
route('POST /api/authorizations/:id/info-request', 'record_plan_information_request', 'Record plan\'s information request', 'change', 'Records that the health plan asked for more information and when the reply is due. id: the authorization.', { fields: { what: 'what the plan asked for' } });
route('POST /api/authorizations/:id/info-reply', 'record_plan_information_reply', 'Record reply to the plan', 'change', 'Records that the requested information was sent to the plan, restarting its decision clock. It does not send it. id: the authorization.', { fields: { reference: 'confirmation reference' } });
route('POST /api/authorizations/:id/decision', 'record_authorization_decision', 'Record the plan\'s authorization decision', 'final', 'Records the plan\'s approval, partial approval or denial from its notice; approval needs the plan\'s number and period. id: the authorization.', { fields: { planReference: 'plan\'s authorization number', reason: 'plan\'s reason for a denial' } });
