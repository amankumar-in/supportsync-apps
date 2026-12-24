// What stands behind a hold, a block or a blank box: the rule's ID and name, why it exists, its source and what to do next (TELE-186). The texts are written with the rule and
// read by "Why?" on every screen. Nothing here uses AI, so it answers with AI off. The words of the case itself (which date, which record) come from the screen, which already has them.
// A source is named only where the rule rests on one. The rest say that the check is ours or the agency's own.
import { z } from 'zod';
import { notFound } from '../lib/errors.js';
import { defineAction } from './actions.js';

export interface RuleWhy { label: string; why: string; source: string; link: string | null; next: string[] }
const GUIDE = { source: 'DHCS ECM Policy Guide', link: 'https://www.dhcs.ca.gov/wp-content/uploads/2026/09/ECM-POLICY-GUIDE-SEPTEMBER-2026-2.pdf' };
const PART2 = { source: '42 CFR part 2, confidentiality of substance use disorder records', link: 'https://www.ecfr.gov/current/title-42/part-2' };
const OWN = { source: 'SupportSync check of your records', link: null }; const AGENCY = { source: 'Your agency’s settings', link: null };
const SPEECH = 'A screen of the visit shows this until it is settled. The visit itself goes on, and the note can be written by hand.';
const cleared = (label: string, what: string, next: string, from: { source: string; link: string | null } = AGENCY): RuleWhy => ({ label, why: what, ...from, next: [next, 'An administrator can approve a temporary override with a reason and an end date.'] });

