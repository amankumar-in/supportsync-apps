// The route register (BILL-028 to BILL-035): for each payer and kind of transaction, how it travels (a person on the
// payer's website, paper, invoice, a direct electronic connection, a clearinghouse), who owns it, and for an electronic
// route the onboarding evidence behind it. A real claim cannot go out, and a submission cannot be recorded, without an
// approved route; the refusal names the entry that is missing. Test files do not need one. Nothing here stores a
// sign-in name or a password, and the product never signs in to a payer's website.
import { codeProgramOf } from './checks.js';
import { agencyToday } from '../../lib/agency-date.js';
import { count, usDays } from '../../lib/words.js';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, conflict, forbidden } from '../../lib/errors.js';
import { getPicklist } from '../../platform/registry.js';
import type { RecordRow } from '../../platform/types.js';
import { create, get, rows, twoPeopleRequired, update } from './store.js';
import { isFictionalOnly } from '../platform-console/tenant-info.js';
import { providerFor } from './payer-rules.js';
import { rememberRoute } from './claim-hand.js';

export type Transaction = 'claims_out' | 'ack_in' | 'remit_in' | 'claim_status' | 'eligibility' | 'authorization' | 'plan_forms';
export type RouteType = 'portal' | 'paper' | 'fax' | 'secure_email' | 'phone' | 'invoice' | 'direct_edi' | 'clearinghouse' | 'payer_api';
export const TRANSACTIONS: Transaction[] = ['claims_out', 'ack_in', 'remit_in', 'claim_status', 'eligibility', 'authorization', 'plan_forms'];
/** What each kind of work can go by. An authorization request is sent by staff: no electronic connection for it exists yet. */
export const ALLOWED: Record<Transaction, RouteType[]> = { claims_out: ['portal', 'paper', 'invoice', 'direct_edi', 'clearinghouse'], ack_in: ['portal', 'paper', 'direct_edi', 'clearinghouse'], remit_in: ['portal', 'paper', 'direct_edi', 'clearinghouse'], claim_status: ['portal', 'phone', 'direct_edi', 'clearinghouse'], eligibility: ['portal', 'phone', 'direct_edi', 'clearinghouse'], authorization: ['portal', 'fax', 'secure_email', 'phone', 'paper', 'direct_edi', 'clearinghouse', 'payer_api'], plan_forms: ['portal', 'fax', 'secure_email', 'paper'] };
const fits = (transaction: unknown, type: unknown) => { if (!ALLOWED[transaction as Transaction]?.includes(type as RouteType)) throw badRequest(`${label('route_transaction', transaction)} can’t be sent by “${label('route_type', type)}”.`); };
const ELECTRONIC: RouteType[] = ['direct_edi', 'clearinghouse', 'payer_api'];
const label = (list: string, value: unknown) => getPicklist(list)?.options.find((o) => o.value === value)?.label ?? String(value ?? '');

