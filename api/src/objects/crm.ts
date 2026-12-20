// Relationship management: the organizations and people an agency works with, the people who ask
// for help (leads), partnership and contract opportunities, and outreach campaigns.
import { defineObject } from '../platform/registry.js';
import { address, addressKeys, area, bool, date, email, money, multi, num, pct, phone, pick, ref, tags, text, url, user } from './helpers.js';

defineObject({
  key: 'organization', label: 'Organization', plural: 'Organizations', group: 'crm', icon: 'bank',
  description: 'Health plans, hospitals, clinics, county offices and community partners.',
  nameField: 'name',
  fields: [
    text('name', 'Organization name', { required: true, searchable: true }),
    pick('type', 'Type', 'org_type'),
    multi('relationships', 'Relationship', 'org_relationship'),
    pick('tier', 'Tier', 'org_tier'),
    ref('parent_id', 'Parent organization', 'organization'),
    phone('phone', 'Main phone'), phone('fax', 'Fax'), email('email', 'General email'), url('website', 'Website'),
    ...address(),
    pick('county', 'County', 'county_ca'),
    text('npi', 'NPI', { format: 'npi' }), text('tax_id', 'Tax ID (EIN)', { format: 'ein', sensitive: true }),
    text('service_area', 'Service area'),
    multi('programs', 'Programs they refer for', 'lead_interest'),
    bool('baa_on_file', 'Business associate agreement on file'), date('baa_expires', 'Agreement expires'),
    bool('mou_on_file', 'Memorandum of understanding on file'),
    date('last_contact_date', 'Last contact', { readOnly: true }), date('next_follow_up', 'Next follow-up'),
    num('referrals_received', 'Referrals received', { readOnly: true }),
    area('notes', 'About this organization'), tags('tags', 'Tags'),
  ],
  sections: [
    { key: 'main', label: 'Organization', columns: 2, fields: ['name', 'type', 'relationships', 'tier', 'parent_id', 'owner_id'] },
    { key: 'contact', label: 'Contact details', columns: 2, fields: ['phone', 'fax', 'email', 'website', ...addressKeys(), 'county', 'service_area'] },
    { key: 'partner', label: 'Partnership', columns: 2, fields: ['programs', 'baa_on_file', 'baa_expires', 'mou_on_file', 'last_contact_date', 'next_follow_up', 'referrals_received'] },
    { key: 'ids', label: 'Identifiers', columns: 2, fields: ['npi', 'tax_id'] },
    { key: 'notes', label: 'Notes', columns: 1, fields: ['notes', 'tags'] },
  ],
  listColumns: ['name', 'type', 'relationships', 'tier', 'phone', 'city', 'next_follow_up', 'owner_id'],
  related: [
    { object: 'contact', field: 'organization_id', label: 'People' },
    { object: 'opportunity', field: 'organization_id' },
    { object: 'referral', field: 'source_organization_id', label: 'Referrals from them' },
    { object: 'organization', field: 'parent_id', label: 'Branches' },
  ],
  defaultSort: { field: 'name', dir: 'asc' },
});

