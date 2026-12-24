// Other ways the same claim leaves the agency: the paper CMS-1500 (all 33 boxes), a worksheet for
// typing the claim into a payer portal, and an invoice with the DHCS minimum data elements. All are
// drawn from the one claim model (ClaimDoc), so they can never disagree with the 837P.
import { cliaOf, type ClaimDoc, type ClaimLineDoc } from './edi837.js';
import { ub04 } from './ub04.js';

const us = (date: string | null | undefined) => (date ? `${date.slice(5, 7)}/${date.slice(8, 10)}/${date.slice(0, 4)}` : '');
const money = (value: number) => value.toFixed(2);
const noDot = (code: string) => code.replace(/\./g, '');
const letters = 'ABCDEFGHIJKL';
const fullName = (last: string, first: string, middle?: string | null) => [last, first, middle].filter(Boolean).join(', ');
const insuranceType = (indicator: string) => (indicator === 'MC' ? 'Medicaid' : indicator === 'MB' || indicator === 'MA' || indicator === '16' ? 'Medicare' : indicator === 'CH' ? 'Tricare' : indicator === 'CI' || indicator === 'BL' || indicator === 'HM' || indicator === '12' ? 'Group health plan' : 'Other');

export interface FormBox { box: string; label: string; value: string | null; note?: string }

export interface Cms1500 {
  form: 'CMS-1500 (02/12)';
  /** Values split the way the paper form places them. */
  print: Record<string, unknown>;
  carrier: { name: string; address: string | null };
  boxes: FormBox[];
  /** Box 24, one entry per service line (six fit on a page). */
  lines: Array<{ line: number; '24A_from': string; '24A_to': string; '24B_place_of_service': string; '24C_emg': string; '24D_procedure': string; '24D_modifiers': string[]; '24E_diagnosis_pointer': string; '24F_charges': string; '24G_units': string; '24_shaded': string; '24H_epsdt': string; '24I_id_qualifier': string; '24J_rendering_npi': string; '24J_rendering_taxonomy': string }>;
  pages: number;
}

function line24(doc: ClaimDoc, l: ClaimLineDoc, index: number): Cms1500['lines'][number] {
  const rendering = l.rendering ?? doc.rendering ?? null;
  return {
    line: index + 1, '24A_from': us(l.serviceDate), '24A_to': us(l.serviceDateTo ?? l.serviceDate), '24B_place_of_service': l.placeOfService ?? doc.placeOfService, '24C_emg': '',
    '24D_procedure': l.code, '24D_modifiers': l.modifiers, '24E_diagnosis_pointer': l.pointers.map((p) => letters[p - 1] ?? '').join(''), '24F_charges': money(l.charge), '24G_units': String(l.units), '24_shaded': l.drug ? `N4${l.drug.ndc} ${l.drug.unit}${l.drug.quantity}` : '',
    '24H_epsdt': doc.extra?.epsdt ? doc.extra.epsdtReferral ?? 'NU' : '', '24I_id_qualifier': rendering?.hideId ? '' : rendering?.secondary?.type ?? (rendering?.taxonomy ? 'ZZ' : ''), '24J_rendering_npi': rendering?.npi ?? '', '24J_rendering_taxonomy': rendering?.hideId ? '' : rendering?.secondary?.value ?? rendering?.taxonomy ?? '',
  };
}

