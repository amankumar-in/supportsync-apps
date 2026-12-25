// The professional claim file (ASC X12N 837, version 005010X222A1) and the one claim model every
// output is drawn from: the 837P here, the CMS-1500 data sheet, the portal worksheet and the invoice.
//
// Layout written (one transaction set per claim so a 999 can accept or reject each claim on its own):
//   ISA, GS
//     ST, BHT
//       1000A submitter (NM1*41, PER)      1000B receiver (NM1*40)
//       2000A billing provider level (HL*1**20*1, PRV*BI)   2010AA billing provider (NM1*85, N3, N4, REF*EI)
//       2010AB pay-to address (NM1*87) when different
//       2000B subscriber level (HL*2*1*22*0, SBR)           2010BA subscriber (NM1*IL, N3, N4, DMG)
//       2010BB payer (NM1*PR)
//       2300 claim (CLM, REF*G1 authorization, REF*F8 original claim number, NTE, HI diagnoses)
//         2310B rendering provider when every line has the same one
//         2320/2330A/2330B other payer and what it paid (secondary claims)
//         2400 service line (LX, SV1, DTP*472, REF*G1, REF*6R line number)
//           2420A rendering provider for the line   2430 the other payer's decision on the line (SVD, CAS, DTP*573)
//     SE
//   GE, IEA
import type { FacilityDoc } from './facility.js';
import { amount, clean, composite, controlNumber, digits, pad, parseX12, seg, ymd, num, comp, defaultDelimiters, type Delimiters, type ParsedInterchange, type Segment } from './x12.js';

export const VERSION_837P = '005010X222A1';

export interface Adjustment { group: string; reason: string; amount: number; quantity?: number | null }

export interface RenderingProvider { lastName: string; firstName?: string | null; npi: string; taxonomy?: string | null; /** The number this payer knows the person by, with its kind (REF): G2 the payer's own, 0B a state license, 1G UPIN, LU a location. */ secondary?: { type: string; value: string } | null; /** The payer wants box 24J left empty beside the NPI. */ hideId?: boolean }
/** A value the payer wants in a box of the claim (claim-identity.ts). `problem`: nothing to put there, or more than the box holds. `onLines`: it stands on the service lines. */
export interface ClaimBox { box: string; label: string; value: string | null; qualifier: string | null; onLines?: boolean; problem?: 'empty' | 'long' }

export interface ClaimLineDoc {
  lineNumber: number;
  /** Sent as the line item control number (REF*6R) and returned on the remittance. */
  controlNumber: string;
  serviceLineId?: string | null;
  serviceDate: string;
  serviceDateTo?: string | null;
  code: string;
  modifiers: string[];
  description?: string | null;
  charge: number;
  units: number;
  minutes?: number | null;
  /** The drug given: NDC in 11 digits, quantity and unit (loop 2410). */
  drug?: { ndc: string; quantity: number; unit: string } | null;
  placeOfService?: string | null;
  /** Positions (1 to 12) in the claim's diagnosis list. */
  pointers: number[];
  authorizationNumber?: string | null;
  /** The contract asks no authorization for this charge (outreach, where the contract exempts it). */
  authorizationExempt?: boolean;
  /** Facility claims: the four-digit revenue code the line is billed under, its name, and any part not covered. */
  revenueCode?: string | null;
  revenueName?: string | null;
  nonCovered?: number | null;
  rendering?: RenderingProvider | null;
  /** 2420F: the referring provider of this line. */
  referring?: RenderingProvider | null;
  /** 2420D: the supervising provider, where the payer's rule asks for one. */
  supervising?: RenderingProvider | null;
  note?: string | null;
  /** What an earlier payer decided on this line (secondary claims). */
  adjudication?: Array<{ payerId: string; paid: number; paidDate: string | null; units?: number | null; adjustments: Adjustment[] }>;
}

export interface OtherPayerDoc {
  responsibility: 'P' | 'S' | 'T';
  name: string;
  payerId: string;
  filingIndicator: string;
  memberId: string;
  subscriberLastName: string;
  subscriberFirstName?: string | null;
  groupNumber?: string | null;
  paidAmount: number;
  paidDate: string | null;
  adjustments: Adjustment[];
}