/** The onboarding steps of an electronic route, in the order a payer takes an agency through them. */
export const ONBOARDING: Array<{ key: string; label: string; help: string; required: boolean; /** One of these is needed, whichever. */ one_of?: boolean }> = [
  { key: 'agreement_requested', label: 'Trading partner agreement requested', help: 'Date the agreement was requested.', required: false },
  { key: 'agreement_signed', label: 'Trading partner agreement signed', help: 'The signed agreement and its date.', required: true },
  { key: 'questionnaire', label: 'Payer questionnaire or enrollment form completed', help: 'The form the payer requires before issuing IDs.', required: false },
  { key: 'agent_authorized', label: 'The agency authorized its software or clearinghouse in writing', help: 'The agency’s own written authorization for whoever sends and receives files on its behalf.', required: true },
  { key: 'identifiers_issued', label: 'Identifiers and account issued by the payer', help: 'Submitter or trading partner ID, mailbox or account. The identifiers go in the field above, never a password.', required: true },
  { key: 'test_passed', label: 'Certification test passed for this transaction', help: 'The payer’s confirmation that a test file for this kind of transaction was accepted.', required: true },
  { key: 'production_approved', label: 'The payer approved production', help: 'The payer’s notice that real files may be sent.', required: true },
];
/** What the state asks for on top, before its Medi-Cal eligibility connection is used (ELIG-133). */
const STATE_STEPS: typeof ONBOARDING = [
  { key: 'submitter_registered', label: 'Submitter registered with the state', help: 'The state’s confirmation of the submitter registration.', required: true },
  { key: 'providers_linked', label: 'Each provider linked to the submitter', help: 'The record that links every provider number to the submitter.', required: true },
  { key: 'network_agreement', label: 'State network agreement signed', help: 'The signed agreement and its date.', required: true },
  // The state approves software only for the kinds of transaction that passed: one is enough to start, and each is approved by itself.
  { key: 'state_test_real_time', label: 'State testing passed, real-time', help: 'The state’s approval of real-time checks.', required: false, one_of: true },
  { key: 'state_test_batch', label: 'State testing passed, batch', help: 'The state’s approval of batch files.', required: false, one_of: true },
];
export type EligibilityWay = 'real_time' | 'batch'; const WAYS: EligibilityWay[] = ['real_time', 'batch'];
const stateRoute = (route: RecordRow, payerType: string) => route.transaction === 'eligibility' && payerType === 'medi_cal_ffs' && ELECTRONIC.includes(route.route_type as RouteType);
/** The kinds of check that passed the state's testing, whether or not they are approved here yet. */
const testedWays = (route: RecordRow): EligibilityWay[] => WAYS.filter((w) => ((route.onboarding ?? {}) as Onboarding)[`state_test_${w}`]?.done);
const approvedWays = (route: RecordRow): EligibilityWay[] => WAYS.filter((w) => Array.isArray(route.approved_ways) && (route.approved_ways as unknown[]).includes(w));
/** Whether an approved eligibility route may be used for this kind of check. Only the state's own route tells them apart (ELIG-133). */
export const routeTakes = (route: RecordRow, way: EligibilityWay, payerType: string): boolean => !stateRoute(route, payerType) || approvedWays(route).includes(way);
/** Kinds of check that passed testing after the route was approved: they wait for an approval of their own. */
export const waitingWays = (route: RecordRow, payerType: string): EligibilityWay[] => (route.status === 'approved' && stateRoute(route, payerType) ? testedWays(route).filter((w) => !approvedWays(route).includes(w)) : []);
export const onboardingFor = (route: RecordRow, payerType: string) => (route.transaction === 'eligibility' && payerType === 'medi_cal_ffs' ? [...ONBOARDING, ...STATE_STEPS] : ONBOARDING);
type Onboarding = Record<string, { done: boolean; on?: string | null; reference?: string | null; by?: string | null }>;

/** Why a route cannot be approved yet, in plain words. Empty when it can. */
export function approvalGaps(route: RecordRow, medicare = false, payerType = '', real = false): string[] {
  const gaps: string[] = [];
  // Medicare eligibility over a connection: the agency's NPIs are registered, the enrollment is approved and the data-use rule accepted (ELIG-139, 140, 147).
  if (medicare && route.transaction === 'eligibility' && ELECTRONIC.includes(route.route_type as RouteType)) {
    if (route.enrollment_state !== 'approved') gaps.push('The Medicare enrollment is not marked approved.');
    if (!registeredNpis(route).length) gaps.push('Enter the NPIs registered for Medicare.');
    if (route.data_use_accepted !== true) gaps.push('An administrator records that the agency accepts the Medicare data-use rule.');
  }
  const type = route.route_type as RouteType;
  if (!route.owner_user_id) gaps.push('Name the owner of this route.');
  if (!route.backup_user_id) gaps.push('Name a backup for the owner.');
  if (route.owner_user_id && route.owner_user_id === route.backup_user_id) gaps.push('The backup must be a different person from the owner.');
  if (type === 'portal' && !(Array.isArray(route.portal_users) && route.portal_users.length)) gaps.push('Name the people who use the payer’s website. No sign-in details are stored.');
  if (type === 'invoice' && !String(route.acceptance_evidence ?? '').trim()) gaps.push('The plan’s written confirmation that it accepts invoices is missing.');
  if (route.transaction === 'plan_forms') {
    if (!String(route.confirmation_reference ?? '').trim() || !route.confirmed_on) gaps.push('Record how the plan confirmed this way of sending, and when. A number printed on a form is not a confirmation.');
    if (['fax', 'secure_email', 'paper'].includes(type) && !String(route.destination ?? '').trim()) gaps.push(type === 'fax' ? 'The fax number is missing.' : 'The address is missing.');
  }
  // An agency with real records needs the written approval of each route by name (PLAT-219). One with made-up records reaches nobody, so nothing is asked of it.
  if (real && route.transaction !== 'plan_forms' && (!String(route.confirmation_reference ?? '').trim() || !route.confirmed_on)) gaps.push('Record the written approval for this route, and its date.');
  if (ELECTRONIC.includes(type)) {
    if (!String(route.enrollment_evidence ?? '').trim()) gaps.push('Enrollment evidence is missing.');
    if (!String(route.agreement_reference ?? '').trim()) gaps.push('The trading partner agreement reference is missing.');
    if (!String(route.test_evidence ?? '').trim()) gaps.push('Test evidence is missing.');
    if (!String(route.payer_identifiers ?? '').trim()) gaps.push('The identifiers the payer issued are missing.');
    if (type === 'clearinghouse' && !String(route.clearinghouse_name ?? '').trim()) gaps.push('Name the clearinghouse.');
    const done = (route.onboarding ?? {}) as Onboarding;
    for (const item of onboardingFor(route, payerType)) if (item.required && !done[item.key]?.done) gaps.push(`Onboarding step not done: ${item.label}.`);
    if (stateRoute(route, payerType) && !testedWays(route).length) gaps.push('Onboarding step not done: State testing passed, real-time or batch.');
  }
  return gaps;
}

