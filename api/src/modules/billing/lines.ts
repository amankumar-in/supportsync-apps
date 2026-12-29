// Charges: created from signed notes, coded from the contract's rates, counted into units, then
// checked. A charge that cannot be billed yet is held with the reason; when the missing fact is
// supplied (the note is signed, coverage is verified, an authorization arrives) it is checked again.
import { settle } from '../../platform/facts.js';
import { UNITS, usesUnitsSql } from './authorization-units.js';
import { finishedSql, newestSql } from '../eligibility/latest.js';
import { holdersOf } from '../../platform/by-role.js';
import { taskLines } from '../../platform/task-lines.js';
import { hasAgreed, notTakingPart } from '../casework/engagement.js';
import { problemOf, syncBlockers } from './blockers.js';
import { closeTask } from '../clinical/common.js';
import { syncUnitEntries } from '../casework/auth-history.js';
import { priorClaims } from '../migration/project.js';
import { openFor } from '../platform-console/holdings.js';
import { addressFor } from '../benefits/service.js';
import { benefitOf } from '../benefits/rules.js';
import { programLimits } from '../programs/limits.js';
import { codingFacts, type CodingUse } from './coding-edits.js';
import { scopeWarning } from '../workforce/license.js';
import { agencyFindings } from './agency-checks.js';
import { ruleValues } from './charge-rules.js';
import { overlapKind } from './check-extras.js';
import { codeProblem } from '../clinical/icd10.js';
import { dropFlag, flagOutside, openFlagFor } from '../casework/auth-use.js';
import { answerCovers } from '../eligibility/order.js';
import { doubtOn } from '../eligibility/reviews.js';
import { dayIn, stillToCome } from '../../lib/agency-date.js';
import { count, usDays, usMonth } from '../../lib/words.js';
import { query, rehearse } from '../../db/client.js';
import { tagsSql } from '../../platform/sensitive.js';
import { inAgency, openTags } from '../../db/scope.js';
import { keepOrigin } from './restricted.js';
import { registerDdl } from '../../platform/ddl.js';
import { now } from '../../lib/clock.js';
import { assertCan, type Ctx } from '../../lib/context.js';
import { badRequest, HttpError, logFailure, needs } from '../../lib/errors.js';
import { fieldError } from '../../platform/actions.js';
import { agencyPicklists, validNpi } from '../../platform/engine.js';
import type { RecordRow } from '../../platform/types.js';
import { isEcmType } from '../casework/program-rules.js';
import { checkLine, codeProgramOf, codeStatus, CUSTODY_TYPES, csOptionsClash, csServiceOf, selectCode, selectRate, overridableCodes, type CodeRow, type LineFacts, type RateFacts, codeFields, lineCode, telehealthRuleMissing } from './checks.js';
import { filingStatus, filingTerms } from './deadlines.js';
import { applyVisit, evidenceMissing } from './visit-link.js';
import { medicareCoverageOn, medicareFacts, payerRule } from './medicare.js';
import { sameId } from '../eligibility/member-ids.js';
import { cinWarning } from '../../lib/cin.js';
import { familyOf, monthlyFacts, syncMonth } from './monthly-codes.js';
import { DHCS_CODE_SOURCE, dhcsServiceCodes } from './reference.js';
import { billingSettings, create, find, get, isoDate, logBilling, modifiersOf, n, round2, rows, staffFacts, today, update, type BillingSettings, type Row } from './store.js';
import { CODED, diagnosisFields, noteDiagnoses } from './note-codes.js';
import { standardMemberName } from './member-names.js';
import { refuseOutside } from './code-dates.js';
import { codingFrom, daysOfRule, providerFor, reportedOn, rulesOf, withoutAmounts } from './payer-rules.js';
import { computeUnits, isUnitRule, priceLine, REPORTED_ONLY, ruleNeedsMinutes, typedUnits, unitsDiffer, type PaymentBasis, type UnitRule } from './units.js';

const OPEN = ['ready', 'held', 'encounter_only'];

// ---------- Code library ----------

/** Gives a new agency the DHCS table to start from. Runs once; agencies then add, retire or change rows. */
export async function ensureServiceCodes(ctx: Ctx): Promise<number> {
  const existing = await query<{ count: number }>(`select count(*)::int as count from o_service_code where agency_id = $1`, [ctx.agency.id]);
  if (existing[0]!.count > 0) return 0;
  for (const row of dhcsServiceCodes) {
    const called = standardMemberName(row as never); await create(ctx, 'service_code', { ...row, member_name: called?.[0] ?? null, member_name_es: called?.[1] ?? null, source: DHCS_CODE_SOURCE, effective_from: '2026-01-01', status: 'active', standard: true });
  }
  return dhcsServiceCodes.length;
}

export async function loadCodes(ctx: Ctx): Promise<CodeRow[]> {
  await ensureServiceCodes(ctx);
  const list = await rows(ctx, 'service_code', 'true');
  return list.map((r) => ({
    code: r.code, modifiers: [r.modifier_1, r.modifier_2].filter(Boolean), staff_classification: r.staff_classification ?? null, telehealth: Boolean(r.telehealth), outreach: Boolean(r.outreach),
    auto_select: Boolean(r.auto_select), unit_rule: r.unit_rule ?? null, program_type: r.program_type ?? null, active: r.status !== 'inactive',
    name: r.name ?? null, unit_basis: r.unit_basis ?? null, amount_required: Boolean(r.amount_required), standard: Boolean(r.standard), variation_payer_id: r.variation_payer_id ?? null, variation_confirmed: Boolean(r.variation_payer_id && String(r.variation_confirmation ?? '').trim()),
    effective_from: r.effective_from ?? null, effective_to: r.effective_to ?? null, source: r.source ?? null,
  }));
}

const toRate = (r: Row): RateFacts => ({
  id: r.id, service_code: r.service_code || r.revenue_code || '', revenue_code: r.revenue_code ?? null, modifiers: modifiersOf(r), staff_classification: r.staff_classification ?? null, telehealth: Boolean(r.telehealth), outreach: Boolean(r.outreach),
  amount: r.amount === null || r.amount === undefined ? null : Number(r.amount), charge_amount: r.charge_amount === null || r.charge_amount === undefined ? null : Number(r.charge_amount),
  payment_basis: r.payment_basis ?? 'per_unit', max_units_per_day: r.max_units_per_day ?? null, max_units_per_month: r.max_units_per_month ?? null, effective_from: r.effective_from, effective_to: r.effective_to ?? null,
});

async function contractRates(ctx: Ctx, contractId: string): Promise<RateFacts[]> {
  return (await rows(ctx, 'rate', 't.contract_id = $2', [contractId])).map(toRate);
}

/** The contract in force for a payer on a date, preferring one written for the program. */
export async function resolveContract(ctx: Ctx, payerId: string, programId: string | null, date: string): Promise<Row | null> {
  const list = await rows(ctx, 'payer_contract', `t.payer_id = $2 and coalesce(t.status, 'active') = 'active' and t.effective_from <= $3 and (t.effective_to is null or t.effective_to >= $3) and (t.program_id is null or t.program_id = $4)`, [payerId, date, programId], 'order by (t.program_id is not null) desc, t.effective_from desc');
  return list[0] ?? null;
}

/** Medi-Cal pays after every other health coverage (BILL-198), except for ECM and Community Supports, which only Medi-Cal covers. */
const OTHER_FIRST = `(select coalesce(p.type, '') in ('medi_cal_mcp', 'medi_cal_ffs') from o_payer p where p.id = t.payer_id)`;
export const mediCalOnly = (programType: unknown): boolean => programType === 'cs' || isEcmType(programType);
/** The coverage in force on a date, first payer first. Without a payer, `service` says which program it is for: Medi-Cal then comes after other coverage. */
export async function resolveCoverage(ctx: Ctx, memberId: string, date: string, payerId?: string | null, service?: { programType: unknown }): Promise<Row | null> {
  const last = !payerId && service && !mediCalOnly(service.programType) ? `(${OTHER_FIRST} or (select coalesce(p.type, '') in ('grant', 'county', 'self_pay') from o_payer p where p.id = t.payer_id)) asc, ` : '';
  const list = await rows(ctx, 'coverage', `t.member_id = $2 and coalesce(t.status, 'active') = 'active' and t.effective_date <= $3 and (t.end_date is null or t.end_date >= $3) and ($4::uuid is null or t.payer_id = $4)`, [memberId, date, payerId ?? null], `order by ${last}coalesce(t.rank, 1) asc, t.effective_date desc`);
  return list[0] ?? null;
}

/** The coverage a new check or referral belongs to: the one in force, or one on file that has not ended and still waits for its dates. An ended one never counts. */
export async function openCoverage(ctx: Ctx, memberId: string, payerId: string, date: string): Promise<Row | null> {
  return (await resolveCoverage(ctx, memberId, date, payerId))
    ?? (await rows(ctx, 'coverage', `t.member_id = $2 and t.payer_id = $3 and coalesce(t.status, 'active') = 'active' and (t.end_date is null or t.end_date >= $4)`, [memberId, payerId, date], 'order by coalesce(t.rank, 1) asc, t.created_at limit 1'))[0] ?? null;
}

const unitRuleFor = (contract: Row | null, rate: RateFacts | null, codeRow: CodeRow | null): { rule: UnitRule | null; from: string } => {
  if (rate?.payment_basis === 'per_encounter') return { rule: 'encounter', from: 'rate' };
  if (rate?.payment_basis === 'per_diem') return { rule: 'per_day', from: 'rate' };
  if (isUnitRule(contract?.unit_rule)) return { rule: contract!.unit_rule, from: 'contract' };
  if (!contract && isUnitRule(codeRow?.unit_rule)) return { rule: codeRow!.unit_rule as UnitRule, from: 'code library' };
  return { rule: null, from: 'none' };
};

/** The days a charge covers, first and last included. */
const daysOf = (line: Row): number => { const from = isoDate(line.service_date); const to = isoDate(line.service_to); return from && to && to > from ? Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000) + 1 : 1; };
const CASE_RATES = ['case_rate_month', 'case_rate_authorization'];
/** The charge that already carries this period's case rate payment, or null when this one would. */
async function caseRateCounted(ctx: Ctx, line: Row, contractId: string, basis: string = 'case_rate_month'): Promise<string | null> {
  if (basis === 'case_rate_authorization') {
    // Paid once per member per authorization: another charge under the same authorization (or, with none on the line,
    // another charge of the same kind for the member under this contract) already carries the money.
    const found = await query<{ id: string }>(
      `select t.id from o_service_line t where t.agency_id = $1 and t.deleted_at is null and t.member_id = $2 and t.contract_id = $3
          and (($4::uuid is not null and t.authorization_id = $4) or ($4::uuid is null and t.authorization_id is null and coalesce(t.is_outreach, false) = $5))
          and t.status <> 'non_billable' and coalesce(t.encounter_only, false) = false and coalesce(t.expected, 0) > 0 and ($6::uuid is null or t.id <> $6) limit 1`,
      [ctx.agency.id, line.member_id, contractId, line.authorization_id ?? null, Boolean(line.is_outreach), line.id ?? null],
    );
    return found[0]?.id ?? null;
  }
  // Outreach is paid on its own terms (a one-time amount under an outreach authorization), so an outreach charge never
  // uses up the month's payment for services, nor the other way round.
  const month = String(line.service_date).slice(0, 7);
  const found = await query<{ id: string }>(
    `select t.id from o_service_line t where t.agency_id = $1 and t.deleted_at is null and t.member_id = $2 and t.contract_id = $3 and to_char(t.service_date, 'YYYY-MM') = $4
        and coalesce(t.is_outreach, false) = $6 and t.status <> 'non_billable' and coalesce(t.encounter_only, false) = false and coalesce(t.expected, 0) > 0 and ($5::uuid is null or t.id <> $5) limit 1`,
    [ctx.agency.id, line.member_id, contractId, month, line.id ?? null, Boolean(line.is_outreach)],
  );
  return found[0]?.id ?? null;
}

// ---------- Checking ----------

/** May this charge carry the case rate? The contract says what the payment starts with; until somebody records it, the first service carries it. */
async function startsCaseRate(ctx: Ctx, contract: Row, line: Row): Promise<boolean> {
  if (contract.case_rate_trigger === 'first_in_person') return !line.telehealth && ['in_person', 'street'].includes(String(line.contact_method ?? ''));
  if (contract.case_rate_trigger === 'member_reached' && line.outreach_attempt_id) return REACHED.includes(String((await find(ctx, 'outreach_attempt', line.outreach_attempt_id))?.outcome ?? ''));
  return true;
}
/** Whether a case rate is already counted on another charge (`on`), or this charge cannot carry it. */
async function caseRateOf(ctx: Ctx, line: Row, contract: Row, basis: string): Promise<{ on: string | null; counted: boolean }> {
  if (!CASE_RATES.includes(basis)) return { on: null, counted: false };
  const on = await caseRateCounted(ctx, line, String(contract.id), basis); return { on, counted: on !== null || !(await startsCaseRate(ctx, contract, line)) };
}
/** The other charges of the month, or of the authorization, name the charge that carries their payment. */
async function linkCaseRate(ctx: Ctx, line: Row, contract: Row, basis: string): Promise<void> {
  const same = basis === 'case_rate_authorization' ? `(($5::uuid is not null and authorization_id = $5) or ($5::uuid is null and authorization_id is null))` : `to_char(service_date, 'YYYY-MM') = to_char($5::date, 'YYYY-MM')`;
  await query(`update o_service_line set case_rate_line_id = $4 where agency_id = $1 and deleted_at is null and member_id = $2 and contract_id = $3 and id <> $4 and encounter_only = true and status <> 'non_billable' and coalesce(is_outreach, false) = $6 and case_rate_line_id is distinct from $4 and rate_id in (select id from o_rate where agency_id = $1 and payment_basis = $7) and ${same}`,
    [ctx.agency.id, line.member_id, contract.id, line.id, basis === 'case_rate_authorization' ? line.authorization_id ?? null : line.service_date, Boolean(line.is_outreach), basis]);
}

/**
 * Units when the contract adds up the minutes of a day (per member, code and modifiers): each contact gets the units its minutes add to those before it,
 * so the charges of the day together come to the units of the day's total. A contact already on a claim counts before this one, whatever its time.
 */
async function dayUnits(ctx: Ctx, line: Row, rule: UnitRule): Promise<{ units: number; explanation: string; on: string | null } | null> {
  const same = (await rows(ctx, 'service_line', `t.member_id = $2 and t.service_date = $3 and t.id <> $4 and t.contract_id = $5 and t.minutes is not null and t.voided_at is null and (t.status <> 'non_billable' or t.non_billable_by is null)`, [line.member_id, line.service_date, line.id, line.contract_id]))
    .filter((o) => lineCode(o) === lineCode(line) && modifiersOf(o).sort().join() === modifiersOf(line).sort().join());
  const at = (o: Row) => `${String(o.start_time ?? '99:99')}|${new Date(o.created_at as string).toISOString()}|${String(o.number)}`;
  const before = same.filter((o) => o.claim_id || at(o) < at(line)); if (!before.length) return null;
  const earlier = before.reduce((sum, o) => sum + n(o.minutes), 0); const own = n(line.minutes);
  const upTo = computeUnits(rule, earlier + own).units; const units = Math.max(0, upTo - computeUnits(rule, earlier).units);
  return { units, explanation: `${count(earlier + own, 'minute')} on this day so far come to ${count(upTo, 'unit')}; ${count(units, 'unit')} on this charge.`, on: units ? null : before.map((o) => String(o.number)).join(', ') };
}

async function safeHoldReason(ctx: Ctx, value: string | null): Promise<string | null> {
  if (!value) return null;
  const list = (await agencyPicklists(ctx.agency.id)).find((p) => p.key === 'hold_reason');
  const options = list?.options ?? [];
  return options.some((o) => o.value === value && o.active !== false) ? value : options.some((o) => o.value === 'other' && o.active !== false) ? 'other' : null;
}

/** Units used come from the charges that count, and from what a prior system had used (authorization-units.ts). */
export async function recomputeAuthorization(ctx: Ctx, authorizationId: string | null | undefined): Promise<void> { await settle(ctx, UNITS, [authorizationId]); }

