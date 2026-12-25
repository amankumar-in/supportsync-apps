// A prescription from preparation to the pharmacy: an agent or the prescriber prepares it, the prescriber approves it in their
// own session, it is sent by the chosen route or added to the chart without sending, and the medication list says the same.
// Precedents: DoseSpot and Epic e-prescribing (compose, review, transmit), renewal requests answered from a queue.
import { query } from '../../db/client.js';
import { openTags } from '../../db/scope.js';
import { agencyToday } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, forbidden, HttpError, needs } from '../../lib/errors.js';
import { audit } from '../../platform/audit.js';
import { getRecord, picklistOptions } from '../../platform/engine.js';
import type { RecordRow } from '../../platform/types.js';
import { closeTask, createTask, notify, sysCreate, sysUpdate } from '../clinical/common.js';
import { ownChange } from '../meds/med-orders.js';
import { amountText } from '../meds/rules.js';
import { mayDo, medManager } from '../meds/settings.js';
import { systemCtx } from '../workflow/store.js';
import { credentialGate } from '../workforce/checks.js';
import { hold, registerHeldSender } from '../integrations/held.js';
import { ctxForUser } from '../reports/store.js';
import { logRx } from './log.js';
import { network, type HistoryLine } from './network.js';
import { accessOf, controlledCredentials, prescriberProblem, twoStepOn } from './prescribers.js';
import { continueMatch, RESTRICTED_MATCH, sameOnChart } from '../meds/chart-check.js';
import { goOn } from '../meds/safety.js';
import { chartChecks, directionsOf, refillProblem, seriesProblem, weightDose, type TaperStep, type Warning, supplyProblem } from './rules.js';
import { assertRxOn, type RxSettings } from './settings.js';

export const RX = 'prescription'; export const REQUEST = 'rx_request';
export const rxPath = (id: string) => `/prescriptions/${id}`;
const day = (v: unknown): string | null => (v ? (v instanceof Date ? v.toISOString() : String(v)).slice(0, 10) : null);
export const prepares = (ctx: Ctx) => ctx.can('rx.prepare') || ctx.can('rx.prescribe');
const OPEN_DRAFT = ['draft', 'pending'];
/** Approved and not yet off our hands, or gone: canceling one of these has to reach the pharmacy. */
const LEFT = ['sent', 'verified', 'printed', 'faxed'];

export interface RxInput {
  member_id: string; prescriber_id: string; kind?: string; name: string; strength?: string | null; ingredients?: string | null;
  sig_text?: string | null; dose_amount?: number | null; dose_unit?: string | null; route?: string | null; frequency?: string | null; duration_days?: number | null; as_needed?: boolean; prn_reason?: string | null; steps_schedule?: TaperStep[] | null; dose_per_kg?: number | null;
  quantity: number; quantity_unit: string; days_supply: number; refills: number; daw?: boolean; earliest_fill_on?: string | null; pharmacy_note?: string | null; indication?: string | null;
  controlled_schedule?: string | null; pharmacy_id?: string | null; site_id?: string | null; medication_id?: string | null; med_order_id?: string | null; replaces_id?: string | null; sensitive?: boolean;
}
const INPUT_KEYS = ['member_id', 'prescriber_id', 'kind', 'name', 'strength', 'ingredients', 'sig_text', 'dose_amount', 'dose_unit', 'route', 'frequency', 'duration_days', 'as_needed', 'prn_reason', 'steps_schedule', 'dose_per_kg', 'quantity', 'quantity_unit', 'days_supply', 'refills', 'daw', 'earliest_fill_on', 'pharmacy_note', 'indication', 'controlled_schedule', 'pharmacy_id', 'site_id', 'medication_id', 'med_order_id', 'replaces_id', 'sensitive'] as const;
/** The parts of a saved prescription that a new one can start from. */
export const inputFrom = (r: Record<string, unknown>): Partial<RxInput> => Object.fromEntries(INPUT_KEYS.filter((k) => r[k] !== null && r[k] !== undefined).map((k) => [k, ['dose_amount', 'duration_days', 'dose_per_kg', 'quantity', 'days_supply', 'refills'].includes(k) ? Number(r[k]) : k === 'earliest_fill_on' ? day(r[k]) : r[k]])) as Partial<RxInput>;

export async function labelsFor(agencyId: string) {
  const [units, routes, freqs] = await Promise.all(['med_unit', 'med_route', 'rx_frequency'].map((l) => picklistOptions(agencyId, l)));
  const of = (list: typeof units, v: unknown) => list!.find((o) => o.value === v)?.label ?? '';
  return { unit: (v: unknown) => of(units, v), route: (v: unknown) => of(routes, v), frequency: (v: unknown) => of(freqs, v) || String(v ?? '') };
}

/** What the chart can say about this medication for this member. `lineId` and `selfId` are the line and prescription being renewed or written. */
export async function rxWarnings(ctx: Ctx, settings: RxSettings, r: { member_id: string; name: string; medication_id?: string | null; replaces_id?: string | null; med_order_id?: string | null; id?: string | null; weight_on?: unknown }): Promise<Warning[]> {
  const A = ctx.agency.id;
  const severities = await picklistOptions(A, 'allergy_severity');
  const allergies = (await query<{ allergen: string; reaction: string | null; severity: string | null }>(`select allergen, reaction, severity from o_allergy where agency_id = $1 and member_id = $2 and deleted_at is null and status = 'active' and no_known_allergies is not true`, [A, r.member_id]))
    .map((a) => ({ ...a, severityLabel: a.severity === 'unknown' ? 'Severity not known' : severities.find((o) => o.value === a.severity)?.label ?? null }));
  const found = await sameOnChart(ctx, r.member_id, r.name, { medication_id: r.medication_id, order_id: r.med_order_id, prescription_ids: [r.id, r.replaces_id] });
  const weighed = day(r.weight_on);
  const own: Warning[] = chartChecks(r.name, { allergies, taking: found.shown, weight: weighed && settings.weight_days !== null ? { on: weighed, today: agencyToday(ctx), limit: settings.weight_days } : null });
  if (found.restricted) own.push({ kind: 'restricted', severity: null, text: RESTRICTED_MATCH, match_id: found.match_id!, restricted: true });
  const [units, frequencies] = await Promise.all(['med_unit', 'rx_frequency'].map((list) => picklistOptions(A, list)));
  const sig = r as unknown as Parameters<typeof supplyProblem>[0];
  const supply = supplyProblem(sig, { unit: units!.find((o) => o.value === sig.dose_unit)?.label ?? '', frequency: (v) => frequencies!.find((o) => o.value === v)?.label ?? v });
  if (supply) own.push({ kind: 'supply', severity: null, text: supply });
  if (!network().connected) return own;
  // The connected vendor's drug checks. A check that could not be made is said, never read as "no warning".
  try { return [...own, ...(await network().drugWarnings({ agencyId: A, memberId: r.member_id, name: r.name }))]; }
  catch { return [...own, { kind: 'unchecked', severity: null, text: 'The drug interaction, condition, and dose range checks could not be run' }]; }
}

