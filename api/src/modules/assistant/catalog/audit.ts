// Assistant catalog: the audit trail (/api/audit).
import { route, skip } from '../catalog.js';

route('POST /api/audit/query', 'search_audit_log', 'Search the audit trail', 'read', 'Lists who did what and when. Changes nothing. Needs the permission to view the audit trail.', { fields: { userId: 'user id', recordId: 'id of the record', object: 'record type', q: 'words' } });
