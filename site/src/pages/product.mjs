// The nine product pages.
import { PRODUCT } from '../layout.mjs'
import { av, bed, card, caps, deep, dot, faq, hero, i, last, line, related, rows, tag } from '../parts.mjs'

const ABOUT = {
  crm: 'Manage referral partners, leads, contracts, and grants.',
  referrals: 'Assign referrals, track outreach, and enroll members.',
  eligibility: 'Verify coverage and track authorizations and units.',
  ehr: 'Document assessments, care plans, and visit notes.',
  scheduling: 'Schedule visits and assign follow-up work.',
  member: 'Let members book, message, and sign online.',
  billing: 'Create claims from signed notes and post payments.',
  reporting: 'Build reports for leadership, health plans, and funders.',
  ai: 'Find answers, draft notes, and finish everyday tasks.',
}
const KEYS = ['crm', 'referrals', 'eligibility', 'ehr', 'scheduling', 'member', 'billing', 'reporting', 'ai']
export const productLink = (key) => { const [href, icon, name] = PRODUCT[KEYS.indexOf(key)]; return [href, icon, name, ABOUT[key]] }

const page = (key, { title, description, head, sections, questions, also, end }) => ({
  path: PRODUCT[KEYS.indexOf(key)][0], title: `${title} | SupportSync`, description,
  body: [hero({ kicker: PRODUCT[KEYS.indexOf(key)][2], ...head }), ...sections, faq(questions), related('Works with the rest of SupportSync', also.map(productLink)), last(...end)].join('\n'),
})

const bars = (...n) => `<span class="mini">${n.map((h) => `<i class="h${h}"></i>`).join('')}</span>`