async function latestWeight(agencyId: string, memberId: string) {
  const [w] = await query<{ weight_lb: string; on: string }>(`select weight_lb, agency_day($1, taken_at)::text as on from o_vital_sign where agency_id = $1 and member_id = $2 and deleted_at is null and weight_lb is not null order by taken_at desc limit 1`, [agencyId, memberId]);
  return w ? { weight_lb: Number(w.weight_lb), on: w.on } : null;
}
export { latestWeight };

/** Checks one prescription as typed and works out what the record holds. */
async function facts(ctx: Ctx, settings: RxSettings, input: RxInput, id: string | null): Promise<Record<string, unknown>> {
  const member = await getRecord(ctx, 'member', input.member_id);
  // Everything about one member: each linked record must be one this person may open and must belong to this member (the engine checks that again on save).
  const linked: Array<[string, string | null | undefined, string]> = [['medication', input.medication_id, 'Medication on the list'], [RX, input.replaces_id, 'Replaces'], ['med_order', input.med_order_id, 'Medication order']];
  const found = new Map<string, RecordRow>();
  for (const [object, value, label] of linked) { if (!value) continue; const row = await getRecord(ctx, object, value); if (row.member_id !== member.id) throw badRequest(`${label} belongs to another member.`); found.set(object, row); }
  if (!(await mayDo(ctx.agency.id, input.prescriber_id, 'rx.prescribe'))) throw badRequest('Choose a prescriber whose role can approve prescriptions.');
  if (!input.name?.trim()) throw badRequest('Medication is required.');
  if (!(input.quantity > 0)) throw badRequest('Quantity is required.');
  if (!(input.days_supply >= 1)) throw badRequest('Days’ supply is required.');
  const refill = refillProblem(input.refills, input.controlled_schedule); if (refill) throw badRequest(refill);
  if (input.earliest_fill_on && input.earliest_fill_on < agencyToday(ctx)) throw badRequest('Earliest fill date cannot be before today.');
  if (input.kind === 'compound' && !input.ingredients?.trim()) throw badRequest('Ingredients are required for a compound.');
  if (input.as_needed && !input.sig_text?.trim() && !input.prn_reason?.trim()) throw badRequest('As needed for is required.');
  const labels = await labelsFor(ctx.agency.id);
  let dose = input.dose_amount ?? null; let weight: { weight_lb: number; on: string } | null = null;
  if (input.dose_per_kg) {
    if (!['mg', 'mcg'].includes(String(input.dose_unit))) throw badRequest('A dose by weight is written in mg or mcg.');
    if (settings.weight_days === null) throw badRequest('Weight-based dosing needs a maximum age for recorded weights. An administrator sets it under Admin > Prescribing.');
    weight = await latestWeight(ctx.agency.id, member.id);
    if (!weight) throw needs('No weight is recorded for this member. Record vital signs first.', { to: `/o/member/${member.id}?tab=chart-health`, label: 'Open the member’s health record' });
    dose = weightDose(input.dose_per_kg, weight.weight_lb);
  }
  const directions = directionsOf({ ...input, dose_amount: dose }, { unit: labels.unit(input.dose_unit), route: labels.route(input.route), frequency: labels.frequency });
  if (!directions) throw badRequest('Directions: enter the dose, unit, and how often, or type the directions.');
  const [episode] = await query<{ id: string }>(`select id from o_episode where agency_id = $1 and member_id = $2 and deleted_at is null and closed_on is null and stage <> 'closed' order by created_at desc limit 1`, [ctx.agency.id, member.id]);
  const line = found.get('medication'); const order = found.get('med_order');
  const values: Record<string, unknown> = Object.fromEntries(INPUT_KEYS.map((k) => [k, (input as unknown as Record<string, unknown>)[k] ?? null]));
  const full = {
    ...values, member_id: input.member_id, kind: input.kind ?? 'medication', name: input.name.trim(), dose_amount: dose, directions, daw: input.daw === true, as_needed: input.as_needed === true, weight_lb: weight?.weight_lb ?? null, weight_on: weight?.on ?? null,
    medication_id: input.medication_id ?? order?.medication_id ?? found.get(RX)?.medication_id ?? null, episode_id: episode?.id ?? null,
    sensitive: input.sensitive === true || line?.sensitive === true || order?.sensitive === true || member.is_minor_consent === true,
  };
  return { ...full, warnings: (await rxWarnings(ctx, settings, { ...full, id } as Parameters<typeof rxWarnings>[2])).filter((w) => !w.restricted) };
}

async function askApproval(ctx: Ctx, r: RecordRow): Promise<void> {
  if (r.prescriber_id === ctx.user.id) return;
  await createTask(ctx, { subject: 'Approve the prescription', short: 'Approve the prescription', lines: [['Prescription', String(r.number)]], member_id: String(r.member_id), assignee_id: String(r.prescriber_id), due_date: agencyToday(ctx), priority: 'high', source: 'Prescribing', source_key: `${RX}:${r.id}:approve` });
  await notify(ctx, String(r.prescriber_id), 'A prescription needs your approval', 'Open it to read and approve.', rxPath(r.id));
}

