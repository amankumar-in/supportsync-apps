// The starter care plan library: goals with measurable objectives and first actions for every area, and whole-plan templates by program,
// population of focus and condition. A starting point: the care manager fits it to the member and a clinician reviews the plan before it is approved.
//
// Where the content comes from (ECM = the state's CalAIM Enhanced Care Management Policy Guide, updated September 2026):
// - The areas a plan must address, and who takes part: ECM section V.2.
// - What a plan holds for a population of focus: "Comprehensive Assessment and Care Management Plan" and "Examples of Applicable ECM Services" under each one, ECM section IV.
// - Actions follow the seven core services, ECM section V.
// - The layout of goals (primary and preventive care, needs of the population, support after a discharge) follows the published ECM care plan form of the first plan.
// Numbers are targets to agree with the member. Nothing here is a clinical threshold: where one matters, the wording asks for the target the member's provider set.
// Wording never speaks for the member. The member's own words are written by a person, from what the member said.

import { carePlanDomains } from './rules.js';

export type Who = 'staff' | 'member' | 'family' | 'outside_provider';
export interface LibraryAction { description: string; responsible_type: Who; frequency?: string }
export interface LibraryGoal { key: string; title: string; domain: string; text: string; problem?: string; measurable: string; target_days: number; objectives: Array<{ text: string; days?: number }>; interventions: LibraryAction[]; core_services: string[]; source: string }

const ECM = 'CalAIM ECM Policy Guide, September 2026'; const CORE = `${ECM}, section V`; const pof = (n: string) => `${ECM}, section IV, ${n}`;
const staff = (description: string, frequency?: string): LibraryAction => ({ description, responsible_type: 'staff', ...(frequency ? { frequency } : {}) });
const member = (description: string, frequency?: string): LibraryAction => ({ description, responsible_type: 'member', ...(frequency ? { frequency } : {}) });
const family = (description: string, frequency?: string): LibraryAction => ({ description, responsible_type: 'family', ...(frequency ? { frequency } : {}) });
const outside = (description: string, frequency?: string): LibraryAction => ({ description, responsible_type: 'outside_provider', ...(frequency ? { frequency } : {}) });

const G = (key: string, domain: string, title: string, text: string, measurable: string, target_days: number, objectives: Array<[string, number?]>, interventions: LibraryAction[], core_services: string[], source = CORE, problem?: string): LibraryGoal =>
  ({ key, domain, title, text, measurable, target_days, objectives: objectives.map(([t, d]) => ({ text: t, ...(d ? { days: d } : {}) })), interventions, core_services, source, ...(problem ? { problem } : {}) });

