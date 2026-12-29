// Consent work as named server actions, for the screens and for the AI.
import { z } from 'zod';
import { defineAction } from '../../platform/actions.js';
import { recordPaper, requestDetail } from '../documents/esign.js';
import { recordWithdrawal } from './withdraw.js';
import { addStarterForms, approveWording, fillBlanks, listForms, retireForm, saveForm, saveTranslation, viewForm } from './forms.js';
import { consentOptions, sendConsents, signInPerson } from './send.js';
import './hold-task.js';
import './policy.js';

const member = z.uuid('Select a member.').describe('The member.');
const formKey = z.string().min(1, 'Consent form is required.').max(60).describe('The consent form’s key from list_consent_forms: a state form (ascmi_ab133, ascmi_non_ab133, ascmi_revocation) or an agency form’s ID.');
const requestId = z.uuid('Signature request is required.').describe('The signature request.');
const required = (what: string) => z.string().trim().min(1, 'Text is required.').max(60_000).describe(what);
const optional = (what: string, max = 60_000) => z.string().trim().max(max).nullable().optional().describe(what);

defineAction({
  name: 'list_consent_forms', title: 'List consent forms', effect: 'read', permission: ['consent.view'], input: z.object({}), run: (ctx) => listForms(ctx),
  description: 'Lists the state’s and the agency’s consent forms with the approval status of the English wording and of each translation.',
});
defineAction({
  name: 'get_consent_form', title: 'Open consent form', effect: 'read', permission: ['consent.view'], input: z.object({ form_key: formKey }), run: (ctx, i) => viewForm(ctx, i.form_key),
  description: 'Returns one consent form with every line of its text in English and in translation, its questions, and any blanks still to fill.',
});
defineAction({
  name: 'add_starter_consent_forms', title: 'Add starter forms', effect: 'draft', permission: ['setup.customize'], input: z.object({}), run: (ctx) => addStarterForms(ctx),
  description: 'Adds the draft consent forms the agency does not have yet. Their wording is a draft until the agency records its lawyer’s approval.',
});
defineAction({
  name: 'save_consent_form', title: 'Save consent form', effect: 'draft', permission: ['setup.customize'],
  description: 'Creates or changes an agency consent form in English. Changed wording needs a new approval, and so do its translations. State forms cannot be changed.',
  input: z.object({
    form_key: formKey.nullable().optional().describe('The form to change. Leave empty to create a new one.'), name: z.string().trim().min(1, 'Title is required.').max(160).describe('Title printed on the form.'),
    consent_type: z.string().min(1, 'Consent type is required.').max(60).describe('The consent type recorded when it is signed, from the Consent type list.'), valid_months: z.number().int().min(1).max(120).nullable().optional().describe('Months until the consent ends. Empty means it does not end.'),
    body: required('Text of the form. Lines that start with # are headings. Merge fields: {{agency.name}}, {{member.full_name}}.'), summary: optional('Short plain summary shown before the form.', 4000), what_it_means: optional('What signing means, shown before the form.', 4000),
    questions: z.array(z.object({
      key: z.string().max(20).default('').describe('Stable key of the question. Empty for a new one.'), text: z.string().max(1000).describe('The question as printed.'), answers: z.array(z.string().max(300)).describe('The answers, in order.'),
      yes: z.number().int().min(0).default(0).describe('Which answer means yes, counted from 0.'), consent_type: z.string().max(60).nullable().optional().describe('Consent type this answer decides, when one form asks for several.'),
    })).nullable().optional().describe('Questions the signer answers on the form.'),
   
    verbal_allowed: z.boolean().optional().describe('Whether this consent may be given by voice.'), verbal_script: optional('Words staff read aloud for verbal consent.', 8000), in_use: z.boolean().optional().describe('False keeps the form out of the list staff send from.'),
  }), run: (ctx, i) => saveForm(ctx, i),
});
defineAction({
  name: 'fill_consent_blanks', title: 'Fill in blanks', effect: 'draft', permission: ['setup.customize'],
  description: 'Fills the blanks of a consent form’s wording, for example the date of the privacy notice. get_consent_form lists them with the sentence each one stands in and a proposed answer.',
  input: z.object({ form_key: formKey, language: z.enum(['english', 'spanish']).default('english').describe('Which wording is filled in.'), answers: z.array(z.object({ blank: z.string().max(200).describe('The blank as it stands in the text, with its brackets.'), text: z.string().max(1000).describe('The words to print there. A date as YYYY-MM-DD.') })).max(40).describe('One answer for each blank.') }),
  run: (ctx, i) => fillBlanks(ctx, i),
});
defineAction({
  name: 'save_consent_translation', title: 'Save translation', effect: 'draft', permission: ['setup.customize'],
  description: 'Saves the Spanish text of a consent form with who translated it. For a state form, only the text of the state’s own Spanish edition may be entered.',
  input: z.object({
    form_key: formKey, language: z.enum(['spanish']).describe('Language of the text.'), texts: z.record(z.string(), z.string().max(60_000)).describe('The translated text of each line, by the line’s key from get_consent_form.'),
    source: z.enum(['translator', 'publisher']).describe('translator: a named translator. publisher: copied from the publisher’s own edition.'), translator_name: optional('Translator’s name.', 160),
    translator_qualification: optional('Translator’s qualification, for example ATA certified.', 200), publication: optional('Name and edition of the published translation.', 200),
  }), run: (ctx, i) => saveTranslation(ctx, i),
});
defineAction({
  name: 'approve_consent_wording', title: 'Approve wording', effect: 'change', permission: ['setup.customize'],
  description: 'Records that a named person approved the exact wording now saved, in one language. Never enter an approval nobody gave.',
  input: z.object({ form_key: formKey, language: z.enum(['english', 'spanish']).describe('Which wording was approved.'), approved_by: z.string().trim().min(2, 'Approved by is required.').max(160).describe('Name and title of the person who approved it, for example the agency’s lawyer.'), approved_on: z.iso.date('Approval date is required.').describe('Date they approved it, YYYY-MM-DD.') }),
  run: (ctx, i) => approveWording(ctx, i),
});
defineAction({
  name: 'retire_consent_form', title: 'Retire consent form', effect: 'change', permission: ['setup.customize'], input: z.object({ form_key: formKey }), run: (ctx, i) => retireForm(ctx, i.form_key),
  description: 'Takes an agency consent form out of use. Consents already signed are not affected.',
});

