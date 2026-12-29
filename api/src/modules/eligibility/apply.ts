// What an answer may do to the record. It stamps the verification and fills details that are empty. Anything that differs from
// what is on file, or puts the coverage in doubt, becomes an open coverage change for a person (reviews.ts).
import { finishedSql, newestSql, VERIFIED } from './latest.js';
import { query } from '../../db/client.js';
import { agencyToday } from '../../lib/agency-date.js';
import type { Ctx } from '../../lib/context.js';
import { ifMissing } from '../../lib/errors.js';
import { getRecord, updateRecord } from '../../platform/engine.js';
import { settle } from '../../platform/facts.js';
import type { RecordRow } from '../../platform/types.js';
import { type ComparableResult, type EligibilityChange } from './changes.js';
import type { EligibilitySummary } from './parse271.js';
import { openChange, settleUnverified, type Proposal } from './reviews.js';

type Row = Record<string, unknown>;
const str = (v: unknown) => (v === null || v === undefined ? '' : String(v)).trim();
const day = (v: unknown): string | null => (v ? (v instanceof Date ? v.toISOString() : String(v)).slice(0, 10) : null);
const plain = (v: unknown) => str(v).toUpperCase().replace(/[^A-Z0-9]+/g, '');
export interface Fact { value: string; source: string; on: string; check_id: string }

const DSNP = /D-?SNP|DUAL (ELIGIBLE )?SPECIAL NEEDS|\bDUAL COMPLETE\b/i;
export interface Answer { check: RecordRow; status: string; summary: (ComparableResult & Partial<EligibilitySummary>) | null; changes: EligibilityChange[]; differences: Proposal[]; source: 'payer' | 'portal'; serviceDate: string; fallbackAssigneeId: string | null }