export interface ClaimExtra {
  accident?: { type: 'auto' | 'employment' | 'other'; date: string | null; state: string | null } | null;
  onsetDate?: string | null; initialTreatmentDate?: string | null; unableFrom?: string | null; unableTo?: string | null; admittedOn?: string | null; dischargedOn?: string | null;
  referralNumber?: string | null; epsdt?: boolean; epsdtReferral?: string | null; specialProgram?: string | null;
  /** Tests bought from an outside laboratory: what it charged, and its NPI (CMS-1500 box 20 and 32; 837P PS1 and 2420B). */
  outsideLab?: { amount: number; npi: string | null } | null;
}
/** Laboratory and pathology codes, which need a CLIA number on the claim. */
export const isLabCode = (code: string): boolean => /^8[0-9]{4}$/.test(code) || /^G(0306|0307|0328|0480|0481|0482|0483|0659)$/.test(code);
export const cliaOf = (doc: Pick<ClaimDoc, 'billingProvider' | 'lines'>): string | null => (doc.billingProvider.clia && doc.lines.some((l) => isLabCode(l.code)) ? doc.billingProvider.clia : null);
export interface ClaimDoc {
  /** Medicare Part B: the contractor of the place of service; null when none was found. Absent for every other payer. */
  mac?: { id: string; name: string; payerId: string; receiverId: string } | null;
  macProblem?: { message: string; place: string | null; id: string | null };
  claimId?: string;
  claimNumber: string;
  frequency: '1' | '7' | '8';
  originalPayerClaimNumber?: string | null;
  billingProvider: {
    name: string; /** CLIA number of the laboratory. */ clia?: string | null; npi: string; taxId: string | null; taxonomy?: string | null;
    street: string | null; unit?: string | null; city: string | null; state: string | null; zip: string | null;
    phone?: string | null; contactName?: string | null;
    /** The number this payer gave the agency, sent as REF*G2 when the payer wants it. */
    payerProviderNumber?: string | null; payerNumberType?: 'G2' | 'LU';
    /** Somebody who bills under their own NPI: the name in two parts. */
    person?: { firstName: string | null; lastName: string } | null;
    payTo?: { street: string | null; unit?: string | null; city: string | null; state: string | null; zip: string | null } | null;
  };
  subscriber: {
    memberId: string; lastName: string; firstName: string; middleName?: string | null; dob: string | null; sex: 'F' | 'M' | 'U';
    street: string | null; unit?: string | null; city: string | null; state: string | null; zip: string | null; groupNumber?: string | null; phone?: string | null;
  };
  payer: { name: string; payerId: string; filingIndicator: string; responsibility: 'P' | 'S' | 'T'; address?: string | null };
  placeOfService: string;
  diagnoses: string[];
  authorizationNumber?: string | null;
  totalCharge: number;
  serviceFrom: string;
  serviceTo: string;
  delayReason?: string | null;
  note?: string | null;
  /** CLM07: A accepts assignment (without a value), B for laboratory services only, C does not. */
  assignment?: 'A' | 'B' | 'C';
  /** Values this payer wants in boxes of the paper claim. */
  boxes?: ClaimBox[];
  /** Files that go to the payer beside the claim (PWK). */
  attachments?: Array<{ kind: string; way: string; control: string }>;
  /** Accident, illness, hospital and program details the payer asks for (2300 CLM11, CLM12, DTP, REF 9F, CRC). */
  extra?: ClaimExtra | null;
  rendering?: RenderingProvider | null;
  /** 2310A: the referring provider when every line has the same one. */
  referring?: RenderingProvider | null;
  /** 2310D: the supervising provider when every line has the same one. */
  supervising?: RenderingProvider | null;
  otherPayers?: OtherPayerDoc[];
  /** Set on a facility claim (837I, UB-04); empty on a professional one. */
  facility?: FacilityDoc | null;
  lines: ClaimLineDoc[];
}

