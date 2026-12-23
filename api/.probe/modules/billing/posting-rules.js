import { carcText, rootCauseFor } from './reference.js';
const round2 = (v) => Math.round((v + Number.EPSILON) * 100) / 100;
const codeOf = (a) => `${a.group}-${a.reason}`;
export function planLine(decision, line, rules) {
    const { paid, adjustments } = decision;
    const entries = [];
    const meaning = rules.meaning ?? carcText;
    const entry = (type, a) => entries.push({ type, amount: round2(a.amount), group: a.group, reason: a.reason, text: meaning(a.reason) });
    const pr = adjustments.filter((a) => a.group === 'PR');
    const others = adjustments.filter((a) => a.group !== 'PR');
    const patientResponsibility = round2(pr.reduce((s, a) => s + a.amount, 0));
    const codes = adjustments.map(codeOf).join(', ');
    const text = adjustments.map((a) => `${codeOf(a)} ${meaning(a.reason)}`).join(' ').slice(0, 250);
    // A reversal takes back an earlier decision: every amount arrives negative and is posted as it is.
    if (decision.claimStatus === '22' || (paid < 0 && adjustments.every((a) => a.amount <= 0))) {
        if (paid !== 0)
            entries.push({ type: 'payment', amount: round2(paid), group: null, reason: null, text: 'Payment reversed by the payer' });
        for (const a of others)
            entry(rules.contractualCarcs.includes(a.reason) ? 'adjustment' : 'other_adjustment', a);
        for (const a of pr)
            entry('patient_responsibility', a);
        return { result: 'reversed', isDenial: false, entries, patientResponsibility, workItem: null };
    }
    if (paid === 0) {
        const caseRate = others.length > 0 && others.every((a) => rules.caseRateCarcs.includes(a.reason));
        const nothingExpected = line.charge === 0 || (line.encounterOnly && !(line.expected && line.expected > 0));
        if (caseRate || (nothingExpected && decision.claimStatus !== '4' && others.every((a) => rules.contractualCarcs.includes(a.reason) || rules.caseRateCarcs.includes(a.reason)))) {
            // Reported for the record and paid under a case rate: nothing is owed and nothing went wrong.
            for (const a of others)
                entry('adjustment', a);
            for (const a of pr)
                entry('patient_responsibility', a);
            return { result: 'zero_pay_encounter', isDenial: false, entries, patientResponsibility, workItem: null };
        }
        const denying = others.filter((a) => !rules.contractualCarcs.includes(a.reason) && a.amount > 0);
        if (decision.claimStatus === '4' || denying.length || !adjustments.length || (others.length > 0 && !pr.length)) {
            for (const a of others)
                entry('denial', a);
            for (const a of pr)
                entry('patient_responsibility', a);
            const cause = rootCauseFor(denying.length ? denying : adjustments, rules.denialCategoryMap);
            return {
                result: 'denied', isDenial: true, entries, patientResponsibility,
                workItem: { type: 'denial', amount: round2(line.expected && line.expected > 0 ? line.expected : line.charge), codes, text: text || 'The payer paid nothing and gave no reason.', rootCause: cause.cause, suggestion: cause.suggestion },
            };
        }
        // The payer paid nothing and put the whole amount on the member.
        for (const a of others)
            entry(rules.contractualCarcs.includes(a.reason) ? 'adjustment' : 'other_adjustment', a);
        for (const a of pr)
            entry('patient_responsibility', a);
        return {
            result: 'patient_responsibility', isDenial: true, entries, patientResponsibility,
            workItem: { type: 'denial', amount: patientResponsibility, codes, text, rootCause: 'other', suggestion: 'The payer says the member owes this amount. For Medi-Cal services the member cannot be billed: check for another payer to bill, or dispute it. Otherwise bill the next payer or send a statement.' },
        };
    }
    entries.push({ type: 'payment', amount: round2(paid), group: null, reason: null, text: null });
    for (const a of others)
        entry(rules.contractualCarcs.includes(a.reason) ? 'adjustment' : 'other_adjustment', a);
    for (const a of pr)
        entry('patient_responsibility', a);
    const expected = line.expected && line.expected > 0 ? line.expected : null;
    if (expected !== null) {
        const received = round2(paid + patientResponsibility);
        if (received < expected - rules.underpaymentTolerance) {
            const short = round2(expected - received);
            const reduced = others.filter((a) => !rules.contractualCarcs.includes(a.reason));
            const cause = reduced.length ? rootCauseFor(reduced, rules.denialCategoryMap) : { cause: 'payer_error', suggestion: 'The payer paid less than the contract rate. Compare the payment with the rate on the contract and dispute the difference, or correct the rate if the contract changed.' };
            return { result: 'underpaid', isDenial: false, entries, patientResponsibility, workItem: { type: 'underpayment', amount: short, codes, text: `Paid ${paid.toFixed(2)}; the contract rate gives ${expected.toFixed(2)}. ${text}`.trim().slice(0, 250), rootCause: cause.cause, suggestion: cause.suggestion } };
        }
        if (paid > expected + rules.underpaymentTolerance) {
            return { result: 'overpaid', isDenial: false, entries, patientResponsibility, workItem: { type: 'overpayment', amount: round2(paid - expected), codes, text: `Paid ${paid.toFixed(2)}; the contract rate gives ${expected.toFixed(2)}.`, rootCause: 'payer_error', suggestion: 'The payer paid more than the contract rate. Confirm the rate; if the payment is too high, open an overpayment case so it is returned on time.' } };
        }
    }
    return { result: 'paid', isDenial: false, entries, patientResponsibility, workItem: null };
}
/** Splits a claim-level amount across lines in proportion to their charges; the last line takes the rounding. */
export function allocate(total, weights) {
    const sum = weights.reduce((s, w) => s + w, 0);
    if (!weights.length)
        return [];
    let left = round2(total);
    return weights.map((w, i) => {
        const share = i === weights.length - 1 ? left : round2(sum > 0 ? (total * w) / sum : total / weights.length);
        left = round2(left - share);
        return share;
    });
}
/** What a posted line does to the charge's balance. */
export function balanceEffect(entries) {
    return {
        paid: round2(entries.filter((e) => e.type === 'payment').reduce((s, e) => s + e.amount, 0)),
        adjusted: round2(entries.filter((e) => e.type === 'adjustment' || e.type === 'other_adjustment').reduce((s, e) => s + e.amount, 0)),
    };
}