export async function applyAnswer(ctx: Ctx, member: Row, coverage: Row | null, payer: Row, a: Answer): Promise<string | null> {
  const today = agencyToday(ctx); const type = str(payer.type); const medicare = type.startsWith('medicare'); const definitive = ['active', 'inactive', 'not_found'].includes(a.status); const s = a.summary; const byHand = a.source === 'portal';
  const payerName = str(payer.short_name) || str(payer.name); const proposals = [...a.differences]; const kinds: string[] = []; const said: string[] = [];
  if (coverage && definitive) {
    const patch: Row = {};
    // The state's word on Medi-Cal and the plan's word on enrollment are two facts with their own dates (ELIG-010).
    if (a.status === 'active') patch.imported_unverified = false;
    // Only an answer about this month says that the member is enrolled today.
    if (a.status === 'active' && a.serviceDate.slice(0, 7) === today.slice(0, 7)) { if (type === 'medi_cal_ffs') patch.state_verified_on = today; if (type === 'medi_cal_mcp') patch.plan_verified_on = today; }
    if (a.status === 'active' && s) {
      const facts = { ...((coverage.payer_facts as Record<string, Fact> | null) ?? {}) };
      const take = (field: string, label: string, value: unknown, now_: unknown = coverage[field], isDate = false) => {
        const next = isDate ? day(value) : str(value); if (!next) return; const old = isDate ? day(now_) : str(now_);
        facts[field] = { value: next, source: byHand ? 'Checked manually' : payerName, on: today, check_id: a.check.id };
        const same = ['share_of_cost', 'copay', 'deductible', 'coinsurance_pct'].includes(field) ? old !== '' && old !== null && Number(old) === Number(next) : plain(old) === plain(next);
        if (old === null || old === '') patch[field] = isDate ? next : value; else if (!same) proposals.push({ key: field, on: 'coverage', field, label, from: old, to: next, state: 'open' });
      };
      if (type.startsWith('medi_cal')) { take('aid_code', 'Aid code', s.aidCode); if (s.shareOfCost !== null && s.shareOfCost !== undefined) take('share_of_cost', 'Share of cost', s.shareOfCost); take('managed_care_plan', 'Managed care plan', s.managedCarePlan); }
      const m = s.medicare;
      if (medicare && m) { take('part_a_start', 'Part A start', m.partAStart, undefined, true); take('part_b_start', 'Part B start', m.partBStart, undefined, true); take('part_a_end', 'Part A end', m.partAEnd, undefined, true); take('part_b_end', 'Part B end', m.partBEnd, undefined, true); take('advantage_plan', 'Medicare Advantage plan', m.advantagePlan); take('advantage_contract', 'Advantage contract number', m.advantageContract); take('advantage_start', 'Advantage plan start', m.advantageStart ?? undefined, undefined, true); take('advantage_end', 'Advantage plan end', m.advantageEnd ?? undefined, undefined, true); take('part_d_plan', 'Part D plan', m.partDPlan); if (m.primaryToMedicare) patch.medicare_secondary = true; }
      if (medicare && s.qmb) { take('qmb_from', 'QMB from', s.qmb.from ?? a.serviceDate, undefined, true); take('qmb_to', 'QMB to', s.qmb.to, undefined, true); }
      const share = (kind: string) => (s.costShares ?? []).find((c) => c.kind === kind && (c.amount !== null || c.percent !== null));
      if (!type.startsWith('medi_cal')) { take('copay', 'Copay', share('copay')?.amount ?? null); take('deductible', 'Deductible', share('deductible')?.amount ?? null); const pct = share('coinsurance')?.percent; take('coinsurance_pct', 'Coinsurance (%)', pct === null || pct === undefined ? null : Math.round(pct * 10000) / 100); }
      if (s.otherPayers.length) patch.other_health_coverage = true; if (m && !medicare) patch.medicare_dual = true;
      patch.payer_facts = facts;
      if (medicare && m?.advantagePlan && type === 'medicare_b') { kinds.push('medicare_advantage'); said.push(`The member is in a Medicare Advantage plan, ${m.advantagePlan}. Check and bill that plan.`); }
      if (DSNP.test([m?.advantagePlan, s.planName, ...s.otherPayers.map((p) => p.name)].filter(Boolean).join(' '))) { kinds.push('dsnp'); said.push('The member may be in a dual eligible special needs plan. A member of one is generally not ECM-eligible through the Medi-Cal plan. Confirm with the plan.'); }
    }
    if (Object.keys(patch).length) await updateRecord(ctx, 'coverage', String(coverage.id), patch, { system: true });
    await settle(ctx, VERIFIED, [String(coverage.id)]);
  }
  if (a.status === 'unknown') { kinds.push('unclear'); said.push(str(a.check.headline)); }
  for (const c of a.changes.filter((x) => x.importance === 'important')) { kinds.push(c.type); said.push(c.type === 'share_of_cost' ? `${c.message} A member with a share of cost is generally outside ECM, except a long-term care share of cost. Confirm with the plan.` : c.message); }
  // Differences the comparison with the last answer already names are not listed twice.
  const extra = proposals.filter((p) => !(p.field === 'share_of_cost' && kinds.includes('share_of_cost')) && !(p.field === 'managed_care_plan' && kinds.includes('managed_care_plan_changed')));
  if (extra.length) { kinds.push('details'); said.push(`The payer has different details: ${extra.map((p) => p.label.toLowerCase()).join(', ')}.`); }
  if (definitive && type.startsWith('medi_cal')) { const c = await disagreement(ctx, String(member.id), payer, a); if (c) { kinds.push('conflict'); said.push(c); } }
  if (a.status === 'active' && !kinds.some((k) => ['conflict'].includes(k))) await settleUnverified(ctx, String(member.id), String(payer.id), str(a.check.headline));
  if (!kinds.length) return null;
  const change = await openChange(ctx, { memberId: String(member.id), coverageId: coverage ? String(coverage.id) : null, payerId: String(payer.id), checkId: a.check.id, source: a.source, kinds, summary: said, serviceDate: a.serviceDate, endedOn: a.status === 'inactive' || kinds.includes('coverage_end_date') ? s?.coverageEnd ?? null : null, proposals, fallbackAssigneeId: a.fallbackAssigneeId,
    newPlan: s?.medicare?.advantagePlan || a.changes.find((c) => ['plan_changed', 'managed_care_plan_changed', 'new_other_coverage'].includes(c.type))?.to || null });
  return change?.taskId ?? null;
}

