// Assistant catalog: import files (/api/imports). The steps of an import are named actions.
import { skip } from '../catalog.js';

skip('file upload', 'POST /api/imports/upload/:object');
skip('file download', 'GET /api/imports/template/:object', 'GET /api/imports/:id/problems');
skip('file upload', 'POST /api/migrations/:id/files');
skip('file download', 'GET /api/migrations/:id/items/:item/original', 'GET /api/migrations/:id/runs/:run/rows', 'GET /api/migrations/:id/reports/:report/:format', 'GET /api/migrations/:id/log', 'GET /api/prior-records/:id/file');
skip('needs the person’s own password', 'POST /api/migrations/:id/files/:file/download');
