// The short help of each place on a record, and what difficult words mean (PlaceHelp.tsx, and Term beside a label). One sentence says what the place is, at most three steps say what
// people come for, and `article` is the topic that says it all (articles.ts). A **label** in a step must stand on a screen: api/test/web-help.test.ts checks it.
export interface HelpOfPlace { title: string; what: string; steps?: string[]; terms?: Array<keyof typeof TERMS>; article: string }

export const TERMS = {
  ecm: { name: 'ECM', means: 'Enhanced Care Management: a Medi-Cal benefit for people with many needs. One lead care manager works with the person, their family and their doctors.' },
  medical: { name: 'Medi-Cal', means: 'California’s Medicaid: health coverage for people with a low income. Most people get it through a health plan.' },
  cin: { name: 'Medi-Cal ID', means: 'The number on the Medi-Cal card, also called CIN. It has eight digits and a letter.' },
  authorization: { name: 'Authorization', means: 'The health plan’s permission to give a service, for a period and often for a number of units.' },
  unit: { name: 'Unit', means: 'What a plan counts and pays: usually 15 minutes of a service, or one contact.' },
  tier: { name: 'Risk level', means: 'How closely a person needs to be followed. It comes from the answers of the assessments, and a care manager can change it.' },
  phq: { name: 'PHQ-9', means: 'Nine questions about mood in the last two weeks. Higher points mean more signs of depression.' },
  gad: { name: 'GAD-7', means: 'Seven questions about worry in the last two weeks. Higher points mean more anxiety.' },
  sdoh: { name: 'Social needs', means: 'What makes a healthy life hard besides illness: food, housing, rides, money, safety.' },
  gap: { name: 'Care gap', means: 'A check or a treatment that is due for this person and not on file yet.' },
  core: { name: 'Core service', means: 'One of the seven services of ECM. A signed note says which one was given.' },
  utr: { name: 'Unable to reach', means: 'Every attempt the plan asks for was made and nobody was reached. The case can then be closed for that reason.' },
  mar: { name: 'Medication record', means: 'The list of doses that staff gave, held or missed, day by day.' },
  reconcile: { name: 'Go through the list', means: 'Compare every medicine the person takes with what doctors prescribed, and note what is different.' },
  eligible: { name: 'Eligibility', means: 'Whether the person’s coverage is active on a day. The answer comes from the health plan or the state.' },
  share: { name: 'Share of cost', means: 'What a person pays each month before Medi-Cal starts to pay.' },
  ascmi: { name: 'ASCMI', means: 'California’s form for permission to share a person’s health and social information between those who care for them.' },
  release: { name: 'Release of information', means: 'The person’s written permission to give their information to one named place or person.' },
  maytell: { name: 'May discuss care', means: 'Whether staff may talk with this person about the member. It needs a reason on file.' },
  engagement: { name: 'Engagement', means: 'How far the person has come with the program: being reached, agreed, or said no.' },
  icd: { name: 'ICD-10', means: 'The code that says which illness it is. Health plans ask for it on every charge.' },
  sliding: { name: 'Sliding fee', means: 'A lower price that depends on income and the size of the household.' },
} as const satisfies Record<string, { name: string; means: string }>;

