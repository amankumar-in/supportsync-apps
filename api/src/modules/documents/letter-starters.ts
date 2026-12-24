// Wording to begin a new template with (CUST-148): the letters a care agency writes most, with their fields, conditions and tables in place. Nothing is saved until a person makes the template from it.
// Precedent: the letter types of a clinical record (referral, consultation, results) and "Start from a template" of the leading document builders.
import { z } from 'zod';
import { defineAction } from '../../platform/actions.js';

const TO_MEMBER = `{{today | longdate}}

{{member.full_name}}
{{member.address}}

Dear {{member.preferred_name | default:"member"}},
`;
const TO_PROVIDER = `{{today | longdate}}

**About: {{member.full_name}}, born {{member.date_of_birth | date}}**

Dear colleague,
`;
const SIGNED = `
Sincerely,

{{staff.name}}{{#if staff.credentials}}, {{staff.credentials}}{{/if}}
{{#if staff.title}}{{staff.title}}{{/if}}
{{agency.name}}
{{#if agency.phone}}Phone {{agency.phone | phone}}{{/if}}
`;
const CHART = `{{#if member.problems}}## Active problems
{{table member.problems: description = "Problem"; code = "Code"; onset_date | date = "Since"}}{{/if}}

{{#if member.medications}}## Medications
{{table member.medications: name = "Medication"; dose = "Dose"; frequency = "How often"; prescriber = "Prescriber"}}{{/if}}

{{#if member.allergies}}## Allergies
{{table member.allergies: allergen = "Allergen"; reaction = "Reaction"; severity = "Severity"}}{{/if}}
`;

export interface LetterStarter { key: string; label: string; name: string; category: string; body: string }
export const LETTER_STARTERS: LetterStarter[] = [
  { key: 'visit_summary', label: 'Visit summary for the member', name: 'Visit summary', category: 'correspondence', body: `# Summary of your visit

${TO_MEMBER}
Thank you for meeting with me. This is what we talked about and what happens next.

{{#if member.goals}}## Your goals
{{table member.goals: goal = "Goal"; target_date | date = "By"; status = "Status"}}{{/if}}

{{#if member.medications}}## Your medicines
{{table member.medications: name = "Medicine"; dose = "Dose"; frequency = "How often"}}{{/if}}

## Next steps
- 

{{#if agency.phone}}If you have a question, call us at {{agency.phone | phone}}.{{/if}}
${SIGNED}` },
  { key: 'referral', label: 'Referral letter', name: 'Referral letter', category: 'referral', body: `# Referral

${TO_PROVIDER}
I am referring {{member.first_name}} {{member.last_name}} to you.

**Reason for the referral**


${CHART}
{{#if member.coverage.payer}}Health plan: {{member.coverage.payer}}{{/if}}

Please send us your findings and recommendations after the visit.
${SIGNED}` },
  { key: 'consultation', label: 'Consultation letter', name: 'Consultation letter', category: 'clinical', body: `# Consultation

${TO_PROVIDER}
Thank you for asking us to see {{member.first_name}} {{member.last_name}}.

**Findings**


**Recommendations**
- 

${CHART}${SIGNED}` },
  { key: 'results', label: 'Results letter', name: 'Results letter', category: 'correspondence', body: `# Your test results

${TO_MEMBER}
These are the results of your recent tests.

{{table member.results: test_name = "Test"; value = "Result"; unit = "Unit"; reference_range = "Usual range"; collected_on | date = "Date"}}

**What this means**


{{#if agency.phone}}Call us at {{agency.phone | phone}} if you have a question about a result.{{/if}}
${SIGNED}` },
  { key: 'missed', label: 'Missed appointment letter', name: 'Missed appointment', category: 'correspondence', body: `${TO_MEMBER}
We missed you at your appointment. We would like to find another time that works for you.

{{#if agency.phone}}Please call us at {{agency.phone | phone}}.{{/if}}
${SIGNED}` },
  { key: 'closing', label: 'End of services letter', name: 'End of services', category: 'correspondence', body: `${TO_MEMBER}
{{#if episode.closed_on}}Your services with {{agency.name}} end on {{episode.closed_on | longdate}}.{{else}}Your services with {{agency.name}} are ending.{{/if}}

**Why**


**Who can help you now**
- 

{{#if agency.phone}}You can call us at {{agency.phone | phone}} if you need help again.{{/if}}
${SIGNED}` },
];

defineAction({
  name: 'list_letter_starters', title: 'Wording to start a template with', effect: 'read', permission: ['document_template.create'], input: z.object({}),
  description: 'Lists the ready-made letters a new document template can begin with, such as a referral letter, a consultation letter and a results letter, with their text.',
  run: async () => ({ starters: LETTER_STARTERS }),
});
