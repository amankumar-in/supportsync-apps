// What a case needs before it counts as enrolled, by the kind of its program. ECM's own steps (the member's agreement to ECM, the ASCMI choice, the first ECM
// service that sets the benefit start) are ECM's alone. Sources: docs/ehr-flow.md phase 4 (ECM); PROG-132, PROG-138 and PROG-139 (each Community Supports service
// is a case of its own, and the plan's approval gives its dates); docs/ehr-flow.md on foster care (a placement starts it). For a program the research gives no
// enrollment rule for, only coverage by the payer of the case is asked, and the agency adds steps of its own in a workflow.
import type { HookContext } from '../../platform/types.js';

type Q = HookContext['query'];
export interface ProgramRules {
  type: string | null;
  /** How sentences name what the member agreed to. */
  name: string;
  /** The member's agreement to take part, recorded on the case. */
  agreement: boolean;
  /** The state's sharing form, signed or refused. */
  ascmi: boolean;
  /** The first billable service sets the enrollment date and the benefit start. */
  firstService: boolean;
  /** The plan's approved authorization for the service comes first. */
  authorization: boolean;
  /** always: the program is a Medi-Cal benefit. payer: only when an insurer pays for this case. */
  coverage: 'always' | 'payer' | 'never';
  /** An assessment and a care plan with the plan's own due dates. */
  planClocks: boolean;
}
const BASE = { agreement: false, ascmi: false, firstService: false, authorization: false, coverage: 'payer', planClocks: false } as const;
const RULES: Record<string, Omit<ProgramRules, 'type'>> = {
  ecm: { ...BASE, name: 'ECM', agreement: true, ascmi: true, firstService: true, coverage: 'always', planClocks: true },
  cs: { ...BASE, name: 'Community Supports', agreement: true, authorization: true, coverage: 'always' },
  ccm: { ...BASE, name: 'Complex Care Management', agreement: true, coverage: 'always' },
  foster: { ...BASE, name: 'foster care', coverage: 'never' }, capts: { ...BASE, name: 'parenting classes', coverage: 'never' }, grant: { ...BASE, name: 'the program', coverage: 'never' },
};
export const rulesOf = (type: string | null | undefined): ProgramRules => ({ type: type ?? null, ...(RULES[type ?? ''] ?? { ...BASE, name: 'the program' }) });

/** The rules of a case, from its program. */
export async function rulesFor(query: Q, agencyId: string, programId: unknown): Promise<ProgramRules> {
  const [p] = programId ? await query<{ type: string | null }>(`select type from o_program where id = $1 and agency_id = $2`, [programId, agencyId]) : [];
  return rulesOf(p?.type);
}
/** Payers whose money does not depend on the member's coverage. */
const NO_COVERAGE = ['grant', 'self_pay', 'county'];
export async function asksCoverage(query: Q, agencyId: string, rules: ProgramRules, payerId: unknown): Promise<boolean> {
  if (rules.coverage !== 'payer') return rules.coverage === 'always';
  if (!payerId) return false; const [p] = await query<{ type: string | null }>(`select type from o_payer where id = $1 and agency_id = $2`, [payerId, agencyId]); return Boolean(p) && !NO_COVERAGE.includes(String(p!.type));
}