export const LIBRARY_GOALS: LibraryGoal[] = [
  // ----- Physical and developmental health -----
  G('primary_care', 'physical_developmental', 'Primary and preventive care', 'Have a primary care provider and keep regular and preventive visits.', 'One completed primary care visit and the preventive care that is due is booked or done.', 90,
    [['The assigned primary care provider is confirmed with the health plan, or changed to one the member chooses.', 14], ['A first or follow-up visit is completed.', 60], ['Preventive care that is due is listed and booked.', 90]],
    [staff('Confirm the assigned primary care provider, or help the member choose another.'), staff('Book the visit, arrange a ride and remind the member the day before.'), member('Go to the visit and bring the list of medicines and questions.'), staff('Go along to the visit when the member asks for it.')], ['coordination', 'health_promotion']),
  G('chronic_condition', 'physical_developmental', 'Manage a long-term condition', 'Know the condition and manage it day to day with the care team.', 'The member can say the target the provider set, what to watch for and whom to call; the agreed checks are done.', 180,
    [['The provider’s target and plan for the condition are written in the record.', 30], ['The member can name two warning signs and whom to call.', 60], ['Checks at home are done as often as the provider asked, for four weeks in a row.', 120]],
    [staff('Get the treatment plan and targets from the provider.'), staff('Go over the condition, the warning signs and the plan in plain language.', 'Monthly'), member('Do the agreed checks and write them down.', 'As the provider asked'), staff('Share the results with the provider, and tell them about any warning sign the same day.')], ['coordination', 'health_promotion']),
  G('specialist', 'physical_developmental', 'See a specialist', 'See the specialist the provider recommended and follow up on what they advise.', 'The visit is completed and its results are in the record.', 90,
    [['The referral and any authorization are in place.', 21], ['The visit is completed.', 75], ['The specialist’s advice is shared with the primary care provider and the member.', 90]],
    [staff('Follow the referral and the authorization until there is a date.', 'Weekly'), staff('Arrange a ride, an interpreter and reminders.'), member('Go to the visit.'), staff('Ask for the visit notes and go over them with the member.')], ['coordination']),
  G('medicines', 'medications', 'Medicines', 'Take medicines as prescribed and know what each one is for.', 'One up-to-date list that the member, the pharmacy and the providers share; the member reports missed doses at each contact.', 90,
    [['The medicine list is checked against the bottles and the pharmacy.', 14], ['Reasons for missed doses are known, and one change that helps is in place.', 45], ['The member can say what each medicine is for.', 90]],
    [staff('Ask a nurse, pharmacist or provider to review the list.'), staff('Help set up a pill organizer, reminders, or delivery from the pharmacy.'), member('Take the medicines, and call before stopping one.'), staff('Tell the prescriber about side effects and missed doses.', 'At each contact')], ['coordination', 'health_promotion']),
  G('avoid_ed', 'physical_developmental', 'The right place for care', 'Get care in the right place and before a problem becomes an emergency.', 'Fewer emergency visits than in the six months before the plan started.', 180,
    [['The reasons for the last emergency visits are written down together.', 21], ['The member has a one-page plan: when to call the clinic, use urgent care, or call 911.', 45], ['Every emergency visit is followed by a contact, and what led to it is written down.', 180]],
    [staff('Go through the last visits with the member and find what could have been handled earlier.'), staff('Write the one-page plan with the member and the clinic.'), member('Call the care manager or the nurse line first when it is not an emergency.'), staff('Follow up after each emergency visit.', 'After each visit')], ['coordination', 'transitional', 'health_promotion'], pof('adults at risk for avoidable hospital or ED use'), 'Repeated emergency visits or hospital stays that earlier care could have prevented.'),
  G('after_discharge', 'physical_developmental', 'Support after a hospital or facility stay', 'Get safely from the hospital or facility to home, with all follow-up in place.', 'Follow-up visits are completed, medicines are reviewed, and services at home have started.', 30,
    [['The discharge papers are received and gone over with the member.', 3], ['Medicines are reviewed against the list from before the stay.', 7], ['The follow-up visit is completed.', 14], ['Equipment and services at home are in place.', 30]],
    [staff('Contact the member after discharge and ask how they are.', 'As the transitional care plan says'), staff('Get the discharge plan and share it with the primary care provider.'), staff('Book the follow-up visit and the ride.'), family('Help at home in the first days, as agreed.')], ['transitional', 'coordination']),
  G('child_development', 'physical_developmental', 'Healthy growth and development', 'Keep well-child visits, screenings and immunizations up to date.', 'Visits and immunizations that are due for the child’s age are done or booked.', 90,
    [['What is due is confirmed with the child’s provider.', 21], ['The next well-child visit is completed.', 60], ['A developmental concern has a referral and a date.', 90]],
    [staff('Ask the provider what is due, and book it.'), family('Take the child to the visits.'), staff('Refer to early start, the regional center or the school when there is a concern.')], ['coordination', 'family_supports']),
  G('asthma', 'physical_developmental', 'Asthma under control', 'Breathe well and know what to do when asthma gets worse.', 'A written asthma action plan is in use; triggers at home are found and dealt with.', 120,
    [['The provider has written an asthma action plan, and the member has a copy.', 30], ['Triggers at home are listed.', 45], ['The member shows how they use the inhaler.', 45], ['Work on the triggers has started.', 120]],
    [staff('Ask the provider for the asthma action plan.'), outside('Teach inhaler use and self-management.'), staff('Refer for asthma education and, when the home causes it, asthma remediation.'), member('Use the action plan and note bad days.')], ['health_promotion', 'community_referral'], `${CORE}; DHCS Community Supports: asthma remediation`),
  // ----- Pregnancy and birth -----
  G('prenatal', 'physical_developmental', 'Healthy pregnancy', 'Keep prenatal visits and get ready for the birth.', 'Prenatal visits are kept on the schedule the provider set; a birth plan is in the record.', 120,
    [['A prenatal provider is confirmed and the next visit is booked.', 7], ['The provider’s warning signs and whom to call are gone over.', 14], ['A birth plan, with the hospital, the ride and a support person, is written.', 90]],
    [staff('Book prenatal visits and rides, and remind the member.'), staff('Offer a doula, WIC and a local pregnancy program.'), member('Go to the visits, and call at once with a warning sign.'), staff('Ask any pregnancy program for its own care plan and use it.')], ['coordination', 'family_supports', 'community_referral'], pof('birth equity')),
  G('postpartum', 'physical_developmental', 'Care after birth', 'Recover after birth, with care for parent and baby in place.', 'Postpartum visits are completed, the baby has a provider, and mood has been screened.', 84,
    [['The first postpartum contact with a provider is completed.', 21], ['The baby has a provider and has had the first visits.', 21], ['Mood is screened, and support is in place when it is needed.', 42], ['The full postpartum visit is completed.', 84]],
    [staff('Book visits for parent and baby together where possible.'), outside('Screen for depression and anxiety.'), staff('Connect to feeding support, WIC and home visiting.'), family('Help with the baby and the household, as agreed.')], ['coordination', 'transitional', 'family_supports'], pof('birth equity')),
  // ----- Mental health -----
  G('mental_health_care', 'mental_health', 'Mental health care', 'Have a mental health provider and keep going.', 'Two completed visits and a next one booked.', 90,
    [['The right door is found: the health plan or the county, by the state’s screening.', 21], ['The first visit is completed.', 45], ['A second visit is completed and the next one is booked.', 90]],
    [staff('Complete the referral and stay with it until there is a date.', 'Weekly'), staff('Arrange rides and reminders, and go along when asked.'), member('Go to the visits, and say when it is not a good fit.'), staff('Share the plan with the mental health provider, as the consent allows.')], ['coordination']),
  G('safety_plan', 'mental_health', 'Safety plan', 'Know what to do and whom to call in a crisis.', 'A safety plan made with a clinician is in the record, and the member has a copy.', 14,
    [['A clinician makes the safety plan with the member.', 7], ['The member and the people they choose have a copy.', 14], ['The plan is gone over at each contact.', 90]],
    [outside('Make the safety plan with the member.'), staff('Go over warning signs, contacts and 988.', 'At each contact'), member('Use the plan and call for help early.'), staff('Tell the supervisor and the clinician the same day when risk goes up.')], ['coordination', 'family_supports'], CORE, 'A recent crisis or thoughts of suicide or self-harm.'),
  G('coping', 'mental_health', 'Coping and daily routine', 'Have routines and supports that help on hard days.', 'The member uses two chosen supports in most weeks.', 90,
    [['Two things that help are chosen together.', 21], ['They are used in most weeks for a month.', 60]],
    [staff('Find what has helped before, and build on it.'), member('Try the chosen supports.', 'Weekly'), staff('Refer to a peer or wellness center.')], ['health_promotion', 'community_referral']),
  // ----- Substance use -----
  G('sud_treatment', 'substance_use', 'Substance use treatment', 'Get the substance use treatment that fits, and stay in touch with it.', 'An assessment is completed and treatment has started, or the member has chosen another step.', 60,
    [['The member’s own aim, such as stopping, cutting down or using more safely, is known.', 14], ['The county or provider has completed an assessment.', 30], ['Treatment has started.', 60]],
    [staff('Call the county access line together with the member.'), staff('Ask about medicines for addiction treatment.'), staff('Check the consent for sharing substance use records.'), member('Go to the first appointment.')], ['coordination', 'health_promotion'], pof('adults with serious mental health or substance use needs')),
  G('harm_reduction', 'substance_use', 'Lower the risk of overdose', 'Stay safer while using, or while in recovery.', 'Naloxone is at hand and the member knows how to use it.', 14,
    [['Naloxone is in the home or bag, and someone close knows how to use it.', 14], ['The member has the contacts for local harm reduction services.', 14]],
    [staff('Help get naloxone, and go over how it is used.'), staff('Share local harm reduction services.'), member('Carry naloxone and tell someone close.')], ['health_promotion', 'community_referral'], CORE, 'Risk of overdose.'),
  G('recovery', 'substance_use', 'Stay in recovery', 'Keep the recovery that has started, and have a plan for setbacks.', 'Contact with treatment or a recovery group in most weeks.', 180,
    [['A plan for triggers and setbacks is written.', 30], ['A recovery group or peer contact is regular.', 60]],
    [staff('Write the plan for setbacks with the member.'), member('Go to the group or meet the peer.', 'Weekly'), staff('Refer to recovery housing or sober support when wanted.')], ['health_promotion', 'community_referral']),
  G('tobacco', 'substance_use', 'Tobacco', 'Stop or cut down on smoking or vaping.', 'A quit date is set, and support is in use.', 90,
    [['The member is connected with a quitline or program.', 21], ['A quit date or a smaller first step is set.', 30]],
    [staff('Refer to a free quitline.'), staff('Ask the provider about medicines that help.'), member('Set the date and tell people close to them.')], ['health_promotion']),
  // ----- Dementia -----
  G('memory_evaluation', 'dementia', 'Memory concerns checked', 'Have memory concerns checked by a provider.', 'The evaluation is completed and its result has been explained.', 90,
    [['The concern and examples are written down for the provider.', 14], ['The evaluation is completed.', 75], ['The result and the next steps are explained to the member and the people they choose.', 90]],
    [staff('Book the visit and send the examples ahead, as the consent allows.'), family('Come along and share what they have noticed.'), staff('Go over the result in plain language.')], ['coordination', 'family_supports']),
  G('dementia_support', 'dementia', 'Living well and safely with dementia', 'Live safely at home, with support for the member and the caregiver.', 'Safety risks at home are dealt with; the caregiver has support and a break.', 120,
    [['Safety at home is checked: stove, falls, wandering, medicines, driving.', 30], ['Legal and health care wishes are talked about while the member can take part.', 60], ['The caregiver has training, a contact, and respite.', 90]],
    [staff('Do the home safety check with the member and the caregiver.'), staff('Refer to a caregiver resource center and respite.'), family('Use respite, and say when it is too much.'), staff('Connect to legal aid for planning documents.')], ['family_supports', 'community_referral', 'coordination']),
  // ----- Long-term services and supports -----
  G('ihss', 'ltss', 'Help at home with daily activities', 'Have the help at home that is needed for daily activities.', 'In-Home Support Services or another service is approved and working.', 90,
    [['The state’s long-term services questions are answered.', 14], ['The application is sent.', 21], ['The county’s assessment is completed.', 60], ['A provider has started.', 90]],
    [staff('Fill in the application with the member.'), outside('Complete the health care certification form.'), staff('Prepare the member for the county visit, and be there when asked.'), member('Choose a provider.')], ['coordination', 'community_referral'], `${ECM}, sections IV and V; long-term services questions in APL 17-013`),
  G('stay_home', 'ltss', 'Stay at home safely', 'Keep living at home safely.', 'No move to a facility; needed home changes and services are in place.', 180,
    [['A person trained in person-centered planning leads the plan.', 14], ['What matters most to the member about their care at home is written down.', 14], ['Falls risks are checked and dealt with.', 60], ['Services such as day services, meals, personal care or home changes have started.', 90]],
    [staff('Refer to Community-Based Adult Services, personal care, meals or home modifications, as needed.'), outside('Check strength, balance and equipment needs.'), family('Say what help they can and cannot give.'), staff('Check that every service came as planned.', 'Monthly')], ['coordination', 'community_referral', 'family_supports'], pof('adults at risk of long-term care')),
  G('leave_facility', 'ltss', 'Move from a nursing facility to the community', 'Move from the facility to a home of the member’s choice, and stay there.', 'The member has moved and is still in the community 90 days later.', 180,
    [['What is needed to live in the community is assessed with the facility’s discharge planner.', 30], ['The least restrictive housing that fits is found.', 90], ['Services, equipment and providers are in place before moving day.', 120], ['Contact is kept close in the first month after the move.', 150]],
    [staff('Meet with the member, family, facility and care team.', 'Monthly until the move'), staff('Refer for facility transition services and home changes.'), outside('Order equipment and home health.'), member('Visit and choose the home.')], ['transitional', 'coordination', 'community_referral'], pof('nursing facility residents transitioning to the community')),
  // ----- Oral health -----
  G('dental', 'oral_health', 'Dental care', 'Have a dentist, and take care of dental problems.', 'A dental visit is completed and treatment that is needed is booked.', 90,
    [['A dentist who takes Medi-Cal dental is found.', 21], ['An exam is completed.', 60], ['Treatment that is needed has a date.', 90]],
    [staff('Find a dentist and book the visit.'), staff('Arrange a ride and an interpreter.'), member('Go to the visit.')], ['coordination', 'health_promotion']),
  // ----- Palliative -----
  G('palliative_care', 'palliative', 'Relief and support with a serious illness', 'Have relief from symptoms, and care that follows the member’s wishes.', 'The palliative care referral is decided, and the member’s wishes are in the record.', 45,
    [['The member and the provider have talked about palliative care.', 21], ['The referral is decided.', 30], ['Wishes about treatment and a chosen spokesperson are written down.', 45]],
    [staff('Ask the provider whether palliative care fits, and follow the referral.'), staff('Offer help with an advance directive.'), outside('Treat pain and other symptoms.'), family('Take part in the talks, if the member wants it.')], ['coordination', 'family_supports']),
  // ----- Community and social services -----
  G('benefits', 'community_social', 'Income and benefits', 'Have the income and benefits the member can get.', 'Each benefit that fits is applied for, and decisions are in the record.', 90,
    [['A benefits check is completed.', 21], ['Applications are sent.', 45], ['Decisions are followed up, and appeals are made in time.', 90]],
    [staff('Go through CalFresh, CalWORKs, SSI or SSDI, General Assistance and utility help.'), staff('Help gather ID, birth certificate and proof of income.'), member('Sign and hand in the papers.'), staff('Refer to a benefits advocate or legal aid for an appeal.')], ['community_referral']),
  G('keep_medi_cal', 'community_social', 'Keep Medi-Cal', 'Keep Medi-Cal without a gap.', 'The renewal is sent on time and Medi-Cal stays active.', 365,
    [['The renewal month is in the calendar.', 14], ['The county has the member’s current address and phone.', 30], ['The renewal is sent before its due date.', 330]],
    [staff('Check eligibility.', 'Monthly'), staff('Help with the renewal form when it comes.'), member('Tell the care manager about any letter from the county.')], ['community_referral', 'coordination']),
  G('food', 'food', 'Enough healthy food', 'Have enough healthy food every week.', 'A steady source of food is in place, and no meals are skipped for lack of money.', 60,
    [['CalFresh and, where it fits, WIC are applied for.', 21], ['A nearby food pantry or meal site is in use.', 21], ['Medically supportive food is requested when a condition calls for it.', 45]],
    [staff('Apply for CalFresh with the member.'), staff('Share pantry days and places.'), staff('Refer for medically tailored meals when a condition calls for it.')], ['community_referral']),
  G('transport', 'transportation', 'A way to get to care', 'Be able to get to appointments and services.', 'No appointment is missed for lack of a ride in 60 days.', 60,
    [['The member or helper can book the health plan’s ride.', 21], ['Every visit in the plan has a ride.', 60]],
    [staff('Book the first ride together.'), member('Book rides ahead, as early as the plan asks.'), staff('Report rides that did not come to the plan.')], ['coordination', 'community_referral']),
  G('legal', 'legal', 'Legal problems', 'Deal with legal problems that get in the way of health and housing.', 'The member has legal help, and knows the next date.', 60,
    [['The problem and every deadline are written down.', 7], ['Legal aid has taken the case or named another place.', 30]],
    [staff('Refer to legal aid.'), staff('Put court dates in the calendar, with a ride and a reminder.'), member('Go to the appointments and court dates.')], ['community_referral']),
  G('connections', 'social_supports', 'People and community', 'Have people and activities the member can count on.', 'One regular activity or contact outside of services.', 90,
    [['Interests and people who matter are named.', 21], ['The member has gone to one activity.', 45], ['It has become regular.', 90]],
    [staff('Find groups, faith communities, classes or senior centers that fit.'), member('Go to one activity.'), staff('Go along the first time when asked.')], ['family_supports', 'community_referral']),
  G('caregiver', 'caregiver', 'Support for the caregiver', 'Support the caregiver, so that care at home can go on.', 'The caregiver has a break each month and knows whom to call.', 90,
    [['The caregiver has said what they need.', 21], ['Respite or another break is in place.', 60]],
    [staff('Ask the caregiver how they are doing.', 'Monthly'), staff('Refer to respite and a caregiver resource center.'), family('Use the break, and ask for help early.')], ['family_supports', 'community_referral']),
  G('safety_home', 'safety', 'Be safe', 'Be safe at home and in relationships.', 'A safety plan is in place, and the member has the contacts they want.', 14,
    [['The member is asked alone, in a safe place, how safe they are.', 7], ['An advocate has offered a safety plan.', 14]],
    [staff('Offer a confidential advocate, and make the call together when wanted.'), staff('Check how and where it is safe to contact the member.'), staff('Follow the agency’s reporting rules with the supervisor.')], ['coordination', 'community_referral'], CORE, 'The member said they do not feel safe.'),
  G('education_work', 'education_employment', 'School and work', 'Take a step toward school, training or work.', 'Enrolled, or working with an employment program.', 180,
    [['The member’s interest and what is in the way are clear.', 30], ['The first appointment with the school or program is completed.', 60]],
    [staff('Refer to a job center, adult school or supported employment.'), staff('For youth in or from foster care, help apply for education grants.'), member('Go to the first appointment.')], ['community_referral'], `${CORE}; ${pof('children and youth involved in child welfare')}`),
  // ----- Housing -----
  G('find_housing', 'housing', 'Find a home', 'Find and move into a safe and stable home.', 'A signed lease or a confirmed placement, and the member has moved in.', 180,
    [['The housing assessment is completed, and the member is in the county’s coordinated entry system.', 21], ['ID, proof of income and other papers are ready.', 45], ['Applications are sent, and waiting lists are followed up.', 90], ['The lease is gone over and signed.', 165], ['The member has moved in with the basics they need.', 180]],
    [staff('Refer for housing navigation, and complete coordinated entry with the member.'), staff('Help get ID, a birth certificate and proof of income.'), staff('Search for units, call landlords and go to viewings.', 'Weekly'), member('Go to viewings and answer calls about housing.'), staff('Ask for a housing deposit or rent support when it fits.')], ['community_referral', 'coordination'], pof('people experiencing homelessness'), 'No home, or a place not meant for living.'),
  G('interim_housing', 'housing', 'A safe place for now', 'Have a safe place to stay while looking for a home.', 'The member has a bed or a safe place, and can be reached there.', 14,
    [['Places that fit the member’s health, family and pets are listed.', 3], ['The member has a place to stay.', 14], ['Mail, phone and medicines are sorted out.', 14]],
    [staff('Call shelters, recuperative care and interim housing.', 'Daily until placed'), staff('Set up a mailing address and a way to charge the phone.'), member('Tell the care manager where they are staying.')], ['community_referral', 'coordination'], pof('people experiencing homelessness')),
  G('keep_housing', 'housing', 'Keep the home', 'Keep the home.', 'Rent is paid on time, and no notice from the landlord is open.', 180,
    [['The lease, the rent and the landlord’s contact are in the record.', 14], ['A budget covers rent and utilities.', 45], ['Problems with the landlord or neighbors are dealt with early.', 180]],
    [staff('Go over tenant rights and duties.'), staff('Make a budget with the member.'), staff('Refer for tenancy support, and to legal aid when there is a notice.'), member('Pay the rent and tell the care manager about any notice at once.')], ['community_referral', 'health_promotion'], CORE, 'Behind on rent, a notice from the landlord, or a recent move into housing.'),
  G('home_changes', 'housing', 'A home that fits', 'Have a home that is safe to move around in.', 'The changes are done, and the member can use them.', 120,
    [['A home visit has listed what is needed.', 21], ['The request and the owner’s permission are in place.', 60], ['The work is done and checked.', 120]],
    [outside('Say which changes are needed and why.'), staff('Get the owner’s permission and send the request.'), staff('Check the work with the member.')], ['community_referral'], 'DHCS Community Supports: environmental accessibility adaptations'),
  // ----- Transitions and reentry -----
  G('reentry', 'community_social', 'Return from jail or prison', 'Return to the community with care, benefits and a place to stay.', 'Medi-Cal is active, medicines are not interrupted, and the first visits are completed.', 30,
    [['Medi-Cal and the health plan are active.', 7], ['Medicines are at hand from the first day.', 2], ['A primary care visit and, where needed, a behavioral health visit are completed.', 30], ['The member knows every date with probation or parole.', 7]],
    [staff('Meet the member before or on the day of release, where possible.'), staff('Get the care plan and medicine list from the facility.'), staff('Connect with probation or parole, as the consent allows.'), member('Go to the first visits.')], ['transitional', 'coordination', 'community_referral'], pof('people transitioning from incarceration')),
  // ----- Children and families -----
  G('one_team', 'community_social', 'One team around the child', 'Have everyone who supports the child and family work from one plan.', 'One shared list of who does what; the family knows whom to call first.', 60,
    [['Every program and care coordinator is listed.', 14], ['Their own plans, such as the CCS or Wraparound plan, are in the record.', 30], ['One meeting with the family and the team is held.', 60]],
    [staff('Ask each program for its care plan and use it.'), staff('Hold a team meeting with the family.', 'Every 3 months'), family('Say what matters most and whom to include.')], ['coordination', 'family_supports'], pof('children in CCS and children involved in child welfare')),
  G('school_support', 'education_employment', 'Support at school', 'Have the help at school that the child needs.', 'A school plan is in place or decided, and attendance is steady.', 120,
    [['The family has asked the school in writing for an evaluation, when it is needed.', 30], ['The school meeting is held.', 90]],
    [staff('Help the family write the request.'), family('Go to the school meeting.'), staff('Come along when asked, and share health needs as the consent allows.')], ['family_supports', 'community_referral']),
  G('youth_adulthood', 'community_social', 'Getting ready for adulthood', 'Have the papers, care and support needed as an adult.', 'ID, Medi-Cal, a provider for adults and a place to live are in place.', 365,
    [['Birth certificate, Social Security card and ID are in hand.', 60], ['Medi-Cal for former foster youth is confirmed.', 60], ['A provider for adults is chosen.', 180]],
    [staff('Help get the papers.'), staff('Apply for housing and education support for former foster youth.'), member('Choose the provider and make the first visit.')], ['community_referral', 'transitional'], pof('children and youth involved in child welfare')),
];

