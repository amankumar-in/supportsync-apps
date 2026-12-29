// What our own assessment turns into work: the first thing to do for each finding, with the days until it is due, and the goals for findings that no goal of the starter library fits.
// The questions themselves (own-assessment.ts) are not touched by it, so an assessment that is signed already gets the same. Nothing here is saved by itself: plan-start.ts offers it, and the care
// manager keeps, changes or drops each goal and each task. A line never says more than the goal it stands under, because a plan and its tasks are read by more people than the answers.
// Precedent: Asana's goal templates (a goal opens with its first tasks and their dates) and Epic's Care Plan "suggested interventions" beside the finding.
import type { LibraryGoal } from './plan-library.js';

const SOURCE = 'CalAIM ECM Policy Guide, September 2026, section V';
const staff = (description: string) => ({ description, responsible_type: 'staff' as const }); const member = (description: string) => ({ description, responsible_type: 'member' as const });
export const OWN_GOALS: LibraryGoal[] = [
  { key: 'own_pain', domain: 'physical_developmental', title: 'Less pain', text: 'Have a plan for the pain, so that it gets less in the way of the day.', measurable: 'The member says that pain stops them less often than when the plan started.', target_days: 90, core_services: ['coordination', 'health_promotion'], source: SOURCE,
    objectives: [{ text: 'A provider has looked at the pain.', days: 30 }, { text: 'The member can say what helps and what to do on a bad day.', days: 60 }], interventions: [staff('Ask about physical therapy or other treatment that the provider recommends.'), member('Write down when the pain is worst and what helps.')] },
  { key: 'own_health_words', domain: 'physical_developmental', title: 'Health information that makes sense', text: 'Understand health forms, visits and care instructions.', measurable: 'The member can say in their own words what the care instructions ask of them.', target_days: 90, core_services: ['health_promotion', 'coordination'], source: SOURCE,
    objectives: [{ text: 'It is written down what helps: large print, plain words, an interpreter, somebody who comes along.', days: 14 }, { text: 'The next visit was held with that help.', days: 60 }], interventions: [staff('Tell the providers what helps the member understand.'), staff('Go along to a visit when the member asks for it.'), member('Say when something is not clear.')] },
  { key: 'own_falls', domain: 'ltss', title: 'No falls', text: 'Move around without falling.', measurable: 'No fall in 90 days.', target_days: 90, core_services: ['coordination', 'health_promotion'], source: SOURCE,
    objectives: [{ text: 'A provider has checked the risk of falls.', days: 30 }, { text: 'What the member can trip over at home is dealt with.', days: 45 }], interventions: [staff('Go through the home with the member for things to trip over, light and rails.'), staff('Ask about physical therapy for strength and balance.'), member('Tell the care manager about any fall.')] },
  { key: 'own_home_hazards', domain: 'safety', title: 'A safe home', text: 'Have a home without hazards for the people who live in it.', measurable: 'Each hazard found in the assessment is dealt with.', target_days: 30, core_services: ['health_promotion', 'community_referral'], source: SOURCE,
    objectives: [{ text: 'What is missing at home is in place.', days: 30 }], interventions: [staff('Look for a program that gives the equipment free of charge.')] },
];

