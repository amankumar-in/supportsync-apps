// How a payer wants a service reported (BILL-003, 005, 007, 020, 021, 023, 034, 041): the billing provider in effect on the date,
// who stands on the line, modifiers, place of service and taxonomy codes. Every rule is a dated record the agency enters with its
// source; it is used only while its status is "Confirmed by plan" or "Agency policy". Where nothing is on file, nothing is assumed.
// Precedent: the payer billing rules of the leading billing products, which hold a claim until the rule for the payer is known.
import type { Ctx } from '../../lib/context.js';
import { query } from '../../db/client.js';
import { addDays } from '../../lib/agency-date.js';
import { licensesOf } from '../workforce/license.js';
import { monthsAfter } from './deadlines.js';
import { billingSettings, find, isoDate, rows, staffFacts, type Row, type StaffFacts } from './store.js';
import { validNpi } from './claim-scrub.js';

/** In effect on the date, and answered: a rule that is not configured is a question on file, not a rule. */
export const ruleInForce = (r: Row, date: string): boolean => !['not_configured', 'inactive'].includes(String(r.status ?? '')) && (!r.effective_from || String(isoDate(r.effective_from)) <= date) && (!r.effective_to || String(isoDate(r.effective_to)) >= date);

/** The payer's rules in effect on a date. One for the contract stands before one for the payer, and a later start before an earlier one. */
export async function rulesOf(ctx: Ctx, payerId: unknown, contractId: unknown, date: string): Promise<Row[]> {
  if (!payerId) return [];
  const list = await rows(ctx, 'payer_coding_rule', 't.payer_id = $2 and (t.contract_id is null or t.contract_id = $3)', [payerId, contractId ?? null], 'order by (t.contract_id is not null) desc, t.effective_from desc, t.created_at desc');
  return list.filter((r) => ruleInForce(r, date));
}
/** A number of days that one payer has for itself (its own warning before the filing deadline, its time to answer a claim), as SQL: the dated rule in effect on the day, else the agency's number. */
export const payerDaysSql = (kind: 'filing_alert' | 'no_response', payer: string, day: string, agencyDays: string, agency = '$1'): string => `coalesce((select r.days::int from o_payer_coding_rule r where r.agency_id = ${agency} and r.payer_id = ${payer} and r.contract_id is null and r.deleted_at is null and r.kind = '${kind}' and r.days > 0
  and coalesce(r.status, '') in ('confirmed', 'agency_policy') and r.effective_from <= ${day}::date and (r.effective_to is null or r.effective_to >= ${day}::date) order by r.effective_from desc, r.created_at desc limit 1), ${agencyDays}::int)`;
/** The same for one payer whose rules are at hand. */
export const daysOfRule = (rules: Row[], kind: 'filing_alert' | 'no_response', agencyDays: number): number => { const own = rules.find((r) => r.kind === kind && !r.contract_id && Number(r.days) > 0); return own ? Number(own.days) : agencyDays; };
export const words = (v: unknown): string[] => String(v ?? '').split(/\s+/).filter(Boolean);
const PHONE = ['phone', 'text', 'email'];

// ----- The billing provider -----
const providerOn = (p: Row, date: string) => (!p.effective_from || String(isoDate(p.effective_from)) <= date) && (!p.effective_to || String(isoDate(p.effective_to)) >= date);
/** The billing provider for a date of service: the contract's own, else the agency's default. One whose dates do not cover the day is never used, and never replaced silently by another when the contract names it. */
export async function providerFor(ctx: Ctx, contract: Row | null, date: string, line?: Row | null): Promise<{ provider: Row | null; problem: string | null }> {
  // Somebody whose services go under another billing provider with this payer (their enrollment says so) comes first.
  const biller = line ? await (await import('./claim-identity.js')).ownBiller(ctx, line, date) : null;
  if (biller) { const own = (await rows(ctx, 'billing_provider', 't.id = $2', [biller]))[0] ?? null; return own && providerOn(own, date) ? { provider: own, problem: null } : { provider: null, problem: `${own ? String(own.legal_name) : 'The billing provider'} of this staff member’s payer enrollment is ${own ? `not in effect on ${date}` : 'no longer on file'}. Correct it, or change the enrollment.` }; }
  if (contract?.billing_provider_id) {
    const own = (await rows(ctx, 'billing_provider', 't.id = $2', [contract.billing_provider_id]))[0] ?? null;
    if (own && providerOn(own, date)) return { provider: own, problem: null };
    return { provider: null, problem: own ? `${String(own.legal_name)}, the billing provider of the contract, is not in effect on ${date}. Correct its dates or choose another billing provider on the contract.` : 'The billing provider of the contract is no longer on file. Choose another one on the contract.' };
  }
  const all = await rows(ctx, 'billing_provider', 'true', [], 'order by coalesce(t.is_default, false) desc, t.effective_from desc nulls last, t.created_at asc');
  const now = all.find((p) => providerOn(p, date)) ?? null;
  return { provider: now, problem: now || !all.length ? null : `No billing provider is in effect on ${date}. Correct the dates of the billing provider, or add the one that was in effect.` };
}

