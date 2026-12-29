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
interface PageDef { label: string; /** Not shown to whoever holds one of these rights: they have the page under its own entry, and this one is for the person who has only one view of it. */ unless?: string[]; /** Set up once: who configures the agency finds it under Admin, in the group of the same name, and not in the area. Everybody else keeps it here. */ setup?: true; /** The same records as the list of this record type, which shows a switch to it: no entry of its own for who opens that list. */ within?: string; /** The page the area's own name opens, so it is not repeated under it. */ own?: true; /** Used less than daily: under More in the menu. */ more?: true; path?: string; object?: string; permission?: string | readonly string[]; also?: string[]; keywords?: string }
interface AreaDef { key: string; label: string; icon: IconName; pages: PageDef[] }
interface AdminGroupDef { key: string; label: string; icon: IconName; description: string; pages: PageDef[] }

/** A list that is a view of a page (it was a page of its own once): the search finds it by its own name and opens it, and it can be a favorite. `was` is its old address, `may` the rights of which one is enough, `off` the address the server names when its feature is off. */
export interface NavView { label: string; to: string; was?: string; may?: string | string[]; off?: string; keywords?: string }
const VIEWS_OF: Record<string, NavView[]> = {
  '/workforce/time': [{ label: 'Time off', to: '/workforce/time?tab=time-off', was: '/workforce/time-off', keywords: 'vacation sick leave PTO requests calendar out of office balances' }, { label: 'Expenses', to: '/workforce/time?tab=expenses', was: '/workforce/expenses', may: 'feature.expenses', keywords: 'mileage expense receipt reimbursement miles parking' }],
  '/funding': [{ label: 'Due to funders', to: '/funding?tab=due', may: 'grant.view', keywords: 'grant deliverables reports due funder deadline' }, { label: 'Duplicate funding', to: '/funding?tab=flags', was: '/funding/flags', may: 'funding_flag.view', keywords: 'double funding paid twice plan and grant flags second person claim to void staff time overlap' }],
  '/reports': [{ label: 'Required reports', to: '/reports?view=required', was: '/reports/required', may: 'duty.required_reports', keywords: 'due plan state deadline submit' }, { label: 'Scheduled reports', to: '/reports?view=schedules', was: '/reports/schedules', may: 'reports.view', keywords: 'schedule delivery email run history' },
    { label: 'Quality measures', to: '/reports?view=quality', was: '/reports/quality', may: 'reports.view&member.view', keywords: 'eCQM HEDIS care gaps depression screening blood pressure diabetes tobacco BMI' }, { label: 'Metric definitions', to: '/reports?view=metrics', was: '/reports/metrics', may: 'reports.view', keywords: 'KPI measures how it is counted numerator denominator' },
    { label: 'ECM provider summary', to: '/reports/ecm-summary', may: 'reports.view&episode.view', keywords: 'enhanced care management summary period return file' }, { label: 'Booked and available time', to: '/reports/booked-time', may: 'reports.view&calendar_event.view', keywords: 'utilization capacity staff hours open time schedule productivity' }],
  '/prescriptions': [{ label: 'Controlled substance access', to: '/prescriptions?view=access', was: '/prescriptions/prescribers', may: ['rx.manage', 'rx.prescribe'], keywords: 'EPCS identity proofing DEA prescriber grant revoke' }, { label: 'Controlled substance reports', to: '/prescriptions?view=reports', was: '/prescriptions/reports', may: ['rx.manage', 'rx.prescribe'], keywords: 'EPCS audit daily incidents prescriptions written' }],
  '/documents/signing': [{ label: 'Signing reports', to: '/documents/signing?tab=reports', was: '/documents/signing/reports', keywords: 'signature requests sent completed waiting time to complete by sender export' }],
  '/workforce/staff': [{ label: 'Staff files', to: '/workforce/staff?view=files', keywords: 'documents missing expiring review HR licenses supervisor clinical supervisor' }, { label: 'Onboarding', to: '/workforce/staff?view=onboarding', was: '/workforce/onboarding', may: ['workforce.manage', 'workforce.hr'], keywords: 'offboarding checklist new hire departure templates' }, { label: 'Productivity', to: '/workforce/staff?view=productivity', was: '/workforce/productivity', keywords: 'targets notes signed outreach appointments caseload manager' }],
  '/admin/crm': [{ label: 'Pipelines', to: '/admin/crm?view=pipelines', may: 'setup.customize', was: '/admin/crm/pipelines', keywords: 'stage stages opportunity lead status probability forecast required fields guidance forward only' }, { label: 'Lead scoring', to: '/admin/crm?view=scoring', may: 'setup.customize', was: '/admin/crm/scoring', keywords: 'score points rules hot lead' }, { label: 'Lead conversion', to: '/admin/crm?view=conversion', may: 'setup.customize', was: '/admin/crm/conversion', keywords: 'convert lead field mapping custom fields member contact' }, { label: 'Web-to-lead forms', to: '/admin/crm?view=forms', was: '/crm/lead-forms', may: 'lead.view&module.crm', keywords: 'lead capture website forms' }],
  '/tasks': [{ label: 'To approve', to: '/tasks?kind=approve', was: '/approvals', keywords: 'approvals approve reject requests waiting for me' }, { label: 'On hold', to: '/tasks?kind=fix', was: '/billing/fixes', keywords: 'on hold to fix my billing fixes held charge note not signed' },
    { label: 'Asked by me', to: '/tasks?view=asked', keywords: 'approvals my requests waiting take back recall' }, { label: 'Finished approvals', to: '/tasks?view=finished', keywords: 'approved rejected history' },
    { label: 'Scheduling requests', to: '/tasks?view=scheduling', may: 'calendar_event.view', keywords: 'appointment requests time off outside calendar changes approve' }, { label: 'Report releases', to: '/tasks?view=releases', may: 'reports.view', keywords: 'approve report release names' },
    { label: 'My services', to: '/tasks?view=services', may: 'note.view', keywords: 'billed ready to bill not billable my notes' }],
  '/billing': [{ label: 'Open balances', to: '/billing?view=balances', was: '/billing/balances', may: ['service_line.view', 'billing.request_write_off', 'billing.write_off'], keywords: 'write-off refund approve small balance' }, { label: 'Month close', to: '/billing?view=close', was: '/billing/month-close', may: 'reports.view', keywords: 'period lock month end accounting export' }],
  '/billing/charges': [{ label: 'Program overlaps', to: '/billing/charges?view=overlaps', was: '/billing/program-overlaps', may: 'service_line.view', keywords: 'same time two programs double billing concurrent services' }],
  '/billing/claims': [{ label: 'Claim batches', to: '/billing/claims?view=batches', was: '/billing/batches', may: 'claim.view', keywords: '837 submit batch' }, { label: 'Payer files', to: '/billing/claims?view=files', was: '/billing/files', may: 'claim.view&feature.agency_pages', off: '/billing/files', keywords: 'EDI 999 277 835 files received sent' }],
  '/billing/remittances': [
    { label: 'Payment batches', to: '/billing/remittances?view=batches', was: '/billing/payment-batches', may: 'payment_batch.view', keywords: 'checks deposit slip' }, { label: 'Bank deposits', to: '/billing/remittances?view=deposits', was: '/billing/deposits', may: 'bank_deposit.view', keywords: 'bank statement reconcile' },
    { label: 'Unapplied money', to: '/billing/remittances?view=unapplied', was: '/billing/unapplied', may: 'remittance.view', keywords: 'credit refund payer advance' }, { label: 'Posted payments', to: '/billing/remittances?view=posted', was: '/billing/posted', may: 'billing_transaction.view', keywords: 'ledger payment history' }, { label: 'Overpayments', to: '/billing/remittances?view=overpayments', was: '/billing/overpayments', may: 'overpayment_case.view', keywords: 'return payer recoup' }, { label: 'Posting rules', to: '/billing/remittances?view=rules', was: '/billing/posting-rules', may: ['claim.view', 'setup.agency'], keywords: 'reason code CARC automatic posting' },
  ],
  '/billing/follow-up': [{ label: 'Playbook', to: '/billing/follow-up?view=playbook', was: '/billing/playbook', may: 'denial_playbook.view', keywords: 'denial reason code what to do appeal letter CARC' }],
  '/compliance': [{ label: 'Disclosure log', to: '/compliance?view=disclosures', was: '/compliance/disclosures', may: 'disclosure.view', keywords: 'releases ROI 42 CFR part 2 accounting of disclosures refused sharing' }, { label: 'Compliance program', to: '/compliance?view=program', was: '/compliance/program', may: ['compliance.manage', 'compliance.legal_hold', 'privacy.access_review', 'privacy.grant_sensitive'], keywords: 'calendar policies duties corrective action plans chart audits checklists access reviews legal holds retention schedule' }],
  '/calendar': [
    { label: 'Day sheet', to: '/calendar/day-sheet', keywords: 'today appointments arrivals check in' }, { label: 'Reminders', to: '/calendar/day-sheet?tab=reminders', was: '/calendar/reminders', may: 'calendar_event.edit', keywords: 'appointment reminders text email confirm' },
    { label: 'Day route', to: '/calendar/route', keywords: 'drive time directions home visits map' }, { label: 'Room board', to: '/calendar/room-board', keywords: 'where members are locator rooms waiting area' }, { label: 'Video and phone visits', to: '/calendar/visits', was: '/visits', keywords: 'telehealth session history waiting room' },
  ],
  '/calendar/waitlist': [{ label: 'Recall list', to: '/calendar/waitlist?view=recalls', was: '/calendar/recalls', may: 'recall.view', keywords: 'follow-up call back due members' }],
  '/notes': [{ label: 'Group sessions', to: '/notes?tab=groups', was: '/notes/groups', may: 'group_session.view', keywords: 'class attendance roll call' }, { label: 'Dictations', to: '/notes?tab=dictations', was: '/dictations', may: 'note.create', off: '/dictations', keywords: 'dictate voice note sound file' }],
  '/exchange': [{ label: 'File setup', to: '/exchange?view=setup', was: '/exchange/setup', may: 'exchange_file.view', keywords: 'plan file setup layout rules connections SFTP state layout' }],
  '/setup/forms': [{ label: 'Form packets', to: '/setup/forms?tab=packets', was: '/forms/packets', may: 'form_packet.view', keywords: 'packet intake forms consents together assign when a case opens' }],
  '/forms': [{ label: 'Form responses', to: '/forms?tab=responses', was: '/forms/responses', may: 'form_response.view', keywords: 'completed forms answers' }],
};
/** Whether the address on screen is this view: its path, and every word of its own address. */
// A view of the calendar carries its day at the end of the address.
export const atView = (view: NavView, pathname: string, search: string): boolean => { const [path, query = ''] = view.to.split('?'); if (path !== pathname && !(pathname.startsWith(`${path}/`) && /^\d{4}-\d{2}-\d{2}$/.test(pathname.slice(path!.length + 1)))) return false; const here = new URLSearchParams(search); return [...new URLSearchParams(query)].every(([k, v]) => here.get(k) === v); };

