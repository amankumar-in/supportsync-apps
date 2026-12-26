import type { ReactNode } from 'react';
import { Icon, type IconName } from '../ui/Icon';
import type { ObjectDef } from '../lib/types';
import { w } from '../lib/own-words';
import { moduleNav, moduleRoutes } from '../modules/registry';

/** Record-type groups. Used by Admin (record types, roles) to sort record types; the menu itself is AREAS below. */
export const GROUPS: Array<{ key: string; label: string; icon: ReactNode }> = [
  { key: 'work', label: 'My work', icon: <Icon name="tasks" /> },
  { key: 'crm', label: 'Relationships', icon: <Icon name="partners" /> },
  { key: 'care', label: 'Members and care', icon: <Icon name="members" /> },
  { key: 'foster', label: 'Foster care', icon: <Icon name="home" /> },
  { key: 'scheduling', label: 'Scheduling', icon: <Icon name="calendar" /> },
  { key: 'clinical', label: 'Clinical', icon: <Icon name="clinical" /> },
  { key: 'messaging', label: 'Messages', icon: <Icon name="chat" /> },
  { key: 'documents', label: 'Documents', icon: <Icon name="documents" /> },
  { key: 'billing', label: 'Billing', icon: <Icon name="billing" /> },
  { key: 'exchange', label: 'Health plan files', icon: <Icon name="swap" /> },
  { key: 'compliance', label: 'Compliance', icon: <Icon name="shield" /> },
  { key: 'workforce', label: 'Staff', icon: <Icon name="staff" /> },
  { key: 'reports', label: 'Reports', icon: <Icon name="reports" /> },
  { key: 'setup', label: 'Setup', icon: <Icon name="settings" /> },
];

/** One screen inside an area. `object` makes it the record type's list (its own screen when it has one) and checks view permission. */
interface PageDef { label: string; /** The same records as the list of this record type, which shows a switch to it: no entry of its own for who opens that list. */ within?: string; /** The path of another page of the area whose head shows a switch to this one (`PageSwitch`): no entry of its own for who opens that page. */ under?: string; /** What the menu calls the entry when it leads other pages (`under`); the switch keeps each page's own label. */ entry?: string; /** The page the area's own name opens, so it is not repeated under it. */ own?: true; /** Used less than daily: under More in the menu. */ more?: true; path?: string; object?: string; permission?: string | readonly string[]; also?: string[]; keywords?: string }
interface AreaDef { key: string; label: string; icon: IconName; pages: PageDef[] }
interface AdminGroupDef { key: string; label: string; icon: IconName; description: string; pages: PageDef[] }

/** Who works with compliance. Everybody else reports a concern from their own menu and reads the policies under Documents. */
const COMPLIANCE = ['compliance.manage', 'grievance.view', 'incident_report.view', 'privacy_incident.view', 'records_request.view', 'safety.lift_hold', 'phi.break_glass', 'privacy.grant_sensitive'];
const PROGRAM = ['compliance.manage', 'compliance.legal_hold', 'privacy.access_review', 'privacy.grant_sensitive'];

