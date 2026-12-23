// Why services end, by the kind of program. ECM and Community Supports each have the state's own list for their return file, and the same number means different things
// in the two ("3" is "no longer wishes" in ECM and "deceased" in Community Supports), so the codes are kept apart. Other programs report to nobody: their list is
// the product's own. `means` is what the rules look at, never the number.
import { isEcmType } from './program-rules.js';

export type Means = 'goals_met' | 'lower_level' | 'no_longer_wants' | 'unreachable' | 'incarcerated' | 'declined' | 'duplicate' | 'coverage_lost' | 'plan_changed' | 'provider_changed' | 'moved' | 'unsafe' | 'not_reauthorized' | 'deceased' | 'completed' | 'referred' | 'other';
export interface ClosingReason { code: string; label: string; means: Means; /** The closed-loop reason it usually goes with. A person confirms every choice. */ loop: string | null; noDiscussionLikely?: boolean; safety?: boolean }

/** DHCS ECM Provider Return Transmission File, discontinuation reason codes 1 to 15. */
export const ECM_REASONS: ClosingReason[] = [
  { code: '1', label: 'Member met care plan goals', means: 'goals_met', loop: '1' }, { code: '2', label: 'Member is ready to transition to a lower level of care', means: 'lower_level', loop: '1' },
  { code: '3', label: 'Member no longer wishes to receive services', means: 'no_longer_wants', loop: '5' }, { code: '4', label: 'Unable to connect after multiple attempts', means: 'unreachable', loop: '3', noDiscussionLikely: true },
  { code: '5', label: 'Member is incarcerated', means: 'incarcerated', loop: '4', noDiscussionLikely: true }, { code: '6', label: 'Member declined to participate', means: 'declined', loop: '5' },
  { code: '7', label: 'Member enrolled in a duplicative program', means: 'duplicate', loop: '4' }, { code: '8', label: 'Member lost Medi-Cal coverage', means: 'coverage_lost', loop: '4' }, { code: '9', label: 'Member switched health plans', means: 'plan_changed', loop: '4' },
  { code: '10', label: 'Member moved out of the county', means: 'moved', loop: '4' }, { code: '11', label: 'Member moved out of the country', means: 'moved', loop: '4' }, { code: '12', label: 'Unsafe behavior or environment', means: 'unsafe', loop: '6', safety: true },
  { code: '13', label: 'Member not reauthorized', means: 'not_reauthorized', loop: '4' }, { code: '14', label: 'Member is deceased', means: 'deceased', loop: '6', noDiscussionLikely: true }, { code: '15', label: 'Other', means: 'other', loop: '6' },
];
/** DHCS Community Supports Provider Return Transmission File, discontinuation reason codes 1 to 16. The file takes the number without "cs". */
export const CS_REASONS: ClosingReason[] = [
  { code: 'cs1', label: 'Opted out', means: 'no_longer_wants', loop: '5' }, { code: 'cs2', label: 'Reassigned to other Community Supports provider', means: 'provider_changed', loop: '6' }, { code: 'cs3', label: 'Member is deceased', means: 'deceased', loop: '6', noDiscussionLikely: true },
  { code: 'cs4', label: 'Program completed or graduated', means: 'completed', loop: '1' }, { code: 'cs5', label: 'Member is incarcerated', means: 'incarcerated', loop: '4', noDiscussionLikely: true }, { code: 'cs6', label: 'Member declined to participate', means: 'declined', loop: '5' },
  { code: 'cs7', label: 'Member enrolled in a duplicative program', means: 'duplicate', loop: '4' }, { code: 'cs8', label: 'Member lost Medi-Cal coverage', means: 'coverage_lost', loop: '4' }, { code: 'cs9', label: 'Member switched health plans', means: 'plan_changed', loop: '4' },
  { code: 'cs10', label: 'Member switched Community Supports provider', means: 'provider_changed', loop: '6' }, { code: 'cs11', label: 'Member moved out of the county', means: 'moved', loop: '4' }, { code: 'cs12', label: 'Member moved out of the country', means: 'moved', loop: '4' },
  { code: 'cs13', label: 'Unable to contact, lost to follow-up', means: 'unreachable', loop: '3', noDiscussionLikely: true }, { code: 'cs14', label: 'Unsafe behavior or environment', means: 'unsafe', loop: '6', safety: true }, { code: 'cs15', label: 'Member not reauthorized', means: 'not_reauthorized', loop: '4' }, { code: 'cs16', label: 'Other', means: 'other', loop: '6' },
];
export const OTHER_REASONS: ClosingReason[] = [
  { code: 'completed', label: 'Services completed', means: 'completed', loop: '1' }, { code: 'goals_met', label: 'Care plan goals met', means: 'goals_met', loop: '1' }, { code: 'no_longer_wants', label: 'Member no longer wants services', means: 'no_longer_wants', loop: '5' }, { code: 'declined', label: 'Member declined', means: 'declined', loop: '5' },
  { code: 'unreachable', label: 'Unable to reach the member', means: 'unreachable', loop: '3', noDiscussionLikely: true }, { code: 'referred', label: 'Referred to another provider', means: 'referred', loop: '6' }, { code: 'coverage_lost', label: 'Coverage ended', means: 'coverage_lost', loop: '4' }, { code: 'moved', label: 'Member moved', means: 'moved', loop: '4' },
  { code: 'unsafe', label: 'Unsafe behavior or environment', means: 'unsafe', loop: '6', safety: true }, { code: 'deceased', label: 'Member is deceased', means: 'deceased', loop: '6', noDiscussionLikely: true }, { code: 'other', label: 'Other', means: 'other', loop: '6' },
];
export const reasonsOf = (programType: string | null | undefined): { list: ClosingReason[]; source: string | null } => isEcmType(programType) ? { list: ECM_REASONS, source: 'DHCS ECM Provider Return Transmission File: discontinuation reason codes.' } : programType === 'cs' ? { list: CS_REASONS, source: 'DHCS Community Supports Provider Return Transmission File: discontinuation reason codes.' } : { list: OTHER_REASONS, source: null };
/** The program's own code for something the product knows, such as a death. */
export const codeFor = (programType: string | null | undefined, means: Means): string | null => reasonsOf(programType).list.find((r) => r.means === means)?.code ?? null;
export const reasonByCode = (code: unknown): ClosingReason | undefined => [...ECM_REASONS, ...CS_REASONS, ...OTHER_REASONS].find((r) => r.code === String(code));

