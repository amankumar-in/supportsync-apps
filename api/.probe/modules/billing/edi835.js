// Reads an electronic remittance (ASC X12N 835, version 005010X221A1): what the payer paid for
// each claim and line, what it adjusted and why, and adjustments made to the provider as a whole.
import { comp, dateOf, num, parseX12 } from './x12.js';
const near = (a, b) => Math.abs(a - b) < 0.005;
const round2 = (v) => Math.round((v + Number.EPSILON) * 100) / 100;
function readCas(s) {
    const out = [];
    const group = s.el[1] ?? '';
    for (let i = 2; i < s.el.length; i += 3) {
        const reason = s.el[i];
        if (!reason)
            continue;
        out.push({ group, reason, amount: num(s.el[i + 1]), quantity: s.el[i + 2] ? num(s.el[i + 2]) : null });
    }
    return out;
}
function readService(s, d) {
    const proc = comp(s.el[1], d);
    return {
        code: proc[1] ?? '', modifiers: proc.slice(2, 6).filter(Boolean), charge: num(s.el[2]), paid: num(s.el[3]),
        unitsPaid: s.el[5] ? num(s.el[5]) : null, unitsBilled: s.el[7] ? num(s.el[7]) : null,
        serviceDate: null, serviceDateTo: null, adjustments: [], lineControl: null, allowed: null, remarks: [],
    };
}
export function parse835(text) {
    const parsed = parseX12(text);
    const d = parsed.delimiters;
    const out = [];
    for (const set of parsed.sets) {
        if (set.id !== '835')
            continue;
        const remit = {
            setControl: set.control, payer: { name: '', id: '', ein: '' }, payee: { name: '', npi: '', taxId: '' },
            payment: { amount: 0, creditDebit: 'C', method: '', date: null, trace: '', handling: '' }, productionDate: null,
            claims: [], providerAdjustments: [], totals: { claimsPaid: 0, providerAdjustments: 0, expectedPayment: 0 }, balanced: true, issues: [],
        };
        let claim = null;
        let service = null;
        let party = null;
        for (const s of set.segments) {
            switch (s.id) {
                case 'BPR':
                    remit.payment.handling = s.el[1] ?? '';
                    remit.payment.amount = num(s.el[2]);
                    remit.payment.creditDebit = s.el[3] ?? 'C';
                    remit.payment.method = s.el[4] ?? '';
                    remit.payment.date = dateOf(s.el[16]);
                    break;
                case 'TRN':
                    if (s.el[1] === '1') {
                        remit.payment.trace = s.el[2] ?? '';
                        remit.payer.ein = (s.el[3] ?? '').replace(/^1(?=\d{9}$)/, '');
                    }
                    break;
                case 'DTM':
                    if (s.el[1] === '405')
                        remit.productionDate = dateOf(s.el[2]);
                    else if (service) {
                        if (s.el[1] === '472' || s.el[1] === '150')
                            service.serviceDate = dateOf(s.el[2]);
                        if (s.el[1] === '151')
                            service.serviceDateTo = dateOf(s.el[2]);
                    }
                    else if (claim) {
                        if (s.el[1] === '232')
                            claim.serviceFrom = dateOf(s.el[2]);
                        if (s.el[1] === '233')
                            claim.serviceTo = dateOf(s.el[2]);
                        if (s.el[1] === '050')
                            claim.receivedDate = dateOf(s.el[2]);
                    }
                    break;
                case 'N1':
                    if (s.el[1] === 'PR') {
                        party = 'payer';
                        remit.payer.name = s.el[2] ?? '';
                        if (s.el[4])
                            remit.payer.id = s.el[4];
                    }
                    else if (s.el[1] === 'PE') {
                        party = 'payee';
                        remit.payee.name = s.el[2] ?? '';
                        if (s.el[3] === 'XX')
                            remit.payee.npi = s.el[4] ?? '';
                        else if (s.el[3] === 'FI')
                            remit.payee.taxId = s.el[4] ?? '';
                    }
                    break;
                case 'REF':
                    if (service) {
                        if (s.el[1] === '6R')
                            service.lineControl = s.el[2] ?? null;
                    }
                    else if (!claim && party === 'payer' && s.el[1] === '2U')
                        remit.payer.id = s.el[2] ?? remit.payer.id;
                    else if (!claim && party === 'payee' && s.el[1] === 'TJ')
                        remit.payee.taxId = s.el[2] ?? '';
                    break;
                case 'LX':
                    claim = null;
                    service = null;
                    party = null;
                    break;
                case 'CLP':
                    service = null;
                    claim = {
                        patientControlNumber: s.el[1] ?? '', status: s.el[2] ?? '', charge: num(s.el[3]), paid: num(s.el[4]), patientResponsibility: num(s.el[5]),
                        filingIndicator: s.el[6] ?? '', payerClaimNumber: s.el[7] ?? '', frequency: s.el[9] ?? '', patient: { lastName: '', firstName: '', memberId: '' },
                        adjustments: [], remarks: [], interest: 0, coverageAmount: null, serviceFrom: null, serviceTo: null, receivedDate: null, services: [], balanced: true,
                    };
                    remit.claims.push(claim);
                    break;
                case 'CAS':
                    if (service)
                        service.adjustments.push(...readCas(s));
                    else if (claim)
                        claim.adjustments.push(...readCas(s));
                    break;
                case 'NM1':
                    if (claim && !service && s.el[1] === 'QC')
                        claim.patient = { lastName: s.el[3] ?? '', firstName: s.el[4] ?? '', memberId: s.el[9] ?? '' };
                    break;
                case 'MOA':
                case 'MIA':
                    if (claim)
                        for (const code of s.el.slice(s.id === 'MOA' ? 3 : 5))
                            if (/^[A-Z]{1,2}\d{1,4}$/.test(code))
                                claim.remarks.push(code);
                    break;
                case 'AMT':
                    if (service) {
                        if (s.el[1] === 'B6')
                            service.allowed = num(s.el[2]);
                    }
                    else if (claim) {
                        if (s.el[1] === 'I')
                            claim.interest = num(s.el[2]);
                        if (s.el[1] === 'AU')
                            claim.coverageAmount = num(s.el[2]);
                    }
                    break;
                case 'SVC':
                    if (claim) {
                        service = readService(s, d);
                        claim.services.push(service);
                    }
                    break;
                case 'LQ':
                    if (service && s.el[1] === 'HE' && s.el[2])
                        service.remarks.push(s.el[2]);
                    break;
                case 'PLB': {
                    claim = null;
                    service = null;
                    for (let i = 3; i < s.el.length; i += 2) {
                        if (!s.el[i])
                            continue;
                        const id = comp(s.el[i], d);
                        remit.providerAdjustments.push({ providerId: s.el[1] ?? '', fiscalPeriod: dateOf(s.el[2]), reason: id[0] ?? '', reference: id[1] ?? '', amount: num(s.el[i + 1]) });
                    }
                    break;
                }
                default: break;
            }
        }
        for (const c of remit.claims) {
            if (!c.serviceFrom)
                c.serviceFrom = c.services.map((x) => x.serviceDate).filter(Boolean).sort()[0] ?? null;
            const adjusted = [...c.adjustments, ...c.services.flatMap((x) => x.adjustments)].reduce((sum, a) => sum + a.amount, 0);
            c.balanced = near(c.charge - adjusted, c.paid);
            if (!c.balanced)
                remit.issues.push(`Claim ${c.patientControlNumber}: billed ${c.charge} less adjustments ${round2(adjusted)} does not equal paid ${c.paid}.`);
            for (const x of c.services) {
                const lineAdjusted = x.adjustments.reduce((sum, a) => sum + a.amount, 0);
                if (!near(x.charge - lineAdjusted, x.paid))
                    remit.issues.push(`Claim ${c.patientControlNumber}, ${x.code}: billed ${x.charge} less adjustments ${round2(lineAdjusted)} does not equal paid ${x.paid}.`);
            }
        }
        const claimsPaid = round2(remit.claims.reduce((sum, c) => sum + c.paid, 0));
        // A positive provider-level adjustment reduces the payment; a negative one increases it.
        const plb = round2(remit.providerAdjustments.reduce((sum, a) => sum + a.amount, 0));
        remit.totals = { claimsPaid, providerAdjustments: plb, expectedPayment: round2(claimsPaid - plb) };
        remit.balanced = near(remit.totals.expectedPayment, remit.payment.amount);
        if (!remit.balanced)
            remit.issues.unshift(`The payment (${remit.payment.amount}) does not equal claims paid (${claimsPaid}) less provider adjustments (${plb}).`);
        out.push(remit);
    }
    if (!out.length)
        throw new Error('No remittance (835) was found in this file.');
    return out;
}
