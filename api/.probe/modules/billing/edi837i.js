// The institutional claim file (ASC X12N 837, version 005010X223A2), drawn from the same claim model as the 837P.
// Follows the X12 837 Institutional guide as payers' companion guides restate it. What differs from the 837P:
//   CLM05 is the type of bill (facility type, A, frequency)      DTP*434 statement dates, DTP*435 admission, DTP*096 discharge hour
//   CL1 admission type, point of origin and discharge status      HI also carries admitting and reason-for-visit diagnoses,
//   external causes, procedures, occurrence, occurrence span, value and condition codes
//   2310A attending, 2310B operating, 2310C other operating, 2310D rendering, 2310E service facility, 2310F referring
//   2400 lines are SV2, led by the revenue code; the date of service is on every line
import { count } from '../../lib/words.js';
import { isAccommodation, typeOfBill } from './facility.js';
import { buildInterchange, casSegments, drugSegments, checkEnvelope, headSegments, zip } from './edi837.js';
import { amount, clean, comp, composite, digits, num, parseX12, seg, ymd } from './x12.js';
export const VERSION_837I = '005010X223A2';
const noDot = (code) => clean(code).replace(/\./g, '');
const chunk = (list, size) => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, i * size + size));
function person(qualifier, p, taxonomyRole) {
    const out = [seg('NM1', qualifier, '1', clean(p.lastName, 60), clean(p.firstName, 35), '', '', '', 'XX', digits(p.npi))];
    if (taxonomyRole && p.taxonomy)
        out.push(seg('PRV', taxonomyRole, 'PXC', clean(p.taxonomy)));
    return out;
}
export function claimSegmentsI(doc, options, setControl) {
    const f = doc.facility;
    if (!f)
        throw new Error(`Claim ${doc.claimNumber} has no facility details.`);
    const s = headSegments(doc, options, setControl, VERSION_837I);
    const bill = typeOfBill(doc);
    s.push(seg('CLM', clean(doc.claimNumber, 38), amount(doc.totalCharge), '', '', composite(bill.slice(1, 3), 'A', bill.slice(3)), '', 'A', 'Y', 'Y', '', '', '', '', '', '', '', '', '', '', clean(doc.delayReason, 2)));
    if (f.dischargeHour)
        s.push(seg('DTP', '096', 'TM', `${f.dischargeHour}00`));
    s.push(seg('DTP', '434', 'RD8', `${ymd(f.statementFrom)}-${ymd(f.statementTo)}`));
    if (f.admissionDate)
        s.push(f.admissionHour ? seg('DTP', '435', 'DT', `${ymd(f.admissionDate)}${f.admissionHour}00`) : seg('DTP', '435', 'D8', ymd(f.admissionDate)));
    s.push(seg('CL1', clean(f.admissionType, 1), clean(f.pointOfOrigin, 1), clean(f.dischargeStatus, 2)));
    if (doc.authorizationNumber)
        s.push(seg('REF', 'G1', clean(doc.authorizationNumber, 50)));
    if (doc.frequency !== '1' && doc.originalPayerClaimNumber)
        s.push(seg('REF', 'F8', clean(doc.originalPayerClaimNumber, 50)));
    if (f.accidentState)
        s.push(seg('REF', 'LU', clean(f.accidentState, 2)));
    if (f.medicalRecordNumber)
        s.push(seg('REF', 'EA', clean(f.medicalRecordNumber, 50)));
    if (doc.note)
        s.push(seg('NTE', 'ADD', clean(doc.note, 80)));
    // Diagnoses, each with its present-on-admission answer as the ninth part when one is given.
    const poa = (code) => f.presentOnAdmission[noDot(code)] ?? '';
    const dx = (qualifier, code, withPoa = true) => (withPoa && poa(code) ? composite(qualifier, noDot(code), '', '', '', '', '', '', poa(code)) : composite(qualifier, noDot(code)));
    if (doc.diagnoses[0])
        s.push(seg('HI', dx('ABK', doc.diagnoses[0])));
    if (f.admittingDiagnosis)
        s.push(seg('HI', composite('ABJ', noDot(f.admittingDiagnosis))));
    if (f.visitReasons.length)
        s.push(seg('HI', ...f.visitReasons.slice(0, 3).map((c) => composite('APR', noDot(c)))));
    if (f.externalCauses.length)
        s.push(seg('HI', ...f.externalCauses.slice(0, 12).map((c) => dx('ABN', c))));
    if (f.drg)
        s.push(seg('HI', composite('DR', clean(f.drg, 4))));
    for (const part of chunk(doc.diagnoses.slice(1, 25), 12))
        s.push(seg('HI', ...part.map((c) => dx('ABF', c))));
    if (f.principalProcedure)
        s.push(seg('HI', composite('BBR', noDot(f.principalProcedure.code), 'D8', ymd(f.principalProcedure.date))));
    for (const part of chunk(f.otherProcedures.slice(0, 24), 12))
        s.push(seg('HI', ...part.map((p) => composite('BBQ', noDot(p.code), 'D8', ymd(p.date)))));
    for (const part of chunk(f.occurrenceSpans.slice(0, 24), 12))
        s.push(seg('HI', ...part.map((o) => composite('BI', clean(o.code, 2), 'RD8', `${ymd(o.from)}-${ymd(o.to)}`))));
    for (const part of chunk(f.occurrences.slice(0, 24), 12))
        s.push(seg('HI', ...part.map((o) => composite('BH', clean(o.code, 2), 'D8', ymd(o.date)))));
    for (const part of chunk(f.values.slice(0, 24), 12))
        s.push(seg('HI', ...part.map((v) => composite('BE', clean(v.code, 2), '', '', amount(v.amount)))));
    for (const part of chunk(f.conditionCodes.slice(0, 24), 12))
        s.push(seg('HI', ...part.map((c) => composite('BG', clean(c, 2)))));
    if (f.attending)
        s.push(...person('71', f.attending, 'AT'));
    if (f.operating)
        s.push(...person('72', f.operating));
    if (f.otherOperating)
        s.push(...person('ZZ', f.otherOperating));
    const oneRendering = f.reportRendering && doc.rendering?.npi && doc.rendering.npi !== f.attending?.npi ? doc.rendering : null;
    if (oneRendering)
        s.push(...person('82', oneRendering));
    if (f.serviceFacility) {
        const at = f.serviceFacility;
        s.push(at.npi ? seg('NM1', '77', '2', clean(at.name, 60), '', '', '', '', 'XX', digits(at.npi)) : seg('NM1', '77', '2', clean(at.name, 60)));
        s.push(seg('N3', clean(at.street, 55), clean(at.unit, 55)));
        s.push(seg('N4', clean(at.city, 30), clean(at.state, 2), zip(at.zip)));
    }
    if (f.referring && f.referring.npi !== f.attending?.npi)
        s.push(...person('DN', f.referring));
    const lineLevelCob = doc.lines.some((l) => l.adjudication?.length);
    for (const other of doc.otherPayers ?? []) {
        s.push(seg('SBR', other.responsibility, '18', clean(other.groupNumber, 50), '', '', '', '', '', clean(other.filingIndicator, 2)));
        s.push(...casSegments(other.adjustments));
        s.push(seg('AMT', 'D', amount(other.paidAmount)));
        s.push(seg('OI', '', '', 'Y', '', '', 'Y'));
        s.push(seg('NM1', 'IL', '1', clean(other.subscriberLastName, 60), clean(other.subscriberFirstName, 35), '', '', '', 'MI', clean(other.memberId, 80)));
        s.push(seg('NM1', 'PR', '2', clean(other.name, 60), '', '', '', '', 'PI', clean(other.payerId, 80)));
        if (!lineLevelCob && other.paidDate)
            s.push(seg('DTP', '573', 'D8', ymd(other.paidDate)));
    }
    doc.lines.forEach((line, i) => {
        const procedure = line.code ? composite('HC', clean(line.code, 5), ...line.modifiers.slice(0, 4).map((m) => clean(m, 2))) : '';
        s.push(seg('LX', i + 1));
        s.push(seg('SV2', clean(line.revenueCode, 4), procedure, amount(line.charge), isAccommodation(line.revenueCode) ? 'DA' : 'UN', amount(line.units), '', line.nonCovered ? amount(line.nonCovered) : ''));
        s.push(line.serviceDateTo && line.serviceDateTo !== line.serviceDate ? seg('DTP', '472', 'RD8', `${ymd(line.serviceDate)}-${ymd(line.serviceDateTo)}`) : seg('DTP', '472', 'D8', ymd(line.serviceDate)));
        s.push(seg('REF', '6R', clean(line.controlNumber, 50)));
        s.push(...drugSegments(line));
        if (f.reportRendering && line.rendering?.npi && !doc.rendering?.npi && line.rendering.npi !== f.attending?.npi)
            s.push(...person('82', line.rendering));
        for (const adj of line.adjudication ?? []) {
            s.push(seg('SVD', clean(adj.payerId, 80), amount(adj.paid), procedure, clean(line.revenueCode, 4), amount(adj.units ?? line.units)));
            s.push(...casSegments(adj.adjustments));
            if (adj.paidDate)
                s.push(seg('DTP', '573', 'D8', ymd(adj.paidDate)));
        }
    });
    s.push(seg('SE', s.length + 1, setControl));
    return s;
}
/** Builds one interchange holding the given facility claims. */
export const build837I = (docs, options) => buildInterchange(docs, options, VERSION_837I, claimSegmentsI);
/** Structure check of an 837I: envelope, control numbers, counts, required loops, code pairs and balanced totals. */
export function validate837I(text) {
    const errors = [];
    const claims = [];
    let parsed;
    try {
        parsed = parseX12(text);
    }
    catch (error) {
        return { ok: false, errors: [error.message], claims };
    }
    const d = parsed.delimiters;
    for (const { ids, label, control } of checkEnvelope(parsed, text, VERSION_837I, errors)) {
        const clm = ids.find((x) => x.id === 'CLM');
        const after = ids.slice(ids.indexOf(clm));
        const bill = comp(clm.el[5], d);
        if (!/^\d{2}$/.test(bill[0] ?? '') || bill[1] !== 'A' || !/^[1-478]$/.test(bill[2] ?? ''))
            errors.push(`${label}: CLM05 must hold the two-digit facility code, A and the claim frequency.`);
        if (['7', '8'].includes(bill[2] ?? '') && !after.some((x) => x.id === 'REF' && x.el[1] === 'F8' && x.el[2]))
            errors.push(`${label}: a replacement or void needs the payer’s original claim number (REF*F8).`);
        if (!after.some((x) => x.id === 'DTP' && x.el[1] === '434' && /^\d{8}-\d{8}$/.test(x.el[3] ?? '')))
            errors.push(`${label}: the statement dates (DTP*434) are missing.`);
        if (!after.some((x) => x.id === 'CL1' && x.el[3]))
            errors.push(`${label}: CL1 with a patient discharge status is missing.`);
        const his = after.filter((x) => x.id === 'HI').flatMap((x) => x.el.slice(1).map((e) => comp(e, d)));
        if (!his.some((h) => h[0] === 'ABK' && h[1]))
            errors.push(`${label}: HI with a principal diagnosis (ABK) is missing.`);
        if (his.some((h) => /^(AB[KFJN]|APR)$/.test(h[0] ?? '') && (h[1] ?? '').includes('.')))
            errors.push(`${label}: diagnosis codes must not contain a decimal point.`);
        for (const h of his) {
            if (h[0] === 'BH' && !/^\d{8}$/.test(h[3] ?? ''))
                errors.push(`${label}: occurrence code ${h[1]} has no date.`);
            if (h[0] === 'BI' && !/^\d{8}-\d{8}$/.test(h[3] ?? ''))
                errors.push(`${label}: occurrence span code ${h[1]} has no period.`);
            if (h[0] === 'BE' && !h[4])
                errors.push(`${label}: value code ${h[1]} has no amount.`);
        }
        if (!after.some((x) => x.id === 'NM1' && x.el[1] === '71' && /^\d{10}$/.test(x.el[9] ?? '')))
            errors.push(`${label}: Loop 2310A attending provider (NM1*71 with an NPI) is missing.`);
        const lx = after.filter((x) => x.id === 'LX');
        if (!lx.length)
            errors.push(`${label}: at least one service line (LX) is needed.`);
        if (lx.length > 999)
            errors.push(`${label}: a facility claim holds at most 999 service lines; this one has ${count(lx.length, 'line')}.`);
        let total = 0;
        lx.forEach((l, i) => {
            const at = ids.indexOf(l);
            const sv2 = ids[at + 1];
            if (num(l.el[1]) !== i + 1)
                errors.push(`${label}: service lines must be numbered 1, 2, 3 in order.`);
            if (!sv2 || sv2.id !== 'SV2') {
                errors.push(`${label} line ${i + 1}: SV2 must follow LX.`);
                return;
            }
            if (!/^\d{4}$/.test(sv2.el[1] ?? ''))
                errors.push(`${label} line ${i + 1}: SV201 must be a four-digit revenue code.`);
            const proc = comp(sv2.el[2], d);
            if (sv2.el[2] && (proc[0] !== 'HC' || !/^[A-Z0-9]{5}$/.test(proc[1] ?? '')))
                errors.push(`${label} line ${i + 1}: SV202 must be HC and a 5-character procedure code.`);
            if (!['UN', 'DA'].includes(sv2.el[4] ?? ''))
                errors.push(`${label} line ${i + 1}: SV204 must be UN (units) or DA (days).`);
            if (!(num(sv2.el[5]) > 0))
                errors.push(`${label} line ${i + 1}: units must be more than zero.`);
            const next = lx[i + 1] ? ids.indexOf(lx[i + 1]) : ids.length - 1;
            if (!ids.slice(at + 2, next).some((x) => x.id === 'DTP' && x.el[1] === '472' && x.el[3]))
                errors.push(`${label} line ${i + 1}: the date of service (DTP*472) is missing.`);
            total += num(sv2.el[3]);
        });
        if (Math.abs(total - num(clm.el[2])) > 0.005)
            errors.push(`${label}: the claim total (${clm.el[2]}) does not equal the sum of its lines (${amount(total)}).`);
        claims.push({ claimNumber: clm.el[1] ?? '', setControl: control, total: num(clm.el[2]), lines: lx.length, firstSegment: ids[0].index, lastSegment: ids[ids.length - 1].index });
    }
    return { ok: errors.length === 0, errors, claims };
}
