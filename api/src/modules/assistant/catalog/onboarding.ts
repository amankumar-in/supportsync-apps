// Assistant catalog: The agency's onboarding with SupportSync (/api/onboarding).
import { route, skip } from '../catalog.js';

route('GET /api/onboarding', 'get_onboarding_project', 'Get the onboarding plan', 'read', 'Returns the agency\'s onboarding tasks, notes and questionnaire.');
route('PATCH /api/onboarding/tasks/:task', 'update_onboarding_task', 'Change an onboarding task', 'change', 'Changes an onboarding task\'s status, assignee, due date or text. task: the onboarding task.');
route('POST /api/onboarding/notes', 'add_onboarding_note', 'Send an onboarding comment', 'final', 'Adds a comment on the onboarding plan and tells SupportSync.', { fields: { taskId: 'onboarding task id' } });
route('PUT /api/onboarding/questionnaire/:question', 'answer_onboarding_question', 'Answer an onboarding question', 'change', 'Saves the answer to one onboarding question. question: the question key.');
route('PUT /api/onboarding/questionnaire/plans', 'set_onboarding_health_plans', 'Choose onboarding health plans', 'change', 'Sets which health plans the agency works with in the questionnaire.');
route('GET /api/package', 'get_package', 'Get the agency’s package', 'read', 'Modules the agency holds, what ended, what is scheduled, and the status of the agency.');
skip('A file for the person to download.', 'GET /api/package/quote');
skip('A public page.', 'GET /api/status');
skip('Marks the notes as read when the person opens the page.', 'POST /api/release-notes/seen');
route('POST /api/package/ask', 'ask_about_package', 'Ask SupportSync about the package', 'final', 'Sends a request for a module or a change to SupportSync. Nothing changes until SupportSync acts on it.', { fields: { text: 'what the agency needs' } });