export async function prepareRx(ctx: Ctx, input: RxInput & { send_for_approval?: boolean; request_id?: string | null; series_id?: string | null; series_no?: number | null }): Promise<RecordRow> {
  if (!prepares(ctx) || !ctx.can('prescription.view')) throw forbidden('Your role does not allow you to prepare prescriptions.');
  const settings = await assertRxOn(ctx);
  const values = await facts(ctx, settings, input, null);
  const status = input.send_for_approval === false ? 'draft' : 'pending';
  const r = await sysCreate(ctx, RX, { ...values, status, prepared_by: ctx.user.id, written_on: agencyToday(ctx), request_id: input.request_id ?? null, series_id: input.series_id ?? null, series_no: input.series_no ?? null, owner_id: input.prescriber_id });
  await logRx(ctx, { kind: 'prepared', detail: `${r.number} prepared`, prescriber_id: input.prescriber_id, prescription_id: r.id, member_id: input.member_id, controlled: Boolean(input.controlled_schedule) });
  if (status === 'pending') await askApproval(ctx, r);
  return getRecord(ctx, RX, r.id);
}

/** Schedule II has no refills: several prescriptions are written together, each with the earliest day it may be filled. */
export async function prepareSeries(ctx: Ctx, input: RxInput, fills: Array<{ days_supply: number; quantity: number; earliest_fill_on: string | null }>): Promise<RecordRow[]> {
  if (input.controlled_schedule !== '2') throw badRequest('Writing several prescriptions at once is only for Schedule II.');
  if (fills.length < 2 || fills.length > 6) throw badRequest('Write from 2 to 6 prescriptions.');
  const problem = seriesProblem(fills, agencyToday(ctx)); if (problem) throw badRequest(problem);
  // All are checked before any is written.
  const settings = await assertRxOn(ctx);
  for (const f of fills) await facts(ctx, settings, { ...input, ...f, refills: 0 }, null);
  const series = crypto.randomUUID(); const out: RecordRow[] = [];
  for (const [i, f] of fills.entries()) out.push(await prepareRx(ctx, { ...input, ...f, refills: 0, series_id: series, series_no: i + 1 }));
  return out;
}

async function open(ctx: Ctx, id: string): Promise<RecordRow> { return getRecord(ctx, RX, id); }

export async function updateRx(ctx: Ctx, id: string, input: RxInput): Promise<RecordRow> {
  if (!prepares(ctx)) throw forbidden('Your role does not allow you to prepare prescriptions.');
  const settings = await assertRxOn(ctx); const r = await open(ctx, id);
  if (!OPEN_DRAFT.includes(String(r.status))) throw badRequest('An approved prescription cannot be changed. Cancel it and write a new one.');
  if (input.member_id !== r.member_id) throw badRequest('A prescription cannot move to another member.');
  if (r.series_id) {
    // Changed on its own, it still has to fit with the others written with it.
    if (input.controlled_schedule !== '2') throw badRequest('Prescriptions written together stay Schedule II. Cancel them and write new ones.');
    const rest = await query<{ id: string; days_supply: string; earliest_fill_on: string | null }>(`select id, days_supply, earliest_fill_on::text as earliest_fill_on from o_prescription where agency_id = $1 and series_id = $2 and deleted_at is null and status <> 'cancelled' order by series_no`, [ctx.agency.id, r.series_id]);
    const together = seriesProblem(rest.map((x) => (x.id === id ? { days_supply: input.days_supply, earliest_fill_on: input.earliest_fill_on ?? null } : { days_supply: Number(x.days_supply), earliest_fill_on: x.earliest_fill_on })), day(r.written_on)!);
    if (together) throw badRequest(together);
  }
  const values = await facts(ctx, settings, input, id);
  await sysUpdate(ctx, RX, id, { ...values, owner_id: input.prescriber_id, return_reason: null }, 'Prescription changed');
  await logRx(ctx, { kind: 'changed', detail: `${r.number} changed`, prescriber_id: input.prescriber_id, prescription_id: id, member_id: input.member_id, controlled: Boolean(input.controlled_schedule) });
  if (input.prescriber_id !== r.prescriber_id && r.status === 'pending') { await closeTask(ctx, `${RX}:${id}:approve`); await askApproval(ctx, { ...r, prescriber_id: input.prescriber_id }); }
  return open(ctx, id);
}

export async function submitRx(ctx: Ctx, id: string): Promise<RecordRow> {
  if (!prepares(ctx)) throw forbidden();
  await assertRxOn(ctx); const r = await open(ctx, id);
  if (r.status !== 'draft') throw badRequest('Only a draft can be submitted for approval.');
  await sysUpdate(ctx, RX, id, { status: 'pending', return_reason: null }); await askApproval(ctx, r);
  return open(ctx, id);
}

export async function returnRx(ctx: Ctx, id: string, reason: string): Promise<RecordRow> {
  const r = await open(ctx, id);
  if (!ctx.can('rx.prescribe') || r.prescriber_id !== ctx.user.id) throw forbidden('Only the prescriber can return this prescription.');
  if (r.status !== 'pending') throw badRequest('This prescription is not waiting for approval.');
  if (!reason.trim()) throw badRequest('Reason is required.');
  await sysUpdate(ctx, RX, id, { status: 'draft', return_reason: reason.trim() }, reason.trim());
  await closeTask(ctx, `${RX}:${id}:approve`);
  await logRx(ctx, { kind: 'returned', detail: `${r.number} returned: ${reason.trim()}`, prescriber_id: ctx.user.id, prescription_id: id, member_id: String(r.member_id), controlled: Boolean(r.controlled_schedule) });
  if (r.prepared_by && r.prepared_by !== ctx.user.id) await createTask(ctx, { subject: 'Change the prescription and send it for approval again', short: 'Change the prescription', lines: [['Prescription', String(r.number)]], member_id: String(r.member_id), assignee_id: String(r.prepared_by), due_date: agencyToday(ctx), source: 'Prescribing', source_key: `${RX}:${id}:returned` });
  return open(ctx, id);
}

// ----- Approval -----
export interface Signing {
  /** Whether this session proved who the person is in the last moments (password or signing PIN). */ fresh: boolean;
  /** Checks a code from the person's authenticator app, the product's two-step sign-in. */ verifyCode: (code: string) => Promise<boolean>;
}
const MOMENT = 'identity_needed';

