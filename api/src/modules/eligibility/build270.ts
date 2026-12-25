// Builds an eligibility question (X12 270, version 005010X279A1) for one patient.
// Loops: 2000A payer, 2000B provider asking, 2000C subscriber, 2000D dependent (only when the
// patient is not the subscriber).
import { clean, compactDate, defaultDelimiters, el, parseX12, writeEnvelopeEnd, writeEnvelopeStart, X12Writer, type Delimiters } from './x12.js';

export const VERSION_270 = '005010X279A1';

export interface Person270 {
  memberId?: string | null;
  firstName: string;
  lastName: string;
  middleName?: string | null;
  suffix?: string | null;
  /** YYYY-MM-DD */
  dateOfBirth?: string | null;
  /** F, M or U (unknown). Sent only when given. */
  gender?: 'F' | 'M' | 'U' | null;
  groupNumber?: string | null;
  /** Sent only when a payer needs it to find the person and the agency chose to send it. */
  ssn?: string | null;
}

export interface Build270Input {
  sender: { id: string; qualifier?: string };
  receiver: { id: string; qualifier?: string };
  groupSender?: string;
  groupReceiver?: string;
  /** T for test, P for production. */
  usage: 'T' | 'P';
  /** 1 to 999999999; must be new for every interchange sent to a receiver. */
  controlNumber: number;
  at: Date;
  payer: { name: string; id: string; idQualifier?: 'PI' | 'XV' | 'NI' | 'FI' | 'XX' };
  provider: { name: string; npi: string; firstName?: string | null; entityType?: '1' | '2'; taxId?: string | null; /** The number the payer gave the provider. */ payerNumber?: string | null; taxonomy?: string | null };
  subscriber: Person270;
  /** Present when the patient is covered under someone else’s policy. */
  dependent?: (Person270 & { relationship?: '01' | '19' | '34' | null }) | null;
  /** One date (YYYY-MM-DD) or a range. */
  serviceDate: string | { from: string; to: string };
  /** EQ01 service type codes; 30 (health benefit plan coverage) when empty. */
  serviceTypeCodes?: string[];
  /** Our reference for this question; echoed by the payer in BHT03 and TRN. Up to 50 characters. */
  referenceId: string;
  /** Up to 50 characters; defaults to the reference. */
  traceNumber?: string;
  /** 10 characters identifying who created the trace: 1 + EIN, 3 + DUNS, or 9 + an ID we assign. */
  traceOriginator?: string;
  delimiters?: Delimiters;
  lineBreaks?: boolean;
}

export interface Built270 {
  x12: string;
  controlNumber: string;
  groupControlNumber: string;
  transactionControlNumber: string;
  referenceId: string;
  traceNumber: string;
  segmentCount: number;
}

export class Build270Error extends Error {
  constructor(readonly problems: string[]) { super(problems.join(' ')); }
}

const validNpi = (npi: string): boolean => {
  if (!/^\d{10}$/.test(npi)) return false;
  const digits = `80840${npi}`.split('').map(Number);
  let sum = 0;
  for (let i = digits.length - 1, double = false; i >= 0; i -= 1, double = !double) {
    let d = digits[i]!;
    if (double) { d *= 2; if (d > 9) d -= 9; }
    sum += d;
  }
  return sum % 10 === 0;
};
const isDate = (value: unknown): value is string => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
};

/** What the payer's or the agency's setup lacks before anybody can be asked about, whoever the member is, and where it is entered. */
export function setupGaps(input: Pick<Build270Input, 'sender' | 'receiver' | 'payer' | 'provider'>): Array<{ message: string; on: 'payer' | 'agency'; field?: string }> {
  const gaps: Array<{ message: string; on: 'payer' | 'agency'; field?: string }> = [];
  if (!input.sender.id.trim()) gaps.push({ on: 'agency', message: 'The agency’s submitter ID is missing.' });
  if (!input.receiver.id.trim()) gaps.push({ on: 'payer', field: 'edi_receiver_id', message: 'The payer’s receiver ID is missing.' });
  if (!input.payer.id.trim()) gaps.push({ on: 'payer', field: 'eligibility_payer_id', message: 'The payer ID for eligibility is missing on the payer record.' });
  if (!input.payer.name.trim()) gaps.push({ on: 'payer', field: 'name', message: 'The payer name is missing.' });
  if (!input.provider.name.trim()) gaps.push({ on: 'agency', message: 'The billing provider name is missing.' });
  if (!validNpi(input.provider.npi)) gaps.push({ on: 'agency', message: 'The billing provider NPI is missing or not a valid 10-digit NPI.' });
  return gaps;
}

