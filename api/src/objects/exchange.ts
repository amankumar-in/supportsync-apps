// Plan data files: the standard files a managed care plan and an ECM or Community Supports provider
// trade (member lists in, status reports out), each plan's packaging of them, the connections they
// travel over, and reusable column maps for a plan's own layouts. The logic is in modules/exchange.
import { badRequest } from '../lib/errors.js';
import { definePicklist, defineObject } from '../platform/registry.js';
import '../modules/exchange/tables.js';
import { area, bool, date, datetime, json, multi, num, pick, ref, text, user } from './helpers.js';

const c = (value: string, label: string, color?: string, closed?: boolean) => ({ value, label, color, closed });

// Locked: the software acts on these values.
definePicklist('exchange_file_scope', 'Covers', [c('full', 'Full list'), c('additions', 'Additions only')], true);
definePicklist('exchange_file_kind', 'Kind of file', [
  c('MIF', 'Member Information File (plan to you)'), c('ECM_RTF', 'ECM Return Transmission File (you to plan)'), c('OUTREACH', 'Initial Outreach Tracker (you to plan)'),
  c('CS_AUTH', 'Community Supports Authorization Status File (plan to you)'), c('CS_RTF', 'Community Supports Return Transmission File (you to plan)'), c('CUSTOM', 'Other file (your own column map)'),
], true);
definePicklist('exchange_direction', 'Direction', [c('inbound', 'Received'), c('outbound', 'Sent')], true);
definePicklist('exchange_file_status', 'File status', [
  c('received', 'Received, not checked', 'default'), c('checked', 'Checked, ready to apply', 'blue'), c('blocked', 'Cannot be read', 'red'), c('applied', 'Applied', 'green', true),
  c('draft', 'Being prepared', 'default'), c('awaiting_approval', 'Waiting for approval', 'gold'), c('approved', 'Approved', 'blue'), c('generated', 'File made, not sent', 'cyan'),
  c('sent', 'Sent', 'green'), c('acknowledged', 'Plan confirmed receipt', 'green', true), c('replaced', 'Replaced by a corrected file', 'default', true), c('cancelled', 'Cancelled', 'default', true),
], true);
definePicklist('exchange_profile_status', 'Confirmed with the plan', [
  c('reference', 'DHCS statewide layout (reference)', 'blue'), c('not_confirmed', 'Not confirmed by the plan', 'orange'), c('confirmed', 'Confirmed by the plan', 'green'),
], true);
definePicklist('exchange_route', 'How files travel', [c('sftp', 'Secure file transfer (SFTP)'), c('portal', 'Upload on the plan’s portal'), c('secure_email', 'Secure email'), c('upload', 'Uploaded here by a person'), c('download', 'Downloaded by a person')], true);
definePicklist('exchange_sftp_auth', 'How the connection signs in', [c('password', 'Password'), c('key', 'Private key')], true);
definePicklist('exchange_mapping_direction', 'Direction', [c('import', 'Bring records in'), c('export', 'Send records out')], true);

const SECRET_NAME = /^EXCHANGE_SFTP_[A-Z0-9_]{1,60}$/;

defineObject({
  key: 'exchange_profile', label: 'Plan file setup', plural: 'Plan file setups', group: 'exchange', icon: 'profile', hidden: true, route: '/exchange',
  description: 'How one plan packages the statewide files: file type, headers, column order, dates, names, timing and route.',
  nameField: 'name',
  fields: [
    text('name', 'Name', { required: true, searchable: true }), ref('payer_id', 'Plan', 'payer'),
    pick('status', 'Confirmed with the plan', 'exchange_profile_status', { required: true, default: 'not_confirmed', readOnly: true }),
    text('confirmation_ref', 'Where the plan confirmed it', { readOnly: true }), date('confirmed_on', 'Confirmed on', { readOnly: true }), user('confirmed_by', 'Recorded by', { readOnly: true }),
    text('schema_version', 'Statewide layout version', { readOnly: true }), json('files', 'Packaging of each file'), ref('copied_from_id', 'Copied from', 'exchange_profile', { readOnly: true }),
    bool('is_reference', 'DHCS statewide layout', { readOnly: true }), area('notes', 'Notes'),
  ],
  sections: [{ key: 'main', label: 'Plan file setup', columns: 2, fields: ['name', 'payer_id', 'status', 'confirmation_ref', 'confirmed_on', 'confirmed_by', 'schema_version', 'copied_from_id', 'notes'] }],
  listColumns: ['name', 'payer_id', 'status', 'confirmed_on', 'schema_version'],
  defaultSort: { field: 'name', dir: 'asc' },
});

