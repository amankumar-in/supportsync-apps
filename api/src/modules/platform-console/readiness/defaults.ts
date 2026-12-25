// Default content for onboarding and go-live, taken from SupportSync's own research (onboarding kit D1 to D3 and the
// readiness scorecard). Everything here is a starting value: questions and checklist items are stored as editable data.
// Nothing in this file is a rule about what a health plan requires.
import { PLANS, PROGRAMS } from '../registry.js';

export type QuestionType = 'text' | 'list' | 'yes_no' | 'yes_no_unsure' | 'per_plan' | 'file' | 'number' | 'table';
export const QUESTION_TYPES: QuestionType[] = ['text', 'list', 'yes_no', 'yes_no_unsure', 'per_plan', 'file', 'number', 'table'];

export interface Question {
  id: string; section: string; text: string; why: string; type: QuestionType; required: boolean; blocksGoLive: boolean;
  /** Suggested values for a list question. People can still type their own. */
  options?: Array<{ value: string; label: string }>;
  /** Columns of a table question. */
  columns?: Array<{ key: string; label: string }>;
  /** true for Q01 to Q30. Extra questions added by an Operator are false. */
  standard: boolean;
}

export const SECTIONS = ['Organization', 'Contracts', 'Programs', 'Staff', 'Privacy', 'Consents', 'Communication', 'Billing', 'Data', 'Go-live'];

type Row = [id: string, section: string, text: string, type: QuestionType, required: boolean, blocks: boolean, why: string];
const ROWS: Row[] = [
  ['Q01', 'Organization', 'Legal name and any doing-business-as names', 'text', true, false, 'Names the parties on contracts and on the business associate agreement.'],
  ['Q02', 'Organization', 'Counties served', 'list', true, true, 'Decides which health plans and county routes apply.'],
  ['Q03', 'Organization', 'National Provider Identifier(s) and Medi-Cal provider enrollment status', 'text', true, true, 'Health plans need enrolled providers for Enhanced Care Management and Community Supports.'],
  ['Q04', 'Organization', 'Is any part of the agency a federally assisted substance use disorder program (42 CFR Part 2)?', 'yes_no_unsure', true, true, 'Turns on the stricter Part 2 record protections and consent rules.'],
  ['Q05', 'Contracts', 'For each health plan: is there a signed contract for Enhanced Care Management or Community Supports? Give the reference of the signed page or plan letter.', 'per_plan', true, true, 'Readiness level 3 needs a contract confirmed in writing.'],
  ['Q06', 'Contracts', 'For each health plan: how does the plan want referrals and authorizations sent (portal, secure file transfer, fax or email)?', 'per_plan', true, true, 'The approved sending method. It’s never taken from a public web page.'],
  ['Q07', 'Contracts', 'For each health plan: named staff who hold portal accounts', 'per_plan', true, true, 'Named users only. No shared logins.'],
  ['Q08', 'Contracts', 'Is there a signed business associate agreement with SupportSync?', 'yes_no', true, true, 'Required before any member information is shared.'],
  ['Q09', 'Programs', 'Which programs does the agency run?', 'list', true, true, 'Sets which programs appear in the readiness grid.'],
  ['Q10', 'Programs', 'For Community Supports: which services exactly (housing navigation, deposits, tenancy sustaining, meals, recuperative care, other)?', 'list', false, false, 'Community Supports forms differ by service.'],
  ['Q11', 'Programs', 'Populations of focus served under Enhanced Care Management', 'list', false, false, 'Determines the eligibility prompts.'],
  ['Q12', 'Staff', 'Staff list with roles (care manager, supervisor, intake, billing, clinician, administrator)', 'table', true, true, 'Each person gets access by role.'],
  ['Q13', 'Staff', 'Who is the privacy officer and who is the security officer?', 'text', true, true, 'HIPAA requires both roles to be named.'],
  ['Q14', 'Staff', 'Which staff may see sensitive-services records (minor consent, reproductive health, HIV, Part 2)?', 'list', true, true, 'Limits who can open the most protected records.'],
  ['Q15', 'Privacy', 'Current Notice of Privacy Practices', 'file', true, true, 'The agency’s lawyer compares it with the SupportSync draft.'],
  ['Q16', 'Privacy', 'Does the agency accept verbal ASCMI consent? (agency policy)', 'yes_no_unsure', true, false, 'Verbal consent is offered only if the agency accepts it.'],
  ['Q17', 'Privacy', 'Is there a written breach response plan?', 'yes_no', true, true, 'Needed for HIPAA breach notification.'],
  ['Q18', 'Privacy', 'Any Safe at Home participants or confidential addresses today? (count only)', 'number', false, false, 'Turns on confidential-address substitution.'],
  ['Q19', 'Consents', 'Current consent forms in use (blank forms only)', 'file', true, false, 'Used to compare with the draft templates.'],
  ['Q20', 'Consents', 'Does the agency provide telehealth (video, audio-only)?', 'list', true, false, 'Each kind of telehealth has its own consent.'],
  ['Q21', 'Consents', 'Are calls or visits recorded or summarized with AI?', 'yes_no', true, true, 'Needs the recording consent and a check that everyone on the call agreed.'],
  ['Q22', 'Communication', 'May members receive texts? Which purposes? Who approved the wording?', 'text', true, false, 'Sets the messaging rules.'],
  ['Q23', 'Communication', 'Languages members use (top 5) and interpreter vendor', 'list', true, false, 'Sets language priorities.'],
  ['Q24', 'Billing', 'Who submits claims or invoices to health plans today, and how?', 'text', true, false, 'No billing starts until it is approved.'],
  ['Q25', 'Billing', 'Clearinghouse or billing vendor name', 'text', false, false, 'Used to plan the billing connection.'],
  ['Q26', 'Data', 'Current system or systems holding member records', 'text', true, false, 'Used to plan the move of records.'],
  ['Q27', 'Data', 'Approximate active member count (number only)', 'number', true, false, 'Used for sizing.'],
  ['Q28', 'Data', 'Who approves moving records into SupportSync?', 'text', true, true, 'No records are moved without written approval.'],
  ['Q29', 'Go-live', 'Preferred first health plan and program', 'text', true, false, 'Go-live is one plan and one program at a time, never statewide.'],
  ['Q30', 'Go-live', 'Who signs the go-live decision for the agency?', 'text', true, true, 'This person is the agency’s named go-live approver.'],
];