/** Everything that would make a payer reject the question before it looks anyone up. */
export function validate270(input: Build270Input): string[] {
  const problems = setupGaps(input).map((g) => g.message);
  const s = input.subscriber;
  if (!s.lastName?.trim() && !s.memberId?.trim()) problems.push('The member’s last name or member ID is needed.');
  if (!s.memberId?.trim() && !(s.dateOfBirth && s.firstName?.trim() && s.lastName?.trim())) problems.push('Enter the member’s ID with this payer (or their full name and date of birth).');
  if (s.dateOfBirth && !isDate(s.dateOfBirth)) problems.push('The date of birth is not a valid date.');
  if (input.dependent) {
    if (!input.dependent.lastName?.trim() || !input.dependent.firstName?.trim()) problems.push('The patient’s first and last name are needed.');
    if (input.dependent.dateOfBirth && !isDate(input.dependent.dateOfBirth)) problems.push('The patient’s date of birth is not a valid date.');
    if (!s.memberId?.trim()) problems.push('The subscriber’s member ID is needed when the patient is a dependent.');
  }
  const dates = typeof input.serviceDate === 'string' ? [input.serviceDate] : [input.serviceDate.from, input.serviceDate.to];
  if (dates.some((d) => !isDate(d))) problems.push('The date of service is not a valid date.');
  else if (dates.length === 2 && dates[1]! < dates[0]!) problems.push('The date of service range ends before it starts.');
  for (const code of input.serviceTypeCodes ?? []) if (!/^[A-Z0-9]{1,2}$/.test(code)) problems.push(`Service type “${code}” is not a valid code.`);
  if (!(input.controlNumber >= 1 && input.controlNumber <= 999_999_999)) problems.push('The control number must be between 1 and 999999999.');
  if (!input.referenceId.trim()) problems.push('A reference for the request is missing.');
  return problems;
}

export function build270(input: Build270Input): Built270 {
  const problems = validate270(input);
  if (problems.length) throw new Build270Error(problems);

  const d = input.delimiters ?? defaultDelimiters;
  const w = new X12Writer(d);
  const c = (value: unknown, max = 60) => clean(value, d, max);
  const stamp = input.at.toISOString();
  const date8 = stamp.slice(0, 10).replace(/-/g, '');
  const time4 = stamp.slice(11, 16).replace(':', '');
  const referenceId = c(input.referenceId, 50);
  const traceNumber = c(input.traceNumber ?? input.referenceId, 50);
  const originator = c(input.traceOriginator ?? `9${input.provider.npi.slice(0, 9)}`, 10).padEnd(10, '0');
  const stControl = '0001';
  const serviceTypes = input.serviceTypeCodes?.length ? [...new Set(input.serviceTypeCodes)] : ['30'];
  const hasDependent = Boolean(input.dependent);

  writeEnvelopeStart(w, {
    senderId: input.sender.id, senderQualifier: input.sender.qualifier, receiverId: input.receiver.id, receiverQualifier: input.receiver.qualifier,
    groupSender: input.groupSender, groupReceiver: input.groupReceiver, controlNumber: input.controlNumber, usage: input.usage, at: input.at,
    functionalId: 'HS', version: VERSION_270,
  });
  const start = w.count;
  w.add('ST', '270', stControl, VERSION_270);
  w.add('BHT', '0022', '13', referenceId, date8, time4);

  // 2000A: the payer being asked.
  w.add('HL', '1', '', '20', '1');
  w.add('NM1', 'PR', '2', c(input.payer.name), '', '', '', '', input.payer.idQualifier ?? 'PI', c(input.payer.id, 80));

  // 2000B: the provider asking.
  w.add('HL', '2', '1', '21', '1');
  const person = input.provider.entityType === '1';
  w.add('NM1', '1P', person ? '1' : '2', c(input.provider.name), person ? c(input.provider.firstName ?? '', 35) : '', '', '', '', 'XX', input.provider.npi);
  if (input.provider.payerNumber) w.add('REF', 'N5', c(input.provider.payerNumber, 50));
  if (input.provider.taxId && /^\d{9}$/.test(input.provider.taxId)) w.add('REF', 'TJ', input.provider.taxId);
  if (input.provider.taxonomy) w.add('PRV', 'PE', 'PXC', c(input.provider.taxonomy, 10));

  const dateSegment = () => {
    if (typeof input.serviceDate === 'string') w.add('DTP', '291', 'D8', compactDate(input.serviceDate));
    else w.add('DTP', '291', 'RD8', `${compactDate(input.serviceDate.from)}-${compactDate(input.serviceDate.to)}`);
  };
  const questions = () => { for (const code of serviceTypes) w.add('EQ', code); };
  const demographics = (p: Person270) => {
    if (p.dateOfBirth || p.gender) w.add('DMG', p.dateOfBirth ? 'D8' : '', p.dateOfBirth ? compactDate(p.dateOfBirth) : '', p.gender && p.gender !== 'U' ? p.gender : '');
  };

  // 2000C: the subscriber (the person whose name is on the policy).
  const s = input.subscriber;
  w.add('HL', '3', '2', '22', hasDependent ? '1' : '0');
  if (!hasDependent) w.add('TRN', '1', traceNumber, originator);
  w.add('NM1', 'IL', '1', c(s.lastName), c(s.firstName, 35), c(s.middleName ?? '', 25), '', c(s.suffix ?? '', 10), s.memberId ? 'MI' : '', s.memberId ? c(s.memberId, 80).replace(/\s+/g, '') : '');
  if (s.groupNumber) w.add('REF', '6P', c(s.groupNumber, 50));
  if (s.ssn && /^\d{9}$/.test(s.ssn.replace(/\D/g, ''))) w.add('REF', 'SY', s.ssn.replace(/\D/g, ''));
  demographics(s);
  if (!hasDependent) { dateSegment(); questions(); }

  // 2000D: the patient, when covered under the subscriber’s policy.
  if (input.dependent) {
    const p = input.dependent;
    w.add('HL', '4', '3', '23', '0');
    w.add('TRN', '1', traceNumber, originator);
    w.add('NM1', '03', '1', c(p.lastName), c(p.firstName, 35), c(p.middleName ?? '', 25), '', c(p.suffix ?? '', 10));
    demographics(p);
    if (p.relationship) w.add('INS', 'N', p.relationship);
    dateSegment();
    questions();
  }

  w.add('SE', String(w.count - start + 1), stControl);
  writeEnvelopeEnd(w, { controlNumber: input.controlNumber });

  return {
    x12: w.toString(input.lineBreaks), controlNumber: String(input.controlNumber).padStart(9, '0'), groupControlNumber: String(input.controlNumber),
    transactionControlNumber: stControl, referenceId, traceNumber, segmentCount: w.count - start - 2,
  };
}

