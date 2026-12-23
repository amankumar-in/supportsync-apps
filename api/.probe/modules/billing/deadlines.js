// Timely filing: the last day a payer accepts a claim, and what late filing costs. Every number
// here comes from the contract (or, failing that, the payer record). Months are never turned into
// days: "six months following the month of service" ends on the last day of the sixth month.
const iso = (d) => d.toISOString().slice(0, 10);
export const addDays = (date, days) => { const d = new Date(`${date}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + days); return iso(d); };
/** Last day of the month that is `months` after the month of `date`. */
export const endOfMonthAfter = (date, months) => { const d = new Date(`${date}T00:00:00Z`); return iso(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months + 1, 0))); };
/** The same day of the month `months` later (the last day of that month when it is shorter). */
export const monthsAfter = (date, months) => { const d = new Date(`${date}T00:00:00Z`); const day = d.getUTCDate(); const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months + 1, 0)).getUTCDate(); return iso(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months, Math.min(day, last)))); };
export const daysBetween = (from, to) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000);
export function parseTiers(value) {
    if (!Array.isArray(value))
        return [];
    return value
        .map((t) => ({ through: Number(t?.through), reduce_percent: Number(t?.reduce_percent) }))
        .filter((t) => Number.isFinite(t.through) && t.through > 0 && Number.isFinite(t.reduce_percent) && t.reduce_percent > 0 && t.reduce_percent <= 100)
        .sort((a, b) => a.through - b.through);
}
/** Chooses the filing terms: the contract's rule first, then its day limit, then the payer's day limit. */
export function filingTerms(contract, payer) {
    const tiers = parseTiers(contract?.reduction_tiers);
    if (contract?.filing_rule === 'months_after_service_month' && Number(contract.filing_months) > 0)
        return { rule: 'months_after_service_month', months: Number(contract.filing_months), tiers, source: 'contract' };
    if (contract?.filing_rule === 'months_from_service' && Number(contract.filing_months) > 0)
        return { rule: 'months_from_service', months: Number(contract.filing_months), tiers, source: 'contract' };
    if (Number(contract?.timely_filing_days) > 0)
        return { rule: 'days_from_service', days: Number(contract.timely_filing_days), tiers, source: 'contract' };
    if (Number(payer?.timely_filing_days) > 0)
        return { rule: 'days_from_service', days: Number(payer.timely_filing_days), tiers: [], source: 'payer' };
    // Medicare takes a claim within one calendar year of the service (42 CFR 424.44). A contract or payer entry above comes first.
    if (String(payer?.type ?? '').startsWith('medicare'))
        return { rule: 'months_from_service', months: 12, tiers: [], source: 'medicare' };
    return { rule: null, source: 'none' };
}
export function filingStatus(serviceDate, terms, today, warnDays = 30) {
    if (!terms.rule)
        return { deadline: null, finalDeadline: null, daysLeft: null, reducePercent: 0, state: 'no_rule', steps: [], message: 'No filing deadline is entered on the contract or the payer.' };
    const at = (n) => (terms.rule === 'months_after_service_month' ? endOfMonthAfter(serviceDate, n) : terms.rule === 'months_from_service' ? monthsAfter(serviceDate, n) : addDays(serviceDate, n));
    const deadline = at(terms.rule === 'days_from_service' ? terms.days : terms.months);
    const tiers = (terms.tiers ?? []).map((t) => ({ until: at(t.through), percent: t.reduce_percent })).filter((t) => t.until > deadline);
    const finalDeadline = tiers.length ? tiers[tiers.length - 1].until : deadline;
    const daysLeft = daysBetween(today, deadline);
    const steps = [{ until: deadline, daysLeft, reducePercent: 0 }, ...tiers.map((t) => ({ until: t.until, daysLeft: daysBetween(today, t.until), reducePercent: t.percent }))];
    if (today <= deadline) {
        const soon = daysLeft <= warnDays;
        return { steps, deadline, finalDeadline, daysLeft, reducePercent: 0, state: soon ? 'due_soon' : 'on_time', message: soon ? `File by ${deadline}: ${daysLeft} ${daysLeft === 1 ? 'day' : 'days'} left.` : `File by ${deadline}.` };
    }
    const tier = tiers.find((t) => today <= t.until);
    if (tier)
        return { steps, deadline, finalDeadline, daysLeft, reducePercent: tier.percent, state: 'reduced', message: `The filing date (${deadline}) has passed. Claims received by ${tier.until} are paid ${tier.percent}% less, unless the payer accepts a delay reason code on the claim.` };
    return { steps, deadline, finalDeadline, daysLeft, reducePercent: 100, state: 'past', message: `The filing deadline passed on ${finalDeadline}. The payer is expected to deny this claim as late.` };
}
