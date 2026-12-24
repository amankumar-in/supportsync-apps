// Plan data files: the standard files a managed care plan and an ECM or Community Supports provider
// trade (member lists in, status reports out), each plan's packaging of them, the connections they
// travel over, and reusable column maps for a plan's own layouts. The logic is in modules/exchange.
import { badRequest, fieldError } from '../lib/errors.js';
import { definePicklist, defineObject } from '../platform/registry.js';
import '../modules/exchange/tables.js';
import { checkConnection, FILE_ROUTES, FOLDER_ROUTES } from '../modules/exchange/connections.js';
import { area, bool, date, datetime, json, multi, num, pick, ref, text, user } from './helpers.js';

const c = (value: string, label: string, color?: string, closed?: boolean) => ({ value, label, color, closed });

// Locked: the software acts on these values.
definePicklist('exchange_file_scope', 'Scope', [c('full', 'Full list'), c('additions', 'Additions only')], true);
definePicklist('exchange_file_kind', 'File kind', [
  c('MIF', 'Member Information File (from plan)'), c('ECM_RTF', 'ECM Return Transmission File (to plan)'), c('OUTREACH', 'Initial Outreach Tracker (to plan)'),
  c('CS_AUTH', 'Community Supports Authorization Status File (from plan)'), c('CS_RTF', 'Community Supports Return Transmission File (to plan)'), c('CUSTOM', 'Other file (your own column map)'),
], true);
definePicklist('exchange_direction', 'Direction', [c('inbound', 'Received'), c('outbound', 'Sent')], true);
definePicklist('exchange_file_status', 'File status', [
  c('received', 'Received', 'default'), c('checked', 'Checked', 'blue'), c('blocked', 'Cannot be read', 'red'), c('applied', 'Applied', 'green', true),
  c('draft', 'In progress', 'default'), c('awaiting_approval', 'Pending approval', 'gold'), c('approved', 'Approved', 'blue'), c('generated', 'Generated, not sent', 'cyan'),
  c('simulated', 'Simulated, not sent', 'purple', true), c('recorded', 'Recorded manually', 'green', true),
  c('sent', 'Sent', 'green'), c('acknowledged', 'Plan confirmed receipt', 'green', true), c('accepted', 'Accepted by the plan', 'green', true), c('rejected', 'Rejected by the plan', 'red'), c('replaced', 'Replaced by a corrected file', 'default', true), c('cancelled', 'Canceled', 'default', true),
], true);
definePicklist('exchange_profile_status', 'Plan confirmation', [
  c('reference', 'DHCS statewide layout (reference)', 'blue'), c('fictional', 'Sample plan (fictional)', 'purple'), c('not_confirmed', 'Not confirmed by the plan', 'orange'), c('confirmed', 'Confirmed by the plan', 'green'),
], true);
definePicklist('exchange_route', 'Submission method', [c('sftp', 'Secure file transfer (SFTP)'), c('portal', 'Upload on the plan’s portal'), c('secure_email', 'Secure email'), c('upload', 'Uploaded by staff'), c('download', 'Downloaded by staff')], true);
definePicklist('exchange_collect', 'File collection', [c('off', 'Manual'), c('hour', 'Every hour'), c('day', 'Every day')], true);
definePicklist('exchange_plan_collect', 'Plan file collection', [c('off', 'Manual'), c('expected', 'When a file is expected'), c('day', 'Every day'), c('hour', 'Every hour')], true);
definePicklist('exchange_file_encryption', 'File encryption', [c('not_confirmed', 'Not confirmed', 'orange'), c('none', 'None'), c('pgp', 'OpenPGP, with the plan’s public key')], true);
definePicklist('exchange_plan_send', 'Sending from SupportSync', [c('off', 'Off'), c('ask', 'When a person sends the file'), c('made', 'As soon as the file is made')], true);
definePicklist('exchange_sftp_auth', 'Authentication', [c('password', 'Password'), c('key', 'Private key')], true);
definePicklist('exchange_mapping_direction', 'Direction', [c('import', 'Bring records in'), c('export', 'Send records out')], true);

