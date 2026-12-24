// What a case needs before it counts as enrolled, by the kind of its program. ECM's own steps (the member's agreement to ECM, the ASCMI choice, the first ECM
// service that sets the benefit start) are ECM's alone. Sources: docs/ehr-flow.md phase 4 (ECM); PROG-132, PROG-138 and PROG-139 (each Community Supports service
// is a case of its own, and the plan's approval gives its dates); docs/ehr-flow.md on foster care (a placement starts it). For a program the research gives no
// enrollment rule for, only coverage by the payer of the case is asked, and the agency adds steps of its own in a workflow.
import type { HookContext } from '../../platform/types.js';

type Q = HookContext['query'];

// ---------- Which cases are ECM ----------
// Two program types are the same Medi-Cal benefit. People leaving incarceration are an ECM Population of Focus: after release their care management is ECM, authorized and paid by the health
// plan and reported in the same files. Care management before release is not: Medi-Cal pays it fee-for-service, outside the plan.
// Sources: DHCS ECM Policy Guide (February 2024 edition, pp. 9 and 29 to 31); the DHCS ECM Provider Return Transmission File has a column for this population, for adults and for youth.
/** Every program type that is ECM. Nothing else in the product decides this: use these three, never the word "ecm". */
export const ECM_TYPES: readonly string[] = ['ecm', 'reentry'];
export const isEcmType = (type: unknown): boolean => ECM_TYPES.includes(String(type ?? ''));
/** The same as a condition on a program in SQL. Give the program's alias: `join o_program p on p.id = e.program_id and ${isEcmSql('p')}`. */
export const isEcmSql = (alias: string): string => `coalesce(${alias}.type, '') in (${ECM_TYPES.map((t) => `'${t}'`).join(', ')})`;

export interface ProgramRules {
  type: string | null;
  /** The case is ECM: also after a release from custody. */
  ecm: boolean;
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
const ECM = { ...BASE, name: 'ECM', agreement: true, ascmi: true, firstService: true, coverage: 'always', planClocks: true } as const;
const RULES: Record<string, Omit<ProgramRules, 'type' | 'ecm'>> = {
  ...Object.fromEntries(ECM_TYPES.map((t) => [t, ECM])),
  cs: { ...BASE, name: 'Community Supports', agreement: true, authorization: true, coverage: 'always' },
  ccm: { ...BASE, name: 'Complex Care Management', agreement: true, coverage: 'always' },
  medicare: { ...BASE, name: 'Medicare care management', agreement: true },
  foster: { ...BASE, name: 'foster care', coverage: 'never' }, capts: { ...BASE, name: 'parenting classes', coverage: 'never' }, grant: { ...BASE, name: 'the program', coverage: 'never' },
};
export const rulesOf = (type: string | null | undefined): ProgramRules => ({ type: type ?? null, ecm: isEcmType(type), ...(RULES[type ?? ''] ?? { ...BASE, name: 'the program' }) });

/** The rules of a case, from its program. */
export async function rulesFor(query: Q, agencyId: string, programId: unknown): Promise<ProgramRules> {
  const [p] = programId ? await query<{ type: string | null }>(`select type from o_program where id = $1 and agency_id = $2`, [programId, agencyId]) : [];
  return rulesOf(p?.type);
}
/** Payers whose money does not depend on the member's coverage. */
export const NO_COVERAGE = ['grant', 'self_pay', 'county'];
export async function asksCoverage(query: Q, agencyId: string, rules: ProgramRules, payerId: unknown): Promise<boolean> {
  if (rules.coverage !== 'payer') return rules.coverage === 'always';
  if (!payerId) return false; const [p] = await query<{ type: string | null }>(`select type from o_payer where id = $1 and agency_id = $2`, [payerId, agencyId]); return Boolean(p) && !NO_COVERAGE.includes(String(p!.type));
}
