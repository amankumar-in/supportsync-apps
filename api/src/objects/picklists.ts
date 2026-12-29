// Dropdown lists. Agencies can change any list that is not locked (Setup > Dropdown lists).
// Locked lists carry values that an outside standard or the software's own logic depends on.
import { CS_REASONS, OTHER_REASONS } from '../modules/casework/closing-reasons.js';
import { codesOf } from '../modules/exchange/schema.js';
import { RULES } from '../modules/programs/rule-catalog.js';
import { PLAN_SERVICES } from '../modules/programs/services-list.js';
import { definePicklist as list } from '../platform/registry.js';

const c = (value: string, label: string, color?: string, closed?: boolean) => ({ value, label, color, closed });
/** A sales stage: its chance of winning and where it counts in the forecast. */
const stage = (value: string, label: string, color: string, probability: number, forecast: 'pipeline' | 'best_case' | 'commit') => ({ value, label, color, probability, forecast });

// ----- Shared -----
list('us_state', 'State', ['AL','AK','AZ','AR','CA','CO','CT','DE','DC','FL','GA','HI','ID','IL','IN','IA','KS','KY','LA','ME','MD','MA','MI','MN','MS','MO','MT','NE','NV','NH','NJ','NM','NY','NC','ND','OH','OK','OR','PA','RI','SC','SD','TN','TX','UT','VT','VA','WA','WV','WI','WY'].map((s) => ({ value: s, label: s })), true);
list('new_lead_notice', 'Notice of a new care manager', [c('phone', 'Call'), c('text', 'Text message'), c('letter', 'Letter'), c('visit', 'At a visit'), c('portal', 'Member website')]);
list('priority', 'Priority', [c('low', 'Low', 'default'), c('normal', 'Normal', 'blue'), c('high', 'High', 'orange'), c('urgent', 'Urgent', 'red')]);
list('language', 'Language', ['English', 'Spanish', 'Mixteco', 'Vietnamese', 'Chinese (Traditional)', 'Chinese (Simplified)', 'Armenian', 'Russian', 'Farsi', 'Korean', 'Arabic', 'Tagalog', 'Hmong', 'Khmer', 'Punjabi', 'American Sign Language', 'Other']);
list('reminder_channel', 'Reminder channel', ['Text message', 'Email']);
// Locked: read by the sending rules. A kind of notice and how it would come; the member chooses, and it can only take notices away.
list('notice_choice', 'Notices turned off', [c('todo_text', 'To-dos by text'), c('todo_email', 'To-dos by email'), c('appointment_text', 'Appointments by text'), c('appointment_email', 'Appointments by email'), c('message_text', 'Messages by text'), c('message_email', 'Messages by email'), c('document_text', 'Documents by text'), c('document_email', 'Documents by email'), c('bill_text', 'Bills by text'), c('bill_email', 'Bills by email')], true);
list('contact_method', 'Contact method', ['Phone call', 'Text message', 'Email', 'Mail', 'In person', 'Video', { value: 'member_app', label: 'Member website' }, 'Through a helper']);
list('best_time', 'Best time to contact', ['Mornings', 'Afternoons', 'Evenings', 'Any time']);
list('emergency_order', 'Emergency contact order', [c('first', 'First'), c('second', 'Second')], true);
list('yes_no_unsure', 'Yes / No / Unsure', [c('yes', 'Yes'), c('no', 'No'), c('unsure', 'Unsure')], true);
list('county_ca', 'County', ['Santa Barbara', 'San Luis Obispo', 'Ventura', 'Kern', 'Los Angeles', 'Riverside', 'San Bernardino', 'Orange', 'San Diego', 'Monterey', 'Fresno', 'Other']);

// ----- CRM -----
list('org_type', 'Organization type', ['Managed care plan', 'Hospital', 'Clinic or medical group', 'Behavioral health provider', 'County agency', 'Community-based organization', 'Housing provider', 'School or district', 'Skilled nursing facility', 'Employer', 'Correctional facility', 'Probation or courts', 'Shelter', 'Food provider', 'Funder or foundation', 'Vendor', 'Other']);
list('org_relationship', 'Relationship', [c('prospect', 'Prospect'), c('referral_source', 'Referral source', 'green'), c('referral_partner', 'Referral partner', 'cyan'), c('payer', 'Payer', 'gold'), c('funder', 'Funder', 'blue'), c('vendor', 'Vendor'), c('former', 'Former partner', 'default')]);
// Locked: worked out by the software. A small count is never shown as a number to people without care access.
list('referral_volume', 'Referral volume', [c('none', 'None', 'default'), c('under_11', 'Fewer than 11', 'blue'), c('11_25', '11 to 25', 'cyan'), c('26_50', '26 to 50', 'green'), c('over_50', 'More than 50', 'green')], true);
list('org_tier', 'Tier', ['A (top partner)', 'B (active)', 'C (occasional)', 'D (dormant)']);
list('contact_type', 'Contact type', [c('professional', 'Professional contact'), c('referral_partner', 'Referral partner', 'cyan'), c('family', 'Family or helper', 'purple'), c('other', 'Other')]);
list('contact_role', 'Role at organization', ['Discharge planner', 'Social worker', 'Case manager', 'Care coordinator', 'Physician', 'Nurse', 'Program manager', 'Director or executive', 'Provider relations', 'Claims or billing', 'Eligibility worker', 'Probation officer', 'Housing navigator', 'Front desk', 'Other']);
list('lead_source', 'Source', ['Website form', 'Demo request', 'Phone call', 'Walk-in', 'Plan assignment file', 'Hospital referral', 'Provider referral', 'Community partner', 'Self-referral', 'Family or friend', 'Outreach event', 'Street outreach', 'Email', 'Fax', 'Social media', 'Member website', 'Other']);
list('lead_status', 'Lead status', [c('new', 'New', 'blue'), c('attempting', 'Attempting contact', 'gold'), c('contacted', 'Contacted', 'cyan'), c('qualified', 'Qualified', 'green'), { ...c('converted', 'Converted', 'green', true), outcome: 'won' }, { ...c('unqualified', 'Not eligible', 'default', true), outcome: 'lost' }, { ...c('lost', 'Could not reach', 'default', true), outcome: 'lost' }]);
// Locked: who may open a lead and what it becomes depend on the type.
list('lead_type', 'Lead type', [c('member', 'Prospective member', 'blue'), c('partner', 'Partner inquiry', 'purple')], true);
list('other_ecm', 'Other ECM provider', [c('reported', 'Reported, not reviewed', 'orange'), c('reviewed', 'Reviewed, may be contacted', 'green')], true);
list('lead_interest', 'Interests', ['Enhanced Care Management', 'Community Supports', 'Housing help', 'Behavioral health', 'Community health worker', 'Doula', 'Parenting class', 'Partnership', 'Other']);
list('opportunity_stage', 'Opportunity stage', [stage('identified', 'Identified', 'default', 10, 'pipeline'), stage('outreach', 'Outreach', 'blue', 20, 'pipeline'), stage('meeting', 'Meeting held', 'cyan', 40, 'pipeline'), stage('proposal', 'Proposal or application', 'gold', 60, 'best_case'), stage('negotiation', 'Contracting', 'orange', 80, 'commit'),
  { ...c('won', 'Won', 'green', true), outcome: 'won', probability: 100 }, { ...c('lost', 'Lost', 'red', true), outcome: 'lost', probability: 0 }]);