const SECRET_NAME = /^EXCHANGE_SFTP_[A-Z0-9_]{1,60}$/;

defineObject({
  key: 'exchange_profile', label: 'Plan file setup', plural: 'Plan file setups', group: 'exchange', icon: 'profile', hidden: true, route: '/exchange',
  description: 'Plan file settings',
  nameField: 'name',
  fields: [
    text('name', 'Name', { required: true, searchable: true }), ref('payer_id', 'Plan', 'payer'),
    pick('status', 'Plan confirmation', 'exchange_profile_status', { required: true, default: 'not_confirmed', readOnly: true }),
    pick('delivery_route', 'Delivery route', 'exchange_route', { readOnly: true }),
    text('confirmation_ref', 'Confirmation reference', { readOnly: true }), text('confirmation_cites', 'Document', { readOnly: true }), ref('confirmation_document_id', 'File from the plan', 'document', { readOnly: true }), date('confirmed_on', 'Confirmation date', { readOnly: true }), user('confirmed_by', 'Recorded by', { readOnly: true }),
    num('version', 'Version', { readOnly: true }), json('holidays', 'Holidays of the plan', { readOnly: true }),
    // Changed only through the setup page, which checks the layout and keeps every version.
    text('schema_version', 'Layout version', { readOnly: true }), json('files', 'File packaging', { readOnly: true }), ref('copied_from_id', 'Cloned from', 'exchange_profile', { readOnly: true }),
    // A setup that arrived from SupportSync's catalog of health plans, and the version of the catalog it holds (exchange/plan-catalog.ts).
    text('catalog_plan_id', 'Health plan in the catalog', { readOnly: true }), num('catalog_version', 'Catalog version', { readOnly: true }),
    bool('is_reference', 'DHCS statewide layout', { readOnly: true }), area('notes', 'Notes'),
  ],
  sections: [{ key: 'main', label: 'Plan file setup', columns: 2, fields: ['name', 'payer_id', 'status', 'delivery_route', 'confirmation_ref', 'confirmed_on', 'confirmed_by', 'schema_version', 'copied_from_id', 'notes'] }],
  listColumns: ['name', 'payer_id', 'status', 'confirmed_on', 'schema_version'],
  defaultSort: { field: 'name', dir: 'asc' },
});

