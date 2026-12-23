// The one answer to "may this leave the building now?". Every part of the product that sends something to a payer, a health plan or a
// registry asks here just before it sends. In order: an off switch, a fictional agency, the package, then go-live and the production
// switch of the health plan and program. Research: PL-125, PL-142; CONS-037, CONS-093, CONS-124, CONS-125, CONS-129.
import { query } from '../../db/client.js';
import { catalogEntry } from './entitlements.js';
import { holding } from './holdings.js';
import { cellsForPlan } from './readiness/cells.js';
import { PLANS, programByKey, PROGRAMS } from './registry.js';
import { switchedOff, type SwitchKey } from './switches.js';
import { isFictionalOnly, platformInfo } from './tenant-info.js';

export type Sending = 'claims' | 'eligibility' | 'plan_files' | 'authorizations' | 'immunizations';
const RULES: Record<Sending, { off: SwitchKey; module: string; payer: boolean }> = { claims: { off: 'claims', module: 'billing', payer: true }, eligibility: { off: 'eligibility', module: 'eligibility', payer: true }, plan_files: { off: 'plan_files', module: 'exchange', payer: true }, authorizations: { off: 'plan_files', module: 'eligibility', payer: true }, immunizations: { off: 'immunizations', module: 'clinical', payer: false } };
export interface GateAnswer { go: 'real' | 'simulate' | 'stop'; code: string | null; message: string | null }
interface AgencyLike { id: string; settings: Record<string, unknown>; timezone?: string | null }
const flat = (s: unknown) => String(s ?? '').toLowerCase().replace(/health plan|of california|[^a-z0-9]/g, '');

/** The health plan a payer record stands for: chosen in the console, else the same name. "other" is a payer outside the registry that was allowed by name. */
export async function planOfPayer(agency: AgencyLike, payerId: string): Promise<string | null> {
  const [p] = await query<{ name: string; short_name: string | null; type: string | null }>(`select name, short_name, type from o_payer where agency_id = $1 and id::text = $2 and deleted_at is null`, [agency.id, payerId]); if (!p) return null; const chosen = platformInfo(agency).payerPlans[payerId]; if (chosen !== undefined) return chosen || null; if (p.type && !p.type.startsWith('medi_cal')) return null;
  const names = [flat(p.name), flat(p.short_name)].filter(Boolean); return PLANS.find((x) => names.includes(flat(x.name)) || names.includes(flat(x.shortName)))?.id ?? null;
}

/** Real only when every condition is on record. Whatever cannot be decided, an error included, is a stop. */
export async function sendGate(agency: AgencyLike | null | undefined, input: { what: Sending; payerId?: string | null; program?: string | null }): Promise<GateAnswer> {
  try { return await decide(agency, input); } catch (e) { console.error('Send gate failed', (e as Error).message); return { go: 'stop', code: 'unavailable', message: 'It could not be checked whether this may be sent, so nothing was sent. Try again.' }; }
}
async function decide(given: AgencyLike | null | undefined, input: { what: Sending; payerId?: string | null; program?: string | null }): Promise<GateAnswer> {
  const stop = (code: string, message: string): GateAnswer => ({ go: 'stop', code, message }); const rule = RULES[input.what]; if (!rule || !given?.id) return stop('unknown', 'Nothing was sent.');
  // The row is read again: a caller may hold one from before the setting changed.
  const [agency] = await query<AgencyLike & { status: string }>(`select id, settings, timezone, status from agency where id = $1`, [given.id]); if (!agency) return stop('unknown', 'Nothing was sent.'); const info = platformInfo(agency);
  const off = await switchedOff(rule.off, agency.id) ?? await switchedOff('read_only', agency.id); if (off) return stop('switched_off', `${off.message} Nothing was sent.`);
  if (isFictionalOnly(agency)) return { go: 'simulate', code: 'fictional', message: 'Simulated. This agency holds fictional records only, so nothing was sent.' };
  if (agency.status !== 'active') return stop('suspended', 'Your agency’s access is limited, so nothing was sent.'); if (!['held', 'closing'].includes(holding(agency, rule.module))) return stop('not_in_package', `${catalogEntry(rule.module)!.name} is not part of your agency’s package. Nothing was sent.`);
  if (!info.goAhead) return stop('no_go_ahead', 'Real sending is not switched on for your agency. Nothing was sent.'); if (!rule.payer) return { go: 'real', code: null, message: null };
  const planId = input.payerId ? await planOfPayer(agency, input.payerId) : null; if (!planId) return stop('payer_not_set', 'This payer is not set up for electronic sending. Use its portal, fax or mail.'); if (planId === 'other') return { go: 'real', code: null, message: null }; const plan = PLANS.find((p) => p.id === planId); if (!plan) return stop('payer_not_set', 'This payer is not set up for electronic sending. Use its portal, fax or mail.');
  const program = input.program ? PROGRAMS.find((p) => p.key === input.program || p.recordType === input.program)?.key : null; if (program === undefined) return stop('unknown', 'The program of this work is not known to go-live. Nothing was sent.');
  const cells = (await cellsForPlan(agency.id, planId)).filter((c) => !program || c.program === program); const what = `${plan.shortName}${program ? `, ${programByKey(program)!.name}` : ''}`;
  if (cells.some((c) => c.live)) return { go: 'real', code: null, message: null };
  return cells.some((c) => c.approved) ? stop('on_hold', `${what} is approved, and production is on hold. Nothing was sent.`) : stop('not_ready', `${what} is not approved for go-live yet. Nothing was sent. Use the plan’s portal, fax or mail.`);
}
