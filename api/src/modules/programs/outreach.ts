// How much outreach a plan wants before a case may be called "unable to reach". The numbers are the plan's rules (rule-catalog.ts); meeting them only lets a person propose it (PROG-055, PROG-148, PROG-242).
import { addDays } from '../../lib/agency-date.js';
import type { HookContext } from '../../platform/types.js';
import { ruleNumber, rulesOn } from './rules.js';

type Q = HookContext['query'];
/** Homelessness, serious mental illness or addiction, a language barrier: the plan's FAQ counts these members as hard to reach. */
const HARD_TO_REACH = ['homeless_adult', 'homeless_child', 'smi_sud_adult', 'smi_sud_child'];
export const IN_PERSON_METHODS = ['in_person', 'street'];
export interface Outreach { attempts: number; in_person: number; methods: number | null; days: number | null; spacing: number | null; confirmed: boolean; source: string | null }

export async function outreachRule(q: Q, agencyId: string, episode: Record<string, unknown>, on: string): Promise<Outreach | null> {
  if (!episode.program_id) return null; const rules = await rulesOn(q, agencyId, String(episode.program_id), episode.payer_id ? String(episode.payer_id) : null, on); const get = (key: string) => rules.find((r) => r.key === key) ?? null;
  const base = get('outreach_attempts'); const least = ruleNumber(base); if (!base || least === null) return null;
  const populations = Array.isArray(episode.populations) ? (episode.populations as string[]) : []; let hard = episode.hard_to_reach === true || populations.some((p) => HARD_TO_REACH.includes(p));
  if (!hard && episode.member_id) { const [m] = await q<{ interpreter_needed: boolean | null }>(`select interpreter_needed from o_member where id = $1 and agency_id = $2`, [episode.member_id, agencyId]); hard = m?.interpreter_needed === true; }
  const more = hard ? get('outreach_attempts_hard') : null; const used = more && ruleNumber(more) !== null ? more : base;
  return { attempts: ruleNumber(used)!, in_person: ruleNumber(get('outreach_in_person')) ?? 0, methods: ruleNumber(get('outreach_methods')), days: ruleNumber(get('outreach_days')), spacing: ruleNumber(get('outreach_spacing_days')), confirmed: used.confirmed, source: used.source };
}
/**
 * An outreach attempt that counts. The case, the closing, the plan's files and the reports all ask here: a corrected attempt counts once, as it was corrected; a mass mailing, and a contact made without
 * the member's consent, count for nothing.
 */
export const attemptCountsSql = (o: string): string => `${o}.deleted_at is null and coalesce(${o}.method, '') <> 'mass' and coalesce(${o}.not_billable_reason, '') <> 'no_contact_consent' and not exists (select 1 from o_outreach_attempt cx where cx.corrects_id = ${o}.id and cx.deleted_at is null)`;
export interface Made { n: number; in_person: number; methods: number }
export const outreachMet = (rule: Outreach | null, made: Made): boolean | null => (rule ? made.n >= rule.attempts && made.in_person >= rule.in_person && (rule.methods === null || made.methods >= rule.methods) : null);
/** The outreach period the plan gives and the day it ends, from the first attempt or, before one, from the day the referral came in (PROG-055). */
export async function outreachPeriod(q: Q, agencyId: string, episode: Record<string, unknown>, on: string): Promise<{ days: number; ends: string; confirmed: boolean } | null> {
  const from = episode.outreach_started_on ?? episode.referral_date ?? episode.created_at; if (!episode.program_id || !from) return null;
  const rule = (await rulesOn(q, agencyId, String(episode.program_id), episode.payer_id ? String(episode.payer_id) : null, on)).find((r) => r.key === 'outreach_days'); const days = ruleNumber(rule ?? null); if (!rule || days === null) return null;
  return { days, ends: addDays((from instanceof Date ? from.toISOString() : String(from)).slice(0, 10), days), confirmed: rule.confirmed };
}
/** What was tried on a case. Three calls are one method. */
export async function outreachMade(q: Q, agencyId: string, episodeId: string): Promise<Made> {
  const [m] = await q<Made>(`select count(*)::int as n, count(*) filter (where method = any($3::text[]))::int as in_person, count(distinct case when method = 'street' then 'in_person' else method end)::int as methods from o_outreach_attempt o where agency_id = $1 and episode_id = $2 and ${attemptCountsSql('o')}`, [agencyId, episodeId, IN_PERSON_METHODS]); return m ?? { n: 0, in_person: 0, methods: 0 };
}
export function outreachNeeds(rule: Outreach | null, made: Made): string[] {
  const out: string[] = []; const attempts = rule?.attempts ?? 1;
  if (made.n < attempts) out.push(`${attempts - made.n} more ${attempts - made.n === 1 ? 'attempt' : 'attempts'} (${made.n} of ${attempts} made)`);
  const face = rule ? rule.in_person : 0; if (made.in_person < face) out.push(face - made.in_person === 1 ? 'one attempt in person' : `${face - made.in_person} attempts in person`);
  if (rule?.methods && made.methods < rule.methods) out.push(`another contact method (${made.methods} of ${rule.methods} used)`); return out;
}
