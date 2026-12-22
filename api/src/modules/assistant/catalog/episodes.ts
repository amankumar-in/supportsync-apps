// Assistant catalog: routes on one episode (/api/episodes).
import { route, skip } from '../catalog.js';

route('GET /api/episodes/:id/closing', 'get_case_closing', 'Get a case closing review', 'read', 'Returns the closing review of an episode: reasons, open tasks and referrals, and what is left. id: the episode.');
route('POST /api/episodes/:id/closing', 'start_case_closing', 'Start a case closing review', 'draft', 'Starts the review to close an episode. Nothing closes yet. id: the episode.');
route('GET /api/episodes/:id/form-holds', 'list_case_form_holds', 'List holds on a case\'s forms', 'read', 'Lists open and cleared holds on the plan forms of an episode. id: the episode.');
