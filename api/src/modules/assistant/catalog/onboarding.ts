// Assistant catalog: The agency's onboarding with SupportSync (/api/onboarding).
import { card, route, skip } from '../catalog.js';

route('GET /api/onboarding', 'get_onboarding_project', 'Get the onboarding plan', 'read', 'Returns the agency\'s onboarding tasks, notes and questionnaire.');
route('PATCH /api/onboarding/tasks/:task', 'update_onboarding_task', 'Change an onboarding task', 'change', 'Changes an onboarding task\'s status, assignee, due date or text. task: the onboarding task.');
route('POST /api/onboarding/notes', 'add_onboarding_note', 'Send an onboarding comment', 'final', 'Adds a comment on the onboarding plan and tells SupportSync.', { fields: { taskId: 'onboarding task id' } });
route('PUT /api/onboarding/questionnaire/:question', 'answer_onboarding_question', 'Answer an onboarding question', 'change', 'Saves the answer to one onboarding question. question: the question key.');
route('PUT /api/onboarding/questionnaire/plans', 'set_onboarding_health_plans', 'Choose onboarding health plans', 'change', 'Sets which health plans the agency works with in the questionnaire.');
route('GET /api/package', 'get_package', 'Get the agency’s package', 'read', 'Modules the agency holds, what ended, what is scheduled, and the status of the agency.');
route('POST /api/package/ask', 'ask_about_package', 'Ask SupportSync about the package', 'final', 'Sends a request for a module or a change to SupportSync. Nothing changes until SupportSync acts on it.', { fields: { text: 'what the agency needs' } });
route('GET /api/package/agreements', 'get_agreements', 'Get the agency’s signed agreements', 'read', 'The order form and the BAA that the agency and SupportSync both signed: number and date.');
card('GET /api/package/agreements/:paper', 'download_agreement', 'Download a signed agreement', 'Puts the agency’s own signed order form or BAA on a card to download. paper: order_form or baa.', { does: 'file', button: 'Download' });
route('GET /api/status', 'get_service_status', 'Check whether SupportSync works', 'read', 'The public status of the service: which parts work, and open incidents.');
skip('by_itself', 'POST /api/release-notes/seen');
skip('by_itself', 'POST /api/announcements/:id/read');