list('crm_request_type', 'Request type', [c('question', 'Question'), c('referral_status', 'Referral status'), c('problem', 'Problem', 'orange'), c('complaint', 'Complaint', 'red'), c('change', 'Change to agreement or package', 'purple'), c('other', 'Other')]);
list('crm_request_status', 'Request status', [c('open', 'Open', 'blue'), c('waiting', 'Waiting for the partner', 'gold'), { ...c('answered', 'Answered', 'green', true), outcome: 'won' }, c('closed', 'Closed', 'default', true)]);
list('gift_direction', 'Direction', [c('given', 'Given'), c('received', 'Received')], true);
list('gift_status', 'Review', [c('to_review', 'To review', 'orange'), c('reviewed', 'Reviewed', 'green', true)], true);
// Each value reads from the side of the record that has the role; "reverse" is what the other record shows.
const link = (label: string, reverse: string) => ({ value: label.toLowerCase().replace(/[^a-z0-9]+/g, '_'), label, reverse });
list('crm_relationship_role', 'Relationship', [link('Works at', 'Staff'), link('Discharge planner at', 'Discharge planner'), link('Billing contact for', 'Billing contact'), link('Board member of', 'Board member'), link('Guardian of', 'Has guardian'), link('Spouse or partner of', 'Spouse or partner of'), link('Parent of', 'Child of'), link('Sibling of', 'Sibling of'), link('Case worker of', 'Case worker'), link('Physician of', 'Physician'), link('Reports to', 'Manages'), link('Referred by', 'Referred'), link('Other', 'Other')]);
list('stage_result', 'Result', [c('open', 'Open', 'blue'), c('won', 'Won', 'green'), c('lost', 'Lost', 'default')], true);
list('forecast_category', 'Forecast category', [c('pipeline', 'Pipeline', 'default'), c('best_case', 'Best case', 'blue'), c('commit', 'Commit', 'green'), c('omitted', 'Omitted', 'default')], true);
list('opportunity_pipeline', 'Opportunity pipeline', [c('partnerships', 'Partnerships')]);
list('opportunity_type', 'Opportunity type', ['Plan contract', 'Referral partnership', 'Grant', 'County contract', 'Program expansion', 'Renewal', 'Other']);
list('lost_reason', 'Lost reason', ['No response', 'Chose another provider', 'Not eligible', 'Funding not available', 'Timing', 'Capacity', 'Other']);
list('campaign_type', 'Campaign type', ['Outreach event', 'Email', 'Text message', 'Mailer', 'Health fair', 'Provider visit', 'Webinar', 'Social media', 'Other']);
list('campaign_response', 'Campaign status of a person', [c('added', 'Added', 'default'), c('invited', 'Invited', 'blue'), c('responded', 'Responded', 'green'), c('attended', 'Attended', 'green'), c('declined', 'Declined', 'default')], true);
list('campaign_status', 'Campaign status', [c('planned', 'Planned'), c('active', 'Active', 'green'), c('completed', 'Completed', 'default', true), c('cancelled', 'Canceled', 'default', true)]);