export interface InterchangeOptions {
  senderId: string;
  senderQualifier?: string;
  receiverId: string;
  receiverQualifier?: string;
  /** GS02 / GS03; default to the interchange ids. */
  applicationSender?: string;
  applicationReceiver?: string;
  submitterName: string;
  submitterId: string;
  contactName?: string | null;
  contactPhone?: string | null;
  contactEmail?: string | null;
  receiverName: string;
  interchangeControl: number;
  groupControl: number;
  /** Control number of the first transaction set; the rest count up from it. */
  firstSetControl: number;
  /** T marks the file as a test, P as production. */
  usage: 'T' | 'P';
  /** YYYY-MM-DD and HHMM in the agency's time zone. */
  date: string;
  time: string;
  batchReference: string;
  /** The payer's own separators, from its companion guide. */
  delimiters?: Delimiters;
  /** Which providers carry a taxonomy code; both when the guide does not say. */
  taxonomy?: 'both' | 'billing' | 'rendering' | 'none';
}
/** 2300 PWK: what the payer gets beside the claim, how, and the number that ties it to the claim. */
export const attachmentSegments = (doc: ClaimDoc): string[] => (doc.attachments ?? []).slice(0, 10).map((a) => (a.way === 'AA' ? seg('PWK', a.kind, 'AA') : seg('PWK', a.kind, a.way, '', '', 'AC', clean(a.control, 50))));
/** Leaves out the taxonomy codes the payer's guide does not want. */
export const placed = (doc: ClaimDoc, where: InterchangeOptions['taxonomy']): ClaimDoc => {
  if (!where || where === 'both') return doc; const bare = (p: RenderingProvider | null | undefined) => (p && where !== 'rendering' ? { ...p, taxonomy: null } : p);
  return { ...doc, billingProvider: { ...doc.billingProvider, taxonomy: where === 'billing' ? doc.billingProvider.taxonomy : null }, rendering: bare(doc.rendering), lines: doc.lines.map((l) => ({ ...l, rendering: bare(l.rendering) })) };
};
/** Writes the file with the payer's separators. A separator inside a value would break the file, so it becomes a space there. */
export function separated(text: string, d: Delimiters | undefined): string {
  if (!d) return text; const from = defaultDelimiters; const map = new Map([[from.element, d.element], [from.component, d.component], [from.segment, d.segment], [from.repetition, d.repetition]]); const taken = new Set([...map.values()].filter((c) => !map.has(c)));
  return [...text].map((c) => map.get(c) ?? (taken.has(c) ? ' ' : c)).join('');
}

export interface Built837 { text: string; interchangeControl: string; groupControl: string; sets: Array<{ claimNumber: string; setControl: string; segmentCount: number }> }

const noDot = (code: string) => clean(code).replace(/\./g, '');
export const zip = (value: string | null | undefined) => digits(value).slice(0, 9);

export function casSegments(adjustments: Adjustment[]): string[] {
  // One CAS per group code, up to six reason/amount/quantity triplets each.
  const out: string[] = [];
  const groups = new Map<string, Adjustment[]>();
  for (const a of adjustments) { if (!groups.has(a.group)) groups.set(a.group, []); groups.get(a.group)!.push(a); }
  for (const [group, list] of groups) {
    for (let i = 0; i < list.length; i += 6) {
      const parts: Array<string | number> = [];
      for (const a of list.slice(i, i + 6)) parts.push(clean(a.reason), amount(a.amount), a.quantity ? amount(a.quantity) : '');
      out.push(seg('CAS', clean(group), ...parts));
    }
  }
  return out;
}

function renderingSegments(r: RenderingProvider): string[] {
  const out = [seg('NM1', '82', '1', clean(r.lastName, 60), clean(r.firstName, 35), '', '', '', 'XX', digits(r.npi))];
  if (r.taxonomy) out.push(seg('PRV', 'PE', 'PXC', clean(r.taxonomy)));
  return [...out, ...secondarySegments(r)];
}

/** The number the payer knows a person by. */
export const secondarySegments = (r: RenderingProvider): string[] => (r.secondary?.value ? [seg('REF', clean(r.secondary.type, 2), clean(r.secondary.value, 50))] : []);
const referringSegments = (r: RenderingProvider): string[] => [seg('NM1', 'DN', '1', clean(r.lastName, 60), clean(r.firstName, 35), '', '', '', 'XX', digits(r.npi)), ...secondarySegments(r)];
const supervisingSegments = (r: RenderingProvider): string[] => [seg('NM1', 'DQ', '1', clean(r.lastName, 60), clean(r.firstName, 35), '', '', '', 'XX', digits(r.npi))];