const OPTIONS: Record<string, Array<{ value: string; label: string }>> = {
  Q09: PROGRAMS.map((p) => ({ value: p.key, label: p.name })),
  Q20: [{ value: 'video', label: 'Video' }, { value: 'audio-only', label: 'Audio-only' }],
};

export const DEFAULT_QUESTIONS: Question[] = ROWS.map(([id, section, text, type, required, blocksGoLive, why]) => ({
  id, section, text, why, type, required, blocksGoLive, standard: true,
  ...(OPTIONS[id] ? { options: OPTIONS[id] } : {}),
  ...(id === 'Q12' ? { columns: [{ key: 'name', label: 'Name' }, { key: 'role', label: 'Role' }] } : {}),
}));

/** "No" to these is a go-live blocker even though the question is answered (BAA, privacy and security officers, breach plan). */
export const BLOCK_IF_NO = ['Q08', 'Q13', 'Q17'];
export const PER_PLAN_FACT: Record<string, 'contract' | 'route' | 'users'> = { Q05: 'contract', Q06: 'route', Q07: 'users' };
export const PLANNING_FACT_QUESTIONS = ['Q22', 'Q23', 'Q24', 'Q25', 'Q26', 'Q27'];

export const SCORECARD_NOTICE = 'Planning aid only. Not a compliance determination.';
export const FILE_WARNING = 'Attach blank forms and policy documents only. Never attach a filled form or any member information.';

export type ChecklistOwner = 'agency' | 'supportsync' | 'both';
export interface ChecklistItem { id: string; area: string; item: string; owner: ChecklistOwner; evidence: string }

