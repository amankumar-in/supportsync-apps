// Tables that have no agency_id of their own, each with the reason. Every other table must have one, and the tests fail until it does.

/** `everyone`: read and written inside an agency too. `read`: the reference tier, of the state, a plan or SupportSync; an agency reads it, and the database refuses every change made inside one. `people`: the sign-ins; an agency sees its own staff and the people of its member website, and nobody else. `ways`: only over the named ways of db/scope.ts, so work inside an agency is refused by the database. */
type Who = 'everyone' | 'read' | 'people' | 'ways';
export const SHARED: Record<string, [who: Who, reason: string]> = {
  user: ['people', 'A person can work for more than one agency; names are shown beside what they did'],
  account: ['ways', 'Password of a person'],
  session: ['ways', 'Sign-in of a person'],
  session_activity: ['ways', 'Last use of a sign-in'],
  session_fact: ['ways', 'How a sign-in was made and on which device'],
  staff_device: ['ways', 'Devices a staff member signed in on'],
  two_factor: ['ways', 'Second step of a person'],
  verification: ['ways', 'Links to set a password'],
  passkey: ['ways', 'Passkeys of a person'],
  portal_step_up: ['ways', 'When a sign-in last proved who is there'],
  password_history: ['ways', 'Earlier passwords of a person'],
  auth_event: ['ways', 'Sign-in attempts, also of people who do not exist'],
  signing_ok: ['ways', 'Signing check of a sign-in'],
  signing_pin: ['ways', 'Signing PIN of a person'],
  signing_try: ['ways', 'Failed signing checks of a person'],
  sig_staff_signature: ['ways', 'Drawn signature of a person'],

  coding_edit_pair: ['read', 'National coding edits'],
  wording_review: ['read', 'Who read and approved the Spanish of the product'],
  wording_correction: ['everyone', 'Corrections of the Spanish of the product'],
  growth_reference: ['read', 'National growth charts'],
  coding_unit_limit: ['read', 'National unit limits'],
  ref_icd10_all: ['read', 'Diagnosis codes of an edition'],
  guidance_source: ['read', 'Public guidance documents'],
  ai_evaluation: ['ways', 'Test runs of a version of the AI, with made-up people only'],
  guidance_passage: ['read', 'Pages of public guidance documents'],
  plan_form_edition_check: ['everyone', 'Whether a plan has a newer edition of its form'],
  pf_rule: ['read', 'Which form each health plan asks for, and when'],
  pf_template: ['read', 'Library of plan and state forms'],
  pf_map: ['read', 'What each box of a form is filled from'],
  pf_memory: ['read', 'Labels a plan uses on its forms'],
  pf_log: ['ways', 'Changes to the library of forms'],
  exchange_layout_edition: ['read', 'Editions of the state’s layouts for plan files'],
  exchange_value_list: ['read', 'Code lists the state names in its layouts for plan files'],
  plan_catalog: ['read', 'Health plans as SupportSync set them up once: payer details and file settings'],
  mig_template: ['everyone', 'Field matching for a prior system, without data'],

  platform_admin: ['ways', 'Operators'],
  pc_operator: ['ways', 'Operators and their permissions'],
  pc_confirm: ['ways', 'Password checks of Operators'],
  pc_request: ['ways', 'Requests for a new agency, before it exists'],
  pc_catalog_key: ['ways', 'Modules that packages were already told about'],
  request_key: ['ways', 'Which change was already made, for a request that arrives twice; the answer is sealed'],
  outside_call: ['ways', 'Which signed calls of other systems were taken already, as a fingerprint; the call comes before its agency is known'],
  pc_flag: ['ways', 'Feature flags'],
  pc_rule_edition: ['ways', 'Editions of the state and federal numbers, for every agency'],
  pc_flag_rule: ['ways', 'Who has a feature flag'],
  pc_beat: ['ways', 'Which servers run'],
  pc_backup: ['ways', 'When the backups of the whole service last ran'],
  pc_maintenance: ['ways', 'Planned maintenance of the service'],
  pc_latency: ['ways', 'How fast the server answers, in counts'],
  pc_minute: ['ways', 'Minutes in which the service answered'],
  pc_drill: ['ways', 'Restore drills'],
  pc_incident: ['ways', 'Incidents of the service'],
  pc_incident_update: ['ways', 'Incidents of the service'],
  pc_release_note: ['ways', 'Release notes'],
  pc_release: ['ways', 'Which versions ran, and since when'],
  pc_barrier: ['ways', 'Reports from the accessibility page, which SupportSync works on'],
  pc_barrier_event: ['ways', 'Reports from the accessibility page, which SupportSync works on'],
  pc_seat_type: ['read', 'Kinds of seats'],
  pc_package: ['read', 'What a package holds'],
  pc_pack: ['ways', 'Setup packs'],
  pc_pack_version: ['ways', 'Setup packs'],
  pc_pack_setting: ['ways', 'Which setup a new agency starts with'],
  pc_plan_research: ['ways', 'Readiness of health plans'],
  pc_readiness_setting: ['ways', 'Readiness of health plans'],
  pc_price: ['ways', 'Prices'],
  pc_sponsor: ['ways', 'Prices'],
  pc_processor: ['read', 'Companies that process data for SupportSync'],
};