/** `signature`: wording the agency approved for payers that take a claim printed by software. Nothing is written there without it. */
export function cms1500(doc: ClaimDoc, signature: string | null = null): Cms1500 {
  const x = doc.extra;
  const s = doc.subscriber;
  const bp = doc.billingProvider;
  const other = doc.otherPayers?.[0] ?? null;
  const address = [s.street, s.unit].filter(Boolean).join(' ');
  const paid = (doc.otherPayers ?? []).reduce((sum, p) => sum + p.paidAmount, 0);
  const b = (box: string, label: string, value: string | null, note?: string): FormBox => ({ box, label, value: value === '' ? null : value, ...(note ? { note } : {}) });
  const boxes: FormBox[] = [
    b('1', 'Type of insurance', insuranceType(doc.payer.filingIndicator)),
    b('1a', 'Insured’s ID number', s.memberId),
    b('2', 'Patient’s name (last, first, middle initial)', fullName(s.lastName, s.firstName, s.middleName?.slice(0, 1))),
    b('3', 'Patient’s birth date and sex', `${us(s.dob)} ${s.sex}`.trim()),
    b('4', 'Insured’s name', fullName(s.lastName, s.firstName, s.middleName?.slice(0, 1))),
    b('5', 'Patient’s address, city, state, ZIP, phone', [address, s.city, s.state, s.zip, s.phone].filter(Boolean).join(', ')),
    b('6', 'Patient relationship to insured', 'Self'),
    b('7', 'Insured’s address', [address, s.city, s.state, s.zip].filter(Boolean).join(', ')),
    b('8', 'Reserved for NUCC use', null),
    b('9', 'Other insured’s name', other ? fullName(other.subscriberLastName, other.subscriberFirstName ?? '') : null),
    b('9a', 'Other insured’s policy or group number', other?.memberId ?? null),
    b('9b', 'Reserved for NUCC use', null),
    b('9c', 'Reserved for NUCC use', null),
    b('9d', 'Insurance plan name or program name', other?.name ?? null),
    b('10a', 'Condition related to employment', x?.accident?.type === 'employment' ? 'Yes' : 'No'),
    b('10b', 'Condition related to auto accident', x?.accident?.type === 'auto' ? `Yes${x.accident.state ? ` (${x.accident.state})` : ''}` : 'No'),
    b('10c', 'Condition related to other accident', x?.accident?.type === 'other' ? 'Yes' : 'No'),
    b('10d', 'Claim codes', x?.epsdt ? x.epsdtReferral ?? 'NU' : null),
    b('11', 'Insured’s policy group or FECA number', s.groupNumber ?? null),
    b('11a', 'Insured’s date of birth and sex', `${us(s.dob)} ${s.sex}`.trim()),
    b('11b', 'Other claim ID', null),
    b('11c', 'Insurance plan name or program name', doc.payer.name),
    b('11d', 'Is there another health benefit plan?', other ? 'Yes' : 'No'),
    b('12', 'Patient’s or authorized person’s signature', signature, signature ? 'The agency’s approved wording' : 'Left blank. A person signs it, or the payer’s submission method uses the agency’s approved wording.'),
    b('13', 'Insured’s or authorized person’s signature', signature, signature ? 'The agency’s approved wording' : 'Left blank. A person signs it, or the payer’s submission method uses the agency’s approved wording.'),
    b('14', 'Date of current illness, injury or pregnancy', x?.onsetDate ? `${us(x.onsetDate)} 431` : null),
    b('15', 'Other date', x?.initialTreatmentDate ? `454 ${us(x.initialTreatmentDate)}` : x?.accident?.date ? `439 ${us(x.accident.date)}` : null),
    b('16', 'Dates patient unable to work', x?.unableFrom || x?.unableTo ? `${us(x.unableFrom ?? null)} to ${us(x.unableTo ?? null)}` : null),
    b('17', 'Name of referring provider or other source', doc.referring ? `DN ${[doc.referring.firstName, doc.referring.lastName].filter(Boolean).join(' ')}` : null),
    b('17a', 'Other ID of referring provider', doc.referring?.secondary ? `${doc.referring.secondary.type} ${doc.referring.secondary.value}` : null),
    b('17b', 'NPI of referring provider', doc.referring?.npi ?? null),
    b('18', 'Hospitalization dates related to current services', x?.admittedOn ? `${us(x.admittedOn)} to ${us(x.dischargedOn ?? null)}` : null),
    b('19', 'Additional claim information', doc.note ?? null),
    b('20', 'Outside lab and charges', x?.outsideLab ? `Yes ${money(x.outsideLab.amount)}` : 'No'),
    b('21', 'Diagnosis or nature of illness (ICD indicator 0)', doc.diagnoses.map((d, i) => `${letters[i]}. ${noDot(d)}`).join('  ')),
    b('22', 'Resubmission code and original reference number', doc.frequency === '1' ? null : `${doc.frequency} ${doc.originalPayerClaimNumber ?? ''}`.trim()),
    b('23', 'Prior authorization or CLIA number', doc.authorizationNumber ?? cliaOf(doc)),
    b('24', 'Service lines', `${doc.lines.length} ${doc.lines.length === 1 ? 'line' : 'lines'} (see lines)`),
    b('25', 'Federal tax ID number (EIN)', bp.taxId),
    b('26', 'Patient’s account number', doc.claimNumber),
    b('27', 'Accept assignment?', doc.assignment === 'C' ? 'No' : 'Yes'),
    b('28', 'Total charge', money(doc.totalCharge)),
    b('29', 'Amount paid', paid ? money(paid) : null),
    b('30', 'Reserved for NUCC use', null),
    b('31', 'Signature of physician or supplier', signature, signature ? 'The agency’s approved wording' : 'Left blank. A person signs it, or the payer’s submission method uses the agency’s approved wording.'),
    b('32', 'Service facility location', null),
    b('32a', 'Service facility NPI', x?.outsideLab?.npi ?? null),
    b('32b', 'Service facility other ID', null),
    b('33', 'Billing provider name, address and phone', [bp.name, [bp.street, bp.unit].filter(Boolean).join(' '), bp.city, bp.state, bp.zip, bp.phone].filter(Boolean).join(', ')),
    b('33a', 'Billing provider NPI', bp.npi),
    b('33b', 'Billing provider other ID (taxonomy)', bp.taxonomy ? `ZZ${bp.taxonomy}` : null),
  ];
  // What the payer wants in a box stands before its usual value (claim-identity.ts).
  const set = new Map((doc.boxes ?? []).filter((o) => !o.onLines).map((o) => [o.box, o])); for (const x of boxes) { const o = set.get(x.box); if (o) x.value = [o.qualifier, o.value].filter(Boolean).join(' ') || null; }
  const printed = (box: string, usual: string) => { const o = set.get(box); return o ? o.value ?? '' : usual; }; const marked = (box: string, usual: string) => { const o = set.get(box); return o ? [o.qualifier, o.value].filter(Boolean).join('') : usual; };
  // The same values split the way the paper form places them, for printing on the form or on plain paper.
  const print = {
    signature: signature ?? '',
    insuranceType: insuranceType(doc.payer.filingIndicator), insuredId: s.memberId ?? '', patientName: fullName(s.lastName, s.firstName, s.middleName?.slice(0, 1)).toUpperCase(),
    dob: s.dob ? `${s.dob.slice(5, 7)} ${s.dob.slice(8, 10)} ${s.dob.slice(0, 4)}` : '', sex: s.sex === 'F' || s.sex === 'M' ? s.sex : '',
    street: address.toUpperCase(), city: (s.city ?? '').toUpperCase(), state: (s.state ?? '').toUpperCase(), zip: (s.zip ?? '').replace(/\D/g, ''), phone: (s.phone ?? '').replace(/\D/g, '').slice(-10),
    groupNumber: printed('11', s.groupNumber ?? ''), claimCodes: printed('10d', x?.epsdt ? x.epsdtReferral ?? 'NU' : ''), otherClaimId: { type: set.get('11b')?.qualifier ?? '', value: printed('11b', '') }, facilityId: marked('32b', ''), billingId: marked('33b', bp.taxonomy ? `ZZ${bp.taxonomy}` : ''), noAssignment: doc.assignment === 'C',
    referring: { name: doc.referring ? [doc.referring.firstName, doc.referring.lastName].filter(Boolean).join(' ').toUpperCase() : '', npi: doc.referring?.npi ?? '', type: set.has('17a') ? set.get('17a')!.qualifier ?? '' : doc.referring?.secondary?.type ?? '', id: printed('17a', doc.referring?.secondary?.value ?? '') }, planName: doc.payer.name.toUpperCase(), otherPlan: Boolean(other), note: doc.note ?? '',
    diagnoses: doc.diagnoses.map(noDot), resubmission: doc.frequency === '1' ? '' : doc.frequency, originalRef: doc.frequency === '1' ? '' : doc.originalPayerClaimNumber ?? '', authorization: printed('23', doc.authorizationNumber ?? ''),
    taxId: (bp.taxId ?? '').replace(/\D/g, ''), account: doc.claimNumber, total: doc.totalCharge.toFixed(2), paid: paid ? paid.toFixed(2) : '',
    provider: { name: (bp.name ?? '').toUpperCase(), street: [bp.street, bp.unit].filter(Boolean).join(' ').toUpperCase(), cityStateZip: [bp.city, bp.state, (bp.zip ?? '').replace(/\D/g, '')].filter(Boolean).join(' ').toUpperCase(), phone: (bp.phone ?? '').replace(/\D/g, '').slice(-10), npi: bp.npi ?? '', taxonomy: bp.taxonomy ?? '' },
    carrier: { name: doc.payer.name.toUpperCase(), address: (doc.payer.address ?? '').toUpperCase() },
  };
  return { form: 'CMS-1500 (02/12)', print, carrier: { name: doc.payer.name, address: doc.payer.address ?? null }, boxes, lines: doc.lines.map((l, i) => line24(doc, l, i)), pages: Math.max(1, Math.ceil(doc.lines.length / 6)) };
}