/** Runs every rule on one charge and saves the result. Charges already on a claim are left alone. */
/** Codes a charge that was captured without a code, from its note and the signer's current staff type. Leaves it as it is if a code still cannot be chosen. */
async function recodeFromNote(ctx: Ctx, line: RecordRow): Promise<RecordRow> {
  const note = await find(ctx, 'note', line.note_id);
  if (!note) return line;
  const date = String(line.service_date);
  const staff = await staffFacts(ctx, line.rendering_user_id);
  const written = note.author_classification === 'clinical' || note.author_classification === 'non_clinical' ? String(note.author_classification) : null;
  const classification = written ?? staff?.classification ?? null;
  const program = await find(ctx, 'program', line.program_id);
  const contract = (await find(ctx, 'payer_contract', line.contract_id)) ?? (line.payer_id ? await resolveContract(ctx, String(line.payer_id), (line.program_id as string) ?? null, date) : null);
  const codes = await loadCodes(ctx);
  const coding = { date, classification, telehealth: Boolean(line.telehealth), outreach: Boolean(line.is_outreach), code: (note.service_code as string) ?? null, modifiers: splitModifiers(note.modifiers), programType: (program?.type as string) ?? null };
  const chosen = selectRate(contract ? await contractRates(ctx, contract.id) : [], coding);
  const codeRow = chosen.rate ? null : selectCode(codes, coding);
  const code = chosen.rate?.service_code ?? codeRow?.code ?? coding.code ?? null;
  if (!code) return line;
  const modifiers = chosen.rate?.modifiers ?? codeRow?.modifiers ?? coding.modifiers;
  const minutes = line.minutes === null || line.minutes === undefined ? null : Number(line.minutes);
  const { rule } = unitRuleFor(contract, chosen.rate, codeRow);
  const unitResult = rule ? computeUnits(rule, minutes) : null;
  await update(ctx, 'service_line', String(line.id), {
    ...codeFields(code), modifier_1: modifiers[0] ?? null, modifier_2: modifiers[1] ?? null, modifier_3: modifiers[2] ?? null, modifier_4: modifiers[3] ?? null, rate_id: chosen.rate?.id ?? null, contract_id: contract?.id ?? null,
    staff_classification: classification, rendering_npi: staff?.npi && validNpi(staff.npi) ? staff.npi : null, ...(unitResult && !unitResult.needsMinutes ? { units: unitResult.units, unit_rule_used: unitResult.explanation.slice(0, 250) } : {}),
  }, `Coded after the staff type was set: ${[code, ...modifiers].join(' ')}`);
  return get(ctx, 'service_line', String(line.id));
}

/** Codes an outreach charge that was captured without a code (staff type unknown at the time). */
async function recodeOutreach(ctx: Ctx, line: RecordRow): Promise<RecordRow> {
  const staff = await staffFacts(ctx, line.rendering_user_id);
  if (!staff?.classification) return line;
  const date = String(line.service_date);
  const program = await find(ctx, 'program', line.program_id);
  const contract = (await find(ctx, 'payer_contract', line.contract_id)) ?? (line.payer_id ? await resolveContract(ctx, String(line.payer_id), (line.program_id as string) ?? null, date) : null);
  const coding = { date, classification: staff.classification, telehealth: Boolean(line.telehealth), outreach: true, code: null, modifiers: [] as string[], programType: (program?.type as string) ?? null };
  const chosen = selectRate(contract ? await contractRates(ctx, contract.id) : [], coding);
  const codeRow = chosen.rate ? null : selectCode(await loadCodes(ctx), coding);
  const code = chosen.rate?.service_code ?? codeRow?.code ?? null;
  if (!code) return line;
  const modifiers = chosen.rate?.modifiers ?? codeRow?.modifiers ?? [];
  await update(ctx, 'service_line', String(line.id), { ...codeFields(code), modifier_1: modifiers[0] ?? null, modifier_2: modifiers[1] ?? null, modifier_3: modifiers[2] ?? null, modifier_4: modifiers[3] ?? null, rate_id: chosen.rate?.id ?? null, staff_classification: staff.classification }, `Coded after the staff type was set: ${[code, ...modifiers].join(' ')}`);
  return get(ctx, 'service_line', String(line.id));
}

/**
 * Prices a charge again from the contract's rate for its current code, modifiers and units (charge and expected
 * payment). Used after a correction on a draft claim, where the full recheck does not run. A price typed by hand stays.
 */
/**
 * The agency's own standard charge for a code and modifiers on a date, when its charge policy is the fee schedule
 * (BILL-013, following Tebra's practice fee schedule): the row with the same modifiers first, then the code alone.
 */
export async function feeFor(ctx: Ctx, code: string | null, modifiers: string[], date: string): Promise<{ amount: number; id: string } | null> {
  if (!code) return null;
  const found = await rows(ctx, 'fee_schedule_item', `t.service_code = $2 and t.effective_from <= $3 and (t.effective_to is null or t.effective_to >= $3)`, [code, date], 'order by t.effective_from desc');
  const mods = (r: Row) => [r.modifier_1, r.modifier_2, r.modifier_3, r.modifier_4].filter(Boolean).map(String).sort().join(' ');
  const want = [...modifiers].sort().join(' ');
  const row = found.find((r) => mods(r) === want) ?? found.find((r) => mods(r) === '');
  return row ? { amount: n(row.amount), id: String(row.id) } : null;
}

/** The billed charge rate: the fee schedule when the agency bills it, else the contract's billed charge or rate. */
async function chargeRateFor(ctx: Ctx, line: Row, rate: Row, date: string): Promise<{ chargeRate: number | null; source: 'contract' | 'fee_schedule' | 'fee_schedule_missing' }> {
  if (billingSettings(ctx).chargePolicy !== 'fee_schedule') return { chargeRate: (rate.charge_amount as number | null) ?? null, source: 'contract' };
  const fee = await feeFor(ctx, (line.service_code as string) ?? null, modifiersOf(line), date);
  return fee ? { chargeRate: fee.amount, source: 'fee_schedule' } : { chargeRate: (rate.charge_amount as number | null) ?? null, source: 'fee_schedule_missing' };
}

/** What the contract gives for a charge as it stands now. Null without a contract, a code or a rate. Nothing is saved. */
export async function priceOf(ctx: Ctx, line: Row): Promise<{ charge: number | null; expected: number | null; rateId: string; contractId: string; source: string } | null> {
  const keyCode = lineCode(line); if (!keyCode) return null; const date = String(isoDate(line.service_date));
  const contract = (await find(ctx, 'payer_contract', line.contract_id)) ?? (line.payer_id ? await resolveContract(ctx, String(line.payer_id), (line.program_id as string) ?? null, date) : null); if (!contract) return null;
  const rates = await contractRates(ctx, contract.id); const facts = { date, code: String(keyCode), classification: (line.staff_classification as string) ?? null, telehealth: Boolean(line.telehealth), outreach: Boolean(line.is_outreach) }; const all = modifiersOf(line);
  // A modifier that the payer's own rule added is not part of the contract's rate.
  const added = new Set((await rulesOf(ctx, line.payer_id, contract.id, date)).flatMap((r) => String(r.modifiers ?? '').split(/\s+/)).filter(Boolean));
  const rate = selectRate(rates, { ...facts, modifiers: all }).rate ?? (all.some((m) => added.has(m)) ? selectRate(rates, { ...facts, modifiers: all.filter((m) => !added.has(m)) }).rate : null); if (!rate) return null;
  const counted = await caseRateOf(ctx, line, contract, rate.payment_basis); const billed = await chargeRateFor(ctx, line, rate as unknown as Row, date);
  const price = priceLine({ rate: rate.amount, chargeRate: billed.chargeRate, basis: rate.payment_basis as PaymentBasis, units: n(line.units), caseRateAlreadyCounted: counted.counted });
  return { charge: price.charge, expected: price.expected, rateId: rate.id, contractId: String(contract.id), source: billed.source };
}
export async function repriceLine(ctx: Ctx, lineId: string): Promise<RecordRow> {
  const line = await get(ctx, 'service_line', lineId);
  const overrides: string[] = Array.isArray(line.overrides) ? (line.overrides as Row[]).map((o) => (typeof o === 'string' ? o : String(o.code))) : [];
  if (overrides.includes('manual_price') || !lineCode(line)) return line;
  if (!line.contract_id && !(line.payer_id && await resolveContract(ctx, String(line.payer_id), (line.program_id as string) ?? null, String(line.service_date)))) return line;
  const price = await priceOf(ctx, line);
  if (!price) return update(ctx, 'service_line', lineId, { rate_id: null, charge: null, expected: null, balance: null }, 'No contract rate matches the corrected code');
  const units = n(line.units);
  return update(ctx, 'service_line', lineId, {
    rate_id: price.rateId, contract_id: price.contractId, charge: price.charge, expected: price.expected, charge_source: price.source,
    balance: price.charge === null ? null : round2(price.charge - n(line.paid) - n(line.adjusted) - n(line.written_off)),
  }, `Priced again: ${units} ${units === 1 ? 'unit' : 'units'} at the contract rate`);
}

export interface PlannedVisit { member_id: string; staff_id: string | null; program_id: string | null; episode_id: string | null; payer_id: string | null; date: string; minutes: number; telehealth: boolean; service_code: string | null; self_pay: boolean; /** How the contact took place. With it the payer's own rules add their modifiers, as they do on the charge. */ contact_method?: string | null }
/** What a booked visit would be billed as, by the same choice of code, units and price as a signed note. Nothing is saved. `cache` is shared between the visits of one forecast. */
export async function projectVisit(ctx: Ctx, v: PlannedVisit, cache: Map<string, unknown>) {
  const once = async <T,>(key: string, make: () => Promise<T>): Promise<T> => { if (!cache.has(key)) cache.set(key, await make()); return cache.get(key) as T; };
  const episode = v.episode_id ? await once(`e${v.episode_id}`, () => find(ctx, 'episode', v.episode_id)) : null;
  const programId = v.program_id ?? (episode?.program_id as string) ?? null; const program = programId ? await once(`p${programId}`, () => find(ctx, 'program', programId)) : null;
  const wanted = v.payer_id ?? (episode?.payer_id as string) ?? null;
  const coverage = await once(`c${v.member_id}|${v.date}|${wanted ?? mediCalOnly(program?.type)}`, () => resolveCoverage(ctx, v.member_id, v.date, wanted, { programType: program?.type })); const payerId = wanted ?? (coverage?.payer_id as string) ?? null;
  const payer = payerId ? await once(`y${payerId}`, () => find(ctx, 'payer', payerId)) : null;
  const out = { code: v.service_code, modifiers: [] as string[], units: null as number | null, payer: (payer?.name as string) ?? null, contract_id: null as string | null, monthly: false, charge: null as number | null, expected: null as number | null, missing: null as string | null };
  if (v.self_pay) return { ...out, payer: 'Self-pay', missing: 'Self-pay' };
  if (!payerId) return { ...out, missing: 'No coverage on this date' };
  const contract = await once(`k${payerId}|${programId}|${v.date}`, () => resolveContract(ctx, payerId, programId, v.date)); if (!contract) return { ...out, missing: 'No contract' };
  const staff = v.staff_id ? await once(`s${v.staff_id}`, () => staffFacts(ctx, v.staff_id)) : null; const codes = await once('codes', () => loadCodes(ctx));
  const coding = { date: v.date, classification: staff?.classification ?? null, telehealth: v.telehealth, outreach: false, code: v.service_code, modifiers: [] as string[], programType: (program?.type as string) ?? null };
  const chosen = selectRate(await once(`r${contract.id}`, () => contractRates(ctx, contract.id)), coding); const codeRow = chosen.rate ? null : selectCode(codes, coding); const code = chosen.rate?.service_code ?? codeRow?.code ?? v.service_code;
  const own = chosen.rate?.modifiers ?? codeRow?.modifiers ?? [];
  // The payer's rules (telehealth by phone or video, a modifier it always wants) are part of the code the charge gets: without them the note showed another code than its charge.
  const ruled = v.contact_method === undefined ? [] : codingFrom(await once(`u${payerId}|${contract.id}|${v.date}`, () => rulesOf(ctx, payerId, String(contract.id), v.date)), { contact_method: v.contact_method, telehealth: v.telehealth, service_code: code }).modifiers;
  const priced = { ...out, contract_id: String(contract.id), code, modifiers: [...new Set([...own, ...ruled])] };
  if (!code) return { ...priced, missing: staff && !staff.classification ? 'No staff classification' : 'No procedure code' }; if (!chosen.rate || chosen.rate.amount === null) return { ...priced, missing: 'No rate' };
  const { rule } = unitRuleFor(contract, chosen.rate, codeRow); const units = rule ? computeUnits(rule, v.minutes) : null; if (!units || units.needsMinutes) return { ...priced, missing: 'No unit rule' };
  const billed = await chargeRateFor(ctx, { service_code: code, modifier_1: priced.modifiers[0], modifier_2: priced.modifiers[1], modifier_3: priced.modifiers[2], modifier_4: priced.modifiers[3] }, chosen.rate as unknown as Row, v.date);
  const price = priceLine({ rate: chosen.rate.amount, chargeRate: billed.chargeRate, basis: chosen.rate.payment_basis as PaymentBasis, units: units.units, caseRateAlreadyCounted: false });
  return { ...priced, units: units.units, charge: price.charge, expected: price.expected, monthly: CASE_RATES.includes(chosen.rate.payment_basis) };
}

/**
 * The codes to offer for a service in a program (BILL-068). For Community Supports only the rows of the contracted
 * service: the program's own service, and only the options a contract in force on the date has a rate for.
 */
export async function codeOptions(ctx: Ctx, input: { programId?: string | null; episodeId?: string | null; payerId?: string | null; date: string }) {
  const episode = input.episodeId ? await find(ctx, 'episode', input.episodeId) : null;
  const program = await find(ctx, 'program', input.programId ?? (episode?.program_id as string) ?? null);
  const codes = (await loadCodes(ctx)).filter((c) => c.active);
  const show = (c: CodeRow) => ({ code: c.code, modifiers: c.modifiers, name: c.name ?? '', unit: c.unit_basis ?? '', amount_required: Boolean(c.amount_required) });
  if (!program) return { program_type: null, restricted: false, options: codes.map(show), note: null };
  const ofType = codes.filter((c) => !c.program_type || c.program_type === codeProgramOf(String(program.type ?? '')));
  if (program.type !== 'cs') return { program_type: String(program.type), restricted: false, options: ofType.map(show), note: null };
  const service = csServiceOf(String(program.name));
  const forService = ofType.filter((c) => c.program_type === 'cs' && (csServiceOf(c.name) === service || c.outreach));
  const contracts = (await rows(ctx, 'payer_contract', `t.status = 'active' and t.effective_from <= $2 and (t.effective_to is null or t.effective_to >= $2) and (t.program_id = $3 or t.program_id is null) and ($4::uuid is null or t.payer_id = $4)`, [input.date, program.id, input.payerId ?? null]));
  const rates = (await Promise.all(contracts.map((c) => contractRates(ctx, String(c.id))))).flat().filter((r) => r.effective_from <= input.date && (!r.effective_to || r.effective_to >= input.date));
  const contracted = forService.filter((c) => rates.some((r) => r.service_code === c.code && sameModifiers(r.modifiers, c.modifiers)));
  const note = !forService.some((c) => !c.outreach) ? `DHCS hasn't published a procedure code for ${program.name}. The contact is still recorded, and billing holds it until DHCS publishes a code or the plan confirms one in writing.`
    : !contracted.length ? `No code for ${program.name} has a rate on a contract in effect on this date. Leave the code blank. Billing adds the rate under Payer contracts and rates.` : null;
  return { program_type: 'cs', restricted: true, options: contracted.map(show), note };
}

const sameModifiers = (a: string[], b: string[]) => a.length === b.length && a.every((m) => b.includes(m));