/** The main menu: twelve areas for daily work. The open area shows its daily pages under it, the rest under More. */
const AREAS: AreaDef[] = [
  { key: 'home', label: 'Home', icon: 'home', pages: [{ label: 'Home', path: '/', own: true }] },
  { key: 'inbox', label: 'Inbox', icon: 'inbox', pages: [
    { label: 'Messages', path: '/inbox' }, { label: 'Staff chat', path: '/chat', permission: 'feature.chat' }, { label: 'Notifications', path: '/notifications' }, { label: 'Broadcasts', path: '/messages/broadcasts', more: true }, { label: 'Messaging metrics', path: '/messages/figures', permission: 'messaging.members', keywords: 'response time opt-out STOP blocked texts report', more: true },
  ] },
  { key: 'tasks', label: 'Tasks', icon: 'tasks', pages: [{ label: 'Tasks', path: '/tasks', object: 'task', own: true }, { label: 'Approvals', path: '/approvals', under: '/tasks', keywords: 'approve reject requests waiting for me asked by me' }, { label: 'My billing fixes', path: '/billing/fixes', under: '/tasks', keywords: 'to fix my services billed held charge note not signed' }] },
  { key: 'calendar', label: 'Calendar', icon: 'calendar', pages: [
    { label: 'Calendar', path: '/calendar', permission: 'calendar_event.view', own: true }, { label: 'Day sheet', path: '/calendar/day-sheet', under: '/calendar' }, { label: 'Reminders', path: '/calendar/reminders', keywords: 'appointment reminders text email confirm', more: true, under: '/calendar/day-sheet' }, { label: 'Day route', path: '/calendar/route', keywords: 'drive time directions home visits map', more: true, under: '/calendar' }, { label: 'Room board', path: '/calendar/room-board', keywords: 'where members are locator rooms waiting area', more: true, under: '/calendar' }, { label: 'Video and phone visits', path: '/visits', permission: 'calendar_event.view', keywords: 'video visits telehealth phone session history waiting room', more: true }, { label: 'Dictations', path: '/dictations', permission: 'note.create', keywords: 'dictate voice note sound file', more: true, under: '/visits' }, { label: 'Waitlist', entry: 'To schedule', path: '/calendar/waitlist', keywords: 'waiting list recall to schedule' },
    { label: 'Recall list', path: '/calendar/recalls', permission: 'recall.view', keywords: 'follow-up call back due members', more: true, under: '/calendar/waitlist' }, { label: 'Booking pages', path: '/calendar/booking-pages' }, { label: 'Working hours and time off', path: '/calendar/availability', more: true },
  ] },
  { key: 'members', label: 'Members', icon: 'members', pages: [{ label: 'Members', object: 'member', own: true }, { label: 'Episodes', object: 'episode', within: 'member' }, { label: 'Duplicates', path: '/duplicates', permission: 'member.edit', keywords: 'merge same person records', more: true }, { label: 'Authorizations', path: '/authorizations', object: 'authorization', keywords: 'prior auth renewal units expired outside authorization' }, { label: 'Health plan files', path: '/exchange', object: 'exchange_file', keywords: 'MIF member information file RTF return transmission file plan data file assignment roster outreach tracker authorization status file ASF capacity provider report upload receive send SFTP CenCal monthly file' }, { label: 'Foster care', path: '/foster-care', permission: 'feature.foster_care', keywords: 'resource family homes placements matching licensing', more: true }, { label: 'Groups', path: '/member-groups', permission: 'member.view', keywords: 'member groups cohorts lists saved list audience', more: true }, { label: 'Member to-dos', path: '/member-todos', permission: 'member.view', keywords: 'website review queue verify answers call requested overdue', more: true }, { label: 'Disclosure log', path: '/compliance/disclosures', permission: 'disclosure.view', keywords: 'releases ROI 42 CFR part 2 accounting of disclosures refused sharing', more: true, under: '/compliance' }, { label: 'Compliance', path: '/compliance', permission: COMPLIANCE, keywords: 'grievances appeals incidents privacy breach records requests', more: true }, { label: 'Compliance program', path: '/compliance/program', permission: PROGRAM, keywords: 'calendar policies duties corrective action plans chart audits checklists access reviews legal holds retention schedule', more: true, under: '/compliance' }] },
  { key: 'referrals', label: 'Referrals', icon: 'referrals', pages: [
    { label: 'Incoming', path: '/referrals', object: 'referral' }, { label: 'Outgoing', path: '/referrals-out', object: 'referral_out' }, { label: 'Resource directory', path: '/directory', object: 'resource', keywords: 'community programs findhelp 211 food housing resources map near ZIP' }, { label: 'County referrals', path: '/county-referrals', object: 'county_authorization', keywords: 'county parenting classes counseling authorized units domestic violence group' }, { label: 'Leads', object: 'lead' }, { label: 'Web-to-lead forms', path: '/crm/lead-forms', keywords: 'lead capture website forms', more: true },
  ] },
  { key: 'clinical', label: 'Clinical', icon: 'clinical', pages: [
    { label: 'Notes', path: '/notes', object: 'note' }, { label: 'Group sessions', path: '/notes/groups', object: 'group_session', more: true, under: '/notes' }, { label: 'Assessments', path: '/forms' }, { label: 'Form responses', path: '/forms/responses', more: true, under: '/forms' }, { label: 'Care plans', object: 'care_plan' },
    { label: 'Transitions of care', path: '/clinical/hospital-follow-ups', more: true }, { label: 'Supervision', path: '/supervision', keywords: 'review queue co-sign caseload hours log BBS licensure supervisor of record supervisees trainee approve substitute' },
    { label: 'Consents', object: 'consent', more: true }, { label: 'Medications', path: '/medications', permission: 'feature.medications', keywords: 'MAR eMAR medication pass administration doses controlled count' }, { label: 'Prescriptions', path: '/prescriptions', permission: 'feature.prescribing', keywords: 'e-prescribing eRx EPCS pharmacy renewal refill controlled substance' }, { label: 'Orders and results', path: '/orders', permission: 'clinical_order.view', keywords: 'lab imaging DME equipment results requisition', more: true }, { label: 'Immunization registry', path: '/clinical/immunization-registry', permission: 'immunization.view', keywords: 'CAIR CAIR2 vaccines state registry HL7 VXU reporting', more: true }, { label: 'Outside records', path: '/clinical/outside-records', object: 'outside_record', keywords: 'C-CDA CCD FHIR HL7 import hospital health summary care everywhere reconcile', more: true },
  ] },
  { key: 'billing', label: 'Billing', icon: 'billing', pages: [
    { label: 'Billing home', path: '/billing', own: true }, { label: 'Charges', path: '/billing/charges', keywords: 'service lines superbill encounter units held' }, { label: 'Claims', path: '/billing/claims', keywords: '837 837P CMS-1500 UB-04 invoice submit claim status 276 277' }, { label: 'Batches', path: '/billing/batches', more: true, under: '/billing/claims' }, { label: 'Payer files', path: '/billing/files', keywords: 'EDI 837 999 277 835 271 TA1 download', more: true, under: '/billing/claims' },
    { label: 'Remittances', path: '/billing/remittances', entry: 'Payments', keywords: 'ERA EOB 835 payments' }, { label: 'Denials and follow-up', path: '/billing/follow-up', keywords: 'denial rejection appeal underpayment no response work queue AR accounts receivable CARC RARC' }, { label: 'Member accounts', path: '/billing/member-accounts', permission: 'feature.member_billing', more: true }, { label: 'Eligibility', path: '/eligibility', keywords: '270 271 coverage check verify Medi-Cal aid code share of cost batch roster', more: true }, { label: 'Open balances', path: '/billing/balances', keywords: 'write-off refund approve small balance', more: true, under: '/billing' }, { label: 'Posted payments', path: '/billing/posted', keywords: 'ledger payment history search', more: true, under: '/billing/remittances' }, { label: 'Payment batches', path: '/billing/payment-batches', keywords: 'checks deposit slip', more: true, under: '/billing/remittances' }, { label: 'Unapplied money', path: '/billing/unapplied', keywords: 'credit refund payer advance', more: true, under: '/billing/remittances' }, { label: 'Bank deposits', path: '/billing/deposits', keywords: 'bank statement reconcile', more: true, under: '/billing/remittances' }, { label: 'Posting rules', path: '/billing/posting-rules', keywords: 'reason code CARC automatic posting', more: true }, { label: 'Overpayments', path: '/billing/overpayments', object: 'overpayment_case', keywords: 'return payer recoup', more: true, under: '/billing/remittances' }, { label: 'Payers', object: 'payer', more: true }, { label: 'Service codes', object: 'service_code', more: true }, { label: 'Grants', path: '/funding', permission: 'grant.view', keywords: 'funding awards deliverables budgets duplicate funding', more: true },
    { label: 'Billing reports', path: '/billing/reports', more: true }, { label: 'Program overlaps', path: '/billing/program-overlaps', permission: 'service_line.view', keywords: 'same time two programs double billing concurrent services', more: true, under: '/billing/charges' }, { label: 'Month close', path: '/billing/month-close', permission: 'reports.view', keywords: 'close period lock month end accounting export', more: true, under: '/billing' },
  ] },
  { key: 'documents', label: 'Documents', icon: 'documents', pages: [{ label: 'Documents', object: 'document', own: true }, { label: 'Signature requests', object: 'signature_request' }, { label: 'Sent documents', object: 'document_send' }, { label: 'Prior system records', path: '/documents/prior-system', permission: 'legacy_record.view', keywords: 'legacy old system archive migrated notes documents', more: true }, { label: 'Policies', object: 'policy', keywords: 'agency policies procedures acknowledge handbook', more: true }, { label: 'Guidance', path: '/documents/guidance', keywords: 'rules policy DHCS CenCal APL law guide deadline library' }] },
  { key: 'reports', label: 'Reports', icon: 'reports', pages: [
    { label: 'Reports', path: '/reports', also: ['/dashboards'], own: true }, { label: 'Required reports', path: '/reports/required', keywords: 'due plan state deadline submit' }, { label: 'ECM provider summary', path: '/reports/ecm-summary', more: true }, { label: 'Booked and available time', path: '/reports/booked-time', permission: 'calendar_event.view', keywords: 'utilization capacity staff hours open time schedule productivity', more: true }, { label: 'Quality measures', path: '/reports/quality', permission: 'reports.view&member.view', keywords: 'eCQM HEDIS care gaps depression screening blood pressure diabetes tobacco BMI', more: true }, { label: 'Scheduled reports', path: '/reports/schedules' }, { label: 'Metric definitions', path: '/reports/metrics', permission: 'reports.view', keywords: 'KPI measures how it is counted numerator denominator', more: true },
  ] },
  { key: 'staff', label: 'Staff', icon: 'staff', pages: [
    { label: 'Overview', path: '/workforce', keywords: 'workforce people HR staff', own: true }, { label: 'Directory', path: '/workforce/staff', keywords: 'employees people org chart staff profiles users accounts invite add user deactivate password reset access' },
    { label: 'Credentials', path: '/workforce/credentials', permission: ['credentialing.manage', 'credentialing.read', 'workforce.manage'], keywords: 'licenses certifications expiration exclusion OIG LEIE SAM payer enrollment CAQH credentialing' },
    { label: 'Training', path: '/workforce/training', keywords: 'courses requirements transcript completions compliance Relias' },
    { label: 'Time', path: '/workforce/time', permission: 'staff_time.view', keywords: 'time clock time card timesheet clock in clock out attendance overtime meal period payroll staff time funding source hours' },
    { label: 'Expenses', path: '/workforce/expenses', permission: 'feature.expenses', keywords: 'mileage expense receipt reimbursement miles parking', more: true, under: '/workforce/time' },
    { label: 'Time off', path: '/workforce/time-off', keywords: 'vacation sick leave PTO requests calendar out of office', more: true },
    { label: 'Contracts', path: '/o/agency_contract', permission: 'contracts.manage', keywords: 'agency contracts renewal notice deliverables duties reports', more: true },
    { label: 'Onboarding', path: '/workforce/onboarding', permission: 'workforce.manage', keywords: 'offboarding checklist new hire departure templates', more: true },
    { label: 'Productivity', path: '/workforce/productivity', keywords: 'targets notes signed outreach appointments caseload manager', more: true },
  ] },
  { key: 'partners', label: 'Partners', icon: 'partners', pages: [
    { label: 'Organizations', object: 'organization' }, { label: 'Contacts', object: 'contact' }, { label: 'Opportunities', object: 'opportunity' }, { label: 'Activities', path: '/crm/activities', permission: 'lead.view', more: true }, { label: 'Requests', object: 'crm_request', more: true }, { label: 'Gifts', object: 'crm_gift', more: true }, { label: 'Outreach campaigns', object: 'campaign', more: true },
  ] },
];