// ----- Programs, payers -----
list('program_type', 'Program type', [c('ecm', 'Enhanced Care Management (ECM)'), c('cs', 'Community Supports'), c('chw', 'Community Health Worker'), c('doula', 'Doula'), c('asthma', 'Asthma remediation and education'), c('tcs', 'Transitional Care Services'), c('maternal', 'Maternal and perinatal'), c('medicare', 'Medicare care management'), c('ccm', 'Complex Care Management'), c('reentry', 'Justice-involved ECM after release'), c('prerelease', 'Justice-involved pre-release'), c('street', 'Field Medicine'), c('bh', 'Behavioral health'), c('capts', 'Parenting classes (CAPTS)'), c('foster', 'Foster care'), c('grant', 'Grant-funded program'), c('other', 'Other')]);
list('card_capture', 'Card capture', [c('camera', 'Camera'), c('file', 'Scanner or file')], true);
list('payer_type', 'Payer type', [c('medi_cal_mcp', 'Medi-Cal managed care plan'), c('medi_cal_ffs', 'Medi-Cal fee-for-service'), c('medicare_b', 'Medicare Part B'), c('medicare_advantage', 'Medicare Advantage'), c('county', 'County'), c('commercial', 'Commercial'), c('grant', 'Grant'), c('self_pay', 'Self-pay')], true);
list('coding_edits', 'National coding edits', [c('not_confirmed', 'Not confirmed: warn'), c('applies', 'The payer applies them: hold'), c('not_used', 'The payer does not use them')], true);
list('correction_method', 'Correction method', [c('electronic_replacement', 'Electronic replacement and void (837P frequency 7 and 8)'), c('payer_portal', 'Payer portal'), c('paper_form', 'Payer correction form'), c('not_confirmed', 'Not confirmed', 'orange')], true);
list('status_route', 'Referral status method', [c('return_file', 'Monthly return file'), c('portal', 'Plan’s provider portal'), c('secure_email', 'Secure email'), c('fax', 'Fax'), c('phone', 'Phone'), c('mail', 'Mail'), c('in_person', 'Handed over in person')], true);
list('claim_route', 'Claim submission method', [c('edi_837p', 'Electronic claim (837)'), c('portal', 'Payer portal entry'), c('invoice', 'Invoice'), c('paper', 'Paper claim form')], true);
list('active_status', 'Status', [c('active', 'Active', 'green'), c('inactive', 'Inactive', 'default')]);

// ----- Members -----
list('gender', 'Gender identity', ['Female', 'Male', 'Transgender female', 'Transgender male', 'Non-binary', 'Another gender', 'Declined to answer']);
list('sex_at_birth', 'Sex assigned at birth', [c('F', 'Female'), c('M', 'Male'), c('U', 'Unknown')], true);
list('name_prefix', 'Name prefix', ['Mr.', 'Mrs.', 'Ms.', 'Mx.', 'Dr.']);
list('sexual_orientation', 'Sexual orientation', ['Straight or heterosexual', 'Lesbian or gay', 'Bisexual', 'Another orientation', 'Do not know', 'Declined to answer']);
list('marital_status', 'Marital status', ['Never married', 'Married', 'Domestic partner', 'Separated', 'Divorced', 'Widowed', 'Declined to answer']);
list('pronouns', 'Pronouns', ['She/her', 'He/him', 'They/them', 'Other', 'Declined to answer']);
list('race', 'Race', ['American Indian or Alaska Native', 'Asian', 'Black or African American', 'Native Hawaiian or Pacific Islander', 'White', 'Other', 'Declined to answer']);
list('ethnicity', 'Ethnicity', ['Hispanic or Latino', 'Not Hispanic or Latino', 'Declined to answer']);
list('housing_status', 'Housing status', ['Housed', 'At risk of losing housing', 'Staying with others', 'Shelter', 'Unsheltered', 'Vehicle', 'Institution', 'Unknown']);
list('phone_type', 'Phone type', [c('mobile', 'Mobile'), c('home', 'Home'), c('work', 'Work'), c('shelter', 'Shelter or program'), c('other', 'Other')]);
list('identity_check_method', 'Identity verification method', [c('photo_id', 'Saw photo ID'), c('known_to_staff', 'Known to staff'), c('agency_records', 'Answers matched our records'), c('other', 'Other'), c('member_sent_it', 'The member sent it, signed in')]);
// California Family Code, the sections under which a minor consents to care alone (read 24 December 2026).
list('minor_consent_law', 'Minor consent law', [c('fc6924', 'Outpatient mental health (Family Code 6924, 12 and older)'), c('fc6925', 'Pregnancy (Family Code 6925)'), c('fc6926', 'Infectious and sexually transmitted disease (Family Code 6926, 12 and older)'), c('fc6927', 'Rape (Family Code 6927, 12 and older)'), c('fc6928', 'Sexual assault (Family Code 6928)'), c('fc6929', 'Drug and alcohol treatment (Family Code 6929, 12 and older)'), c('fc6930', 'Intimate partner violence (Family Code 6930, 12 and older)')]);
list('member_inactive_reason', 'Reason a member is inactive', [c('moved', 'Moved out of the area'), c('closed', 'Services ended'), c('unreachable', 'Unable to reach'), c('request', 'Asked to stop'), c('duplicate', 'Entered by mistake'), c('other', 'Other')]);
list('death_source', 'Source of death report', [c('family', 'Family or helper'), c('hospital', 'Hospital or provider'), c('plan', 'Health plan'), c('public_record', 'Public record'), c('other', 'Other')]);
list('member_status', 'Member status', [c('prospect', 'Prospect', 'default'), c('active', 'Active', 'green'), c('inactive', 'Inactive', 'default'), c('deceased', 'Deceased', 'default')]);
list('safety_flag', 'Safety flags', ['Confidential address', 'Do not leave voicemail', 'Do not send mail', 'Domestic violence concern', 'Visit in pairs', 'Interpreter needed', 'Hearing or vision support', 'No fixed address']);
list('relationship', 'Relationship to member', ['Parent', 'Legal guardian', 'Spouse or partner', 'Child', 'Sibling', 'Other relative', 'Friend', 'Conservator', 'Authorized representative', 'Foster parent', 'Social worker', 'Other']);