defineObject({
  key: 'contact', label: 'Contact', plural: 'Contacts', group: 'crm', icon: 'contacts',
  description: 'People at partner organizations: discharge planners, case managers, plan staff.',
  nameTemplate: '{first_name} {last_name}',
  fields: [
    text('first_name', 'First name', { required: true, searchable: true }), text('last_name', 'Last name', { required: true, searchable: true }),
    text('job_title', 'Job title'), pick('role', 'Role', 'contact_role'),
    ref('organization_id', 'Organization', 'organization'), text('department', 'Department'),
    phone('phone', 'Work phone'), text('extension', 'Extension', { maxLength: 10 }), phone('mobile', 'Mobile'), phone('fax', 'Fax'),
    email('email', 'Email', { searchable: true }),
    pick('preferred_contact', 'Prefers', 'contact_method'), pick('language', 'Language', 'language'),
    bool('email_opt_out', 'Do not email'), bool('is_primary', 'Main contact for the organization'),
    date('birthday', 'Birthday'), url('linkedin', 'LinkedIn'),
    date('last_contact_date', 'Last contact', { readOnly: true }), date('next_follow_up', 'Next follow-up'),
    area('notes', 'Notes'), tags('tags', 'Tags'),
    pick('status', 'Status', 'active_status', { default: 'active' }),
  ],
  sections: [
    { key: 'main', label: 'Person', columns: 2, fields: ['first_name', 'last_name', 'job_title', 'role', 'organization_id', 'department', 'is_primary', 'status', 'owner_id'] },
    { key: 'reach', label: 'How to reach them', columns: 2, fields: ['phone', 'extension', 'mobile', 'fax', 'email', 'preferred_contact', 'language', 'email_opt_out'] },
    { key: 'follow', label: 'Follow-up', columns: 2, fields: ['last_contact_date', 'next_follow_up', 'birthday', 'linkedin'] },
    { key: 'notes', label: 'Notes', columns: 1, fields: ['notes', 'tags'] },
  ],
  listColumns: ['first_name', 'last_name', 'job_title', 'organization_id', 'phone', 'email', 'next_follow_up', 'owner_id'],
  related: [{ object: 'referral', field: 'source_contact_id', label: 'Referrals from them' }, { object: 'opportunity', field: 'contact_id' }],
  defaultSort: { field: 'last_name', dir: 'asc' },
});

defineObject({
  key: 'lead', label: 'Lead', plural: 'Leads', group: 'crm', icon: 'user-add', numberPrefix: 'LD', phi: true,
  description: 'People or organizations asking about services, before they become a referral or a partner.',
  nameTemplate: '{first_name} {last_name}', stageField: 'status',
  fields: [
    text('first_name', 'First name', { required: true, searchable: true }), text('last_name', 'Last name', { searchable: true }),
    text('company', 'Organization', { searchable: true }),
    phone('phone', 'Phone', { searchable: true }), email('email', 'Email', { searchable: true }),
    pick('preferred_contact', 'Prefers', 'contact_method'), pick('language', 'Language', 'language'),
    text('best_time', 'Best time to reach'),
    pick('status', 'Status', 'lead_status', { required: true, default: 'new' }),
    pick('source', 'Source', 'lead_source'), text('source_detail', 'Source detail'),
    ref('campaign_id', 'Campaign', 'campaign'), ref('referred_by_org_id', 'Referred by (organization)', 'organization'), ref('referred_by_contact_id', 'Referred by (person)', 'contact'),
    multi('interests', 'Interested in', 'lead_interest'),
    pick('rating', 'Priority', 'priority', { default: 'normal' }),
    date('date_of_birth', 'Date of birth'), text('cin', 'Medi-Cal ID (CIN)', { format: 'cin' }), text('health_plan', 'Health plan'),
    ...address(), pick('county', 'County', 'county_ca'),
    bool('consent_to_contact', 'Agreed to be contacted'), bool('sms_ok', 'Text messages are OK'),
    area('need', 'What they need'),
    num('contact_attempts', 'Contact attempts', { readOnly: true, default: 0 }), date('last_contact_date', 'Last contact', { readOnly: true }), date('next_follow_up', 'Next follow-up'),
    pick('lost_reason', 'Reason closed', 'lost_reason', { visibleWhen: { field: 'status', in: ['unqualified', 'lost'] } }),
    ref('converted_member_id', 'Became member', 'member', { readOnly: true }), ref('converted_referral_id', 'Became referral', 'referral', { readOnly: true }),
    date('converted_on', 'Converted on', { readOnly: true }),
    tags('tags', 'Tags'),
  ],
  sections: [
    { key: 'main', label: 'Lead', columns: 2, fields: ['number', 'first_name', 'last_name', 'company', 'status', 'rating', 'owner_id'] },
    { key: 'reach', label: 'How to reach them', columns: 2, fields: ['phone', 'email', 'preferred_contact', 'language', 'best_time', 'consent_to_contact', 'sms_ok'] },
    { key: 'need', label: 'What they need', columns: 2, fields: ['interests', 'need', 'date_of_birth', 'cin', 'health_plan'] },
    { key: 'source', label: 'Where they came from', columns: 2, fields: ['source', 'source_detail', 'campaign_id', 'referred_by_org_id', 'referred_by_contact_id'] },
    { key: 'address', label: 'Address', columns: 2, fields: [...addressKeys(), 'county'] },
    { key: 'follow', label: 'Follow-up', columns: 2, fields: ['contact_attempts', 'last_contact_date', 'next_follow_up', 'lost_reason', 'converted_member_id', 'converted_referral_id', 'converted_on', 'tags'] },
  ],
  listColumns: ['number', 'first_name', 'last_name', 'status', 'rating', 'phone', 'source', 'interests', 'next_follow_up', 'owner_id', 'created_at'],
});