/** Admin: the organization's configuration, for administrators only, with its own menu (like Salesforce Setup or Google Admin). */
const ADMIN: AdminGroupDef[] = [
  { key: 'organization', label: 'Organization', icon: 'office', description: 'Agency profile, programs, sites, teams, roles', pages: [
    { label: 'Agency profile', path: '/setup/agency', keywords: 'NPI tax ID EIN address logo branding name time zone' }, { label: 'Starter packages', path: '/setup/packages', permission: 'setup.customize', keywords: 'ECM Community Supports CRM referral template install update pack library' }, { label: 'Features', path: '/setup/features', permission: 'setup.customize', keywords: 'turn on off switch program site enable disable availability' }, { label: 'Agency defaults', path: '/setup/defaults', permission: 'setup.agency', keywords: 'default format week numbering late cancellation reminder statement' }, { label: 'Package', path: '/setup/package', permission: 'setup.agency', keywords: 'modules plan subscription included ended' }, { label: 'Programs', object: 'program', keywords: 'ECM Community Supports service lines queues' }, { label: 'Sites', object: 'site', keywords: 'locations offices addresses' }, { label: 'Teams', path: '/setup/teams', keywords: 'teams team lead groups' }, { label: 'Roles and permissions', path: '/setup/roles', keywords: 'access security profiles permission sets RBAC' },
    { label: 'Assistant', path: '/admin/assistant', permission: 'setup.agency', keywords: 'AI assistant chat DeepSeek limit activity off' }, { label: 'Member website', path: '/admin/member-app', permission: 'setup.agency', keywords: 'portal member app settings invitations response time refill' }, { label: 'Getting started', path: '/getting-started', permission: 'setup.agency', keywords: 'onboarding plan questionnaire implementation' }, { label: 'Foster care settings', path: '/admin/foster-care', keywords: 'foster family agency license resource family requirements rates' }, { label: 'Health plans and go-live', path: '/readiness', permission: 'setup.agency', keywords: 'readiness contract portal users checklist approval lawyer consent notice' },
  ] },
  { key: 'scheduling', label: 'Scheduling', icon: 'calendar', description: 'Scheduling rules, appointment types, rooms, holidays, calendars', pages: [
    { label: 'Scheduling rules', path: '/admin/scheduling', keywords: 'reminders cancellation policy booking rules no-show late cancel' }, { label: 'Video visits', path: '/admin/video-visits', keywords: 'telehealth video waiting room consent join link guests screen share' }, { label: 'Appointment types', object: 'appointment_type', keywords: 'visit types services durations' }, { label: 'Rooms and resources', object: 'schedule_resource', keywords: 'equipment vehicles locations' }, { label: 'Holidays', object: 'agency_holiday', keywords: 'closures days off federal holidays' }, { label: 'Calendars', path: '/o/calendar', object: 'calendar', keywords: 'shared calendars team calendars' },
  ] },
  { key: 'clinical', label: 'Clinical', icon: 'clinical', description: 'Form and note templates, goal and action library', pages: [
    { label: 'Referral setup', path: '/admin/referrals', permission: 'resources.manage', keywords: 'needs need categories screening answers secure link partner networks directory verify' }, { label: 'Forms and note templates', path: '/setup/forms', keywords: 'assessment builder progress notes questionnaires screening' }, { label: 'Health record', path: '/setup/health-record', permission: 'setup.customize', keywords: 'vital signs normal ranges patient education material handouts chart sections program' }, { label: 'Review and trainees', path: '/setup/review', permission: 'setup.customize', keywords: 'reviewer approval checklist supervisor trainee intern co-signature confirm not confirmed settings source' }, { label: 'Screening and assessment', path: '/setup/screening', permission: 'setup.customize', keywords: 'crisis protocol risk level reassessment templates destination contacts transition of care' }, { label: 'Medications and orders', path: '/admin/medications', permission: 'setup.agency', keywords: 'MAR eMAR medication administration order sets lab tests monitoring' }, { label: 'Prescribing', path: '/admin/prescribing', permission: 'setup.agency', keywords: 'e-prescribing EPCS vendor contract business associate agreement monitoring database prescriptions' }, { label: 'Care plan library', path: '/care-plans/library', object: 'care_plan_template', keywords: 'care plan templates interventions goals actions' },
  ] },
  { key: 'tasks', label: 'Tasks', icon: 'tasks', description: 'Task settings, team queues, task templates', pages: [
    { label: 'Tasks', path: '/admin/todo', keywords: 'task settings statuses categories colors subjects member required to-do configuration team queues pool intake queue members task templates checklist due' },
  ] },
  { key: 'crm', label: 'CRM', icon: 'partners', description: 'Response times, web-to-lead forms, assignment', pages: [
    { label: 'CRM settings', path: '/admin/crm', keywords: 'lead response time overdue BAA MOU reminder retention closed leads distribution round robin' }, { label: 'Pipelines', path: '/admin/crm/pipelines', keywords: 'stage stages opportunity lead status probability forecast required fields guidance forward only' }, { label: 'Lead conversion', path: '/admin/crm/conversion', keywords: 'convert lead field mapping custom fields member contact' }, { label: 'Web-to-lead forms', path: '/crm/lead-forms', keywords: 'website form embed popup inquiry' },
  ] },
  { key: 'billing', label: 'Billing', icon: 'billing', description: 'Billing setup, payer contracts', pages: [
    { label: 'Billing setup', path: '/billing/setup', keywords: 'claim scrubber clearinghouse billing rules EDI 837 submitter' }, { label: 'Payer contracts', object: 'payer_contract', keywords: 'rates fee schedule contracts reimbursement' },
  ] },
  { key: 'documents', label: 'Documents', icon: 'documents', description: 'Document templates, consent forms, required documents', pages: [{ label: 'Document settings', path: '/admin/documents', permission: 'setup.customize', keywords: 'storage quota sharing links trash retention file types categories folders tags outside sharing' }, { label: 'Document templates', object: 'document_template', keywords: 'letters forms consent templates' }, { label: 'Consent forms', path: '/admin/consent-forms', permission: 'consent.view', keywords: 'consent wording Spanish translation approval telehealth ASCMI electronic records' }, { label: 'Required documents', object: 'document_requirement', keywords: 'checklist compliance documents' }] },
  { key: 'communication', label: 'Communication', icon: 'chat', description: 'Message templates, texting and email', pages: [{ label: 'Message templates', path: '/messages/templates', keywords: 'SMS text email templates' }, { label: 'Texting and email', path: '/setup/messaging', keywords: 'SMS and email providers texting SMTP sender office hours team inbox assignment opt-out phone numbers email provider' }] },
  { key: 'automation', label: 'Automation', icon: 'automation', description: 'Workflows, automation rules, approval processes', pages: [
    { label: 'Workflows', path: '/setup/workflows', keywords: 'processes pathways steps lifecycle' }, { label: 'Automation rules', path: '/setup/automation', permission: 'automation.build', keywords: 'rules triggers actions webhook destinations button run history ready-made' }, { label: 'Approval processes', path: '/setup/approvals', keywords: 'co-sign sign-off supervisor approval' },
  ] },
  { key: 'data', label: 'Data', icon: 'data', description: 'Object manager, picklists, health plan file setup', pages: [
    { label: 'Integrations', path: '/admin/integrations', permission: 'setup.integrations', keywords: 'connections connectors health status API clearinghouse webhook error test sync Stedi Availity' }, { label: 'API', path: '/admin/api', permission: 'setup.integrations', keywords: 'API keys tokens secret webhooks events developer reference OpenAPI REST usage limits data warehouse explorer' }, { label: 'Prior system migration', path: '/migrations', permission: 'setup.agency', keywords: 'migrate move old system legacy export cutover parallel run', more: true }, { label: 'Languages', path: '/setup/languages', keywords: 'translation Spanish labels values' }, { label: 'Deleted records', path: '/admin/deleted-records', permission: 'data.restore', keywords: 'recycle bin trash restore undelete recover' }, { label: 'Imports', path: '/imports', permission: 'data.import', keywords: 'import CSV Excel spreadsheet upload undo history mapping' }, { label: 'Names', path: '/setup/names', permission: 'setup.customize', keywords: 'rename terminology vocabulary labels client patient participant case manager words' }, { label: 'Object manager', path: '/setup/objects', keywords: 'record types objects custom fields page layouts' }, { label: 'Picklists', path: '/setup/lists', keywords: 'dropdown lists values options' }, { label: 'Health plan file setup', path: '/exchange?tab=setup', object: 'exchange_profile', keywords: 'MIF 834 member file return file RTF exchange layouts CenCal' }, { label: 'Health record connections', path: '/admin/health-records', permission: 'setup.integrations', keywords: 'FHIR API connected apps SMART HL7 interoperability health information exchange client secret' },
  ] },
  { key: 'staff', label: 'Staff', icon: 'staff', description: 'Credential rules, training, supervision and time off settings', pages: [
    { label: 'Staff settings', path: '/workforce/settings', keywords: 'credential rules reminders exclusion checks training gate supervision hours time off approval confirm' },
    { label: 'Funding sources and cost codes', path: '/funding/sources', permission: 'funding.manage', keywords: 'funding source cost code GL code program code default allocation' },
    { label: 'Time card settings', path: '/admin/time-cards', permission: 'time.manage', keywords: 'time clock pay period overtime rule meal period payroll codes mileage rate waiver exempt' },
  ] },
  { key: 'security', label: 'Security and compliance', icon: 'shield', description: 'Security, audit log, disclosure log', pages: [
    { label: 'Security', path: '/admin/security', keywords: 'two-step verification MFA 2FA password policy session timeout sign-in history sign out' }, { label: 'Protected rules', path: '/setup/protected-rules', keywords: 'guardrails cannot change law limits HIPAA Part 2 source' }, { label: 'Support access', path: '/admin/support-access', permission: 'setup.users', keywords: 'SupportSync support vendor access approve ticket operator lockbox' }, { label: 'Compliance settings', path: '/admin/compliance', permission: 'compliance.manage', keywords: 'privacy officer grievance deadlines records request fees breach incident types mandated reports health plan requirements' }, { label: 'Data export', path: '/admin/data-export', permission: 'data.export', keywords: 'backup export all records download CSV FHIR bulk leave' }, { label: 'Setup history', path: '/setup/history', permission: 'setup.customize', keywords: 'configuration changes versions restore undo who changed setup audit trail' }, { label: 'Audit log', path: '/setup/audit', permission: 'audit.view', keywords: 'audit trail logs history HIPAA access log' },
  ] },
];