// ----- Referrals, episodes, outreach -----
list('referral_direction', 'Direction', [c('in', 'Received'), c('out', 'Sent')], true);
list('referral_origin', 'Origin', ['Plan assignment file', 'Plan portal', 'Hospital', 'Provider', 'Community partner', 'County', 'Self or family', 'Staff identified', 'Other']);
list('referral_arrival', 'Received via', ['Paper', 'Phone', 'Fax', 'In person', 'Email', 'Web form', 'Electronic file']);
list('referral_urgency', 'Type', [c('routine', 'Routine'), c('expedited', 'Expedited', 'red')], true);
list('decision_outcome', 'Intake decision', [c('declined', 'Declined by the agency'), c('referred_elsewhere', 'Referred elsewhere'), c('unable_to_contact', 'Unable to contact')], true);
list('referral_status', 'Referral status', [c('new', 'New', 'blue'), c('in_review', 'In review', 'gold'), c('waiting', 'Pending information', 'orange'), c('waitlisted', 'On the waitlist', 'purple'), c('converted', 'Accepted', 'green', true), c('declined', 'Not taken on', 'default', true), c('duplicate', 'Duplicate', 'default', true)]);
list('ecm_population', 'ECM population of focus', [
  c('homeless_adult', 'Adults and families experiencing homelessness'), c('homeless_child', 'Children and youth experiencing homelessness'),
  c('avoidable_utilization', 'At risk for avoidable hospital or ED use'), c('smi_sud_adult', 'Adults with serious mental health or substance use needs'),
  c('smi_sud_child', 'Children and youth with serious mental health or substance use needs'), c('justice_adult', 'Adults transitioning from incarceration'),
  c('justice_child', 'Youth transitioning from a youth correctional facility'), c('ltc_risk', 'Adults at risk of long-term care institutionalization'),
  c('nf_transition', 'Nursing facility residents transitioning to the community'), c('ccs', 'Children in CCS or CCS Whole Child Model with additional needs'),
  c('child_welfare', 'Children and youth involved in child welfare'), c('birth_equity', 'Birth equity: pregnant and postpartum people'),
], true);
list('registry_sharing', 'Immunization registry sharing', [c('share', 'Shared with other clinicians'), c('lock', 'Locked')], true);
list('member_group_of', 'Group of', [c('member', 'Members'), c('contact', 'Contacts'), c('lead', 'Leads'), c('organization', 'Organizations')], true);
list('member_group_kind', 'How records are added', [c('picked', 'By hand'), c('rules', 'By rules')], true);
list('employment_status', 'Employment status', ['Employed full time', 'Employed part time', 'Self-employed', 'Looking for work', 'Not working', 'Unable to work', 'Student', 'Retired']);
list('episode_stage', 'Stage', [c('referral', 'Referral', 'blue'), c('outreach', 'Outreach', 'gold'), c('enrolled', 'Enrolled', 'green'), c('closing', 'Closing', 'orange'), c('closed', 'Closed', 'default', true)], true);
list('referral_type', 'Referral type', [c('community', 'Community referral'), c('plan', 'Identified by the plan')], true);
list('referrer_kind', 'Referring individual relationship', [c('medical', 'Medical provider'), c('social', 'Social services provider'), c('family', 'Member or family'), c('other', 'Other')], true);
list('not_enrolled_reason', 'Not enrolled because', [c('declined', 'The member declined'), c('excluded', 'The member is excluded from ECM')], true);
// DHCS code lists of the Community Supports return file, with the state's words.
for (const [key, label] of [['cs_discontinue', 'Community Supports discontinuation reason'], ['tr_household', 'Transitional Rent household'], ['tr_pof', 'Transitional Rent population of focus']] as const) list(key, label, codesOf(key).map((x) => c(x.code, `${x.code} ${x.meaning}`)), true);
list('participation_basis', 'Who agreed', [c('adult_self', 'The adult member'), c('minor_self', 'The minor member, under a law that allows it'), c('guardian', 'Parent or guardian'), c('conservator', 'Conservator'), c('court_order', 'Court order')], true);
list('school_status', 'School status', [c('full_time', 'Full time'), c('part_time', 'Part time'), c('not_enrolled', 'Not enrolled')]);
// The five state values (MEMB-201). The state's word for the third is "Enrolled", and the plan's file says so; here a member agrees first and is enrolled later, so the word is the one for what happened. "Referral loop closed" is kept only so that older records read; nothing sets it now.
list('engagement_status', 'Engagement status', [c('pending', 'Pending outreach'), c('outreach_initiated', 'Currently in outreach'), c('accepted', 'Agreed to take part'), c('declined', 'Declined'), c('excluded', 'Excluded'), c('loop_closed', 'Referral loop closed')], true);
list('outreach_method', 'Outreach method', [c('in_person', 'In person'), c('phone', 'Phone call'), c('text', 'Text message'), c('email', 'Email'), c('mail', 'Mail'), c('video', 'Video'), c('street', 'Street outreach'), c('collateral', 'Through a provider or family'), c('mass', 'Mass communication (not billable)')]);
// How a contact through a provider or family took place: it decides whether the state counts it as In-Person or Telephonic/electronic (MEMB-182).
list('contact_took_place', 'Contact method', [c('in_person', 'In person'), c('phone', 'By phone'), c('electronic', 'Electronic (video, text or email)')], true);
list('outreach_outcome', 'Outreach outcome', [c('reached', 'Reached', 'green'), c('reached_helper', 'Reached helper or family', 'cyan'), c('left_message', 'Left message', 'gold'), c('no_answer', 'No answer', 'default'), c('wrong_number', 'Wrong or disconnected number', 'red'), c('not_home', 'Not at location', 'default'), c('declined', 'Declined services', 'red'), c('do_not_call', 'Asked not to be called', 'red'), c('booked', 'Appointment booked', 'green'), c('refused_contact', 'Refused contact', 'red'), c('other', 'Other', 'default'), c('deceased', 'Member deceased', 'default')]);
list('emancipated_basis', 'Emancipation basis', [c('marriage', 'Married, also if the marriage has ended'), c('active_duty', 'Active military duty'), c('court', 'Declared emancipated by a court')], true);
list('declined_by', 'Who decided', [c('member', 'The member'), c('representative', 'An authorized representative')], true);
list('place_of_service', 'Place of service', [c('02', '02 Telehealth, not in home'), c('10', '10 Telehealth in member home'), c('03', '03 School'), c('04', '04 Homeless shelter'), c('11', '11 Office'), c('12', '12 Home'), c('13', '13 Assisted living'), c('15', '15 Mobile unit'), c('16', '16 Temporary lodging'), c('21', '21 Inpatient hospital'), c('23', '23 Emergency room'), c('27', '27 Outreach site or street'), c('31', '31 Skilled nursing facility'), c('53', '53 Community mental health center'), c('99', '99 Other')], true);
list('auth_status', 'Authorization status', [c('draft', 'Not sent', 'default'), c('proposed', 'From plan file, not confirmed', 'gold'), c('submitted', 'Submitted', 'blue'), c('pended', 'Pended by plan', 'gold'), c('approved', 'Approved', 'green'), c('partial', 'Partly approved', 'orange'), c('denied', 'Denied', 'red'), c('expired', 'Expired', 'default'), c('withdrawn', 'Withdrawn', 'default'), c('replaced', 'Replaced', 'default'), c('cancelled', 'Canceled', 'default')], true);
list('auth_type', 'Authorization type', [c('outreach', 'Outreach (before enrollment)'), c('initial', 'Initial'), c('reauthorization', 'Reauthorization'), c('presumptive', 'Streamlined (formerly presumptive)'), c('extension', 'Extension'), c('community_supports', 'Community Supports')]);
list('auth_evidence', 'Evidence source', [c('portal', 'Plan portal'), c('letter', 'Letter or fax'), c('plan_file', 'Health plan file'), c('electronic', 'Electronic answer (278)'), c('phone', 'Phone, with a reference')], true);
list('auth_flag_state', 'Status', [c('open', 'Open', 'gold'), c('linked', 'Linked', 'green', true), c('cleared', 'Cleared', 'default', true)], true);
list('auth_flag_why', 'Reason', [c('none', 'No authorization', 'red'), c('dates', 'Outside the dates', 'orange'), c('units', 'Units used up', 'orange'), c('pending', 'Request with the plan', 'blue')], true);
list('auth_flag_basis', 'Basis', [c('plan_rule', 'Plan rule'), c('plan_answer', 'Plan’s answer'), c('not_billed', 'Not billed')], true);
/** Where the member stands when services end. An agency changes this list. */
list('episode_disposition', 'Disposition', [c('completed', 'Completed, no further services'), c('transferred', 'Transferred to another provider'), c('lower_care', 'Moved to a lower level of care'), c('higher_care', 'Moved to a higher level of care'), c('referred', 'Referred to other services'), c('left', 'Left before completion'), c('no_contact', 'Lost to contact'), c('moved', 'Moved away'), c('custody', 'In custody'), c('deceased', 'Deceased'), c('other', 'Other')]);
list('closure_reason', 'Reason services ended', [
  c('1', '1 Member met care plan goals'), c('2', '2 Member is ready to transition to a lower level of care'), c('3', '3 Member no longer wishes to receive services'),
  c('4', '4 Unable to connect after multiple attempts'), c('5', '5 Member is incarcerated'), c('6', '6 Member declined to participate'),
  c('7', '7 Member enrolled in a duplicative program'), c('8', '8 Member lost Medi-Cal coverage'), c('9', '9 Member switched health plans'),
  c('10', '10 Member moved out of the county'), c('11', '11 Member moved out of the country'), c('12', '12 Unsafe behavior or environment'),
  c('13', '13 Member not reauthorized'), c('14', '14 Member is deceased'), c('15', '15 Other'),
  // Community Supports has its own state codes, and other programs a list of their own (casework/closing-reasons.ts).
  ...CS_REASONS.map((r) => c(r.code, `${r.code.slice(2)} ${r.label} (Community Supports)`)), ...OTHER_REASONS.map((r) => c(r.code, r.label)),
], true);

