// Record types that belong to the agency and not to one person: its programs, plans, partners, calendars' setup, libraries and templates. A role that may
// view them sees all of them. "Own" and "team" access (the role's record access) is about members, their records and a person's own work, so it must not
// hide the list of programs from a care manager. Every record type without a member link is in one of the two lists; a test refuses one that is in neither.
export const AGENCY_WIDE = new Set([
  'organization', 'contact', 'crm_gift', 'program', 'program_rule', 'program_service', 'facility_readiness', 'site', 'task_queue', 'task_template', 'streamlined_arrangement', 'education_material', 'form_definition', 'form_version', 'form_packet', 'care_plan_template', 'care_plan_set', 'order_set', 'lab_agreement', 'rx_pharmacy', 'rx_favorite', 'destination_contact', 'assessment_template',
  'payer', 'billing_provider', 'payer_contract', 'rate', 'service_code', 'fee_schedule_item', 'denial_playbook', 'billing_route', 'billing_period', 'medicare_enrollment', 'medicare_billing_type', 'medicare_mac', 'payer_coding_rule', 'payer_enrollment',
  'schedule_resource', 'appointment_type', 'booking_page', 'agency_holiday', 'schedule_set', 'message_queue', 'message_template', 'document_folder', 'document_requirement', 'document_template',
  'note_type_rule', 'documentation_rule', 'chart_checklist', 'training_course', 'training_requirement', 'staff_checklist_template', 'funding_source', 'sliding_fee_scale', 'retention_rule', 'foster_rule', 'foster_rate', 'exchange_profile', 'exchange_connection', 'exchange_mapping', 'plan_requirement',
  'partner_agreement', 'partner_route', 'partner_user', 'need_category', 'resource', 'resource_list', 'resource_suggestion',
]);
/** Work or facts of one person or case: here the role's record access decides. */
export const PERSONAL = new Set([
  'member', 'lead', 'opportunity', 'campaign', 'crm_request', 'note_version', 'group_session', 'supervision_session', 'med_count', 'med_monitoring', 'order_item', 'rx_prescriber', 'claim_submission', 'remittance', 'billing_batch', 'edi_file', 'billing_change', 'charge_batch', 'claim_status_inquiry', 'bank_deposit', 'till_count', 'payment_batch', 'eligibility_batch',
  'staff_availability', 'availability_override', 'calendar', 'broadcast', 'report_release', 'staff_profile', 'staff_emergency_contact', 'staff_personal_contact', 'roster_template', 'program_qualification', 'staff_document', 'staff_equipment', 'agency_contract', 'contract_duty', 'staff_credential', 'clearance_override', 'exclusion_screening', 'training_assignment', 'training_completion', 'supervision_assignment', 'supervision_hours', 'time_off_request', 'staff_checklist_run', 'staff_checkin', 'productivity_target',
  'grant', 'grant_budget_line', 'grant_expense', 'grant_deliverable', 'grant_measure', 'grant_allocation', 'funding_flag', 'grant_document_item', 'exchange_file',
]);