/** Settings: each person's own preferences, for every role. */
export const SETTINGS_SECTIONS: Array<{ key: string; label: string; icon: IconName }> = [
  { key: 'profile', label: 'Profile', icon: 'person' },
  { key: 'security', label: 'Password and security', icon: 'lock' },
  { key: 'notifications', label: 'Notifications', icon: 'bell' },
  { key: 'calendar', label: 'Calendar', icon: 'calendar' },
  { key: 'signature', label: 'Signature', icon: 'signature' },
  { key: 'phrases', label: 'Text phrases', icon: 'note' },
  { key: 'spelling', label: 'Spelling', icon: 'check' },
  { key: 'region', label: 'Language and region', icon: 'globe' },
  { key: 'appearance', label: 'Appearance', icon: 'appearance' },
  { key: 'accounts', label: 'Connected accounts', icon: 'plugs' },
];

/** An outside auditor reads and does nothing else, so the settings for calendars, messages and writing are not theirs: the server refuses them. */
export const settingsFor = (meta: { auditor?: boolean }) => SETTINGS_SECTIONS.filter((s) => !meta.auditor || ['profile', 'security', 'spelling', 'region', 'appearance'].includes(s.key));

export interface NavPage { key: string; label: string; path: string; keywords?: string; own?: true; more?: true; /** Stands inside another page of the menu (a switch leads there): search, favorites and the open area know it, the menu does not list it. */ inside?: true }
export interface NavArea { key: string; label: string; icon: IconName; path: string; pages: NavPage[]; prefixes: string[] }
export interface AdminGroup { key: string; label: string; icon: IconName; description: string; pages: NavPage[]; prefixes: string[] }