defineAction({
  name: 'get_consent_options', title: 'See consents to send', effect: 'read', permission: ['member.view', 'consent.view'], input: z.object({ member_id: member }), run: (ctx, i) => consentOptions(ctx, i.member_id),
  description: 'Shows which consents a member has on file, which are waiting for a signature, the languages each form can be given in, and who may sign.',
});
defineAction({
  name: 'send_consents', title: 'Send consents', effect: 'final', permission: ['member.view', 'consent.create', 'signature_request.create'],
  description: 'Gives one or more consent forms to the member or an authorized helper to answer and sign. The signer marks every answer themselves.',
  input: z.object({
    member_id: member, forms: z.array(z.string().max(60)).min(1, 'Select at least one consent form.').max(12).describe('Keys of the forms to give, in signing order. For the state’s ASCMI form either key may be given; the AB 133 answers decide which edition applies.'),
    signers: z.array(z.object({ kind: z.enum(['member', 'helper']).describe('Who signs.'), contact_id: z.uuid().nullable().optional().describe('For a helper: the member’s contact with authority to sign.') })).max(4).optional().describe('Who signs, in order. Left out, the member signs. The first signer answers the questions.'),
    language: z.enum(['english', 'spanish']).nullable().optional().describe('Language of the forms. Left out, the signer’s written language.'), english_if_missing: z.boolean().optional().describe('Give the English form when there is no approved translation.'),
    child_treatment: z.boolean().nullable().optional().describe('For a young child with a sharing form: does the child get substance use treatment? Staff answer; never guess.'),
    delivery: z.enum(['send', 'in_person', 'paper']).describe('send: a private link by text or email, and in the member website. in_person: sign now on this device. paper: print, sign, then record the scan.'),
    criteria: z.object({ managed_care: z.boolean().describe('In Medi-Cal managed care.'), bh_services: z.boolean().describe('Receives county behavioral health services.'), ji_prerelease: z.boolean().describe('Receives justice-involved pre-release services.') }).nullable().optional().describe('The three AB 133 answers. Required for the ASCMI form.'),
    release: z.object({
      categories: z.array(z.string().max(60)).describe('Kinds of information, from the Information category list.'), recipient_name: z.string().trim().max(200).nullable().optional().describe('Who may receive it.'), recipient_organization_id: z.uuid().nullable().optional().describe('The recipient, when it is an organization on file.'),
      purpose: z.string().trim().max(300).nullable().optional().describe('Why it is shared.'), expires_on: z.iso.date().nullable().optional().describe('Date the release ends.'), expiry_event: z.string().trim().max(300).nullable().optional().describe('Event that ends the release, when there is no date.'), longer_asked: z.boolean().nullable().optional().describe('The member asked for an end date more than a year away.'),
    }).nullable().optional().describe('Required for a release of information.'),
    message: z.string().trim().max(1000).nullable().optional().describe('A short note the signer reads. No health details.'),
    needed_reason: z.string().trim().max(200).nullable().optional().describe('Why the signature is needed. Staff read it; the signer does not.'), needed_by: z.iso.date().nullable().optional().describe('The day the signature is needed by.'),
  }), run: (ctx, i) => sendConsents(ctx, i),
});
defineAction({
  name: 'open_signing_in_person', title: 'Sign in person', effect: 'change', permission: ['signature_request.view', 'signature_request.create'], input: z.object({ request_id: requestId }), run: (ctx, i) => signInPerson(ctx, i.request_id),
  description: 'Opens a waiting document on this device for the signer beside staff. Staff never sign for them.',
});
defineAction({
  name: 'record_paper_signature', title: 'Record paper signature', effect: 'final', permission: ['signature_request.view', 'document.view'],
  description: 'Records a signature given on paper, from the scan of the signed page, with the answers marked on the paper.',
  input: z.object({
    request_id: requestId, signer_id: z.uuid('Signer is required.').describe('Who signed the paper.'), scan_id: z.uuid('Scan of the signed paper is required.').describe('The scanned document, already filed on the member.'),
    signed_on: z.iso.date('Date signed is required.').describe('Date written on the paper, YYYY-MM-DD.'), ticked: z.array(z.uuid()).max(100).optional().describe('IDs of the answer boxes marked on the paper, one per question.'),
  }), run: async (ctx, i) => { await recordPaper(ctx, i.request_id, i.signer_id, i); return requestDetail(ctx, i.request_id); },
});
defineAction({
  name: 'record_electronic_withdrawal', title: 'Record withdrawal of electronic consent', effect: 'final', permission: ['member.view', 'consent.edit'],
  description: 'Records that a member told staff, in person, by phone or in writing, that they take back their agreement to read and sign documents on a screen. Later documents go on paper.',
  input: z.object({
    member_id: member, given_by: z.string().max(160).describe('Who said it: the member, or the person speaking for them.'), how: z.enum(['in_person', 'phone', 'writing']).describe('How they said it.'),
    on: z.iso.date('Date is required.').describe('The day they said it, YYYY-MM-DD.'), note: z.string().max(1000).nullable().optional().describe('Anything else worth keeping.'),
  }), run: (ctx, i) => recordWithdrawal(ctx, { memberId: i.member_id, givenBy: i.given_by, how: i.how, on: i.on, note: i.note }),
});
