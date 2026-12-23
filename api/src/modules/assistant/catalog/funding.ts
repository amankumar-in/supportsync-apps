// Assistant catalog: Funding: grants after award (/api/funding).
import { route, skip } from '../catalog.js';

route('GET /api/funding/overview', 'get_funding_overview', 'Get funding overview', 'read', 'Returns grants with deadlines and items needing attention.');
route('GET /api/funding/settings', 'get_funding_settings', 'Get funding settings', 'read', 'Returns budget alert and reminder settings.');
route('PUT /api/funding/settings', 'update_funding_settings', 'Change funding settings', 'change', 'Changes budget alert percent and reminder days.');
route('GET /api/funding/grants/:id', 'get_grant_summary', 'Get a grant summary', 'read', 'Returns a grant\'s budget, spending, deliverables and allowed next statuses. id: the grant.');
route('POST /api/funding/grants/:id/status', 'set_grant_status', 'Change a grant\'s status', 'final', 'Moves a grant to an allowed next status, with a reason when asked. id: the grant.');
route('GET /api/funding/grants/:id/services', 'list_grant_services', 'List services linked to grant', 'read', 'Lists services counted toward or charged to a grant. id: the grant.');
route('POST /api/funding/grants/:id/services', 'link_service_to_grant', 'Link a service to grant', 'change', 'Counts a charge toward a grant or charges it to the grant. id: the grant.', { fields: { service_line_id: 'charge id', budget_line_id: 'budget line id', amount: 'dollars' } });
route('POST /api/funding/services/:id/remove', 'unlink_service_from_grant', 'Remove a service from grant', 'change', 'Removes a service from a grant, with a reason. id: the grant service link.');
route('POST /api/funding/grants/:id/check', 'check_grant_duplicate_funding', 'Check grant for double funding', 'change', 'Looks for services paid both by the grant and by a claim, and raises flags. id: the grant.');
route('POST /api/funding/grants/:id/spending/import', 'import_grant_spending', 'Import grant spending', 'change', 'Reads pasted spending CSV by budget line code; commit false only previews. id: the grant.', { fields: { csv: 'CSV text', commit: 'true to save' } });
route('POST /api/funding/deliverables/:id/complete', 'complete_grant_deliverable', 'Complete a grant deliverable', 'final', 'Records a deliverable as delivered with its evidence. id: the deliverable.', { fields: { evidence_document_id: 'document id' } });
route('POST /api/funding/deliverables/:id/waive', 'waive_grant_deliverable', 'Waive a grant deliverable', 'change', 'Marks a deliverable waived, with a reason. id: the deliverable.');
route('POST /api/funding/deliverables/:id/reopen', 'reopen_grant_deliverable', 'Reopen a grant deliverable', 'change', 'Opens a completed or waived deliverable again, with a reason. id: the deliverable.');
route('POST /api/funding/deliverables/:id/extend', 'extend_grant_deliverable', 'Extend a deliverable due date', 'change', 'Moves a deliverable\'s due date, recording the reason and the funder\'s approval. id: the deliverable.');
route('GET /api/funding/flags', 'list_double_funding_flags', 'List possible double funding', 'read', 'Lists flags of possible duplicate funding by where they stand.', { fields: { grant: 'grant id', flag: 'flag id', service: 'charge id', claim: 'claim id' } });
route('POST /api/funding/flags/:id/propose', 'propose_double_funding_outcome', 'Propose an outcome for double funding', 'change', 'Proposes one of four outcomes for a flag, with a reason; a second person decides. An exception needs the reference of counsel. id: the flag.', { fields: { counsel: 'reference of the advice from counsel', clause: 'grant clause that allows it' } });
skip('a person decides what another person proposed', 'POST /api/funding/flags/:id/decide');
route('POST /api/funding/deliverables/:id/correction', 'record_grant_report_correction', 'Record a corrected grant report', 'final', 'Records that the corrected figures of a report went to the funder. id: the deliverable.');
route('GET /api/funding/reports', 'list_reports_for_grant_measures', 'List reports for grant measures', 'read', 'Lists saved reports that a grant measure can take its figure from.');
route('POST /api/funding/measures/:id/report', 'link_grant_measure_report', 'Link a measure to report', 'change', 'Sets which saved report gives a grant measure\'s figure, or none. id: the measure.', { fields: { report_id: 'saved report id, or null' } });
route('POST /api/funding/checklists/start', 'start_grant_application_checklist', 'Start application document checklist', 'change', 'Starts the document checklist for a grant opportunity or grant.', { fields: { opportunity_id: 'opportunity id', grant_id: 'grant id' } });
route('GET /api/funding/opportunities/:id/checklist', 'get_grant_application_checklist', 'Get application document checklist', 'read', 'Returns the application checklist of an opportunity. id: the opportunity.');