const norm = (p: string) => (p.startsWith('/') ? p : `/${p}`);
const routed = (path: string) => moduleRoutes().some((r) => { const rp = norm(r.path); return rp === path || (rp.endsWith('/*') && (path === rp.slice(0, -2) || path.startsWith(rp.slice(0, -1)))); });

/** Resolves a page to a path the person may open, or null. */
/** Pages about the whole agency: an outside auditor, who reads approved programs and dates, has none of them. */
const AGENCY_PAGES = /^\/(chat|exchange|billing\/files|funding|workforce(?!\/credentials))(\/|$)/;

function resolve(page: PageDef, objects: ObjectDef[], can: (permission: string) => boolean, off: string[] = []): NavPage | null {
  const about = page.object ?? (typeof page.permission === 'string' && page.permission.endsWith('.view') ? page.permission.slice(0, -5) : ''); if (off.includes(about) || (page.path && off.includes(page.path))) return null;
  const def = page.object ? objects.find((o) => o.key === page.object) : undefined;
  if (page.object && !def) return null;
  if (def && !can(`${def.key}.view`)) return null;
  if (page.permission && ![page.permission].flat().some((p) => can(p))) return null;
  let path = page.path;
  if (path && path !== '/' && !path.startsWith('/o/') && !routed(path.split('?')[0]!)) path = undefined;
  if (!path && def) path = def.route && routed(def.route.split('?')[0]!) ? def.route : `/o/${def.key}`;
  if (!path) return null;
  if (AGENCY_PAGES.test(path) && !can('feature.agency_pages')) return null;
  const registered = moduleNav().find((n) => n.path === path);
  if (registered?.permission && !can(registered.permission)) return null;
  return { key: path, label: w(page.label), path, keywords: page.keywords, own: page.own, more: page.more };
}