export interface AuthLimit { per: 'day' | 'week' | 'month' | 'amount'; max: number; used: number; needs: number }
/** What other charges already used of one authorization, prior system included, and which of the plan's limits this charge would pass. A week runs from Sunday to Saturday. */
async function authorizationUse(ctx: Ctx, a: Row, c: { id: string; date: string; units: number; amount: number | null }): Promise<{ used: number; over: AuthLimit[] }> {
  const weekStart = new Date(Date.parse(`${c.date}T00:00:00Z`) - new Date(`${c.date}T00:00:00Z`).getUTCDay() * 86_400_000).toISOString().slice(0, 10); const weekEnd = new Date(Date.parse(`${weekStart}T00:00:00Z`) + 6 * 86_400_000).toISOString().slice(0, 10);
  const [r] = await query<{ used: number; d: number; w: number; m: number; money: number }>(
    `select coalesce(sum(units), 0)::float as used, coalesce(sum(units) filter (where service_date = $4::date), 0)::float as d, coalesce(sum(units) filter (where service_date between $5::date and $6::date), 0)::float as w,
        coalesce(sum(units) filter (where to_char(service_date, 'YYYY-MM') = $7), 0)::float as m, coalesce(sum(coalesce(expected, charge)), 0)::float as money
      from o_service_line l where agency_id = $1 and authorization_id = $2 and ${usesUnitsSql('l')} and id <> $3`,
    [ctx.agency.id, a.id, c.id, c.date, weekStart, weekEnd, c.date.slice(0, 7)]);
  const over: AuthLimit[] = []; const test = (per: AuthLimit['per'], max: unknown, used: number, needs: number) => { if (max !== null && max !== undefined && round2(used + needs) > Number(max)) over.push({ per, max: Number(max), used, needs }); };
  test('day', a.max_per_day, r!.d, c.units); test('week', a.max_per_week, r!.w, c.units); test('month', a.max_per_month, r!.m, c.units); if (c.amount !== null) test('amount', a.amount_authorized, r!.money, c.amount);
  return { used: r!.used + n(a.units_used_prior), over };
}
/** The plan approved the service for one provider, by NPI or by name, and the charge names another. A name can be written in several ways, so only a different NPI is certain. */
async function providerMismatch(ctx: Ctx, a: Row, line: Row): Promise<{ approved: string; certain: boolean } | null> {
  const approved = String(a.approved_provider ?? '').trim(); if (!approved) return null;
  const { provider: b } = await providerFor(ctx, await find(ctx, 'payer_contract', line.contract_id), String(line.service_date), line);
  const [u] = line.rendering_user_id ? await query<{ name: string }>('select name from "user" where id = $1', [line.rendering_user_id]) : [];
  const npi = approved.match(/\b\d{10}\b/)?.[0]; const npis = [line.rendering_npi, b?.npi].filter(Boolean).map(String); if (npi) return npis.includes(npi) || !npis.length ? null : { approved, certain: true };
  const words = (v: unknown) => new Set(String(v ?? '').toLowerCase().split(/[^a-z]+/).filter((x) => x.length > 2)); const wanted = words(approved); if (!wanted.size) return null;
  const same = [u?.name, b?.legal_name, b?.name, ctx.agency.name].some((v) => { const have = words(v); return have.size > 0 && ([...wanted].every((x) => have.has(x)) || [...have].every((x) => wanted.has(x))); });
  return same ? null : { approved, certain: false };
}

/** The code library's rows for this code end before, or start after, the date of service (BILL-047). Null when one covers it, or when the code is not there at all. */
function editionGap(codes: CodeRow[], code: string | null, modifiers: string[], date: string): LineFacts['edition'] {
  const mine = codes.filter((c) => c.active && c.code === code && sameModifiers(c.modifiers, modifiers));
  if (!mine.length || mine.some((c) => (!c.effective_from || c.effective_from <= date) && (!c.effective_to || c.effective_to >= date))) return null;
  return { from: mine[0]!.effective_from ?? null, to: mine[0]!.effective_to ?? null, source: mine[0]!.source ?? null };
}