/** Who works with compliance. Everybody else reports a concern from their own menu and reads the policies under Documents. */
const COMPLIANCE = ['compliance.manage', 'grievance.view', 'incident_report.view', 'privacy_incident.view', 'records_request.view', 'safety.lift_hold', 'phi.break_glass', 'privacy.grant_sensitive'];

/** The main menu: twelve areas for daily work. The open area shows its daily pages under it, the rest under More. */
const AREAS: AreaDef[] = [
  { key: 'home', label: 'Home', icon: 'home', pages: [{ label: 'Home', path: '/', own: true }] },
  { key: 'inbox', label: 'Inbox', icon: 'inbox', pages: [
    { label: 'Messages', path: '/inbox' }, { label: 'Staff chat', path: '/chat', permission: 'feature.chat' }, { label: 'Notifications', path: '/notifications' }, { label: 'Broadcasts', path: '/messages/broadcasts', more: true }, { label: 'Messaging metrics', path: '/messages/figures', permission: 'messaging.members', keywords: 'response time opt-out STOP blocked texts report', more: true },
  ] },
  { key: 'tasks', label: 'Tasks', icon: 'tasks', pages: [{ label: 'Tasks', path: '/tasks', own: true, also: ['/approvals', '/billing/fixes', '/o/task'], keywords: 'my tasks to do approvals approve reject requests waiting for me billing fixes to fix' }] },
  { key: 'calendar', label: 'Calendar', icon: 'calendar', pages: [
    { label: 'Calendar', path: '/calendar', also: ['/visits'], permission: 'calendar_event.view', own: true, keywords: 'video and phone visits telehealth session history waiting room day sheet today appointments arrivals check in reminders appointment reminders text email confirm day route drive time directions home visits map room board where members are locator rooms waiting area' }, { label: 'To schedule', path: '/calendar/waitlist', also: ['/calendar/recalls'], permission: ['waitlist_entry.view', 'recall.view'], keywords: 'waitlist waiting list recall list follow-up call back due members' },
    { label: 'Booking pages', path: '/calendar/booking-pages', setup: true }, { label: 'Working hours and time off', path: '/calendar/availability', more: true },
  ] },
  { key: 'members', label: 'Members', icon: 'members', pages: [{ label: 'Members', object: 'member', own: true, also: ['/care-plans', '/plan-forms', '/closing', '/restricted', '/entered-in-error'] }, { label: 'Episodes', object: 'episode', within: 'member' }, { label: 'Duplicates', path: '/duplicates', permission: 'member.edit', keywords: 'merge same person records', more: true }, { label: 'Authorizations', path: '/authorizations', object: 'authorization', keywords: 'prior auth renewal units expired outside authorization' }, { label: 'Health plan files', path: '/exchange', object: 'exchange_file', keywords: 'MIF member information file RTF return transmission file plan data file assignment roster outreach tracker authorization status file ASF capacity provider report upload receive send SFTP CenCal monthly file' }, { label: 'Foster care', path: '/foster-care', permission: 'feature.foster_care', keywords: 'resource family homes placements matching licensing', more: true }, { label: 'Groups', path: '/member-groups', permission: 'member.view', keywords: 'member groups cohorts lists saved list audience', more: true }, { label: 'Member to-dos', path: '/member-todos', permission: 'member.view', keywords: 'website review queue verify answers call requested overdue', more: true }, { label: 'Compliance', path: '/compliance', permission: [...COMPLIANCE, 'disclosure.view', 'compliance.legal_hold', 'privacy.access_review'], keywords: 'grievances appeals incidents privacy breach records requests disclosure log releases ROI 42 CFR part 2 accounting of disclosures refused sharing compliance program calendar policies duties corrective action plans chart audits checklists access reviews legal holds retention schedule', more: true }] },
  { key: 'referrals', label: 'Referrals', icon: 'referrals', pages: [
    { label: 'Incoming', path: '/referrals', object: 'referral' }, { label: 'Outgoing', path: '/referrals-out', object: 'referral_out' }, { label: 'Resource directory', path: '/directory', object: 'resource', keywords: 'community programs findhelp 211 food housing resources map near ZIP' }, { label: 'County referrals', path: '/county-referrals', object: 'county_authorization', keywords: 'county parenting classes counseling authorized units domestic violence group' }, { label: 'Leads', object: 'lead' }, { label: 'Web-to-lead forms', path: '/admin/crm?view=forms', also: ['/crm/lead-forms'], permission: 'lead.view&module.crm', keywords: 'lead capture website forms', more: true, setup: true },
  ] },
  { key: 'clinical', label: 'Clinical', icon: 'clinical', pages: [
    { label: 'Notes', path: '/notes', also: ['/dictations'], permission: ['note.view', 'group_session.view', 'note.create'], keywords: 'progress notes drafts co-sign group sessions class attendance roll call dictations dictate voice note sound file' }, { label: 'Assessments', path: '/forms', keywords: 'screenings form responses completed forms answers' }, { label: 'Care plans', object: 'care_plan' },
    { label: 'Transitions of care', path: '/clinical/hospital-follow-ups', also: ['/clinical/pregnancies'], more: true }, { label: 'Supervision', path: '/supervision', keywords: 'review queue co-sign caseload hours log BBS licensure supervisor of record supervisees trainee approve substitute' },
    { label: 'Consents', object: 'consent', more: true }, { label: 'Medications', path: '/medications', permission: 'feature.medications', keywords: 'MAR eMAR medication pass administration doses controlled count' }, { label: 'Prescriptions', path: '/prescriptions', permission: 'feature.prescribing', keywords: 'e-prescribing eRx EPCS pharmacy renewal refill controlled substance' }, { label: 'Orders and results', path: '/orders', permission: 'clinical_order.view', keywords: 'lab imaging DME equipment results requisition', more: true }, { label: 'Immunization registry', path: '/clinical/immunization-registry', permission: 'immunization.view', keywords: 'CAIR CAIR2 vaccines state registry HL7 VXU reporting', more: true }, { label: 'Outside records', path: '/clinical/outside-records', object: 'outside_record', keywords: 'C-CDA CCD FHIR HL7 import hospital health summary care everywhere reconcile', more: true },
  ] },
  { key: 'billing', label: 'Billing', icon: 'billing', pages: [
    { label: 'Billing home', path: '/billing', own: true, permission: ['claim.view', 'service_line.view', 'reports.view', 'billing.request_write_off', 'billing.write_off'], keywords: 'open balances write-off refund approve small balance month close period lock month end accounting export' }, { label: 'Charges', path: '/billing/charges', also: ['/billing/program-overlaps'], keywords: 'service lines superbill encounter units held program overlaps same time two programs double billing concurrent services' }, { label: 'Claims', path: '/billing/claims', also: ['/billing/batches', '/billing/files'], keywords: '837 837P CMS-1500 UB-04 invoice submit claim status 276 277 batches payer files EDI 999 835 271 TA1 download' },
    { label: 'Payments', path: '/billing/remittances', also: ['/billing/payment-batches', '/billing/overpayments', '/billing/unapplied', '/billing/deposits', '/billing/posted', '/o/overpayment_case', '/o/payment_batch', '/o/remittance', '/billing/posting-rules'], permission: ['remittance.view', 'payment_batch.view', 'bank_deposit.view', 'billing_transaction.view', 'overpayment_case.view', 'billing.post'], keywords: 'remittances ERA EOB 835 posted payments ledger payment history payment batches checks deposit slip unapplied money credit refund payer advance bank deposits bank statement reconcile overpayments return payer recoup' }, { label: 'Posting rules', path: '/billing/remittances?view=rules', permission: ['claim.view', 'setup.agency'], unless: ['remittance.view', 'payment_batch.view', 'bank_deposit.view', 'billing_transaction.view', 'overpayment_case.view', 'billing.post'], keywords: 'reason code CARC automatic posting' }, { label: 'Denials and follow-up', path: '/billing/follow-up', also: ['/billing/playbook'], permission: ['work_item.view', 'denial_playbook.view'], keywords: 'denial rejection appeal underpayment no response work queue AR accounts receivable CARC RARC' }, { label: 'Member accounts', path: '/billing/member-accounts', permission: 'feature.member_billing', more: true }, { label: 'Eligibility', path: '/eligibility', keywords: '270 271 coverage check verify Medi-Cal aid code share of cost batch roster', more: true }, { label: 'Payers', object: 'payer', more: true, setup: true }, { label: 'Service codes', object: 'service_code', more: true, setup: true }, { label: 'Grants', path: '/funding', permission: ['grant.view', 'funding_flag.view'], keywords: 'funding awards deliverables budgets duplicate funding', more: true },
    { label: 'Billing reports', path: '/billing/reports', more: true },
  ] },
  { key: 'documents', label: 'Documents', icon: 'documents', pages: [{ label: 'Documents', object: 'document', own: true }, { label: 'Signature requests', object: 'signature_request' }, { label: 'Sent documents', object: 'document_send' }, { label: 'Prior system records', path: '/documents/prior-system', permission: 'legacy_record.view', keywords: 'legacy old system archive migrated notes documents', more: true }, { label: 'Policies', object: 'policy', keywords: 'agency policies procedures acknowledge handbook', more: true }, { label: 'Guidance', path: '/documents/guidance', keywords: 'rules policy DHCS CenCal APL law guide deadline library' }] },
  { key: 'reports', label: 'Reports', icon: 'reports', pages: [
    { label: 'Reports', path: '/reports', permission: ['reports.view', 'duty.required_reports'], also: ['/dashboards', '/reports/required', '/reports/schedules', '/reports/quality', '/reports/metrics', '/reports/ecm-summary', '/reports/booked-time'], own: true, keywords: 'library dashboards report packs required reports due plan state deadline submit scheduled reports quality measures metric definitions' },
  ] },
  { key: 'staff', label: 'Staff', icon: 'staff', pages: [
    { label: 'Directory', path: '/workforce/staff', also: ['/workforce', '/workforce/onboarding', '/workforce/productivity'], own: true, keywords: 'overview workforce HR employees people org chart staff profiles users accounts invite add user deactivate password reset access' },
    { label: 'My file', path: '/workforce/my-file', keywords: 'my documents license CPR certificate upload expiring HR supervisor personal' },
    { label: 'Credentials', path: '/workforce/credentials', permission: ['credentialing.manage', 'credentialing.read', 'workforce.manage'], keywords: 'licenses certifications expiration exclusion OIG LEIE SAM payer enrollment CAQH credentialing' },
    { label: 'Training', path: '/workforce/training', keywords: 'courses requirements transcript completions compliance Relias' },
    { label: 'Time', path: '/workforce/time', also: ['/workforce/expenses', '/workforce/time-off'], keywords: 'time clock time card timesheet clock in clock out attendance overtime meal period payroll staff time funding source hours time off vacation sick leave PTO mileage expenses reimbursement' },
    { label: 'Contracts', path: '/o/agency_contract', permission: 'contracts.manage', keywords: 'agency contracts renewal notice deliverables duties reports', more: true },
  ] },
  { key: 'partners', label: 'Partners', icon: 'partners', pages: [
    { label: 'Organizations', object: 'organization' }, { label: 'Contacts', object: 'contact' }, { label: 'Opportunities', object: 'opportunity', also: ['/crm/forecast'] }, { label: 'Activities', path: '/crm/activities', permission: 'lead.view', more: true }, { label: 'Requests', object: 'crm_request', more: true }, { label: 'Gifts', object: 'crm_gift', more: true }, { label: 'Outreach campaigns', object: 'campaign', more: true },
  ] },
];