export const ROUTE_STAGE_LABEL = { research: 'Research', evidence: 'Evidence review', mapping: 'Mapping', test: 'Test with made-up data', acceptance: 'Payer acceptance', active: 'Activated' } as const;
export type RouteStage = keyof typeof ROUTE_STAGE_LABEL;
/** The steps a kind of route goes through. A person's own way of sending has no identifiers to map and no file to test. */
export const stagesOf = (type: unknown): RouteStage[] => (ELECTRONIC.includes(type as RouteType) ? ['research', 'evidence', 'mapping', 'test', 'acceptance', 'active'] : ['research', 'evidence', 'acceptance', 'active']);
/** How far a route is (PROG-256): the first step whose proof is not complete. Nobody types it, so it cannot run ahead of the proof. */
export function stageOf(route: RecordRow, payerType = ''): RouteStage {
  if (route.status === 'approved') return 'active';
  const said = (k: string) => Boolean(String(route[k] ?? '').trim()); const done = (route.onboarding ?? {}) as Onboarding; const ticked = (...keys: string[]) => keys.every((k) => done[k]?.done);
  if (!ELECTRONIC.includes(route.route_type as RouteType)) return approvalGaps(route, payerType.startsWith('medicare'), payerType).length === 0 ? 'acceptance' : route.owner_user_id || said('acceptance_evidence') || said('confirmation_reference') || said('destination') || (Array.isArray(route.portal_users) && route.portal_users.length) ? 'evidence' : 'research';
  if (!said('enrollment_evidence') && !said('agreement_reference') && !Object.values(done).some((d) => d.done)) return 'research';
  if (!said('enrollment_evidence') || !said('agreement_reference') || !ticked('agreement_signed', 'agent_authorized')) return 'evidence';
  if (!said('payer_identifiers') || !ticked('identifiers_issued')) return 'mapping';
  return !said('test_evidence') || !ticked('test_passed') ? 'test' : 'acceptance';
}
interface StageEntry { stage: RouteStage; at: string; by: string | null }
/** Every change of a route goes through here, so that the step it is at and the day it got there are always on record. */
async function put(ctx: Ctx, route: RecordRow, patch: Record<string, unknown>, reason: string) {
  const stage = stageOf({ ...route, ...patch } as RecordRow, await typeOfPayer(ctx, route.payer_id)); const log = Array.isArray(route.stage_log) ? (route.stage_log as StageEntry[]) : [];
  return update(ctx, 'billing_route', String(route.id), { ...patch, ...(stage === route.stage ? {} : { stage, stage_log: [...log, { stage, at: now().toISOString(), by: ctx.user.id }].slice(-60) }) }, reason);
}