const AUTH_HOLDS: Record<string, 'none' | 'dates' | 'units' | 'pending'> = { no_authorization: 'none', outside_authorization_dates: 'dates', authorization_units_used_up: 'units', pending_authorization: 'pending' };
const STREAMLINED = 'Streamlined, no authorization required';
export async function recheckLine(ctx: Ctx, lineId: string): Promise<RecordRow> {
  let line = await get(ctx, 'service_line', lineId);
  if (!OPEN.includes(String(line.status)) || line.claim_id) return line;
  if (!lineCode(line) && line.note_id) line = await recodeFromNote(ctx, line);
  else if (!lineCode(line) && line.outreach_attempt_id) line = await recodeOutreach(ctx, line);
  const keyCode = lineCode(line);
  const settings = billingSettings(ctx);
  const date = String(line.service_date);
  const codes = await loadCodes(ctx);
  const note = await find(ctx, 'note', line.note_id);
  const payer = await find(ctx, 'payer', line.payer_id);
  const overrides: string[] = Array.isArray(line.overrides) ? (line.overrides as Row[]).map((o) => (typeof o === 'string' ? o : String(o.code))) : [];
  const manualPrice = overrides.includes('manual_price');

  let contract: Row | null = (await find(ctx, 'payer_contract', line.contract_id)) ?? (payer ? await resolveContract(ctx, payer.id, (line.program_id as string) ?? null, date) : null);
  if (contract && (contract.effective_from > date || (contract.effective_to && contract.effective_to < date))) contract = payer ? await resolveContract(ctx, payer.id, (line.program_id as string) ?? null, date) : null;
  // The payer's recorded rules in effect on the date. A modifier they added is no part of what the contract and the code library list, so it is left out where those are looked up.
  const payerRules = payer ? await rulesOf(ctx, payer.id, contract?.id ?? null, date) : [];
  // What the agency's own published rules fill in (charge-rules.ts) counts the same way; the payer's rule stands before it.
  const own = overrides.includes('manual_coding') ? { modifiers: [], pos: null, by: [] } : await ruleValues(ctx, line);
  const added = new Set([...own.modifiers, ...payerRules.flatMap((r) => (['required_modifier', 'incident_to', 'telehealth_video', 'telehealth_audio'].includes(String(r.kind)) ? String(r.modifiers ?? '').split(/\s+/) : [])).filter(Boolean)]);
  const carried = modifiersOf(line);
  const modifiers = carried.some((m) => added.has(m)) && line.service_code && codeStatus(codes, String(line.service_code), carried) === 'unlisted_modifiers' ? carried.filter((m) => !added.has(m)) : carried;
  const rates = contract ? await contractRates(ctx, contract.id) : [];
  let rate = rates.find((r) => r.id === line.rate_id && r.effective_from <= date && (!r.effective_to || r.effective_to >= date)) ?? null;
  if (!rate && keyCode) rate = selectRate(rates, { date, code: String(keyCode), modifiers, classification: (line.staff_classification as string) ?? null, telehealth: Boolean(line.telehealth), outreach: Boolean(line.is_outreach) }).rate;
  const codeRow = line.service_code ? codes.find((c) => c.code === line.service_code && c.modifiers.length === modifiers.length && c.modifiers.every((m) => modifiers.includes(m))) ?? null : null;

  // Units and price are worked out again so a contract or rate fixed after capture takes effect.
  const { rule, from } = unitRuleFor(contract, rate, codeRow);
  const patch: Row = {};
  let units = n(line.units);
  let unitsResult = { needsMinutes: false, notReportable: false }; let countedIn: string | null = null;
  if (rule && !overrides.includes('manual_units')) {
    const result = computeUnits(rule, line.minutes === null || line.minutes === undefined ? null : Number(line.minutes));
    unitsResult = result;
    if (!result.needsMinutes) { units = result.units; patch.units = units; patch.unit_rule_used = `${result.explanation} Rule from the ${from}.`.slice(0, 250); }
    else if (ruleNeedsMinutes(rule) && units > 0) unitsResult = { needsMinutes: false, notReportable: false };
    if (contract?.unit_aggregation === 'day_sum' && ruleNeedsMinutes(rule) && !result.needsMinutes) {
      const day = await dayUnits(ctx, { ...line, contract_id: contract.id }, rule);
      if (day) { units = day.units; countedIn = day.on; unitsResult = { needsMinutes: false, notReportable: !day.units }; patch.units = units; patch.unit_rule_used = `${day.explanation} Rule from the ${from}.`.slice(0, 250); }
    }
  }
  let encounterOnly = Boolean(line.encounter_only);
  if (rate && !manualPrice) {
    const counted = contract ? await caseRateOf(ctx, line, contract, rate.payment_basis) : { on: null, counted: false };
    const billed = await chargeRateFor(ctx, line, rate, date);
    const price = priceLine({ rate: rate.amount, chargeRate: billed.chargeRate, basis: rate.payment_basis as PaymentBasis, units, caseRateAlreadyCounted: counted.counted }); patch.case_rate_line_id = price.encounterOnly ? counted.on : null;
    patch.charge = price.charge; patch.expected = price.expected; patch.charge_source = billed.source; encounterOnly = price.encounterOnly;
    patch.balance = price.charge === null ? null : round2(price.charge - n(line.paid) - n(line.adjusted));
  }

  const coverage = (await find(ctx, 'coverage', line.coverage_id)) ?? (payer ? await resolveCoverage(ctx, String(line.member_id), date, payer.id) : null);
  const coverageActive = Boolean(coverage && coverage.effective_date <= date && (!coverage.end_date || (coverage.end_date as string) >= date) && coverage.status !== 'inactive');
  const window = (contract?.eligibility_window as typeof settings.eligibilityWindow | null) || settings.eligibilityWindow;
  const inWindow = (d: string | null) => Boolean(d) && (window === 'same_month' ? d!.slice(0, 7) === date.slice(0, 7) : d === date);
  const covers = (c: Row) => (window === 'service_date' ? answerCovers({ service_date: isoDate(c.service_date), coverage_start: isoDate(c.coverage_start), coverage_end: isoDate(c.coverage_end) }, date) : inWindow(isoDate(c.service_date)));
  let verified = false; let verifiedActive: boolean | null = null; let coverageDetail = '';
  let shareOfCost = n(coverage?.share_of_cost);
  const staffOnDate = await staffFacts(ctx, line.rendering_user_id, date);
  // An NPI added or corrected on the staff record after the note was signed reaches the charge until it is on a claim.
  if (!line.claim_id && staffOnDate?.npi && validNpi(staffOnDate.npi) && staffOnDate.npi !== line.rendering_npi) { patch.rendering_npi = staffOnDate.npi; line = { ...line, rendering_npi: staffOnDate.npi }; }
  if (payer) {
    const checks = await rows(ctx, 'eligibility_check', `t.member_id = $2 and t.payer_id = $3 and t.active is not null and ${finishedSql('t')}`, [line.member_id, payer.id], `order by ${newestSql('t')} limit 50`);
    const check = checks.find(covers);
    // The share of cost for the month of service comes from that month's eligibility answer when there is one.
    const monthCheck = checks.find((c) => String(isoDate(c.service_date) ?? '').slice(0, 7) === date.slice(0, 7));
    if (monthCheck && monthCheck.share_of_cost !== null && monthCheck.share_of_cost !== undefined) shareOfCost = n(monthCheck.share_of_cost);
    if (check) {
      verified = true; verifiedActive = Boolean(check.active) && (!check.coverage_end || check.coverage_end >= date) && (!check.coverage_start || check.coverage_start <= date);
      if (!verifiedActive) coverageDetail = `Eligibility check ${check.number ?? ''} says coverage was not active on ${date}.`.replace('  ', ' ');
    } else if (coverage && [coverage.last_verified_on, coverage.verified_before_on].some((d) => inWindow(isoDate(d)))) {
      const result = inWindow(isoDate(coverage.last_verified_on)) ? coverage.last_verified_result : coverage.verified_before_result; verified = true; verifiedActive = !/inactive|not active|not eligible|terminated|no coverage/i.test(String(result ?? ''));
    } else coverageDetail = `Coverage has not been verified for ${window === 'same_month' ? `the month of ${usMonth(date)}` : date}. Run an eligibility check.`;
  }

  const coverageDoubt = payer ? await doubtOn(ctx, String(line.member_id), payer.id, date) : null;

  // Authorization: the approved one that covers the date (and the code, when the authorization names one).
  // An outreach authorization (CenCal's "A" numbers) covers outreach lines only; a services authorization ("W") covers services.
  const auths = payer ? await rows(ctx, 'authorization', `t.member_id = $2 and t.payer_id = $3 and t.status in ('approved', 'partial') and t.imported_unverified is not true and (t.service_code is null or t.service_code = $4) and ($5::boolean or coalesce(t.type, '') <> 'outreach')`, [line.member_id, payer.id, line.service_code ?? null, Boolean(line.is_outreach)], `order by (coalesce(t.type, '') = 'outreach') ${line.is_outreach ? 'desc' : 'asc'}, t.start_date desc nulls last`) : [];
  // Inside a streamlined period the service is covered by the plan's coming decision: the charge waits for the plan's own number.
  const [streamlined] = payer ? await rows(ctx, 'authorization', `t.member_id = $2 and t.payer_id = $3 and t.status = 'approved' and t.type = 'presumptive' and t.plan_reference is null and t.start_date <= $4 and t.end_date >= $4`, [line.member_id, payer.id, date], 'limit 1') : [];
  const covering = auths.filter((a) => !(a.type === 'presumptive' && !a.plan_reference)).filter((a) => (!a.start_date || a.start_date <= date) && (!a.end_date || a.end_date >= date));
  let chosen: Row | null = null; let usedByOthers = 0; let limits: AuthLimit[] = []; const worth = patch.expected ?? line.expected ?? patch.charge ?? line.charge;
  // The authorization a person chose is looked at first; when it no longer covers the date, the rest are.
  if (overrides.includes('manual_authorization')) covering.sort((a, b) => Number(b.id === line.authorization_id) - Number(a.id === line.authorization_id));
  for (const a of covering) {
    const use = await authorizationUse(ctx, a, { id: String(line.id), date, units, amount: worth === null || worth === undefined ? null : n(worth) }); const room = (a.units_authorized === null || a.units_authorized === undefined || use.used + units <= Number(a.units_authorized)) && !use.over.length;
    if (!chosen || room) { chosen = a; usedByOthers = use.used; limits = use.over; }
    if (room || (overrides.includes('manual_authorization') && a.id === line.authorization_id)) break;
  }
  const anyAuth = chosen ?? auths[0] ?? null;
  // A service flagged as outside any authorization stays held until a person links it, even when a later approval covers its date.
  // A supervisor or billing recorded the plan's rule or answer that this service needs no authorization.
  const noAuthNeeded = (await query(`select 1 from o_auth_flag where agency_id = $1 and service_line_id = $2 and deleted_at is null and state = 'cleared' and basis is not null limit 1`, [ctx.agency.id, line.id])).length > 0;
  const waitingFlag = chosen && String(line.authorization_id ?? '') !== String(chosen.id) ? await openFlagFor(ctx, line.id) : null;

  const sameDay = await rows(ctx, 'service_line', `t.member_id = $2 and t.service_date = $3 and t.id <> $4 and t.status <> 'non_billable'`, [line.member_id, date, line.id]);
  const sameCode = (o: Row) => lineCode(o) === keyCode && modifiersOf(o).sort().join(',') === [...modifiers].sort().join(',');
  // The later of two identical charges is the one held; the first stays as it is.
  const duplicates = sameDay.filter(sameCode).filter((o) => o.claim_id || new Date(o.created_at) < new Date(line.created_at as string) || (String(o.created_at) === String(line.created_at) && String(o.number) < String(line.number))).map((o) => String(o.number));
  // A claim the agency already sent from its old system counts as well.
  duplicates.push(...(await priorClaims(ctx.agency.id, { member_id: String(line.member_id), service_date: String(isoDate(date)), service_code: String(keyCode ?? ''), modifiers, rendering_user_id: (line.rendering_user_id as string) ?? null })).filter((c) => !line.prior_payer_claim_number || c.payer_claim_number !== line.prior_payer_claim_number).map((c) => `${c.number} (prior system${c.payer_claim_number ? `, payer claim ${c.payer_claim_number}` : ''})`));
  const overlaps = sameDay.flatMap((o) => { const kind = overlapKind((line.start_time as string) ?? null, (line.end_time as string) ?? null, o.start_time ?? null, o.end_time ?? null); return kind ? [{ id: String(o.id), number: String(o.number), kind, otherProgram: Boolean(o.program_id && line.program_id && o.program_id !== line.program_id), waiting: !o.claim_id && ['ready', 'encounter_only'].includes(String(o.status)) }] : []; });
  const otherUnitsSameDay = sameDay.filter(sameCode).reduce((sum, o) => sum + n(o.units), 0);
  const monthRows = rate?.max_units_per_month != null ? await query<{ used: number }>(
    `select coalesce(sum(units), 0)::float as used from o_service_line where agency_id = $1 and deleted_at is null and member_id = $2 and coalesce(service_code, revenue_code) = $3 and to_char(service_date, 'YYYY-MM') = $4 and id <> $5 and status <> 'non_billable'`,
    [ctx.agency.id, line.member_id, keyCode, date.slice(0, 7), line.id]) : [{ used: 0 }];

  const filing = filingStatus(date, filingTerms(contract, payer), today(ctx), payer ? daysOfRule(await rulesOf(ctx, payer.id, null, today(ctx)), 'filing_alert', settings.filingWarnDays) : settings.filingWarnDays);
  const diagnoses = [line.diagnosis_1, line.diagnosis_2, line.diagnosis_3, line.diagnosis_4].filter(Boolean) as string[];
  // A charge without any takes the authorization's or the contract's, as a new charge does: they may have been entered since.
  if (!diagnoses.length) {
    const approved = await find(ctx, 'authorization', line.authorization_id); const standing = (approved?.diagnosis_code as string) || (contract?.default_diagnosis as string) || null;
    if (standing) { diagnoses.push(standing); patch.diagnosis_1 = standing; }
  }
  // Community Supports: the DHCS table's own rules for these services.
  const program = await find(ctx, 'program', line.program_id);
  let cs: LineFacts['cs'] = null;
  if (program?.type === 'cs') {
    const service = csServiceOf(String(program.name));
    const listed = codes.some((c) => c.active && c.program_type === 'cs' && csServiceOf(c.name) === service);
    const rowOf = (o: Row) => codes.find((c) => c.code === o.service_code && sameModifiers(c.modifiers, modifiersOf(o))) ?? null;
    const isStandard = Boolean(codeRow?.standard) || dhcsServiceCodes.some((d) => d.code === line.service_code && sameModifiers([d.modifier_1, d.modifier_2].filter(Boolean) as string[], modifiers));
    cs = {
      noPublishedCode: !line.service_code && Boolean(service) && !listed, service: String(program.name),
      amountRequired: Boolean(codeRow?.amount_required), amountEntered: manualPrice && n(line.charge) > 0,
      otherOption: codeRow ? sameDay.filter((o) => { const other = rowOf(o); return Boolean(other && csOptionsClash(codeRow, other)) && (Boolean(o.claim_id) || new Date(o.created_at) < new Date(line.created_at as string) || (String(o.created_at) === String(line.created_at) && String(o.number) < String(line.number))); }).map((o) => String(o.number)) : [],
      telehealthModifier: modifiers.some((m) => ['GQ', 'GT', '95', '93'].includes(m)) && !codeRow?.outreach,
      variation: !line.service_code || isStandard ? 'none' : codeRow?.variation_confirmed ? (codeRow.variation_payer_id === line.payer_id ? 'none' : 'other_payer') : 'unconfirmed',
    };
  }
  // Medicare Part B, and Medicare before Medi-Cal for a member who has both.
  let coding = carried;
  let medicare = await medicareFacts(ctx, { line, payer, coverage, contract, modifiers: carried, date });
  if (medicare?.telehealth?.rule && !overrides.includes('manual_coding')) {
    // The payer's dated telehealth rule supplies the place of service and modifiers.
    const add = medicare.telehealth.modifiers.filter((m) => !coding.includes(m));
    if (add.length && coding.length + add.length <= 4) { coding = [...coding, ...add]; coding.forEach((m, i) => { patch[`modifier_${i + 1}`] = m; }); }
    if (medicare.telehealth.pos && line.place_of_service !== medicare.telehealth.pos) { patch.place_of_service = medicare.telehealth.pos; line = { ...line, place_of_service: medicare.telehealth.pos }; }
    if (add.length) medicare = await medicareFacts(ctx, { line, payer, coverage, contract, modifiers: coding, date });
  }
  // Every other rule of the payer: telehealth coding, modifiers it always wants, its place of service for a contact method, and who is reported for this staff member (BILL-007, BILL-041).
  const reported = await reportedOn(ctx, { line, payer, rules: payerRules, staff: staffOnDate, form: (line.claim_form as string) ?? (contract?.claim_form as string) ?? null, date });
  const ruled = codingFrom(medicare ? payerRules.filter((r) => !String(r.kind).startsWith('telehealth')) : payerRules, line); const missingModifiers: string[] = [];
  if (payer && !overrides.includes('manual_coding')) {
    for (const m of new Set([...ruled.modifiers, ...(reported?.modifiers ?? []), ...own.modifiers])) if (!coding.includes(m)) { if (coding.length < 4) { coding = [...coding, m]; patch[`modifier_${coding.length}`] = m; } else missingModifiers.push(m); }
    ruled.pos ??= own.pos;
    if (ruled.pos && line.place_of_service !== ruled.pos) { patch.place_of_service = ruled.pos; line = { ...line, place_of_service: ruled.pos }; }
  }
  if (reported?.supervisorId && !line.supervising_user_id && (reported.rendering === 'supervisor' || reported.supervising)) { patch.supervising_user_id = reported.supervisorId; line = { ...line, supervising_user_id: reported.supervisorId }; }
  // Where DHCS offers a 15-minute and a per-day code for one Community Supports service, the plan's choice decides (BILL-020).
  const choice = cs && codeRow ? payerRules.find((r) => r.kind === 'code_choice' && (!r.service_code || r.service_code === line.service_code)) : null;
  const other = choice && codeRow ? codes.find((c) => c.active && csOptionsClash(codeRow, c)) : null;
  const wrongOption = other && codeRow && /15\s*min/i.test(String(codeRow.unit_basis ?? '')) !== (choice!.report_as === 'per_15');
  let medicareFirst: string | null = null; let otherFirst: string | null = null;
  if (payer && ['medi_cal_mcp', 'medi_cal_ffs'].includes(String(payer.type)) && program?.type !== 'cs' && !isEcmType(program?.type)) {
    const partB = await medicareCoverageOn(ctx, line.member_id, date);
    if (partB) medicareFirst = String(partB.payer_name);
    // Any other health coverage in force that day pays before Medi-Cal too.
    else otherFirst = (await query<{ name: string }>(`select p.name from o_coverage c join o_payer p on p.id = c.payer_id where c.agency_id = $1 and c.member_id = $2 and c.deleted_at is null and coalesce(c.status, 'active') = 'active' and c.effective_date <= $3 and (c.end_date is null or c.end_date >= $3) and p.type in ('commercial', 'medicare_advantage') order by coalesce(c.rank, 1) limit 1`, [ctx.agency.id, line.member_id, date]))[0]?.name ?? null;
  }
  // The rendering person's credentials and payer enrollment on the date, as Workforce holds them. Community health worker, doula and asthma services also
  // ask how the person qualifies (PROG-152, 164, 171); goods of an asthma remediation do not.
  const workerFor = line.rendering_user_id && line.service_code !== 'S5165' ? benefitOf((program?.type as string) ?? null) : null;
  let workforce: LineFacts['workforce'] = null;
  if (line.rendering_user_id) {
    const { credentialGate } = await import('../workforce/checks.js');
    const { enrollmentActive } = await import('../workforce/service.js');
    const gate = await credentialGate(ctx.agency.id, String(line.rendering_user_id), 'sign', date);
    workforce = { credential: { blocks: gate.blocks, warnings: gate.warnings }, enrollment: payer ? await enrollmentActive(ctx.agency.id, String(line.rendering_user_id), String(payer.id), date, { county: ((await query<{ county: string | null }>(`select county from o_member where id = $1`, [line.member_id]))[0]?.county) ?? null, own: workerFor === 'doula' }) : null,
      worker: workerFor ? { benefit: workerFor, payer: (payer?.name as string) ?? null, ...(await (await import('../workforce/worker-files.js')).workerProblem(ctx, String(line.rendering_user_id), workerFor, date)) } : null, scope: await scopeWarning(ctx, String(line.rendering_user_id), line.service_code as string | null, date) };
  }
  const onCase = line.episode_id ? await find(ctx, 'episode', line.episode_id) : null;
  // On a facility contract a charge may have only its revenue code; on any other it still needs a procedure code.
  const facilityCode = !line.service_code && contract?.claim_form === '837i' ? keyCode : null;
  const badDiagnoses = (await Promise.all(diagnoses.map((d) => codeProblem(d, date)))).filter((x): x is string => Boolean(x));
  const edits = await codingFacts({ id: line.id, agencyId: ctx.agency.id, memberId: String(line.member_id), staffId: (line.rendering_user_id as string) ?? null, date: String(line.service_date).slice(0, 10), code: (line.service_code as string) ?? null, modifiers: modifiersOf(line), units: n(line.units) }, ((await find(ctx, 'payer', line.payer_id))?.coding_edits as CodingUse) ?? 'not_confirmed');
  const place = await addressFor(line); if (place) { patch.service_address = place; await query(`update o_service_line set service_address = $2 where id = $1`, [line.id, place]); }
  // The claim carries the coverage's member ID, or the member's CIN (claims.ts). Only the CIN has a form to check.
  let cinProblem: string | null = null; let cinDiffers: 'hold' | 'warning' | null = null; let coverageNumber: string | null = null;
  if (String(payer?.type ?? '').startsWith('medi_cal')) {
    const cin = String((await find(ctx, 'member', line.member_id))?.cin ?? '');
    const onCoverage = String(coverage?.member_number_text ?? '');
    if (cin && (!onCoverage || sameId(onCoverage, cin))) cinProblem = cinWarning(cin);
    // Without a CIN on the member the coverage's number is all the claim has. It may be the plan's own number, so its form is said and stops nothing.
    else if (!cin && onCoverage && cinWarning(onCoverage)) coverageNumber = onCoverage;
    // The claim takes the coverage's number. One that has the form of a Medi-Cal ID and is not the member's is a wrong number on one of the two: the claim does not leave with it. Another kind of number (a plan's own) is only said.
    else if (cin && onCoverage) cinDiffers = cinWarning(onCoverage) ? 'warning' : 'hold';
  }
  const extra = await agencyFindings(ctx, { ...line, ...patch }, { note, payerName: (payer?.name as string) ?? null, diagnoses });
  // What the claim would stop at is said on the charge already (claim-scrub.ts: a missing charge is an error, a missing rendering provider a warning): a charge is not called ready before it.
  // The claim stops at an incomplete address of the member (claim-scrub.ts `member_address`, with the same exceptions as claims.ts): the charge says so first.
  if (payer && !line.self_pay) {
    const person = await find(ctx, 'member', line.member_id);
    const ownAddress = person && !person.confidential_address && !(person.no_fixed_address && !person.street);
    const lacks = ownAddress ? ([['street', 'street'], ['city', 'city'], ['state', 'state'], ['zip', 'ZIP code']] as const).filter(([k]) => !String(person[k] ?? '').trim()).map(([, w]) => w) : [];
    if (lacks.length) extra.findings.push({ code: 'member_address_incomplete', level: 'hold', reason: 'other', message: `The member’s address has no ${lacks.join(', ').replace(/, ([^,]*)$/, ' and $1')}. A claim cannot be sent without it.`, owner: 'Intake coordinator' });
  }
  if (coverageNumber) extra.findings.push({ code: 'member_id_form', level: 'warning', reason: 'other', message: `The claim will carry the member ID ${coverageNumber} from the coverage, which is not a Medi-Cal ID (8 digits and a letter), and the member has no Medi-Cal ID (CIN) on file. Check it against the member’s card.`, owner: 'Intake coordinator' });
  if (cinDiffers) extra.findings.push({ code: 'member_id_differs', level: cinDiffers, reason: 'other', message: cinDiffers === 'hold' ? 'The member ID on the coverage is not the Medi-Cal ID (CIN) on the member. Correct the one that is wrong; the claim takes the number on the coverage.' : 'The member ID on the coverage is not the Medi-Cal ID (CIN) on the member. The claim takes the number on the coverage: confirm that it is the plan’s own ID.', owner: 'Billing specialist' });
  const amount = patch.charge !== undefined ? patch.charge : line.charge; const noAmount = !encounterOnly && !line.self_pay && (amount === null || amount === undefined);
  // Until this was repaired, a charge typed by hand with no provider chosen took the person typing. Such a charge is said, for billing to check, and nothing on it is changed.
  if (line.rendering_user_id && line.rendering_user_id === line.created_by && !line.note_id && !line.calendar_event_id) {
    const [who] = await query<{ name: string; writes: boolean }>(`select u.name, 'note.create' = any(held_permissions($1::uuid, u.id)) as writes from "user" u where u.id = $2`, [ctx.agency.id, line.rendering_user_id]);
    if (who && !who.writes) extra.findings.push({ code: 'provider_entered_charge', level: 'warning', reason: 'other', message: `${who.name} entered this charge and stands as its rendering provider, and their role writes no notes. Check who gave the service.`, owner: 'Billing specialist' });
  }
  const others = await paidElsewhere(ctx, line);
  const noTelehealthRule = telehealthRuleMissing({ telehealth: Boolean(line.telehealth), payerType: payer ? String(payer.type ?? '') : null, medicare: Boolean(medicare), ecm: isEcmType(program?.type), byHand: overrides.includes('manual_coding'),
    method: String(line.contact_method ?? ''), ruleKinds: payerRules.map((r) => String(r.kind)), telehealthRate: Boolean(rate?.telehealth || codeRow?.telehealth) });
  const facts: LineFacts = { noAmount, noTelehealthRule, cinProblem, extra: extra.findings, edition: editionGap(codes, (line.service_code as string) ?? null, modifiers, date), fundedElsewhere: others.length ? others.join(' and ') : null, coding: edits, benefit: await programLimits(ctx, line, (program?.type as string) ?? null),
    badDiagnoses,
    manualHold: (line.manual_hold as LineFacts['manualHold']) ?? null, hasDrug: Boolean(line.ndc),
    custody: CUSTODY_TYPES.includes(String(program?.type ?? '')), notEnrolled: isEcmType(program?.type) && !line.is_outreach && ['referral', 'outreach'].includes(String(onCase?.stage ?? '')),
    cs, medicare, medicareFirst, workforce, monthly: await monthlyFacts(ctx, line),
    placeOfService: (line.place_of_service as string) ?? null,
    line: { number: line.number as string, service_date: date, service_code: (line.service_code as string) || facilityCode, modifiers: coding, units, minutes: line.minutes === null ? null : Number(line.minutes), diagnoses, staff_classification: (line.staff_classification as string) ?? null,
      start_time: (line.start_time as string) ?? null, end_time: (line.end_time as string) ?? null, overrides, is_outreach: Boolean(line.is_outreach), has_note: Boolean(line.note_id) },
    providerProblem: contract && !line.self_pay ? (await providerFor(ctx, contract, date, line)).problem : null,
    payerRules: { npi: reported?.problem ?? null, supervisor: reported?.supervisor?.name ?? null, supervised: Boolean(reported?.supervised), missingModifiers, referringMissing: !line.referring_provider_id && !line.self_pay && payerRules.some((r) => r.kind === 'referring_provider' && (!r.service_code || r.service_code === line.service_code)), codeOption: wrongOption ? `This plan wants the ${choice!.report_as === 'per_15' ? '15-minute' : 'per-day'} code for this service. Use ${[other!.code, ...other!.modifiers].join(' ')} instead of ${[codeRow!.code, ...codeRow!.modifiers].join(' ')}.` : null },
    code: line.service_code ? codeStatus(codes, String(line.service_code), modifiers) : facilityCode ? 'known' : 'unknown_code',
    noteStatus: note ? String(note.status) : null, evidenceMissing: await evidenceMissing(ctx.agency, line.note_id as string | null),
    payerFound: Boolean(payer),
    contract: { found: Boolean(contract), auth_required: Boolean(contract?.auth_required) && !noAuthNeeded, auth_exempt_outreach: Boolean(contract?.auth_exempt_outreach), terms_confirmed: Boolean(contract?.terms_confirmed), hold_other_coverage: Boolean(contract?.hold_other_coverage), unit_rule: contract?.unit_rule ?? null },
    rate: { found: Boolean(rate), amountSet: manualPrice ? n(line.charge) > 0 : Boolean(rate && (REPORTED_ONLY.includes(rate.payment_basis) || (rate.amount !== null && rate.amount > 0))), max_units_per_day: rate?.max_units_per_day ?? null, max_units_per_month: rate?.max_units_per_month ?? null },
    // The contract's rule gives the units once its terms are confirmed. Without a rule, or with other units typed by hand, billing confirms them (on the note's coding page or here, or by correcting a prior system claim, which has no minutes).
    units: { needsMinutes: unitsResult.needsMinutes, notReportable: unitsResult.notReportable, countedIn, ruleKnown: Boolean(rule) || (overrides.includes('manual_units') && !typedUnits(line)) || (Boolean(note?.units_confirmed_at) && units > 0 && !typedUnits(line)),
      changed: rule && typedUnits(line) && !line.prior_claim_id ? unitsDiffer(rule, line.minutes === null || line.minutes === undefined ? null : Number(line.minutes), units, daysOf(line)) : null, toConfirm: settings.confirmNoteUnits && Boolean(note) && !note?.units_confirmed_at },
    coverage: { found: Boolean(coverage), activeOnDate: coverageActive, verified, verifiedActive, otherCoverage: Boolean(coverage?.other_health_coverage), otherFirst, detail: coverageDetail, doubt: coverageDoubt },
    authorization: { found: Boolean(anyAuth), inDates: Boolean(chosen), number: (anyAuth?.plan_reference as string) ?? (anyAuth?.number as string) ?? null, authorized: chosen?.units_authorized ?? null, usedByOthers, limits, provider: chosen ? await providerMismatch(ctx, chosen, line) : null, window: anyAuth ? `${anyAuth.start_date ?? 'no start'} to ${anyAuth.end_date ?? 'no end'}` : null,
      toLink: Boolean(waitingFlag),
      pending: chosen ? false : Boolean(streamlined) || (await query(`select 1 from o_authorization where agency_id = $1 and deleted_at is null and member_id = $2 and status in ('submitted', 'pended') and coalesce(type, 'initial') <> 'outreach' and ($3::uuid is null or payer_id = $3) limit 1`, [ctx.agency.id, line.member_id, line.payer_id ?? null])).length > 0 },
    duplicates, overlaps, otherUnitsSameDay, otherUnitsSameMonth: monthRows[0]!.used, filing, shareOfCost,
    chargeSource: (patch.charge_source as string | undefined) ?? (line.charge_source as string | undefined) ?? null,
    noProvider: !line.rendering_user_id,
    staff: staffOnDate ? { source: staffOnDate.source, problem: staffOnDate.problem, classification: staffOnDate.classification, trainee: Boolean(staffOnDate.trainee) } : null,
  };
  // Outreach to a member the agency found itself needs no number where the plan has confirmed that it lets the agency start first (ELIG-199). A plan's own outreach authorization is attached instead.
  let streamlinedOutreach = false;
  if (line.is_outreach && !chosen && payer && line.episode_id) {
    const [episode] = await query<{ populations: unknown }>(`select populations_confirmed as populations from o_episode where id = $1 and agency_id = $2`, [line.episode_id, ctx.agency.id]);
    const { arrangementFor } = await import('../casework/auth-use.js');
    streamlinedOutreach = Boolean(await arrangementFor(ctx, payer.id, Array.isArray(episode?.populations) ? episode.populations as string[] : [], date));
    if (streamlinedOutreach) facts.contract.auth_required = false;
  }
  if (streamlinedOutreach) patch.auth_release = STREAMLINED; else if (line.auth_release === STREAMLINED) patch.auth_release = null;
  const result = checkLine(facts); for (const f of result.findings) f.message = usDays(f.message); if (result.holdDetail) result.holdDetail = usDays(result.holdDetail);
  const status = result.status === 'ready' && encounterOnly ? 'encounter_only' : result.status;
  Object.assign(patch, {
    status, hold_reason: await safeHoldReason(ctx, result.status === 'held' ? result.holdReason : null), hold_detail: result.holdDetail ? result.holdDetail.slice(0, 250) : null, hold_reasons: result.holdReasons,
    check_status: result.verdict, check_results: { verdict: result.verdict, findings: result.findings, set_by: own.by, checked_at: now().toISOString(), filing: { deadline: filing.deadline, final_deadline: filing.finalDeadline, reduce_percent: filing.reducePercent, state: filing.state, steps: filing.steps.map((s) => ({ until: s.until, reduce_percent: s.reducePercent })) } },
    contract_id: contract?.id ?? null, rate_id: rate?.id ?? null, coverage_id: coverage?.id ?? null, authorization_id: waitingFlag ? null : chosen?.id ?? null, auth_counted: result.authCounted && Boolean(chosen) && !waitingFlag,
    filing_deadline: filing.deadline, encounter_only: encounterOnly,
  });
  if (result.status === 'non_billable') { patch.non_billable_reason = result.holdDetail; patch.non_billable_by = null; patch.non_billable_at = now().toISOString(); }
  patch.restricted_diagnoses = extra.restricted; await keepOrigin(ctx.agency.id, lineId, extra.tags);
  // The age of a hold counts from the day the charge first stopped, however often it is checked in between.
  if (status !== 'held') { patch.held_at = null; patch.hold_escalated_at = null; } else if (!line.held_at) patch.held_at = now().toISOString();
  // What a person approved is what they read: a changed code, unit, price or payer needs another look.
  if (line.approved_at && (status === 'held' || ['units', 'charge', 'modifier_1', 'modifier_2', 'modifier_3', 'modifier_4', 'place_of_service', 'contract_id', 'coverage_id'].some((k) => k in patch && String(patch[k] ?? '') !== String(line[k] ?? '')))) { patch.approved_at = null; patch.approved_by = null; }
  const previousAuth = line.authorization_id as string | null;
  const saved = await update(ctx, 'service_line', lineId, patch);
  const outside = result.findings.find((x) => AUTH_HOLDS[x.code] && x.level === 'hold');
  if (outside && (line.note_id || line.outreach_attempt_id)) await flagOutside(ctx, saved, AUTH_HOLDS[outside.code]!);
  else if (!waitingFlag && !outside) await dropFlag(ctx, line.id, 'An authorization is no longer missing');
  await recomputeAuthorization(ctx, chosen?.id);
  if (previousAuth && previousAuth !== chosen?.id) await recomputeAuthorization(ctx, previousAuth);
  await syncUnitEntries(ctx, lineId);
  if (rate && contract && !encounterOnly && CASE_RATES.includes(rate.payment_basis) && n(saved.expected) > 0) await linkCaseRate(ctx, saved, contract, rate.payment_basis);
  // With a day's minutes added up, a change of one contact changes the units of the later ones.
  if (contract?.unit_aggregation === 'day_sum' && (String(line.minutes ?? '') !== '' && (units !== n(line.units) || !line.check_status))) for (const o of sameDay.filter(sameCode)) if (OPEN.includes(String(o.status)) && !o.claim_id && String(o.start_time ?? '99:99') > String(line.start_time ?? '99:99')) await recheckLine(ctx, String(o.id));
  // Two services that share time wait together, so neither is billed before a person has looked at both.
  if (result.findings.some((x) => x.code === 'possible_overlap' && x.level === 'hold')) for (const o of overlaps) if (o.kind !== 'back_to_back' && o.waiting) await recheckLine(ctx, o.id);
  await syncHoldTasks(ctx, saved, result.findings.filter((f) => f.level === 'hold' || f.level === 'refuse')).catch((error) => console.error('Billing: could not update hold tasks', error));
  return saved;
}

