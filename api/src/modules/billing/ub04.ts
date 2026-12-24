// The UB-04 (CMS-1450) drawn from the one claim model, so it can never disagree with the 837I: every form locator by
// number, and where each value sits on the paper form. The form is laid out for a fixed pitch: 10 characters to the inch
// across and 6 lines to the inch down. Positions are the usual ones for that pitch; each agency corrects the offset for
// its own printer on the print page.
import type { FormBox } from './forms.js';
import type { ClaimDoc, RenderingProvider } from './edi837.js';
import { isAccommodation, typeOfBill } from './facility.js';

const LINES_PER_PAGE = 22;
const mdy = (d: string | null | undefined) => (d ? `${d.slice(5, 7)}${d.slice(8, 10)}${d.slice(2, 4)}` : '');
const mdcy = (d: string | null | undefined) => (d ? `${d.slice(5, 7)}${d.slice(8, 10)}${d.slice(0, 4)}` : '');
const noDot = (c: string | null | undefined) => (c ?? '').replace(/\./g, '');
const up = (v: unknown) => String(v ?? '').toUpperCase();
const digits = (v: unknown) => String(v ?? '').replace(/\D/g, '');
const money = (v: number) => v.toFixed(2);
/** Dollars and cents with no point, as the form's ruled money columns take them. */
const cents = (v: number) => `${Math.trunc(v)} ${String(Math.round((v % 1) * 100)).padStart(2, '0')}`;

export interface PrintCell { row: number; col: number; text: string; right?: boolean }
export interface Ub04Line { line: number; '42_revenue_code': string; '43_description': string; '44_hcpcs': string; '45_service_date': string; '46_units': string; '47_total_charges': string; '48_non_covered': string }
export interface Ub04 { form: 'UB-04 (CMS-1450)'; boxes: FormBox[]; lines: Ub04Line[]; pages: number; sheets: PrintCell[][] }

const nameOf = (p: RenderingProvider | null | undefined) => (p ? [p.lastName, p.firstName].filter(Boolean).join(', ') : '');

