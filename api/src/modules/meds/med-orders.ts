// Medication orders: how one is written, signed, checked by a second person, held, changed and stopped, and how it keeps the
// member's medication list right. Precedent: PointClickCare order management (an order waits for confirmation before it reaches
// the medication pass; a changed order is a new order that replaces the old one).
import { prescriberProblem } from '../rx/prescribers.js';
import { query } from '../../db/client.js';
import { addDays, agencyToday, dayIn } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, forbidden } from '../../lib/errors.js';
import { getRecord, picklistOptions } from '../../platform/engine.js';
import type { RecordRow } from '../../platform/types.js';
import { area, bool, date, datetime, pick, text } from '../../objects/helpers.js';
import { ageOn } from '../clinical/rules.js';
import { closeTask, createTask, notify, sysCreate, sysUpdate } from '../clinical/common.js';
import { takeStep, type Step } from '../compliance/flow.js';
import { addBusinessDays } from '../workflow/calendar.js';
import { agencySetup } from '../workflow/store.js';
import { credentialGate } from '../workforce/checks.js';
import { continueMatch } from './chart-check.js';
import { acknowledgeAllergies, allergyLine, allergyWarnings, goOn, medicationWarnings } from './safety.js';
import { amountText, directions, frequency, MEASURED, planProblem, type Hold, type MedSettings, type Plan, type Warning } from './rules.js';
import { assertMedsOn, mayDo, medManager } from './settings.js';

export const MED_ORDER = 'med_order';
export type MedStep = Step<MedSettings>;
export const medPath = (id: string) => `/medications/orders/${id}`;
export const iso = (v: unknown): string => (v instanceof Date ? v.toISOString() : String(v));
export const day = (v: unknown): string | null => (v ? iso(v).slice(0, 10) : null);
/** People who give medications, look after them or prescribe them may write and change medication orders. */
export const works = (ctx: Ctx) => ctx.can('meds.give') || ctx.can('meds.manage') || ctx.can('orders.sign');
const OPEN = ['unsigned', 'unchecked', 'active', 'held'];

export const planOf = (r: Record<string, unknown>): Plan => ({
  schedule: String(r.schedule), times: (r.times as string[] | null) ?? null, repeat: (r.repeat as string | null) ?? 'daily', weekdays: (r.weekdays as number[] | null) ?? null, every_days: r.every_days == null ? null : Number(r.every_days), month_day: r.month_day == null ? null : Number(r.month_day),
  start_at: iso(r.start_at), end_at: r.end_at ? iso(r.end_at) : null, stopped_at: r.stopped_at ? iso(r.stopped_at) : null, holds: (r.holds as Hold[] | null) ?? [],
});

/** What the chart can say about a medication before it is ordered. */
export async function checkMedication(ctx: Ctx, memberId: string, name: string, same: { replaces_id?: string | null; medication_id?: string | null }): Promise<Warning[]> {
  if (!works(ctx) || !ctx.can('med_order.create')) throw forbidden('Your role does not allow you to write medication orders.');
  await getRecord(ctx, 'member', memberId);
  return medicationWarnings(ctx, memberId, name, { order_id: same.replaces_id, medication_id: same.medication_id });
}

export interface OrderInput {
  member_id: string; program_id: string; medication_id?: string | null; replaces_id?: string | null; name: string; strength?: string | null; route: string; dose_amount: number; dose_unit: string; units_per_dose?: number | null; stock_unit?: string | null; instructions?: string | null; indication: string;
  schedule: 'scheduled' | 'prn' | 'once'; times?: string[] | null; repeat?: string | null; weekdays?: number[] | null; every_days?: number | null; month_day?: number | null; start_at: string; end_at?: string | null;
  prn_symptoms?: string | null; prn_min_hours?: number | null; prn_max_doses?: number | null; prn_ability?: string | null; prn_stop_when?: string | null;
  method: string; med_class?: string | null; controlled_schedule?: string | null; two_person?: boolean; check_before?: string[] | null; hold_when?: string | null;
  origin: string; prescriber_id?: string | null; prescriber_name?: string | null; prescriber_phone?: string | null; ordered_on: string; read_back?: boolean;
  authorization?: string | null; authorization_on?: string | null; authorization_expires?: string | null; override_reason?: string | null; sensitive?: boolean; notes?: string | null;
}
const label = async (ctx: Ctx, list: string, value: unknown, what: string) => { const o = (await picklistOptions(ctx.agency.id, list)).find((x) => x.value === value); if (!o) throw badRequest(`${what}: choose one of the options.`); return o.label; };