/** The person who owns a hold's fix, from the owner named on the finding (BILL-089). */
async function holdOwner(ctx: Ctx, line: Row, owner: string | null | undefined, problem = ''): Promise<string | null> {
  // Whoever keeps the enrollment with this payer has the problem that it is not active.
  if (problem.startsWith('enrollment:')) { const [e] = await query<{ owner_id: string | null }>(`select owner_id from o_payer_enrollment where agency_id = $1 and user_id = $2 and payer_id = $3 and deleted_at is null and owner_id is not null and status not in ('ended', 'denied') order by created_at desc limit 1`, [ctx.agency.id, line.rendering_user_id, line.payer_id]); if (e) return e.owner_id; }
  const episode = line.episode_id ? await find(ctx, 'episode', line.episode_id) : null;
  const byRole = async (role: string) => (await holdersOf(ctx.agency.id, role))[0]?.user_id ?? null;
  const o = String(owner ?? '').toLowerCase();
  if (o.includes('wrote the note') || o.includes('staff member who')) return (line.rendering_user_id as string) ?? null;
  if (o.includes('care manager')) return (episode?.care_manager_id as string) ?? await byRole('care_manager');
  if (o.includes('supervisor')) return (episode?.supervisor_id as string) ?? await byRole('supervisor');
  if (o.includes('intake')) return await byRole('intake_coordinator');
  if (o.includes('privacy')) return await byRole('privacy_officer');
  if (o.includes('administrator')) return await byRole('agency_admin');
  // The billing owner named for this payer and program gets what belongs to billing (BILL-034); otherwise the agency's follow-up owner.
  const contract = line.contract_id ? await find(ctx, 'payer_contract', line.contract_id) : null;
  return (contract?.billing_owner_id as string | null) ?? (billingSettings(ctx).followUpOwnerId as string | null) ?? await byRole('billing_specialist');
}

/**
 * The fixes a charge waits for (research BL-S03, flow steps j_hold and j_fix). Each is a line that says which problem it belongs to (blockers.ts): a problem that several charges share has one owner and one task, and
 * what belongs to one charge stands in its owner's list, with one to-do that counts them, not one per hold. Rates and amounts never appear (BILL-089).
 */
async function keepFixes(ctx: Ctx, line: RecordRow, holds: Array<{ code: string; message: string; owner?: string | null }>): Promise<{ problems: string[]; owners: Array<string | null> }> {
  // A fix that is still open keeps the day it was first found.
  const before = await query<{ owner_id: string | null; problem: string | null }>(`select owner_id, problem from billing_fix where line_id = $1`, [line.id]);
  await query(`delete from billing_fix where line_id = $1 and code <> all($2::text[])`, [line.id, holds.map((h) => h.code)]);
  const owners = new Set(before.map((r) => r.owner_id)); const problems = new Set(before.flatMap((r) => (r.problem ? [r.problem] : [])));
  for (const h of holds) {
    const problem = problemOf(line, h.code); const owner = await holdOwner(ctx, line, h.owner, problem);
    owners.add(owner); problems.add(problem);
    await query(`insert into billing_fix (agency_id, line_id, code, owner_id, message, line_number, member_id, problem) values ($1,$2,$3,$4,$5,$6,$7,$8) on conflict (line_id, code) do update set owner_id = excluded.owner_id, message = excluded.message, problem = excluded.problem`,
      [ctx.agency.id, line.id, h.code, owner, withoutAmounts(h.message), String(line.number ?? ''), line.member_id ?? null, problem]);
    // One problem has one owner, also for the charges that were found before.
    if (!problem.startsWith('charge:')) await query(`update billing_fix set owner_id = $3 where agency_id = $1 and problem = $2 and owner_id is distinct from $3`, [ctx.agency.id, problem, owner]);
  }
  return { problems: [...problems], owners: [...owners] };
}
async function syncHoldTasks(ctx: Ctx, line: RecordRow, holds: Array<{ code: string; message: string; owner?: string | null }>): Promise<void> {
  const { problems, owners } = await keepFixes(ctx, line, holds); await syncBlockers(ctx, problems); for (const owner of owners) await syncFixList(ctx, owner);
}

/** One open to-do per person while they have fixes on single charges; it closes when the list is empty. */
async function syncFixList(ctx: Ctx, owner: string | null): Promise<void> {
  const fixes = await query<{ line_number: string; message: string }>(
    `select f.line_number, f.message from billing_fix f join o_service_line l on l.id = f.line_id and l.deleted_at is null and l.status = 'held' where f.agency_id = $1 and f.owner_id is not distinct from $2 and f.problem like 'charge:%' order by f.created_at`, [ctx.agency.id, owner]);
  const charges = new Set(fixes.map((f) => f.line_number)).size;
  const open = await query<{ id: string }>(`select id from o_task where agency_id = $1 and deleted_at is null and source = 'Billing' and subject like 'Billing fixes:%' and assignee_id is not distinct from $2 and status not in ('done','cancelled')`, [ctx.agency.id, owner]);
  if (!charges) { if (open.length) await query(`update o_task set status = 'done', completed_at = $2, updated_at = $2 where id = any($1::uuid[])`, [open.map((t) => t.id), now()]); return; }
  const subject = `Billing fixes: ${charges} charge${charges === 1 ? ' is' : 's are'} on hold until you fix ${charges === 1 ? 'it' : 'them'}`;
  const details = taskLines([...fixes.slice(0, 25).map((f): [string, string] => [String(f.line_number), f.message]), fixes.length > 25 ? `…and ${fixes.length - 25} more.` : null, 'Each charge is checked again when you save the fix.', { open: 'Open billing fixes', to: '/tasks?kind=fix' }]);
  if (open[0]) await update(ctx, 'task', open[0].id, { subject, description_rich: details }, 'Billing fixes changed');
  else await create(ctx, 'task', { subject, description_rich: details, type: 'to_do', status: 'open', priority: 'normal', due_date: today(ctx), assignee_id: owner, source: 'Billing' });
}

/** At the start: every held charge says which problem holds it, lines of charges that are no longer held go, and a problem that had several tasks keeps one. Finds nothing afterwards. */
export async function sortBlockers(): Promise<void> {
  const { systemCtx } = await import('../workflow/store.js'); const failed: unknown[] = [];
  for (const a of await query<{ id: string }>(`select id from agency where coalesce(status, 'active') = 'active' order by created_at`)) await inAgency(a.id, () => openTags('billing', async () => {
    const gone = await query<{ owner_id: string | null; problem: string | null }>(`delete from billing_fix f where f.agency_id = $1 and not exists (select 1 from o_service_line l where l.id = f.line_id and l.deleted_at is null and l.status = 'held') returning owner_id, problem`, [a.id]);
    const old = await query<RecordRow>(`select l.* from o_service_line l where l.agency_id = $1 and l.deleted_at is null and l.status = 'held' and (exists (select 1 from billing_fix f where f.line_id = l.id and f.problem is null) or not exists (select 1 from billing_fix f where f.line_id = l.id))`, [a.id]);
    const flags = await query<{ source_key: string }>(`select source_key from o_task where agency_id = $1 and deleted_at is null and status not in ('done', 'cancelled') and (source_key like 'authflag:%:open' or source_key = 'payer_contract:none:setup')`, [a.id]);
    if (!gone.length && !old.length && !flags.length) return;
    const ctx = await systemCtx(a.id); const problems = new Set(gone.flatMap((g) => (g.problem ? [g.problem] : []))); const owners = new Set(gone.map((g) => g.owner_id));
    for (const line of old) {
      const found = (line.check_results as { findings?: Array<{ code: string; message: string; level: string; owner?: string | null }> } | null)?.findings ?? [];
      const kept = await keepFixes(ctx, line, found.filter((f) => f.level === 'hold' || f.level === 'refuse')); kept.problems.forEach((p) => problems.add(p)); kept.owners.forEach((o) => owners.add(o));
    }
    for (const f of flags) await closeTask(ctx, f.source_key);
    await syncBlockers(ctx, problems); for (const owner of owners) await syncFixList(ctx, owner);
  })).catch((error: unknown) => { failed.push(error); });
  if (failed.length) throw failed[0];
}

/** Once: per-hold to-dos from before the fixes list are closed (the list replaces them). */
export async function retireHoldTasks(ctx: Ctx): Promise<number> {
  // Closed directly: a system process has no person to record as the one who completed them.
  const old = await query<{ id: string }>(`update o_task set status = 'done', completed_at = $2, updated_at = $2 where agency_id = $1 and deleted_at is null and source = 'Billing' and subject like 'Billing hold on %' and status not in ('done','cancelled') returning id`, [ctx.agency.id, now()]);
  return old.length;
}

/** Unbilled charges from a date move to the member's new plan (a person confirmed it) and are priced and checked again there. */
export async function recaptureForPlan(ctx: Ctx, memberId: string, oldPayer: string, newPayer: string, coverageId: string, from: string): Promise<number> {
  const list = await rows<{ id: string }>(ctx, 'service_line', `t.member_id = $2 and t.payer_id = $3 and t.service_date >= $4::date and t.claim_id is null and t.status in ('ready', 'held', 'encounter_only')`, [memberId, oldPayer, from], 'limit 1000');
  for (const l of list) { await update(ctx, 'service_line', l.id, { payer_id: newPayer, coverage_id: coverageId, contract_id: null, rate_id: null, authorization_id: null, auth_counted: false }, 'The member’s plan changed'); await recheckLine(ctx, l.id).catch((e: Error) => console.error('Charge could not be checked again', e)); }
  return list.length;
}

export async function recheckWhere(ctx: Ctx, where: string, params: unknown[]): Promise<{ checked: number; ready: number; held: number }> {
  const list = await rows<{ id: string }>(ctx, 'service_line', `${where} and t.claim_id is null and t.status in ('ready', 'held', 'encounter_only')`, params, 'order by t.service_date asc, t.created_at asc limit 1000');
  let ready = 0; let held = 0;
  for (const row of list) {
    const saved = await recheckLine(ctx, row.id);
    if (saved.status === 'held') held++; else ready++;
  }
  return { checked: list.length, ready, held };
}

