// Compares an eligibility answer with the one before it and says, in plain language, what changed
// and how much it matters. "important" changes create a task for the member's care manager.
import type { EligibilitySummary } from './parse271.js';

export type ChangeType =
  | 'lost_coverage' | 'not_active' | 'not_found' | 'regained_coverage' | 'plan_changed' | 'new_other_coverage' | 'other_coverage_ended'
  | 'share_of_cost' | 'aid_code_changed' | 'managed_care_plan_changed' | 'pcp_changed' | 'coverage_end_date' | 'medicare_started' | 'medicare_ended';

export interface EligibilityChange {
  type: ChangeType;
  importance: 'important' | 'worth_knowing';
  message: string;
  from?: string | null;
  to?: string | null;
}

/** The parts of an answer worth comparing. Stored with each check so later comparisons do not re-read the 271. */
export type ComparableResult = Pick<EligibilitySummary, 'status' | 'planName' | 'coverageEnd' | 'aidCode' | 'shareOfCost' | 'managedCarePlan' | 'primaryCareProvider' | 'otherPayers' | 'medicare'>;

/** A date as people read it. */
export const words = (day: string) => new Date(`${day}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
const norm = (value: string | null | undefined) => String(value ?? '').toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim();
const money = (value: number | null | undefined) => (value == null ? 'none' : `$${value.toFixed(2)}`);
const payerKey = (p: { name: string; id: string; insuranceType: string }) => norm(p.id) || norm(p.name) || norm(p.insuranceType);
const definitive = (status: string) => status === 'active' || status === 'inactive' || status === 'not_found';

/** Coverage the member already has on file with another payer. */
export interface OnFile { name: string; type: string }
/** Whether what a payer names as other coverage is on file already: Medicaid is the member's Medi-Cal, whichever plan runs it, and Medicare its parts. Anything else by its name. */
const isOnFile = (p: { name: string; insuranceType: string }, onFile: OnFile[]) => { const said = `${p.name} ${p.insuranceType}`; return onFile.some((c) => (/\b(medicaid|medi-?cal)\b/i.test(said) ? c.type.startsWith('medi_cal') : /^medicare part [ab]\b/i.test(p.name) ? c.type.startsWith('medicare') : Boolean(norm(p.name)) && norm(p.name) === norm(c.name))); };

/**
 * `previous` is the last check that gave a real answer (active, inactive or not found) for the same
 * member and payer, or null when this is the first. A check the payer could not answer never counts
 * as a change: nothing is known from it.
 */
export function compareResults(previous: ComparableResult | null, current: ComparableResult, onFile: OnFile[] = []): EligibilityChange[] {
  const changes: EligibilityChange[] = [];
  if (!definitive(current.status)) return changes;

  if (!previous || !definitive(previous.status)) {
    if (current.status === 'inactive') changes.push({ type: 'not_active', importance: 'important', message: 'The payer says coverage is not active on this date.' });
    if (current.status === 'not_found') changes.push({ type: 'not_found', importance: 'important', message: 'The payer could not find this member. Check the member ID, name and date of birth.' });
    if (current.status === 'active' && current.shareOfCost) changes.push({ type: 'share_of_cost', importance: 'important', message: `The member has a share of cost of ${money(current.shareOfCost)} this month.`, to: money(current.shareOfCost) });
    const others = current.otherPayers.filter((p) => !isOnFile(p, onFile));
    if (current.status === 'active' && others.length) changes.push({ type: 'new_other_coverage', importance: 'important', message: `The payer shows other health coverage: ${others.map((p) => p.name || p.insuranceType).join(', ')}.`, to: others.map((p) => p.name || p.insuranceType).join(', ') });
    return changes;
  }

  if (previous.status === 'active' && current.status !== 'active') {
    changes.push({
      type: 'lost_coverage', importance: 'important', from: 'Active', to: current.status === 'inactive' ? 'Inactive' : 'Not found',
      message: current.status === 'inactive' ? `Coverage was active at the last check and is not active now${current.coverageEnd ? ` (ended ${words(current.coverageEnd)})` : ''}.` : 'Coverage was active at the last check, and now the payer cannot find this member.',
    });
    return changes;
  }
  if (previous.status !== 'active' && current.status === 'active') changes.push({ type: 'regained_coverage', importance: 'important', from: 'Inactive', to: 'Active', message: 'Coverage is active again.' });
  if (current.status !== 'active') return changes;

  if (norm(previous.planName) && norm(current.planName) && norm(previous.planName) !== norm(current.planName)) {
    changes.push({ type: 'plan_changed', importance: 'important', from: previous.planName, to: current.planName, message: `The plan changed from ${previous.planName} to ${current.planName}.` });
  }
  if (norm(previous.managedCarePlan) && norm(current.managedCarePlan) && norm(previous.managedCarePlan) !== norm(current.managedCarePlan)) {
    changes.push({ type: 'managed_care_plan_changed', importance: 'important', from: previous.managedCarePlan, to: current.managedCarePlan, message: `The managed care plan changed from ${previous.managedCarePlan} to ${current.managedCarePlan}.` });
  }
  const before = new Set(previous.otherPayers.map(payerKey));
  const after = new Set(current.otherPayers.map(payerKey));
  const added = current.otherPayers.filter((p) => !before.has(payerKey(p)) && !isOnFile(p, onFile));
  const removed = previous.otherPayers.filter((p) => !after.has(payerKey(p)));
  if (added.length) changes.push({ type: 'new_other_coverage', importance: 'important', to: added.map((p) => p.name || p.insuranceType).join(', '), message: `New other health coverage: ${added.map((p) => p.name || p.insuranceType).join(', ')}. This may change who is billed first.` });
  if (removed.length) changes.push({ type: 'other_coverage_ended', importance: 'worth_knowing', from: removed.map((p) => p.name || p.insuranceType).join(', '), message: `Other health coverage no longer shown: ${removed.map((p) => p.name || p.insuranceType).join(', ')}.` });
  // One Medicare part added or ended is a change of its own (ELIG-114).
  if (previous.medicare && current.medicare) for (const [key, part] of [['partA', 'A'], ['partB', 'B']] as const) {
    if (previous.medicare[key] !== current.medicare[key]) changes.push({ type: current.medicare[key] ? 'medicare_started' : 'medicare_ended', importance: 'important', message: current.medicare[key] ? `Medicare Part ${part} was added.` : `Medicare Part ${part} is no longer shown.` });
  }
  if (!previous.medicare && current.medicare) changes.push({ type: 'medicare_started', importance: 'important', message: 'The member now has Medicare. Check which program is responsible for care management.' });

  if (previous.medicare && !current.medicare) changes.push({ type: 'medicare_ended', importance: 'important', message: 'The payer no longer shows Medicare for this member. Check which payer is first.' });

  if ((previous.shareOfCost ?? 0) !== (current.shareOfCost ?? 0)) {
    changes.push({ type: 'share_of_cost', importance: current.shareOfCost ? 'important' : 'worth_knowing', from: money(previous.shareOfCost), to: money(current.shareOfCost), message: current.shareOfCost ? `Share of cost is now ${money(current.shareOfCost)} (was ${money(previous.shareOfCost)}).` : 'The member no longer has a share of cost.' });
  }
  if (norm(previous.aidCode) && norm(current.aidCode) && norm(previous.aidCode) !== norm(current.aidCode)) {
    changes.push({ type: 'aid_code_changed', importance: 'worth_knowing', from: previous.aidCode, to: current.aidCode, message: `The aid code changed from ${previous.aidCode} to ${current.aidCode}.` });
  }
  if (norm(previous.primaryCareProvider) && norm(current.primaryCareProvider) && norm(previous.primaryCareProvider) !== norm(current.primaryCareProvider)) {
    changes.push({ type: 'pcp_changed', importance: 'worth_knowing', from: previous.primaryCareProvider, to: current.primaryCareProvider, message: `The primary care provider changed from ${previous.primaryCareProvider} to ${current.primaryCareProvider}.` });
  }
  if (current.coverageEnd && current.coverageEnd !== previous.coverageEnd) {
    changes.push({ type: 'coverage_end_date', importance: 'important', from: previous.coverageEnd, to: current.coverageEnd, message: `The payer now shows coverage ending on ${words(current.coverageEnd)}.` });
  }
  return changes;
}

export const statusLabels: Record<string, string> = {
  queued: 'Waiting for the payer',
  pending: 'Checking…', active: 'Active', inactive: 'Inactive', not_found: 'Member not found', rejected: 'Request rejected', payer_unavailable: 'Payer did not answer',
  error: 'Could not check', unknown: 'Answer unclear', unmatched: 'Answer could not be matched',
};

export const comparable = (summary: EligibilitySummary): ComparableResult => ({
  status: summary.status, planName: summary.planName, coverageEnd: summary.coverageEnd, aidCode: summary.aidCode, shareOfCost: summary.shareOfCost,
  managedCarePlan: summary.managedCarePlan, primaryCareProvider: summary.primaryCareProvider, otherPayers: summary.otherPayers, medicare: summary.medicare,
});