defineObject({
  key: 'exchange_file', label: 'Plan data file', plural: 'Plan data files', group: 'exchange', icon: 'swap', numberPrefix: 'EXF', phi: true, hidden: true, route: '/exchange',
  description: 'Every file received from or sent to a plan, with its fingerprint, counts, and who did what.',
  nameField: 'number', stageField: 'status',
  fields: [
    pick('kind', 'Kind of file', 'exchange_file_kind', { required: true, readOnly: true }), pick('direction', 'Direction', 'exchange_direction', { required: true, readOnly: true }),
    pick('status', 'Status', 'exchange_file_status', { required: true, readOnly: true }), ref('payer_id', 'Plan', 'payer', { readOnly: true }), ref('profile_id', 'Plan file setup', 'exchange_profile', { readOnly: true }),
    ref('mapping_id', 'Column map', 'exchange_mapping', { readOnly: true }), text('schema_version', 'Statewide layout version', { readOnly: true }), bool('practice', 'Practice file (plan layout not confirmed)', { readOnly: true }), bool('entered_by_hand', 'Entered by hand into the plan’s own template', { readOnly: true }), pick('scope', 'Covers', 'exchange_file_scope', { readOnly: true, help: 'A full list of every member the plan assigns, or only members added since the last full list.' }),
    date('period_start', 'Period from', { readOnly: true }), date('period_end', 'Period to', { readOnly: true }),
    text('file_name', 'File name', { readOnly: true, searchable: true }), text('sha256', 'Fingerprint (SHA-256)', { readOnly: true, searchable: true }), num('size_bytes', 'Size in bytes', { readOnly: true }), text('content_type', 'File type', { readOnly: true }),
    pick('source', 'How it arrived or left', 'exchange_route', { readOnly: true }), text('remote_path', 'Remote path', { readOnly: true }),
    num('row_count', 'Rows', { readOnly: true }), num('error_count', 'Errors', { readOnly: true }), num('warning_count', 'Warnings', { readOnly: true }), json('counts', 'Counts', { readOnly: true }), json('header_problems', 'Header problems', { readOnly: true }), json('changes', 'Changes since the last file', { readOnly: true }),
    num('version', 'Version', { readOnly: true }), ref('previous_file_id', 'Corrects', 'exchange_file', { readOnly: true }),
    user('received_by', 'Received by', { readOnly: true }), user('prepared_by', 'Prepared by', { readOnly: true }), datetime('submitted_at', 'Sent for approval', { readOnly: true }),
    user('approved_by', 'Approved by', { readOnly: true }), datetime('approved_at', 'Approved', { readOnly: true }), datetime('generated_at', 'File made', { readOnly: true }),
    user('applied_by', 'Applied by', { readOnly: true }), datetime('applied_at', 'Applied', { readOnly: true }),
    user('delivered_by', 'Sent by', { readOnly: true }), datetime('delivered_at', 'Sent', { readOnly: true }), pick('delivery_route', 'Sent by route', 'exchange_route', { readOnly: true }), text('delivery_reference', 'Send reference', { readOnly: true }),
    text('ack_reference', 'Plan’s confirmation reference', { readOnly: true }), date('ack_on', 'Plan confirmed on', { readOnly: true }), user('ack_recorded_by', 'Confirmation recorded by', { readOnly: true }),
    area('notes', 'Notes'),
  ],
  sections: [
    { key: 'main', label: 'File', columns: 3, fields: ['number', 'kind', 'direction', 'status', 'payer_id', 'profile_id', 'period_start', 'period_end', 'practice', 'version', 'previous_file_id', 'schema_version'] },
    { key: 'bytes', label: 'Stored copy', columns: 3, fields: ['file_name', 'sha256', 'size_bytes', 'content_type', 'source', 'remote_path'] },
    { key: 'counts', label: 'Counts', columns: 3, fields: ['row_count', 'error_count', 'warning_count'] },
    { key: 'people', label: 'Who and when', columns: 3, fields: ['received_by', 'applied_by', 'applied_at', 'prepared_by', 'submitted_at', 'approved_by', 'approved_at', 'generated_at', 'delivered_by', 'delivered_at', 'delivery_route', 'delivery_reference', 'ack_reference', 'ack_on', 'ack_recorded_by', 'notes'] },
  ],
  listColumns: ['number', 'kind', 'direction', 'status', 'payer_id', 'period_start', 'period_end', 'file_name', 'row_count', 'error_count', 'created_at'],
  defaultSort: { field: 'created_at', dir: 'desc' },
});

