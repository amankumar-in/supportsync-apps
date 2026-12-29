// The parts in which the texts for members are read, approved and shown (NFR-177 to 189). A part is what a person sees in one go, so a page is never half in one language: at a real agency a part is
// in Spanish once a named reader approved all of it, and in English until then. Where a file belongs is written here; a file with Spanish that is in no part stops the build (test/languages).
export const PARTS = {
  site: { name: 'Member website', about: 'Every page after signing in, with the errors it can show' },
  signin: { name: 'Sign-in and account', about: 'Signing in, setting up an account, codes and passwords' },
  rights: { name: 'Records requests and grievances', about: 'What a member reads and acts on for their rights', critical: true },
  consents: { name: 'Consents and signing', about: 'Signing pages, their emails, and the names of consents', critical: true },
  messages: { name: 'Texts and emails', about: 'What the product writes to a member by itself' },
  booking: { name: 'Booking and visits', about: 'Booking, confirming and changing a visit, check-in, group sessions and feedback' },
  video: { name: 'Video visits', about: 'The waiting room, the visit and its messages' },
  forms: { name: 'Forms', about: 'Forms filled in by a member, and the forms on the agency’s website' },
  billing: { name: 'Billing', about: 'Statements, receipts and paying online' },
  public: { name: 'Pages opened from a link', about: 'Files shared or asked for, resources that are shared, the accessibility page, and notices about an outage' },
} as const satisfies Record<string, { name: string; about: string; critical?: boolean }>;
export type Part = keyof typeof PARTS;
export const PART_KEYS = Object.keys(PARTS) as Part[];

/** Which part a file belongs to. The first that fits counts. */
const HOMES: Array<[RegExp, Part]> = [
  [/modules\/setup\/brand/, 'messages'],
  [/portal\/(rights|rights-words)|compliance\/member-app/, 'rights'],
  [/documents\/sign|modules\/documents\/(esign|sign-after|who-signs|basis)|documents\/PdfPages|modules\/consents\/|compliance\/downtime/, 'consents'],
  [/pages\/auth-words|auth\/|portal\/(recovery|security|step-up|setup|invite)/, 'signin'],
  [/modules\/visits\/|routes\/visits/, 'video'],
  [/modules\/billing\/|billing\/public/, 'billing'],
  [/clinical\/forms|modules\/forms\/|intake\/web-referral|PublicLeadFormPage|crm\/forms/, 'forms'],
  [/documents\/public\/|accessibility|platform-console\/barriers|modules\/resources\/|shell\/Service/, 'public'],
  [/modules\/messaging\/|modules\/crisis\/|SupportNow|documents\/ask-member|scheduling\/(notify|member-words|message-language|classes)|setup\/brand/, 'messages'],
  [/calendar\/public|modules\/scheduling\/|platform\/(SlotPicker|slot-words)|calendar\/time/, 'booking'],
  [/portal|lib\/spanish|platform\/|ui\/(antd|number|text)|clinical\/(plan-work|health-record)|meds\/rules/, 'site'],
];
/** Texts of the member website that belong to another part than their page. */
const SITE_KEYS: Array<[RegExp, Part]> = [
  [/^STRINGS\.(records|recordsAsk|recordsClock|limitNext|wantWhat|copies|look|recordsAmend|recordsAccounting|wantHow|electronic|paper|forClaim|amendWhat|recordsLimit|limitWhat|limitAgreed|limitDeclined|limitEnded|noteOptional|askRecords|recordsSent|recordsPast|stages|answerBy|asOf|someWithheld|secondReview\w*|inDocuments|correctionMade|correctionGoesAlong|iDisagree|whyDisagree|disagreeKept|sendStatement|statementSent|sendAlong|sendAlongSure|grievances|grievanceIntro|helperGrievance|topics?|chooseTopic|whatHappened|whatWanted|sayWhat|urgentGrievance|sendGrievance|grievanceSent|grievancesPast|ourAnswer|readLetter|appeal\w*|sendAppeal|planDecides|planSent|planAnswer|callPlan|hearingBy)(\.|$)/, 'rights'],
];
export function partOf(file: string, key: string): Part | null {
  if (file === 'web/src/portal/strings.ts') { const own = SITE_KEYS.find(([p]) => p.test(key)); if (own) return own[1]; }
  return HOMES.find(([p]) => p.test(file))?.[1] ?? null;
}
/** Texts outside a critical part that a member signs or acts on legally, or needs in danger. */
/** Words that make a text critical wherever it stands: emergency and crisis lines, the word that stops texts, the warning about unprotected messages (COMM-261). */
export const CRITICAL_WORDS = /\b(911|988|STOP)\b|not encrypted/;
export const CRITICAL_KEYS = /\.(terms\w*|agree\w*|stop\w*|closeAccount\w*|leave\w*|telehealth\w*|recording\w*|consent\w*|optOut\w*|emergency\w*|crisis\w*|notWatched|call988|call911|safety\w*|release\w*|signedOn|electronicOff\w*)(\.|$)/;

/** Files with Spanish that no member reads as the product's own words, each with the reason. */
const LEFT_OUT: Record<string, string> = {
  'api/src/modules/clinical/own-assessment.ts': 'Questions that staff ask, in English only: a pair there is a question and its key',
  'web/src/modules/clinical/forms-eval.ts': 'The same file as in the server',
  'api/src/modules/consents/standard.ts': 'Starter wording of consents: each agency approves its own (modules/consents)',
  'api/src/modules/consents/forms.ts': 'Wording of consents: each agency approves its own',
  'api/src/scripts/member-texts.ts': 'The reader of this catalog',
  'api/src/modules/languages/parts.ts': 'The parts of this catalog',
  'api/src/modules/languages/glossary.ts': 'The glossary',
  'api/src/modules/assistant/run.ts': 'Said to staff',
  'api/src/modules/ai/evaluation-cases.ts': 'A question a made-up staff member asks when a new AI version is tried',
  'api/src/scripts/danger-fresh.ts': 'Made-up sentences that the danger check is measured with',
  'api/src/modules/immunizations/vxu.ts': 'Codes in a file to the state registry',
  'api/src/lib/nicknames.ts': 'Short forms of names, for finding a person',
  'api/src/modules/scheduling/demo-words.ts': 'Said to people who book a demo of the product, not to members',
  'api/src/modules/platform-console/sales/company.ts': 'Said to people who book a demo of the product, not to members',
  'api/src/modules/clinical/instruments.ts': 'Questionnaires in the Spanish that their owners publish, word for word',
  'api/src/modules/crisis/words.ts': 'Words that a message is searched for, never shown',
  'api/src/scripts/ai-people.ts': 'Messages of made-up people, to try the AI with',
  'web/src/modules/clinical/builder/Import.tsx': 'Words that are recognized in a form somebody else wrote',
};
export const NOT_MEMBERS = new Map(Object.entries(LEFT_OUT));
export const SENTENCES = new Set(['api/src/lib/spanish.ts']);
export const TUPLES = new Set(['api/src/modules/intake/web-referral.ts', 'api/src/modules/billing/member-names.ts', 'api/src/modules/documents/who-signs.ts', 'api/src/modules/documents/basis.ts', 'api/src/modules/portal/wired.ts']);
