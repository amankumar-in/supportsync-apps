// Assistant catalog: Outside records, sending health summaries and connected apps (/api/health-exchange).
import { route, skip } from '../catalog.js';

route('GET /api/health-exchange/records', 'list_outside_records', 'List outside records', 'read', 'Lists outside records needing a member match or review, or finished ones.', { fields: { mine: 'true for mine only', search: 'search text' } });
route('GET /api/health-exchange/records/:id', 'get_outside_record', 'Get an outside record', 'read', 'Returns an outside record with what it contains compared with the chart. id: the outside record.');
route('POST /api/health-exchange/records/:id/member', 'confirm_outside_record_member', 'Confirm record\'s member', 'change', 'Says which member an outside record belongs to. id: the outside record.', { fields: { member_id: 'member id' } });
route('POST /api/health-exchange/records/:id/undo-member', 'undo_outside_record_member', 'Undo record\'s member match', 'change', 'Removes the member match from an outside record, with a reason. id: the outside record.');
route('POST /api/health-exchange/records/:id/decide', 'choose_outside_record_items', 'Choose outside items for chart', 'change', 'Adds, updates or leaves out chosen items from an outside record in the chart. id: the outside record.', { fields: { decisions: 'per item: item_id and choice (add, update, leave_out, reopen), optional values' } });
route('POST /api/health-exchange/records/:id/finish', 'finish_outside_record_review', 'Finish outside record review', 'final', 'Closes the review of an outside record. id: the outside record.');
route('POST /api/health-exchange/records/:id/discard', 'discard_outside_record', 'Discard an outside record', 'final', 'Discards an outside record, with a reason. id: the outside record.');
route('GET /api/health-exchange/members/:id/records', 'list_member_outside_records', 'List a member\'s outside records', 'read', 'Lists outside records of one member. id: the member.');
route('POST /api/health-exchange/members/:id/preview', 'preview_health_summary', 'Preview a health summary', 'read', 'Shows what a health summary for a recipient would contain and what must be left out. Nothing is sent. id: the member.', { fields: { kinds: 'parts of the record', categories: 'sharing category per item' } });
route('POST /api/health-exchange/members/:id/send', 'send_health_summary', 'Send a health summary', 'final', 'Sends or produces a member\'s health summary for the recipient, subject to consent, and logs the disclosure. id: the member.', { contacts: true, fields: { left_out: 'item ids to leave out', route: 'how it is sent', format: 'ccda, fhir or pdf' } });
route('GET /api/health-exchange/setup', 'get_connected_app_setup', 'Get connected app setup', 'read', 'Returns record exchange settings and connected apps with their use. Administrators only.');
route('PUT /api/health-exchange/settings', 'update_record_exchange_settings', 'Change record exchange settings', 'final', 'Sets who reviews outside records and whether members may connect apps or share codes.', { fields: { owner_id: 'staff user id' } });
route('POST /api/health-exchange/apps/:id/status', 'set_connected_app_status', 'Turn a connected app on/off', 'final', 'Turns a connected app on or off. id: the app.');
route('GET /api/health-exchange/apps/:id/activity', 'get_connected_app_activity', 'Get connected app activity', 'read', 'Returns an app\'s connections and recent requests. id: the app.');
route('POST /api/health-exchange/connections/:id/disconnect', 'disconnect_app_connection', 'Disconnect an app connection', 'final', 'Ends one person\'s or system\'s connection to an app. id: the connection.');
route('GET /api/health-exchange/launchable', 'list_launchable_apps', 'List apps opening from chart', 'read', 'Lists apps staff can open from a member\'s chart.');
skip('file upload', 'POST /api/health-exchange/records');
skip('file download', 'GET /api/health-exchange/records/:id/original');
skip('takes app keys and secrets', 'POST /api/health-exchange/apps', 'PUT /api/health-exchange/apps/:id', 'POST /api/health-exchange/apps/:id/secret');
skip('opens an app with a sign-in token', 'POST /api/health-exchange/apps/:id/launch');