/** Tables with an agency_id where a row without one is meant for every agency to read. Only a named way can write such a row. */
export const COMMON_ROWS: Record<string, string> = {
  plan_form_blank: 'Blank forms of a plan, beside the ones an agency added',
};

/** Rows that hang under a parent. Their agency_id is added at start-up and always comes from the parent row, so the code that writes them need not name it. */
export const CHILDREN: Record<string, { parent: string; by: string }> = {
  assistant_message: { parent: 'assistant_conversation', by: 'conversation_id' },
  calendar_sync_link: { parent: 'calendar_connection', by: 'connection_id' },
  code_set_row: { parent: 'code_set_edition', by: 'edition_id' },
  crm_lead_alert: { parent: 'o_lead', by: 'lead_id' },
  crm_lead_wait_alert: { parent: 'o_lead', by: 'lead_id' },
  doc_reminder_log: { parent: 'o_document', by: 'document_id' },
  import_row: { parent: 'import_batch', by: 'batch_id' },
  ...Object.fromEntries(['category', 'check', 'disposal', 'exception', 'fallback', 'mapping', 'person', 'sample', 'signoff', 'snapshot', 'staff', 'wave'].map((t) => [`mig_${t}`, { parent: 'mig_project', by: 'project_id' }])),
  mig_result: { parent: 'mig_run', by: 'run_id' },
  ob_task: { parent: 'ob_project', by: 'project_id' },
  ob_note: { parent: 'ob_project', by: 'project_id' },
  ob_reminder: { parent: 'ob_task', by: 'task_id' },
  pc_golive_assign: { parent: 'pc_cell', by: 'cell_id' },
  pc_golive_chain: { parent: 'pc_cell', by: 'cell_id' },
  pc_golive_check: { parent: 'pc_cell', by: 'cell_id' },
  portal_upload_part: { parent: 'portal_upload', by: 'upload_id' },
  sig_code: { parent: 'sig_signer', by: 'signer_id' },
};

/** Tables that the application only adds to: its account may not change or delete a row. The columns named may be written again, and a rule on the table says how
 *  (platform/audit-chain.ts: words can be hidden, never replaced). */
export const APPEND_ONLY: Record<string, string[]> = {
  audit_log: ['changes', 'record_label'],
  audit_link: [],
  audit_check: [],
  audit_reading: [],
  pc_audit: [],
  // Written once more when a request ends, and sealed at night (modules/ai/log.ts).
  assistant_run: ['status', 'outcome', 'error', 'model', 'input_tokens', 'cached_tokens', 'output_tokens', 'ended_at', 'members', 'cells', 'sources', 'seal'],
};