/** Everything before the claim itself, the same on both kinds of claim: submitter, receiver, billing provider, subscriber and payer. */
export function headSegments(doc: ClaimDoc, options: InterchangeOptions, setControl: string, version: string): string[] {
  const s: string[] = [];
  const bp = doc.billingProvider;
  const sub = doc.subscriber;
  s.push(seg('ST', '837', setControl, version));
  s.push(seg('BHT', '0019', '00', clean(options.batchReference, 50), ymd(options.date), options.time, 'CH'));
  // 1000A submitter, 1000B receiver
  s.push(seg('NM1', '41', '2', clean(options.submitterName, 60), '', '', '', '', '46', clean(options.submitterId)));
  const phone = digits(options.contactPhone ?? bp.phone).slice(-10);
  s.push(phone
    ? seg('PER', 'IC', clean(options.contactName ?? bp.contactName ?? options.submitterName, 60), 'TE', phone, options.contactEmail ? 'EM' : '', options.contactEmail ? String(options.contactEmail).trim() : '')
    : seg('PER', 'IC', clean(options.contactName ?? bp.contactName ?? options.submitterName, 60), 'EM', String(options.contactEmail ?? '').trim()));
  s.push(seg('NM1', '40', '2', clean(options.receiverName, 60), '', '', '', '', '46', clean(options.receiverId)));
  // 2000A billing provider
  s.push(seg('HL', '1', '', '20', '1'));
  if (bp.taxonomy) s.push(seg('PRV', 'BI', 'PXC', clean(bp.taxonomy)));
  s.push(bp.person ? seg('NM1', '85', '1', clean(bp.person.lastName, 60), clean(bp.person.firstName, 35), '', '', '', 'XX', digits(bp.npi)) : seg('NM1', '85', '2', clean(bp.name, 60), '', '', '', '', 'XX', digits(bp.npi)));
  s.push(seg('N3', clean(bp.street, 55), clean(bp.unit, 55)));
  s.push(seg('N4', clean(bp.city, 30), clean(bp.state, 2), zip(bp.zip)));
  s.push(seg('REF', 'EI', digits(bp.taxId)));
  if (bp.payTo?.street && (clean(bp.payTo.street) !== clean(bp.street) || zip(bp.payTo.zip) !== zip(bp.zip))) {
    s.push(seg('NM1', '87', bp.person ? '1' : '2'));
    s.push(seg('N3', clean(bp.payTo.street, 55), clean(bp.payTo.unit, 55)));
    s.push(seg('N4', clean(bp.payTo.city, 30), clean(bp.payTo.state, 2), zip(bp.payTo.zip)));
  }
  // 2000B subscriber (the member is always the subscriber for Medi-Cal and Medicare)
  s.push(seg('HL', '2', '1', '22', '0'));
  s.push(seg('SBR', doc.payer.responsibility, '18', clean(sub.groupNumber, 50), '', '', '', '', '', clean(doc.payer.filingIndicator, 2)));
  s.push(seg('NM1', 'IL', '1', clean(sub.lastName, 60), clean(sub.firstName, 35), clean(sub.middleName, 25), '', '', 'MI', clean(sub.memberId, 80)));
  s.push(seg('N3', clean(sub.street, 55), clean(sub.unit, 55)));
  s.push(seg('N4', clean(sub.city, 30), clean(sub.state, 2), zip(sub.zip)));
  s.push(seg('DMG', 'D8', sub.dob ? ymd(sub.dob) : '', sub.sex));
  s.push(seg('NM1', 'PR', '2', clean(doc.payer.name, 60), '', '', '', '', 'PI', clean(doc.payer.payerId, 80)));
  if (bp.payerProviderNumber) s.push(seg('REF', bp.payerNumberType ?? 'G2', clean(bp.payerProviderNumber, 50)));
  return s;
}

/** Loop 2410: the drug by its NDC, then how much was given. */
export const drugSegments = (line: ClaimLineDoc): string[] => (line.drug ? [seg('LIN', '', 'N4', clean(line.drug.ndc, 11)), seg('CTP', '', '', '', amount(line.drug.quantity), line.drug.unit)] : []);