export const registeredNpis = (route: RecordRow): string[] => String(route.registered_npis ?? '').split(/[^0-9]+/).filter((n) => n.length === 10);
const typeOfPayer = async (ctx: Ctx, payerId: unknown) => String((await query<{ type: string | null }>(`select type from o_payer where id = $1 and agency_id = $2`, [payerId, ctx.agency.id]))[0]?.type ?? '');
/** The yearly renewal of a Medicare trading partner agreement is somebody's task (ELIG-140). */
async function renewalTask(ctx: Ctx, route: RecordRow): Promise<void> {
  if (!route.agreement_renews_on || !route.owner_user_id) return; const on = String(route.agreement_renews_on instanceof Date ? route.agreement_renews_on.toISOString() : route.agreement_renews_on).slice(0, 10);
  const { createTask } = await import('../clinical/common.js');
  await createTask(ctx, { subject: 'Renew the Medicare trading partner agreement', short: 'Renew the Medicare agreement', assignee_id: String(route.owner_user_id), due_date: on, source: 'Billing setup', source_key: `billing_route:${route.id}:renew:${on}`, description: `Route ${route.number}.` });
}
const view = (route: RecordRow, payerType = '', real = false) => ({ ...route, stage: stageOf(route, payerType), stages: stagesOf(route.route_type), medicare: payerType.startsWith('medicare'), steps: onboardingFor(route, payerType), gaps: route.status === 'approved' ? [] : approvalGaps(route, payerType.startsWith('medicare'), payerType, real), electronic: ELECTRONIC.includes(route.route_type as RouteType), ...(stateRoute(route, payerType) ? { ways: approvedWays(route), waiting_ways: waitingWays(route, payerType) } : {}) });
const seen = async (ctx: Ctx, route: RecordRow) => view(route, await typeOfPayer(ctx, route.payer_id), !isFictionalOnly(ctx.agency));

/** Every payer gets an entry for each kind of transaction, not approved, from what the payer record already says. Nothing is approved for anyone. */
export async function ensureRoutes(ctx: Ctx): Promise<number> {
  const payers = await query<{ id: string; claim_route: string | null }>(`select id, claim_route from o_payer where agency_id = $1 and deleted_at is null and coalesce(status, 'active') = 'active'`, [ctx.agency.id]);
  const have = new Set((await query<{ payer_id: string; transaction: string }>(`select payer_id, transaction from o_billing_route where agency_id = $1 and deleted_at is null and status <> 'retired'`, [ctx.agency.id])).map((r) => `${r.payer_id}:${r.transaction}`));
  let made = 0;
  for (const payer of payers) {
    const manual: RouteType = payer.claim_route === 'paper' ? 'paper' : payer.claim_route === 'invoice' ? 'invoice' : 'portal';
    for (const transaction of TRANSACTIONS) {
      if (have.has(`${payer.id}:${transaction}`)) continue;
      // Claims follow the payer's own setting. Everything else starts as "a person uses the payer's website", which is always possible; staff change it when an electronic route is set up.
      const type: RouteType = transaction === 'claims_out' && payer.claim_route === 'edi_837p' ? 'direct_edi' : transaction === 'claims_out' ? manual : 'portal';
      await create(ctx, 'billing_route', { payer_id: payer.id, transaction, route_type: type, status: 'draft', onboarding: {}, notes: 'Created from the payer record. Review it, name the owner and backup, then approve it.' });
      made += 1;
    }
  }
  return made;
}

export async function listRoutes(ctx: Ctx) {
  if (!ctx.can('payer_contract.view')) throw forbidden('Your role does not include billing setup.');
  await ensureRoutes(ctx);
  const list = (await rows(ctx, 'billing_route', `t.status <> 'retired'`, [], 'order by t.created_at asc')) as unknown as RecordRow[];
  const payers = await query<{ id: string; name: string; type: string | null }>(`select id, coalesce(short_name, name) as name, type from o_payer where agency_id = $1 and deleted_at is null order by name`, [ctx.agency.id]);
  return { payers, routes: list.map((r) => view(r, payers.find((p) => p.id === r.payer_id)?.type ?? '', !isFictionalOnly(ctx.agency))), onboarding: ONBOARDING, allowed: ALLOWED, can_edit: ctx.can('payer_contract.edit'), can_approve: ctx.can('setup.agency') || ctx.can('billing.submit'), two_people: twoPeopleRequired(ctx) };
}