/** By the key of the finding: the goal, where the library's own does not fit, and the first thing to do with the days until it is due. */
export const FIRST: Record<string, { goal?: string; do: string; days: number }> = {
  homeless: { do: 'Complete the housing assessment for the county’s coordinated entry system', days: 14 }, may_be_homeless: { do: 'Check with the supervisor whether this counts as homelessness', days: 3 }, papers: { do: 'Start on the ID that is needed first', days: 7 }, county_system: { do: 'Sign up with the county’s housing system together', days: 7 }, eviction: { do: 'Go over the rent and any notice, and refer for help to keep the home', days: 3 }, facility: { do: 'Talk with the facility’s discharge planner about moving home', days: 14 }, home_unsafe: { do: 'Ask the provider for a home safety check', days: 14 },
  home_problems: { do: 'Go over who can fix the problem, and ask for the repair', days: 7 },
  foster: { do: 'Ask the social worker for the case plan and the health contacts', days: 14 }, school_plan: { do: 'Help the family ask the school in writing for an evaluation', days: 14 }, school_missed: { do: 'Find out with the family why school days are missed', days: 14 }, school_liaison: { do: 'Contact the school’s homeless liaison with the family', days: 7 },
  growing: { do: 'Refer for a developmental evaluation', days: 14 }, adult_life: { do: 'Go over ID papers and a doctor for adults with the youth', days: 30 }, money: { do: 'Go through the benefits that fit, and start the applications', days: 14 }, no_income: { do: 'Start an application for income benefits', days: 14 }, benefits_wanted: { do: 'Start the application for the first benefit together', days: 7 }, looking_for_work: { do: 'Refer to a job or training program', days: 14 }, job: { do: 'Go over what makes the job hard, and who can help', days: 14 }, no_phone: { do: 'Apply for a free or low-cost phone together', days: 7 },
  food: { do: 'Apply for CalFresh together, and share the nearest food pantry', days: 7 }, hungry: { do: 'Apply for CalFresh together, and share the nearest food pantry', days: 7 }, rides: { do: 'Book the next ride together through the health plan', days: 7 },
  lonely: { do: 'Find a group or activity nearby that the member would like', days: 21 }, seldom: { do: 'Pick one person to call or visit each week', days: 14 }, support: { do: 'Find a group or activity nearby that the member would like', days: 21 }, no_family_help: { do: 'Agree whom to call when help is needed, and write it down', days: 14 },
  pain: { goal: 'own_pain', do: 'Book a visit with the doctor about the pain', days: 14 }, hospital_30: { do: 'Book the follow-up visit after the hospital, and go over the medicines', days: 7 }, hospital_6: { do: 'Go over what led to the last emergency visits, and agree whom to call first', days: 14 },
  new_condition: { do: 'Get the treatment plan for the new diagnosis, and go over it together', days: 14 }, conditions: { do: 'Ask the doctor for the treatment plan and its targets', days: 21 }, conditions_more: { do: 'Ask the doctor for the treatment plan and its targets', days: 21 }, child_conditions: { do: 'Ask the doctor for the treatment plan and its targets', days: 21 }, asthma: { do: 'Ask the doctor for a written asthma action plan', days: 14 },
  no_doctor: { do: 'Help choose a regular doctor through the health plan, and book the first visit', days: 14 }, checkup: { do: 'Book a checkup with the primary care provider', days: 14 }, vaccines: { do: 'Check which vaccines are due, and book them', days: 21 }, senses: { do: 'Book a vision or hearing test', days: 30 }, forms: { goal: 'own_health_words', do: 'Go over the care instructions in plain language', days: 14 },
  health_poor: { do: 'Book a visit with the doctor about how they feel', days: 14 }, eating: { do: 'Book a visit with the doctor about eating', days: 14 }, vaccine_help: { do: 'Check which vaccines are due, and book them', days: 21 }, diabetic_eye: { do: 'Book a diabetic eye exam', days: 21 },
  teeth: { do: 'Find a dentist and book the first open visit', days: 7 }, missed_doses: { do: 'Arrange a medication review with a pharmacist or nurse', days: 7 }, medicine_access: { do: 'Call the pharmacy together about what is holding things up', days: 3 }, medicine_review: { do: 'Arrange a medication review with a pharmacist or nurse', days: 7 }, medicine_help: { do: 'Set up a pill organizer or reminders', days: 14 },
  activities: { do: 'Fill in the application for help at home together', days: 14 }, more_help: { do: 'Fill in the application for help at home together', days: 14 }, falls: { goal: 'own_falls', do: 'Ask the doctor to check the risk of falls', days: 14 }, falls_often: { goal: 'own_falls', do: 'Ask the doctor to check the risk of falls', days: 7 }, others_worry: { do: 'Talk with the member and the family about what worries them', days: 14 }, equipment: { do: 'Ask the doctor to order the equipment that is needed', days: 14 },
  caregiver: { do: 'Refer the caregiver to respite and a caregiver resource center', days: 14 }, palliative: { do: 'Send the palliative care referral', days: 7 },
  prenatal_screening: { do: 'Ask the prenatal doctor about screening tests', days: 3 }, family_leave: { do: 'Go over Paid Family Leave, and apply together', days: 7 }, baby_dentist: { do: 'Find a dentist for the baby who takes Medi-Cal', days: 21 }, ccs_ends: { do: 'Ask CCS about the plan for moving to adult care', days: 21 },
  pregnant: { do: 'Check the date of the next prenatal visit, and book it when there is none', days: 7 }, after_pregnancy: { do: 'Check that the postpartum visit is done or booked', days: 7 }, loss_support: { do: 'Refer to a counselor or a support group', days: 14 },
  mood_support: { do: 'Refer to a counselor or a support group', days: 7 }, mind_crisis: { do: 'Book a follow-up visit with a mental health provider', days: 7 }, no_safety_plan: { do: 'Make a safety plan together with a clinician', days: 3 },
  mind_who: { do: 'Help find out who gives this care', days: 7 }, mind_hospital: { do: 'Book a follow-up visit with a mental health provider', days: 7 }, mind_conditions: { do: 'Find out who treats the member, and book the next visit', days: 14 }, hard_past: { do: 'Refer to a counselor or a support group', days: 14 }, memory: { do: 'Book a visit to have memory and thinking checked', days: 21 }, memory_yearly: { do: 'Ask the doctor for the yearly memory check', days: 21 }, dementia: { do: 'Check safety at home with the member and the caregiver', days: 21 },
  use_screen: { do: 'Do a longer alcohol or drug screen', days: 7 }, substances: { do: 'Offer to call the county access line together', days: 7 }, overdose: { do: 'Help get naloxone, and go over how it is used', days: 3 }, detox: { do: 'Offer to call the county access line together', days: 3 }, injected: { do: 'Ask the doctor about health screening', days: 14 }, use_at_home: { do: 'Talk about what would help at home', days: 7 }, tobacco: { do: 'Refer to a free quitline', days: 14 }, pressured: { do: 'Go over a safety plan with the supervisor', days: 1 },
  place_unsafe: { do: 'Go over a safety plan with the supervisor', days: 1 }, uninvited: { do: 'Go over a safety plan with the supervisor', days: 1 }, afraid: { do: 'Go over a safety plan with the supervisor', days: 1 }, money_taken: { do: 'Go over a safety plan with the supervisor', days: 1 }, locked_up: { goal: 'own_home_hazards', do: 'Go over how to lock away what is dangerous at home', days: 7 }, sleep: { goal: 'own_home_hazards', do: 'Go over safe sleep for the baby, and help get a crib', days: 3 }, car_seat: { goal: 'own_home_hazards', do: 'Help get the right car seat', days: 7 },
  legal: { do: 'Write down the next date, and refer to legal aid', days: 14 }, reentry: { do: 'Ask for the reentry care plan', days: 3 }, reentry_medicines: { do: 'Check that medicines will not run out', days: 1 }, reentry_restored: { do: 'Go over what is missing, and start with Medi-Cal', days: 3 },
};
/** More that often helps with each finding, offered as picks beside the first step so that nobody has to know what to write. Staff choose; nothing here is chosen for them. */
export const MORE: Record<string, Array<{ do: string; days: number }>> = {
  homeless: [{ do: 'Refer to housing navigation through the health plan', days: 7 }, { do: 'Call 2-1-1 together for a bed tonight', days: 1 }, { do: 'Help get ID and income papers for housing applications', days: 14 }],
  may_be_homeless: [{ do: 'Refer to housing navigation through the health plan', days: 7 }],
  eviction: [{ do: 'Refer to legal aid about the eviction', days: 2 }, { do: 'Call 2-1-1 together for help with rent', days: 3 }, { do: 'Help write to the landlord about a payment plan', days: 7 }],
  facility: [{ do: 'Refer to community transition help through the health plan', days: 14 }, { do: 'List what is needed at home before the move', days: 14 }],
  home_unsafe: [{ do: 'Ask the health plan about home changes like ramps and grab bars', days: 14 }, { do: 'Help ask the landlord for repairs or changes', days: 14 }],
  foster: [{ do: 'Set up a call with the caregiver and the social worker', days: 14 }, { do: 'Check that medical and dental visits are up to date', days: 21 }],
  school_plan: [{ do: 'Go to the school meeting with the family', days: 30 }, { do: 'Help gather records for the school', days: 14 }],
  school_missed: [{ do: 'Meet with the school about attendance', days: 14 }, { do: 'Look into rides to school', days: 7 }, { do: 'Book a doctor visit if health is the reason', days: 14 }],
  school_liaison: [{ do: 'Ask the school about rides, meals and supplies', days: 7 }],
  growing: [{ do: 'Book a visit with the child’s doctor about the worry', days: 14 }, { do: 'Refer to the Regional Center', days: 14 }, { do: 'Ask the school for an evaluation', days: 14 }],
  adult_life: [{ do: 'Refer to a job or training program', days: 21 }, { do: 'Help apply for ID papers', days: 14 }, { do: 'Practice making an appointment together', days: 21 }],
  money: [{ do: 'Call 2-1-1 together for help with rent, bills and food', days: 7 }, { do: 'Apply for help with the electric and gas bills', days: 14 }, { do: 'Apply for CalFresh', days: 7 }, { do: 'Ask the pharmacy which medicines Medi-Cal covers', days: 7 }, { do: 'Make a simple monthly budget together', days: 21 }],
  no_income: [{ do: 'Go to the county benefits office together', days: 14 }, { do: 'Check whether disability benefits fit', days: 14 }, { do: 'Refer to a job program', days: 21 }],
  food: [{ do: 'Visit a food pantry together this week', days: 7 }, { do: 'Ask the health plan about meals for a health condition', days: 14 }, { do: 'Sign up for home-delivered or group meals', days: 14 }, { do: 'Apply for WIC if pregnant or caring for a child under 5', days: 14 }],
  hungry: [{ do: 'Visit a food pantry together this week', days: 7 }, { do: 'Ask the health plan about meals for a health condition', days: 14 }, { do: 'Sign up for home-delivered or group meals', days: 14 }, { do: 'Apply for WIC if pregnant or caring for a child under 5', days: 14 }],
  rides: [{ do: 'Teach how to book a ride with the health plan', days: 14 }, { do: 'Set ride reminders for the next visits', days: 7 }, { do: 'Apply for a low-cost bus pass', days: 14 }, { do: 'Ask for phone or video visits', days: 14 }],
  lonely: [{ do: 'Set up a weekly check-in call', days: 7 }, { do: 'Refer to a senior or community center', days: 14 }, { do: 'Help reconnect with family or a friend', days: 21 }, { do: 'Offer a visit with a counselor', days: 14 }],
  support: [{ do: 'List the people who can help, and how', days: 14 }, { do: 'Refer to a peer or support group', days: 14 }, { do: 'Set up a weekly check-in call', days: 7 }],
  no_family_help: [{ do: 'Look into paid help at home', days: 14 }, { do: 'Set up a weekly check-in call', days: 7 }],
  pain: [{ do: 'Write down when the pain is worst, for the doctor', days: 7 }, { do: 'Ask the doctor about physical therapy', days: 21 }],
  hospital_30: [{ do: 'Get the discharge papers', days: 3 }, { do: 'Check that new medicines are filled', days: 2 }, { do: 'Call in two days to see how things are going', days: 2 }],
  hospital_6: [{ do: 'Share the nurse advice line and urgent care hours', days: 7 }, { do: 'Book a regular doctor visit', days: 14 }],
  new_condition: [{ do: 'Write down questions for the next visit', days: 7 }, { do: 'Book any specialist visit or test', days: 14 }],
  conditions: [{ do: 'Go over the warning signs and whom to call', days: 14 }, { do: 'Book the next visit for the condition', days: 14 }, { do: 'Refer to a health education class', days: 21 }],
  conditions_more: [{ do: 'Go over the warning signs and whom to call', days: 14 }, { do: 'Book the next visit for the condition', days: 14 }],
  child_conditions: [{ do: 'Go over the warning signs and whom to call', days: 14 }, { do: 'Share the care plan with the school', days: 21 }],
  asthma: [{ do: 'Check that inhalers are filled and used correctly', days: 7 }, { do: 'Ask the health plan about asthma triggers at home', days: 21 }],
  no_doctor: [{ do: 'Go along to the first visit', days: 30 }],
  checkup: [{ do: 'Set up a ride and a reminder for the checkup', days: 14 }, { do: 'Write down questions for the doctor', days: 14 }],
  vaccines: [{ do: 'Look up the vaccine record', days: 14 }],
  senses: [{ do: 'Ask about glasses or hearing aids through Medi-Cal', days: 30 }],
  forms: [{ do: 'Ask for an interpreter or large print', days: 7 }, { do: 'Go along to the next visit to take notes', days: 30 }],
  teeth: [{ do: 'Call Medi-Cal Dental together to find a dentist', days: 7 }, { do: 'Set up a ride to the dentist', days: 7 }, { do: 'Get urgent dental care if there is swelling or fever', days: 1 }],
  missed_doses: [{ do: 'Set up a pill organizer or reminders', days: 7 }, { do: 'Ask the pharmacy to deliver medicines', days: 7 }, { do: 'Ask why doses are missed, and tell the doctor', days: 7 }],
  medicine_help: [{ do: 'Ask the pharmacy to pack pills by day', days: 7 }, { do: 'Go over what each medicine is for', days: 14 }],
  activities: [{ do: 'Ask the doctor for the form that home help needs', days: 14 }, { do: 'Ask the health plan about personal care help', days: 14 }, { do: 'Look into an adult day program', days: 21 }],
  more_help: [{ do: 'Ask for more hours of home help', days: 14 }, { do: 'Ask the health plan about personal care help', days: 14 }],
  falls: [{ do: 'Look for trip hazards at home together', days: 7 }, { do: 'Ask the doctor about physical therapy', days: 14 }, { do: 'Ask about a medical alert button', days: 21 }],
  others_worry: [{ do: 'Book a doctor visit about what they noticed', days: 14 }],
  equipment: [{ do: 'Follow up with the supplier every week', days: 14 }, { do: 'Look for a loaner while waiting', days: 7 }],
  caregiver: [{ do: 'Plan one regular break each week', days: 14 }, { do: 'Refer to a caregiver support group', days: 14 }],
  palliative: [{ do: 'Talk with the doctor about the referral', days: 7 }, { do: 'Offer help with an advance directive', days: 21 }],
  pregnant: [{ do: 'Apply for WIC', days: 7 }, { do: 'Refer to a doula through Medi-Cal', days: 14 }, { do: 'Set up rides to prenatal visits', days: 7 }],
  after_pregnancy: [{ do: 'Check on mood and sleep every week', days: 7 }, { do: 'Refer for help with feeding', days: 7 }, { do: 'Book the baby’s next checkup', days: 7 }],
  loss_support: [{ do: 'Set up a weekly check-in call', days: 7 }],
  mind_hospital: [{ do: 'Call in two days to see how things are going', days: 2 }, { do: 'Go over warning signs and whom to call', days: 3 }, { do: 'Go along to the first visit', days: 14 }],
  mind_who: [{ do: 'Call the health plan or the county to ask', days: 7 }],
  mind_conditions: [{ do: 'Call the health plan for a mental health provider', days: 7 }, { do: 'Go along to the next visit', days: 21 }],
  hard_past: [{ do: 'Call the health plan for a mental health provider', days: 7 }, { do: 'Share peer support choices', days: 14 }],
  memory: [{ do: 'Ask family what changes they noticed', days: 14 }, { do: 'Set up reminders for pills and visits', days: 7 }],
  dementia: [{ do: 'Refer the caregiver for support', days: 14 }, { do: 'Look into an adult day program', days: 21 }],
  use_screen: [{ do: 'Talk about the risks and agree on a next step', days: 7 }],
  substances: [{ do: 'Refer to treatment the member chooses', days: 7 }, { do: 'Share a peer or recovery group', days: 7 }, { do: 'Ask the doctor about medicines that help', days: 14 }],
  overdose: [{ do: 'Offer to talk with a treatment program today', days: 1 }, { do: 'Ask the doctor about medicines that help', days: 7 }],
  tobacco: [{ do: 'Ask the doctor about medicines to help quit', days: 14 }, { do: 'Set a quit date together', days: 21 }],
  afraid: [{ do: 'Check that they are safe right now, and call 911 if not', days: 1 }, { do: 'Ask the supervisor whether a report is required', days: 1 }, { do: 'Call a domestic violence or abuse hotline together', days: 1 }, { do: 'Agree on a safe way and time to reach them', days: 1 }],
  money_taken: [{ do: 'Ask the supervisor whether a report is required', days: 1 }, { do: 'Help call the bank to protect the account', days: 1 }, { do: 'Refer to legal aid', days: 7 }],
  pressured: [{ do: 'Agree on a safe way and time to reach them', days: 1 }],
  locked_up: [{ do: 'Help get a lock box', days: 7 }],
  sleep: [{ do: 'Go over safe sleep with everyone who cares for the baby', days: 7 }],
  car_seat: [{ do: 'Book a free car seat check', days: 14 }],
  papers: [{ do: 'Help get a no-fee ID', days: 14 }, { do: 'Help order the birth certificate', days: 14 }, { do: 'Help ask for a new Social Security card', days: 14 }],
  county_system: [{ do: 'Ask where they are on the list', days: 30 }],
  prenatal_screening: [{ do: 'Write down questions for the prenatal doctor', days: 3 }],
  family_leave: [{ do: 'Ask their work about leave', days: 7 }],
  baby_dentist: [{ do: 'Set up a ride for the baby’s dentist visit', days: 21 }],
  ccs_ends: [{ do: 'Find an adult doctor for the condition', days: 60 }],
  home_problems: [{ do: 'Ask the county about a home inspection', days: 14 }, { do: 'Refer to legal aid about repairs', days: 14 }],
  benefits_wanted: [{ do: 'Go to the county benefits office together', days: 14 }, { do: 'Gather the papers for the application', days: 7 }],
  looking_for_work: [{ do: 'Help write a resume', days: 21 }, { do: 'Check how work would change their benefits', days: 14 }],
  job: [{ do: 'Refer to legal aid about rights at work', days: 14 }],
  no_phone: [{ do: 'Agree on another way to reach them', days: 1 }],
  seldom: [{ do: 'Set up a weekly check-in call', days: 7 }, { do: 'Refer to a senior or community center', days: 14 }],
  health_poor: [{ do: 'Write down questions for the doctor', days: 7 }],
  eating: [{ do: 'Ask the doctor about a dietitian or a swallowing test', days: 21 }, { do: 'Check whether tooth pain makes eating hard', days: 14 }],
  vaccine_help: [{ do: 'Look up the vaccine record', days: 14 }, { do: 'Set up a ride for the vaccines', days: 14 }],
  diabetic_eye: [{ do: 'Set up a ride to the eye exam', days: 21 }],
  medicine_access: [{ do: 'Ask the pharmacy to deliver medicines', days: 7 }, { do: 'Ask the doctor about a refill or another medicine', days: 3 }, { do: 'Ask the health plan which medicines are covered', days: 7 }],
  medicine_review: [{ do: 'Gather all the pill bottles for the review', days: 7 }],
  falls_often: [{ do: 'Look for trip hazards at home together', days: 7 }, { do: 'Ask the doctor about physical therapy', days: 14 }, { do: 'Ask about a medical alert button', days: 21 }],
  mood_support: [{ do: 'Set up a weekly check-in call', days: 7 }],
  mind_crisis: [{ do: 'Get the discharge papers', days: 3 }, { do: 'Go over warning signs and whom to call', days: 3 }],
  no_safety_plan: [{ do: 'Write down the crisis line, 988, with them', days: 1 }],
  memory_yearly: [{ do: 'Go along to the memory check', days: 30 }],
  detox: [{ do: 'Book a follow-up visit with the treatment program', days: 7 }],
  injected: [{ do: 'Help get naloxone', days: 3 }],
  use_at_home: [{ do: 'Find support for the family', days: 14 }],
  place_unsafe: [{ do: 'Check that they are safe right now, and call 911 if not', days: 1 }, { do: 'Ask the supervisor whether a report is required', days: 1 }, { do: 'Look for another safe place to stay', days: 1 }, { do: 'Agree on a safe way and time to reach them', days: 1 }],
  uninvited: [{ do: 'Check that they are safe right now, and call 911 if not', days: 1 }, { do: 'Ask the supervisor whether a report is required', days: 1 }, { do: 'Refer to legal aid', days: 7 }],
  reentry: [{ do: 'Call the care manager from before release', days: 3 }, { do: 'Book a first visit with the doctor', days: 7 }],
  reentry_medicines: [{ do: 'Book a visit with a doctor who can refill them', days: 3 }],
  reentry_restored: [{ do: 'Help apply for ID papers', days: 7 }, { do: 'Go to the county benefits office together', days: 7 }],
  legal: [{ do: 'Set up a ride and a reminder for the date', days: 7 }, { do: 'Help gather papers for the hearing', days: 14 }],
};
/** Every step that is offered for a finding, the first one first. */
export const stepsOf = (key: string): Array<{ do: string; days: number }> => [...(FIRST[key] ? [FIRST[key]!] : []), ...(MORE[key] ?? [])];
/** A goal that only a screening asked for starts with the first action of the library. */
export const FIRST_DAYS = 7;
/** More than two tasks to begin with are a list nobody starts: the others are offered. */
export const FIRST_TASKS = 2;
/** What is due this soon stands beside the step that was agreed with the member; anything later is only offered then. */
export const URGENT_DAYS = 3;
/** How many goals a plan starts with. More overwhelm the member: the others are offered, not chosen. A safety goal is never held back for it. */
export const FIRST_GOALS = 3;
/** Checkups, screenings and learning about one's own health, in the order in which one is taken: every first plan has one of them. */
export const HEALTH_GOALS = ['primary_care', 'own_health_words', 'chronic_condition', 'dental', 'medicines'];