/** The segments of one professional claim's transaction set, from ST to SE. */
export function claimSegments(doc: ClaimDoc, options: InterchangeOptions, setControl: string): string[] {
  const s = headSegments(doc, options, setControl, VERSION_837P);
  // 2300 claim
  const x = doc.extra;
  const cause = x?.accident ? composite({ auto: 'AA', employment: 'EM', other: 'OA' }[x.accident.type], ...(x.accident.type === 'auto' && x.accident.state ? ['', '', clean(x.accident.state, 2)] : [])) : '';
  s.push(seg('CLM', clean(doc.claimNumber, 38), amount(doc.totalCharge), '', '', composite(clean(doc.placeOfService, 2), 'B', doc.frequency), 'Y', doc.assignment ?? 'A', 'Y', 'Y', '', cause, clean(x?.specialProgram, 3), '', '', '', '', '', '', '', clean(doc.delayReason, 2)));
  const day = (code: string, value: string | null | undefined) => { if (value) s.push(seg('DTP', code, 'D8', ymd(value))); };
  day('431', x?.onsetDate); day('454', x?.initialTreatmentDate); day('439', x?.accident?.date);
  if (x?.unableFrom && x.unableTo) s.push(seg('DTP', '314', 'RD8', `${ymd(x.unableFrom)}-${ymd(x.unableTo)}`)); else { day('360', x?.unableFrom); day('361', x?.unableTo); }
  day('435', x?.admittedOn); day('096', x?.dischargedOn); s.push(...attachmentSegments(doc));
  if (x?.referralNumber) s.push(seg('REF', '9F', clean(x.referralNumber, 50)));
  if (doc.authorizationNumber) s.push(seg('REF', 'G1', clean(doc.authorizationNumber, 50)));
  if (doc.frequency !== '1' && doc.originalPayerClaimNumber) s.push(seg('REF', 'F8', clean(doc.originalPayerClaimNumber, 50)));
  if (cliaOf(doc)) s.push(seg('REF', 'X4', clean(cliaOf(doc), 50)));
  if (doc.note) s.push(seg('NTE', 'ADD', clean(doc.note, 80)));
  if (x?.epsdt) s.push(x.epsdtReferral && x.epsdtReferral !== 'NU' ? seg('CRC', 'ZZ', 'Y', x.epsdtReferral) : seg('CRC', 'ZZ', 'N', 'NU'));
  s.push(seg('HI', ...doc.diagnoses.slice(0, 12).map((code, i) => composite(i === 0 ? 'ABK' : 'ABF', noDot(code)))));
  if (doc.referring?.npi) s.push(...referringSegments(doc.referring));
  if (doc.rendering?.npi) s.push(...renderingSegments(doc.rendering));
  if (doc.supervising?.npi) s.push(...supervisingSegments(doc.supervising));
  const lineLevelCob = doc.lines.some((l) => l.adjudication?.length);
  for (const other of doc.otherPayers ?? []) {
    s.push(seg('SBR', other.responsibility, '18', clean(other.groupNumber, 50), '', '', '', '', '', clean(other.filingIndicator, 2)));
    s.push(...casSegments(other.adjustments));
    s.push(seg('AMT', 'D', amount(other.paidAmount)));
    s.push(seg('OI', '', '', 'Y', '', '', 'Y'));
    s.push(seg('NM1', 'IL', '1', clean(other.subscriberLastName, 60), clean(other.subscriberFirstName, 35), '', '', '', 'MI', clean(other.memberId, 80)));
    s.push(seg('NM1', 'PR', '2', clean(other.name, 60), '', '', '', '', 'PI', clean(other.payerId, 80)));
    if (!lineLevelCob && other.paidDate) s.push(seg('DTP', '573', 'D8', ymd(other.paidDate)));
  }
  // 2400 service lines
  doc.lines.forEach((line, i) => {
    s.push(seg('LX', i + 1));
    const pos = line.placeOfService && line.placeOfService !== doc.placeOfService ? clean(line.placeOfService, 2) : '';
    s.push(seg('SV1', composite('HC', clean(line.code, 5), ...line.modifiers.slice(0, 4).map((m) => clean(m, 2))), amount(line.charge), 'UN', amount(line.units), pos, '', composite(...line.pointers.slice(0, 4).map(String)), ...(x?.epsdt ? ['', '', '', 'Y'] : [])));
    s.push(line.serviceDateTo && line.serviceDateTo !== line.serviceDate ? seg('DTP', '472', 'RD8', `${ymd(line.serviceDate)}-${ymd(line.serviceDateTo)}`) : seg('DTP', '472', 'D8', ymd(line.serviceDate)));
    if (line.authorizationNumber && line.authorizationNumber !== doc.authorizationNumber) s.push(seg('REF', 'G1', clean(line.authorizationNumber, 50)));
    s.push(seg('REF', '6R', clean(line.controlNumber, 50)));
    if (line.note) s.push(seg('NTE', 'ADD', clean(line.note, 80)));
    const bought = x?.outsideLab?.npi && isLabCode(line.code) ? x.outsideLab : null; if (bought) s.push(seg('PS1', digits(bought.npi), amount(bought.amount)));
    s.push(...drugSegments(line));
    if (line.rendering?.npi && !doc.rendering?.npi) s.push(...renderingSegments(line.rendering));
    if (bought) s.push(seg('NM1', 'QB', '2', '', '', '', '', '', 'XX', digits(bought.npi)));
    if (line.supervising?.npi && !doc.supervising?.npi) s.push(...supervisingSegments(line.supervising));
    if (line.referring?.npi && !doc.referring?.npi) s.push(...referringSegments(line.referring));
    for (const adj of line.adjudication ?? []) {
      s.push(seg('SVD', clean(adj.payerId, 80), amount(adj.paid), composite('HC', clean(line.code, 5), ...line.modifiers.slice(0, 4).map((m) => clean(m, 2))), '', amount(adj.units ?? line.units)));
      s.push(...casSegments(adj.adjustments));
      if (adj.paidDate) s.push(seg('DTP', '573', 'D8', ymd(adj.paidDate)));
    }
  });
  s.push(seg('SE', s.length + 1, setControl));
  return s;
}