export interface Parsed270 {
  usage: string; senderId: string; receiverId: string; senderQualifier: string; receiverQualifier: string;
  controlNumber: string; groupControlNumber: string; transactionControlNumber: string; referenceId: string;
  payer: { name: string; id: string; idQualifier: string };
  provider: { name: string; firstName: string; npi: string; entityType: string };
  subscriber: { memberId: string; firstName: string; lastName: string; middleName: string; dateOfBirth: string; gender: string };
  dependent: { firstName: string; lastName: string; dateOfBirth: string; gender: string } | null;
  trace: { number: string; originator: string } | null;
  serviceDate: string;
  serviceDateTo: string;
  serviceTypeCodes: string[];
  delimiters: Delimiters;
}

/** Reads back a 270. The simulator uses it to answer; tests use it to prove what was sent. */
export function parse270(x12: string): Parsed270 {
  const { segments, delimiters } = parseX12(x12);
  const isa = segments.find((s) => s.id === 'ISA');
  const out: Parsed270 = {
    usage: el(isa, 15), senderId: el(isa, 6), receiverId: el(isa, 8), senderQualifier: el(isa, 5), receiverQualifier: el(isa, 7),
    controlNumber: el(isa, 13), groupControlNumber: el(segments.find((s) => s.id === 'GS'), 6), transactionControlNumber: el(segments.find((s) => s.id === 'ST'), 2),
    referenceId: el(segments.find((s) => s.id === 'BHT'), 3),
    payer: { name: '', id: '', idQualifier: '' }, provider: { name: '', firstName: '', npi: '', entityType: '' },
    subscriber: { memberId: '', firstName: '', lastName: '', middleName: '', dateOfBirth: '', gender: '' }, dependent: null, trace: null,
    serviceDate: '', serviceDateTo: '', serviceTypeCodes: [], delimiters,
  };
  let level = '';
  for (const s of segments) {
    if (s.id === 'HL') level = el(s, 3);
    else if (s.id === 'NM1' && level === '20') out.payer = { name: el(s, 3), idQualifier: el(s, 8), id: el(s, 9) };
    else if (s.id === 'NM1' && level === '21') out.provider = { name: el(s, 3), firstName: el(s, 4), entityType: el(s, 2), npi: el(s, 9) };
    else if (s.id === 'NM1' && level === '22') Object.assign(out.subscriber, { lastName: el(s, 3), firstName: el(s, 4), middleName: el(s, 5), memberId: el(s, 9) });
    else if (s.id === 'NM1' && level === '23') out.dependent = { lastName: el(s, 3), firstName: el(s, 4), dateOfBirth: '', gender: '' };
    else if (s.id === 'DMG') {
      const target = level === '23' && out.dependent ? out.dependent : out.subscriber;
      const dob = el(s, 2);
      target.dateOfBirth = dob.length === 8 ? `${dob.slice(0, 4)}-${dob.slice(4, 6)}-${dob.slice(6, 8)}` : '';
      target.gender = el(s, 3);
    } else if (s.id === 'TRN') out.trace = { number: el(s, 2), originator: el(s, 3) };
    else if (s.id === 'DTP' && el(s, 1) === '291') {
      const [from = '', to = ''] = el(s, 3).split('-');
      const iso = (v: string) => (v.length === 8 ? `${v.slice(0, 4)}-${v.slice(4, 6)}-${v.slice(6, 8)}` : '');
      out.serviceDate = iso(from);
      out.serviceDateTo = iso(to || from);
    } else if (s.id === 'EQ') out.serviceTypeCodes.push(...el(s, 1).split(delimiters.repetition).filter(Boolean));
  }
  return out;
}