/** Settings that decide whether a charge is held. After one of them changed, every open charge is checked again, in the background: a large agency has thousands. */
const CHECK_SETTINGS = ['eligibilityWindow', 'confirmNoteUnits', 'telehealthMethods', 'posByContactMethod', 'filingWarnDays', 'chargePolicy'] as const;
export async function recheckAfterSettings(ctx: Ctx, before: BillingSettings, after: BillingSettings): Promise<number> {
  if (!CHECK_SETTINGS.some((k) => JSON.stringify(before[k]) !== JSON.stringify(after[k]))) return 0;
  const open = await rows<{ id: string }>(ctx, 'service_line', `t.claim_id is null and t.status = any($2::text[])`, [OPEN], 'order by t.service_date, t.created_at');
  for (const l of open) await recheckLine(ctx, String(l.id)).catch(logFailure('Checking a charge after the billing settings changed'));
  return open.length;
}

// ---------- Capture ----------

export interface CaptureResult { created: boolean; line?: RecordRow; reason?: string }

const splitModifiers = (value: unknown): string[] => (typeof value === 'string' ? value.toUpperCase().split(/[\s,;:]+/).filter((m) => /^[A-Z0-9]{2}$/.test(m)).slice(0, 4) : []);

/** Whether the member had agreed to the program (accepted, or enrolled) on or before a date. */
export function agreedBy(episode: Row, date: string): boolean {
  if (episode.enrolled_on && String(episode.enrolled_on).slice(0, 10) <= date) return true;
  if (hasAgreed(episode) && (!episode.engagement_status_date || String(episode.engagement_status_date).slice(0, 10) <= date)) return true;
  // A case that closed because the member declined or was excluded never was a case of care.
  return !notTakingPart(episode) && !['referral', 'outreach'].includes(String(episode.stage ?? ''));
}

/** Creates the charge for a signed, billable note. Safe to call again: a note gets one charge. */
export async function captureFromNote(ctx: Ctx, noteId: string): Promise<CaptureResult> {
  const note = await get(ctx, 'note', noteId);
  if (!openFor(ctx.agency, 'billing', String(note.service_date))) return { created: false, reason: 'Billing is not part of the agency’s package.' };
  if (stillToCome(ctx.agency.timezone, isoDate(note.service_date)!, (note.end_time ?? note.start_time) as string | null)) return { created: false, reason: 'The visit has not taken place yet.' };
  if (!note.billable) return { created: false, reason: 'The note is marked not billable.' };
  if (!['signed', 'amended'].includes(String(note.status))) return { created: false, reason: 'The note is not signed.' };
  // A contact that did not take place is not a service. An attempt that reached no one is billable only as outreach (see below).
  const happened = String(note.encounter_status ?? 'completed');
  if (['no_show', 'cancelled', 'failed'].includes(happened)) return { created: false, reason: 'The contact did not take place, so there is nothing to bill.' };
  // A corrected note takes over from the note it corrects: its charge goes, or stays on the claim it is on.
  const stands = await (await import('../clinical/note-corrections.js')).chargeOfCorrected(ctx, note as RecordRow); if (stands) { await update(ctx, 'note', noteId, { service_line_id: stands }); return { created: false, line: await get(ctx, 'service_line', stands), reason: 'The service is already on a claim. Billing compares it with the corrected note.' }; }
  const existing = await rows(ctx, 'service_line', 't.note_id = $2 and t.voided_at is null', [noteId], 'limit 1');
  if (existing[0]) return { created: false, line: await get(ctx, 'service_line', existing[0].id), reason: 'This note already has a charge.' };

  const settings = billingSettings(ctx);
  const date = String(note.service_date);
  const episode = await find(ctx, 'episode', note.episode_id);
  const programId = (note.program_id as string) ?? (episode?.program_id as string) ?? null;
  const program = await find(ctx, 'program', programId);
  const site = await find(ctx, 'site', note.site_id);
  const staffId = (note.author_id as string) ?? (note.signed_by as string) ?? null;
  const staff = await staffFacts(ctx, staffId, String(note.service_date).slice(0, 10));
  const memberId = String(note.member_id);

  const coverage = await resolveCoverage(ctx, memberId, date, (episode?.payer_id as string) ?? null) ?? (episode?.payer_id ? null : await resolveCoverage(ctx, memberId, date, null, { programType: program?.type }));
  const payerId = (episode?.payer_id as string) ?? (coverage?.payer_id as string) ?? null;
  // A monthly code (CHI, PIN): the note adds its minutes to the month's charge and makes none of its own.
  const family = familyOf(note.service_code);
  if (family) {
    const line = await syncMonth(ctx, memberId, family, date.slice(0, 7), { payerId, coverageId: (coverage?.id as string) ?? null, programId, episodeId: (note.episode_id as string) ?? null, diagnosis: noteDiagnoses(note)[0] ?? null, placeOfService: (note.place_of_service as string) ?? null });
    return { created: Boolean(line), line: (line as RecordRow | null) ?? undefined, reason: 'The note’s minutes count toward the month’s charge for this service.' };
  }
  const contract = payerId ? await resolveContract(ctx, payerId, programId, date) : null;
  // Place of service: what the note says, else the site's, else the agency's mapping for the contact method. Unmapped holds.
  const pos = (note.place_of_service as string) ?? (note.mobile_team ? '15' : null) ?? (site?.place_of_service as string) ?? settings.posByContactMethod[String(note.contact_method ?? '')] ?? null;
  const telehealth = settings.telehealthMethods.includes(String(note.contact_method ?? '')) || ['02', '10'].includes(String(pos ?? ''));
  // A note is outreach when it is an outreach note, or when the member had not agreed to ECM by the date of service.
  // A non-outreach note on an episode the member accepted is a service, even if the stage has not moved yet.
  const notEnrolledYet = Boolean(episode) && !agreedBy(episode!, date);
  const outreach = settings.outreachNoteTypes.includes(String(note.type ?? '')) || notEnrolledYet;

  if (happened === 'attempted' && !outreach && !settings.billUnreachedAttempts) return { created: false, reason: 'The member was not reached and this was not an outreach attempt, so no charge was created.' };
  const written = note.author_classification === 'clinical' || note.author_classification === 'non_clinical' ? String(note.author_classification) : null;
  const classification = written ?? staff?.classification ?? null;

  const codes = await loadCodes(ctx);
  const coding = { date, classification, telehealth, outreach, code: (note.service_code as string) ?? null, modifiers: splitModifiers(note.modifiers), programType: (program?.type as string) ?? null };
  const rates = contract ? await contractRates(ctx, contract.id) : [];
  const chosen = selectRate(rates, coding);
  const codeRow = chosen.rate ? codes.find((c) => c.code === chosen.rate!.service_code && c.modifiers.length === chosen.rate!.modifiers.length && c.modifiers.every((m) => chosen.rate!.modifiers.includes(m))) ?? null : selectCode(codes, coding);
  const code = chosen.rate?.service_code ?? codeRow?.code ?? coding.code ?? null;
  const modifiers = chosen.rate?.modifiers ?? codeRow?.modifiers ?? coding.modifiers;
  if (!code) {
    // The service is still billable work: keep it as a held charge with no code, so it shows in billing with the reason,
    // instead of disappearing. The code is filled in when what is missing (usually the signer's staff type) is fixed.
    const reason = !classification ? `The staff type (clinical or non-clinical) of the person who signed note ${note.number} is not set, so the code and modifier cannot be chosen.` : `No code could be chosen for note ${note.number}: ${chosen.why}`;
    // No to-do of its own: the held charge puts "no code" (and a missing staff type) on the hold owner's one Billing fixes list.
    await logBilling(ctx, reason, 'note', noteId);
  }

  const { rule } = code ? unitRuleFor(contract, chosen.rate, codeRow) : { rule: null };
  const minutes = note.duration_minutes === null || note.duration_minutes === undefined ? null : Number(note.duration_minutes);
  const unitResult = rule ? computeUnits(rule, minutes) : null;
  const authorization = await find(ctx, 'authorization', note.authorization_id);
  const onNote = noteDiagnoses(note); const standing = (authorization?.diagnosis_code as string) ?? (contract?.default_diagnosis as string) ?? null;
  const line = await create(ctx, 'service_line', {
    member_id: memberId, episode_id: note.episode_id ?? null, note_id: noteId, payer_id: payerId, coverage_id: coverage?.id ?? null, contract_id: contract?.id ?? null, rate_id: chosen.rate?.id ?? null, program_id: programId,
    service_date: date, minutes, ...codeFields(code), modifier_1: modifiers[0] ?? null, modifier_2: modifiers[1] ?? null, modifier_3: modifiers[2] ?? null, modifier_4: modifiers[3] ?? null,
    units: unitResult && !unitResult.needsMinutes ? unitResult.units : n(note.units), unit_rule_used: unitResult ? unitResult.explanation.slice(0, 250) : null,
    place_of_service: pos, site_id: note.site_id ?? null, ...diagnosisFields(onNote.length ? onNote : standing ? [standing] : []), rendering_user_id: staffId, staff_classification: classification, rendering_npi: staff?.npi && validNpi(staff.npi) ? staff.npi : null,
    // The supervisor of record on the date of service, from Workforce, for a person who works under supervision.
    supervising_user_id: await supervisorOfRecord(ctx.agency.id, staffId, date),
    status: 'held', hold_detail: code ? 'Being checked.' : 'No procedure code yet.', is_outreach: outreach, telehealth, contact_method: (note.contact_method as string) ?? null, start_time: note.start_time ?? null, end_time: note.end_time ?? null,
    paid: 0, adjusted: 0, owner_id: null,
  });
  try { await update(ctx, 'note', noteId, { service_line_id: line.id }); } catch (error) { console.error('Billing: could not link the charge to its note', error); }
  // One encounter, one charge: an outreach attempt that reached the member the same day, by the same person, is this
  // contact, so its outreach charge stops (unless it is already on a claim).
  if (note.type !== 'outreach') {
    const same = await sameEncounterAttempts(ctx, String(note.member_id), date.slice(0, 10), staffId, { start_time: note.start_time, end_time: note.end_time });
    for (const l of same) {
      await update(ctx, 'service_line', l.id, { status: 'non_billable', non_billable_reason: `${SAME_CONTACT} ${String(note.number)} (one charge per visit).` }, 'One encounter, one charge');
      await syncHoldTasks(ctx, await get(ctx, 'service_line', l.id), []);
    }
  }
  await recheckLine(ctx, line.id);
  await applyVisit(ctx, noteId, line.id);
  const checked = await get(ctx, 'service_line', line.id);
  if (unitResult && !unitResult.needsMinutes && note.units !== null && note.units !== undefined && Number(note.units) !== unitResult.units) {
    await logBilling(ctx, `Note ${note.number} says ${count(note.units, 'unit')}, but the contract’s unit rule gives ${unitResult.units}. The charge uses ${unitResult.units}.`, 'service_line', line.id);
  }
  return { created: true, line: checked };
}

/**
 * Creates the charge for an outreach attempt marked "counts toward billing". DHCS pays ECM outreach attempts whether or not
 * the member was reached; the attempt record is the documentation. A correction of an earlier attempt makes no second charge.
 */
const REACHED = ['reached', 'reached_helper', 'booked'];

/** Outreach charges for attempts that reached the member on this day by this person, not yet on a claim. */
/** How a charge says its outreach attempt and a signed note were one and the same contact. The plan's return file counts that contact once, the same way. */
export const SAME_CONTACT = 'The same contact is billed on note';
const minutesOf = (time: unknown): number | null => { const m = /^(\d{1,2}):(\d{2})/.exec(String(time ?? '')); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };
/**
 * Whether an attempt and a note written the same day by the same person are one contact: the attempt falls within the
 * note's own times, with a quarter of an hour either side. A note with no start time cannot show they were apart, so the
 * attempt is not billed a second time.
 */
export function sameContact(attemptTime: string | null, attemptMinutes: number | null, noteStart: unknown, noteEnd: unknown): boolean {
  const at = minutesOf(attemptTime); const from = minutesOf(noteStart);
  if (at === null || from === null) return true;
  const to = Math.max(minutesOf(noteEnd) ?? from, from);
  return at <= to + 15 && at + Math.max(attemptMinutes ?? 0, 0) >= from - 15;
}
const clockIn = (zone: string, at: Date) => at.toLocaleTimeString('en-GB', { timeZone: zone, hour: '2-digit', minute: '2-digit', hour12: false });

async function sameEncounterAttempts(ctx: Ctx, memberId: string, date: string, staffId: string | null, note: { start_time?: unknown; end_time?: unknown }): Promise<Array<{ id: string }>> {
  const found = await openTags('billing', () => query<{ id: string; attempted_at: Date; duration_minutes: number | null }>(
    `select l.id, a.attempted_at, a.duration_minutes::int as duration_minutes from o_service_line l join o_outreach_attempt a on a.id = l.outreach_attempt_id
      where l.agency_id = $1 and l.deleted_at is null and l.member_id = $2 and l.service_date = $3::date and l.claim_id is null and l.status in ('ready','held','encounter_only')
        and a.outcome = any($4::text[]) and ($5::text is null or a.staff_id = $5)`, [ctx.agency.id, memberId, date, REACHED, staffId]));
  return found.filter((l) => sameContact(clockIn(ctx.agency.timezone, new Date(l.attempted_at)), l.duration_minutes, note.start_time, note.end_time));
}

/** Outreach charges stopped as "the same contact" when only the day matched: any that the times show was its own contact is billable work again. */
export async function restoreSeparateContacts(agencyId?: string): Promise<number> {
  const stopped = await query<{ id: string; agency_id: string; attempted_at: Date; duration_minutes: number | null; start_time: string | null; end_time: string | null; timezone: string }>(
    `select l.id, l.agency_id, a.attempted_at, a.duration_minutes::int as duration_minutes, n.start_time::text as start_time, n.end_time::text as end_time, g.timezone
       from o_service_line l join o_outreach_attempt a on a.id = l.outreach_attempt_id join agency g on g.id = l.agency_id
       join o_note n on n.agency_id = l.agency_id and l.non_billable_reason like $1 || ' ' || n.number || ' %'
      where l.deleted_at is null and l.status = 'non_billable' and l.claim_id is null and l.voided_at is null ${agencyId ? 'and l.agency_id = $2' : ''}`, agencyId ? [SAME_CONTACT, agencyId] : [SAME_CONTACT]);
  const apart = stopped.filter((l) => !sameContact(clockIn(l.timezone, new Date(l.attempted_at)), l.duration_minutes, l.start_time, l.end_time));
  if (!apart.length) return 0;
  const { systemCtx } = await import('../workflow/store.js');
  for (const l of apart) await inAgency(l.agency_id, async () => {
    const ctx = await systemCtx(l.agency_id);
    await update(ctx, 'service_line', l.id, { status: 'held', non_billable_reason: null, hold_detail: 'Being checked.' }, 'The attempt and the note were separate contacts that day');
    await recheckLine(ctx, l.id);
  });
  return apart.length;
}