// ----- Who stands on the line -----
export interface Reported {
  rendering: 'person' | 'supervisor' | 'none'; supervising: boolean; supervisorId: string | null; supervisor: StaffFacts | null;
  /** Modifiers the supervision rule adds. */
  modifiers: string[];
  /** The rule about supervision covers this person, so the agency's own look at a trainee's service is not needed as well. */
  supervised: boolean;
  problem: 'no_npi_rule' | 'no_npi_hold' | 'supervisor_missing' | 'supervisor_no_npi' | null;
}
/** Does the rule cover this staff member: anybody without a full license, only staff without a license, or only associates and trainees. */
async function covers(ctx: Ctx, rule: Row, line: Row, staff: StaffFacts | null, date: string): Promise<boolean> {
  if (!line.rendering_user_id) return false;
  const held = await licensesOf(ctx, String(line.rendering_user_id), date);
  const full = (l: { full: boolean | null; name: string }) => l.full ?? !/\b(ASW|AMFT|APCC)\b/i.test(l.name);
  if (held.some(full)) return false;
  const associate = Boolean(staff?.trainee) || held.length > 0;
  return rule.applies_to === 'associate' ? associate : rule.applies_to === 'unlicensed' ? !associate : true;
}
/** What the payer's rules say about the provider on this charge. Medicare Part B has its own way (medicare.ts), an institutional claim and an invoice name nobody per line. */
export async function reportedOn(ctx: Ctx, input: { line: Row; payer: Row | null; rules: Row[]; staff: StaffFacts | null; form: string | null; date: string }): Promise<Reported | null> {
  const { line, payer, rules, staff, date } = input;
  if (!payer || payer.type === 'medicare_b' || payer.type === 'self_pay' || line.self_pay || ['837i', 'invoice'].includes(String(input.form ?? ''))) return null;
  const rule = (kind: string) => rules.find((r) => r.kind === kind) ?? null;
  const out: Reported = { rendering: 'person', supervising: false, supervisorId: null, supervisor: null, modifiers: [], supervised: false, problem: null };
  if (rule('rendering_provider')?.report_as === 'billing_only') return { ...out, rendering: 'none' };
  const supervisor = async () => {
    const { supervisorOfRecord } = await import('./lines.js');
    out.supervisorId = (line.supervising_user_id as string) ?? await supervisorOfRecord(ctx.agency.id, line.rendering_user_id as string, date);
    out.supervisor = out.supervisorId ? await staffFacts(ctx, out.supervisorId, date) : null;
    if (!out.supervisorId) out.problem = 'supervisor_missing'; else if (!out.supervisor?.npi || !validNpi(out.supervisor.npi)) out.problem = 'supervisor_no_npi';
  };
  const under = rules.filter((r) => r.kind === 'incident_to' && r.report_as);
  for (const r of under) if (await covers(ctx, r, line, staff, date)) {
    out.supervised = true; out.modifiers = words(r.modifiers);
    if (r.report_as !== 'person') { await supervisor(); if (r.report_as === 'supervisor') { out.rendering = 'supervisor'; return out; } out.supervising = true; }
    break;
  }
  if (line.rendering_npi && validNpi(line.rendering_npi)) return out;
  const none = rule('no_npi');
  if (none?.report_as === 'billing_only') out.rendering = 'none';
  else if (none?.report_as === 'supervisor') { out.rendering = 'supervisor'; out.supervising = false; if (!out.supervisorId) await supervisor(); }
  else out.problem = none ? 'no_npi_hold' : 'no_npi_rule';
  return out;
}