/** What has to be on file when services ended before anybody could give notice. The notice itself goes to the member from the plan or the state, and 42 CFR 431.213 binds whoever sends it. It lifts the ten days for a confirmed death (a),
 *  an institution where the member is no longer eligible (c), mail returned with no forwarding address (d), Medicaid accepted elsewhere (e) and the member's own signed statement (b). A lost Medi-Cal and a switched plan are not in it. */
export interface EndedFact { ask: string; /** One of these is known, or none is. */ known?: string[]; none?: string; rule: string | null }
export const ENDED_FACTS: Partial<Record<Means, EndedFact>> = {
  deceased: { ask: 'What confirms the death, and its date', rule: '42 CFR 431.213(a)' },
  incarcerated: { ask: 'Name of the facility, and the date of entry', rule: '42 CFR 431.213(c)' },
  moved: { ask: 'Date, and where this is written', known: ['Accepted for Medicaid in another place', 'Mail returned with no forwarding address', 'Signed statement of the member'], none: 'How staff learned of the move, and the date of the last contact', rule: '42 CFR 431.213(b), (d) and (e)' },
  coverage_lost: { ask: 'Date coverage ended, and how staff learned of it', rule: null },
  plan_changed: { ask: 'Name of the new health plan, its start date, and how staff learned of it', rule: null },
};