const MEMBER: Record<string, HelpOfPlace> = {
  overview: { title: 'This member', what: 'Everything about one person, with what to do next on top.', steps: ['The large button is the next step.', 'The list of places holds all the rest. A word beside a place says how it stands.', '**Add** holds everything you can write, book or send.'], terms: ['ecm'], article: 'member' },
  list: { title: 'Members', what: 'Everyone in your care, and what to do next for each.', steps: ['Press **Late** first: work or a contact that is past its day.', 'Press a row to open the member, or the phone on it to log a call.', 'Under **Filter**, **By case** shows one row for each program a person is in.'], terms: ['cin'], article: 'member' },
  groups: { title: 'Groups', what: 'Members you keep together, to give all of them a task, a letter or a message at once.', steps: ['Press **New group** and add people by hand or by rules.', 'Open the group and press the three dots for what it can do.'], article: 'groups' },
  todos: { title: 'Member to-dos', what: 'What members sent from the member website, and what they have not done yet.', steps: ['Call those who asked for a call first.', 'Press **Review** to compare what was sent with what is on file.'], article: 'member-todos' },
  duplicates: { title: 'Duplicates', what: 'Records that may be the same person.', steps: ['Press **Compare and merge** when they are.', 'Press **Not duplicates** when they are two people.'], article: 'duplicates' },
  authorizations: { title: 'Authorizations', what: 'Every permission of a health plan that somebody has to work on.', steps: ['**Needs attention** holds what ends soon, runs low or ended without a renewal.', 'Press **Renew** or **Record decision** on the row.'], terms: ['authorization', 'unit'], article: 'authorizations' },
  assessments: { title: 'Assessments', what: 'The questions you ask, and what the answers show.', steps: ['The large card starts or continues the comprehensive assessment. It is saved while you type.', 'For a shorter one, press **Start a form**.', 'After you sign, the care plan starts from the answers.'], terms: ['tier', 'phq', 'sdoh'], article: 'assessment' },
  'care-plan': { title: 'Care plan', what: 'What the member wants to change, and who does what for it.', steps: ['Start from the signed assessment: its needs become goals.', 'The member agrees and signs, and then a supervisor approves.'], terms: ['gap'], article: 'care-plan' },
  notes: { title: 'Notes', what: 'What happened, in your words.', steps: ['Press **Write note** after each visit or call.', 'Sign it. Only a signed note counts as a service.'], terms: ['core'], article: 'note' },
  calls: { title: 'Calls and contacts', what: 'Every try to reach the member, and whether it worked.', steps: ['Press **Log a contact** after a call, a visit or a letter.', 'When it was a service, turn it into a note.'], terms: ['utr'], article: 'outreach' },
  tasks: { title: 'Tasks', what: 'What still has to be done for this member, by whom and until when.', steps: ['Press the circle when a task is done.', 'Press **Add task** for a new one.'], article: 'tasks' },
  referrals: { title: 'Referrals out', what: 'Where you sent the member for help, and what became of it.', steps: ['Press **Refer out** and choose the service and the place.', 'Follow up until the place says that the member was seen.'], article: 'referral-out' },
  visits: { title: 'Visits', what: 'Appointments that are coming and those that were.', steps: ['Press **Book visit** and choose an open time.', 'On the day, open the visit and start it from there.'], article: 'appointment' },
  messages: { title: 'Messages', what: 'Texts and emails with the member and their helpers.', steps: ['Press **Write a message**. What may be sent follows the member’s own choices.', 'A safety hold or an opt-out stops a message and says so.'], article: 'messages' },
  health: { title: 'Health record', what: 'Conditions, allergies, vital signs, vaccines and hospital stays.', steps: ['Press **Add** and choose what it is.', 'When there is none, say so: “none” is an answer, empty is not.'], article: 'health-record' },
  medicines: { title: 'Medicines', what: 'What the member takes, who prescribed it, and the doses staff gave.', steps: ['Add each medicine, also those without a prescription.', 'After a hospital stay, go through the list with the member.'], terms: ['reconcile', 'mar'], article: 'medications' },
  orders: { title: 'Orders and results', what: 'Tests and services that were ordered, and what came back.', steps: ['Press **New order** to ask for a test.', 'Open a new result and say that you have seen it.'], article: 'orders' },
  coverage: { title: 'Coverage', what: 'Who pays for the member’s care, and whether it is active today.', steps: ['Press **Check now** before a visit.', 'Add a second coverage when there is one, such as Medicare.'], terms: ['eligible', 'medical', 'cin', 'share'], article: 'eligibility' },
  authorization: { title: 'Authorization', what: 'The health plan’s permission to give a service, and until when.', steps: ['Ask the plan, and record its answer here.', 'Start the renewal before the end date.'], terms: ['authorization', 'unit', 'ecm'], article: 'authorizations' },
  charges: { title: 'Charges and payments', what: 'What was billed for the member, what was paid, and what is still open.', steps: ['Open a claim to see how it stands.', 'Take a payment from the member’s account.'], terms: ['sliding'], article: 'member-accounts' },
  documents: { title: 'Documents', what: 'Consents and every file about the member.', steps: ['What is missing stands on top, with its button.', 'Press **Upload** for a file, or ask the member to send it.'], terms: ['ascmi', 'release'], article: 'documents' },
  person: { title: 'Details and family', what: 'Who the member is, how to reach them, and who helps them.', steps: ['Press **Edit** to change how to reach the member.', 'Every field is under **Show all details**.', 'Press **Add person** for family or a helper, and say whether staff may talk with them.'], terms: ['maytell'], article: 'member' },
  story: { title: 'Case and history', what: 'Where the case stands, what happened last, and who did it.', steps: ['Press **See all** for everything that happened, with a search.', 'The program’s own work and every date are under **Show all details**.', 'To end the program, press **Close case**.'], terms: ['engagement'], article: 'case-program' },
};
const OF: Record<string, Record<string, HelpOfPlace>> = { member: MEMBER };
export const placeHelp = (object: string, place: string): HelpOfPlace | undefined => OF[object]?.[place];
export const helpPlaces = (object: string) => OF[object] ?? {};