export async function createMedOrder(ctx: Ctx, input: OrderInput): Promise<RecordRow> {
  if (!works(ctx) || !ctx.can('med_order.create')) throw forbidden('Your role does not allow you to write medication orders.');
  const s = await assertMedsOn(ctx, input.program_id); const member = await getRecord(ctx, 'member', input.member_id); const today = agencyToday(ctx);
  const old = input.replaces_id ? await getRecord(ctx, MED_ORDER, input.replaces_id) : null;
  if (old && (old.member_id !== member.id || !['active', 'held'].includes(String(old.status)))) throw badRequest('The order to replace is no longer open.');
  const plan = planOf({ ...input, holds: [] }); const problem = planProblem(plan); if (problem) throw badRequest(problem);
  if (input.dose_amount <= 0) throw badRequest('Dose: enter a number above 0.');
  if (input.ordered_on > today) throw badRequest('Order date cannot be in the future.');
  if (input.schedule === 'prn') {
    if (!input.prn_symptoms?.trim()) throw badRequest('Indication is required for an as-needed medication.');
    if (!(Number(input.prn_min_hours) > 0)) throw badRequest('Hours between doses is required for an as-needed medication.');
    if (!(Number(input.prn_max_doses) >= 1)) throw badRequest('Maximum doses in 24 hours is required for an as-needed medication.');
    // The two limits must agree: with 6 hours between doses only 4 fit into 24 hours.
    { const fit = Math.ceil(24 / Number(input.prn_min_hours)); if (Number(input.prn_max_doses) > fit) throw badRequest(`With at least ${Number(input.prn_min_hours)} hours between doses, no more than ${fit} ${fit === 1 ? 'dose fits' : 'doses fit'} in 24 hours. Change one of the two.`); }
    if (s.community_care && !input.prn_ability) throw badRequest('Member can say when it is needed: record what the physician stated in writing.');
  }
  const staff = input.origin === 'staff';
  if (staff && !(input.prescriber_id && await mayDo(ctx.agency.id, input.prescriber_id, 'orders.sign'))) throw badRequest('Choose a prescriber on staff whose role can sign orders.');
  if (!staff && !input.prescriber_name?.trim()) throw badRequest('Prescriber is required.');
  if (input.origin === 'phone' && !input.read_back) throw badRequest('Read the order back to the prescriber, then record that you did.');
  const age = member.date_of_birth ? ageOn(day(member.date_of_birth)!, today) : null;
  if (input.med_class === 'psychotropic' && age !== null && age < 18) {
    if (!input.authorization) throw badRequest('Authorization for a minor is required for a psychotropic medication.');
    if (!input.authorization_on) throw badRequest('Authorization date is required.');
    if (input.authorization_on > today) throw badRequest('Authorization date cannot be in the future.');
    if (input.authorization_expires && input.authorization_expires < today) throw badRequest('This authorization has expired.');
  }
  const warnings = await checkMedication(ctx, member.id, input.name, input); const open = warnings.filter((w) => !w.restricted);
  const measured = MEASURED.includes(input.dose_unit);
  if (measured && !(Number(input.units_per_dose) > 0 && input.stock_unit && !MEASURED.includes(input.stock_unit))) throw badRequest('Say how much is taken from the container for one dose, for example 1 capsule.');
  const stock = measured ? await label(ctx, 'med_unit', input.stock_unit!, 'Counted in') : null;
  const reason = goOn(ctx, warnings, input.override_reason);
  const [unit, route] = [await label(ctx, 'med_unit', input.dose_unit, 'Dose unit'), await label(ctx, 'med_route', input.route, 'Route')];
  const prescriberName = staff ? (await query<{ name: string }>(`select name from "user" where id = $1`, [input.prescriber_id]))[0]!.name : input.prescriber_name!.trim();
  const [episode] = await query<{ id: string }>(`select id from o_episode where agency_id = $1 and member_id = $2 and program_id = $3 and deleted_at is null and closed_on is null and stage <> 'closed' order by created_at desc limit 1`, [ctx.agency.id, member.id, input.program_id]);
  const status = staff ? 'unsigned' : s.second_check ? 'unchecked' : 'active';
  const order = await sysCreate(ctx, MED_ORDER, {
    ...input, name: input.name.trim(), units_per_dose: measured ? input.units_per_dose : input.dose_amount, stock_unit: measured ? input.stock_unit : null, episode_id: episode?.id ?? null, prescriber_id: staff ? input.prescriber_id : null, prescriber_name: prescriberName, directions: directions({ ...plan, ...input } as Parameters<typeof directions>[0], unit, route, stock ? amountText(Number(input.units_per_dose), stock) : undefined),
    signed_copy_due: input.origin === 'phone' && s.phone_sign_days ? addDays(input.ordered_on, s.phone_sign_days) : null, warnings: open, override_reason: open.length ? reason : null, holds: [], entered_by: ctx.user.id, status, steps: [], sensitive: input.sensitive === true || member.is_minor_consent === true,
  });
  // What is restricted stays out of the order, which more people read than the person who wrote it.
  if (warnings.some((w) => w.kind === 'restricted')) await continueMatch(ctx, member.id, input.name, { object: MED_ORDER, id: order.id }, reason!);
  await onWaiting(ctx, order);
  if (status === 'active') await activate(ctx, order);
  if (input.authorization === 'emergency') await createTask(ctx, { subject: 'Request court authorization for the medication order', lines: [['Medication order', String(order.number)]], member_id: member.id, assignee_id: ctx.user.id, priority: 'urgent', due_date: addBusinessDays(input.ordered_on, 2, (await agencySetup(ctx.agency.id)).calendar), source: 'Medications', source_key: `${MED_ORDER}:${order.id}:authorization` });
  if (order.signed_copy_due) await createTask(ctx, { subject: 'Get the signed copy of the medication order from the prescriber', lines: [['Medication order', String(order.number)]], member_id: member.id, assignee_id: ctx.user.id, due_date: day(order.signed_copy_due), source: 'Medications', source_key: `${MED_ORDER}:${order.id}:signed_copy` });
  return getRecord(ctx, MED_ORDER, order.id);
}