// ----- Notes and tasks -----
// The contact types of the owner's list (CLIN-017). The stored values of the earlier names are kept; an agency renames, adds or retires types in Picklists.
list('program_document', 'Documents a case needs', [c('ascmi', 'ASCMI consent'), c('privacy_notice', 'Notice of privacy practices'), c('services', 'Consent for services'), c('release_of_information', 'Release of information'), c('electronic_records', 'Electronic records and signatures'), c('text_messaging', 'Text messages'), c('telehealth', 'Telehealth'), c('photo_id', 'Identification'), c('insurance_card', 'Insurance card'), c('referral', 'Referral')], true);
list('note_type', 'Note type', [c('outreach', 'Outreach attempt'), c('successful_outreach', 'Successful outreach'), c('assessment', 'Assessment work'), c('care_plan', 'Care plan work'), c('care_coordination', 'Provider coordination'), c('accompaniment', 'Accompaniment'), c('transition_of_care', 'Transition support'), c('collateral_contact', 'Collateral contact'), c('member_engagement', 'Member engagement'), c('home_visit', 'Home visit'), c('phone_contact', 'Phone contact'), c('crisis', 'Crisis'), c('group_session', 'Group session'), c('dyadic', 'Dyadic service'), c('family_therapy', 'Family therapy'), c('supervision', 'Supervision'), c('case_conference', 'Case conference'), c('administrative', 'Administrative'), c('other', 'Other')]);
/** Care for a child together with a parent or caregiver, and family therapy, are two services. A code belongs to one of them (PROG-231). */
list('family_work', 'Family service', [c('dyadic', 'Dyadic service'), c('family_therapy', 'Family therapy')], true);
list('note_status', 'Note status', [c('draft', 'Draft', 'default'), c('pending_cosign', 'Pending co-signature', 'gold'), c('signed', 'Signed', 'green'), c('amended', 'Amended', 'cyan'), c('superseded', 'Superseded', 'default'), c('entered_in_error', 'Entered in error', 'red'), c('closed_unsigned', 'Closed, never signed', 'default')], true);
list('ecm_core_service', 'ECM core service', [c('outreach', 'Outreach and engagement'), c('assessment', 'Comprehensive assessment and care management plan'), c('coordination', 'Enhanced coordination of care'), c('health_promotion', 'Health promotion'), c('transitional', 'Comprehensive transitional care'), c('family_supports', 'Member and family supports'), c('community_referral', 'Coordination of and referral to community and social support services')], true);
list('task_status', 'Task status', [c('open', 'To do', 'blue'), c('in_progress', 'In progress', 'gold'), c('waiting', 'Waiting', 'orange'), c('done', 'Done', 'green', true), c('cancelled', 'Canceled', 'default', true)]);
list('tag_color', 'Color', [c('blue', 'Blue', 'blue'), c('cyan', 'Cyan', 'cyan'), c('green', 'Green', 'green'), c('gold', 'Gold', 'gold'), c('orange', 'Orange', 'orange'), c('red', 'Red', 'red'), c('magenta', 'Magenta', 'magenta'), c('purple', 'Purple', 'purple'), c('geekblue', 'Indigo', 'geekblue'), c('default', 'Gray', 'default')], true);
list('task_subject', 'Standard task subject', ['Missing service code', 'Schedule the member', 'Call the member back', 'Request records', 'Verify eligibility', 'Follow up on authorization', 'Collect a signature']);
list('task_type', 'Task category', ['To-do', 'Call', 'Follow-up', 'Review', 'Signature needed', 'Document needed', 'Deadline', 'Eligibility check', 'Authorization', 'Billing', 'Outreach attempt', 'Other']);