const EDITABLE = ['starts_on', 'ends_on', 'confirmation_reference', 'confirmed_on', 'enrollment_state', 'registered_npis', 'agreement_renews_on', 'data_use_accepted', 'acceptance_evidence', 'invoice_template', 'printed_form', 'signature_wording', 'route_type', 'owner_user_id', 'backup_user_id', 'clearinghouse_name', 'portal_users', 'enrollment_evidence', 'agreement_reference', 'test_evidence', 'payer_identifiers', 'destination', 'confirmation_reference', 'confirmed_on', 'notes'];
const SECRET = /pass(word|code|phrase)?\s*[:=]|pwd\s*[:=]|secret\s*[:=]/i;

/** Saves a route's details. A change to how it travels or to its evidence takes an approval off: it has to be approved again. */
export async function saveRoute(ctx: Ctx, id: string, input: Record<string, unknown>) {
  if (!ctx.can('payer_contract.edit')) throw forbidden('Your role does not allow you to change billing setup.');
  const route = await get(ctx, 'billing_route', id);
  if (route.status === 'retired') throw conflict('This route is retired. Add a new one.');
  const patch: Record<string, unknown> = {};
  for (const key of EDITABLE) if (input[key] !== undefined) patch[key] = input[key];
  for (const value of Object.values(patch)) if (typeof value === 'string' && SECRET.test(value)) throw badRequest('Do not put a password or other sign-in secret here. SupportSync stores none; keep it in the agency’s own password manager.');
  if (patch.portal_users !== undefined) patch.portal_users = (Array.isArray(patch.portal_users) ? patch.portal_users : []).map((n) => String(n).trim().slice(0, 120)).filter(Boolean).slice(0, 20);
  if (patch.route_type !== undefined && patch.route_type !== route.route_type) fits(route.transaction, patch.route_type);
  if (patch.invoice_template) { const { checkTemplate } = await import('./claim-invoice.js'); patch.invoice_template = checkTemplate(patch.invoice_template); }
  if (patch.printed_form !== undefined && !['not_confirmed', 'accepted', 'original_only'].includes(String(patch.printed_form))) throw badRequest('Choose whether the payer takes a claim printed by software.');
  const material = ['enrollment_state', 'registered_npis', 'data_use_accepted', 'acceptance_evidence', 'invoice_template', 'printed_form', 'signature_wording', 'route_type', 'clearinghouse_name', 'enrollment_evidence', 'agreement_reference', 'test_evidence', 'payer_identifiers', 'destination', 'confirmation_reference', 'confirmed_on'].some((k) => patch[k] !== undefined && JSON.stringify(patch[k] ?? null) !== JSON.stringify(route[k] ?? null));
  if (material) await rememberRoute(ctx, route);
  if (material) Object.assign(patch, { prepared_by: ctx.user.id, ...(route.status === 'approved' ? { status: 'draft', approved_by: null, approved_at: null, status_reason: 'Changed after approval: approve it again.' } : {}) });
  else if (!route.prepared_by) patch.prepared_by = ctx.user.id;
  if (patch.data_use_accepted !== undefined && patch.data_use_accepted !== route.data_use_accepted && !ctx.can('setup.agency')) throw forbidden('An administrator records that the data-use rule is accepted.');
  if (patch.agreement_renews_on) await renewalTask(ctx, { ...route, ...patch } as RecordRow);
  return seen(ctx, await put(ctx, route, patch, material && route.status === 'approved' ? 'Route changed after approval' : 'Route saved'));
}