/** Why a controlled prescription cannot be signed by this prescriber here, before any code is asked for. */
export async function controlledProblem(ctx: Ctx, r: Record<string, unknown>): Promise<string | null> {
  const access = await accessOf(ctx.agency.id, String(r.prescriber_id));
  if (access?.status !== 'active') return 'Controlled substance access has not been granted to this prescriber. Two people set it up in Admin under Prescribing.';
  if (!(await twoStepOn(String(r.prescriber_id)))) return 'Two-step verification is off. A controlled substance is signed with a code from your authenticator app: turn it on in Settings under Password and security.';
  const [m] = await query<{ street: string | null; city: string | null }>(`select case when confidential_address is true then mailing_street else street end as street, case when confidential_address is true then mailing_city else city end as city from o_member where agency_id = $1 and id = $2`, [ctx.agency.id, r.member_id]);
  if (!m?.street?.trim() || !m.city?.trim()) return 'The member’s street address and city are required on a controlled substance prescription (21 CFR 1306.05).';
  const found = await controlledCredentials(ctx, String(r.prescriber_id), (r.site_id as string | null) ?? null);
  return 'problem' in found ? found.problem : null;
}

async function secondFactor(ctx: Ctx, r: RecordRow, code: string | null | undefined, signing: Signing): Promise<void> {
  if (!signing.fresh) throw new HttpError(403, MOMENT, 'Enter your password or signing PIN to sign.');
  if (!code?.trim()) throw badRequest('Authenticator code is required.');
  const [tries] = await query<{ n: number }>(`select count(*)::int as n from rx_event where agency_id = $1 and user_id = $2 and kind = 'second_factor_failed' and at > $3`, [ctx.agency.id, ctx.user.id, new Date(now().getTime() - 15 * 60_000)]);
  if (tries!.n >= 5) throw new HttpError(429, 'signing_locked', 'Too many wrong codes. Try again in 15 minutes.');
  if (!(await signing.verifyCode(code.trim()))) {
    await logRx(ctx, { kind: 'second_factor_failed', detail: `Wrong authenticator code for ${r.number}`, prescriber_id: ctx.user.id, prescription_id: r.id, member_id: String(r.member_id), controlled: true, incident: true });
    throw badRequest('Incorrect code. Enter the current code from your authenticator app.');
  }
}

export async function approveRx(ctx: Ctx, id: string, input: { route: string; override_reason?: string | null; code?: string | null }, signing: Signing): Promise<RecordRow> {
  if (!ctx.can('rx.prescribe')) throw forbidden('Your role does not allow you to approve prescriptions.');
  const settings = await assertRxOn(ctx); const r = await open(ctx, id);
  if (r.prescriber_id !== ctx.user.id) throw forbidden('Only the prescriber named on this prescription can approve it, in their own session.');
  if (!OPEN_DRAFT.includes(String(r.status))) throw badRequest('This prescription is not waiting for approval.');
  const gate = await credentialGate(ctx.agency.id, ctx.user.id, 'sign'); if (!gate.allowed) throw badRequest(gate.message ?? 'Your license on file does not allow you to sign.');
  const unlicensed = await prescriberProblem(ctx, ctx.user.id);
  if (unlicensed) { await logRx(ctx, { kind: 'sign_refused', detail: `${r.number}: ${unlicensed}`, prescriber_id: ctx.user.id, prescription_id: id, member_id: String(r.member_id), controlled: Boolean(r.controlled_schedule), incident: Boolean(r.controlled_schedule) }); throw badRequest(unlicensed); }
  const refill = refillProblem(Number(r.refills), r.controlled_schedule as string | null); if (refill) throw badRequest(refill);
  const warnings = await rxWarnings(ctx, settings, r as unknown as Parameters<typeof rxWarnings>[2]);
  const reason = goOn(ctx, warnings, input.override_reason);
  const kept = warnings.filter((w) => !w.restricted);
  await routeProblem(ctx, r, input.route);
  const controlled = Boolean(r.controlled_schedule); let dea: string | null = null; let license: string | null = null;
  if (controlled) {
    const problem = await controlledProblem(ctx, r);
    if (problem) { await logRx(ctx, { kind: 'sign_refused', detail: `${r.number}: ${problem}`, prescriber_id: ctx.user.id, prescription_id: id, member_id: String(r.member_id), controlled: true, incident: true }); throw badRequest(problem); }
    await secondFactor(ctx, r, input.code, signing);
    const found = await controlledCredentials(ctx, ctx.user.id, (r.site_id as string | null) ?? null);
    if ('problem' in found) throw badRequest(found.problem);
    dea = found.dea.identifier; license = found.license.identifier;
  }
  const at = now().toISOString(); const today = agencyToday(ctx);
  if (r.earliest_fill_on && day(r.earliest_fill_on)! < today) throw badRequest('The earliest fill date has passed. Change it before approving.');
  await sysUpdate(ctx, RX, id, { status: input.route === 'chart' ? 'on_chart' : 'signed', approved_by: ctx.user.id, approved_at: at, prescriber_name: ctx.user.name, written_on: today, route_chosen: input.route, warnings: kept, override_reason: kept.length ? reason : null, second_factor_at: controlled ? at : null, dea_number: dea, license_number: license, return_reason: null }, 'Prescription approved');
  if (warnings.some((w) => w.kind === 'restricted')) await continueMatch(ctx, String(r.member_id), String(r.name), { object: RX, id }, reason!);
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'sign', object: RX, recordId: id, recordLabel: String(r.number), summary: controlled ? 'Signed a controlled substance prescription with a second factor' : 'Signed a prescription', ip: ctx.ip, userAgent: ctx.userAgent });
  await logRx(ctx, { kind: 'signed', detail: `${r.number} approved and signed`, prescriber_id: ctx.user.id, prescription_id: id, member_id: String(r.member_id), controlled });
  await closeTask(ctx, `${RX}:${id}:approve`); await closeTask(ctx, `${RX}:${id}:returned`);
  await toMedicationList(ctx, await open(ctx, id));
  if (r.request_id) await finishRequest(ctx, String(r.request_id), id);
  await dispatch(ctx, await open(ctx, id));
  return open(ctx, id);
}