/** Puts the order in front of the person who acts on it next. */
async function onWaiting(ctx: Ctx, r: RecordRow): Promise<void> {
  if (r.status === 'unsigned' && r.prescriber_id !== ctx.user.id) {
    await createTask(ctx, { subject: 'Sign the medication order', lines: [['Medication order', String(r.number)]], member_id: String(r.member_id), assignee_id: String(r.prescriber_id), due_date: agencyToday(ctx), priority: 'high', source: 'Medications', source_key: `${MED_ORDER}:${r.id}:sign` });
    await notify(ctx, String(r.prescriber_id), 'A medication order needs your signature', 'Open it to read and sign.', medPath(r.id));
  }
  if (r.status === 'unchecked') {
    const who = await medManager(ctx.agency.id, r.entered_by ?? ctx.user.id);
    if (who) await createTask(ctx, { subject: 'Check the medication order against the prescriber’s order', lines: [['Medication order', String(r.number)]], member_id: String(r.member_id), assignee_id: who, due_date: agencyToday(ctx), priority: 'high', source: 'Medications', source_key: `${MED_ORDER}:${r.id}:check` });
  }
}

/** Medications this module is changing itself, so the change does not ask anyone to review the order it came from. */
export const ownChange = new Set<string>();
async function listed(ctx: Ctx, id: string, patch: Record<string, unknown>, why: string): Promise<void> { ownChange.add(id); try { await sysUpdate(ctx, 'medication', id, patch, why); } finally { ownChange.delete(id); } }

/** The order starts: the medication list says the same, and the order it replaces ends where this one begins. */
export async function activate(ctx: Ctx, r: RecordRow): Promise<void> {
  const unit = (await picklistOptions(ctx.agency.id, 'med_unit')).find((o) => o.value === r.dose_unit)?.label ?? ''; const old = r.replaces_id ? await getRecord(ctx, MED_ORDER, String(r.replaces_id), { system: true }) : null;
  const facts = { name: r.name, dose: [amountText(Number(r.dose_amount), unit), r.strength].filter(Boolean).join(', '), route: r.route, frequency: frequency({ ...planOf(r), prn_symptoms: r.prn_symptoms as string | null, prn_min_hours: r.prn_min_hours == null ? null : Number(r.prn_min_hours), prn_max_doses: r.prn_max_doses == null ? null : Number(r.prn_max_doses) }), as_needed: r.schedule === 'prn', indication: r.indication, prescriber: r.prescriber_name, status: 'active', stop_date: null, stop_reason: null, source: 'prescriber', last_verified_on: agencyToday(ctx), controlled: Boolean(r.controlled_schedule), ...(r.sensitive === true ? { sensitive: true } : {}) };
  let medicationId = (r.medication_id ?? old?.medication_id ?? null) as string | null;
  if (medicationId) await listed(ctx, medicationId, facts, `Medication order ${r.number}`);
  else medicationId = (await sysCreate(ctx, 'medication', { ...facts, member_id: r.member_id, start_date: dayIn(ctx.agency.timezone, new Date(iso(r.start_at))) })).id;
  await sysUpdate(ctx, MED_ORDER, r.id, { medication_id: medicationId });
  if (old && ['active', 'held'].includes(String(old.status))) await sysUpdate(ctx, MED_ORDER, old.id, { status: 'replaced', stopped_at: iso(r.start_at), stop_reason: `Replaced by ${r.number}`, replaced_by_id: r.id }, 'Order replaced');
}