// ----- Billing -----
list('payment_basis', 'Payment basis', [c('per_unit', 'Per unit'), c('per_encounter', 'Per encounter'), c('per_diem', 'Per day'), c('case_rate_month', 'Monthly case rate (per member per month)'), c('case_rate_authorization', 'One-time case rate (per member per authorization)'), c('flat', 'Flat amount'), c('capitation', 'Capitation (per member per month, paid apart from claims)'), c('encounter_only', 'Encounter only (reported, not paid)')], true);
list('unit_rule', 'Unit rule', [c('encounter', 'One unit per encounter or attempt'), c('per_15_any', '15-minute units, any part counts (1 to 15 minutes = 1)'), c('per_15_rule_of_8', '15-minute units, 8-minute rule'), c('per_hour', 'Hourly'), c('per_day', 'Daily'), c('per_month', 'Monthly')], true);
list('staff_classification', 'Staff classification', [c('clinical', 'Clinical'), c('non_clinical', 'Non-clinical')], true);
list('line_status', 'Charge status', [c('ready', 'Ready to bill', 'green'), c('held', 'On hold', 'orange'), c('non_billable', 'Not billable', 'default'), c('encounter_only', 'Encounter only', 'cyan'), c('on_claim', 'On a claim', 'blue'), c('paid', 'Paid', 'green', true), c('denied', 'Denied', 'red'), c('written_off', 'Written off', 'default', true), c('member_bill', 'Billed to the member', 'purple')], true);
list('hold_reason', 'Hold reason', [c('sharing_limit', 'The member limited sharing'), 'Note not signed', 'No authorization', 'Authorization units used up', 'Outside authorization dates', 'Authorization to link', 'Coding edit', 'Coverage not verified', 'Invalid diagnosis', 'Coverage inactive on date of service', 'Missing diagnosis', 'Missing staff classification', 'Possible duplicate', 'Possible overlap with another program', 'Rate not set', 'Past timely filing', 'Supervisor review', 'Other', c('benefit_limit', 'Benefit limit'), c('staff_classification_unverified', 'Staff classification unverified'), c('trainee_review', 'Trainee review'), c('unit_rule_unconfirmed', 'Unit rule unconfirmed'), c('units_to_confirm', 'Units to confirm'), c('duration_missing', 'Duration missing'), c('place_of_service_unmapped', 'Check where it took place'), c('setup_incomplete', 'Setup incomplete'), c('eligibility_conflict', 'Eligibility conflict'), c('share_of_cost_unmet', 'Share of cost not met'), c('no_mapping', 'No procedure code'), c('pending_authorization', 'Pending authorization'), c('member_not_enrolled', 'Member not enrolled'), c('funding_source_conflict', 'Funding source conflict'), c('no_published_code', 'No published code'), c('medicare_id', 'Medicare ID missing or wrong'), c('medicare_enrollment', 'Medicare enrollment'), c('supervising_provider', 'Supervising provider'), c('payer_rule_missing', 'Payer rule not entered'), c('abn', 'Advance Beneficiary Notice'), c('bill_medicare_first', 'Bill Medicare first'), c('monthly_time', 'Monthly time not met'), c('initiating_visit', 'Initiating visit or consent'), c('participation_evidence', 'Attendance not signed or verified'), c('plan_variation_unconfirmed', 'Plan variation not confirmed'), c('provider_credential_expired', 'Provider credential expired'), c('provider_not_enrolled', 'Provider not enrolled with payer'), c('worker_qualification', 'Staff qualification'), c('sensitive_disclosure', 'Disclosure review'), c('edition_review', 'Code edition review'), c('agency_rule', 'Agency rule'), c('payer_problem', 'Payer problem'), c('waiting_for_answer', 'Waiting for an answer')]);
list('follow_up_reason', 'Follow-up reason', ['Waiting for the payer', 'Corrected claim sent', 'Records requested', 'Payer asked for more information', 'Appeal or dispute', 'Payment expected', 'Waiting for the member', 'Other']);
list('member_category', 'Member category', ['Standard', 'High need', 'Self-pay', 'Grant funded', 'Staff or family of staff', 'Other']);
list('referral_reason', 'Referral reason', ['Homelessness or housing', 'Behavioral health', 'Substance use', 'Chronic illness', 'Frequent hospital or emergency visits', 'Release from custody', 'Pregnancy or after birth', 'Child welfare', 'Long-term care need', 'Food or basic needs', 'Other']);
list('billing_rule_category', 'Billing rule category', ['Coding', 'Documentation', 'Authorization', 'Eligibility', 'Provider', 'Service limits', 'Duplicate or overlap', 'Payer requirement', 'Scheduling', 'Other']);
list('non_billable_reason', 'Non-billable reason', ['Mass communication (not outreach)', c('no_contact_consent', 'No consent for this way of contact'), 'Entered in error', 'Duplicate of another charge', 'Paid by a grant or county contract', 'Service not covered by the payer', 'Documentation does not support billing', 'Member not eligible on the date', 'Past the filing deadline', c('no_claim', 'Kept for the record, no claim'), 'Other']);
list('claim_status', 'Claim status', [c('draft', 'Draft', 'default'), c('approved', 'Approved to send', 'cyan'), c('submitted', 'Sent', 'blue'), c('accepted', 'Accepted for processing', 'geekblue'), c('rejected', 'Rejected', 'red'), c('adjudicated', 'Processed by payer', 'gold'), c('closed', 'Closed', 'green', true), c('voided', 'Voided', 'default', true), c('superseded', 'Replaced', 'default', true)], true);
list('claim_decision', 'Payer’s decision', [c('denied', 'Denied', 'red'), c('partly_paid', 'Partly paid', 'gold'), c('not_paid', 'Not paid', 'red')], true);
list('claim_accident', 'Related to', [c('auto', 'Auto accident'), c('employment', 'Employment'), c('other', 'Other accident')], true);
list('claim_epsdt_referral', 'EPSDT referral', [c('AV', 'Referral not used'), c('S2', 'Under treatment'), c('ST', 'New services requested'), c('NU', 'Not referred')], true);
list('claim_special_program', 'Special program', [c('02', 'Physically Handicapped Children’s Program'), c('03', 'Special Federal Funding'), c('05', 'Disability'), c('09', 'Second opinion or surgery')], true);
list('claim_frequency', 'Claim type', [c('1', 'Original'), c('7', 'Replacement'), c('8', 'Void')], true);
list('claim_form', 'Claim form', [c('837p', 'Professional (837P / CMS-1500)'), c('837i', 'Institutional (837I / UB-04)'), c('invoice', 'Invoice')], true);
list('submission_status', 'Submission status', [c('drafted', 'Prepared'), c('transmitted', 'Sent', 'blue'), c('received', 'Received (999)', 'cyan'), c('accepted', 'Accepted for processing (277CA)', 'green'), c('rejected', 'Rejected', 'red'), c('test', 'Test file only', 'gold'), c('simulated', 'Simulated, not sent', 'gold'), c('withdrawn', 'Recorded by mistake'), c('cancelled', 'Batch cancelled')], true);
list('remit_status', 'Remittance status', [c('new', 'New', 'blue'), c('posting', 'Being posted', 'gold'), c('posted', 'Posted, awaiting deposit', 'cyan'), c('reconciled', 'Reconciled', 'green', true), c('variance', 'Does not match deposit', 'red')], true);
list('remit_source', 'Remittance source', [c('835', 'Electronic remittance (835)'), c('manual', 'Entered by hand'), c('import', 'Imported file'), c('roster', 'Payment roster')], true);
list('work_item_type', 'Work item type', [c('rejection', 'Rejection'), c('denial', 'Denial'), c('underpayment', 'Underpayment'), c('dispute', 'Dispute'), c('appeal', 'Appeal'), c('overpayment', 'Overpayment'), c('no_response', 'No response from payer')]);
list('work_item_status', 'Work item status', [c('open', 'Open', 'blue'), c('working', 'In progress', 'gold'), c('resubmitted', 'Corrected and resent', 'cyan'), c('appealed', 'Appealed', 'orange'), c('resolved', 'Resolved', 'green', true), c('written_off', 'Written off', 'default', true)]);
list('eligibility_window', 'An eligibility check covers', [c('service_date', 'The dates the payer answered for'), c('same_day', 'The day it was asked about'), c('same_month', 'The whole month')], true);
list('enrollment_state', 'Enrollment', ['Requested', 'Approved', 'Rejected']);
list('denial_root_cause', 'Root cause', ['Eligibility', 'Authorization', 'Coding', 'Duplicate', 'Timely filing', 'Missing information', 'Provider enrollment', 'Coordination of benefits', 'Medical necessity', 'Payer error', 'Other']);
list('payment_batch_status', 'Batch status', [c('open', 'Open', 'gold'), c('posted', 'Posted', 'green')], true);
list('payment_batch_from', 'From', [c('payer', 'Payer'), c('member', 'Member')], true);
list('payment_method', 'Payment method', ['Electronic funds transfer', 'Check', 'Card', 'Cash', 'Other']);