defineObject({
  // What a plan sent and what the agency sent is kept: nobody edits or deletes a file on a general screen.
  key: 'exchange_file', addOnly: true, kept: true, label: 'Plan data file', plural: 'Plan data files', group: 'exchange', icon: 'swap', numberPrefix: 'EXF', phi: true, hidden: true, route: '/exchange',
  description: 'Plan data files',
  nameField: 'number', stageField: 'status',
  fields: [
    pick('kind', 'File kind', 'exchange_file_kind', { required: true, readOnly: true }), pick('direction', 'Direction', 'exchange_direction', { required: true, readOnly: true }),
    pick('status', 'Status', 'exchange_file_status', { required: true, readOnly: true }), ref('payer_id', 'Plan', 'payer', { readOnly: true }), ref('profile_id', 'Plan file setup', 'exchange_profile', { readOnly: true }),
    ref('mapping_id', 'Column map', 'exchange_mapping', { readOnly: true }), text('schema_version', 'Layout version', { readOnly: true }), num('profile_version', 'Setup version', { readOnly: true }), bool('practice', 'Practice file', { readOnly: true }), bool('entered_by_hand', 'Entered manually', { readOnly: true }), json('warning_reasons', 'Accepted warnings', { readOnly: true }), json('proof', 'Proof', { readOnly: true }), pick('scope', 'Scope', 'exchange_file_scope', { readOnly: true }),
    date('period_start', 'Period start', { readOnly: true }), date('period_end', 'Period end', { readOnly: true }),
    text('file_name', 'File name', { readOnly: true, searchable: true }), text('sha256', 'SHA-256 hash', { readOnly: true, searchable: true }), num('size_bytes', 'Size (bytes)', { readOnly: true }), text('content_type', 'File type', { readOnly: true }),
    pick('source', 'Source', 'exchange_route', { readOnly: true }), text('remote_path', 'Remote path', { readOnly: true }),
    num('row_count', 'Row count', { readOnly: true }), num('error_count', 'Error count', { readOnly: true }), num('warning_count', 'Warning count', { readOnly: true }), json('counts', 'Counts', { readOnly: true }), json('header_problems', 'Header issues', { readOnly: true }), json('changes', 'Changes', { readOnly: true }),
    num('version', 'Version', { readOnly: true }), ref('previous_file_id', 'Corrects', 'exchange_file', { readOnly: true }),
    user('received_by', 'Received by', { readOnly: true }), user('prepared_by', 'Prepared by', { readOnly: true }), datetime('submitted_at', 'Submitted for approval', { readOnly: true }),
    user('approved_by', 'Approved by', { readOnly: true }), datetime('approved_at', 'Approval date', { readOnly: true }), datetime('generated_at', 'Generated date', { readOnly: true }),
    user('applied_by', 'Applied by', { readOnly: true }), datetime('applied_at', 'Applied date', { readOnly: true }),
    user('delivered_by', 'Delivered by', { readOnly: true }), datetime('delivered_at', 'Delivery date', { readOnly: true }), pick('delivery_route', 'Delivery route', 'exchange_route', { readOnly: true }), text('delivery_reference', 'Delivery reference', { readOnly: true }),
    text('ack_reference', 'Plan confirmation reference', { readOnly: true }), date('ack_on', 'Plan confirmation date', { readOnly: true }), user('ack_recorded_by', 'Confirmation recorded by', { readOnly: true }), json('plan_replies', 'Plan responses', { readOnly: true }),
    area('notes', 'Notes'),
  ],
  sections: [
    { key: 'main', label: 'File', columns: 3, fields: ['number', 'kind', 'direction', 'status', 'payer_id', 'profile_id', 'period_start', 'period_end', 'practice', 'version', 'previous_file_id', 'schema_version', 'profile_version'] },
    { key: 'bytes', label: 'Stored file', columns: 3, fields: ['file_name', 'sha256', 'size_bytes', 'content_type', 'source', 'remote_path'] },
    { key: 'counts', label: 'Counts', columns: 3, fields: ['row_count', 'error_count', 'warning_count'] },
    { key: 'people', label: 'Audit', columns: 3, fields: ['received_by', 'applied_by', 'applied_at', 'prepared_by', 'submitted_at', 'approved_by', 'approved_at', 'generated_at', 'delivered_by', 'delivered_at', 'delivery_route', 'delivery_reference', 'ack_reference', 'ack_on', 'ack_recorded_by', 'notes'] },
  ],
  listColumns: ['number', 'kind', 'direction', 'status', 'payer_id', 'period_start', 'period_end', 'file_name', 'row_count', 'error_count', 'created_at'],
  defaultSort: { field: 'created_at', dir: 'desc' },
});