const prefixesOf = (pages: NavPage[], defs: PageDef[], objects: ObjectDef[]) => [
  ...pages.filter((p) => !p.path.includes('?')).map((p) => p.path),
  ...defs.flatMap((d) => d.also ?? []),
  ...defs.filter((d) => d.object).map((d) => `/o/${d.object}`),
  ...defs.filter((d) => !d.path?.includes('?')).map((d) => objects.find((o) => o.key === d.object)?.route).filter((r): r is string => Boolean(r)),
];

/** SupportSync's own sales workspace has business contacts and no members, so its menu is the sales one. */
const SALES_AREAS: AreaDef[] = [
  ...AREAS.filter((a) => ['home', 'inbox', 'tasks'].includes(a.key)),
  { key: 'sales', label: 'Sales', icon: 'partners', pages: [
    { label: 'Opportunities', object: 'opportunity' }, { label: 'Forecast', path: '/crm/forecast', permission: 'opportunity.view' }, { label: 'Leads', object: 'lead' }, { label: 'Organizations', object: 'organization' }, { label: 'Contacts', object: 'contact' }, { label: 'Activities', path: '/crm/activities', permission: 'lead.view', more: true }, { label: 'Requests', object: 'crm_request', more: true }, { label: 'Outreach campaigns', object: 'campaign', more: true }, { label: 'Web-to-lead forms', path: '/crm/lead-forms', more: true },
  ] },
  { key: 'calendar', label: 'Calendar', icon: 'calendar', pages: [{ label: 'Calendar', path: '/calendar', permission: 'calendar_event.view', own: true }, { label: 'Booking pages', path: '/calendar/booking-pages' }, { label: 'Working hours and time off', path: '/calendar/availability' }] },
  ...AREAS.filter((a) => ['documents', 'reports'].includes(a.key)),
];

