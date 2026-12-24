// The six program pages.
import { PROGRAMS } from '../layout.mjs'
import { av, bed, card, caps, deep, dot, faq, hero, i, last, line, photo, related, rows, steps, tag } from '../parts.mjs'
import { productLink } from './product.mjs'

const page = (n, { title, description, h1, lead, tone, img, alt, height = 867, over, sections, questions, also, end }) => ({
  path: PROGRAMS[n][0], title: `${title} | SupportSync`, description,
  body: [
    hero({ tone, kicker: PROGRAMS[n][2], h1, lead, art: `<div class="ph-photo ph-photo-${n}">${photo(img, alt, height, '(max-width: 900px) 100vw, 660px', 'fetchpriority="high"')}<div class="ph-over ui" aria-hidden="true">${over}</div></div>` }),
    ...sections, faq(questions), related('SupportSync for your program', also.map(productLink)), last(...end),
  ].join('\n'),
})

export default [
  page(0, {
    title: 'Enhanced Care Management software',
    description: 'ECM software for California providers: outreach, enrollment, assessments, care plans, monthly services, and health plan reporting.',
    h1: 'Enhanced Care Management software',
    lead: 'Manage ECM from the first referral to graduation. SupportSync keeps outreach, assessments, care plans, and services together, and prepares the information your health plans ask for.',
    tone: 'mist', img: 'veteran-at-home', alt: 'An older man in a veteran cap listening to a visitor in his living room',
    over: `<div class="ui-row"><b>Darnell White</b>${tag('green', 'Enrolled')}</div><small>Enhanced Care Management</small><p class="over-line">${i('calendar-check')}Last contact Dec 22</p><p class="over-line">${i('clipboard-list')}Care plan review due Jan 8</p>`,
    sections: [
      steps('Manage each step of ECM', '', [
        ['Referral and outreach', 'Check eligibility and Population of Focus, assign a lead care manager, and log every outreach attempt.'],
        ['Enrollment and assessment', 'Record the member’s agreement and complete the assessment on your form or the health plan’s form.'],
        ['Care plan and services', 'Set goals with the member, document each contact, and coordinate with their other providers.'],
        ['Reporting and transition', 'Prepare health plan files, bill for services, and plan the move to a lower level of care.'],
      ]),
      deep({
        h2: 'See which members need a contact this month', tone: 'plain',
        text: 'Care managers and supervisors can see the last contact, the next visit, and overdue work for every member. Find members without a contact before the month ends.',
        list: ['Caseloads by care manager', 'In-person and phone contacts', 'Overdue assessments and care plan reviews'],
        art: bed('navy', 'tl', card('Priya Nair’s caseload', '42 members', rows([
          [av(1, 'RM'), 'Rosa Medina', 'Home visit Dec 21', tag('green', 'Contacted')],
          [av(4, 'DW'), 'Darnell White', 'Home visit Dec 22', tag('green', 'Contacted')],
          [av(3, 'HP'), 'Hector Pineda', 'Last contact Nov 24', tag('red', 'No contact in Dec')],
          [av(5, 'EC'), 'Elena Cruz', 'Video visit Dec 28', tag('blue', 'Scheduled')],
        ]))),
      }),
      deep({
        h2: 'Complete health plan forms from the member record', flip: true, tone: 'mist',
        text: 'CenCal Health’s ECM forms are included. SupportSync fills in what is already in the member record, and your staff complete, review, and sign the form.',
        list: ['Information from the assessment and member record', 'A list of questions still to answer', 'Forms for each health plan you work with'],
        art: `<div class="pc pc-big ui" aria-hidden="true"><div class="ui-row pc-head"><h4>ECM authorization request</h4><small>CenCal Health</small></div><div class="ff"><p><small>Member name</small><b>Hector Pineda</b></p><p><small>Date of birth</small><b>Mar 14, 1961</b></p><p class="wide"><small>Lead care manager</small><b>Priya Nair</b></p><p class="wide todo"><small>Population of Focus</small><b>Choose one or more</b></p></div><div class="pc-foot"><span class="ui-btn ui-btn-main">Continue</span><small>2 questions left</small></div></div>`,
      }),
    ],
    questions: [
      ['Does SupportSync support all ECM Populations of Focus?', 'Yes. You can record adult and child Populations of Focus and set up the ones your agency serves.'],
      ['Can we manage ECM and Community Supports together?', 'Yes. A member can be enrolled in both. Each program keeps its own care team, authorization, and billing within one member record.'],
      ['Can we work with more than one health plan?', 'Yes. Set up the forms, files, authorization rules, and billing for each health plan.'],
    ],
    also: ['referrals', 'ehr', 'billing'],
    end: ['See SupportSync for ECM', 'We’ll go through a sample member from referral to billing.'],
  }),

  page(1, {
    title: 'Community Supports software',
    description: 'Manage authorizations, service delivery, documentation, and billing for housing, meals, and other Medi-Cal Community Supports.',
    h1: 'Community Supports software',
    lead: 'Track authorizations, document services, and bill for housing, meals, and the other Community Supports you provide.',
    tone: 'blush', img: 'new-home-keys', alt: 'A hand holding house keys in front of an open door',
    over: `<div class="ui-row"><b>James Tran</b>${tag('amber', 'Ends Jan 15')}</div><small>Housing navigation</small><p class="over-line">${i('key')}Lease signing Jan 4</p><p class="over-line">${i('hand-coins')}Deposit request approved</p>`,
    sections: [
      `<section class="svc"><div class="wrap svc-row"><h2>Set up each service you provide</h2><ul>${['Housing transition navigation', 'Housing deposits', 'Housing tenancy and sustaining services', 'Medically tailored meals', 'Asthma remediation', 'Recuperative care', 'Short-term post-hospitalization housing', 'Respite services', 'Day habilitation', 'Personal care and homemaker services', 'Home modifications', 'Assisted living transitions', 'Community or home transitions', 'Sobering centers'].map((t) => `<li>${t}</li>`).join('')}</ul></div></section>`,
      deep({
        h2: 'Document each delivery', tone: 'navy',
        text: 'Plan recurring meals and other deliveries, record who received them, and keep signatures and photos with the order. Missed deliveries go to your staff for follow-up.',
        list: ['Recurring orders and delivery schedules', 'Signatures, photos, and receipts', 'Delivered items matched with the authorization'],
        art: `<div class="pc pc-big ui" aria-hidden="true"><div class="ui-row pc-head"><h4>Deliveries, December 23</h4><small>Medically tailored meals</small></div>${rows([
          [dot('circle-check', 'ok'), 'Samuel Flores', '14 meals, signed at 11:20 AM', tag('green', 'Delivered')],
          [dot('circle-check', 'ok'), 'Ruth Coleman', '14 meals, photo at 11:45 AM', tag('green', 'Delivered')],
          [dot('triangle-alert', 'warm'), 'Peter Ngo', 'No one was home', '<span class="ui-btn">Reschedule</span>'],
        ])}</div>`,
      }),
      deep({
        h2: 'Manage housing services from search to move-in', flip: true,
        text: 'Keep the housing plan, household members, applications, and documents in the member record. Track deposits and other costs against the approved amount.',
        list: ['Housing applications and landlord contacts', 'Move-in costs and receipts', 'Tenancy support after move-in'],
        art: bed('blush', 'bl', card('Housing plan', 'James Tran', line([
          ['done', 'Housing assessment', 'Oct 6'],
          ['done', 'Documents collected', 'ID, income, and rental history'],
          ['done', 'Application approved', 'One-bedroom apartment, Dec 17'],
          ['now', 'Lease signing', 'Jan 4, with Marcus Reed', tag('amber', 'Next')],
          ['next', 'First tenancy visit', 'Within two weeks of move-in'],
        ]))),
      }),
    ],
    questions: [
      ['Can we add a Community Support later?', 'Yes. You can add a service with its own forms, authorization rules, and billing codes when you start to offer it.'],
      ['How does billing work for services with different units?', 'Each service can be billed in its own unit, such as 15 minutes, a day, a meal, or an item. SupportSync counts units from the services you document.'],
      ['Can we track lifetime limits?', 'Yes. For services with a lifetime limit, such as asthma remediation, SupportSync shows what has been used and what is left based on the records your agency has.'],
    ],
    also: ['eligibility', 'billing', 'referrals'],
    end: ['See SupportSync for Community Supports', 'Tell us which services you provide, and we’ll show you how they are set up.'],
  }),

  page(2, {
    title: 'Community health worker software',
    description: 'Software for community health worker programs: visits, recommendations, plans of care, unit limits, groups, and Medi-Cal billing.',
    h1: 'Software for community health worker programs',
    lead: 'Document visits, keep recommendations on file, and track units, so that your community health workers can spend their time with members.',
    tone: 'navy', img: 'neighbors-talking', alt: 'A woman listening to an older man outdoors',
    over: `<div class="ui-row"><b>Karen Boyd</b><small>Dec 23</small></div><small>Health education visit, 45 minutes</small><p class="over-line">${i('check')}Recommendation on file</p><p class="over-line">${i('receipt-text')}2 units ready to bill</p>`,
    sections: [
      caps('Tools for community health workers', [
        ['map-pin', 'Outreach', 'Plan health fairs and other outreach events, and turn new contacts into leads and referrals.'],
        ['file-check', 'Recommendations', 'Keep the licensed provider’s recommendation with the member record and see who still needs one.'],
        ['pen-line', 'Short visit notes', 'Record the reason for the visit, what was done, and the next step on a phone or computer.'],
        ['users', 'Group education', 'Take attendance and write one group note with a note for each member.'],
        ['arrow-left-right', 'Resource referrals', 'Refer members to food, housing, and other local services, and record the outcome.'],
        ['graduation-cap', 'Certificates and training', 'Keep CHW certificates, experience, and training records for each staff member.'],
      ]),
      deep({
        h2: 'Track units and plans of care', tone: 'blush',
        text: 'SupportSync counts units for each member and tells staff when a written plan of care is needed for more visits. Daily limits are checked before a service is billed.',
        list: ['Units used and remaining', 'Alerts before a plan of care is required', 'Checks for visit length and group size'],
        art: `<div class="pc pc-big ui" aria-hidden="true"><div class="ui-row pc-head"><h4>CHW services</h4><small>Karen Boyd</small></div><p class="units-big"><strong>10</strong> units used</p><div class="pips">${Array.from({ length: 16 }, (_, n) => `<i class="${n < 10 ? 'u' : n < 12 ? 'l' : 'x'}"></i>`).join('')}</div><div class="pips-key"><small>12 units without a plan of care</small><small>Plan of care required</small></div><div class="why">${i('bell')}<p><b>2 units left before a plan of care is needed</b><small>Task assigned to Marcus Reed, due Jan 4</small></p></div></div>`,
      }),
    ],
    questions: [
      ['Which services can community health workers bill?', 'Medi-Cal covers health education, health navigation, screening and assessment, and individual support and advocacy when the requirements are met. You can set up the codes and rates for each health plan.'],
      ['Can supervisors review visits?', 'Yes. Supervisors can see each worker’s schedule, notes, and caseload, and return notes that need more detail.'],
      ['Can community health workers use a phone?', 'Yes. They can open their schedule, member records, and notes in a web browser on a phone.'],
    ],
    also: ['scheduling', 'crm', 'billing'],
    end: ['See SupportSync for community health workers', 'We’ll go through outreach, a visit note, and a claim.'],
  }),

  page(3, {
    title: 'Doula software for Medi-Cal providers',
    description: 'Software for doulas and doula agencies: prenatal, birth, and postpartum records, visit limits, scheduling, and Medi-Cal claims.',
    h1: 'Software for doulas and doula agencies',
    lead: 'Keep prenatal, birth, and postpartum records in one place, track Medi-Cal visits, and submit claims without a separate billing system.',
    tone: 'blush', img: 'expecting-mother', alt: 'A pregnant woman holding her belly beside a window', height: 1300,
    over: `<div class="ui-row"><b>Nadia Brooks</b>${tag('blue', '32 weeks')}</div><small>Due Feb 18, 2027</small><p class="over-line">${i('calendar-days')}Prenatal visit Dec 30</p><p class="over-line">${i('file-text')}Birth plan shared</p>`,
    sections: [
      caps('Support families through pregnancy and after birth', [
        ['calendar-days', 'Visits', 'Schedule prenatal and postpartum visits at home, in the office, or by video.'],
        ['heart-pulse', 'Pregnancy record', 'Keep the due date, birth plan, preferences, and visit notes together.'],
        ['baby', 'Labor and birth', 'Document labor support, birth outcomes, and miscarriage or abortion support.'],
        ['message-square', 'Messages', 'Exchange secure messages and documents with clients between visits.'],
        ['arrow-left-right', 'Referrals', 'Connect families with lactation support, behavioral health, food, and other services.'],
        ['receipt-text', 'Medi-Cal claims', 'Create claims from signed visit notes and track payments for each doula.'],
      ]),
      deep({
        h2: 'Track the visits Medi-Cal covers', tone: 'mist',
        text: 'See the initial visit, prenatal and postpartum visits, and birth support for each pregnancy. SupportSync shows how many visits are left and when a recommendation is needed for more.',
        list: ['One visit count for each pregnancy', 'Recommendations for additional postpartum visits', 'Checks before each claim is sent'],
        art: `<div class="pc pc-big ui" aria-hidden="true"><div class="ui-row pc-head"><h4>Doula visits</h4><small>Leticia Ochoa</small></div><div class="vis"><p><b>Initial visit</b><span><i class="u"></i></span><small>1 of 1</small></p><p><b>Prenatal and postpartum visits</b><span>${'<i class="u"></i>'.repeat(5)}${'<i></i>'.repeat(3)}</span><small>5 of 8</small></p><p><b>Labor and birth support</b><span><i class="u"></i></span><small>Dec 15</small></p></div><div class="pc-foot">${i('calendar-check')}<b>Next: postpartum visit</b><small>Dec 29</small></div></div>`,
      }),
    ],
    questions: [
      ['Is SupportSync for independent doulas or agencies?', 'Both. An independent doula can manage clients, visits, and claims. An agency can also assign clients, review notes, and see results for all of its doulas.'],
      ['Can clients message us and sign documents online?', 'Yes. Clients can use the member website to send messages, complete forms, sign documents, and join video visits.'],
      ['Can we work with health plans and Medi-Cal fee-for-service?', 'Yes. Set up each payer with its own billing information and rules.'],
    ],
    also: ['member', 'billing', 'scheduling'],
    end: ['See SupportSync for doulas', 'We’ll go through a sample client from the first visit to the last claim.'],
  }),

  page(4, {
    title: 'Justice-involved services software',
    description: 'Coordinate pre-release services, release planning, and care after release for Medi-Cal members leaving custody.',
    h1: 'Software for justice-involved services',
    lead: 'Coordinate care before a member’s release and keep it going in the community, with one record for both.',
    tone: 'mist', img: 'two-men-talking', alt: 'Two men talking at a table beside a window',
    over: `<div class="ui-row"><b>Release planning</b>${tag('blue', '45 days')}</div><small>Expected release Feb 7, 2027</small><p class="over-line">${i('users')}Care team meeting Jan 12</p><p class="over-line">${i('pill')}Medication plan in progress</p>`,
    sections: [
      steps('Plan care before and after release', '', [
        ['Referral before release', 'Record the facility, the expected release date, and the member’s consent to share information.'],
        ['Release planning', 'Complete the assessment and arrange medication, housing, appointments, and transportation.'],
        ['Transfer to community care', 'Hold a meeting with the member and the new care manager, and share the care plan.'],
        ['Support after release', 'Contact the member after release and continue with Enhanced Care Management and other services.'],
      ]),
      deep({
        h2: 'Keep release plans up to date', tone: 'navy',
        text: 'Release dates often change. When you change the date in SupportSync, the due dates of the tasks that depend on it change too, so your team is always working toward the right day.',
        list: ['Stays, facilities, and release dates', 'Tasks before and after release', 'Transfer between care managers'],
        art: `<div class="pc pc-big ui" aria-hidden="true"><div class="ui-row pc-head"><h4>Release plan</h4>${tag('amber', 'Date changed')}</div>${line([
          ['done', 'Assessment', 'Completed Dec 15'],
          ['now', 'Meeting with the new care manager', 'Moved from Jan 5 to Jan 12'],
          ['next', 'Medication supply ordered', 'Before Feb 7'],
          ['next', 'Release', 'Feb 7, ride booked'],
          ['next', 'First visit in the community', 'Within a week of release'],
        ])}</div>`,
      }),
      deep({
        h2: 'Share information with the right consent', flip: true,
        text: 'Record who can receive information, what can be shared, and when the consent ends. Substance use treatment and other sensitive records have additional restrictions.',
        list: ['Consents for facilities, courts, and providers', 'Restricted access to sensitive records', 'A log of what was shared and with whom'],
        art: bed('blush', 'tr', card('Consents', '3 active', rows([
          [dot('file-signature'), 'County jail health services', 'Care plan and medications', '<small>Ends Dec 2027</small>'],
          [dot('file-signature'), 'Harbor Recovery Center', 'Substance use treatment records', '<small>Ends Jun 2027</small>'],
          [dot('file-signature'), 'Probation department', 'Appointment attendance only', '<small>Ends Aug 2027</small>'],
        ]))),
      }),
    ],
    questions: [
      ['Can we use SupportSync before and after release?', 'Yes. Services before and after release are recorded separately and stay in one member record, so the community care team can see the plan.'],
      ['How are substance use treatment records protected?', 'They can be marked as restricted records under 42 CFR Part 2. Staff need approval and a reason to open them, and each time is logged.'],
      ['Can we transfer a member to another agency?', 'Yes. Prepare the care plan and other records, share them with the member’s consent, and record the transfer.'],
    ],
    also: ['referrals', 'ehr', 'eligibility'],
    end: ['See SupportSync for justice-involved services', 'We’ll go through a release plan and the first weeks after release.'],
  }),

  page(5, {
    title: 'Foster care software for foster family agencies',
    description: 'Manage resource family homes, approvals, placements, visits, and licensing files for California foster family agencies.',
    h1: 'Foster care software for California agencies',
    lead: 'Manage resource family homes, approvals, placements, and licensing files in the same system as your other programs.',
    tone: 'navy', img: 'father-and-child', alt: 'A man and a young girl eating together at a table', height: 1040,
    over: `<div class="ui-row"><b>Alvarez family</b>${tag('green', 'Approved')}</div><small>Resource family home</small><p class="over-line">${i('bed')}1 of 2 places open</p><p class="over-line">${i('calendar-clock')}Annual update due Mar 3</p>`,
    sections: [
      caps('Manage homes, children, and placements', [
        ['house-heart', 'Resource families', 'Track applications, home visits, training, and background check dates.'],
        ['inbox', 'Placement requests', 'Record requests from counties with the child’s needs and the date a home is needed.'],
        ['users', 'Placements', 'Keep the placement agreement, contacts, and services for each child in one record.'],
        ['calendar-days', 'Visits and hearings', 'Schedule family visits, social worker visits, and court dates.'],
        ['clipboard-check', 'Licensing files', 'See which documents are missing or about to expire for each home and staff member.'],
        ['receipt-text', 'Monthly statements', 'Prepare county statements from placement days and rates.'],
      ]),
      deep({
        h2: 'Keep every home ready for review', tone: 'mist',
        text: 'See each home’s requirements, documents, and approval status. A second person reviews an approval before it is final, and corrective action plans stay with the home’s record.',
        list: ['Requirements for each caregiver and home', 'Reminders before documents expire', 'Approval history and corrective action plans'],
        art: `<div class="pc pc-big ui" aria-hidden="true"><div class="ui-row pc-head"><h4>Alvarez family home</h4><small>8 of 10 complete</small></div>${rows([
          [dot('circle-check', 'ok'), 'Background checks', 'Both caregivers cleared', '<small>Aug 2026</small>'],
          [dot('circle-check', 'ok'), 'Home environment assessment', 'Completed', '<small>Sep 2026</small>'],
          [dot('triangle-alert', 'warm'), 'CPR and first aid', 'Certificate ends Jan 20', tag('amber', 'Renew')],
          [dot('clock', 'warm'), 'Annual training', '6 of 8 hours', '<small>Due Mar 3</small>'],
        ])}</div>`,
      }),
      deep({
        h2: 'Find the right home for each child', flip: true,
        text: 'Compare a placement request with your approved homes. SupportSync shows open places, ages, languages, school districts, and siblings, and your staff make the decision.',
        list: ['Open places and capacity limits', 'Child and family needs side by side', 'A record of homes contacted and their answers'],
        art: bed('blush', 'bl', card('Placement request', 'Two siblings, ages 5 and 8', rows([
          [dot('house'), 'Alvarez family', 'Spanish, 1 place open', tag('amber', 'Too few places')],
          [dot('house'), 'Whitaker family', 'English and Spanish, 2 places open', tag('green', 'Places for both')],
          [dot('house'), 'Osei family', 'English, 3 places open', tag('blue', 'Contacted')],
        ]))),
      }),
    ],
    questions: [
      ['Do we need a license to use the foster care module?', 'Your agency needs its own California license to provide foster care. We turn on the module after your license is on file.'],
      ['Can we use foster care with our other programs?', 'Yes. Foster care works with the same staff accounts, calendar, tasks, documents, and reports as your other programs.'],
      ['Who can see a child’s record?', 'You choose which roles and staff have access. Records can have additional restrictions, and each time a record is opened, it is logged.'],
    ],
    also: ['ehr', 'scheduling', 'reporting'],
    end: ['See SupportSync for foster care', 'We’ll go through a resource family approval and a placement request.'],
  }),
]