defineObject({
  key: 'opportunity', label: 'Opportunity', plural: 'Opportunities', group: 'crm', icon: 'fund', numberPrefix: 'OPP',
  description: 'Contracts, partnerships and grants the agency is pursuing.',
  nameField: 'name', stageField: 'stage', dateField: 'close_date',
  fields: [
    text('name', 'Opportunity name', { required: true, searchable: true }),
    ref('organization_id', 'Organization', 'organization'), ref('contact_id', 'Main contact', 'contact'),
    pick('type', 'Type', 'opportunity_type'), pick('stage', 'Stage', 'opportunity_stage', { required: true, default: 'identified' }),
    money('amount', 'Expected yearly value'), pct('probability', 'Chance of success', { min: 0, max: 100 }),
    num('expected_members', 'Expected members served'),
    date('close_date', 'Expected decision date'), date('start_date', 'Expected start'),
    ref('program_id', 'Program', 'program'), ref('campaign_id', 'Campaign', 'campaign'),
    text('next_step', 'Next step'), date('next_step_date', 'Next step due'),
    pick('lost_reason', 'Reason lost', 'lost_reason', { visibleWhen: { field: 'stage', in: ['lost'] } }),
    text('competitors', 'Other providers involved'),
    area('description', 'Description'), tags('tags', 'Tags'),
  ],
  sections: [
    { key: 'main', label: 'Opportunity', columns: 2, fields: ['number', 'name', 'organization_id', 'contact_id', 'type', 'stage', 'owner_id'] },
    { key: 'value', label: 'Value and timing', columns: 2, fields: ['amount', 'probability', 'expected_members', 'close_date', 'start_date', 'program_id', 'campaign_id'] },
    { key: 'next', label: 'Next step', columns: 2, fields: ['next_step', 'next_step_date', 'lost_reason', 'competitors'] },
    { key: 'notes', label: 'Details', columns: 1, fields: ['description', 'tags'] },
  ],
  listColumns: ['name', 'organization_id', 'type', 'stage', 'amount', 'probability', 'close_date', 'next_step', 'owner_id'],
});

defineObject({
  key: 'campaign', label: 'Campaign', plural: 'Campaigns', group: 'crm', icon: 'notification',
  description: 'Outreach events and communications, and the leads they bring in.',
  nameField: 'name', stageField: 'status', dateField: 'start_date',
  fields: [
    text('name', 'Campaign name', { required: true, searchable: true }),
    pick('type', 'Type', 'campaign_type'), pick('status', 'Status', 'campaign_status', { default: 'planned', required: true }),
    date('start_date', 'Starts'), date('end_date', 'Ends'),
    text('location', 'Location'), text('audience', 'Audience'),
    money('budget', 'Budget'), money('actual_cost', 'Actual cost'),
    num('expected_responses', 'Expected responses'),
    ref('program_id', 'Program', 'program'), ref('partner_org_id', 'Partner organization', 'organization'),
    area('description', 'Description'), area('outcome', 'What happened'),
  ],
  sections: [
    { key: 'main', label: 'Campaign', columns: 2, fields: ['name', 'type', 'status', 'start_date', 'end_date', 'location', 'audience', 'owner_id'] },
    { key: 'plan', label: 'Plan and results', columns: 2, fields: ['budget', 'actual_cost', 'expected_responses', 'program_id', 'partner_org_id'] },
    { key: 'notes', label: 'Details', columns: 1, fields: ['description', 'outcome'] },
  ],
  listColumns: ['name', 'type', 'status', 'start_date', 'end_date', 'budget', 'owner_id'],
  related: [{ object: 'lead', field: 'campaign_id' }, { object: 'opportunity', field: 'campaign_id' }],
});
void user;