export const RULES: Record<string, RuleWhy> = {
  // Before a case is enrolled (casework/gates.ts)
  'enrollment.member': { label: 'Case has a member', why: 'A case is always about one member.', ...OWN, next: ['Open the case and choose the member.'] },
  'enrollment.placement': { label: 'Placement started', why: 'A foster care case is enrolled when the child is placed.', ...OWN, next: ['Start the placement under Foster care.'] },
  'enrollment.agreement': { label: 'Member agreed to the program', why: 'Taking part is the member’s choice, so the answer is recorded before enrollment.', ...GUIDE, next: ['Ask the member.', 'Record the answer, its date and how it was given on the case.'] },
  'enrollment.consent': { label: 'Consent to share information', why: 'The member’s answer about sharing information is on file before anything is shared.', ...OWN, next: ['Send or print the consent form.', 'Record the signature or the refusal.'] },
  'enrollment.coverage': { label: 'Coverage checked', why: 'Coverage can end from one month to the next. The check must be from the enrollment month or the 30 days before.', ...OWN, next: ['Run an eligibility check.', 'If coverage is not active, ask the member about renewal and check again.'] },
  'enrollment.service': { label: 'First service signed', why: 'The benefit starts with the first billable service, not with outreach.', ...GUIDE, next: ['Write and sign the note of the first service.', 'If it was recorded in another system, enter the benefit start date on the case.'] },
  'enrollment.authorization': { label: 'Authorization approved', why: 'This service starts with the plan’s approval, which sets its dates and units.', source: 'The health plan’s authorization', link: null, next: ['Send the request to the plan.', 'Record the decision when it arrives.'] },
  'enrollment.contract': { label: 'Contract covers the service', why: 'A service is given only under a contract that names it for this plan, county and date.', source: 'Your agency’s contract with the plan', link: null, next: ['Check the plan and county on the case.', 'Ask an administrator to add the service to the contract if it is covered.'] },
  'enrollment.qualification': { label: 'Member qualifies for the service', why: 'The plan can ask what shows that the member qualifies.', source: 'The service definition of the program', link: null, next: ['Enter what shows that the member qualifies on the case.'] },
  'enrollment.exclusion': { label: 'No other care management program', why: 'A member is not enrolled in two programs that give the same care management.', ...GUIDE, next: ['Ask the member and the plan about other care management.', 'Record the check on the case.'] },
  // Before a note is signed (clinical/rules.ts signingProblems and the note page)
  'note.required': { label: 'Note is complete', why: 'A signed note cannot be changed, so what it needs is filled in before the signature.', ...AGENCY, next: ['Fill in what is named. It opens when you click it.'] },
  'note.time': { label: 'Contact has its time', why: 'Units are counted from the time of the contact, and a payer can ask for it.', source: 'The payer’s billing rules on file', link: null, next: ['Enter start and end times.'] },
  'note.place': { label: 'Place matches the contact', why: 'Place of service 02 and 10 mean telehealth. A contact in person cannot have them.', source: 'CMS place of service codes', link: null, next: ['Change the contact method or the place of service.'] },
  'note.billable': { label: 'Visit took place', why: 'A visit that did not happen is not a service and cannot be billed.', source: 'The payer’s billing rules on file', link: null, next: ['Clear “Billable”, or correct the outcome.'] },
  'note.copied': { label: 'Copied text confirmed', why: 'Text from an earlier note may no longer be true.', ...AGENCY, next: ['Read each copied section.', 'Confirm it or change it.'] },
  'note.restriction': { label: 'Restriction has a reason', why: 'The reason decides who may open the note.', ...OWN, next: ['Choose the reason under Privacy.'] },
  // Before a care plan goes to approval
  'care_plan.complete': { label: 'Care plan is complete', why: 'The reviewer approves the whole plan, so what it needs is on it before it is sent.', ...OWN, next: ['Finish each item in the list, then submit the plan.'] },
  // Recording, transcription and AI notes of a visit (visits/capture.ts)
  'visit.answer': { label: 'Agency allows recording and AI', why: 'Recording and AI notes start only after your agency has said yes in the onboarding questions.', ...AGENCY, next: ['Ask your administrator to answer the question about recording and AI.'] },
  'visit.form_recording': { label: 'Consent form for recording', why: 'A member can agree only to wording that your agency has approved.', ...AGENCY, next: ['Add recording to a consent form.', 'Have its wording approved.'] },
  'visit.form_ai_assistance': { label: 'Consent form for AI notes', why: 'A member can agree only to wording that your agency has approved.', ...AGENCY, next: ['Add AI note-taking to a consent form.', 'Have its wording approved.'] },
  'visit.speech': { label: 'Transcription service', why: SPEECH, ...AGENCY, next: ['Ask your administrator to connect or approve a transcription service.'] },
  'visit.ai': { label: 'AI service', why: SPEECH, ...AGENCY, next: ['Ask your administrator to connect or approve an AI service.'] },
  'visit.off': { label: 'Feature turned on', why: 'Your agency chooses which of these features staff can use.', ...AGENCY, next: ['Ask your administrator to turn it on under Video visits.'] },
  'visit.stopped': { label: 'Stopped by the privacy officer', why: 'The privacy officer can stop recording and AI notes for the whole agency at any time.', ...AGENCY, next: ['Ask your privacy officer when it starts again.'] },
  'visit.switch': { label: 'Paused by SupportSync', why: 'The feature is paused for a safety or service reason.', ...OWN, next: ['Write the note by hand. It starts again by itself when the pause ends.'] },
  'visit.basis': { label: 'Who may agree for the member', why: 'A child, or an adult with a guardian, is recorded only when the person who may decide for them has agreed.', ...OWN, next: ['Check the date of birth and the contacts of the member.', 'Record the representative’s authority and consent.'] },
  'visit.ai_consent': { label: 'Member agreed to AI notes', why: 'AI hears or reads a visit only when the member has agreed to it.', ...OWN, next: ['Ask the member.', 'Record the answer under Consents.'] },
  'visit.declined': { label: 'Everyone present agreed', why: 'Nobody is recorded without their yes. One no stops the recording for everybody.', source: 'California Penal Code 632, recording of confidential communications', link: 'https://leginfo.legislature.ca.gov/faces/codes_displaySection.xhtml?lawCode=PEN&sectionNum=632', next: ['Go on without recording.', 'Write the note by hand.'] },
  'visit.private': { label: 'Private visit', why: 'A private visit is encrypted between the devices, so no service can record or caption it.', ...OWN, next: ['End the private visit if everyone wants it recorded.'] },
  'visit.role': { label: 'Your role allows it', why: 'Your agency decides which roles record visits and use AI notes.', ...AGENCY, next: ['Ask your administrator if your role should have it.'] },
  'visit.program': { label: 'Program allows it', why: 'Your agency decides for each program whether visits are recorded.', ...AGENCY, next: ['Ask your administrator to change it for this program under Video visits.'] },
  'visit.note_type': { label: 'Note type allows it', why: 'Your agency decides for which kinds of notes AI writes a draft.', ...AGENCY, next: ['Write this note by hand.'] },
  'visit.member': { label: 'Visit has a member', why: 'Consent and the note belong to one member, so the visit needs one.', ...OWN, next: ['Choose the member on the appointment.'] },
  'visit.nothing': { label: 'Visit was recorded', why: 'A draft is written from the transcript of the visit.', ...OWN, next: ['Dictate the note, or write it by hand.'] },
  'visit.sensitive': { label: 'Restricted records', why: 'A visit tied to restricted records is not recorded and not read by AI.', ...PART2, next: ['Write the note by hand.'] },
  // A box of a plan's form (planforms/facts.ts)
  'form.identity': { label: 'Coverage verified', why: 'A form with the wrong member or plan is returned, so the member’s details are printed only after coverage is verified.', ...OWN, next: ['Run an eligibility check, or confirm the match on the referral.', 'The box fills in by itself.'] },
  'form.record': { label: 'Filled in from the record', why: 'The box is filled in from the record, so that the form and the chart say the same.', ...OWN, next: ['Enter the value in the record.', 'The box fills in by itself.'] },
  'form.signer': { label: 'Left for the signer', why: 'Only the person who signs may fill in this box.', ...OWN, next: ['Print the final copy, or send it for signature.'] },
  // Cleared to work with members (workforce/clearance.ts)
  'clearance.background': cleared('Background check', 'Staff who work with members have a verified background check that clears them to start.', 'Upload the result under Credentials and have it verified.'),
  'clearance.fingerprint': cleared('Fingerprint clearance', 'Staff who work with members have fingerprint clearance on file.', 'Upload the clearance under Credentials and have it verified.'),
  'clearance.tb': cleared('TB test', 'Your agency asks for a current TB test before contact with members.', 'Upload the result under Credentials and have it verified.'),
  'clearance.license': cleared('Professional license', 'A clinician works under a current license.', 'Record the license and its end date under Credentials.'),
  'clearance.oig': cleared('OIG exclusion check', 'Medicare and Medi-Cal do not pay for work of a person on the exclusion list.', 'Run the check and record the result under Exclusion checks.', { source: 'OIG List of Excluded Individuals and Entities', link: 'https://exclusions.oig.hhs.gov' }),
  'clearance.sam': cleared('SAM exclusion check', 'Federal programs do not pay for work of a person on the exclusion list.', 'Run the check and record the result under Exclusion checks.', { source: 'System for Award Management, exclusions', link: 'https://sam.gov' }),
  'clearance.medi_cal': cleared('Medi-Cal suspended provider check', 'Medi-Cal does not pay for services of a suspended provider.', 'Run the check and record the result under Exclusion checks.', { source: 'Medi-Cal Suspended and Ineligible Provider List', link: null }),
  'clearance.hipaa': cleared('HIPAA training', 'Staff are trained on privacy before they open member records.', 'Complete the course under Training.', { source: '45 CFR 164.530(b), training', link: 'https://www.ecfr.gov/current/title-45/section-164.530' }),
  'clearance.confidentiality': cleared('Confidentiality agreement', 'Staff sign the agreement before they open member records.', 'Sign the agreement and file it under Credentials.'),
  'clearance.encryption': cleared('Personal computer encrypted', 'A lost computer without encryption can expose member records.', 'Record the proof of encryption under Credentials.'),
};
/** The rule behind a key that a screen has. `visit.basis:x` and the like name the same rule. */
export const ruleWhy = (id: string): (RuleWhy & { id: string }) | null => { const key = id.split(':')[0]!; const r = RULES[key]; return r ? { id: key, ...r } : null; };

defineAction({
  name: 'explain_rule', title: 'Read why something is blocked', effect: 'read', permission: [], description: 'Says which rule stands behind a hold, a block or a blank box: its name, why it exists, its source and what to do next. Written text, not AI.',
  input: z.object({ rule: z.string().max(80).describe('The ID of the rule, such as enrollment.coverage.') }),
  run: async (_ctx, i) => { const r = ruleWhy(i.rule); if (!r) throw notFound('This rule has no explanation.'); return r; },
});
