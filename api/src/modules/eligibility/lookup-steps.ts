// How a plan says a member is looked up by hand. Only what the plan published, with where it comes from (ELIG-087, ELIG-088).
const STEPS: Array<{ plan: RegExp; lines: string[]; source: string }> = [
  { plan: /cencal/i, lines: ['Search by the 9-digit Medi-Cal ID with the date of birth or the name, and the date of service.', 'The member’s ID card is not proof of eligibility.', 'Check every month and before each service.'], source: 'From the plan’s public reference guide, not confirmed by contract.' },
];
export function lookupSteps(payerName: string): { lines: string[]; source: string } | null { const s = STEPS.find((x) => x.plan.test(payerName)); return s ? { lines: s.lines, source: s.source } : null; }

/** What a plan's own 270/271 companion guide says about the electronic question. */
const RULES: Array<{ plan: RegExp; values: Record<string, unknown>; /** Billing setup changes this one with a second person. */ receiver: string; source: string }> = [
  { plan: /cencal/i, receiver: '953865941', values: { eligibility_payer_id: '95386', eligibility_no_dependents: true, eligibility_days_back: 365 }, source: 'From the plan’s 2015 guide, not confirmed as current' },
];
export function publishedRules(payerName: string): { values: Record<string, unknown>; receiver: string; source: string } | null { const r = RULES.find((x) => x.plan.test(payerName)); return r ? { values: r.values, receiver: r.receiver, source: r.source } : null; }