export async function captureFromOutreach(ctx: Ctx, attemptId: string): Promise<CaptureResult> {
  const attempt = await get(ctx, 'outreach_attempt', attemptId);
  if (!attempt.billable) return { created: false, reason: 'The attempt is marked as not counting toward billing.' };
  // DHCS: a mass mailing, distribution email or bulk text is not an outreach attempt (BILL-045).
  if (attempt.method === 'mass') return { created: false, reason: 'A mass communication is not an outreach attempt, so it is not billed.' };
  if (attempt.corrects_id) return { created: false, reason: 'This corrects an earlier attempt, which keeps its own charge.' };
  const existing = await rows(ctx, 'service_line', 't.outreach_attempt_id = $2 and t.voided_at is null', [attemptId], 'limit 1');
  if (existing[0]) return { created: false, line: await get(ctx, 'service_line', existing[0].id), reason: 'This attempt already has a charge.' };
  // One encounter, one charge: a contact that reached the member and is written up in a signed service note is billed on the note.
  if (REACHED.includes(String(attempt.outcome))) {
    const at0 = attempt.attempted_at instanceof Date ? attempt.attempted_at : new Date(String(attempt.attempted_at));
    const day0 = dayIn(ctx.agency.timezone, at0);
    const notes = await openTags('billing', () => query<{ number: string; start_time: string | null; end_time: string | null }>(`select number, start_time::text as start_time, end_time::text as end_time from o_note where agency_id = $1 and deleted_at is null and member_id = $2 and service_date = $3::date and coalesce(type, '') <> 'outreach' and status in ('signed','amended') and ($4::text is null or author_id = $4 or signed_by = $4) order by created_at`,
      [ctx.agency.id, attempt.member_id, day0, attempt.staff_id ?? null]));
    const note = notes.find((x) => sameContact(clockIn(ctx.agency.timezone, at0), attempt.duration_minutes === null || attempt.duration_minutes === undefined ? null : Number(attempt.duration_minutes), x.start_time, x.end_time));
    if (note) return { created: false, reason: `This contact is billed on note ${note.number} (one charge per visit).` };
  }
  const settings = billingSettings(ctx);
  // The attempt's date in the agency's time zone, as the outreach tracker and every screen show it (not the UTC date).
  const at = attempt.attempted_at instanceof Date ? attempt.attempted_at : typeof attempt.attempted_at === 'string' ? new Date(attempt.attempted_at) : null;
  const date = at && !Number.isNaN(at.getTime()) ? dayIn(ctx.agency.timezone, at) : today(ctx);
  const episode = await find(ctx, 'episode', attempt.episode_id);
  const programId = (episode?.program_id as string) ?? null;
  const program = await find(ctx, 'program', programId);
  const staffId = (attempt.staff_id as string) ?? null;
  const staff = await staffFacts(ctx, staffId);
  const memberId = String(attempt.member_id);
  const coverage = await resolveCoverage(ctx, memberId, date, (episode?.payer_id as string) ?? null) ?? (episode?.payer_id ? null : await resolveCoverage(ctx, memberId, date, null, { programType: program?.type }));
  const payerId = (episode?.payer_id as string) ?? (coverage?.payer_id as string) ?? null;
  const contract = payerId ? await resolveContract(ctx, payerId, programId, date) : null;
  const method = String(attempt.method ?? '');
  const telehealth = settings.telehealthMethods.includes(method) || ['phone', 'text', 'email', 'video'].includes(method) || ['02', '10'].includes(String(attempt.place_of_service ?? ''));
  const classification = staff?.classification ?? null;
  const codes = await loadCodes(ctx);
  const coding = { date, classification, telehealth, outreach: true, code: null, modifiers: [] as string[], programType: (program?.type as string) ?? null };
  const chosen = selectRate(contract ? await contractRates(ctx, contract.id) : [], coding);
  const codeRow = chosen.rate ? null : selectCode(codes, coding);
  const code = chosen.rate?.service_code ?? codeRow?.code ?? null;
  const modifiers = chosen.rate?.modifiers ?? codeRow?.modifiers ?? [];
  const minutes = attempt.duration_minutes === null || attempt.duration_minutes === undefined ? null : Number(attempt.duration_minutes);
  const { rule } = code ? unitRuleFor(contract, chosen.rate, codeRow) : { rule: null };
  const unitResult = rule ? computeUnits(rule, minutes) : null;
  const authorization = (await rows(ctx, 'authorization', `t.member_id = $2 and t.status in ('approved', 'partial') and (t.start_date is null or t.start_date <= $3) and (t.end_date is null or t.end_date >= $3)`, [memberId, date], 'order by t.start_date desc nulls last limit 1'))[0] ?? null;
  const diagnosis = (authorization?.diagnosis_code as string) ?? (contract?.default_diagnosis as string) ?? null;
  const time = String(attempt.attempted_at ?? '').match(/T(\d{2}:\d{2})/)?.[1] ?? null;
  const line = await create(ctx, 'service_line', {
    member_id: memberId, episode_id: attempt.episode_id ?? null, outreach_attempt_id: attemptId, payer_id: payerId, coverage_id: coverage?.id ?? null, contract_id: contract?.id ?? null, rate_id: chosen.rate?.id ?? null, program_id: programId,
    service_date: date, minutes, ...codeFields(code), modifier_1: modifiers[0] ?? null, modifier_2: modifiers[1] ?? null, modifier_3: modifiers[2] ?? null, modifier_4: modifiers[3] ?? null,
    units: unitResult && !unitResult.needsMinutes ? unitResult.units : 1, unit_rule_used: unitResult ? unitResult.explanation.slice(0, 250) : null,
    place_of_service: (attempt.place_of_service as string) ?? (attempt.mobile_team ? '15' : null) ?? settings.posByContactMethod[method] ?? null, diagnosis_1: diagnosis, rendering_user_id: staffId, staff_classification: classification, rendering_npi: staff?.npi && validNpi(staff.npi) ? staff.npi : null,
    status: 'held', hold_detail: code ? 'Being checked.' : 'No procedure code yet.', is_outreach: true, telehealth, contact_method: method || null, start_time: time, paid: 0, adjusted: 0, owner_id: null,
  });
  await logBilling(ctx, `Charge ${line.number} made from an outreach attempt (${method || 'method not given'}, ${String(attempt.outcome ?? '')})`, 'service_line', line.id);
  return { created: true, line: await recheckLine(ctx, line.id) };
}

export interface ManualCharge {
  member_id: string; service_date: string; service_code?: string | null; revenue_code?: string | null; modifiers?: string[]; units?: number; minutes?: number | null; payer_id?: string | null; program_id?: string | null; episode_id?: string | null;
  place_of_service?: string | null; diagnoses?: string[]; rendering_user_id?: string | null; charge?: number | null; is_outreach?: boolean; telehealth?: boolean; start_time?: string | null; end_time?: string | null; calendar_event_id?: string | null;
  /** Last day, when one line covers several. */
  service_to?: string | null; line_note?: string | null; site_id?: string | null; supervising_user_id?: string | null; referring_provider_id?: string | null; authorization_id?: string | null; coverage_id?: string | null; claim_form?: string | null;
  /** Kept for the record: no claim is made. The amount may be zero. */
  no_claim?: boolean;
  /** The member pays: no payer and no coverage are looked for. The caller bills the member in the same step. */
  member_pays?: boolean;
}

/** The open charge batch for this person and day. Charge batches are out of the screens by the owner's decision (2026-12-23): a charge entered by hand gets none. */
export async function openChargeBatch(ctx: Ctx): Promise<RecordRow> {
  const day = today(ctx);
  const found = await rows(ctx, 'charge_batch', `t.user_id = $2 and t.batch_date = $3 and t.status = 'open'`, [ctx.user.id, day], 'order by t.created_at desc limit 1');
  if (found[0]) return found[0] as RecordRow;
  return create(ctx, 'charge_batch', { user_id: ctx.user.id, batch_date: day, status: 'open', charge_count: 0, charge_total: 0, owner_id: ctx.user.id });
}

/** Brings a charge batch's count and total up to date from its charges (voided charges do not count). */
export async function recountChargeBatch(ctx: Ctx, batchId: string): Promise<RecordRow> {
  const [sum] = await query<{ count: number; total: number }>(`select count(*)::int as count, coalesce(sum(charge), 0)::float as total from o_service_line where agency_id = $1 and deleted_at is null and charge_batch_id = $2 and voided_at is null`, [ctx.agency.id, batchId]);
  return update(ctx, 'charge_batch', batchId, { charge_count: sum!.count, charge_total: round2(sum!.total) });
}

/**
 * Closes a charge batch after the person enters the count and total from the day's work (encounter forms, logs).
 * If they differ from what was entered, the batch closes only with a note saying why.
 */
export async function closeChargeBatch(ctx: Ctx, batchId: string, input: { controlCount: number; controlTotal: number; note?: string | null }): Promise<{ batch: RecordRow; matches: boolean }> {
  const batch = await recountChargeBatch(ctx, batchId);
  if (batch.status !== 'open') throw badRequest('This batch is already closed.');
  const matches = n(batch.charge_count) === input.controlCount && Math.abs(n(batch.charge_total) - input.controlTotal) < 0.005;
  if (!matches && !(input.note ?? '').trim()) throw badRequest(`The batch total (${count(batch.charge_count, 'charge')}, $${n(batch.charge_total).toFixed(2)}) doesn't match ${input.controlCount} ($${input.controlTotal.toFixed(2)}). Fix the difference, or add a note explaining it to close the batch anyway.`);
  const saved = await update(ctx, 'charge_batch', batchId, { status: 'closed', control_count: input.controlCount, control_total: round2(input.controlTotal), closed_by: ctx.user.id, closed_at: now().toISOString(), ...(input.note ? { note: input.note.slice(0, 2000) } : {}) }, matches ? 'Closed: matches the day’s work' : `Closed with a difference: ${input.note}`);
  return { batch: saved, matches };
}

export async function reopenChargeBatch(ctx: Ctx, batchId: string, reason: string): Promise<RecordRow> {
  const batch = await get(ctx, 'charge_batch', batchId);
  if (batch.status !== 'closed') throw badRequest('This batch is open.');
  if (batch.user_id !== ctx.user.id && !ctx.can('billing.write_off')) throw badRequest('Only the person who entered it, or a billing manager, can reopen a batch.');
  return update(ctx, 'charge_batch', batchId, { status: 'open', closed_by: null, closed_at: null }, reason);
}

/** A charge entered by hand (no note). The code must be in the code library; price and units still come from the contract unless given. */
export async function createCharge(ctx: Ctx, given: ManualCharge): Promise<RecordRow> {
  let input = given;
  const codes = await loadCodes(ctx);
  const modifiers = (input.modifiers ?? []).map((m) => m.toUpperCase());
  if (!input.service_code && !input.revenue_code) throw badRequest('Enter a procedure code, or a revenue code for an institutional charge.');
  const status = input.service_code ? codeStatus(codes, input.service_code.toUpperCase(), modifiers) : 'known';
  if (status === 'unknown_code') throw needs(`Procedure code ${input.service_code} is not in the code library. Add it under Service codes first.`, { to: '/billing/setup/codes', label: 'Open Service codes', may: 'service_code.create' });
  if (status === 'unlisted_modifiers') throw badRequest(`${input.service_code} with ${modifiers.length ? `modifiers ${modifiers.join(', ')}` : 'no modifier'} isn't a valid combination in the code library.`);
  await refuseOutside(ctx, input.service_date, { code: input.service_code?.toUpperCase() ?? null, modifiers, place: input.place_of_service ?? null, diagnoses: input.diagnoses ?? [] });
  // With no program or episode chosen, the member's one open episode on the date supplies them, and its payer (BILL-074).
  if (!input.episode_id || !input.program_id) {
    const open = await rows(ctx, 'episode', `t.member_id = $2 and coalesce(t.stage, '') not in ('closed', 'discharged', 'declined') and (t.enrolled_on is null or t.enrolled_on <= $3) and (t.closed_on is null or t.closed_on >= $3) and ${tagsSql('t')}`, [input.member_id, input.service_date], 'order by t.created_at desc limit 2');
    const only = open.length === 1 ? open[0]! : null;
    if (only) input = { ...input, episode_id: input.episode_id ?? only.id, program_id: input.program_id ?? only.program_id ?? null, payer_id: input.member_pays ? null : input.payer_id ?? only.payer_id ?? null };
  }
  if (input.service_to && input.service_to < input.service_date) throw fieldError('service_to', 'The last date is before the first.');
  const [picked] = input.coverage_id ? await rows(ctx, 'coverage', 't.id = $2 and t.member_id = $3', [input.coverage_id, input.member_id], 'limit 1') : [];
  if (input.coverage_id && !picked) throw fieldError('coverage_id', 'Choose a coverage of this member.');
  const [auth] = input.authorization_id ? await rows(ctx, 'authorization', 't.id = $2 and t.member_id = $3', [input.authorization_id, input.member_id], 'limit 1') : [];
  if (input.authorization_id && !auth) throw fieldError('authorization_id', 'Choose an authorization of this member.');
  if (picked?.payer_id) input = { ...input, payer_id: String(picked.payer_id) };
  const coverage = input.member_pays ? null : picked ?? await resolveCoverage(ctx, input.member_id, input.service_date, input.payer_id ?? null, { programType: (await find(ctx, 'program', input.program_id))?.type });
  const site = await find(ctx, 'site', input.site_id);
  // Nobody is named as the provider who was not chosen: the person typing a charge gave no service. An empty one stays empty, and the check says so.
  const staffId = input.rendering_user_id ?? null;
  const staff = await staffFacts(ctx, staffId);
  const overrides: Row[] = [];
  if (typeof input.charge === 'number') overrides.push({ code: 'manual_price', by: ctx.user.id, at: now().toISOString(), reason: 'Charge entered manually' });
  // Units that somebody typed stay theirs. Where the contract's rule gives another number from the minutes, billing is asked; they are never changed afterwards.
  if (typeof input.units === 'number') overrides.push({ code: 'manual_units', by: ctx.user.id, at: now().toISOString(), reason: 'Units entered manually' });
  if (auth) overrides.push({ code: 'manual_authorization', by: ctx.user.id, at: now().toISOString(), reason: 'Authorization chosen manually' });
  const line = await create(ctx, 'service_line', {
    member_id: input.member_id, episode_id: input.episode_id ?? null, payer_id: input.payer_id ?? (coverage?.payer_id as string) ?? null, coverage_id: coverage?.id ?? null, program_id: input.program_id ?? null,
    service_date: input.service_date, minutes: input.minutes ?? null, service_code: input.service_code?.toUpperCase() || null, revenue_code: input.revenue_code || null, modifier_1: modifiers[0] ?? null, modifier_2: modifiers[1] ?? null, modifier_3: modifiers[2] ?? null, modifier_4: modifiers[3] ?? null,
    units: input.units ?? 0, place_of_service: input.place_of_service ?? (site?.place_of_service as string) ?? null, site_id: site?.id ?? null, service_to: input.service_to && input.service_to !== input.service_date ? input.service_to : null, line_note: input.line_note?.trim() || null, authorization_id: auth?.id ?? null, claim_form: input.claim_form ?? null,
    supervising_user_id: input.supervising_user_id ?? await supervisorOfRecord(ctx.agency.id, staffId, input.service_date), referring_provider_id: input.referring_provider_id ?? null, diagnosis_1: input.diagnoses?.[0] ?? null, diagnosis_2: input.diagnoses?.[1] ?? null, diagnosis_3: input.diagnoses?.[2] ?? null, diagnosis_4: input.diagnoses?.[3] ?? null,
    rendering_user_id: staffId, staff_classification: staff?.classification ?? null, rendering_npi: staff?.npi && validNpi(staff.npi) ? staff.npi : null,
    charge: input.charge ?? null, balance: input.charge ?? null, expected: null, paid: 0, adjusted: 0, status: 'held', hold_detail: 'Being checked.', is_outreach: Boolean(input.is_outreach), telehealth: Boolean(input.telehealth),
    start_time: input.start_time ?? null, end_time: input.end_time ?? null, calendar_event_id: input.calendar_event_id ?? null, overrides,
  });
  const checked = await recheckLine(ctx, line.id);
  return input.no_claim ? setNonBillable(ctx, line.id, 'Kept for the record, no claim') : checked;
}

/** What a charge would come to, and which charges it repeats, before it is saved. The units and amount are those saving it would give:
 *  the charge is made exactly as it will be, and taken back (`rehearse`). A second way of working them out would show one number and save another. */
export async function previewCharge(ctx: Ctx, given: Omit<ManualCharge, 'service_code' | 'revenue_code' | 'units'> & { service_code: string; units?: number | null }) {
  const code = given.service_code.toUpperCase(); const modifiers = (given.modifiers ?? []).map((m) => m.toUpperCase()); const codes = await loadCodes(ctx); const revenue = /^\d{4}$/.test(code); const known = revenue ? 'known' as const : codeStatus(codes, code, modifiers);
  const row = codes.find((c) => c.active && c.code === code && sameModifiers(c.modifiers, modifiers)) ?? codes.find((c) => c.active && c.code === code) ?? null;
  const mods = (r: Row) => modifiersOf(r).sort().join(' '); const same = (await rows(ctx, 'service_line', "t.member_id = $2 and t.service_date = $3 and coalesce(t.service_code, t.revenue_code) = $4 and t.status <> 'non_billable'", [given.member_id, given.service_date, code])).filter((r) => mods(r) === [...modifiers].sort().join(' '));
  // What saving would refuse, it refuses then, at the field; here it only means there is no amount to show.
  const saved = known === 'known' ? await rehearse(() => createCharge(ctx, { ...given, modifiers, service_code: revenue ? null : code, revenue_code: revenue ? code : null, units: given.units ?? undefined })).catch((e: unknown) => { if (e instanceof HttpError) return null; throw e; }) : null;
  const differs = (((saved?.check_results as Row | null)?.findings ?? []) as Row[]).find((f) => f.code === 'units_changed')?.message as string | undefined;
  return { code: known, name: row?.name ?? null, units: saved ? n(saved.units) : given.units ?? null, charge: saved?.charge === null || saved?.charge === undefined ? null : n(saved.charge), priced: Boolean(saved), differs: differs ?? null,
    duplicates: same.map((r) => ({ id: String(r.id), number: String(r.number) })), scope: given.rendering_user_id ? await scopeWarning(ctx, given.rendering_user_id, code, given.service_date) : null };
}