export interface LibraryPlan { key: string; name: string; program: 'ecm' | 'cs' | 'chw' | 'doula' | 'asthma' | 'ccm'; population: string | null; condition: string | null; summary: string; goals: string[]; consider: string[]; source: string }
const P = (key: string, name: string, program: LibraryPlan['program'], population: string | null, condition: string | null, summary: string, goals: string[], source: string): LibraryPlan => {
  const covered = new Set(goals.map((g) => LIBRARY_GOALS.find((x) => x.key === g)?.domain)); return { key, name, program, population, condition, summary, goals, consider: program === 'ecm' ? carePlanDomains.map(([d]) => d).filter((d) => !covered.has(d)) : [], source };
};
const CORE_THREE = ['primary_care', 'medicines', 'keep_medi_cal'];

/** Whole plans. `consider` names the areas to ask about that hold no goal yet: each needs a goal or "No need identified" before approval. */
export const LIBRARY_PLANS: LibraryPlan[] = [
  P('ecm_homeless_adult', 'Adults and families experiencing homelessness', 'ecm', 'homeless_adult', null, 'Housing first, with primary care, benefits and food.', ['interim_housing', 'find_housing', 'primary_care', 'medicines', 'benefits', 'food', 'dental'], pof('people experiencing homelessness')),
  P('ecm_homeless_child', 'Children and youth experiencing homelessness', 'ecm', 'homeless_child', null, 'Housing for the family, well-child care, school and food.', ['interim_housing', 'find_housing', 'child_development', 'school_support', 'benefits', 'food', 'dental'], pof('people experiencing homelessness')),
  P('ecm_avoidable', 'Frequent hospital or emergency visits', 'ecm', 'avoidable_utilization', null, 'Find what leads to the visits, and put earlier care in place.', ['avoid_ed', 'primary_care', 'chronic_condition', 'medicines', 'transport', 'keep_medi_cal'], pof('adults at risk for avoidable hospital or ED use')),
  P('ecm_smi_sud_adult', 'Adults with serious mental health or substance use needs', 'ecm', 'smi_sud_adult', null, 'Treatment that lasts, a safety plan, and physical health alongside.', ['mental_health_care', 'safety_plan', 'sud_treatment', 'harm_reduction', 'primary_care', 'medicines', 'connections'], pof('adults with serious mental health or substance use needs')),
  P('ecm_smi_sud_child', 'Children and youth with serious mental health or substance use needs', 'ecm', 'smi_sud_child', null, 'Care for the child, support for the family, and the school.', ['mental_health_care', 'safety_plan', 'one_team', 'school_support', 'child_development', 'caregiver'], pof('children and youth with serious mental health or substance use needs')),
  P('ecm_justice_adult', 'Adults returning from incarceration', 'ecm', 'justice_adult', null, 'The first 30 days, then housing, treatment and work.', ['reentry', 'primary_care', 'medicines', 'find_housing', 'benefits', 'legal', 'education_work'], pof('people transitioning from incarceration')),
  P('ecm_justice_child', 'Youth returning from a correctional facility', 'ecm', 'justice_child', null, 'Return home, with care, school and one team.', ['reentry', 'one_team', 'child_development', 'mental_health_care', 'school_support', 'connections'], pof('people transitioning from incarceration')),
  P('ecm_ltc_risk', 'Adults at risk of long-term care', 'ecm', 'ltc_risk', null, 'Stay at home, with the services and people that make it possible.', ['stay_home', 'ihss', 'primary_care', 'medicines', 'home_changes', 'caregiver', 'dental'], pof('adults at risk of long-term care')),
  P('ecm_nf_transition', 'Moving from a nursing facility to the community', 'ecm', 'nf_transition', null, 'Plan the move with the facility, and stay close after it.', ['leave_facility', 'find_housing', 'ihss', 'primary_care', 'medicines', 'connections'], pof('nursing facility residents transitioning to the community')),
  P('ecm_ccs', 'Children in CCS with other needs', 'ecm', 'ccs', null, 'Uses the CCS plan and adds what it does not cover.', ['one_team', 'child_development', 'specialist', 'caregiver', 'school_support', 'dental', 'transport'], pof('children in CCS')),
  P('ecm_child_welfare', 'Children and youth involved in child welfare', 'ecm', 'child_welfare', null, 'One team, steady care through moves, and the way to adulthood.', ['one_team', 'child_development', 'mental_health_care', 'dental', 'school_support', 'youth_adulthood'], pof('children and youth involved in child welfare')),
  P('ecm_birth_equity', 'Pregnancy and after birth', 'ecm', 'birth_equity', null, 'Prenatal and postpartum care, with support for the family.', ['prenatal', 'postpartum', 'mental_health_care', 'food', 'benefits', 'dental', 'connections'], pof('birth equity')),
  P('condition_diabetes_heart', 'Diabetes, high blood pressure or heart disease', 'ecm', null, 'Long-term condition', 'Know the condition, take the medicines, and see the right providers.', ['chronic_condition', 'medicines', 'primary_care', 'specialist', 'food', 'tobacco', 'dental'], CORE),
  P('condition_dementia', 'Memory loss or dementia', 'ecm', null, 'Dementia', 'Evaluation, safety at home, and support for the caregiver.', ['memory_evaluation', 'dementia_support', 'caregiver', 'ihss', 'primary_care', 'medicines', 'legal'], CORE),
  P('condition_serious_illness', 'Serious illness', 'ecm', null, 'Serious illness', 'Relief, wishes and support for the family.', ['palliative_care', 'medicines', 'ihss', 'caregiver', 'primary_care', 'transport'], CORE),
  P('after_stay', 'After a hospital stay', 'ecm', null, 'Transitional care', 'The first 30 days at home.', ['after_discharge', 'medicines', 'primary_care', 'transport'], `${CORE}, 5. Transitional care services`),
  P('cs_housing_navigation', 'Housing navigation', 'cs', null, null, 'From assessment to move-in.', ['find_housing', 'interim_housing', 'benefits', 'keep_medi_cal'], 'DHCS Community Supports: housing transition navigation services'),
  P('cs_tenancy', 'Keeping a home', 'cs', null, null, 'Tenancy support after a move or a notice.', ['keep_housing', 'benefits', 'connections', 'legal'], 'DHCS Community Supports: housing tenancy and sustaining services'),
  P('cs_personal_care', 'Personal care and homemaker services', 'cs', null, null, 'Help at home while other services are put in place.', ['ihss', 'stay_home', 'caregiver'], 'DHCS Community Supports: personal care and homemaker services'),
  P('cs_meals', 'Medically tailored meals', 'cs', null, null, 'Food that supports a health condition.', ['food', 'chronic_condition', 'primary_care'], 'DHCS Community Supports: medically tailored meals and medically supportive food'),
  P('cs_asthma', 'Asthma remediation', 'cs', null, 'Asthma', 'Triggers at home, and an action plan.', ['asthma', 'home_changes', 'tobacco'], 'DHCS Community Supports: asthma remediation'),
  P('chw_health', 'Community health worker services', 'chw', null, null, 'Health education and navigation for one or two needs.', ['primary_care', 'chronic_condition', 'benefits', 'food'], `${CORE}; the plan of care is written by a licensed provider where the benefit asks for one`),
  P('doula_care', 'Doula services', 'doula', 'birth_equity', null, 'Support before, during and after birth.', ['prenatal', 'postpartum', 'connections'], pof('birth equity')),
  P('ccm_monthly', 'Chronic care management', 'ccm', null, 'Two or more long-term conditions', 'Monthly care management of long-term conditions.', [...CORE_THREE, 'chronic_condition', 'specialist', 'after_discharge'], `${CORE}; the comprehensive care plan follows the member’s billing provider`),
];