/** Ticks or unticks one onboarding step with its date and where the proof is kept. */
export async function setOnboardingStep(ctx: Ctx, id: string, input: { key: string; done: boolean; on?: string | null; reference?: string | null }) {
  if (!ctx.can('payer_contract.edit')) throw forbidden('Your role does not allow you to change billing setup.');
  const route = await get(ctx, 'billing_route', id);
  const step = onboardingFor(route, await typeOfPayer(ctx, route.payer_id)).find((s) => s.key === input.key);
  if (!step) throw badRequest('That is not one of the onboarding steps.');
  if (input.done && !String(input.reference ?? '').trim()) throw badRequest('Enter where the proof is filed (document, email or portal page, and date).');
  if (input.reference && SECRET.test(input.reference)) throw badRequest('Do not put a password here.');
  const onboarding = { ...((route.onboarding ?? {}) as Onboarding), [step.key]: { done: input.done, on: input.done ? input.on ?? agencyToday(ctx) : null, reference: input.done ? String(input.reference).trim().slice(0, 300) : null, by: input.done ? ctx.user.id : null } };
  const payerType = await typeOfPayer(ctx, route.payer_id); const way = WAYS.find((w) => step.key === `state_test_${w}`); const left = way && !input.done ? approvedWays(route).filter((w) => w !== way) : approvedWays(route);
  // Taking back one kind of testing ends that kind only. The route itself falls back when nothing is left.
  const undone = !input.done && route.status === 'approved' && (step.required || Boolean(way && stateRoute(route, payerType) && !left.length));
  if (undone) await rememberRoute(ctx, route);
  return seen(ctx, await put(ctx, route, { onboarding, prepared_by: ctx.user.id, ...(way ? { approved_ways: left } : {}), ...(undone ? { status: 'draft', approved_by: null, approved_at: null, status_reason: 'An onboarding step was undone.' } : {}) }, `Onboarding: ${step.label} ${input.done ? 'done' : 'taken back'}`));
}

/** Approves a route. An electronic route needs its evidence and every required onboarding step; where the agency asks for two people, the approver did not prepare it. */
export async function approveRoute(ctx: Ctx, id: string) {
  if (!(ctx.can('setup.agency') || ctx.can('billing.submit'))) throw forbidden('Approving a route needs an administrator or someone allowed to submit claims.');
  const route = await get(ctx, 'billing_route', id);
  const type = await typeOfPayer(ctx, route.payer_id); const added = waitingWays(route, type);
  if (route.status === 'approved' && !added.length) throw conflict('This route is already approved.');
  if (route.status === 'retired') throw conflict('This route is retired.');
  const payerType = type; const gaps = approvalGaps(route, payerType.startsWith('medicare'), payerType, !isFictionalOnly(ctx.agency));
  if (gaps.length) throw badRequest(`This route cannot be approved yet. ${gaps.join(' ')}`);
  if (ELECTRONIC.includes(route.route_type as RouteType) && twoPeopleRequired(ctx) && route.prepared_by === ctx.user.id) throw forbidden('You added this route’s evidence, so someone else must approve it.');
  const [clash] = await rows(ctx, 'billing_route', `t.payer_id = $2 and t.transaction = $3 and t.status = 'approved' and t.id <> $4`, [route.payer_id, route.transaction, id], 'limit 1');
  if (clash) throw conflict(`${clash.number} is already the approved route for this payer and transaction. Suspend or retire it first.`);
  return seen(ctx, await put(ctx, route, { status: 'approved', approved_by: ctx.user.id, approved_at: now().toISOString(), status_reason: null, ...(stateRoute(route, payerType) ? { approved_ways: testedWays(route) } : {}) }, added.length ? 'Another kind of eligibility check approved' : 'Route approved'));
}

export async function setRouteStatus(ctx: Ctx, id: string, status: 'suspended' | 'retired' | 'draft', reason: string) {
  if (!(ctx.can('setup.agency') || ctx.can('billing.submit') || ctx.can('payer_contract.edit'))) throw forbidden('Your role does not allow you to change billing setup.');
  if (status !== 'draft' && reason.trim().length < 3) throw badRequest('Enter a reason.');
  const route = await get(ctx, 'billing_route', id);
  if (route.status === 'retired') throw conflict('This route is retired.');
  await rememberRoute(ctx, route);
  return seen(ctx, await put(ctx, route, { status, status_reason: status === 'draft' ? null : reason.trim().slice(0, 300), ...(status !== 'draft' ? {} : { approved_by: null, approved_at: null }) }, `Route ${status === 'draft' ? 'reopened' : status}`));
}

export async function addRoute(ctx: Ctx, input: { payer_id: string; transaction: Transaction; route_type: RouteType }) {
  if (!ctx.can('payer_contract.edit')) throw forbidden('Your role does not allow you to change billing setup.');
  fits(input.transaction, input.route_type);
  const [open] = await rows(ctx, 'billing_route', `t.payer_id = $2 and t.transaction = $3 and t.status = 'draft'`, [input.payer_id, input.transaction], 'limit 1');
  if (open) throw conflict(`${open.number} is already being prepared for this payer and transaction. Finish that one.`);
  return seen(ctx, await create(ctx, 'billing_route', { ...input, status: 'draft', onboarding: {}, prepared_by: ctx.user.id }));
}