/** Builds one interchange holding the given professional claims. */
export const build837P = (docs: ClaimDoc[], options: InterchangeOptions): Built837 => buildInterchange(docs, options, VERSION_837P, claimSegments);

export function buildInterchange(docs: ClaimDoc[], options: InterchangeOptions, version: string, segmentsOf: (doc: ClaimDoc, options: InterchangeOptions, setControl: string) => string[]): Built837 {
  if (!docs.length) throw new Error('No claims to put in the file.');
  const isaControl = controlNumber(options.interchangeControl, 9);
  const gsControl = String(options.groupControl);
  const out: string[] = [];
  out.push([
    'ISA', '00', pad('', 10), '00', pad('', 10), pad(options.senderQualifier ?? 'ZZ', 2), pad(clean(options.senderId, 15), 15), pad(options.receiverQualifier ?? 'ZZ', 2), pad(clean(options.receiverId, 15), 15),
    ymd(options.date).slice(2), options.time, '^', '00501', isaControl, '0', options.usage, ':',
  ].join('*'));
  out.push(seg('GS', 'HC', clean(options.applicationSender ?? options.senderId, 15), clean(options.applicationReceiver ?? options.receiverId, 15), ymd(options.date), options.time, gsControl, 'X', version));
  const sets: Built837['sets'] = [];
  docs.forEach((doc, i) => {
    const setControl = controlNumber(options.firstSetControl + i, 9).replace(/^0+(?=\d{4})/, '');
    const segments = segmentsOf(placed(doc, options.taxonomy), options, setControl);
    out.push(...segments);
    sets.push({ claimNumber: doc.claimNumber, setControl, segmentCount: segments.length });
  });
  out.push(seg('GE', docs.length, gsControl));
  out.push(seg('IEA', 1, isaControl));
  return { text: separated(out.map((line) => `${line}~`).join('\n'), options.delimiters), interchangeControl: isaControl, groupControl: gsControl, sets };
}

// ---------- Checking a file before it is stored or sent ----------

export interface Validation837 { ok: boolean; errors: string[]; claims: Array<{ claimNumber: string; setControl: string; total: number; lines: number; firstSegment: number; lastSegment: number }> }

/**
 * What both kinds of claim file must have: a whole envelope with matching control numbers and counts, and in every
 * transaction the submitter, receiver, billing provider, subscriber and payer. Returns the claims to check further.
 */