async function routeProblem(ctx: Ctx, r: RecordRow, route: string): Promise<void> {
  if (!['electronic', 'print', 'fax', 'chart'].includes(route)) throw badRequest('Choose how to send the prescription.');
  if (route === 'chart' || route === 'print') return;
  if (!r.pharmacy_id) throw badRequest('Pharmacy is required to send a prescription.');
  if (route === 'electronic' && !network().connected) throw badRequest('Electronic sending is not connected. Print or fax the prescription.');
  if (route === 'fax') { const [p] = await query<{ fax: string | null }>(`select fax from o_rx_pharmacy where agency_id = $1 and id = $2`, [ctx.agency.id, r.pharmacy_id]); if (!p?.fax) throw badRequest('This pharmacy has no fax number.'); }
}

/** One medication list: the line this prescription renews or names is brought up to date, else a new line is added. */
export async function toMedicationList(ctx: Ctx, r: RecordRow): Promise<void> {
  if (r.kind === 'supply') return;
  const A = ctx.agency.id; const labels = await labelsFor(A);
  const [pharmacy] = r.pharmacy_id ? await query<{ name: string }>(`select name from o_rx_pharmacy where agency_id = $1 and id = $2`, [A, r.pharmacy_id]) : [];
  let id = (r.medication_id as string | null) ?? null;
  if (!id) id = (await query<{ id: string }>(`select id from o_medication where agency_id = $1 and member_id = $2 and lower(name) = lower($3) and deleted_at is null and status in ('active','on_hold') order by updated_at desc limit 1`, [A, r.member_id, r.name]))[0]?.id ?? null;
  const dose = [r.strength, r.dose_amount ? amountText(Number(r.dose_amount), labels.unit(r.dose_unit)) : null].filter(Boolean).join(', ') || null;
  const common = { pharmacy: pharmacy?.name ?? null, prescriber: r.prescriber_name, erx_reference: r.number, last_verified_on: agencyToday(ctx) };
  const directions = { dose, route: r.route ?? null, frequency: r.sig_text || r.steps_schedule ? r.directions : [labels.frequency(r.frequency), r.duration_days ? `for ${r.duration_days} days` : ''].filter(Boolean).join(' '), as_needed: r.as_needed === true, indication: r.indication ?? null, status: 'active', stop_date: null, stop_reason: null, source: 'prescriber', controlled: Boolean(r.controlled_schedule), ...(r.sensitive === true ? { sensitive: true } : {}) };
  // A line a medication order keeps right says what the order says. A different dose there is for a person to sort out.
  const [order] = id ? await query<{ number: string; dose_amount: string; dose_unit: string; episode_id: string | null }>(`select number, dose_amount, dose_unit, episode_id from o_med_order where agency_id = $1 and medication_id = $2 and deleted_at is null and status in ('active','held') limit 1`, [A, id]) : [];
  if (id) {
    ownChange.add(id);
    try { await sysUpdate(ctx, 'medication', id, order ? common : { ...common, ...directions }, `Prescription ${r.number}`); } finally { ownChange.delete(id); }
    if (order && (Number(order.dose_amount) !== Number(r.dose_amount) || order.dose_unit !== r.dose_unit)) await createTask(ctx, { subject: 'Compare the medication order with the prescription', short: 'Compare with the prescription', lines: [['Prescription', `${String(r.number)}, medication order ${String(order.number)}`]], member_id: String(r.member_id), episode_id: order.episode_id, assignee_id: await medManager(A), due_date: agencyToday(ctx), priority: 'high', source: 'Prescribing', source_key: `${RX}:${r.id}:compare` });
  } else {
    id = (await sysCreate(ctx, 'medication', { ...common, ...directions, member_id: r.member_id, name: r.name, start_date: day(r.earliest_fill_on) ?? agencyToday(ctx) })).id;
  }
  if (id !== r.medication_id) await sysUpdate(ctx, RX, r.id, { medication_id: id });
}

/** Sends by the chosen route. A printed or faxed copy is signed by hand, so it waits for a person to say it was done. */
async function dispatch(ctx: Ctx, r: RecordRow): Promise<void> {
  const controlled = Boolean(r.controlled_schedule); const base = { prescriber_id: String(r.prescriber_id), prescription_id: r.id, member_id: String(r.member_id), controlled };
  if (r.route_chosen === 'chart') return logRx(ctx, { ...base, kind: 'on_chart', detail: `${r.number} added to the chart without sending` });
  if (r.route_chosen !== 'electronic') return;
  const [p] = await query<{ name: string; ncpdp_id: string | null }>(`select name, ncpdp_id from o_rx_pharmacy where agency_id = $1 and id = $2`, [ctx.agency.id, r.pharmacy_id]);
  try {
    const { reference } = await network().send({ agencyId: ctx.agency.id, prescriptionId: r.id, pharmacy: { name: p!.name, ncpdp_id: p!.ncpdp_id }, controlled });
    await sysUpdate(ctx, RX, r.id, { status: 'sent', sent_at: now().toISOString(), sent_to: p!.name, network_ref: reference, transmission_error: null });
    await logRx(ctx, { ...base, kind: 'sent', detail: `${r.number} to ${p!.name}` });
    await closeTask(ctx, `${RX}:${r.id}:error`);
  } catch (e) {
    await failed(ctx, r, e instanceof Error ? e.message : 'The pharmacy was not reached.');
    // SupportSync has the network off: it goes by itself when it is back, unless somebody sent it another way by then.
    if (e instanceof HttpError && e.code === 'switched_off') await hold({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name }, { key: 'prescribing', action: 'send_prescription', input: { id: r.id }, what: `Prescription ${r.number}` });
  }
}
registerHeldSender('send_prescription', async (agencyId, input, userId) => {
  const ctx = await ctxForUser(agencyId, userId); if (!ctx) throw badRequest('The person who approved it no longer has access.'); const now = await open(ctx, String(input.id));
  if (now.status !== 'error') throw badRequest('It was sent another way or canceled in the meantime.'); const sent = await resendRx(ctx, String(input.id)); if (sent.status === 'error') throw badRequest(String(sent.transmission_error ?? 'The pharmacy was not reached.'));
});
async function failed(ctx: Ctx, r: RecordRow, why: string): Promise<void> {
  await sysUpdate(ctx, RX, r.id, { status: 'error', transmission_error: why.slice(0, 300) });
  await logRx(ctx, { kind: 'send_failed', detail: `${r.number}: ${why.slice(0, 300)}`, prescriber_id: String(r.prescriber_id), prescription_id: r.id, member_id: String(r.member_id), controlled: Boolean(r.controlled_schedule), incident: Boolean(r.controlled_schedule) });
  await createTask(ctx, { subject: 'Send the prescription again, or another way', short: 'Send the prescription again', lines: [['Prescription', String(r.number)]], member_id: String(r.member_id), assignee_id: String(r.prescriber_id), due_date: agencyToday(ctx), priority: 'urgent', source: 'Prescribing', source_key: `${RX}:${r.id}:error` });
}