definePicklist('x12_element_separator', 'Element separator', [{ value: 'star', label: 'Asterisk (*)' }, { value: 'pipe', label: 'Vertical bar (|)' }], true);
definePicklist('x12_component_separator', 'Component separator', [{ value: 'colon', label: 'Colon (:)' }, { value: 'greater', label: 'Greater than (>)' }, { value: 'pipe', label: 'Vertical bar (|)' }], true);
definePicklist('x12_segment_terminator', 'Segment terminator', [{ value: 'tilde', label: 'Tilde (~)' }, { value: 'exclamation', label: 'Exclamation mark (!)' }], true);
definePicklist('x12_taxonomy', 'Taxonomy code on', [{ value: 'both', label: 'Billing and rendering provider' }, { value: 'billing', label: 'Billing provider only' }, { value: 'rendering', label: 'Rendering provider only' }, { value: 'none', label: 'Neither' }], true);
defineObject({
  key: 'exchange_connection', label: 'Trading partner connection', plural: 'Trading partner connections', group: 'exchange', icon: 'cloud-server', hidden: true, route: '/exchange',
  description: 'Payer connection for X12 and plan files',
  nameField: 'name',
  fields: [
    text('name', 'Name', { required: true, searchable: true }), ref('payer_id', 'Plan', 'payer', { required: true }), pick('status', 'Status', 'active_status', { default: 'active' }),
    pick('route', 'Submission method', 'edi_route', { default: 'sftp', required: true }), multi('transactions', 'Transactions', 'edi_transaction', { }),
    text('submitter_id', 'Submitter ID (ISA06, GS02)', { maxLength: 15 }), pick('submitter_qualifier', 'Submitter ID type (ISA05)', 'x12_id_qualifier', { default: 'ZZ' }),
    text('receiver_id', 'Receiver ID (ISA08)', { maxLength: 15 }), pick('receiver_qualifier', 'Receiver ID type (ISA07)', 'x12_id_qualifier', { default: 'ZZ' }), text('application_receiver', 'Application receiver ID (GS03)', { maxLength: 15 }),
    pick('usage', 'Usage indicator (ISA15)', 'x12_usage', { default: 'T', required: true }),
    text('endpoint_url', 'Web address', { maxLength: 400, visibleWhen: { field: 'route', in: ['core', 'https'] }, requiredWhen: [{ field: 'route', in: ['core', 'https'] }] }), pick('upload_way', 'Upload method', 'edi_upload_way', { default: 'file', visibleWhen: { field: 'route', in: ['https'] } }), text('upload_field', 'Name of the file field', { maxLength: 60, visibleWhen: { field: 'upload_way', in: ['form'] } }),
    pick('element_separator', 'Element separator', 'x12_element_separator', { default: 'star' }), pick('component_separator', 'Component separator', 'x12_component_separator', { default: 'colon' }), pick('segment_terminator', 'Segment terminator', 'x12_segment_terminator', { default: 'tilde' }), pick('taxonomy_on', 'Taxonomy code on', 'x12_taxonomy', { default: 'both' }),
    date('ids_confirmed_on', 'IDs confirmed on'), text('ids_confirmed_by', 'IDs confirmed by', { maxLength: 200, help: 'The person or letter of the payer’s EDI team.' }),
    text('companion_guide', 'Companion guide', { maxLength: 250 }), date('agreement_signed_on', 'Agreement signed date'), multi('certified', 'Certified', 'edi_transaction'),
    text('host', 'Host', { maxLength: 255, requiredWhen: [{ field: 'route', in: ['sftp', 'ftps', 'availity'] }] }), num('port', 'Port', { default: 22, min: 1, max: 65535 }), text('username', 'Username', { maxLength: 120, requiredWhen: [{ field: 'route', in: ['sftp', 'ftps', 'availity'] }] }),
    pick('auth', 'Authentication', 'exchange_sftp_auth', { default: 'password', required: true }),
    text('secret_name', 'Credential setting name', { readOnly: true }), datetime('secret_set_at', 'Credential changed on', { readOnly: true }), user('secret_set_by', 'Credential changed by', { readOnly: true }),
    text('host_fingerprint', 'Host fingerprint (SHA-256)', { help: 'The connection is refused if the server shows a different fingerprint.' }), text('offered_fingerprint', 'New fingerprint shown by the server', { readOnly: true }), datetime('offered_on', 'New fingerprint shown on', { readOnly: true }),
    pick('file_encryption', 'File encryption', 'exchange_file_encryption', { default: 'not_confirmed' }), text('encryption_confirmed_by', 'Encryption confirmed by', { maxLength: 200 }), date('encryption_confirmed_on', 'Encryption confirmed on'), area('pgp_key', 'Public key of the plan', { visibleWhen: { field: 'file_encryption', in: ['pgp'] } }), text('pgp_fingerprint', 'Fingerprint of the public key', { readOnly: true }), date('pgp_expires_on', 'Public key expires on', { readOnly: true }), area('our_public_key', 'Our public key for the plan', { readOnly: true, help: 'Send this to the plan when it encrypts the files it sends you.' }),
    pick('send_plan_files', 'Sending from SupportSync', 'exchange_plan_send', { default: 'off', readOnly: true }), date('plan_approved_on', 'Plan’s written approval', { readOnly: true }), ref('plan_approval_id', 'Approval of the plan', 'document', { readOnly: true }), date('agency_authorized_on', 'Agency’s written authorization', { readOnly: true }), ref('agency_authorization_id', 'Authorization of the agency', 'document', { readOnly: true }), user('sending_on_by', 'Sending switched on by', { readOnly: true }), datetime('sending_on_at', 'Sending switched on', { readOnly: true }),
    text('inbound_folder', 'Inbound folder', { maxLength: 400 }), text('outbound_folder', 'Outbound folder', { maxLength: 400 }), pick('collect_every', 'Collect X12 files', 'exchange_collect', { default: 'off', help: 'Acknowledgments, remittances, enrollment files and authorization responses. Each file is still reviewed as usual.' }), pick('collect_plan_files', 'Collect plan files', 'exchange_plan_collect', { default: 'off', help: 'Member files and authorization status files. Each one is checked and waits for a person.' }),
    datetime('last_tested_at', 'Last tested date', { readOnly: true }), bool('last_test_ok', 'Last test passed', { readOnly: true }), text('last_test_message', 'Last test result', { readOnly: true }),
    datetime('last_pull_at', 'Last pull date', { readOnly: true }), datetime('last_plan_pull_at', 'Last plan file collection', { readOnly: true }), bool('last_plan_pull_ok', 'Last collection worked', { readOnly: true }), text('last_plan_pull_message', 'Last collection result', { readOnly: true }), area('notes', 'Notes'),
  ],
  sections: [
    { key: 'main', label: 'Connection', columns: 2, fields: ['name', 'payer_id', 'status', 'route', 'transactions', 'usage', 'agreement_signed_on', 'certified', 'companion_guide'] },
    { key: 'envelope', label: 'Envelope IDs', columns: 3, collapsed: true, fields: ['submitter_id', 'submitter_qualifier', 'receiver_id', 'receiver_qualifier', 'application_receiver', 'ids_confirmed_on', 'ids_confirmed_by', 'element_separator', 'component_separator', 'segment_terminator', 'taxonomy_on'] },
    { key: 'transfer', label: 'Transfer', columns: 2, fields: ['host', 'port', 'username', 'auth', 'host_fingerprint', 'inbound_folder', 'outbound_folder', 'file_encryption', 'encryption_confirmed_by', 'encryption_confirmed_on', 'pgp_key', 'our_public_key', 'collect_every', 'collect_plan_files', 'endpoint_url', 'upload_way', 'upload_field', 'notes'] },
    { key: 'test', label: 'Last test', columns: 3, fields: ['last_tested_at', 'last_test_ok', 'last_test_message', 'last_pull_at', 'last_plan_pull_at', 'last_plan_pull_ok', 'last_plan_pull_message'] },
  ],
  listColumns: ['name', 'payer_id', 'host', 'username', 'status', 'last_tested_at', 'last_test_ok'],
  hooks: {
    beforeSave: async (hook, next, existing) => {
      const secret = (next.secret_name ?? existing?.secret_name) as string | undefined;
      if (secret !== undefined && secret !== null && secret !== '' && !SECRET_NAME.test(String(secret))) throw badRequest('The server setting name must start with EXCHANGE_SFTP_ and use capital letters, numbers and underscores only. Enter the name, never the password itself.');
      await checkConnection(next, existing, hook.system === true);
      const route = String(next.route ?? existing?.route ?? 'sftp');
      const host = String((next.host ?? existing?.host) ?? '');
      if (FOLDER_ROUTES.includes(route) && (!host || !(next.username ?? existing?.username))) throw badRequest('A secure file transfer connection needs the server address and the user name.');
      if (route === 'core' && !(next.endpoint_url ?? existing?.endpoint_url)) throw badRequest('A real-time connection needs the payer’s web address.');
      if (route === 'https' && !/^https:\/\/[^\s]+$/i.test(String(next.endpoint_url ?? existing?.endpoint_url ?? ''))) throw fieldError('endpoint_url', 'Enter the payer’s web address for uploads, starting with https://.');
      // The usual port follows the method unless somebody typed another.
      if (route === 'ftps' && Number(next.port ?? existing?.port ?? 22) === 22) next.port = 21; else if (route === 'sftp' && existing?.route === 'ftps' && Number(next.port ?? existing.port) === 21) next.port = 22;
      const usage = String(next.usage ?? existing?.usage ?? 'T');
      if (usage === 'P' && !(next.agreement_signed_on ?? existing?.agreement_signed_on)) throw fieldError('agreement_signed_on', 'Agreement signed date is required for production files.');
      if (usage === 'P' && existing?.usage !== 'P' && !((next.ids_confirmed_on ?? existing?.ids_confirmed_on) && (next.ids_confirmed_by ?? existing?.ids_confirmed_by))) throw fieldError((next.ids_confirmed_by ?? existing?.ids_confirmed_by) ? 'ids_confirmed_on' : 'ids_confirmed_by', 'Production files need IDs that the payer’s EDI team confirmed.');
      if (String(next.element_separator ?? existing?.element_separator ?? 'star') === 'pipe' && (next.component_separator ?? existing?.component_separator) === 'pipe') throw fieldError('component_separator', 'The element separator and the component separator must differ.');
      if (String(next.collect_plan_files ?? existing?.collect_plan_files ?? 'off') !== 'off' && next.collect_plan_files !== undefined && next.collect_plan_files !== existing?.collect_plan_files) {
        if (!FILE_ROUTES.includes(route) || !(next.inbound_folder ?? existing?.inbound_folder)) throw fieldError(FILE_ROUTES.includes(route) ? 'inbound_folder' : 'collect_plan_files', 'Collecting plan files needs secure file transfer and the inbound folder.');
        if (route !== 'ftps' && !(next.host_fingerprint ?? existing?.host_fingerprint)) throw fieldError('host_fingerprint', 'Host fingerprint is required to collect plan files.');
        if (existing?.last_test_ok !== true) throw fieldError('collect_plan_files', 'Save the connection and test it first.');
      }
      if (host && !/^[A-Za-z0-9.-]{1,255}$/.test(host)) throw fieldError('host', 'Enter the host without sftp:// and without a folder.');
    },
  },
});

defineObject({
  key: 'exchange_mapping', label: 'Column map', plural: 'Column maps', group: 'exchange', icon: 'partition', hidden: true, route: '/exchange',
  description: 'Column mapping',
  nameField: 'name',
  fields: [
    text('name', 'Name', { required: true, searchable: true }), pick('direction', 'Direction', 'exchange_mapping_direction', { required: true, default: 'import' }),
    text('object', 'Record type', { required: true }), ref('payer_id', 'Plan', 'payer'), pick('status', 'Status', 'active_status', { default: 'active' }),
    json('columns', 'Columns'), json('options', 'Options'), area('notes', 'Notes'),
  ],
  sections: [{ key: 'main', label: 'Column map', columns: 2, fields: ['name', 'direction', 'object', 'payer_id', 'status', 'notes'] }],
  listColumns: ['name', 'direction', 'object', 'payer_id', 'status', 'updated_at'],
  defaultSort: { field: 'name', dir: 'asc' },
});