export function checkEnvelope(parsed: ParsedInterchange, text: string, version: string, errors: string[]): Array<{ ids: Segment[]; label: string; control: string }> {
  const { segments, sets, delimiters } = parsed;
  const out: Array<{ ids: Segment[]; label: string; control: string }> = [];
  const first = text.replace(/^\uFEFF/, '').trimStart();
  const isa = segments[0];
  if (!isa || isa.id !== 'ISA') errors.push('The file must start with an ISA segment.');
  else {
    if (isa.el.length !== 17) errors.push(`ISA must have 16 elements; found ${isa.el.length - 1}.`);
    if (first.indexOf(delimiters.segment) !== 105) errors.push('ISA must be exactly 106 characters long.');
    if (!/^\d{9}$/.test(isa.el[13] ?? '')) errors.push('ISA13 (interchange control number) must be 9 digits.');
    if (!['T', 'P'].includes(isa.el[15] ?? '')) errors.push('ISA15 must be T (test) or P (production).');
    if (isa.el[12] !== '00501') errors.push('ISA12 must be 00501.');
  }
  const iea = segments[segments.length - 1];
  if (!iea || iea.id !== 'IEA') errors.push('The file must end with an IEA segment.');
  else {
    if (iea.el[2] !== isa?.el[13]) errors.push('IEA02 does not match ISA13.');
    if (num(iea.el[1]) !== parsed.gs.length) errors.push('IEA01 does not match the number of functional groups.');
  }
  const gs = segments.find((x) => x.id === 'GS');
  const ge = segments.find((x) => x.id === 'GE');
  if (!gs) errors.push('GS segment is missing.');
  if (!ge) errors.push('GE segment is missing.');
  if (gs && ge) {
    if (gs.el[1] !== 'HC') errors.push('GS01 must be HC for claims.');
    if (gs.el[8] !== version) errors.push(`GS08 must be ${version}.`);
    if (gs.el[6] !== ge.el[2]) errors.push('GE02 does not match GS06.');
    if (num(ge.el[1]) !== sets.length) errors.push(`GE01 says ${ge.el[1]} transaction sets; the file has ${sets.length}.`);
  }
  const controls = new Set<string>();
  for (const set of sets) {
    const st = set.segments[0]!;
    const se = set.segments[set.segments.length - 1]!;
    const label = `Transaction ${set.control}`;
    if (st.el[1] !== '837' || st.el[3] !== version) errors.push(`${label}: ST must be 837 with version ${version}.`);
    if (controls.has(set.control)) errors.push(`${label}: control number is used twice.`);
    controls.add(set.control);
    if (se.id !== 'SE') { errors.push(`${label}: SE segment is missing.`); continue; }
    if (se.el[2] !== set.control) errors.push(`${label}: SE02 does not match ST02.`);
    if (num(se.el[1]) !== set.segments.length) errors.push(`${label}: SE01 says ${se.el[1]} segments; counted ${set.segments.length}.`);
    const ids = set.segments;
    const has = (test: (x: Segment) => boolean) => ids.some(test);
    const need = (ok: boolean, what: string) => { if (!ok) errors.push(`${label}: ${what} is missing.`); };
    need(ids[1]?.id === 'BHT' && ids[1].el[1] === '0019', 'BHT (start of the claim transaction)');
    need(has((x) => x.id === 'NM1' && x.el[1] === '41'), 'Loop 1000A submitter (NM1*41)');
    need(has((x) => x.id === 'PER' && x.el[1] === 'IC' && Boolean(x.el[4])), 'Submitter contact (PER*IC with a phone number or email)');
    need(has((x) => x.id === 'NM1' && x.el[1] === '40'), 'Loop 1000B receiver (NM1*40)');
    need(has((x) => x.id === 'HL' && x.el[3] === '20'), 'Loop 2000A billing provider level (HL with 20)');
    const billing = ids.find((x) => x.id === 'NM1' && x.el[1] === '85');
    need(Boolean(billing), 'Loop 2010AA billing provider (NM1*85)');
    if (billing && (billing.el[8] !== 'XX' || !/^\d{10}$/.test(billing.el[9] ?? ''))) errors.push(`${label}: the billing provider needs a 10-digit NPI.`);
    need(has((x) => x.id === 'REF' && x.el[1] === 'EI' && /^\d{9}$/.test(x.el[2] ?? '')), 'Billing provider tax ID (REF*EI, 9 digits)');
    need(has((x) => x.id === 'HL' && x.el[3] === '22'), 'Loop 2000B subscriber level (HL with 22)');
    need(has((x) => x.id === 'SBR' && ['P', 'S', 'T'].includes(x.el[1] ?? '')), 'SBR (who pays first)');
    const il = ids.find((x) => x.id === 'NM1' && x.el[1] === 'IL');
    need(Boolean(il), 'Loop 2010BA subscriber (NM1*IL)');
    if (il && (!il.el[3] || !il.el[9])) errors.push(`${label}: the subscriber needs a last name and a member ID.`);
    need(has((x) => x.id === 'DMG' && /^\d{8}$/.test(x.el[2] ?? '')), 'Subscriber date of birth (DMG)');
    const pr = ids.find((x) => x.id === 'NM1' && x.el[1] === 'PR');
    need(Boolean(pr), 'Loop 2010BB payer (NM1*PR)');
    if (pr && !pr.el[9]) errors.push(`${label}: the payer needs a payer ID.`);
    // Billing provider and subscriber addresses: an N3 and N4 must follow each name.
    for (const code of ['85', 'IL']) {
      const at = ids.findIndex((x) => x.id === 'NM1' && x.el[1] === code);
      if (at >= 0 && (ids[at + 1]?.id !== 'N3' || !ids[at + 1]?.el[1] || ids[at + 2]?.id !== 'N4' || !ids[at + 2]?.el[1])) errors.push(`${label}: ${code === '85' ? 'the billing provider' : 'the subscriber'} needs a street address and city.`);
    }
    const clms = ids.filter((x) => x.id === 'CLM');
    if (clms.length !== 1) { errors.push(`${label}: expected one claim (CLM), found ${clms.length}.`); continue; }
    out.push({ ids, label, control: set.control });
  }
  return out;
}