/** What the network reports about a prescription it took. */
export async function applyNetworkStatus(agencyId: string, reference: string, status: 'verified' | 'error', message?: string | null): Promise<void> {
  const ctx = await systemCtx(agencyId);
  const [found] = await query<{ id: string }>(`select id from o_prescription where agency_id = $1 and network_ref = $2 and deleted_at is null`, [agencyId, reference]);
  if (!found) return;
  const r = await getRecord(ctx, RX, found.id, { system: true });
  if (!['sent', 'verified', 'error'].includes(String(r.status))) return;
  if (status === 'error') return failed(ctx, r, message ?? 'The network reported an error.');
  await sysUpdate(ctx, RX, r.id, { status: 'verified', transmission_error: null });
  await logRx(ctx, { kind: 'verified', detail: `${r.number} verified`, prescriber_id: String(r.prescriber_id), prescription_id: r.id, member_id: String(r.member_id), controlled: Boolean(r.controlled_schedule) });
  await closeTask(ctx, `${RX}:${r.id}:error`);
}

export async function resendRx(ctx: Ctx, id: string): Promise<RecordRow> {
  if (!prepares(ctx)) throw forbidden();
  await assertRxOn(ctx); const r = await open(ctx, id);
  if (r.status !== 'error') throw badRequest('Only a prescription with an error can be sent again.');
  await routeProblem(ctx, r, String(r.route_chosen)); await dispatch(ctx, r);
  return open(ctx, id);
}

/** A person handed over the printed copy, or faxed it from the agency's own fax. */
export async function recordDelivery(ctx: Ctx, id: string, input: { method: 'print' | 'fax'; to?: string | null }): Promise<RecordRow> {
  if (!prepares(ctx)) throw forbidden();
  await assertRxOn(ctx); const r = await open(ctx, id);
  if (!['signed', 'error'].includes(String(r.status))) throw badRequest('This prescription is not waiting to be sent.');
  if (input.method === 'fax' && !input.to?.trim()) throw badRequest('Fax number is required.');
  await sysUpdate(ctx, RX, id, { status: input.method === 'fax' ? 'faxed' : 'printed', route_chosen: input.method, sent_at: now().toISOString(), sent_to: input.to?.trim() || null, transmission_error: null });
  await logRx(ctx, { kind: input.method === 'fax' ? 'faxed' : 'printed', detail: `${r.number}${input.to ? ` to ${input.to.trim()}` : ''}`, prescriber_id: String(r.prescriber_id), prescription_id: id, member_id: String(r.member_id), controlled: Boolean(r.controlled_schedule) });
  await closeTask(ctx, `${RX}:${id}:error`);
  return open(ctx, id);
}

export async function cancelRx(ctx: Ctx, id: string, input: { reason: string; stop_on_list?: boolean }): Promise<RecordRow> {
  const r = await open(ctx, id); const draft = OPEN_DRAFT.includes(String(r.status));
  if (!(ctx.can('rx.prescribe') || (draft && prepares(ctx)))) throw forbidden('Only a prescriber can cancel an approved prescription.');
  if (r.status === 'cancelled') throw badRequest('This prescription is already canceled.');
  const reason = input.reason.trim(); if (!reason) throw badRequest('Reason is required.');
  let tell = LEFT.includes(String(r.status));
  if (tell && r.network_ref && r.route_chosen === 'electronic' && network().connected) { await network().cancel({ agencyId: ctx.agency.id, reference: String(r.network_ref), reason }); tell = false; }
  await sysUpdate(ctx, RX, id, { status: 'cancelled', cancel_reason: reason, cancelled_at: now().toISOString() }, reason);
  for (const step of ['approve', 'returned', 'error', 'compare']) await closeTask(ctx, `${RX}:${id}:${step}`);
  if (tell) await createTask(ctx, { subject: 'Tell the pharmacy that the prescription is canceled', short: 'Report the cancellation', lines: [['Prescription', String(r.number)]], member_id: String(r.member_id), assignee_id: String(r.prescriber_id), due_date: agencyToday(ctx), priority: 'urgent', source: 'Prescribing', source_key: `${RX}:${id}:tell_pharmacy` });
  if (input.stop_on_list && r.medication_id && !draft) await sysUpdate(ctx, 'medication', String(r.medication_id), { status: 'stopped', stop_date: agencyToday(ctx), stop_reason: reason.slice(0, 200) }, `Prescription ${r.number} canceled`);
  // A request whose answer is canceled before it was signed waits again.
  if (r.request_id && draft) await sysUpdate(ctx, REQUEST, String(r.request_id), { result_id: null, replacing: false });
  await logRx(ctx, { kind: 'cancelled', detail: `${r.number}: ${reason}`, prescriber_id: String(r.prescriber_id), prescription_id: id, member_id: String(r.member_id), controlled: Boolean(r.controlled_schedule) });
  return open(ctx, id);
}

/** That the state prescription monitoring database was checked, by whom and when (CLIN-235). */
export async function recordPdmpCheck(ctx: Ctx, id: string, note: string | null): Promise<RecordRow> {
  if (!prepares(ctx)) throw forbidden();
  await assertRxOn(ctx); const r = await open(ctx, id);
  if (r.status === 'cancelled') throw badRequest('This prescription is canceled.');
  await sysUpdate(ctx, RX, id, { pdmp_checked_by: ctx.user.id, pdmp_checked_at: now().toISOString(), pdmp_note: note?.trim() || null }, 'Monitoring database checked');
  await logRx(ctx, { kind: 'pdmp', detail: `${r.number}: monitoring database checked`, prescriber_id: String(r.prescriber_id), prescription_id: id, member_id: String(r.member_id), controlled: Boolean(r.controlled_schedule) });
  return open(ctx, id);
}