// Electronic data interchange (docs/research/edi-direct-connections.md): direct connections first, clearinghouses optional.
list('edi_upload_way', 'Upload method', [c('file', 'The file itself (PUT)'), c('form', 'A form with a file field (POST)')], true);
list('edi_route', 'Submission method', [c('sftp', 'Direct: secure file transfer with the payer'), c('ftps', 'Direct: encrypted FTP (FTPS)'), c('https', 'Direct: upload over HTTPS'), c('core', 'Direct: real-time HTTPS (CAQH CORE)'), c('stedi', 'Stedi clearinghouse (optional)'), c('availity', 'Availity clearinghouse (optional)'), c('manual', 'Payer portal (manual)')], true);
list('edi_transaction', 'Transaction', [c('270', 'Eligibility (270/271)'), c('276', 'Claim status (276/277)'), c('278', 'Authorization (278)'), c('837p', 'Professional claims (837P)'), c('837i', 'Institutional claims (837I)'), c('ack', 'Acknowledgments (999, 277CA)'), c('835', 'Payments (835)'), c('834', 'Enrollment (834)'), c('mif', 'Member Information File'), c('rtf', 'Return file and outreach tracker')], true);
list('x12_id_qualifier', 'ID type', [c('ZZ', 'ZZ Mutually defined'), c('30', '30 Federal tax ID'), c('01', '01 DUNS'), c('XX', 'XX NPI (GS only)')], true);
list('x12_usage', 'Usage', [c('T', 'Test'), c('P', 'Production')], true);


