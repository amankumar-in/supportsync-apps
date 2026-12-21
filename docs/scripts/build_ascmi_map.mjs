// Builds api/src/modules/planforms/maps/dhcs-ascmi.json from the state's two fillable ASCMI consent forms
// (DHCS 0303, AB 133; DHCS 0309, Non-AB 133): every control with its place on the page and where its value comes
// from. Identity and agency details come from records. Each permission is the member's own answer: it is marked by a
// person as the member answered it, never pre-selected. The signature block is left for the signer.
//
// The blanks are the state's files and are not put in this repository; the product fetches each from the state's
// link and checks the fingerprint.
//
// Run from product/api:  node ../docs/scripts/build_ascmi_map.mjs [path/to/state sources folder]
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(path.resolve(process.cwd(), 'package.json'));
const { PDFDocument, PDFRadioGroup, PDFCheckBox, PDFTextField } = require('@cantoo/pdf-lib');
const SRC = process.argv[2] ?? path.resolve(process.cwd(), '../../research/SupportSync_State_Core/sources');
const OUT = path.resolve(process.cwd(), 'src/modules/planforms/maps/dhcs-ascmi.json');

const FORMS = [
  { id: 'ASCMI-AB133', file: 'SC16_ASCMI-Form-AB-133-English.pdf', title: 'Authorization to Share Confidential Member Information (ASCMI): AB 133', number: 'DHCS 0303 (Revised 08/2025)', consentType: 'ascmi_ab133',
    url: 'https://www.dhcs.ca.gov/wp-content/uploads/2025/10/ASCMI-Form-AB-133-English.pdf' },
  { id: 'ASCMI-NON-AB133', file: 'SC17_ASCMI-Form-Non-AB-133-English.pdf', title: 'Authorization to Share Confidential Member Information (ASCMI): Non-AB 133', number: 'DHCS 0309 (New 08/2025)', consentType: 'ascmi_non_ab133',
    url: 'https://www.dhcs.ca.gov/wp-content/uploads/2025/10/ASCMI-Form-Non-AB-133-English.pdf' },
];

// Text controls: [pattern on the control's own name, source, how it is written]. Anything not listed is typed by staff.
const TEXT = [
  [/^(Member Name|Client Name)$/, 'member.full_name', 'text'], [/^First Name$/, 'member.first', 'text'], [/^Middle Name$/, 'member.middle', 'text'], [/^Last Name$/, 'member.last', 'text'],
  [/^Date of Birth/, 'member.dob', 'mmddyyyy'], [/^Medi-?Cal Client Index Number/, 'member.cin', 'cin9'], [/^Residential Address/, 'member.address.full', 'text'],
  [/^Phone Number optional$/, 'member.phone', 'phone'], [/^Email Address optional$/, 'member.email', 'email'],
  [/^Organization Name$/, 'ecm_org.name', 'text'], [/^National Provider Identifier/, 'ecm_org.npi', 'npi10'], [/^Phone Number$/, 'ecm_org.phone', 'phone'],
];
// The signature block: the signer prints their name and the date themselves.
const SIGNER = /^(Member Name_2|Your Name|Parent\/?Guardian\/?Legal Representative Name|Date \(mm\/dd\/yyyy\))/;
// Each permission the form asks about, by the words of its control, with the answer each choice stands for.
const PERMISSIONS = [
  [/substance use disorder/i, 'SUD_PART2'], [/local housing provider/i, 'HOUSING'], [/mental health/i, 'MENTAL_HEALTH'], [/intellectual and developmental/i, 'IDD'], [/HIV/i, 'HIV'], [/genetic/i, 'GENETIC'],
];