/** Typed units on a draft claim are held the same way: the full check does not run there, so the finding is kept up to date by itself. */
export async function checkTypedUnits(ctx: Ctx, lineId: string): Promise<RecordRow> {
  const line = await get(ctx, 'service_line', lineId); const contract = await find(ctx, 'payer_contract', line.contract_id); const modifiers = modifiersOf(line);
  const rate = contract ? (await contractRates(ctx, contract.id)).find((r) => r.id === line.rate_id) ?? null : null;
  const codeRow = (await loadCodes(ctx)).find((c) => c.code === line.service_code && sameModifiers(c.modifiers, modifiers)) ?? null; const { rule } = unitRuleFor(contract, rate, codeRow);
  const message = rule && typedUnits(line) ? unitsDiffer(rule, line.minutes === null || line.minutes === undefined ? null : Number(line.minutes), n(line.units), daysOf(line)) : null;
  const before = (line.check_results as Row | null) ?? {}; const kept = ((before.findings ?? []) as Row[]).filter((f) => f.code !== 'units_changed');
  const accepted = ((line.overrides ?? []) as Row[]).some((o) => o.code === 'units_changed');
  const findings = message ? [...kept, { code: 'units_changed', level: accepted ? 'info' : 'hold', reason: 'units_to_confirm', message, owner: 'Billing specialist', overridable: true, overridden: accepted }] : kept;
  return kept.length === ((before.findings ?? []) as Row[]).length && !message ? line : update(ctx, 'service_line', lineId, { check_results: { ...before, findings } });
}

/** A person with billing rights accepts a check (for example "these were two separate contacts") and gives the reason. */
export async function overrideCheck(ctx: Ctx, lineId: string, code: string, reason: string, basis?: string): Promise<RecordRow> {
  // A charge goes out without an authorization only on the plan's own word, recorded beside the reason (ELIG-236).
  const allows = code === 'no_authorization' ? String(basis ?? '').trim() : '';
  if (code === 'no_authorization') assertCan(ctx, 'billing.release_held');
  if (code === 'no_authorization' && allows.length < 10) throw badRequest('Record the plan rule or the plan’s answer that allows this charge without an authorization.');
  if (!overridableCodes.includes(code)) throw badRequest('This check can’t be accepted manually. Fix the problem it names.');
  const line = await get(ctx, 'service_line', lineId);
  const claim = line.claim_id ? await get(ctx, 'claim', String(line.claim_id)) : null;
  if (claim && (claim.status !== 'draft' || code !== 'units_changed')) throw badRequest('This charge is already on a claim.');
  const overrides = Array.isArray(line.overrides) ? [...(line.overrides as Row[])] : [];
  if (!overrides.some((o) => o.code === code)) overrides.push({ code, by: ctx.user.id, by_name: ctx.user.name, at: now().toISOString(), reason: allows ? `${reason} Allowed by: ${allows}` : reason });
  await update(ctx, 'service_line', lineId, { overrides, ...(allows ? { auth_release: allows.slice(0, 250) } : {}) }, reason);
  return claim ? checkTypedUnits(ctx, lineId) : recheckLine(ctx, lineId);
}

export async function setNonBillable(ctx: Ctx, lineId: string, reason: string, voided = false): Promise<RecordRow> {
  const line = await get(ctx, 'service_line', lineId);
  if (line.claim_id) throw badRequest('This charge is on a claim. Void or replace the claim instead.');
  if (!OPEN.includes(String(line.status))) throw badRequest('Only a charge that has not been billed can be marked not billable.');
  const saved = await update(ctx, 'service_line', lineId, { status: 'non_billable', non_billable_reason: reason.slice(0, 250), non_billable_by: ctx.user.id.startsWith('system') ? null : ctx.user.id, non_billable_at: now().toISOString(), hold_reason: null, hold_detail: null, hold_reasons: [], held_at: null, approved_at: null, approved_by: null, auth_counted: false, ...(voided ? { voided_at: now().toISOString(), void_reason: reason.slice(0, 250) } : {}) }, reason);
  await syncHoldTasks(ctx, saved, []);
  await recomputeAuthorization(ctx, line.authorization_id as string);
  await syncUnitEntries(ctx, lineId);
  if (line.charge_batch_id && voided) await recountChargeBatch(ctx, String(line.charge_batch_id));
  return saved;
}

/** The note behind a charge no longer stands. A charge that is on no claim is voided, whatever its state, and its units go back to the authorization. */
export async function voidChargeOfNote(ctx: Ctx, lineId: string, why: string, reason: string): Promise<RecordRow> {
  const line = await get(ctx, 'service_line', lineId); if (line.claim_id) throw badRequest('This charge is on a claim. Void or replace the claim instead.');
  if (OPEN.includes(String(line.status))) await setNonBillable(ctx, lineId, why, true);
  return update(ctx, 'service_line', lineId, { non_billable_reason: why.slice(0, 250), voided_at: line.voided_at ?? now().toISOString(), void_reason: reason.slice(0, 250) }, reason);
}

/** Who pays for a service instead of the health plan: the shares on the charge, and a grant it was charged to, unless two people approved the exception (BILL-259, 262). */
export async function paidElsewhere(ctx: Ctx, line: Row): Promise<string[]> {
  const grants = await query<{ name: string }>(`select g.name from o_grant_allocation a join o_grant g on g.id = a.grant_id where a.agency_id = $1 and a.service_line_id = $2 and a.kind = 'charged_to' and a.removed_at is null and a.deleted_at is null
    and not exists (select 1 from o_funding_flag f where f.allocation_id = a.id and f.status = 'resolved' and f.resolution = 'exception' and f.deleted_at is null)`, [ctx.agency.id, line.id]);
  return [...new Set([...(Array.isArray(line.funding) ? line.funding as Row[] : []).filter((s) => !s.plan).map((s) => String(s.name)), ...grants.map((g) => g.name)])];
}
export async function recheckOpenCharge(ctx: Ctx, lineId: string): Promise<void> { const line = await find(ctx, 'service_line', lineId); if (line && !line.claim_id && OPEN.includes(String(line.status))) await recheckLine(ctx, lineId); }

export async function restoreBillable(ctx: Ctx, lineId: string): Promise<RecordRow> {
  const line = await get(ctx, 'service_line', lineId);
  if (line.status !== 'non_billable' || line.claim_id) throw badRequest('Only a charge marked not billable can be restored to billing.');
  if (line.voided_at) throw badRequest('A voided charge can\'t be restored. Create it again from its note.');
  // A service that a grant or the agency pays, wholly or in part, is never the plan's again without changing what pays for it.
  const others = await paidElsewhere(ctx, line); if (others.length) throw badRequest(`${others.join(' and ')} pays for this service. Change its funding, or take it off the grant, first.`);
  await update(ctx, 'service_line', lineId, { status: 'held', non_billable_reason: null, non_billable_by: null, non_billable_at: null });
  return recheckLine(ctx, lineId);
}

// ---------- Reacting to changes elsewhere ----------

/** Billing coded the note after its charge was made: the charge follows, as long as no claim was made from it. */
async function recodeDiagnoses(ctx: Ctx, note: Row): Promise<void> {
  const line = await find(ctx, 'service_line', note.service_line_id); if (!line || line.claim_id || !OPEN.includes(String(line.status))) return;
  const codes = noteDiagnoses(note); const next = diagnosisFields(codes);
  if (codes.length && Object.entries(next).some(([k, v]) => String(line[k] ?? '') !== String(v ?? ''))) await update(ctx, 'service_line', String(line.id), { ...next, approved_at: null, approved_by: null }, `Codes taken from note ${String(note.number)}`);
  await recheckLine(ctx, String(line.id));
}
export async function onBillingRecordEvent(event: { type: string; ctx: Ctx; object: string; record: RecordRow; changes: Record<string, { from: unknown; to: unknown }> }): Promise<void> {
  const { ctx, object, record, changes, type } = event;
  if (type === 'deleted') return;
  switch (object) {
    case 'work_item':
      if (changes.status && ['resolved', 'written_off'].includes(String(record.status))) await (await import('./denials.js')).closeAmendments(ctx, String(record.id));
      break;
    case 'note': {
      const signed = ['signed', 'amended'].includes(String(record.status));
      if (signed && record.billable && !record.service_line_id && (type === 'created' || changes.status || changes.billable)) await captureFromNote(ctx, record.id);
      else if (record.service_line_id && signed && CODED.some((k) => changes[k])) await recodeDiagnoses(ctx, record).catch(logFailure('Copy a note’s codes to its charge'));
      else if (record.service_line_id && changes.status) await recheckLine(ctx, String(record.service_line_id)).catch(logFailure('Recheck the charge after a note change'));
      break;
    }
    case 'outreach_attempt':
      if (record.billable && (type === 'created' || changes.billable)) await captureFromOutreach(ctx, record.id).catch((error) => console.error('Billing: could not make the charge for an outreach attempt', error));
      break;
    case 'episode':
      // When the member's agreement or enrollment date is recorded after a note was billed as outreach, that note's
      // charge (still unbilled) is coded again as a service from that date on.
      if (changes.enrolled_on || changes.engagement_status || changes.engagement_status_date || changes.not_enrolled_reason || changes.stage) {
        const settings = billingSettings(ctx);
        const open = await rows(ctx, 'service_line', `t.episode_id = $2 and t.is_outreach and t.note_id is not null and t.claim_id is null and t.status in ('ready', 'held', 'encounter_only')`, [record.id]);
        for (const l of open) {
          if (!agreedBy(record, String(l.service_date))) continue;
          const note = await find(ctx, 'note', l.note_id);
          if (!note || settings.outreachNoteTypes.includes(String(note.type ?? ''))) continue;
          await update(ctx, 'service_line', l.id, { is_outreach: false, service_code: null, modifier_1: null, modifier_2: null, modifier_3: null, modifier_4: null, rate_id: null }, 'The member had agreed by the date of service, so this is a service, not outreach');
          await recheckLine(ctx, l.id);
        }
        if (changes.stage) await recheckWhere(ctx, `t.episode_id = $2 and not coalesce(t.is_outreach, false)`, [record.id]);
      }
      // The fixes go with the case to whoever leads it now.
      if (type !== 'created' && (changes.care_manager_id || changes.supervisor_id)) await recheckWhere(ctx, `t.episode_id = $2 and t.status = 'held'`, [record.id]);
      break;
    // An answer to a request to limit sharing holds the charges of that care, and its end frees them.
    case 'records_request':
      if (record.member_id && record.limit_payer_id && (changes.limit_decision || changes.limit_ended_on)) await recheckWhere(ctx, 't.member_id = $2', [record.member_id]);
      break;
    case 'consent': case 'diagnosis':
      if (record.member_id) await recheckWhere(ctx, object === 'consent' ? "t.member_id = $2 and t.hold_reasons @> array['sensitive_disclosure']" : 't.member_id = $2', [record.member_id]);
      break;
    case 'member':
      if (['housing_status', 'no_fixed_address', 'date_of_birth', 'sex_at_birth'].some((k) => changes[k]) && type !== 'created') await recheckWhere(ctx, 't.member_id = $2', [record.id]);
      break;
    case 'coverage': case 'eligibility_check':
      if (record.member_id) await recheckWhere(ctx, `t.member_id = $2`, [record.member_id]);
      break;
    case 'authorization': {
      const keys = Object.keys(changes).filter((k) => k !== 'units_used' && k !== 'units_booked');
      // What the plan approved is used up in the order of the services: a later charge never keeps the room of an earlier one.
      if (type !== 'created' && keys.some((k) => ['units_authorized', 'units_used_prior', 'amount_authorized', 'max_per_day', 'max_per_week', 'max_per_month', 'status', 'start_date', 'end_date'].includes(k))) await query(`update o_service_line set auth_counted = false where agency_id = $1 and authorization_id = $2 and deleted_at is null and claim_id is null and status = any($3::text[])`, [ctx.agency.id, record.id, OPEN]);
      if (record.member_id && (type === 'created' || keys.length)) await recheckWhere(ctx, `t.member_id = $2 and (t.status = 'held' or t.authorization_id = $3)`, [record.member_id, record.id]); await recomputeAuthorization(ctx, record.id);
      break;
    }
    case 'rate':
      if (record.contract_id) await recheckWhere(ctx, `t.contract_id = $2 and coalesce(t.service_code, t.revenue_code) = $3`, [record.contract_id, record.service_code || record.revenue_code]);
      break;
    case 'payer_contract':
      await recheckWhere(ctx, `(t.contract_id = $2 or (t.contract_id is null and t.payer_id = $3))`, [record.id, record.payer_id]);
      if (changes.filing_rule || changes.filing_months || changes.timely_filing_days || changes.reduction_tiers) {
        const { refreshFilingDeadlines } = await import('./claims.js');
        await refreshFilingDeadlines(ctx, { contractId: record.id });
      }
      break;
    case 'payer_enrollment':
      // A provider's enrollment with a payer holds or frees that provider's charges to it (WORK-056). A group enrollment covers everybody.
      if (record.payer_id && (type === 'created' || ['status', 'effective_date', 'end_date', 'payer_id', 'user_id', 'kind', 'counties', 'owner_id'].some((k) => changes[k]))) {
        const payers = [...new Set([record.payer_id, changes.payer_id?.from].filter(Boolean))]; const everyone = record.kind !== 'individual' || changes.kind || changes.user_id;
        await recheckWhere(ctx, `t.payer_id = any($2::uuid[])${everyone ? '' : ' and t.rendering_user_id = $3'}`, everyone ? [payers] : [payers, record.user_id]);
      }
      break;
    case 'staff_profile':
      if (record.user_id && type !== 'created' && ['staff_classification', 'taxonomy_code'].some((k) => changes[k])) await recheckWhere(ctx, `t.rendering_user_id = $2`, [record.user_id]);
      break;
    case 'program_qualification': case 'staff_credential':
      // A certificate that is renewed, or a qualification that is completed, frees that person's charges.
      if (record.user_id) await recheckWhere(ctx, `t.rendering_user_id = $2`, [record.user_id]);
      break;
    case 'payer_coding_rule':
      if (record.payer_id) await recheckWhere(ctx, `t.payer_id = $2`, [record.payer_id]);
      break;
    case 'billing_provider':
      // Which one is in effect on a date decides whether a charge can be billed.
      if (type === 'created' || changes.effective_from || changes.effective_to || changes.is_default) await recheckWhere(ctx, 't.service_date is not null', []);
      break;
    case 'payer':
      if (changes.timely_filing_days) {
        const { refreshFilingDeadlines } = await import('./claims.js');
        await refreshFilingDeadlines(ctx, { payerId: record.id });
      }
      break;
    default: break;
  }
}

/** The primary supervisor of record for a person on a date, from Workforce (supervision assignments). Null when the person is not under supervision. */
export async function supervisorOfRecord(agencyId: string, userId: string | null | undefined, date: string): Promise<string | null> {
  if (!userId) return null;
  const rows = await query<{ supervisor_id: string }>(
    `select supervisor_id from o_supervision_assignment where agency_id = $1 and supervisee_id = $2 and deleted_at is null and supervisor_id is not null and start_date <= $3 and (end_date is null or end_date >= $3)
      order by is_primary desc nulls last, start_date desc limit 1`, [agencyId, userId, date]);
  return rows[0]?.supervisor_id ?? null;
}

// A finding's sentence is saved with the charge, and with the claim it is on. Those saved before the Staff area had its
// name are reworded once, so the screens never send anyone to a menu that does not exist.
const REWORDED: Array<[string, string]> = [
  ['The staff type was set manually; no license or certification is on file in Workforce to support it.', 'Staff classification was set manually. No license or certification is on file under Staff > Credentials to support it.'],
  ['Verify the license in Workforce, under Credentials.', 'Verify the license under Staff > Credentials.'],
];
for (const [table, column] of [['o_service_line', 'check_results'], ['o_claim', 'scrub_results']] as const) for (const [before, after] of REWORDED) {
  registerDdl(`update ${table} set ${column} = replace(${column}::text, '${before}', '${after}')::jsonb where ${column}::text like '%${before}%'`);
}