/** Admin: the organization's configuration, for administrators only, with its own menu (like Salesforce Setup or Google Admin). */
const ADMIN: AdminGroupDef[] = [
  { key: 'organization', label: 'Organization', icon: 'office', description: 'Agency profile, programs, sites, teams, roles', pages: [
    { label: 'Agency profile', path: '/setup/agency', keywords: 'NPI tax ID EIN address logo branding name time zone' }, { label: 'Starter packages', path: '/setup/packages', permission: 'setup.customize', keywords: 'ECM Community Supports CRM referral template install update pack library' }, { label: 'Features', path: '/setup/features', permission: 'setup.customize', keywords: 'turn on off switch program site enable disable availability' }, { label: 'Agency defaults', path: '/setup/defaults', permission: 'setup.agency', keywords: 'default format week numbering late cancellation reminder statement' }, { label: 'Package', path: '/setup/package', permission: 'setup.agency', keywords: 'modules plan subscription included ended' }, { label: 'Programs', object: 'program', keywords: 'ECM Community Supports service lines queues' }, { label: 'Sites', object: 'site', keywords: 'locations offices addresses' }, { label: 'Teams', path: '/setup/teams', keywords: 'teams team lead groups' }, { label: 'Roles and permissions', path: '/setup/roles', keywords: 'access security profiles permission sets RBAC' },
    { label: 'Assistant', path: '/admin/assistant', permission: 'setup.agency', keywords: 'AI assistant chat DeepSeek limit activity off' }, { label: 'Member website', path: '/admin/member-app', permission: 'setup.agency', keywords: 'portal member app settings invitations response time refill' }, { label: 'Getting started', path: '/getting-started', permission: 'setup.agency', keywords: 'onboarding plan questionnaire implementation' }, { label: 'Foster care settings', path: '/admin/foster-care', keywords: 'foster family agency license resource family requirements rates' }, { label: 'Health plans and go-live', path: '/readiness', permission: 'setup.agency', keywords: 'readiness contract portal users checklist approval lawyer consent notice' },
  ] },
  { key: 'scheduling', label: 'Scheduling', icon: 'calendar', description: 'Scheduling rules, appointment types, rooms, holidays, calendars', pages: [
    { label: 'Scheduling rules', path: '/admin/scheduling', keywords: 'reminders cancellation policy booking rules no-show late cancel' }, { label: 'Video visits', path: '/admin/video-visits', keywords: 'telehealth video waiting room consent join link guests screen share' }, { label: 'Appointment types', object: 'appointment_type', keywords: 'visit types services durations' }, { label: 'Rooms and resources', object: 'schedule_resource', keywords: 'equipment vehicles locations' }, { label: 'Holidays', object: 'agency_holiday', keywords: 'closures days off federal holidays' }, { label: 'Booking pages', path: '/calendar/booking-pages', keywords: 'online booking self scheduling public link embed' }, { label: 'Calendars', path: '/o/calendar', object: 'calendar', keywords: 'shared calendars team calendars' },
  ] },
  { key: 'clinical', label: 'Clinical', icon: 'clinical', description: 'Form and note templates, goal and action library', pages: [
    { label: 'Referral setup', path: '/admin/referrals', permission: 'resources.manage', keywords: 'needs need categories screening answers secure link partner networks directory verify' }, { label: 'Forms and note templates', path: '/setup/forms', also: ['/forms/packets'], keywords: 'assessment builder progress notes questionnaires screening' }, { label: 'Health record', path: '/setup/health-record', permission: 'setup.customize', keywords: 'vital signs normal ranges patient education material handouts chart sections program' }, { label: 'Review and trainees', path: '/setup/review', permission: 'setup.customize', keywords: 'reviewer approval checklist supervisor trainee intern co-signature confirm not confirmed settings source' }, { label: 'Screening and assessment', path: '/setup/screening', permission: 'setup.customize', keywords: 'crisis protocol risk level reassessment templates destination contacts transition of care' }, { label: 'Medications and orders', path: '/admin/medications', permission: 'setup.agency', keywords: 'MAR eMAR medication administration order sets lab tests monitoring' }, { label: 'Prescribing', path: '/admin/prescribing', permission: 'setup.agency', keywords: 'e-prescribing EPCS vendor contract business associate agreement monitoring database prescriptions' }, { label: 'Care plan library', path: '/care-plans/library', also: ['/care-plans/templates'], object: 'care_plan_template', keywords: 'care plan templates interventions goals actions' },
  ] },
  { key: 'tasks', label: 'Tasks', icon: 'tasks', description: 'Task settings, team queues, task templates', pages: [
    { label: 'Tasks', path: '/admin/todo', keywords: 'task settings statuses categories colors subjects member required to-do configuration team queues pool intake queue members task templates checklist due' },
  ] },
  { key: 'crm', label: 'CRM', icon: 'partners', description: 'Response times, web-to-lead forms, assignment', pages: [
    { label: 'CRM settings', path: '/admin/crm', also: ['/crm/lead-forms'], keywords: 'lead response time overdue BAA MOU reminder retention closed leads distribution round robin pipelines stages lead scoring lead conversion' },
  ] },
  { key: 'billing', label: 'Billing', icon: 'billing', description: 'Billing setup, payer contracts', pages: [
    { label: 'Billing setup', path: '/billing/setup', keywords: 'claim scrubber clearinghouse billing rules EDI 837 submitter' }, { label: 'Payer contracts', object: 'payer_contract', keywords: 'rates fee schedule contracts reimbursement' }, { label: 'Payers', object: 'payer', keywords: 'health plans insurance' }, { label: 'Service codes', object: 'service_code', keywords: 'HCPCS CPT procedure codes modifiers' }, { label: 'Posting rules', path: '/billing/remittances?view=rules', permission: ['claim.view', 'setup.agency'], keywords: 'reason code CARC automatic posting' },
  ] },
  { key: 'documents', label: 'Documents', icon: 'documents', description: 'Document templates, consent forms, required documents', pages: [{ label: 'Document settings', path: '/admin/documents', permission: 'setup.customize', keywords: 'storage quota sharing links trash retention file types categories folders tags outside sharing' }, { label: 'Document templates', object: 'document_template', keywords: 'letters forms consent templates' }, { label: 'Consent forms', path: '/admin/consent-forms', permission: 'consent.view', keywords: 'consent wording Spanish translation approval telehealth ASCMI electronic records' }, { label: 'Required documents', object: 'document_requirement', keywords: 'checklist compliance documents' }] },
  { key: 'communication', label: 'Communication', icon: 'chat', description: 'Message templates, texting and email', pages: [{ label: 'Message templates', path: '/messages/templates', keywords: 'SMS text email templates' }, { label: 'Texting and email', path: '/setup/messaging', keywords: 'SMS and email providers texting SMTP sender office hours team inbox assignment opt-out phone numbers email provider' }] },
  { key: 'automation', label: 'Automation', icon: 'automation', description: 'Workflows, automation rules, approval processes', pages: [
    { label: 'Workflows', path: '/setup/workflows', keywords: 'processes pathways steps lifecycle' }, { label: 'Automation rules', path: '/setup/automation', permission: 'automation.build', keywords: 'rules triggers actions webhook destinations button run history ready-made' }, { label: 'Approval processes', path: '/setup/approvals', keywords: 'co-sign sign-off supervisor approval' },
  ] },
  { key: 'data', label: 'Data', icon: 'data', description: 'Object manager, picklists, health plan file setup', pages: [
    { label: 'Integrations', path: '/admin/integrations', permission: 'setup.integrations', keywords: 'connections connectors health status API clearinghouse webhook error test sync Stedi Availity' }, { label: 'API', path: '/admin/api', permission: 'setup.integrations', keywords: 'API keys tokens secret webhooks events developer reference OpenAPI REST usage limits data warehouse explorer' }, { label: 'Prior system migration', path: '/migrations', permission: 'setup.agency', keywords: 'migrate move old system legacy export cutover parallel run', more: true }, { label: 'Languages', path: '/setup/languages', keywords: 'translation Spanish labels values' }, { label: 'Deleted records', path: '/admin/deleted-records', permission: 'data.restore', keywords: 'recycle bin trash restore undelete recover' }, { label: 'Imports', path: '/imports', also: ['/bulk-changes'], permission: 'data.import', keywords: 'import CSV Excel spreadsheet upload undo history mapping' }, { label: 'Names', path: '/setup/names', permission: 'setup.customize', keywords: 'rename terminology vocabulary labels client patient participant case manager words' }, { label: 'Object manager', path: '/setup/objects', keywords: 'record types objects custom fields page layouts' }, { label: 'Picklists', path: '/setup/lists', keywords: 'dropdown lists values options' }, { label: 'Health plan file setup', path: '/exchange?view=setup', object: 'exchange_profile', keywords: 'MIF 834 member file return file RTF exchange layouts CenCal' }, { label: 'Health record connections', path: '/admin/health-records', permission: 'setup.integrations', keywords: 'FHIR API connected apps SMART HL7 interoperability health information exchange client secret' },
  ] },
  { key: 'staff', label: 'Staff', icon: 'staff', description: 'Credential rules, training, supervision and time off settings', pages: [
    { label: 'Staff settings', path: '/workforce/settings', keywords: 'credential rules reminders exclusion checks training gate supervision hours time off approval confirm' },
    { label: 'Funding sources and cost codes', path: '/funding/sources', permission: 'funding.manage', keywords: 'funding source cost code GL code program code default allocation funding settings deliverable reminders reminder days' },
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

/** Kinds of records that no page of the menu names, by the page they belong to: their lists and records mark its area. A kind about a member needs no line, it stands under Members (`whereIs`).
 *  test/web-areas.test.ts goes through every address and every kind, and fails for one without an area. */
const KINDS: Record<string, string> = {
  '/billing': 'billing_route billing_change billing_provider billing_period sliding_fee_scale medicare_enrollment medicare_mac medicare_billing_type payer_coding_rule streamlined_arrangement', '/billing/charges': 'rate fee_schedule_item charge_batch', '/billing/claims': 'billing_batch claim_submission edi_file claim_status_inquiry',
  '/billing/remittances': 'bank_deposit till_count', '/billing/follow-up': 'denial_playbook', '/funding': 'grant_budget_line grant_expense grant_deliverable grant_measure grant_allocation grant_document_item funding_flag',
  '/workforce/staff': 'staff_emergency_contact staff_personal_contact staff_document staff_equipment clearance_override supervision_assignment staff_checklist_template staff_checklist_run staff_checkin productivity_target contract_duty', '/workforce/credentials': 'program_qualification staff_credential exclusion_screening payer_enrollment',
  '/workforce/training': 'training_course training_requirement training_assignment training_completion', '/workforce/time': 'roster_template time_off_request time_entry time_card staff_time staff_expense',
  '/supervision': 'supervision_hours supervision_session', '/notes': 'group_session note_version', '/clinical/hospital-follow-ups': 'education_material', '/medications': 'med_count med_monitoring', '/orders': 'lab_agreement order_item order_set', '/prescriptions': 'rx_pharmacy rx_favorite rx_prescriber',
  '/exchange': 'exchange_mapping plan_requirement', '/compliance': 'corrective_action chart_checklist compliance_duty access_review', '/foster-care': 'foster_person foster_rule foster_training foster_plan foster_rate',
  '/referrals-out': 'partner_agreement partner_route partner_user destination_contact', '/directory': 'need_category resource_suggestion resource_list', '/calendar/availability': 'staff_availability availability_override schedule_set', '/o/document': 'document_folder', '/inbox': 'message_queue', '/messages/broadcasts': 'broadcast', '/messages/templates': 'message_template',
  '/setup/forms': 'form_version form_packet note_type_rule documentation_rule', '/setup/screening': 'assessment_template', '/admin/todo': 'task_queue task_template', '/o/program': 'program_rule program_service', '/o/site': 'facility_readiness', '/funding/sources': 'funding_source',
};
/** The addresses of a page besides its own. */
const alsoOf = (d: PageDef): string[] => [...(d.also ?? []), ...(KINDS[d.path ?? `/o/${d.object}`]?.split(' ').map((k) => `/o/${k}`) ?? [])];

export interface NavPage { key: string; label: string; path: string; /** Addresses that belong to this page: the pages of one of its records, and its old addresses. */ also?: string[]; keywords?: string; /** The lists inside this page that this person may open. */ views?: NavView[]; own?: true; more?: true; /** Stands inside another page of the menu (a switch leads there): search, favorites and the open area know it, the menu does not list it. */ inside?: true }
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
  if (page.unless?.some((p) => can(p))) return null;
  let path = page.path;
  if (path && path !== '/' && !path.startsWith('/o/') && !routed(path.split('?')[0]!)) path = undefined;
  if (!path && def) path = def.route && routed(def.route.split('?')[0]!) ? def.route : `/o/${def.key}`;
  if (!path) return null;
  if (AGENCY_PAGES.test(path) && !can('feature.agency_pages')) return null;
  const registered = moduleNav().find((n) => n.path === path);
  if (registered?.permission && !can(registered.permission)) return null;
  const views = (VIEWS_OF[path] ?? []).filter((v) => (!v.may || [v.may].flat().some((m) => can(m))) && !(v.off && off.includes(v.off)));
  return { key: path, label: w(page.label), path, also: alsoOf(page), keywords: page.keywords, ...(views.length ? { views } : {}), own: page.own, more: page.more };
}

const prefixesOf = (pages: NavPage[], defs: PageDef[], objects: ObjectDef[]) => [
  ...pages.filter((p) => !p.path.includes('?')).map((p) => p.path),
  ...defs.flatMap(alsoOf),
  ...defs.filter((d) => d.object).map((d) => `/o/${d.object}`),
  ...defs.filter((d) => !d.path?.includes('?')).map((d) => objects.find((o) => o.key === d.object)?.route).filter((r): r is string => Boolean(r)),
];

/** Our own sales, in the console, has business contacts and no members. The menu itself is the console's (console/areas.ts); these are the pages it knows and where each belongs. */
const SALES_AREAS: AreaDef[] = [
  ...AREAS.filter((a) => ['home', 'inbox', 'tasks'].includes(a.key)),
  { key: 'sales', label: 'Sales', icon: 'partners', pages: [
    { label: 'Pipeline', object: 'opportunity' }, { label: 'Renewals', path: '/renewals', permission: 'opportunity.view' }, { label: 'Forecast', path: '/crm/forecast', permission: 'opportunity.view' }, { label: 'Leads', object: 'lead' }, { label: 'Organizations', object: 'organization' }, { label: 'Contacts', object: 'contact' }, { label: 'Activities', path: '/crm/activities', permission: 'lead.view', more: true }, { label: 'Requests', object: 'crm_request', more: true }, { label: 'Outreach campaigns', object: 'campaign', more: true }, { label: 'Sales settings', path: '/admin/crm', also: ['/crm/lead-forms'], permission: 'setup.customize', more: true },
  ] },
  { key: 'calendar', label: 'Calendar', icon: 'calendar', pages: [{ label: 'Calendar', path: '/calendar', permission: 'calendar_event.view', own: true }, { label: 'Booking pages', path: '/calendar/booking-pages' }, { label: 'Working hours and time off', path: '/calendar/availability' }] },
  ...AREAS.filter((a) => ['documents', 'reports'].includes(a.key)),
];

/** The permission a page of the menu names, for the words of a closed page. */
export const permissionOfPage = (pathname: string): PageDef['permission'] => [...AREAS, ...SALES_AREAS, ...ADMIN].flatMap((a) => a.pages).find((p) => p.path?.split('?')[0] === pathname)?.permission;


/** What the menu lists: a page that stands inside another one is left to the search. */
export const listed = <A extends { pages: NavPage[] }>(areas: A[]): A[] => areas.map((a) => ({ ...a, pages: a.pages.filter((p) => !p.inside) }));

export function buildAreas(objects: ObjectDef[], can: (permission: string) => boolean, company = false, off: string[] = []): NavArea[] {
  // Without messaging in the package there is no Inbox: notifications stay under the bell.
  return (company ? SALES_AREAS : AREAS).filter((area) => area.key !== 'inbox' || can('module.messaging')).map((area) => {
    const pages = area.pages.map((p) => { const page = resolve(p, objects, can, off); return page && ((p.within && can(`${p.within}.view`)) || (p.setup && !company && configures(can))) ? { ...page, inside: true as const } : page; }).filter((p): p is NavPage => p !== null);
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


/** The Billing area follows the work: whoever sees no charges, claims or payments finds only the grants there, under that name, if they keep them, and otherwise no such area (a list of payers alone is no work of theirs). */
export function followWork(areas: NavArea[], can: (permission: string) => boolean): NavArea[] {
  const staffed = areas;
  if (['service_line.view', 'claim.view', 'remittance.view'].some((p) => can(p))) return staffed;
  return staffed.flatMap((area) => {
    if (area.key !== 'billing') return area;
    // Grants are read by everybody; the area is offered to who keeps or decides them.
    const keeps = ['grants.manage', 'grants.budget', 'grants.flag_review', 'funding.manage', 'contracts.manage'].some((p) => can(p));
    const pages = area.pages.filter((p) => keeps && p.path === '/funding').map((p) => ({ ...p, own: true as const, more: undefined }));
    return pages.length ? { ...area, label: w('Grants'), path: '/funding', pages } : [];
  });
}

/** The places that stand in front in the menu, by the work of a role: at most seven (Bonsai's menu, and Shopify folds one after seven). Everything else the role may open stands under More,
 *  so nobody loses a page: the menu decides what stands in front, the role decides what opens. An agency's own role takes the set of the role it was made from. */
const FRONT: Record<string, string[]> = {
  care_manager: ['home', 'inbox', 'tasks', 'calendar', 'members', 'referrals', 'documents'],
  trainee: ['home', 'inbox', 'tasks', 'calendar', 'members', 'referrals', 'documents'],
  intake_coordinator: ['home', 'inbox', 'tasks', 'calendar', 'members', 'referrals', 'documents'],
  clinician: ['home', 'inbox', 'tasks', 'calendar', 'members', 'clinical', 'documents'],
  nurse: ['home', 'inbox', 'tasks', 'calendar', 'members', 'clinical'],
  prescriber: ['home', 'inbox', 'tasks', 'calendar', 'members', 'clinical'],
  supervisor: ['home', 'inbox', 'tasks', 'calendar', 'members', 'clinical', 'reports'],
  billing_specialist: ['home', 'inbox', 'tasks', 'billing', 'members', 'documents', 'reports'],
  outreach_marketing: ['home', 'inbox', 'tasks', 'calendar', 'partners', 'referrals', 'reports'],
  grants_manager: ['home', 'inbox', 'tasks', 'calendar', 'billing', 'reports', 'staff'],
  executive_director: ['home', 'inbox', 'tasks', 'calendar', 'reports', 'staff'],
  hr: ['home', 'inbox', 'tasks', 'staff', 'calendar', 'documents'],
  privacy_officer: ['home', 'inbox', 'tasks', 'members', 'documents', 'reports'],
  safety_administrator: ['home', 'inbox', 'tasks', 'members', 'documents', 'reports'],
  auditor: ['home', 'members', 'documents', 'reports'],
  agency_admin: ['home', 'inbox', 'tasks', 'calendar', 'members', 'billing', 'reports'],
};
const SALES_FRONT = ['home', 'inbox', 'tasks', 'sales', 'calendar', 'documents', 'reports'];
export function frontAreas(areas: NavArea[], role: { key: string; based_on?: string | null }, company = false): string[] {
  const set = company ? SALES_FRONT : FRONT[role.key] ?? FRONT[role.based_on ?? ''] ?? FRONT.care_manager!;
  const front = set.filter((key) => areas.some((a) => a.key === key));
  // A person whose role opens few places has them all in front: More is for what does not fit.
  return areas.length <= front.length + 1 ? areas.map((a) => a.key) : front;
}
/** The bar of a phone: the four places a role opens most, then More. Its own set, because a phone is used with members and on the way: the member list has to be one press away. */
const PHONE: Record<string, string[]> = {
  care_manager: ['home', 'inbox', 'calendar', 'members'], trainee: ['home', 'inbox', 'calendar', 'members'], clinician: ['home', 'inbox', 'calendar', 'members'],
  nurse: ['home', 'inbox', 'calendar', 'members'], prescriber: ['home', 'inbox', 'calendar', 'members'], intake_coordinator: ['home', 'inbox', 'referrals', 'members'],
  supervisor: ['home', 'inbox', 'tasks', 'members'], agency_admin: ['home', 'inbox', 'tasks', 'members'], privacy_officer: ['home', 'inbox', 'tasks', 'members'], safety_administrator: ['home', 'inbox', 'tasks', 'members'],
  billing_specialist: ['home', 'inbox', 'tasks', 'billing'], grants_manager: ['home', 'inbox', 'tasks', 'billing'], outreach_marketing: ['home', 'inbox', 'calendar', 'partners'],
  executive_director: ['home', 'inbox', 'tasks', 'reports'], hr: ['home', 'inbox', 'tasks', 'staff'], auditor: ['home', 'members', 'documents', 'reports'],
};
const SALES_PHONE = ['home', 'inbox', 'tasks', 'sales'];
export function phoneAreas(areas: NavArea[], front: string[], role: { key: string; based_on?: string | null }, company = false): NavArea[] {
  const set = company ? SALES_PHONE : PHONE[role.key] ?? PHONE[role.based_on ?? ''] ?? [];
  // A place the role's set names and this person may not open gives its seat to the next one of their menu.
  return [...set, ...front].filter((key, i, all) => all.indexOf(key) === i).flatMap((key) => areas.find((a) => a.key === key) ?? []).slice(0, 4);
}

/** Admin is for people who configure the agency. */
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
  const own = (p: NavPage) => Math.max(0, ...[p.path, ...(p.also ?? [])].filter((x) => matches(pathname, x)).map((x) => x.length)); const page = [...pages].sort((x, y) => own(y) - own(x)).find((p) => own(p) > 0);
  return { kind: best.kind, area: best.area, group: best.group, page };
}

type Where = ReturnType<typeof locate>;
/** Where an address stands in the menu. The list of a kind with a page of its own stands where that page does, and a kind about a member under Members. */
export function whereIs(pathname: string, objects: ObjectDef[], areas: NavArea[], admin: AdminGroup[], adminAllowed = true): Where {
  const own = locate(pathname, areas, admin, adminAllowed); const kind = objects.find((o) => o.key === /^\/o\/([^/]+)/.exec(pathname)?.[1]); if (own.area || own.group || !kind) return own;
  const route = kind.route ? locate(kind.route.split('?')[0]!, areas, admin, adminAllowed) : own; if (route.area || route.group) return route;
  return kind.fields.some((f) => f.ref === 'member') ? locate('/o/member', areas, admin, adminAllowed) : own;
}

/** Pages about nothing in particular, opened from the bar on top or from the person's own menu: no area is theirs. */
export const NOWHERE = ['/search', '/whats-new', '/offline'];
/** What the menu marks. `places` are what a document stands under (lib/way-back.ts): the area it was opened from stays marked, and it is the area of those places when it was opened from Home or by its address.
 *  Every other page marks its own area, and the one the person came from when their role has no such area. */
export function standing(at: { pathname: string; places: readonly string[]; came: { path: string; area?: string } | null }, objects: ObjectDef[], areas: NavArea[], admin: AdminGroup[], adminAllowed = true): Where {
  const find = (p: string) => whereIs(p, objects, areas, admin, adminAllowed); const found = (w: Where) => Boolean(w.area || w.group);
  const from = (): Where | null => { const area = areas.find((a) => a.key === at.came?.area); if (!area) return null; const was = find(at.came!.path); return { kind: 'app', area, page: was.area?.key === area.key ? was.page : undefined }; };
  if (at.places.length && at.places[0] !== '/o/member') { const came = at.came?.area === 'home' ? null : from(); if (came) return came; }
  const all = [...at.places, at.pathname].map(find); const own = all.find(found) ?? all.at(-1)!;
  return found(own) || own.kind !== 'app' || at.pathname === '/' || NOWHERE.includes(at.pathname) ? own : from() ?? own;
}
