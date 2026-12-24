// Assistant catalog: the audit trail (/api/audit).
import { card, route } from '../catalog.js';

route('POST /api/audit/query', 'search_audit_log', 'Search the audit trail', 'read', 'Lists who did what and when. Changes nothing. Needs the permission to view the audit trail.', { fields: { userId: 'user id', recordId: 'id of the record', object: 'record type', memberId: 'everything about one member: their id', outcome: 'refused: only what was refused', q: 'words' } });
card('POST /api/audit/export', 'export_audit_log', 'Export the audit log', 'The audit log as a spreadsheet file, with the same filters as search_audit_log. The export is itself in the log.', { does: 'file', button: 'Download' }, { fields: { userId: 'user id', memberId: 'member id', object: 'record type', outcome: 'refused or allowed' } });