/** Structure check of an 837P: envelope, control numbers, counts, required loops and balanced totals. */
export function validate837P(text: string): Validation837 {
  const errors: string[] = [];
  const claims: Validation837['claims'] = [];
  let parsed;
  try { parsed = parseX12(text); } catch (error) { return { ok: false, errors: [(error as Error).message], claims }; }
  const { delimiters } = parsed;
  for (const { ids, label, control } of checkEnvelope(parsed, text, VERSION_837P, errors)) {
    const clm = ids.find((x) => x.id === 'CLM')!;
    const clm05 = comp(clm.el[5], delimiters);
    if (!clm.el[1]) errors.push(`${label}: CLM01 (claim number) is empty.`);
    if (!clm05[0] || clm05[1] !== 'B' || !['1', '7', '8'].includes(clm05[2] ?? '')) errors.push(`${label}: CLM05 must hold the place of service, B and a claim frequency of 1, 7 or 8.`);
    const after = ids.slice(ids.indexOf(clm));
    if (['7', '8'].includes(clm05[2] ?? '') && !after.some((x) => x.id === 'REF' && x.el[1] === 'F8' && x.el[2])) errors.push(`${label}: a replacement or void needs the payer’s original claim number (REF*F8).`);
    const hi = after.find((x) => x.id === 'HI');
    if (!hi || comp(hi.el[1], delimiters)[0] !== 'ABK' || !comp(hi.el[1], delimiters)[1]) errors.push(`${label}: HI with a principal diagnosis (ABK) is missing.`);
    const diagnosisCount = hi ? hi.el.length - 1 : 0;
    if (hi && hi.el.slice(1).some((e) => e.includes('.'))) errors.push(`${label}: diagnosis codes must not contain a decimal point.`);
    const lx = after.filter((x) => x.id === 'LX');
    if (!lx.length) errors.push(`${label}: at least one service line (LX) is needed.`);
    if (lx.length > 50) errors.push(`${label}: a professional claim holds at most 50 service lines; this one has ${lx.length}.`);
    let total = 0;
    lx.forEach((l, i) => {
      if (num(l.el[1]) !== i + 1) errors.push(`${label}: service lines must be numbered 1, 2, 3 in order.`);
      const at = ids.indexOf(l);
      const sv1 = ids[at + 1];
      if (!sv1 || sv1.id !== 'SV1') { errors.push(`${label} line ${i + 1}: SV1 must follow LX.`); return; }
      const proc = comp(sv1.el[1], delimiters);
      if (proc[0] !== 'HC' || !/^[A-Z0-9]{5}$/.test(proc[1] ?? '')) errors.push(`${label} line ${i + 1}: SV101 must be HC and a 5-character procedure code.`);
      if (proc.slice(2).some((m) => !/^[A-Z0-9]{2}$/.test(m))) errors.push(`${label} line ${i + 1}: each modifier must be 2 characters.`);
      if (sv1.el[3] !== 'UN' && sv1.el[3] !== 'MJ') errors.push(`${label} line ${i + 1}: SV103 must be UN (units) or MJ (minutes).`);
      if (!(num(sv1.el[4]) > 0)) errors.push(`${label} line ${i + 1}: units must be more than zero.`);
      const pointers = comp(sv1.el[7], delimiters).filter(Boolean);
      if (!pointers.length || pointers.some((p) => num(p) < 1 || num(p) > diagnosisCount)) errors.push(`${label} line ${i + 1}: each line must point to a diagnosis on the claim.`);
      const next = lx[i + 1] ? ids.indexOf(lx[i + 1]!) : ids.length - 1;
      const body = ids.slice(at + 2, next);
      if (!body.some((x) => x.id === 'DTP' && x.el[1] === '472' && x.el[3])) errors.push(`${label} line ${i + 1}: the date of service (DTP*472) is missing.`);
      total += num(sv1.el[2]);
    });
    if (Math.abs(total - num(clm.el[2])) > 0.005) errors.push(`${label}: the claim total (${clm.el[2]}) does not equal the sum of its lines (${amount(total)}).`);
    claims.push({ claimNumber: clm.el[1] ?? '', setControl: control, total: num(clm.el[2]), lines: lx.length, firstSegment: ids[0]!.index, lastSegment: ids[ids.length - 1]!.index });
  }
  return { ok: errors.length === 0, errors, claims };
}
