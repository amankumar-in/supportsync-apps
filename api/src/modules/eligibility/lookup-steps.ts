// How a plan says a member is looked up by hand. Only what the plan published, with where it comes from (ELIG-087, ELIG-088).
const STEPS: Array<{ plan: RegExp; lines: string[]; source: string }> = [
  { plan: /cencal/i, lines: ['Search by the 9-digit Medi-Cal ID with the date of birth or the name, and the date of service.', 'The member’s ID card is not proof of eligibility.', 'Check every month and before each service.'], source: 'From the plan’s public reference guide, not confirmed by contract.' },
];
export function lookupSteps(payerName: string): { lines: string[]; source: string } | null { const s = STEPS.find((x) => x.plan.test(payerName)); return s ? { lines: s.lines, source: s.source } : null; }