export default [
  page('crm', {
    title: 'CRM for Medi-Cal community care agencies',
    description: 'Manage referral partners, leads, contracts, grants, and outreach in the same system as your member records.',
    head: {
      tone: 'mist',
      h1: 'A CRM for your referral partners, contracts, and outreach',
      lead: 'Keep every organization, contact, and conversation in one place. Your team can see who to follow up with, and you can see which partners send you referrals.',
      art: bed('navy', 'tl', card('Bayview Family Clinic', tag('green', 'Active partner'),
        `<div class="app-tabs"><span class="on">Activity</span><span>Contacts</span><span>Referrals</span><span>Agreements</span></div>${rows([
          [dot('phone'), 'Call with Dana Ortiz', 'Asked about openings in housing navigation', '<small>Dec 22</small>'],
          [dot('users'), 'Quarterly partner meeting', 'Notes and 2 follow-up tasks', '<small>Dec 9</small>'],
          [dot('inbox'), '6 referrals received', '5 accepted, 1 waitlisted', '<small>December</small>'],
          [dot('file-signature', 'warm'), 'MOU ends March 31', 'Renewal assigned to Joel Kim', tag('amber', 'Renew')],
        ])}`, `${i('calendar-check')}<b>Next: follow-up call</b><small>Jan 12</small>`)),
    },
    sections: [
      caps('Manage every partner relationship', [
        ['building-2', 'Organizations and contacts', 'Keep contact details, notes, documents, and agreements for each clinic, hospital, health plan, and community organization.'],
        ['user-plus', 'Leads', 'Add a form to your website and turn each response into a lead with an owner and a due date.'],
        ['kanban', 'Pipelines', 'Track partnerships, contracts, and grants by stage, amount, and deadline.'],
        ['megaphone', 'Campaigns', 'Plan outreach to a group of partners or leads and compare the results with the cost.'],
        ['history', 'Activity history', 'Log calls, emails, meetings, and visits, and set follow-up dates that become tasks.'],
        ['copy-check', 'Duplicate records', 'Find duplicate organizations, contacts, and leads, and merge them without losing their history.'],
      ]),
      deep({
        h2: 'Know which partners send you referrals', tone: 'blush',
        text: 'Compare referrals by partner and month, and see how many were accepted. You’ll know which relationships are growing and which partners you haven’t heard from in a while.',
        list: ['Referral totals and trends for each partner', 'Reminders before agreements expire', 'Contacts and their roles at each organization'],
        art: `<div class="pc pc-big ui" aria-hidden="true"><div class="ui-row pc-head"><h4>Referrals by partner</h4><small>Jul to Dec 2026</small></div>${rows([
          [av(2, 'BC'), 'Bayview Family Clinic', 'Clinic', `${bars(3, 4, 4, 6, 7, 9)}<b class="num">38</b>`],
          [av(4, 'SH'), 'Seaside Hospital', 'Hospital', `${bars(6, 5, 6, 7, 6, 7)}<b class="num">31</b>`],
          [av(3, 'NH'), 'New Harbor Shelter', 'Housing provider', `${bars(2, 3, 5, 4, 5, 5)}<b class="num">22</b>`],
          [av(1, 'VC'), 'Valley Community Church', 'Community organization', `${bars(5, 4, 3, 2, 1, 1)}<b class="num">12</b>`],
        ])}</div>`,
      }),
      deep({
        h2: 'Track grants and contracts through each stage', flip: true,
        text: 'Set up a pipeline with your own stages. Each opportunity shows the amount, the deadline, and who has the next step, so nothing is missed when a proposal or renewal is due.',
        list: ['Separate pipelines for partnerships, contracts, and grants', 'Documents and tasks for each opportunity', 'Totals by stage for leadership'],
        art: bed('mist', 'tl', `<div class="cols"><div><h4>Proposal <small>$310,000</small></h4>
          <div class="card"><b>Housing support grant</b><p>City of Bayview</p><div class="ui-row">${tag('amber', 'Due Jan 9')}<b>$180,000</b></div></div>
          <div class="card"><b>Respite care contract</b><p>County health department</p><div class="ui-row"><small>Due Feb 2</small><b>$130,000</b></div></div></div>
          <div><h4>Awarded <small>$95,000</small></h4><div class="card"><b>Outreach worker grant</b><p>Harbor Foundation</p><div class="ui-row">${tag('green', 'Signed')}<b>$95,000</b></div></div></div></div>`),
      }),
    ],
    questions: [
      ['Is the CRM separate from the EHR?', 'No. Both are part of SupportSync. When a lead or referral becomes a member, their information carries over to the member record.'],
      ['Can we import our contacts and organizations?', 'Yes. You can import them from a spreadsheet, check the results, and undo the import if something is wrong.'],
      ['Can we add our own fields and stages?', 'Yes. An administrator can add fields, change stages and labels, and choose what each role can see.'],
    ],
    also: ['referrals', 'scheduling', 'reporting'],
    end: ['See the CRM in a demo', 'We’ll show you how to track the partners, contracts, and grants you have today.'],
  }),

  page('referrals', {
    title: 'Referral and intake management software',
    description: 'Receive referrals from partners, health plans, and your website, track outreach, and enroll members in one system.',
    head: {
      tone: 'blush',
      h1: 'Manage every referral from first contact to enrollment',
      lead: 'Receive referrals from partners, health plans, and your website in one inbox. Assign them to your staff, track outreach, and enroll members.',
      art: `<div class="pc pc-big ui" aria-hidden="true"><div class="ui-row pc-head"><h4>Referrals</h4><span class="ui-btn ui-btn-main">${i('plus')}New referral</span></div><div class="app-tabs"><span class="on">New 3</span><span>Outreach 2</span><span>Screening 1</span><span>Waitlist 4</span></div>${rows([
        [av(5, 'KB'), 'Karen Boyd', 'Community health worker, Bayview Family Clinic', tag('red', 'Due today')],
        [av(1, 'MS'), 'Miguel Santos', 'Enhanced Care Management, health plan file', '<small>Due Dec 28</small>'],
        [av(3, 'TV'), 'Tomas Vega', 'Housing navigation, email', tag('amber', 'Possible duplicate')],
      ])}<div class="pc-foot"><span class="ui-btn ui-btn-main">Accept</span><span class="ui-btn">Assign</span><span class="ui-btn">Decline</span></div></div>`,
    },
    sections: [
      caps('Everything your intake team needs', [
        ['inbox', 'Referral inbox', 'Filter referrals by program, source, status, or owner, and save the views your team uses most.'],
        ['clipboard-check', 'Program eligibility', 'Check each person against the program’s requirements, including the ECM Populations of Focus.'],
        ['copy-check', 'Duplicate checks', 'Compare a new referral with existing members and referrals before you create another record.'],
        ['list-checks', 'Guided intake', 'Collect contact details, coverage, consents, and program information one step at a time.'],
        ['clock', 'Waitlists', 'Keep a waitlist for each program and see who is next when a place opens.'],
        ['arrow-left-right', 'Outgoing referrals', 'Track referrals to clinics, housing providers, and county services until you know the outcome.'],
      ]),
      deep({
        h2: 'Track outreach until you reach the member', tone: 'mist',
        text: 'Log each call, text, letter, and visit with the result. Staff can see what has been tried and when to try again, and the full outreach history is ready when a health plan asks for it.',
        list: ['Attempts by date, type, and result', 'A task for each next attempt', 'Reasons for members who decline'],
        art: `<div class="pc pc-big ui" aria-hidden="true"><div class="ui-row pc-head"><h4>Outreach to Darnell White</h4>${tag('blue', '2 attempts')}</div>${line([
          ['done', 'Phone call, no answer', 'Dec 21, Priya Nair. Left a voicemail.'],
          ['done', 'Text message sent', 'Dec 22, Priya Nair. No reply yet.'],
          ['now', 'Home visit', 'Dec 28, Marcus Reed', tag('amber', 'Next')],
          ['next', 'Letter', 'If the home visit is unsuccessful'],
        ])}</div>`,
      }),
      deep({
        h2: 'Report referral status to health plans', flip: true,
        text: 'Record each status change once and use it in the files you return to the health plan. Supervisors can see which referrals still need a response and when it is due.',
        list: ['Dated status history for each referral', 'Referral files from health plans', 'Return files with outreach and enrollment status'],
        art: bed('navy', 'br', card('Status report', 'Due Jan 8', rows([
          [dot('circle-check', 'ok'), 'Rosa Medina', 'Enrolled Dec 22', tag('green', 'Ready')],
          [dot('circle-check', 'ok'), 'Darnell White', 'Outreach in progress', tag('green', 'Ready')],
          [dot('circle-check', 'ok'), 'Helen Park', 'Declined, already has a care manager', tag('green', 'Ready')],
          [dot('triangle-alert', 'warm'), 'Miguel Santos', 'No status recorded', tag('amber', 'Update')],
        ]), `<b>18 of 19 referrals ready</b>`)),
      }),
    ],
    questions: [
      ['Can partners send us referrals online?', 'Yes. Share a form by link or add it to your website. Each response arrives in SupportSync for your team to review.'],
      ['Can we import referral lists from a health plan?', 'Yes. SupportSync reads health plan files and spreadsheets and checks for duplicates before anything is added.'],
      ['What happens when someone declines services?', 'Staff record the reason and close the referral. The outreach history stays on file if the person is referred again.'],
    ],
    also: ['eligibility', 'ehr', 'crm'],
    end: ['See referrals and intake in a demo', 'Bring one of your programs, and we’ll go through its steps from referral to enrollment.'],
  }),

  page('eligibility', {
    title: 'Medi-Cal eligibility and authorization software',
    description: 'Verify Medi-Cal eligibility, request authorizations, and track used, scheduled, and remaining units.',
    head: {
      tone: 'mist',
      h1: 'Manage Medi-Cal eligibility and authorizations in one place',
      lead: 'Verify coverage, send authorization requests, and see how many units each member has left. Your team can correct problems before a visit instead of after a denial.',
      art: '{{> elig}}',
    },
    sections: [
      caps('Know what is covered before each visit', [
        ['shield-check', 'Eligibility checks', 'Check one member or run a batch for your whole caseload.'],
        ['history', 'Coverage history', 'See each member’s health plan, county, coverage dates, and past eligibility checks.'],
        ['arrow-left-right', 'Coverage changes', 'Review changes to a member’s plan or coverage and decide what to update.'],
        ['file-text', 'Authorization requests', 'Complete the health plan’s form with information from the member record and attach supporting documents.'],
        ['timer', 'Unit tracking', 'Compare approved units with the visits you have completed and scheduled.'],
        ['bell', 'Renewals', 'Start renewals before authorizations end and track the requests that are waiting for a decision.'],
      ]),
      deep({
        h2: 'Find coverage changes early',
        text: 'Run eligibility for all active members at the start of the month. SupportSync lists the members whose coverage has changed, so your staff only need to review those.', tone: 'navy',
        list: ['Changes in health plan or county', 'Inactive Medi-Cal coverage', 'Other insurance on file'],
        art: `<div class="pc pc-big ui" aria-hidden="true"><div class="ui-row pc-head"><h4>January eligibility</h4><small>Checked Jan 4, 2027</small></div><div class="three"><p><strong>209</strong>No change</p><p><strong>3</strong>To review</p></div>${rows([
          [av(4, 'DW'), 'Darnell White', 'Medi-Cal is inactive', tag('red', 'Review')],
          [av(3, 'GL'), 'Grace Lim', 'Moved to a different health plan', tag('amber', 'Review')],
          [av(2, 'JT'), 'James Tran', 'Other insurance found', tag('amber', 'Review')],
        ])}</div>`,
      }),
      deep({
        h2: 'Act before an authorization runs out', flip: true,
        text: 'See every authorization that needs attention in one list. Staff get a warning when they schedule more than the authorization allows, and services without one are flagged before billing.',
        list: ['Authorizations that end soon', 'Low, used, and overbooked units', 'Denied requests and appeals'],
        art: bed('blush', 'tr', card('Authorizations', '4 need attention', rows([
          [dot('calendar-clock', 'warm'), 'James Tran', 'Housing navigation ends Jan 15', '<span class="ui-btn">Renew</span>'],
          [dot('timer', 'warm'), 'Karen Boyd', 'Community health worker, 2 units left', '<span class="ui-btn">Request</span>'],
          [dot('gavel', 'warm'), 'Elena Cruz', 'Respite denied, appeal due Feb 12', '<span class="ui-btn">Appeal</span>'],
          [dot('triangle-alert', 'warm'), 'Samuel Flores', 'Visit on Dec 21 has no authorization', '<span class="ui-btn">Resolve</span>'],
        ]))),
      }),
    ],
    questions: [
      ['How do electronic eligibility checks work?', 'SupportSync uses the standard electronic eligibility request and response (270/271) and saves each response in the member record. We set up the connection for your agency during onboarding.'],
      ['Can staff record a check they made on a health plan’s website?', 'Yes. They can enter the result and attach a copy, and it appears in the member’s coverage history.'],
      ['Can each health plan have different authorization rules?', 'Yes. Set up the services, units, forms, and limits for each health plan you work with.'],
    ],
    also: ['billing', 'scheduling', 'referrals'],
    end: ['See eligibility and authorizations in a demo', 'We’ll show you how to check coverage and manage units for the services you provide.'],
  }),

  page('ehr', {
    title: 'EHR for community care agencies',
    description: 'Assessments, care plans, visit notes, medications, and consents in one member record, with AI drafts and program templates.',
    head: {
      tone: 'navy',
      h1: 'An EHR for care managers, health workers, and clinicians',
      lead: 'Document assessments, care plans, and visits in one member record. Set up the forms and templates each program needs, and let AI write the first draft.',
      art: `<div class="pc pc-big ui" aria-hidden="true"><div class="rec-head"><i class="av av1 av-big">RM</i><div><h3>Rosa Medina</h3><small>68 years, speaks Spanish</small></div>${tag('green', 'Enrolled')}</div><div class="app-tabs"><span class="on">Overview</span><span>Care</span><span>Health</span><span>Documents</span></div>
        <div class="duo"><div><h4>Conditions</h4><p>Type 2 diabetes</p><p>High blood pressure</p><h4>Allergies</h4><p>${tag('red', 'Penicillin')}</p></div><div><h4>Medications</h4><p>Lisinopril 20 mg daily</p><p>Metformin 500 mg twice daily</p><h4>Assessments</h4><p>PHQ-9 <b>6</b>, Dec 8</p><p>GAD-7 <b>4</b>, Dec 8</p></div></div>
        <div class="pc-foot">${i('stethoscope')}<b>Last visit</b><small>Dec 21, home visit with Priya Nair</small></div></div>`,
    },
    sections: [
      caps('Clinical documentation for your whole care team', [
        ['clipboard-list', 'Assessments and screenings', 'Use the PHQ-9, GAD-7, AUDIT, and California’s screening and transition tools, or build your own forms.'],
        ['target', 'Care plans', 'Start from a template or an assessment, add goals in the member’s own words, and give the member a summary.'],
        ['pen-line', 'Visit notes', 'Write individual and group notes with templates for each program, and request a co-signature when one is needed.'],
        ['pill', 'Medications and health history', 'Keep medications, allergies, conditions, vital signs, and immunizations up to date.'],
        ['file-search', 'Orders and results', 'Record lab orders, review the results, and choose when to share them with the member.'],
        ['file-signature', 'Consents and signatures', 'Collect consents in person, online, or on paper, and see when each one expires.'],
      ]),
      deep({
        h2: 'Finish visit notes sooner', tone: 'blush',
        text: 'Type a few words, dictate, or record the visit with everyone’s consent. AI turns it into a draft in your note template, and the staff member who made the visit reviews and signs it.',
        list: ['Note templates and saved phrases', 'Care plan goals linked to each note', 'Next steps that become tasks'],
        art: `<div class="pc pc-big ui" aria-hidden="true"><div class="ui-row pc-head"><h4>Visit note</h4>${tag('blue', 'Draft')}</div><div class="rec-bar">${i('mic')}<span class="wave"><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i></span><small>Recorded with consent, 24 min</small></div>
          <div class="ai-draft"><small>${i('sparkles')}AI draft</small><p><b>Progress.</b> The member picked up her medication and has taken it every day this week.</p><p><b>Barriers.</b> She missed her last clinic visit because she had no ride.</p></div>
          <p class="step-line">${i('square-check')}<b>Next step</b> Book a ride for Jan 6 <small>Ana Solis</small></p><div class="rec-actions"><span class="ui-btn ui-btn-main">Review and sign</span><span class="ui-btn">Edit</span></div></div>`,
      }),
      deep({
        h2: 'Coordinate care after a hospital stay', flip: true,
        text: 'Track admissions and discharges, and assign the follow-up call, medication review, and visit. Everyone on the care team can see what is finished and what is due.',
        list: ['Hospital and facility stays in the member record', 'Follow-up tasks with due dates', 'Outside health records reviewed before they are added'],
        art: bed('mist', 'bl', card('Discharge follow-up', 'Leticia Ochoa', line([
          ['done', 'Discharged from Seaside Hospital', 'Dec 18'],
          ['done', 'Follow-up call', 'Dec 20, Priya Nair spoke with the member'],
          ['now', 'Medication review', 'Assigned to Nora Bell, RN', tag('amber', 'Due today')],
          ['next', 'Visit with primary care', 'Dec 29, ride booked'],
        ]))),
      }),
    ],
    questions: [
      ['Can we use our own forms and note templates?', 'Yes. Build forms and note templates in SupportSync, or change the ones that are included. Each program can have its own.'],
      ['Can supervisors review and co-sign notes?', 'Yes. Choose which notes need a co-signature. Supervisors see them in a list and can return a note with comments.'],
      ['Can SupportSync receive health records from other organizations?', 'Yes. It reads standard formats, including C-CDA and FHIR. Your staff review the information and choose what to add to the member record.'],
    ],
    also: ['scheduling', 'billing', 'ai'],
    end: ['See the EHR in a demo', 'We’ll open a sample member record and go through an assessment, a care plan, and a visit note.'],
  }),

  page('scheduling', {
    title: 'Scheduling and task management for care teams',
    description: 'Schedule home visits, office appointments, groups, and video visits, and assign follow-up tasks with due dates.',
    head: {
      tone: 'blush',
      h1: 'Scheduling for care teams in the office and in the field',
      lead: 'Plan home visits, office appointments, groups, and video visits on one calendar, and give every follow-up task an owner and a due date.',
      art: '<div class="ph-sched">{{> schedule}}</div>',
    },
    sections: [
      caps('Plan the week for your whole team', [
        ['calendar-days', 'Shared calendars', 'See staff, rooms, and programs side by side, and drag appointments to a new time.'],
        ['search', 'Available times', 'Find a time that works for the member, the staff member, and the location.'],
        ['bell', 'Appointment reminders', 'Send reminders by text or email in English or Spanish.'],
        ['globe', 'Online booking', 'Let members and partners choose an open time from a link or your website.'],
        ['clock', 'Waitlists', 'Offer a canceled appointment to someone who is waiting for an earlier time.'],
        ['users-round', 'Backup coverage', 'Choose who covers visits and tasks when a staff member is out.'],
      ]),
      deep({
        h2: 'Hold video visits in SupportSync', tone: 'navy',
        text: 'Start a video visit from the calendar. Members join from a link on their phone or computer, and you can invite an interpreter or a family member.',
        list: ['No app for members to install', 'Documents to sign during the visit', 'Visit notes in the same window'],
        art: `<div class="call ui" aria-hidden="true"><div class="call-main"><i class="av av5">EC</i><b>Elena Cruz</b></div><div class="call-side"><div><i class="av av2">PN</i><b>Priya Nair</b></div><div><i class="av av3">IN</i><b>Interpreter</b></div></div><div class="call-bar"><span>${i('mic')}</span><span>${i('video')}</span><span>${i('file-signature')}</span><span>${i('message-square')}</span><span class="end">${i('phone-off')}</span></div></div>`,
      }),
      deep({
        h2: 'See what needs to be done today', flip: true,
        text: 'Create tasks from notes, referrals, and authorizations, and assign them to a person or a team queue. Supervisors can see overdue work and reassign it.',
        list: ['Personal task lists and team queues', 'Recurring tasks and reminders', 'Safety check-ins for staff who visit alone'],
        art: bed('mist', 'tr', card('Intake team queue', '5 open tasks', rows([
          ['<span class="box"></span>', 'Call the pharmacy', 'Rosa Medina, Priya Nair', tag('red', 'Overdue')],
          ['<span class="box"></span>', 'Request housing documents', 'James Tran, Marcus Reed', '<small>Today</small>'],
          ['<span class="box"></span>', 'Review new referral', 'Karen Boyd, not assigned', '<span class="ui-btn">Take task</span>'],
          [`<span class="box box-on">${i('check')}</span>`, 'Send care plan', 'Elena Cruz, Ana Solis', '<small>Done</small>'],
        ]))),
      }),
    ],
    questions: [
      ['Can staff connect their own calendars?', 'Yes. Staff can connect Google, Microsoft, or Apple calendars and see their SupportSync appointments with the rest of their schedule.'],
      ['Can we schedule groups and classes?', 'Yes. Set up a recurring group, add members, record attendance, and write notes for the group and for each member.'],
      ['Does SupportSync work on a phone?', 'Yes. Staff can open their calendar, tasks, and member records in a web browser on a phone, tablet, or computer.'],
    ],
    also: ['ehr', 'member', 'eligibility'],
    end: ['See scheduling in a demo', 'We’ll plan a sample week with the kinds of visits and groups you provide.'],
  }),

  page('member', {
    title: 'Member website',
    description: 'Members can book appointments, send messages, sign documents, and join video visits online in English or Spanish.',
    head: {
      tone: 'mist',
      h1: 'Give members online access to their care',
      lead: 'Members can book appointments, message their care team, sign documents, and join video visits in English or Spanish. There is no app to install.',
      art: '<div class="ph-member">{{> member}}</div>',
    },
    sections: [
      caps('What members can do online', [
        ['calendar-check', 'Appointments', 'Book, change, or cancel an appointment and join a video visit.'],
        ['message-square', 'Messages', 'Send a secure message to the care team and receive documents.'],
        ['file-signature', 'Forms and signatures', 'Complete forms and sign documents before a visit.'],
        ['heart-pulse', 'Health information', 'See care plans, notes, and results that your agency has shared.'],
        ['languages', 'English and Spanish', 'Use the website and receive reminders in either language.'],
        ['folder-open', 'Records requests', 'Ask for a copy of their records and follow the request.'],
      ]),
      deep({
        h2: 'Include family members and helpers', tone: 'blush',
        text: 'A member can ask to give access to a parent, relative, or caregiver. Your staff review each request and choose what the helper can see and do.',
        list: ['A separate sign-in for each helper', 'Access to appointments, messages, or documents', 'Access that can be ended at any time'],
        art: `<div class="pc pc-big ui" aria-hidden="true"><div class="ui-row pc-head"><h4>Access for Luis Medina</h4><small>Rosa’s son</small></div><div class="sw"><p><b>Appointments</b><small>See, book, and cancel</small><i class="on"></i></p><p><b>Messages</b><small>Write to the care team</small><i class="on"></i></p><p><b>Documents</b><small>Read shared documents</small><i class="on"></i></p><p><b>Health information</b><small>Medications, notes, and results</small><i></i></p></div><div class="pc-foot">${i('user-round-check')}<b>Approved by Ana Solis</b><small>Dec 14</small></div></div>`,
      }),
      deep({
        h2: 'Contact members the way they prefer', flip: true,
        text: 'Save each member’s language, contact method, and preferred times. When privacy is a concern, turn on discreet messages that leave out your agency’s name and the reason for contact.',
        list: ['Reminders by text or email', 'Discreet messages', 'A task to call members who don’t use the website'],
        art: bed('navy', 'br', `<div class="sms"><small>Tuesday 9:02 AM</small><p>Hola, Rosa. Tiene una cita el martes 5 de enero a las 10:00 AM.</p><p class="out">Gracias. ¿Puede ser por video?</p><p>Sí, claro. Le enviamos el enlace antes de la cita.</p><small>Preferred language: Spanish</small></div>`),
      }),
    ],
    questions: [
      ['Do members need to install an app?', 'No. The member website opens in a web browser on a phone, tablet, or computer.'],
      ['How do members get access?', 'Staff verify the member’s identity and send an invitation from the member record. Members without email can receive a printed invitation.'],
      ['Can we choose what members see?', 'Yes. Your agency decides which notes, results, and documents to share and when they appear.'],
      ['What can parents see for a teenager?', 'Parents can be given access as helpers. Services that a member aged 12 to 17 consented to alone are not shown to them.'],
    ],
    also: ['scheduling', 'ehr', 'referrals'],
    end: ['See the member website in a demo', 'We’ll show you what your members see on a phone, in English and in Spanish.'],
  }),

  page('billing', {
    title: 'Medi-Cal billing and claims software',
    description: 'Create claims from signed visit notes, check them for errors, post payments, and track denials and appeals.',
    head: {
      tone: 'navy',
      h1: 'Medi-Cal billing software connected to your EHR',
      lead: 'Create charges from signed notes, check claims for errors, and post payments when they arrive. Your billing team can see what is ready to bill and what needs to be fixed.',
      art: `<div class="pc pc-big ui" aria-hidden="true"><div class="ui-row pc-head"><h4>Claims</h4><span class="ui-btn ui-btn-main">Send 24 claims</span></div><div class="app-tabs"><span class="on">Ready 24</span><span>On hold 3</span><span>Sent 61</span><span>Denied 2</span></div>
        <div class="cl"><div class="th"><span>Member</span><span>Service</span><span>Date</span><span>Amount</span></div><div><b>Rosa Medina</b><span>Care management</span><span>Dec 21</span><b>$112.50</b></div><div><b>Samuel Flores</b><span>Meals, 14 days</span><span>Dec 20</span><b>$196.00</b></div><div><b>Leticia Ochoa</b><span>Doula visit</span><span>Dec 19</span><b>$126.31</b></div><div><b>James Tran</b><span>Housing navigation</span><span>Dec 18</span><b>$84.00</b></div></div>
        <div class="pc-foot">${i('circle-check')}<b>No errors found</b><small>Checked Dec 24</small></div></div>`,
    },
    sections: [
      caps('Manage billing from charge to payment', [
        ['receipt-text', 'Charges', 'Create charges when a note is signed, with the right service code, units, and authorization.'],
        ['clipboard-check', 'Claim checks', 'Find missing or incorrect information before you send a claim.'],
        ['upload', 'Claim submission', 'Send electronic claims in batches, or prepare paper and online claims for payers that require them.'],
        ['hand-coins', 'Payment posting', 'Post payments from electronic remittances and match them with your bank deposits.'],
        ['gavel', 'Denials and appeals', 'Sort denials by reason, assign the work, and track appeal deadlines.'],
        ['wallet', 'Self-pay accounts', 'Manage sliding fees, statements, and payment plans for people who pay for their own services.'],
      ]),
      deep({
        h2: 'Fix problems before you send the claim', tone: 'mist',
        text: 'SupportSync checks each charge for coverage, an authorization, a signed note, and complete coding. If something is missing, the charge is put on hold and assigned to the person who can fix it.',
        list: ['Rules for each health plan and service', 'A reason and an owner for every hold', 'Another check after each correction'],
        art: `<div class="pc pc-big ui" aria-hidden="true"><div class="ui-row pc-head"><h4>Charges on hold</h4><small>3 charges</small></div>${rows([
          [dot('pen-line', 'warm'), 'Note not signed', 'Darnell White, home visit Dec 22', `${av(2, 'PN')}`],
          [dot('shield-check', 'warm'), 'No authorization', 'Samuel Flores, visit Dec 21', `${av(4, 'MR')}`],
          [dot('triangle-alert', 'warm'), 'Diagnosis code missing', 'Karen Boyd, visit Dec 17', `${av(3, 'AS')}`],
        ])}<div class="pc-foot">${i('circle-check')}<b>5 holds cleared this week</b></div></div>`,
      }),
      deep({
        h2: 'Resolve denials before the deadline', flip: true,
        text: 'Each denial shows the payer’s reason, the original claim, and the last day to respond. Correct and resend the claim, or prepare an appeal with the documents from the member record.',
        list: ['Denials by payer, reason, and age', 'Corrected claims and appeals', 'Overpayments and refunds'],
        art: bed('blush', 'tl', card('Claim denied', tag('red', '18 days left'), `<p class="big">$84.00</p><p>James Tran, housing navigation, Nov 12</p><div class="why"><small>Reason from the payer</small><b>Authorization number is missing</b></div>${line([['done', 'Authorization found', 'Approved Oct 1 to Jan 15'], ['now', 'Corrected claim', 'Ready to send']])}<div class="rec-actions"><span class="ui-btn ui-btn-main">Send corrected claim</span><span class="ui-btn">Appeal</span></div>`)),
      }),
    ],
    questions: [
      ['Which payers can we bill?', 'You can set up Medi-Cal managed care plans, Medi-Cal fee-for-service, and other payers, each with its own rules. Electronic claims require enrollment with the payer, which is part of onboarding.'],
      ['Can our outside billing company use SupportSync?', 'Yes. Give their staff accounts with a billing role, so they can work on claims without access to more than they need.'],
      ['Can we bill services that are paid by a grant?', 'You can assign services and costs to a grant. SupportSync flags a service when a grant and a health plan might both pay for it.'],
    ],
    also: ['eligibility', 'ehr', 'reporting'],
    end: ['See billing in a demo', 'We’ll follow a sample visit from the signed note to the posted payment.'],
  }),

  page('reporting', {
    title: 'Reporting and dashboards for community care agencies',
    description: 'Ready-made and custom reports, dashboards, health plan return files, required reports, and grant reporting.',
    head: {
      tone: 'mist',
      h1: 'Reporting for your programs, health plans, and funders',
      lead: 'See how your programs are doing and prepare the reports you send to health plans and funders, using the information already in your records.',
      art: '{{> reports}}',
    },
    sections: [
      caps('Reports for every part of your agency', [
        ['file-text', 'Ready-made reports', 'Open reports on caseloads, services, productivity, authorizations, claims, and payments.'],
        ['sliders-horizontal', 'Custom reports', 'Choose the fields, filters, and groups you need, and save the report for your team.'],
        ['layout-dashboard', 'Dashboards', 'Put the numbers your managers follow on one page.'],
        ['mail', 'Scheduled reports', 'Send a report by email every day, week, or month.'],
        ['target', 'Quality measures', 'Follow quality measures and see which members still need a service.'],
        ['database', 'Health plan files', 'Prepare data files for health plans and check them for missing information.'],
      ]),
      deep({
        h2: 'Send required reports on time', tone: 'navy',
        text: 'Keep a schedule of the reports you send to health plans, the state, and funders. SupportSync fills in the figures, a second person approves them, and you keep a copy with proof that the report was sent.',
        list: ['Due dates and owners', 'Figures from your records', 'Approval and proof of sending'],
        art: `<div class="pc pc-big ui" aria-hidden="true"><div class="ui-row pc-head"><h4>ECM quarterly report</h4>${tag('blue', 'In review')}</div>${line([
          ['done', 'Figures added', '42 members enrolled, 118 members contacted'],
          ['done', 'Comments written', 'Joel Kim, Dec 21'],
          ['now', 'Approval', 'Waiting for Maria Santos'],
          ['next', 'Sent to the health plan', 'Due Jan 30'],
        ])}</div>`,
      }),
      deep({
        h2: 'Show funders how each grant is used', flip: true,
        text: 'Record costs, staff time, and services for each grant and compare them with the budget. When a report is due, the totals and the services behind them are ready.',
        list: ['Budget, spending, and remaining funds', 'Staff time by funding source', 'Members and services for each grant'],
        art: bed('blush', 'tr', card('Housing support grant', 'Jul 2026 to Jun 2027', `<p class="big">$96,400 <small>of $180,000 spent</small></p><div class="bud"><p><span>Staff</span><i class="w62"></i>$72,100</p><p><span>Member assistance</span><i class="w45"></i>$18,900</p><p><span>Travel</span><i class="w30"></i>$3,200</p><p><span>Supplies</span><i class="w20"></i>$2,200</p></div>`, `${i('file-text')}<b>Next report</b><small>Due Jan 31</small>`)),
      }),
    ],
    questions: [
      ['Can we export reports?', 'Yes. Download reports as Excel or PDF files. Your administrator chooses which roles can export data.'],
      ['Who can see each report?', 'Reports follow each user’s permissions. Staff see only the members and information they have access to.'],
      ['Can we build reports for a new funder?', 'Yes. Start with a ready-made report or build your own, then save it and send it on a schedule.'],
    ],
    also: ['billing', 'ai', 'crm'],
    end: ['See reporting in a demo', 'Bring a report you prepare today, and we’ll show you how to build it in SupportSync.'],
  }),

  page('ai', {
    title: 'AI assistant for care management and billing',
    description: 'Find answers in your records, draft notes and care plans, and finish everyday tasks with an AI assistant that follows each user’s permissions.',
    head: {
      tone: 'coral',
      h1: 'An AI assistant built into your EHR and CRM',
      lead: 'Ask a question, draft a note, or finish an everyday task by typing what you need. The assistant uses your agency’s records and follows each user’s permissions.',
      art: '{{> chat}}',
    },
    sections: [
      caps('Get help with everyday work', [
        ['search', 'Answers from your records', 'Ask about members, visits, authorizations, or claims, and open the records behind the answer.'],
        ['pen-line', 'Notes and care plans', 'Turn a recording, an assessment, or a few words into a draft.'],
        ['calendar-days', 'Scheduling and tasks', 'Find a time, book an appointment, or create a follow-up task.'],
        ['file-text', 'Health plan forms', 'Fill in a form from the member record and see where each answer came from.'],
        ['receipt-text', 'Billing', 'Find out why a claim is on hold and what is needed to fix it.'],
        ['book-open', 'Program rules', 'Ask about Medi-Cal program guidance and get an answer with the source and page.'],
      ]),
      deep({
        h2: 'Staff approve every important step', tone: 'mist',
        text: 'The assistant prepares the work and shows what will happen next. A person has to approve it before a message is sent, a claim is submitted, or a record is deleted. Only your staff can sign.',
        list: ['The same permissions as the signed-in user', 'Restricted records are left out', 'Assistant activity in the audit log'],
        art: `<div class="pc pc-big ui" aria-hidden="true"><div class="ui-row pc-head"><h4>Send message to Grace Lim?</h4>${i('sparkles')}</div><div class="ai-draft"><p>Hello Grace, your ride for January 6 is booked. The driver will arrive at 9:15 AM.</p></div><dl class="facts"><div><dt>Sent by</dt><dd>Text message</dd></div><div><dt>Language</dt><dd>English</dd></div><div><dt>Reason</dt><dd>Ride to primary care visit</dd></div></dl><div class="rec-actions"><span class="ui-btn ui-btn-main">Send message</span><span class="ui-btn">Edit</span><span class="ui-btn">Cancel</span></div></div>`,
      }),
      deep({
        h2: 'Draft care plans from the assessment', flip: true,
        text: 'After an assessment, the assistant suggests goals and next steps and shows which answers they came from. Your staff keep, change, or remove each one.',
        list: ['Suggestions with their source', 'Goals written with the member', 'Final review and signature by staff'],
        art: bed('blush', 'tl', card('Suggested goals', 'From the assessment on Dec 8', `<div class="sug"><p><b>Attend primary care visits</b><small>“I missed my last two appointments because I had no ride.”</small><span><em class="ui-btn ui-btn-main">Keep</em><em class="ui-btn">Edit</em></span></p><p><b>Apply for CalFresh</b><small>“Some weeks I run out of food before the end of the month.”</small><span><em class="ui-btn ui-btn-main">Keep</em><em class="ui-btn">Edit</em></span></p></div>`)),
      }),
    ],
    questions: [
      ['Can the assistant see every record?', 'No. It can only use information that the signed-in user is allowed to see. Restricted records are left out.'],
      ['Can AI sign a note or send a claim?', 'No. Staff review and sign notes, and a person has to approve each claim before it is sent.'],
      ['When can we use AI with real member information?', 'After the agreements that cover it are in place. We’ll go over this with you before AI is turned on for your agency.'],
      ['Can we use SupportSync without AI?', 'Yes. Notes, care plans, scheduling, and billing all work without the assistant.'],
    ],
    also: ['ehr', 'billing', 'scheduling'],
    end: ['See the AI assistant in a demo', 'Bring a few everyday tasks, and we’ll show you how the assistant handles them.'],
  }),
]