defineObject({
  key: 'exchange_connection', label: 'Trading partner connection', plural: 'Trading partner connections', group: 'exchange', icon: 'cloud-server', hidden: true, route: '/exchange',
  description: 'How the agency exchanges X12 and plan files with one payer: directly (secure file transfer or real-time HTTPS) as the main route, or through an optional clearinghouse. The envelope IDs and the payer’s companion-guide rules are setup, not code. Passwords and keys are never stored here: only the name of the server setting that holds them.',
  nameField: 'name',
  fields: [
    text('name', 'Name', { required: true, searchable: true }), ref('payer_id', 'Plan', 'payer', { required: true }), pick('status', 'Status', 'active_status', { default: 'active' }),
    pick('route', 'How files travel', 'edi_route', { default: 'sftp', required: true }), multi('transactions', 'Used for', 'edi_transaction', { help: 'The transactions this connection carries. A payer can use one connection for everything or one per transaction.' }),
    text('submitter_id', 'Our ID with this payer (ISA06 and GS02)', { maxLength: 15 }), pick('submitter_qualifier', 'Our ID type (ISA05)', 'x12_id_qualifier', { default: 'ZZ' }),
    text('receiver_id', 'Payer’s ID (ISA08)', { maxLength: 15 }), pick('receiver_qualifier', 'Payer’s ID type (ISA07)', 'x12_id_qualifier', { default: 'ZZ' }), text('application_receiver', 'Payer’s application ID (GS03), if different', { maxLength: 15 }),
    pick('usage', 'Test or production files (ISA15)', 'x12_usage', { default: 'T', required: true, help: 'Stays Test until the payer confirms certification for each transaction.' }),
    text('endpoint_url', 'Real-time web address (CAQH CORE)', { maxLength: 400, help: 'For real-time eligibility (270/271), claim status (276/277) or authorization (278) over HTTPS.' }),
    text('companion_guide', 'Companion guide (name, version, date)', { maxLength: 250 }), date('agreement_signed_on', 'Trading partner agreement signed'), multi('certified', 'Certified for production', 'edi_transaction'),
    text('host', 'Server address', { maxLength: 255 }), num('port', 'Port', { default: 22, min: 1, max: 65535 }), text('username', 'User name', { maxLength: 120 }),
    pick('auth', 'Signs in with', 'exchange_sftp_auth', { default: 'password', required: true }),
    text('secret_name', 'Name of the server setting that holds the password or key', { help: 'Starts with EXCHANGE_SFTP_. The value itself is set on the server by SupportSync staff and is never shown or stored here.' }),
    text('host_fingerprint', 'Server fingerprint (SHA-256)', { help: 'Given by the plan. When filled in, the connection is refused if the server shows a different fingerprint.' }),
    text('inbound_folder', 'Folder the plan puts files in', { maxLength: 400 }), text('outbound_folder', 'Folder for files you send', { maxLength: 400 }),
    datetime('last_tested_at', 'Last tested', { readOnly: true }), bool('last_test_ok', 'Last test worked', { readOnly: true }), text('last_test_message', 'Last test result', { readOnly: true }),
    datetime('last_pull_at', 'Last checked for files', { readOnly: true }), area('notes', 'Notes'),
  ],
  sections: [
    { key: 'main', label: 'Connection', columns: 2, fields: ['name', 'payer_id', 'status', 'route', 'transactions', 'usage', 'agreement_signed_on', 'certified', 'companion_guide'] },
    { key: 'envelope', label: 'Envelope IDs', columns: 3, fields: ['submitter_id', 'submitter_qualifier', 'receiver_id', 'receiver_qualifier', 'application_receiver'] },
    { key: 'transfer', label: 'Where files go', columns: 2, fields: ['host', 'port', 'username', 'auth', 'secret_name', 'host_fingerprint', 'inbound_folder', 'outbound_folder', 'endpoint_url', 'notes'] },
    { key: 'test', label: 'Last test', columns: 3, fields: ['last_tested_at', 'last_test_ok', 'last_test_message', 'last_pull_at'] },
  ],
  listColumns: ['name', 'payer_id', 'host', 'username', 'status', 'last_tested_at', 'last_test_ok'],
  hooks: {
    beforeSave: (_ctx, next, existing) => {
      const secret = (next.secret_name ?? existing?.secret_name) as string | undefined;
      if (secret !== undefined && secret !== null && secret !== '' && !SECRET_NAME.test(String(secret))) throw badRequest('The server setting name must start with EXCHANGE_SFTP_ and use capital letters, numbers and underscores only. Enter the name, never the password itself.');
      const route = String(next.route ?? existing?.route ?? 'sftp');
      const host = String((next.host ?? existing?.host) ?? '');
      if (['sftp', 'availity'].includes(route) && (!host || !(next.username ?? existing?.username) || !secret)) throw badRequest('A secure file transfer connection needs the server address, the user name and the name of the server setting that holds the password or key.');
      if (route === 'core' && !(next.endpoint_url ?? existing?.endpoint_url)) throw badRequest('A real-time connection needs the payer’s web address.');
      const usage = String(next.usage ?? existing?.usage ?? 'T');
      if (usage === 'P' && !(next.agreement_signed_on ?? existing?.agreement_signed_on)) throw badRequest('Production files need the trading partner agreement date. Until the payer signs it and certifies testing, keep Test.');
      if (host && !/^[A-Za-z0-9.-]{1,255}$/.test(host)) throw badRequest('Enter the server address without sftp:// and without a folder, for example sftp.plan.example.');
    },
  },
});

defineObject({
  key: 'exchange_mapping', label: 'Column map', plural: 'Column maps', group: 'exchange', icon: 'partition', hidden: true, route: '/exchange',
  description: 'A saved way to read or write a file in someone else’s layout: which column goes to which field, and how values are converted.',
  nameField: 'name',
  fields: [
    text('name', 'Name', { required: true, searchable: true }), pick('direction', 'Direction', 'exchange_mapping_direction', { required: true, default: 'import' }),
    text('object', 'Record type', { required: true }), ref('payer_id', 'Plan', 'payer'), pick('status', 'Status', 'active_status', { default: 'active' }),
    json('columns', 'Columns and conversions'), json('options', 'File options'), area('notes', 'Notes'),
  ],
  sections: [{ key: 'main', label: 'Column map', columns: 2, fields: ['name', 'direction', 'object', 'payer_id', 'status', 'notes'] }],
  listColumns: ['name', 'direction', 'object', 'payer_id', 'status', 'updated_at'],
  defaultSort: { field: 'name', dir: 'asc' },
});