const ITEMS: Array<[string, string, string, ChecklistOwner, string]> = [
  ['G01', 'Contract', 'Signed plan contract (or plan letter) for this program confirmed in writing', 'agency', 'document reference'],
  ['G02', 'Contract', 'Signed business associate agreement between the agency and SupportSync', 'both', 'document reference'],
  ['G03', 'Route', 'The way the plan wants things sent (portal, secure file transfer, fax or email) is recorded, with the plan’s written confirmation', 'agency', 'document reference'],
  ['G04', 'Route', 'Named portal users listed; no shared logins', 'agency', 'user list reference'],
  ['G05', 'Forms', 'SupportSync holds the plan’s current forms for this program and has tried filling them in with fictional data', 'supportsync', 'test run ID'],
  ['G06', 'Forms', 'No form from another plan used for this plan', 'supportsync', 'test run ID'],
  ['G07', 'Consent', 'Agency consent templates approved by the agency’s lawyer', 'agency', 'lawyer approval reference'],
  ['G08', 'Consent', 'ASCMI form version checked against the current DHCS edition', 'supportsync', 'registry ID'],
  ['G09', 'Access', 'Staff accounts created with roles; sensitive-services access approved by the privacy officer', 'agency', 'access review reference'],
  ['G10', 'Access', 'Two-step verification on for every staff account', 'supportsync', 'settings reference'],
  ['G11', 'Safety', 'Safety hold and confidential address procedures trained', 'agency', 'training record'],
  ['G12', 'Messaging', 'Text purposes and wording approved; STOP handling tested', 'both', 'test run ID'],
  ['G13', 'Records', 'Deadlines for records requests set, and their reviewer named', 'agency', 'policy reference'],
  ['G14', 'Data', 'Migration approved in writing (or none)', 'agency', 'approval reference'],
  ['G15', 'Training', 'Staff trained on the workflow for this plan and program', 'agency', 'training record'],
  ['G16', 'Support', 'Incident and breach contacts exchanged; escalation tested', 'both', 'test record'],
  ['G17', 'Fallback', 'Working by hand has been tried, for a time when SupportSync cannot be reached', 'both', 'test record'],
  ['G18', 'Test', 'End-to-end dry run with a fictional member completed for this plan and program', 'supportsync', 'test run ID'],
];
export const DEFAULT_CHECKLIST: ChecklistItem[] = ITEMS.map(([id, area, item, owner, evidence]) => ({ id, area, item, owner, evidence }));
export const OWNER_LABEL: Record<ChecklistOwner, string> = { agency: 'Agency', supportsync: 'SupportSync', both: 'Both' };

// ---- Form research known from SupportSync's own research (a starting point; an Operator keeps it current). ----
export interface KnownForm { id: string; title: string; mapped: boolean; confirmedBy: string | null; confirmedAt: string | null }
export type ResearchStatus = 'not_researched' | 'partial' | 'complete';
export interface PlanResearch { status: ResearchStatus; forms: KnownForm[]; note?: string | null }

/** ECM referral forms mapped in research. No named person's confirmation is on record, so none is claimed. */
const ECM_MAPPED: Record<string, Array<[string, string]>> = {
  P06: [['REF-ADULT', 'ECM Referral Form - Adult'], ['REF-CHILD', 'ECM Referral Form - Child/Youth']],
  P15: [['IEHP-ECM-89', 'ECM Referral Form - Non ECM Provider Version'], ['IEHP-ECM-90', 'ECM Referral Form - ECM Contracted Providers and Internal IEHP']],
};
/** Community Supports form candidates found per plan in research: staged, not mapped, not confirmed by the plan. */
const CS_CANDIDATES: Record<string, number> = { P01: 4, P02: 5, P03: 5, P04: 4, P05: 17, P06: 12, P07: 6, P08: 8, P09: 17, P10: 1, P11: 8, P12: 17, P13: 2, P14: 4, P15: 22, P16: 7, P17: 1, P19: 5, P20: 4, P21: 16, P22: 9 };

/** What research recorded for one plan and program, or null when nothing was researched. Research is complete nowhere yet. */
export function researchDefault(planId: string, program: string): PlanResearch | null {
  if (!PLANS.some((p) => p.id === planId)) return null;
  if (program === 'ECM' && ECM_MAPPED[planId]) {
    return { status: 'partial', forms: ECM_MAPPED[planId]!.map(([id, title]) => ({ id, title, mapped: true, confirmedBy: null, confirmedAt: null })), note: 'From SupportSync research. Maps are proposed and not yet confirmed by a named person.' };
  }
  if (program === 'CS' && CS_CANDIDATES[planId]) {
    const n = CS_CANDIDATES[planId]!;
    return { status: 'partial', forms: Array.from({ length: n }, (_, i) => ({ id: `CS-CANDIDATE-${i + 1}`, title: `Community Supports form candidate ${i + 1} of ${n} (staged, not mapped)`, mapped: false, confirmedBy: null, confirmedAt: null })), note: 'From SupportSync research. Candidates are not confirmed by the plan.' };
  }
  return null;
}