// ----- Requests from pharmacies -----
export interface RequestInput { member_id: string; kind: 'renewal' | 'change'; prescription_id?: string | null; medication_id?: string | null; pharmacy_id?: string | null; prescriber_id: string; received_on: string; received_how: string; message: string }
async function createRequest(ctx: Ctx, input: RequestInput): Promise<RecordRow> {
  await getRecord(ctx, 'member', input.member_id);
  if (!(await mayDo(ctx.agency.id, input.prescriber_id, 'rx.prescribe'))) throw badRequest('Choose a prescriber whose role can approve prescriptions.');
  let medication = input.medication_id ?? null; let pharmacy = input.pharmacy_id ?? null; let sensitive = false;
  if (input.prescription_id) { const p = await getRecord(ctx, RX, input.prescription_id); if (p.member_id !== input.member_id) throw badRequest('Prescription belongs to another member.'); medication ??= p.medication_id as string | null; pharmacy ??= p.pharmacy_id as string | null; sensitive = p.sensitive === true; }
  if (medication) { const m = await getRecord(ctx, 'medication', medication); if (m.member_id !== input.member_id) throw badRequest('Medication on the list belongs to another member.'); sensitive ||= m.sensitive === true; }
  if (!input.prescription_id && !medication) throw badRequest('Choose the prescription or medication the pharmacy asks about.');
  if (input.received_on > agencyToday(ctx)) throw badRequest('Received cannot be in the future.');
  if (!input.message.trim()) throw badRequest('The pharmacy’s question is required.');
  const q = await sysCreate(ctx, REQUEST, { ...input, message: input.message.trim(), medication_id: medication, pharmacy_id: pharmacy, sensitive, status: 'pending', owner_id: input.prescriber_id });
  await createTask(ctx, { subject: 'Answer the pharmacy’s request', short: 'Answer the pharmacy’s request', lines: [['Request', String(q.number)]], member_id: input.member_id, assignee_id: input.prescriber_id, due_date: agencyToday(ctx), priority: 'high', source: 'Prescribing', source_key: `${REQUEST}:${q.id}:answer` });
  await notify(ctx, input.prescriber_id, 'A pharmacy request needs your answer', 'Open the prescriptions list to read it.', '/prescriptions?tab=requests');
  return q;
}
export async function recordRequest(ctx: Ctx, input: RequestInput): Promise<RecordRow> {
  if (!prepares(ctx)) throw forbidden('Your role does not allow you to record pharmacy requests.');
  await assertRxOn(ctx);
  return createRequest(ctx, input);
}
/** A request the connected network delivers. */
export async function receiveRequest(agencyId: string, input: Omit<RequestInput, 'received_on' | 'received_how'>): Promise<RecordRow> {
  const ctx = await systemCtx(agencyId);
  return createRequest(ctx, { ...input, received_on: agencyToday(ctx), received_how: 'network' });
}
async function pendingRequest(ctx: Ctx, id: string): Promise<RecordRow> {
  const q = await getRecord(ctx, REQUEST, id);
  if (q.status !== 'pending') throw badRequest('This request is already answered.');
  return q;
}
export async function denyRequest(ctx: Ctx, id: string, reason: string): Promise<RecordRow> {
  await assertRxOn(ctx); const q = await pendingRequest(ctx, id);
  if (!ctx.can('rx.prescribe') || q.prescriber_id !== ctx.user.id) throw forbidden('Only the prescriber can answer this request.');
  if (!reason.trim()) throw badRequest('Reason is required.');
  if (q.result_id) throw badRequest('A prescription is already prepared for this request. Cancel it first.');
  await sysUpdate(ctx, REQUEST, id, { status: 'denied', deny_reason: reason.trim(), decided_by: ctx.user.id, decided_at: now().toISOString() }, reason.trim());
  await closeTask(ctx, `${REQUEST}:${id}:answer`);
  if (q.received_how === 'network' && network().connected) await network().answerRequest({ agencyId: ctx.agency.id, reference: String(q.number), decision: 'denied', reason: reason.trim() });
  else await createTask(ctx, { subject: 'Tell the pharmacy that its request is denied', short: 'Report the denial', lines: [['Request', String(q.number)]], member_id: String(q.member_id), assignee_id: ctx.user.id, due_date: agencyToday(ctx), priority: 'high', source: 'Prescribing', source_key: `${REQUEST}:${id}:tell_pharmacy` });
  return getRecord(ctx, REQUEST, id);
}

/** The medication as last prescribed, or as the list has it, ready to be written again. */
async function copyOf(ctx: Ctx, memberId: string, prescriptionId: string | null, medicationId: string | null): Promise<RecordRow | null> {
  if (prescriptionId) return open(ctx, prescriptionId);
  if (!medicationId) return null;
  const [p] = await query<{ id: string }>(`select id from o_prescription where agency_id = $1 and member_id = $2 and medication_id = $3 and deleted_at is null and status not in ('draft','pending','cancelled') order by approved_at desc nulls last limit 1`, [ctx.agency.id, memberId, medicationId]);
  return p ? open(ctx, p.id) : null;
}