export function ub04(doc: ClaimDoc): Ub04 {
  const f = doc.facility;
  if (!f) throw new Error(`Claim ${doc.claimNumber} has no facility details.`);
  const bp = doc.billingProvider; const s = doc.subscriber;
  const bill = typeOfBill(doc);
  const street = [s.street, s.unit].filter(Boolean).join(' ');
  const bpStreet = [bp.street, bp.unit].filter(Boolean).join(' ');
  const cityLine = (a: { city?: string | null; state?: string | null; zip?: string | null }) => [a.city, a.state, a.zip].filter(Boolean).join(' ');
  const patient = [s.lastName, s.firstName, s.middleName?.slice(0, 1)].filter(Boolean).join(', ');
  const poa = (code: string) => f.presentOnAdmission[noDot(code)] ?? '';
  const occurrences = [...f.occurrences].sort((a, b) => a.code.localeCompare(b.code));
  const spans = [...f.occurrenceSpans].sort((a, b) => a.code.localeCompare(b.code));
  const conditions = [...f.conditionCodes].sort();
  const values = [...f.values].sort((a, b) => a.code.localeCompare(b.code));
  // What the payer wants in a box stands before its usual value (claim-identity.ts).
  const setTo = (box: string, usual: string) => { const o = doc.boxes?.find((x) => x.box === box); return o ? o.value ?? '' : usual; }; const otherId = setTo('57', bp.payerProviderNumber ?? ''); const remarks = setTo('80', doc.note ?? '');
  // Payers in the order they pay: one that paid before this one comes first.
  const others = (doc.otherPayers ?? []).filter((p) => p.responsibility < doc.payer.responsibility || doc.payer.responsibility !== 'P');
  const payers = [
    ...others.map((p) => ({ name: p.name, id: p.payerId, paid: p.paidAmount as number | null, insured: [p.subscriberLastName, p.subscriberFirstName].filter(Boolean).join(', '), memberId: p.memberId, group: p.groupNumber ?? '', auth: '', dcn: '' })),
    { name: doc.payer.name, id: doc.payer.payerId, paid: null, insured: patient, memberId: s.memberId, group: s.groupNumber ?? '', auth: setTo('63', doc.authorizationNumber ?? ''), dcn: doc.frequency === '1' ? '' : doc.originalPayerClaimNumber ?? '' },
  ].slice(0, 3);
  const prior = others.reduce((sum, p) => sum + p.paidAmount, 0);
  const nonCovered = doc.lines.reduce((sum, l) => sum + (l.nonCovered ?? 0), 0);
  const lines: Ub04Line[] = doc.lines.map((l, i) => ({
    line: i + 1, '42_revenue_code': l.revenueCode ?? '', '43_description': up(l.revenueName ?? l.description ?? '').slice(0, 24),
    '44_hcpcs': isAccommodation(l.revenueCode) && !l.code && l.units ? money(l.charge / l.units) : [l.code, ...l.modifiers].join(' ').trim(),
    '45_service_date': mdy(l.serviceDate), '46_units': String(l.units), '47_total_charges': money(l.charge), '48_non_covered': l.nonCovered ? money(l.nonCovered) : '',
  }));
  const pages = Math.max(1, Math.ceil(lines.length / LINES_PER_PAGE));
  const b = (box: string, label: string, value: string | null | undefined, note?: string): FormBox => ({ box, label, value: value ? value : null, ...(note ? { note } : {}) });
  const payerRows = (box: string, label: string, get: (p: (typeof payers)[number]) => string) => payers.map((p, i) => b(`${box}${'ABC'[i]}`, label, get(p)));
  const provider = (box: string, label: string, p: RenderingProvider | null) => b(box, label, p ? `${nameOf(p)}, NPI ${p.npi}` : null);
  const boxes: FormBox[] = [
    b('1', 'Provider name, address and phone', [bp.name, bpStreet, cityLine(bp), digits(bp.phone).slice(-10)].filter(Boolean).join(', ')),
    b('2', 'Pay-to address', bp.payTo ? [[bp.payTo.street, bp.payTo.unit].filter(Boolean).join(' '), cityLine(bp.payTo)].filter(Boolean).join(', ') : null),
    b('3a', 'Patient control number', doc.claimNumber), b('3b', 'Medical record number', f.medicalRecordNumber),
    b('4', 'Type of bill', bill), b('5', 'Federal tax number', bp.taxId), b('6', 'Statement covers period', `${mdy(f.statementFrom)} ${mdy(f.statementTo)}`.trim()),
    b('8a', 'Patient identifier', s.memberId), b('8b', 'Patient name', patient), b('9', 'Patient address', [street, cityLine(s)].filter(Boolean).join(', ')),
    b('10', 'Birth date', mdcy(s.dob)), b('11', 'Sex', s.sex), b('12', 'Admission or start of care date', mdy(f.admissionDate)), b('13', 'Admission hour', f.admissionHour),
    b('14', 'Admission type', f.admissionType), b('15', 'Point of origin', f.pointOfOrigin), b('16', 'Discharge hour', f.dischargeHour), b('17', 'Patient discharge status', f.dischargeStatus),
    b('18–28', 'Condition codes', conditions.join(' ')), b('29', 'Accident state', f.accidentState),
    b('31–34', 'Occurrence codes and dates', occurrences.map((o) => `${o.code} ${mdy(o.date)}`).join(', ')), b('35–36', 'Occurrence span codes and periods', spans.map((o) => `${o.code} ${mdy(o.from)}–${mdy(o.to)}`).join(', ')),
    b('37a', 'Delay reason code', doc.delayReason), b('38', 'Responsible party', doc.payer.name), b('39–41', 'Value codes and amounts', values.map((v) => `${v.code} ${money(v.amount)}`).join(', ')),
    b('42–48', 'Service lines', `${doc.lines.length} ${doc.lines.length === 1 ? 'line' : 'lines'} (see lines)`), b('47', 'Total charges (revenue code 0001)', money(doc.totalCharge)), b('48', 'Total non-covered charges', nonCovered ? money(nonCovered) : null),
    ...payerRows('50', 'Payer name', (p) => p.name), ...payerRows('51', 'Health plan ID', (p) => p.id), b('52', 'Release of information', 'Y'), b('53', 'Assignment of benefits', 'Y'),
    ...payerRows('54', 'Prior payments', (p) => (p.paid === null ? '' : money(p.paid))), b('55', 'Estimated amount due', prior ? money(Math.max(0, doc.totalCharge - prior)) : null), b('56', 'Billing provider NPI', bp.npi), b('57', 'Other billing provider ID', otherId),
    ...payerRows('58', 'Insured’s name', (p) => p.insured), b('59', 'Patient’s relationship to insured', '18'), ...payerRows('60', 'Insured’s ID', (p) => p.memberId), ...payerRows('62', 'Insurance group number', (p) => p.group),
    ...payerRows('63', 'Authorization number', (p) => p.auth), ...payerRows('64', 'Document control number', (p) => p.dcn),
    b('66', 'Diagnosis version', '0'), b('67', 'Principal diagnosis', doc.diagnoses[0] ? `${noDot(doc.diagnoses[0])} ${poa(doc.diagnoses[0])}`.trim() : null),
    b('67A–Q', 'Other diagnoses', doc.diagnoses.slice(1).map((d) => `${noDot(d)} ${poa(d)}`.trim()).join(', ')), b('69', 'Admitting diagnosis', noDot(f.admittingDiagnosis)),
    b('70a–c', 'Patient’s reason for visit', f.visitReasons.map(noDot).join(', ')), b('71', 'PPS code', f.drg), b('72a–c', 'External cause of injury', f.externalCauses.map((c) => `${noDot(c)} ${poa(c)}`.trim()).join(', ')),
    b('74', 'Principal procedure and date', f.principalProcedure ? `${noDot(f.principalProcedure.code)} ${mdy(f.principalProcedure.date)}` : null), b('74a–e', 'Other procedures and dates', f.otherProcedures.map((p) => `${noDot(p.code)} ${mdy(p.date)}`).join(', ')),
    provider('76', 'Attending provider', f.attending), provider('77', 'Operating provider', f.operating), provider('78', 'Other operating provider', f.otherOperating), provider('79', 'Referring provider', f.referring),
    b('80', 'Remarks', remarks), b('81CC', 'Billing provider taxonomy', bp.taxonomy ? `B3 ${bp.taxonomy}` : null),
  ];

  const sheets = Array.from({ length: pages }, (_, page) => {
    const out: PrintCell[] = [];
    const put = (row: number, col: number, text: string | null | undefined, max = 40, right = false) => { if (text) out.push({ row, col, text: up(text).slice(0, max), ...(right ? { right: true } : {}) }); };
    put(1, 1, bp.name, 25); put(2, 1, bpStreet, 25); put(3, 1, cityLine({ ...bp, zip: digits(bp.zip) }), 25); put(4, 1, digits(bp.phone).slice(-10), 25);
    if (bp.payTo) { put(1, 27, bp.name, 25); put(2, 27, [bp.payTo.street, bp.payTo.unit].filter(Boolean).join(' '), 25); put(3, 27, cityLine({ ...bp.payTo, zip: digits(bp.payTo.zip) }), 25); }
    put(1, 56, doc.claimNumber, 24); put(2, 56, f.medicalRecordNumber, 24); put(2, 77, bill, 4);
    put(4, 52, digits(bp.taxId), 10); put(4, 63, mdy(f.statementFrom), 6); put(4, 70, mdy(f.statementTo), 6);
    put(5, 12, s.memberId, 19); put(6, 2, patient, 29); put(5, 42, street, 40); put(6, 32, s.city, 30); put(6, 63, s.state, 2); put(6, 66, digits(s.zip), 9);
    put(8, 1, mdcy(s.dob), 8); put(8, 10, s.sex, 1); put(8, 12, mdy(f.admissionDate), 6); put(8, 19, f.admissionHour, 2); put(8, 22, f.admissionType, 1); put(8, 25, f.pointOfOrigin, 1); put(8, 27, f.dischargeHour, 2); put(8, 30, f.dischargeStatus, 2);
    conditions.slice(0, 11).forEach((c, i) => put(8, 33 + i * 3, c, 2)); put(8, 66, f.accidentState, 2);
    occurrences.slice(0, 8).forEach((o, i) => { const col = 1 + (i % 4) * 10; const row = 10 + Math.floor(i / 4); put(row, col, o.code, 2); put(row, col + 3, mdy(o.date), 6); });
    spans.slice(0, 4).forEach((o, i) => { const col = 41 + (i % 2) * 17; const row = 10 + Math.floor(i / 2); put(row, col, o.code, 2); put(row, col + 3, mdy(o.from), 6); put(row, col + 10, mdy(o.to), 6); });
    put(10, 75, doc.delayReason, 2);
    put(13, 1, doc.payer.name, 40); put(14, 1, doc.payer.address, 40);
    values.slice(0, 12).forEach((v, i) => { const col = 44 + (i % 3) * 13; const row = 14 + Math.floor(i / 3); put(row, col, v.code, 2); put(row, col + 12, cents(v.amount), 9, true); });
    lines.slice(page * LINES_PER_PAGE, (page + 1) * LINES_PER_PAGE).forEach((l, i) => {
      const row = 19 + i;
      put(row, 1, l['42_revenue_code'], 4); put(row, 6, l['43_description'], 24); put(row, 31, l['44_hcpcs'], 14); put(row, 46, l['45_service_date'], 6); put(row, 60, l['46_units'], 7, true);
      put(row, 71, cents(Number(l['47_total_charges'])), 10, true); if (l['48_non_covered']) put(row, 81, cents(Number(l['48_non_covered'])), 9, true);
    });
    put(41, 11, String(page + 1), 3); put(41, 17, String(pages), 3); put(41, 46, mdy(doc.serviceTo), 6);
    if (page === pages - 1) { put(41, 1, '0001', 4); put(41, 71, cents(doc.totalCharge), 10, true); if (nonCovered) put(41, 81, cents(nonCovered), 9, true); }
    put(42, 69, bp.npi, 10); put(42 + payers.length, 69, otherId, 15);
    payers.forEach((p, i) => {
      put(43 + i, 1, p.name, 22); put(43 + i, 24, p.id, 14); put(43 + i, 40, 'Y', 1); put(43 + i, 43, 'Y', 1); if (p.paid !== null) put(43 + i, 55, cents(p.paid), 10, true);
      if (prior && i === payers.length - 1) put(43 + i, 66, cents(Math.max(0, doc.totalCharge - prior)), 10, true);
      put(47 + i, 1, p.insured, 25); put(47 + i, 27, '18', 2); put(47 + i, 30, p.memberId, 19); put(47 + i, 65, p.group, 17);
      put(51 + i, 1, p.auth, 30); put(51 + i, 32, p.dcn, 26);
    });
    put(54, 1, '0', 1);
    doc.diagnoses.slice(0, 18).forEach((d, i) => { const row = 54 + Math.floor(i / 9); const col = 3 + (i % 9) * 8; put(row, col, noDot(d), 7); put(row, col + 7, poa(d), 1); });
    put(56, 5, noDot(f.admittingDiagnosis), 7); f.visitReasons.slice(0, 3).forEach((c, i) => put(56, 19 + i * 8, noDot(c), 7)); put(56, 46, f.drg, 4);
    f.externalCauses.slice(0, 3).forEach((c, i) => { put(56, 53 + i * 8, noDot(c), 7); put(56, 60 + i * 8, poa(c), 1); });
    [f.principalProcedure, ...f.otherProcedures].slice(0, 6).forEach((p, i) => { if (!p) return; const row = 58 + Math.floor(i / 3) * 2; const col = 1 + (i % 3) * 15; put(row, col, noDot(p.code), 7); put(row, col + 8, mdy(p.date), 6); });
    ([[f.attending, 57], [f.operating, 59], [f.otherOperating, 61], [f.referring, 63]] as const).forEach(([p, row]) => { if (!p) return; put(row, 58, p.npi, 10); put(row + 1, 52, p.lastName, 16); put(row + 1, 70, p.firstName, 12); });
    if (f.otherOperating) put(61, 54, 'ZZ', 2); if (f.referring) put(63, 54, 'DN', 2);
    put(61, 8, remarks.slice(0, 19)); put(62, 1, remarks.slice(19, 43)); put(63, 1, remarks.slice(43, 67));
    if (bp.taxonomy) { put(61, 27, 'B3', 2); put(61, 30, bp.taxonomy, 11); }
    return out;
  });
  return { form: 'UB-04 (CMS-1450)', boxes, lines, pages, sheets };
}