// ---- Legal template pack (D2). Drafts for the agency's lawyer. Blank signature lines only. ----
export const DRAFT_HEADING = 'DRAFT. NOT LEGAL ADVICE.';
const DRAFT_NOTE = `${DRAFT_HEADING} Written by SupportSync (a software vendor) as a starting point for the agency's own lawyer. Not reviewed by a lawyer. Do not use with members until the agency's lawyer approves it. Text in [BRACKETS] is for the agency to fill.`;

/** DHCS Telehealth Policy Implementation, Patient Consent: Model Language (research registry SC21). Copied word for word. */
export const TELEHEALTH_SOURCE = `DHCS Telehealth Policy Implementation
Patient Consent –Model Language
Written Consent Communication
1. I agree to receive health care services via telehealth. I understand that:
a. I have the right to access Medi-Cal covered services through an in-person, face-
to-face visit or through telehealth.
b. The use of telehealth is voluntary, and I may withdraw my consent to, or stop
receiving services through telehealth at any time without affecting my ability to
access covered services in the future.
c. Medi-Cal provides coverage for transportation services to in-person services
when other resources have been reasonably exhausted.
d. There may be limitations or risks related to receiving services through telehealth
as compared to an in-person visit. For example
.
______
2. I have read this document carefully, understand the potential limitations and risks of
receiving services via telehealth, and have had my questions answered to my satisfaction.
Verbal Consent Communication
“Under Medi-Cal you have the option to receive services in person in a face-to-face visit or via
telehealth. If you have trouble accessing in person services due to transportation, Medi-Cal
provides coverage for transportation services when other resources have been reasonably
exhausted. There may be limitations or risks related to receiving services through telehealth
rather than in person. For example
______
. If you choose to receive services by telehealth, you
may change your mind at any time by letting us know. If you change your mind about using
telehealth, you will still have access to Medi-Cal covered services.
Knowing all of this, do you want to have the option of receiving services from us now or in the
future via telehealth? (Yes/No).”`;

export const MODEL_START = '--- DHCS MODEL LANGUAGE (word for word) ---';
export const MODEL_END = '--- END OF DHCS MODEL LANGUAGE ---';

export interface LegalTemplate { key: string; title: string; version: string; body: string; largePrint?: boolean }