/** The permission a page of the menu names, for the words of a closed page. */
export const permissionOfPage = (pathname: string): PageDef['permission'] => [...AREAS, ...SALES_AREAS, ...ADMIN].flatMap((a) => a.pages).find((p) => p.path?.split('?')[0] === pathname)?.permission;

/** The pages that share one entry of the menu with this one: the entry's own page first, then those `under` it, each only when the person may open it. */
export function switchOf(pathname: string, objects: ObjectDef[], can: (permission: string) => boolean): NavPage[] {
  for (const area of AREAS) {
    const here = area.pages.find((p) => p.path === pathname); if (!here) continue;
    const top = here.under ?? here.path!;
    return [...area.pages.filter((p) => p.path === top), ...area.pages.filter((p) => p.under === top)].map((p) => resolve(p, objects, can)).filter((p): p is NavPage => p !== null);
  }
  return [];
}

/** What the menu lists: a page that stands inside another one is left to the search. */
export const listed = <A extends { pages: NavPage[] }>(areas: A[]): A[] => areas.map((a) => ({ ...a, pages: a.pages.filter((p) => !p.inside) }));

export function buildAreas(objects: ObjectDef[], can: (permission: string) => boolean, company = false, off: string[] = []): NavArea[] {
  // Without messaging in the package there is no Inbox: notifications stay under the bell.
  return (company ? SALES_AREAS : AREAS).filter((area) => area.key !== 'inbox' || can('module.messaging')).map((area) => {
    const lead = (path: string) => { const l = area.pages.find((x) => x.path === path); return Boolean(l && resolve(l, objects, can, off)); };
    const leads = (p: PageDef) => Boolean(p.entry && area.pages.some((x) => x.under === p.path && resolve(x, objects, can, off)));
    const pages = area.pages.map((p) => { const page = resolve(p, objects, can, off); return page && ((p.within && can(`${p.within}.view`)) || (p.under && lead(p.under))) ? { ...page, inside: true as const } : page && leads(p) ? { ...page, label: w(p.entry!) } : page; }).filter((p): p is NavPage => p !== null);
    // Whoever opens no members (the administrator of a real agency) is offered no “Members”: what stays of the area is named after what it opens (R-057).
    const label = area.key === 'members' && !can('member.view') ? (pages.find((p) => p.path === '/compliance')?.label ?? pages[0]?.label ?? area.label) : area.label;
    return { key: area.key, label: w(label), icon: area.icon, path: pages[0]?.path ?? '/', pages, prefixes: prefixesOf(pages, area.pages, objects) };
  }).filter((a) => a.pages.length > 0);
}

