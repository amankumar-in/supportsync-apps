// Assistant catalog: import files (/api/imports). The steps of an import are named actions.
import { skip } from '../catalog.js';

skip('file upload', 'POST /api/imports/upload/:object');
skip('file download', 'GET /api/imports/template/:object', 'GET /api/imports/:id/problems');