/** The approved route for a payer and transaction, or null. */
export async function approvedRoute(ctx: Ctx, payerId: string, transaction: Transaction): Promise<RecordRow | null> {
  const [route] = await rows(ctx, 'billing_route', `t.payer_id = $2 and t.transaction = $3 and t.status = 'approved'`, [payerId, transaction], 'limit 1');
  const found = route as unknown as RecordRow | undefined; if (!found) return null;
  const day = (v: unknown) => (v ? (v instanceof Date ? v.toISOString() : String(v)).slice(0, 10) : ''); const today = agencyToday(ctx);
  return (day(found.starts_on) && day(found.starts_on) > today) || (day(found.ends_on) && day(found.ends_on) < today) ? null : found;
}

/** A real agency's approved route with no written approval on record (PLAT-219): entries approved before it was asked for. */
export const unwritten = (ctx: Ctx, route: RecordRow): boolean => !isFictionalOnly(ctx.agency) && route.transaction !== 'plan_forms' && !(String(route.confirmation_reference ?? '').trim() && route.confirmed_on);
/** The route something may be sent over now: approved, inside its dates and, at a real agency, with its written approval on record. Until then what would go is held. */
export async function sendingRoute(ctx: Ctx, payerId: string, transaction: Transaction): Promise<RecordRow | null> {
  const route = await approvedRoute(ctx, payerId, transaction); return route && unwritten(ctx, route) ? null : route;
}

/**
 * Refuses when no approved route of a fitting kind is on the register, naming what is missing (BILL-029).
 * `kinds` narrows it: a file sent electronically needs an electronic route; a submission typed into a portal needs a portal route.
 */
export async function requireRoute(ctx: Ctx, payerId: string, transaction: Transaction, kinds?: RouteType[]): Promise<RecordRow> {
  const [payer] = await query<{ name: string }>(`select coalesce(short_name, name) as name from o_payer where id = $1 and agency_id = $2`, [payerId, ctx.agency.id]);
  const route = await approvedRoute(ctx, payerId, transaction);
  const what = `${payer?.name ?? 'this payer'}, ${label('route_transaction', transaction)}`;
  if (!route) {
    const [open] = await rows(ctx, 'billing_route', `t.payer_id = $2 and t.transaction = $3 and t.status in ('draft', 'suspended')`, [payerId, transaction], 'order by t.created_at desc limit 1') as unknown as RecordRow[];
    const at = !open ? '' : open.status === 'suspended' ? ` ${open.number} is suspended.` : ` ${open.number} is at the step “${ROUTE_STAGE_LABEL[stageOf(open, await typeOfPayer(ctx, payerId))]}”.`;
    throw badRequest(`There’s no approved route for ${what}.${at} In Billing setup, Routes, complete the entry and get it approved.`);
  }
  if (unwritten(ctx, route)) throw badRequest(`${route.number}, the route for ${what}, has no written approval on record, so nothing is sent over it. Enter the approval and its date on the route.`);
  if (kinds && !kinds.includes(route.route_type as RouteType)) throw badRequest(`The approved route for ${what} is “${label('route_type', route.route_type)}” (${route.number}), which doesn’t cover this submission method. Change the route or use the approved method.`);
  return route;
}

export interface ChosenRoute { type: RouteType; electronic: boolean; approved: boolean }
/** How each kind of work goes to one payer, as somebody chose it: the approved entry, else the one being prepared. An entry the product started by itself is not a choice. */
export async function chosenRoutes(agencyId: string, payerId: string): Promise<Partial<Record<Transaction, ChosenRoute>>> {
  const list = await query<{ transaction: Transaction; route_type: RouteType; status: string }>(`select distinct on (transaction) transaction, route_type, status from o_billing_route where agency_id = $1 and payer_id = $2 and deleted_at is null and (status = 'approved' or (status = 'draft' and prepared_by is not null)) order by transaction, (status = 'approved') desc, created_at desc`, [agencyId, payerId]);
  return Object.fromEntries(list.map((r) => [r.transaction, { type: r.route_type, electronic: ELECTRONIC.includes(r.route_type), approved: r.status === 'approved' }]));
}
/** Chooses how one kind of work goes, on the entry the register already has. Changing an approved one takes its approval off. */
export async function choosePayerRoute(ctx: Ctx, input: { payer_id: string; transaction: Transaction; route_type: RouteType }) {
  await get(ctx, 'payer', input.payer_id); const [entry] = await rows(ctx, 'billing_route', `t.payer_id = $2 and t.transaction = $3 and t.status in ('approved', 'draft')`, [input.payer_id, input.transaction], `order by (t.status = 'approved') desc, t.created_at desc limit 1`);
  return entry ? saveRoute(ctx, String(entry.id), { route_type: input.route_type }) : addRoute(ctx, input);
}