export function buildAdmin(objects: ObjectDef[], can: (permission: string) => boolean, off: string[] = []): AdminGroup[] {
  if (!isAdmin(can)) return [];
  // Who does not configure the agency gets the pages that name a permission this person holds, and nothing else.
  const all = configures(can);
  return ADMIN.map((g) => {
    const pages = g.pages.filter((p) => all || (p.permission && [p.permission].flat().some((x) => can(x)))).map((p) => resolve(p, objects, can, off)).filter((p): p is NavPage => p !== null);
    return { key: g.key, label: g.label, icon: g.icon, description: g.description, pages, prefixes: prefixesOf(pages, g.pages, objects) };
  }).filter((g) => g.pages.length > 0);
}

/** Whoever does not manage staff presses Staff to find a colleague: the area opens the Directory, and the overview of their own counts stays under More. */
function findColleagues(areas: NavArea[], can: (permission: string) => boolean): NavArea[] {
  if (can('workforce.manage')) return areas;
  return areas.map((area) => {
    const directory = area.key === 'staff' ? area.pages.find((p) => p.path === '/workforce/staff') : undefined;
    if (!directory) return area;
    const pages = [{ ...directory, own: true as const }, ...area.pages.filter((p) => p !== directory).map((p) => (p.path === '/workforce' ? { ...p, own: undefined, more: true as const } : p))];
    return { ...area, path: directory.path, pages };
  });
}

/** The Billing area follows the work: whoever sees no charges, claims or payments finds only the grants there, under that name, if they keep them, and otherwise no such area (a list of payers alone is no work of theirs). */
export function followWork(areas: NavArea[], can: (permission: string) => boolean): NavArea[] {
  const staffed = findColleagues(areas, can);
  if (['service_line.view', 'claim.view', 'remittance.view'].some((p) => can(p))) return staffed;
  return staffed.flatMap((area) => {
    if (area.key !== 'billing') return area;
    // Grants are read by everybody; the area is offered to who keeps or decides them.
    const keeps = ['grants.manage', 'grants.budget', 'grants.flag_review', 'funding.manage', 'contracts.manage'].some((p) => can(p));
    const pages = area.pages.filter((p) => keeps && p.path === '/funding').map((p) => ({ ...p, own: true as const, more: undefined }));
    return pages.length ? { ...area, label: w('Grants'), path: '/funding', pages } : [];
  });
}

/** Admin is for people who configure the agency. */
/** The icons in the top bar: where most people go many times a day, also while the menu is narrow. Only what the menu of this person has (PLAT-119). */
export const shortcuts = (areas: NavArea[]) => ['inbox', 'tasks', 'calendar'].flatMap((key) => areas.find((a) => a.key === key) ?? []);
/** The four areas in the bar of a phone follow the person's work: billing for who posts payments, referrals for who has no caseload; everybody else the calendar and members. */
export function phoneAreas(areas: NavArea[], can: (permission: string) => boolean): NavArea[] {
  const order = can('billing.post') && !can('note.create') ? ['home', 'tasks', 'billing', 'members', 'inbox'] : !can('member.view') ? ['home', 'tasks', 'calendar', 'partners', 'referrals', 'inbox'] : ['home', 'tasks', 'calendar', 'members', 'inbox'];
  return order.flatMap((key) => areas.find((a) => a.key === key) ?? []).slice(0, 4);
}
const configures = (can: (permission: string) => boolean) => ['setup.customize', 'setup.agency', 'setup.users', 'setup.roles'].some((p) => can(p));
/** The Privacy Officer opens Admin too, with only the pages about privacy (PLAT-248). */
export const isAdmin = (can: (permission: string) => boolean) => configures(can) || can('compliance.manage');
export const seesSetup = configures;

const matches = (pathname: string, prefix: string) => (prefix === '/' ? pathname === '/' : pathname === prefix || pathname.startsWith(`${prefix}/`));

/** The longest prefix wins, so /calendar/waitlist belongs to the Waitlist tab, not Calendar. */
export function locate(pathname: string, areas: NavArea[], admin: AdminGroup[], adminAllowed = true): { kind: 'app' | 'admin' | 'settings'; area?: NavArea; group?: AdminGroup; page?: NavPage } {
  if (pathname === '/settings' || pathname.startsWith('/settings/') || pathname === '/account') return { kind: 'settings' };
  if (pathname === '/admin') return { kind: adminAllowed ? 'admin' : 'app' };
  let best: { len: number; kind: 'app' | 'admin'; area?: NavArea; group?: AdminGroup } | null = null;
  for (const g of admin) for (const p of g.prefixes) if (matches(pathname, p) && (!best || p.length > best.len)) best = { len: p.length, kind: 'admin', group: g };
  for (const a of areas) for (const p of a.prefixes) if (matches(pathname, p) && (!best || p.length > best.len)) best = { len: p.length, kind: 'app', area: a };
  if (!best) return { kind: 'app' };
  const pages = best.area?.pages ?? best.group?.pages ?? [];
  const page = [...pages].sort((x, y) => y.path.length - x.path.length).find((p) => matches(pathname, p.path));
  return { kind: best.kind, area: best.area, group: best.group, page };
}