const past = { max: 0 } as const;
/** What a signature or a second check is put on: the order in one line, for whom, and what the chart says against it. */
async function read(ctx: Ctx, r: RecordRow, then: string): Promise<string> {
  const [member] = await query<{ name: string }>(`select trim(concat_ws(' ', first_name, last_name)) as name from o_member where agency_id = $1 and id = $2`, [ctx.agency.id, r.member_id]);
  const [allergies, warnings] = [await allergyLine(ctx, String(r.member_id), String(r.name)), await allergyWarnings(ctx, String(r.member_id), String(r.name))];
  return [`${[r.name, r.strength].filter(Boolean).join(' ')}: ${String(r.directions ?? '')}`, `For: ${String(r.indication ?? '')}`, `Member: ${member?.name ?? ''}`, allergies.asked ? allergies.text : `${allergies.text}. Record them on the member’s health record.`, ...(allergies.by_hand ? [allergies.by_hand] : []), ...warnings.map((w) => `Warning: ${w.text}`), '', then].join('\n');
}
const canCheck = (ctx: Ctx, r: RecordRow) => r.entered_by !== ctx.user.id && (ctx.can('meds.give') || ctx.can('meds.manage'));
export const medSteps: MedStep[] = [
  {
    key: 'sign', label: 'Sign order', primary: true, open: (r, ctx) => r.status === 'unsigned' && r.prescriber_id === ctx.user.id && ctx.can('orders.sign'),
    intro: (r, ctx) => read(ctx, r, `Sign order puts your signature on it as the prescriber, ${ctx.user.name}.`),
    run: async (ctx, r, _v, s) => {
      // Staff give the medicine by this signature, so it asks what a prescription asks: a license with prescriptive authority, not any license.
      const unlicensed = await prescriberProblem(ctx, ctx.user.id); if (unlicensed) throw badRequest(unlicensed);
      const gate = await credentialGate(ctx.agency.id, ctx.user.id, 'sign'); if (!gate.allowed) throw badRequest(gate.message ?? 'Your license on file does not allow you to sign.');
      const past = await acknowledgeAllergies(ctx, r, 'sign');
      await closeTask(ctx, `${MED_ORDER}:${r.id}:sign`); const patch = { ...(past ? { acknowledged: past.acknowledged } : {}), signed_by: ctx.user.id, signed_at: now().toISOString(), status: s.second_check ? 'unchecked' : 'active' };
      if (s.second_check) await onWaiting(ctx, { ...r, ...patch } as RecordRow); else await activate(ctx, r);
      return { patch };
    },
  },
  {
    key: 'check', label: 'Confirm order', primary: true, open: (r, ctx) => r.status === 'unchecked' && canCheck(ctx, r),
    intro: (r, ctx) => read(ctx, r, 'Compare it with the prescriber’s order before you confirm.'),
    asks: () => [bool('matches', 'Member, medication, dose, route and times match the prescriber’s order', { required: true })],
    run: async (ctx, r) => { const past = await acknowledgeAllergies(ctx, r, 'check'); await activate(ctx, r); await closeTask(ctx, `${MED_ORDER}:${r.id}:check`); return { patch: { ...(past ? { acknowledged: past.acknowledged } : {}), checked_by: ctx.user.id, checked_at: now().toISOString(), status: 'active' } }; },
  },
  {
    key: 'hold', label: 'Hold', open: (r, ctx) => r.status === 'active' && works(ctx),
    asks: () => [{ ...datetime('from', 'Hold from', { required: true }), initial: now().toISOString() }, datetime('until', 'Until', { help: 'Leave empty to hold until resumed.' }), text('directed_by', 'Directed by', { required: true, maxLength: 160 }), area('reason', 'Reason', { required: true, maxLength: 500 })],
    run: async (ctx, r, v) => {
      if (v.until && String(v.until) <= String(v.from)) throw badRequest('Hold until must be after Hold from.');
      const holds: Hold[] = [...((r.holds as Hold[] | null) ?? []), { from: String(v.from), until: (v.until as string | null) ?? null, reason: String(v.reason) }];
      return { patch: { holds, ...(new Date(String(v.from)) <= now() ? { status: 'held' } : {}) }, note: `${v.reason}. Directed by ${v.directed_by}.` };
    },
  },
  {
    key: 'resume', label: 'Resume', primary: true, open: (r, ctx) => r.status === 'held' && works(ctx), asks: () => [{ ...datetime('at', 'Resume from', { required: true }), initial: now().toISOString() }, text('directed_by', 'Directed by', { required: true, maxLength: 160 })],
    run: async (_ctx, r, v) => {
      const holds = ((r.holds as Hold[] | null) ?? []).map((h) => (h.until && h.until <= String(v.at) ? h : { ...h, until: String(v.at) })); if (holds.some((h) => h.until && h.until < h.from)) throw badRequest('Resume from must be after the hold began.');
      return { patch: { holds, status: 'active' }, note: `Directed by ${v.directed_by}.` };
    },
  },
  {
    key: 'signed_copy', label: 'Record signed copy', open: (r, ctx) => r.origin === 'phone' && !r.signed_copy_on && !['cancelled'].includes(String(r.status)) && works(ctx), asks: (_r, ctx) => [{ ...date('on', 'Signed order received', { required: true, ...past }), initial: agencyToday(ctx) }],
    run: async (ctx, r, v) => { await closeTask(ctx, `${MED_ORDER}:${r.id}:signed_copy`); return { patch: { signed_copy_on: v.on } }; },
  },
  {
    key: 'authorization', label: 'Update authorization', open: (r, ctx) => r.med_class === 'psychotropic' && ['active', 'held', 'unchecked', 'unsigned'].includes(String(r.status)) && works(ctx),
    asks: (r) => [{ ...pick('authorization', 'Authorization for a minor', 'med_authorization', { required: true }), initial: r.authorization }, date('authorization_on', 'Authorization date', { required: true, ...past }), date('authorization_expires', 'Authorization expiration')],
    run: async (ctx, r, v) => { if (v.authorization !== 'emergency') { await closeTask(ctx, `${MED_ORDER}:${r.id}:authorization`); await closeTask(ctx, `${MED_ORDER}:${r.id}:authorization_ends`); } return { patch: v }; },
  },
  {
    key: 'stop', label: 'Stop order', danger: true, open: (r, ctx) => ['active', 'held'].includes(String(r.status)) && works(ctx),
    asks: () => [{ ...datetime('at', 'Last dose before', { required: true }), initial: now().toISOString() }, text('directed_by', 'Directed by', { required: true, maxLength: 160 }), area('reason', 'Reason', { required: true, maxLength: 500 }), { ...bool('list', 'Also stop it on the medication list'), initial: true }],
    run: async (ctx, r, v) => {
      if (String(v.at) < iso(r.start_at)) throw badRequest('This time is before the order started. Cancel only orders that never started.');
      if (v.list && r.medication_id) await listed(ctx, String(r.medication_id), { status: 'stopped', stop_date: dayIn(ctx.agency.timezone, new Date(String(v.at))), stop_reason: String(v.reason).slice(0, 200) }, `Medication order ${r.number}`);
      return { patch: { status: 'stopped', stopped_at: v.at, stop_reason: v.reason }, note: `${v.reason}. Directed by ${v.directed_by}.` };
    },
  },
  {
    key: 'cancel', label: 'Cancel order', danger: true, open: (r, ctx) => ['unsigned', 'unchecked'].includes(String(r.status)) && works(ctx), asks: () => [area('reason', 'Reason', { required: true, maxLength: 500 })],
    run: async (ctx, r, v) => { for (const k of ['sign', 'check', 'signed_copy', 'authorization']) await closeTask(ctx, `${MED_ORDER}:${r.id}:${k}`); return { patch: { status: 'cancelled', stopped_at: now().toISOString(), stop_reason: v.reason }, note: String(v.reason) }; },
  },
];
export const runMedStep = async (ctx: Ctx, id: string, key: string, raw: Record<string, unknown>, s: MedSettings) => takeStep(ctx, MED_ORDER, medSteps, id, key, raw, s);