/** Starts the answer to a request: a prescription for the prescriber to approve, the same one or a replacement to change first. */
export async function answerWithPrescription(ctx: Ctx, id: string, replacing: boolean): Promise<RecordRow> {
  if (!prepares(ctx)) throw forbidden();
  await assertRxOn(ctx); const q = await pendingRequest(ctx, id);
  if (q.result_id) return open(ctx, String(q.result_id));
  const from = await copyOf(ctx, String(q.member_id), (q.prescription_id as string | null) ?? null, (q.medication_id as string | null) ?? null);
  if (!from) throw badRequest('There is no earlier prescription to copy. Write a new prescription, then deny this request with that reason.');
  const r = await prepareRx(ctx, { ...inputFrom(from), prescriber_id: String(q.prescriber_id), earliest_fill_on: null, replaces_id: from.id, pharmacy_id: (q.pharmacy_id ?? from.pharmacy_id) as string | null, request_id: id, send_for_approval: !replacing } as Parameters<typeof prepareRx>[1]);
  await sysUpdate(ctx, REQUEST, id, { result_id: r.id, replacing });
  return r;
}
async function finishRequest(ctx: Ctx, id: string, prescriptionId: string): Promise<void> {
  const q = await getRecord(ctx, REQUEST, id, { system: true });
  if (q.status !== 'pending') return;
  const status = q.replacing ? 'replaced' : 'approved';
  await sysUpdate(ctx, REQUEST, id, { status, result_id: prescriptionId, decided_by: ctx.user.id, decided_at: now().toISOString() });
  await closeTask(ctx, `${REQUEST}:${id}:answer`);
  if (q.received_how === 'network' && network().connected) await network().answerRequest({ agencyId: ctx.agency.id, reference: String(q.number), decision: status, reason: null });
}

/** Renews several current medications at once: each becomes a prescription waiting for approval. */
export async function renewMedications(ctx: Ctx, input: { member_id: string; medication_ids: string[]; prescriber_id: string }): Promise<{ prepared: RecordRow[]; without: string[] }> {
  if (!prepares(ctx)) throw forbidden();
  await assertRxOn(ctx); await getRecord(ctx, 'member', input.member_id);
  const lines: RecordRow[] = [];
  for (const id of input.medication_ids) { const m = await getRecord(ctx, 'medication', id); if (m.member_id !== input.member_id) throw badRequest('This medication belongs to another member.'); lines.push(m); }
  const prepared: RecordRow[] = []; const without: string[] = [];
  for (const m of lines) {
    const from = await copyOf(ctx, input.member_id, null, m.id);
    if (!from) { without.push(String(m.name)); continue; }
    prepared.push(await prepareRx(ctx, { ...inputFrom(from), prescriber_id: input.prescriber_id, earliest_fill_on: null, replaces_id: from.id } as Parameters<typeof prepareRx>[1]));
  }
  return { prepared, without };
}

// ----- Preferred pharmacies -----
export async function setMemberPharmacy(ctx: Ctx, input: { member_id: string; pharmacy_id: string; first?: boolean; remove?: boolean }): Promise<void> {
  if (!prepares(ctx) && !ctx.can('medication.edit')) throw forbidden();
  await getRecord(ctx, 'member', input.member_id); await getRecord(ctx, 'rx_pharmacy', input.pharmacy_id);
  const rows = await query<{ id: string; pharmacy_id: string }>(`select id, pharmacy_id from o_rx_member_pharmacy where agency_id = $1 and member_id = $2 and deleted_at is null`, [ctx.agency.id, input.member_id]);
  const own = rows.find((x) => x.pharmacy_id === input.pharmacy_id);
  if (input.remove) { if (own) await query(`update o_rx_member_pharmacy set deleted_at = $3 where agency_id = $1 and id = $2`, [ctx.agency.id, own.id, now()]); }
  else {
    const first = input.first === true || rows.length === 0;
    if (first) for (const x of rows) if (x.id !== own?.id) await sysUpdate(ctx, 'rx_member_pharmacy', x.id, { is_primary: false });
    if (own) await sysUpdate(ctx, 'rx_member_pharmacy', own.id, { is_primary: first }); else await sysCreate(ctx, 'rx_member_pharmacy', { member_id: input.member_id, pharmacy_id: input.pharmacy_id, is_primary: first });
  }
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'update', object: 'member', recordId: input.member_id, summary: input.remove ? 'Preferred pharmacy removed' : 'Preferred pharmacy saved', ip: ctx.ip, userAgent: ctx.userAgent });
}

// ----- Medication history from pharmacies -----
async function historyConsent(ctx: Ctx, memberId: string): Promise<boolean> {
  const today = agencyToday(ctx);
  return (await openTags('consent check', () => query(`select 1 from o_consent where agency_id = $1 and member_id = $2 and type = 'medication_history' and deleted_at is null and status in ('active','expiring') and (expires_on is null or expires_on > $3::date)`, [ctx.agency.id, memberId, today]))).length > 0;
}
export { historyConsent };
async function historyAllowed(ctx: Ctx, memberId: string): Promise<void> {
  if (!prepares(ctx) || !ctx.can('medication.create')) throw forbidden('Your role does not allow you to review medication history.');
  await assertRxOn(ctx); await getRecord(ctx, 'member', memberId);
  if (!(await historyConsent(ctx, memberId))) throw needs('Record the member’s consent for medication history from pharmacies first.', { to: `/o/member/${memberId}?tab=chart-consents`, label: 'Open Consents' });
}
export async function pullHistory(ctx: Ctx, memberId: string): Promise<{ lines: HistoryLine[] }> {
  await historyAllowed(ctx, memberId);
  const lines = await network().medicationHistory({ agencyId: ctx.agency.id, memberId });
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'view', object: 'member', recordId: memberId, summary: 'Medication history requested from the prescribing network', ip: ctx.ip, userAgent: ctx.userAgent });
  return { lines };
}
/** One line a person accepted. Nothing else from the history is written. */
export async function acceptHistoryLine(ctx: Ctx, memberId: string, line: HistoryLine): Promise<RecordRow> {
  await historyAllowed(ctx, memberId);
  if (!line.name.trim()) throw badRequest('Medication is required.');
  const [listed] = await query<{ id: string }>(`select id from o_medication where agency_id = $1 and member_id = $2 and lower(name) = lower($3) and deleted_at is null and status in ('active','on_hold') limit 1`, [ctx.agency.id, memberId, line.name.trim()]);
  if (listed) return sysUpdate(ctx, 'medication', listed.id, { last_verified_on: agencyToday(ctx) }, 'Seen in pharmacy history');
  // An outside prescriber keeps their own name: it is never shown as prescribed by agency staff (CLIN-231).
  return sysCreate(ctx, 'medication', { member_id: memberId, name: line.name.trim(), dose: line.dose, frequency: line.frequency, prescriber: line.prescriber, pharmacy: line.pharmacy, source: 'pharmacy', status: 'active', start_date: line.filled_on, last_verified_on: agencyToday(ctx) });
}