/** Values in CMS-1500 order for typing into a payer portal, each ready to copy. */
export function portalWorksheet(doc: ClaimDoc) {
  if (doc.facility) {
    const ub = ub04(doc);
    return { claimNumber: doc.claimNumber, payer: doc.payer.name, notice: 'Enter this claim in the payer’s portal under your own sign-in, then record the claim number the portal gives you.', fields: ub.boxes.filter((x) => x.value !== null && x.box !== '42–48').map((x) => ({ item: x.box, label: x.label, value: x.value })), lines: ub.lines, total: money(doc.totalCharge) };
  }
  const form = cms1500(doc);
  return {
    claimNumber: doc.claimNumber,
    payer: doc.payer.name,
    notice: 'Enter this claim in the payer’s portal under your own sign-in, then record the claim number the portal gives you.',
    fields: form.boxes.filter((x) => x.value !== null && x.box !== '24').map((x) => ({ item: x.box, label: x.label, value: x.value })),
    lines: form.lines,
    total: money(doc.totalCharge),
  };
}

/** Invoice with the DHCS minimum data elements, labelled as DHCS prints them, plus a printable summary. */
export function invoicePayload(doc: ClaimDoc, invoice: { number: string; date: string; homelessIndicator?: boolean; mrn?: string | null }) {
  const bp = doc.billingProvider;
  const s = doc.subscriber;
  const rendering = doc.rendering ?? doc.lines.find((l) => l.rendering)?.rendering ?? null;
  const homeless = Boolean(invoice.homelessIndicator);
  return {
    layout: 'DHCS default layout, not a plan template',
    provider: {
      'Billing Provider National Provider Identifier (NPI)': bp.npi, 'Billing Provider Tax Identification Number (TIN)': bp.taxId, 'Billing Provider Name': bp.name,
      'Billing Provider Phone Number': (bp.phone ?? '').replace(/\D/g, '').slice(-10), 'Billing Provider Address': [bp.street, bp.unit].filter(Boolean).join(' '), City: bp.city, State: bp.state, 'Zip Code': bp.zip,
      'Rendering Provider NPI': rendering?.npi ?? null, 'Rendering Provider Name': rendering ? [rendering.firstName, rendering.lastName].filter(Boolean).join(' ') : bp.name,
    },
    member: {
      'Member Client Identification Number (CIN)': s.memberId, 'Medical Record Number (MRN)': invoice.mrn ?? null, 'Member First Name': s.firstName, 'Member Last Name': s.lastName,
      'Member Homelessness Indicator': homeless ? '1' : '0', 'Member Residential Address': homeless ? 'HOMELESS' : [s.street, s.unit].filter(Boolean).join(' '), 'Member Residential City': homeless ? '' : s.city, 'Member Residential Zip Code': homeless ? '' : s.zip,
      'Member Date of Birth (MM/DD/YYYY)': us(s.dob),
    },
    services: doc.lines.map((l) => ({
      'Primary Payer Identifier': doc.payer.payerId, 'Payer Name': doc.payer.name, 'Procedure Code(s)': l.code, 'Procedure Code Modifier(s)': l.modifiers.join(', '), 'Service Start Date': us(l.serviceDate), 'Service End Date': us(l.serviceDateTo ?? l.serviceDate),
      'Service Name(s)': l.description ?? '', 'Service Unit Count(s)': String(l.units), 'Place of Service (POS)': l.placeOfService ?? doc.placeOfService, 'Member Diagnosis Code(s)': doc.diagnoses.slice(0, 10).map(noDot).join(', '),
      'Service Unit Cost(s)': l.units ? money(l.charge / l.units) : money(l.charge), 'Service Charge Amount(s)': money(l.charge),
    })),
    'Invoice Amount': money(doc.lines.reduce((sum, l) => sum + l.charge, 0)),
    administrative: { 'Invoice Date (MM/DD/YYYY)': us(invoice.date), 'Invoice Number': invoice.number, 'Control Number': doc.claimNumber, 'Authorization Number': doc.authorizationNumber ?? null },
    print: {
      title: 'Invoice', from: { name: bp.name, address: [[bp.street, bp.unit].filter(Boolean).join(' '), `${bp.city ?? ''}, ${bp.state ?? ''} ${bp.zip ?? ''}`.trim()], phone: bp.phone ?? null, npi: bp.npi, taxId: bp.taxId },
      to: { name: doc.payer.name, address: doc.payer.address ?? null }, invoiceNumber: invoice.number, invoiceDate: us(invoice.date), member: { name: `${s.firstName} ${s.lastName}`, id: s.memberId, dateOfBirth: us(s.dob) },
      rows: doc.lines.map((l) => ({ date: us(l.serviceDate), service: l.description ?? l.code, code: [l.code, ...l.modifiers].join(' '), units: l.units, amount: money(l.charge) })), total: money(doc.totalCharge),
    },
  };
}