export const markRouteUsed = (ctx: Ctx, routeId: string) => query(`update o_billing_route set last_used_at = $2 where id = $1 and agency_id = $3`, [routeId, now(), ctx.agency.id]);

/** What is still missing before a payer and program can be billed (BILL-033). Empty means ready for a dry run. */
export async function billingReadiness(ctx: Ctx) {
  if (!ctx.can('payer_contract.view')) throw forbidden('Your role does not include billing setup.');
  const contracts = await query<RecordRow & { payer: string; program: string | null; program_type: string | null }>(
    `select c.*, coalesce(p.short_name, p.name) as payer, g.name as program, g.type as program_type from o_payer_contract c join o_payer p on p.id = c.payer_id left join o_program g on g.id = c.program_id
      where c.agency_id = $1 and c.deleted_at is null and coalesce(c.status, 'active') = 'active' order by p.name, g.name`, [ctx.agency.id]);
  const out = [];
  for (const c of contracts) {
    const missing: Array<{ item: string; why: string; where: string }> = [];
    const need = (ok: unknown, item: string, why: string, where: string) => { if (!ok) missing.push({ item, why, where }); };
    const { provider, problem } = await providerFor(ctx, c, agencyToday(ctx));
    need(provider?.npi && provider.tax_id && provider.street, 'Billing provider', provider ? 'The billing provider needs an NPI, a tax ID and a street address.' : problem ? usDays(problem) : 'No billing provider is set for this contract and there is no default one.', 'Billing providers');
    const rates = await query<{ amount: number | null }>(`select amount from o_rate where agency_id = $1 and contract_id = $2 and deleted_at is null and (effective_to is null or effective_to >= $3::date)`, [ctx.agency.id, c.id, agencyToday(ctx)]);
    need(rates.length && rates.every((r) => Number(r.amount ?? 0) > 0), 'Rates', rates.length ? `${rates.filter((r) => !(Number(r.amount ?? 0) > 0)).length} of ${count(rates.length, 'rate')} have no amount.` : 'The contract has no rates.', 'Payer contracts and rates');
    const [codes] = c.program_type ? await query<{ n: number }>(`select count(*)::int as n from o_service_code where agency_id = $1 and deleted_at is null and coalesce(status, 'active') = 'active' and (program_type = $2 or program_type is null)`, [ctx.agency.id, codeProgramOf(c.program_type)]) : [{ n: 0 }];
    need((codes?.n ?? 0) > 0, 'Coding profile', 'No service codes are set up for this program.', 'Service codes');
    need(c.unit_rule, 'Unit rule', 'The contract doesn’t say how to convert minutes to units.', 'Payer contracts and rates');
    need(c.filing_rule && (c.filing_months || c.timely_filing_days), 'Deadline rules', 'The contract has no filing deadline.', 'Payer contracts and rates');
    need(c.default_diagnosis, 'Diagnosis policy', 'No default diagnosis is set for services without one.', 'Payer contracts and rates');
    need(c.terms_confirmed === true, 'Terms confirmed', 'The contract’s terms have not been confirmed against the signed contract.', 'Payer contracts and rates');
    need(c.billing_owner_id && c.billing_backup_id && c.billing_owner_id !== c.billing_backup_id, 'Billing owner and backup', 'Name a billing owner and a different backup for this payer and program.', 'Payer contracts and rates');
    const route = await approvedRoute(ctx, String(c.payer_id), 'claims_out');
    need(route, 'Route', 'There’s no approved route for claims.', 'Routes');
    out.push({ contract_id: c.id, name: c.name, payer: c.payer, program: c.program, missing, ready: missing.length === 0 });
  }
  return { contracts: out };
}