/** What a goal in the member’s own words is about: the goals of the library that are about the same, and the words that say so. Where one of them was found too, both become one goal; where none was, it says only which area of life it is.
 *  Words about mental health, substances and memory are left as they are said: a need there is told in general words, and a match would name it. */
export const TOPICS: Array<{ goals: string[]; words: RegExp }> = [
  { goals: ['chronic_condition', 'asthma'], words: /blood sugar|\b(diabet\w*|insulin|a1c|blood pressure|hypertension|cholesterol|heart failure|copd|asthma|inhalers?)\b/i },
  { goals: ['own_pain'], words: /\b(pain|hurts?|aches?)\b/i }, { goals: ['dental'], words: /\b(dentist|dental|teeth|tooth)\b/i }, { goals: ['medicines'], words: /\b(medicines?|medications?|meds|pills?|prescriptions?|refills?)\b/i },
  { goals: ['primary_care'], words: /\b(dr\b|doctors?|check-?ups?|primary care|pcp)/i }, { goals: ['own_falls'], words: /\b(falls?|falling|balance|steady)\b/i }, { goals: ['ihss', 'stay_home'], words: /\b(help at home|home help|ihss)\b/i },
  { goals: ['find_housing', 'keep_housing', 'interim_housing'], words: /\b(housing|apartment|(place|somewhere) to (live|sleep|stay)|(my )?own place|rent|evict\w*|shelter)\b/i }, { goals: ['food'], words: /\b(food|groceries|calfresh|pantry|hungry)\b/i }, { goals: ['transport'], words: /\b(rides?|transportation|bus pass|to my (appointments|visits))\b/i },
  { goals: ['education_work'], words: /\b(jobs?|work|school|college|training|ged)\b/i }, { goals: ['benefits'], words: /\b(bills?|benefits|income|ssi|money)\b/i }, { goals: ['connections'], words: /\b(friends?|lonely|meet people)\b/i }, { goals: ['legal'], words: /\b(court|lawyer|legal)\b/i },
];
/** The goals that somebody’s words are about, by the first thing they name. What stands after “so I can” is why they want it, not what. */
export function aboutGoals(said: string): string[] {
  const what = said.split(/ so (?:that )?(?:i|we|he|she|they)\b| because | in order to /i)[0]!; const at = TOPICS.map((t) => ({ goals: t.goals, i: what.search(t.words) })).filter((t) => t.i >= 0).sort((a, b) => a.i - b.i); return at[0]?.goals ?? [];
}
/** Something a person does, once or again and again (“Check blood sugar every morning”), and not what they want to reach: a step toward the goal that is about the same. */
export const isStep = (said: string): boolean => /^(i (want|need|would like|’d like|'d like|plan) to )?(check|test|measure|see|visit|call|book|schedule|make an? (appointment|visit)|go to|take|ask|apply|fill (in|out)|pick up|refill|sign up|write down|keep a log|attend) /i.test(said.trim());
/** The area of life of a goal. Everything about the body is one: three goals to start with should not all be about it. */
export const lifeArea = (g: { key: string; domain: string }): string => (['physical_developmental', 'medications', 'oral_health', 'palliative'].includes(g.domain) ? 'health' : g.domain === 'other' ? g.key : g.domain);
