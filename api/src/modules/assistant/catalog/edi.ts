// Assistant catalog: Electronic exchange with health plans (/api/edi).
import { route, skip } from '../catalog.js';

route('GET /api/edi/partners', 'list_payer_connections', 'List health plan connections', 'read', 'Lists each health plan\'s electronic routes, what is missing for each transaction, and recent transfers.');
route('POST /api/edi/278-response', 'apply_authorization_response', 'Apply a plan authorization answer', 'final', 'Reads pasted 278 answer text and records the plan\'s decision on the authorization.', { fields: { text: 'the 278 response text' } });
route('POST /api/edi/834', 'import_enrollment_file', 'Import an enrollment file', 'final', 'Reads pasted 834 enrollment text from a health plan and applies it to members.', { fields: { payerId: 'health plan id', text: 'the 834 text' } });
route('POST /api/edi/connections/:id/collect', 'collect_payer_files', 'Collect files from plan folder', 'change', 'Collects new files from a connection\'s folder and processes them. id: the connection.');
