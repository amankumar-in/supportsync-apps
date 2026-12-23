// Timely filing: the last day a payer accepts a claim, and what late filing costs. Every number
// here comes from the contract (or, failing that, the payer record). Months are never turned into
// days: "six months following the month of service" ends on the last day of the sixth month.

export interface ReductionTier {
  /** The reduction applies to claims received up to the end of this month after the month of service (or this many days after service for day rules). */
  through: number;
  /** Percent the payer takes off the payment. */
  reduce_percent: number;
}

export interface FilingTerms {
  rule: 'days_from_service' | 'months_after_service_month' | 'months_from_service' | null;
  days?: number | null;
  months?: number | null;
  tiers?: ReductionTier[] | null;
  /** Where the terms came from: the contract, the payer record, or nothing. */
  source: 'contract' | 'payer' | 'medicare' | 'none';
}

export interface FilingStatus {
  /** Last day to file at full payment. Null when no rule is on file. */
  deadline: string | null;
  /** Last day the payer accepts the claim at all (the end of the last reduction tier). */
  finalDeadline: string | null;
  daysLeft: number | null;
  /** 0 on time, 25 or 50 in a reduction tier, 100 when the claim would be denied as late. */
  reducePercent: number;
  state: 'no_rule' | 'on_time' | 'due_soon' | 'reduced' | 'past';
  /** Every step of the payer's rule still to come or passed: full payment, each reduction, then no payment. */
  steps: Array<{ until: string; daysLeft: number; reducePercent: number }>;
  message: string;
}

const iso = (d: Date) => d.toISOString().slice(0, 10);
export const addDays = (date: string, days: number) => { const d = new Date(`${date}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + days); return iso(d); };
/** Last day of the month that is `months` after the month of `date`. */
export const endOfMonthAfter = (date: string, months: number) => { const d = new Date(`${date}T00:00:00Z`); return iso(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months + 1, 0))); };
/** The same day of the month `months` later (the last day of that month when it is shorter). */
export const monthsAfter = (date: string, months: number) => { const d = new Date(`${date}T00:00:00Z`); const day = d.getUTCDate(); const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months + 1, 0)).getUTCDate(); return iso(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months, Math.min(day, last)))); };
export const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000);

export function parseTiers(value: unknown): ReductionTier[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((t) => ({ through: Number((t as ReductionTier)?.through), reduce_percent: Number((t as ReductionTier)?.reduce_percent) }))
    .filter((t) => Number.isFinite(t.through) && t.through > 0 && Number.isFinite(t.reduce_percent) && t.reduce_percent > 0 && t.reduce_percent <= 100)
    .sort((a, b) => a.through - b.through);
}

/** Chooses the filing terms: the contract's rule first, then its day limit, then the payer's day limit. */
export function filingTerms(contract: Record<string, unknown> | null, payer: Record<string, unknown> | null): FilingTerms {
  const tiers = parseTiers(contract?.reduction_tiers);
  if (contract?.filing_rule === 'months_after_service_month' && Number(contract.filing_months) > 0) return { rule: 'months_after_service_month', months: Number(contract.filing_months), tiers, source: 'contract' };
  if (contract?.filing_rule === 'months_from_service' && Number(contract.filing_months) > 0) return { rule: 'months_from_service', months: Number(contract.filing_months), tiers, source: 'contract' };
  if (Number(contract?.timely_filing_days) > 0) return { rule: 'days_from_service', days: Number(contract!.timely_filing_days), tiers, source: 'contract' };
  if (Number(payer?.timely_filing_days) > 0) return { rule: 'days_from_service', days: Number(payer!.timely_filing_days), tiers: [], source: 'payer' };
  // Medicare takes a claim within one calendar year of the service (42 CFR 424.44). A contract or payer entry above comes first.
  if (String(payer?.type ?? '').startsWith('medicare')) return { rule: 'months_from_service', months: 12, tiers: [], source: 'medicare' };
  return { rule: null, source: 'none' };
}

export function filingStatus(serviceDate: string, terms: FilingTerms, today: string, warnDays = 30): FilingStatus {
  if (!terms.rule) return { deadline: null, finalDeadline: null, daysLeft: null, reducePercent: 0, state: 'no_rule', steps: [], message: 'No filing deadline is entered on the contract or the payer.' };
  const at = (n: number) => (terms.rule === 'months_after_service_month' ? endOfMonthAfter(serviceDate, n) : terms.rule === 'months_from_service' ? monthsAfter(serviceDate, n) : addDays(serviceDate, n));
  const deadline = at(terms.rule === 'days_from_service' ? terms.days! : terms.months!);
  const tiers = (terms.tiers ?? []).map((t) => ({ until: at(t.through), percent: t.reduce_percent })).filter((t) => t.until > deadline);
  const finalDeadline = tiers.length ? tiers[tiers.length - 1]!.until : deadline;
  const daysLeft = daysBetween(today, deadline); const steps = [{ until: deadline, daysLeft, reducePercent: 0 }, ...tiers.map((t) => ({ until: t.until, daysLeft: daysBetween(today, t.until), reducePercent: t.percent }))];
  if (today <= deadline) {
    const soon = daysLeft <= warnDays;
    return { steps, deadline, finalDeadline, daysLeft, reducePercent: 0, state: soon ? 'due_soon' : 'on_time', message: soon ? `File by ${deadline}: ${daysLeft} ${daysLeft === 1 ? 'day' : 'days'} left.` : `File by ${deadline}.` };
  }
  const tier = tiers.find((t) => today <= t.until);
  if (tier) return { steps, deadline, finalDeadline, daysLeft, reducePercent: tier.percent, state: 'reduced', message: `The filing date (${deadline}) has passed. Claims received by ${tier.until} are paid ${tier.percent}% less, unless the payer accepts a delay reason code on the claim.` };
  return { steps, deadline, finalDeadline, daysLeft, reducePercent: 100, state: 'past', message: `The filing deadline passed on ${finalDeadline}. The payer is expected to deny this claim as late.` };
}