export const LEGAL_TEMPLATES: LegalTemplate[] = [
  { key: 'privacy_notice', title: 'Notice of Privacy Practices: draft outline', version: '1', body: `[AGENCY NAME] Notice of Privacy Practices: DRAFT OUTLINE

${DRAFT_NOTE}

The agency's lawyer may prefer to start from the HHS model Notice of Privacy Practices and add the California items below.

Header (required wording, 45 CFR 164.520(b)(1)(i)): THIS NOTICE DESCRIBES HOW MEDICAL INFORMATION ABOUT YOU MAY BE USED AND DISCLOSED AND HOW YOU CAN GET ACCESS TO THIS INFORMATION. PLEASE REVIEW IT CAREFULLY.

Sections for the lawyer to complete:
1. How we use and share your information: treatment, payment, health care operations, with examples for care management.
2. Uses that need your written permission (including most sharing of psychotherapy notes and marketing).
3. Your rights: get a copy (California: inspect within 5 working days, copies within 15 days); ask for changes; ask us to limit sharing; confidential communications; list of disclosures; a paper copy of this notice; choose someone to act for you; file a complaint.
4. Special protections: substance use disorder records [IF 42 CFR PART 2 APPLIES]; HIV test results; mental health; services a minor consented to; reproductive and gender-affirming care (Civil Code 56.110 and 56.101).
5. Our duties, including breach notification.
6. Changes to this notice.
7. Contact: [PRIVACY OFFICER NAME / PHONE]. Complaints to [AGENCY] or to the U.S. Department of Health and Human Services. We will not retaliate.

Effective date: [DATE]` },
  { key: 'services_consent', title: 'Consent to care management services: draft', version: '1', body: `Consent to Care Management Services: DRAFT

${DRAFT_NOTE}

I agree to receive [Enhanced Care Management / Community Supports: SERVICE NAME] from [AGENCY NAME].

I understand that:
- These services are voluntary. I can say no or stop at any time by telling my care team.
- [LAWYER: state what happens to other Medi-Cal services if the member declines, using the plan's and DHCS's own wording.]
- My care team may share information with my health plan and providers as described in the Notice of Privacy Practices. Sharing that needs my separate permission (for example, the ASCMI form) is asked for separately.
- I can ask questions at any time: [PHONE].

Member name: ______________________  Date: __________
Signature: _________________________
If signed by a legal representative: name ________________ relationship ________________ authority ________________` },
  { key: 'telehealth_consent', title: 'Telehealth consent: draft', version: '1', body: `Telehealth Consent: DRAFT

${DRAFT_NOTE}

Source: DHCS Telehealth Policy Implementation, Patient Consent: Model Language. The text between the marked lines below is copied exactly from that page, including its own blanks ("For example ______"). The agency fills those blanks with its own examples and does not change any other words.

Agency notes (not part of the model language; the lawyer confirms):
- Record consent before the first telehealth service. Consent may be written or verbal; record verbal consent in the member's record.
- Ask separately for video and audio-only, and keep two consent flags.

${MODEL_START}
${TELEHEALTH_SOURCE}
${MODEL_END}

Telehealth type agreed: [ ] video  [ ] audio-only
Member name: ______________________  Date: __________
Signature (written consent): _________________________
Verbal consent recorded by: ______________________  Date/time: __________` },
  { key: 'recording_ai_consent', title: 'Consent to record and use AI note-taking: draft', version: '1', body: `Consent to Record and Use AI Note-Taking: DRAFT

${DRAFT_NOTE}

[AGENCY NAME] would like to [record / use an AI tool to transcribe and summarize] some of our calls and visits with you.

- Why: [PURPOSE, for example accurate notes so your care manager can focus on you].
- Who can see it: [ROLES]. Your information stays within [AGENCY] and its contracted service providers under a business associate agreement.
- How long we keep it: [RETENTION PERIOD]. [Recordings are deleted after the note is checked / other].
- Your choice: saying no will not change your services. You can change your mind at any time, and we will stop recording from then on.
- Everyone on the call must agree before recording starts (California Penal Code 632). Staff will ask at the start of each recorded call.

[ ] Yes, you may record and use AI note-taking.   [ ] No.

Member name: ______________________  Date: __________
Signature: _________________________` },
  { key: 'release_authorization', title: 'Authorization to release medical information: draft', version: '1', largePrint: true, body: `Authorization to Release Medical Information: DRAFT

${DRAFT_NOTE}

Layout rules for the final form (Civil Code 56.11; the lawyer verifies against the statute):
- Print the whole authorization in type no smaller than 14-point.
- Keep it separate from any other form or language.
- The member (or legal representative) signs and dates it.
- Give the member a copy.

I authorize: [AGENCY NAME / PROVIDER] to release my medical information
To: [PERSON OR ORGANIZATION THAT MAY RECEIVE IT]
Information to be released (be specific): [ ]
Purpose / limits on use: [ ]
This authorization ends on: [DATE or EVENT]

I understand that I may revoke this authorization in writing, that I am entitled to a copy of this form, and [LAWYER: any further statements required by Civil Code 56.11 or 45 CFR 164.508, including re-disclosure and conditioning statements].

Member name: ______________________  Date: __________
Signature: _________________________
If signed by a legal representative: name ________________ relationship ________________ authority ________________` },
];

const words = (text: string) => text.replace(/\s+/g, ' ').trim();

/** Checks one template: the draft heading, blank signature lines only, and (telehealth) the DHCS wording word for word. */
export function templateProblems(template: LegalTemplate): string[] {
  const problems: string[] = [];
  if (!template.body.includes(DRAFT_HEADING)) problems.push(`The draft is not headed "${DRAFT_HEADING}"`);
  for (const line of template.body.split('\n')) {
    if (/^\s*Signature/.test(line) && !/:\s*_{5,}\s*$/.test(line)) problems.push('A signature line is not blank.');
  }
  if (template.key === 'telehealth_consent') {
    const block = template.body.split(`${MODEL_START}\n`)[1]?.split(`\n${MODEL_END}`)[0];
    if (block === undefined || words(block) !== words(TELEHEALTH_SOURCE)) problems.push('The telehealth wording differs from the registered DHCS model language.');
  }
  return problems;
}