/** The state and the plan answered about the same month and do not agree (ELIG-132). */
async function disagreement(ctx: Ctx, memberId: string, payer: Row, a: Answer): Promise<string | null> {
  const other = str(payer.type) === 'medi_cal_ffs' ? 'medi_cal_mcp' : 'medi_cal_ffs';
  const [r] = await query<{ status: string; plan: string | null; payer: string; service_date: string }>(
    `select c.status, c.managed_care_plan as plan, coalesce(p.short_name, p.name) as payer, to_char(c.service_date, 'YYYY-MM-DD') as service_date from o_eligibility_check c join o_payer p on p.id = c.payer_id
      where c.agency_id = $1 and c.member_id = $2 and ${finishedSql('c')} and p.type = $3 and c.status in ('active', 'inactive', 'not_found') and date_trunc('month', c.service_date) = date_trunc('month', $4::date) order by ${newestSql('c')} limit 1`, [ctx.agency.id, memberId, other, a.serviceDate]);
  if (!r) return null; const name = str(payer.short_name) || str(payer.name); const [state, plan] = other === 'medi_cal_ffs' ? [{ status: r.status, plan: r.plan, name: r.payer }, { status: a.status, name }] : [{ status: a.status, plan: a.summary?.managedCarePlan ?? null, name }, { status: r.status, name: r.payer }];
  if (state.status === 'active' && plan.status === 'active' && state.plan && !plain(state.plan).includes(plain(plan.name)) && !plain(plan.name).includes(plain(state.plan))) return `The state shows the plan ${state.plan}, and ${plan.name} says the member is enrolled there.`;
  if (state.status !== 'active' && plan.status === 'active') return `${plan.name} says the member is active, and the state says Medi-Cal is not.`;
  if (state.status === 'active' && plan.status !== 'active' && state.plan && plain(state.plan).includes(plain(plan.name))) return `The state shows the member in ${plan.name}, and the plan says the member is not active.`;
  return null;
}

/** Medi-Cal county codes (as returned in 271 answers) for the counties in the agency's county list. */
const COUNTY_BY_CODE: Record<string, string> = { '42': 'santa_barbara', '40': 'san_luis_obispo', '56': 'ventura', '15': 'kern', '19': 'los_angeles', '33': 'riverside', '36': 'san_bernardino', '30': 'orange', '37': 'san_diego', '27': 'monterey', '10': 'fresno' };
/** An active answer fills the dates and the county that are still empty. A date that differs is a coverage change, which a person decides. */
export async function fillFromAnswer(ctx: Ctx, check: RecordRow): Promise<void> {
  const county = COUNTY_BY_CODE[String(check.county_code ?? '').padStart(2, '0')]; const reason = `From eligibility answer ${String(check.number ?? '')}`.trim();
  if (typeof check.coverage_id === 'string') {
    const coverage = await getRecord(ctx, 'coverage', check.coverage_id, { system: true }).catch(ifMissing(null));
    if (coverage) {
      const patch: Row = {}; if (day(check.coverage_start) && !coverage.effective_date) patch.effective_date = day(check.coverage_start); if (day(check.coverage_end) && !coverage.end_date) patch.end_date = day(check.coverage_end); if (county && !coverage.county) patch.county = county;
      if (Object.keys(patch).length) await updateRecord(ctx, 'coverage', check.coverage_id, patch, { system: true, reason });
    }
  }
  const member = county ? await getRecord(ctx, 'member', String(check.member_id), { system: true }).catch(ifMissing(null)) : null;
  if (member && !member.county) await updateRecord(ctx, 'member', member.id, { county }, { system: true, reason: 'County from the eligibility answer' });
}