list('incident_to_reporting', 'Incident-to reporting', [c('supervisor_as_rendering', 'Supervising provider as rendering provider'), c('rendering_plus_supervisor', 'Rendering provider plus supervising provider')], true);

// ----- Program rules and the services an agency may give (modules/programs) -----
list('program_rule_key', 'Rule', RULES.map((r) => c(r.key, r.label)), true);
list('rule_status', 'Status', [c('not_confirmed', 'Not confirmed', 'orange'), c('confirmed', 'Confirmed', 'green')], true);
// The services a health plan or county may contract the agency for. The 14 pre-approved Community Supports, Transitional Rent and the preventive benefits (DHCS Community Supports Policy Guide; provider manual).
list('plan_service', 'Service', PLAN_SERVICES.map((x) => c(x.key, x.label)), true);
list('service_mode', 'Service delivery method', [c('referral_only', 'Referral only', 'default'), c('direct', 'Given by the agency', 'green'), c('subcontract', 'Given by a subcontractor', 'cyan')], true);
list('plan_offer', 'In the plan’s list', [c('offered', 'Offered', 'green'), c('from_date', 'Offered from a later date', 'gold'), c('blank', 'Left blank', 'default')], true);
list('participation_status', 'Participation', [c('pending', 'Application pending', 'gold'), c('waitlisted', 'Waitlisted', 'orange'), c('active', 'Active', 'green'), c('suspended', 'Suspended', 'red'), c('expired', 'Expired', 'default')], true);
list('delivery_outcome', 'Outcome', [c('delivered', 'Delivered', 'green'), c('partial', 'Partly delivered', 'gold'), c('cancelled', 'Canceled', 'default'), c('refused', 'Refused by the member', 'orange')], true);
list('delivery_unit', 'Unit', [c('visit', 'Visits'), c('day', 'Days'), c('meal', 'Meals'), c('hour', 'Hours'), c('quarter_hour', '15 minutes'), c('month', 'Months'), c('item', 'Items'), c('dollar', 'Dollars')], true);
list('transfer_status', 'Status', [c('requested', 'With the plan', 'blue'), c('accepted', 'Accepted', 'green'), c('rejected', 'Not accepted', 'red'), c('done', 'Transferred', 'green', true), c('restored', 'Stayed in the first program', 'default', true)], true);
list('custody_status', 'Status', [c('in_custody', 'In custody', 'gold'), c('released', 'Released', 'green', true), c('transferred', 'Moved to another facility', 'default', true)], true);
list('custody_facility_type', 'Facility type', [c('jail', 'County jail'), c('prison', 'State prison'), c('youth', 'Youth correctional facility'), c('unknown', 'Not known')], true);
list('facility_ready', 'Published status', [c('live', 'Live', 'green'), c('approved', 'Approved, not live', 'gold'), c('not_live', 'Not live', 'default')], true);
list('county_auth_status', 'Status', [c('received', 'To verify', 'gold'), c('active', 'Active', 'green'), c('superseded', 'Earlier version', 'default', true), c('closed', 'Closed', 'default', true)], true);
list('county_extension_status', 'Extension', [c('requested', 'Requested', 'blue'), c('approved', 'Approved', 'green'), c('denied', 'Denied', 'red')], true);
list('remediation_status', 'Status', [c('proposed', 'Proposed', 'default'), c('approved', 'Approved', 'blue'), c('partial', 'Partly delivered', 'gold'), c('delivered', 'Delivered', 'green', true), c('cancelled', 'Canceled', 'default', true)], true);
list('delivery_type', 'Delivery type', [c('managed_care', 'Managed care benefit'), c('preventive', 'Preventive benefit'), c('ffs', 'Fee-for-service'), c('county', 'County contract'), c('grant', 'Grant'), c('other', 'Other')]);
list('program_research', 'Statewide rules', [c('researched', 'Researched', 'green'), c('partly', 'Partly researched', 'gold'), c('not_researched', 'Not yet researched', 'default')], true);
list('cs_engagement', 'Community Supports status', [c('pending', 'Pending Outreach'), c('outreach', 'Currently in Outreach', 'gold'), c('delivering', 'Currently Delivering Service', 'green'), c('discontinued', 'Services Discontinued', 'default', true)], true);
/** The agency's own finer steps inside a stage. The stage and the state's engagement status underneath never change with them. */
list('episode_sub_status', 'Episode sub-status', [c('waiting_records', 'Waiting for records'), c('waiting_member', 'Waiting for the member'), c('waiting_plan', 'Waiting for the plan'), c('paused', 'Paused')]);
