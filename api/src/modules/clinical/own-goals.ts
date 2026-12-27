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
  homeless: { do: 'Complete the housing assessment for the county’s coordinated entry system', days: 14 }, eviction: { do: 'Go over the rent and any notice, and refer for help to keep the home', days: 3 }, facility: { do: 'Talk with the facility’s discharge planner about moving home', days: 14 }, home_unsafe: { do: 'Ask the provider for a home safety check', days: 14 },
  foster: { do: 'Ask the social worker for the case plan and the health contacts', days: 14 }, school_plan: { do: 'Help the family ask the school in writing for an evaluation', days: 14 }, school_missed: { do: 'Find out with the family why school days are missed', days: 14 }, school_liaison: { do: 'Contact the school’s homeless liaison with the family', days: 7 },
  growing: { do: 'Refer for a developmental evaluation', days: 14 }, adult_life: { do: 'Go over ID papers and a doctor for adults with the youth', days: 30 }, money: { do: 'Go through the benefits that fit, and start the applications', days: 14 }, no_income: { do: 'Start an application for income benefits', days: 14 },
  food: { do: 'Apply for CalFresh together, and share the nearest food pantry', days: 7 }, hungry: { do: 'Apply for CalFresh together, and share the nearest food pantry', days: 7 }, rides: { do: 'Book the next ride together through the health plan', days: 7 },
  lonely: { do: 'Find a group or activity nearby that the member would like', days: 21 }, support: { do: 'Find a group or activity nearby that the member would like', days: 21 }, no_family_help: { do: 'Agree whom to call when help is needed, and write it down', days: 14 },
  pain: { goal: 'own_pain', do: 'Book a visit with the doctor about the pain', days: 14 }, hospital_30: { do: 'Book the follow-up visit after the hospital, and go over the medicines', days: 7 }, hospital_6: { do: 'Go over what led to the last emergency visits, and agree whom to call first', days: 14 },
  new_condition: { do: 'Get the treatment plan for the new diagnosis, and go over it together', days: 14 }, conditions: { do: 'Ask the doctor for the treatment plan and its targets', days: 21 }, conditions_more: { do: 'Ask the doctor for the treatment plan and its targets', days: 21 }, child_conditions: { do: 'Ask the doctor for the treatment plan and its targets', days: 21 }, asthma: { do: 'Ask the doctor for a written asthma action plan', days: 14 },
  checkup: { do: 'Book a checkup with the primary care provider', days: 14 }, vaccines: { do: 'Check which vaccines are due, and book them', days: 21 }, senses: { do: 'Book a vision or hearing test', days: 30 }, forms: { goal: 'own_health_words', do: 'Go over the care instructions in plain language', days: 14 },
  teeth: { do: 'Find a dentist and book the first open visit', days: 7 }, missed_doses: { do: 'Arrange a medication review with a pharmacist or nurse', days: 7 }, medicine_help: { do: 'Set up a pill organizer or reminders', days: 14 },
  activities: { do: 'Fill in the application for help at home together', days: 14 }, more_help: { do: 'Fill in the application for help at home together', days: 14 }, falls: { goal: 'own_falls', do: 'Ask the doctor to check the risk of falls', days: 14 }, others_worry: { do: 'Talk with the member and the family about what worries them', days: 14 }, equipment: { do: 'Ask the doctor to order the equipment that is needed', days: 14 },
  caregiver: { do: 'Refer the caregiver to respite and a caregiver resource center', days: 14 }, palliative: { do: 'Send the palliative care referral', days: 7 },
  pregnant: { do: 'Check the date of the next prenatal visit, and book it when there is none', days: 7 }, after_pregnancy: { do: 'Check that the postpartum visit is done or booked', days: 7 }, loss_support: { do: 'Refer to a counselor or a support group', days: 14 },
  mind_hospital: { do: 'Book a follow-up visit with a mental health provider', days: 7 }, mind_conditions: { do: 'Find out who treats the member, and book the next visit', days: 14 }, hard_past: { do: 'Refer to a counselor or a support group', days: 14 }, memory: { do: 'Book a visit to have memory and thinking checked', days: 21 }, dementia: { do: 'Check safety at home with the member and the caregiver', days: 21 },
  substances: { do: 'Offer to call the county access line together', days: 7 }, overdose: { do: 'Help get naloxone, and go over how it is used', days: 3 }, tobacco: { do: 'Refer to a free quitline', days: 14 }, pressured: { do: 'Go over a safety plan with the supervisor', days: 1 },
  afraid: { do: 'Go over a safety plan with the supervisor', days: 1 }, money_taken: { do: 'Go over a safety plan with the supervisor', days: 1 }, locked_up: { goal: 'own_home_hazards', do: 'Go over how to lock away what is dangerous at home', days: 7 }, sleep: { goal: 'own_home_hazards', do: 'Go over safe sleep for the baby, and help get a crib', days: 3 }, car_seat: { goal: 'own_home_hazards', do: 'Help get the right car seat', days: 7 },
  legal: { do: 'Write down the next date, and refer to legal aid', days: 14 },
};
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