/** Modifiers and place of service that the payer's rules add to a charge. */
export function codingFrom(rules: Row[], line: Row): { modifiers: string[]; pos: string | null } {
  const method = String(line.contact_method ?? ''); const tele = line.telehealth ? rules.find((r) => r.kind === (PHONE.includes(method) ? 'telehealth_audio' : 'telehealth_video')) : null;
  const required = rules.filter((r) => r.kind === 'required_modifier' && (!r.service_code || r.service_code === line.service_code));
  const place = rules.find((r) => r.kind === 'place_of_service' && r.contact_method === method);
  return { modifiers: [...new Set([...words(tele?.modifiers), ...required.flatMap((r) => words(r.modifiers))])], pos: (tele?.place_of_service as string) || (place?.place_of_service as string) || null };
}

// ----- Overpayments -----
/** The day an overpayment has to be back, by the contract's own rule. Null when the contract has none: then the agency's number of days counts. */
export async function overpaymentDue(ctx: { agencyId: string; query: typeof query }, input: { claimId?: unknown; lineId?: unknown; remittanceId?: unknown; found: string }): Promise<string | null> {
  const [k] = await ctx.query<Row>(`select k.overpayment_rule, k.overpayment_days, k.overpayment_months from o_payer_contract k where k.agency_id = $1 and k.id = coalesce((select contract_id from o_service_line where id = $2::uuid and agency_id = $1), (select contract_id from o_claim where id = $3::uuid and agency_id = $1))`, [ctx.agencyId, input.lineId ?? null, input.claimId ?? null]);
  if (!k?.overpayment_rule) return null;
  if (k.overpayment_rule === 'days_from_identified') return Number(k.overpayment_days) > 0 ? addDays(input.found, Number(k.overpayment_days)) : null;
  const { remittanceDay } = await import('./remittance-dates.js');
  const [r] = input.remittanceId ? await ctx.query<Row>(`select issued_on, received_on, payment_date from o_remittance where id = $2 and agency_id = $1`, [ctx.agencyId, input.remittanceId]) : [];
  // Without a remittance on file the day it was found is the earliest day known.
  const from = (r && remittanceDay(r)) || input.found;
  if (k.overpayment_rule === 'days_from_remittance') return Number(k.overpayment_days) > 0 ? addDays(from, Number(k.overpayment_days)) : null;
  return Number(k.overpayment_months) > 0 ? monthsAfter(from, Number(k.overpayment_months)) : null;
}

// ----- Who is told -----
/** The people an alert about this payer and program goes to: the contract's billing owner and backup, else the agency's follow-up owner, else every billing specialist. */
export async function billingPeople(ctx: Ctx, about: { contractId?: unknown; payerId?: unknown; programId?: unknown }): Promise<string[]> {
  const contract = about.contractId ? await find(ctx, 'payer_contract', about.contractId)
    : about.payerId ? (await rows(ctx, 'payer_contract', `t.payer_id = $2 and coalesce(t.status, 'active') = 'active' and (t.program_id = $3 or t.program_id is null or $3::uuid is null)`, [about.payerId, about.programId ?? null], 'order by (t.program_id is not null) desc, (t.billing_owner_id is not null) desc, t.effective_from desc limit 1'))[0] ?? null : null;
  const named = [contract?.billing_owner_id, contract?.billing_backup_id].filter(Boolean).map(String);
  const active = named.length ? (await query<{ user_id: string }>(`select user_id from membership where agency_id = $1 and status = 'active' and user_id = any($2::text[])`, [ctx.agency.id, named])).map((r) => r.user_id) : [];
  if (active.length) return named.filter((x) => active.includes(x));
  const owner = billingSettings(ctx).followUpOwnerId as string | null; if (owner) return [owner];
  return (await query<{ user_id: string }>(`select m.user_id from membership m join role r on r.id = m.role_id where m.agency_id = $1 and m.status = 'active' and r.key = 'billing_specialist' order by m.created_at`, [ctx.agency.id])).map((r) => r.user_id);
}

/** Dollar amounts taken out of a sentence, for people who do not see rates (BILL-017, BILL-089). */
export const withoutAmounts = (text: string): string => text.replace(/\$\s?\d[\d,]*(\.\d+)?/g, 'an amount');