async function build(form) {
  const bytes = readFileSync(path.join(SRC, form.file));
  const doc = await PDFDocument.load(bytes);
  const pages = doc.getPages();
  const controls = [];
  const choices = {};
  let tied = null;
  for (const field of doc.getForm().getFields()) {
    const name = field.getName();
    for (const widget of field.acroField.getWidgets()) {
      const page = pages.findIndex((p) => p.ref === widget.P()) + 1;
      const r = widget.getRectangle();
      const box = { page, name, x: Math.round(r.x * 10) / 10, y: Math.round(r.y * 10) / 10, w: Math.round(r.width * 10) / 10, h: Math.round(r.height * 10) / 10 };
      if (field instanceof PDFTextField) {
        const rule = TEXT.find(([pattern]) => pattern.test(name));
        if (SIGNER.test(name)) controls.push({ ...box, type: 'text', label: name.replace(/_2|_es_:date/g, ''), fill: 'never' });
        else controls.push({ ...box, type: 'text', label: name.replace(/_es_:date/g, ''), fill: rule ? 'record' : 'staff', ...(rule ? { source: rule[1], transform: rule[2] } : {}) });
      } else if (field instanceof PDFRadioGroup || field instanceof PDFCheckBox) {
        const on = widget.getOnValue()?.decodeText() ?? 'On';
        controls.push({ ...box, type: 'check', on, label: name, labelRight: /^\d+$/.test(on) ? (Number(on) % 2 === 0 ? 'Yes' : 'No / Does not apply to me') : on.replace(/ - [A-H]$/, ''), fill: 'attested', attests: 'member_choice' });
      }
    }
    if (field instanceof PDFRadioGroup) {
      const ons = field.acroField.getWidgets().map((w) => w.getOnValue()?.decodeText() ?? '');
      const permission = PERMISSIONS.find(([pattern]) => pattern.test(name));
      if (/contact you via text or phone/i.test(name)) choices.contact = { control: name, yes: ons.find((o) => /^Yes/.test(o)), no: ons.find((o) => /^No/.test(o)) };
      else if (/^Yes \(Must provide phone number/.test(name)) choices.contactHow = { control: name, options: ons };
      else if (ons.length === 4 && ons.every((o) => /^\d+$/.test(o))) {
        // The state's AB 133 file ties two questions into one control, so only one of the four boxes can be on at a
        // time. Both answers cannot be held in the file: they are marked by hand on the printed form.
        tied = { control: name, permissions: ['SUD_PART2', 'HOUSING'] };
      } else if (permission) choices[permission[1]] = { control: name, yes: ons.find((o) => /^Yes/.test(o)), no: ons.find((o) => /^No/.test(o)) };
    }
  }
  if (tied) for (const c of controls) if (c.name === tied.control) { c.fill = 'never'; delete c.attests; c.byHand = 'The state’s file ties these two answers together, so each is marked by hand on the printed form and recorded when the consent is entered.'; }
  return {
    id: form.id, title: form.title, number: form.number, language: 'English', url: form.url, sha256: createHash('sha256').update(bytes).digest('hex'), pages: pages.length,
    purpose: 'The member’s permission to share confidential information with Care Partners. Required before sharing what needs consent; each permission is the member’s own answer.',
    needsAuth: false, step: 'd_sign', phase: 4, kind: 'consent', channel: 'Kept on file by the agency. Give the member a copy.', signed: true, consentType: form.consentType, choices, ...(tied ? { tied } : {}), controls,
  };
}

const forms = [];
for (const form of FORMS) forms.push(await build(form));
const out = { plan: 'California DHCS', statewide: true, payerTypes: ['medi_cal_mcp', 'medi_cal_ffs', 'medi_cal'], payerIds: [], program: 'any', retrieved: '2026-12-15', accepted: true,
  acceptanceNote: 'These are the state’s own forms. The member, or the person who may sign for them, marks each permission and signs.', forms };
writeFileSync(OUT, `${JSON.stringify(out)}\n`);
console.log(`Wrote ${path.relative(process.cwd(), OUT)}: ${forms.map((f) => `${f.id} ${f.controls.length} controls`).join(', ')}`);
