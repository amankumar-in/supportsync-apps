// The one check of a medication against the member's chart, asked wherever a medication is entered, ordered, prescribed, signed, checked
// or given: an allergy to it or its family, and the same medication a second time. A person goes on only with a reason, which is kept.
// Precedent: the drug-allergy and duplicate-therapy alerts of Epic and PointClickCare (warn at order, at verification and at administration,
// with a required override reason).
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { HttpError } from '../../lib/errors.js';
import { getRecord, onRecordEvent, registerSaveCheck } from '../../platform/engine.js';
import { createTask } from '../clinical/common.js';
import { continueMatch, RESTRICTED_MATCH, sameOnChart, type Same } from './chart-check.js';
import { meetsAllergy, knownDrug } from './drug-families.js';
import { chartWarnings, type Warning } from './rules.js';
import { medManager } from './settings.js';

export interface Allergy { allergen: string; reaction: string | null }
export const activeAllergies = (agencyId: string, memberId: string) => query<Allergy>(
  `select allergen, reaction from o_allergy where agency_id = $1 and member_id = $2 and deleted_at is null and status = 'active' and no_known_allergies is not true order by allergen`, [agencyId, memberId]);

/** What stands beside a member's name wherever a medication is written or given. */
export interface AllergyLine { text: string; some: boolean; /** Neither an allergy nor "no known allergies" is on the chart. */ asked: boolean; /** What the drug families cannot compare, in one quiet sentence. */ by_hand: string | null }
export async function allergyLine(ctx: Ctx, memberId: string, medication?: string): Promise<AllergyLine> {
  const rows = await query<{ allergen: string; reaction: string | null; type: string | null; none: boolean | null }>(`select allergen, reaction, type, no_known_allergies as none from o_allergy where agency_id = $1 and member_id = $2 and deleted_at is null and status = 'active' order by allergen`, [ctx.agency.id, memberId]);
  const real = rows.filter((a) => !a.none);
  return { ...allergyWords(real, rows.length > 0), by_hand: byHand(real, medication) };
}
const allergyWords = (real: Array<{ allergen: string; reaction: string | null }>, any: boolean) => ({ some: real.length > 0, asked: any, text: real.length ? `Allergies: ${real.map((a) => (a.reaction ? `${a.allergen} (${a.reaction})` : a.allergen)).join(', ')}` : any ? 'No known allergies' : 'Allergies have not been asked yet' });
/** Food, latex and the like are no drug allergy. Of the rest, silence means "no warning" only for what the families know. */
export function byHand(allergies: Array<{ allergen: string; type?: string | null; no_known_allergies?: boolean | null }>, medication?: string | string[]): string | null {
  const drugs = allergies.filter((a) => !a.no_known_allergies && !['food', 'environmental', 'latex'].includes(String(a.type ?? '').toLowerCase()));
  const unknown = [...drugs.filter((a) => !knownDrug(a.allergen)).map((a) => a.allergen), ...(drugs.length ? [medication ?? []].flat().filter((m) => !knownDrug(m)) : [])];
  return unknown.length ? `${[...new Set(unknown)].join(', ')}: compare by hand` : null;
}

/** The allergies on the chart that this medication meets. The caller has opened the member already. */
export const allergyWarnings = async (ctx: Ctx, memberId: string, name: string): Promise<Warning[]> => chartWarnings(name, await activeAllergies(ctx.agency.id, memberId), []);

/** Everything the chart says against a medication that is about to be written: allergies, and the same medication elsewhere on the chart. */
export async function medicationWarnings(ctx: Ctx, memberId: string, name: string, same: Same): Promise<Warning[]> {
  const allergies = await allergyWarnings(ctx, memberId, name);
  const found = await sameOnChart(ctx, memberId, name, same);
  return [...allergies,
    ...found.shown.map((t) => ({ kind: 'duplicate' as const, text: t.number ? `Already ordered: ${t.name}, ${t.number}` : `Already on the medication list: ${t.name}`, ...(t.sensitive ? { restricted: true as const } : {}) })),
    ...(found.restricted ? [{ kind: 'restricted' as const, text: RESTRICTED_MATCH, match_id: found.match_id!, restricted: true as const }] : [])];
}

/** The reason to keep for going on, or nothing when there is nothing to warn about. Without one the save is refused and the screen asks. */
export function goOn(ctx: Ctx, warnings: Array<{ text: string; match_id?: string }>, typed?: string | null): string | null {
  if (!warnings.length) return null;
  const reason = typed?.trim() || ctx.goAhead;
  if (reason) return reason;
  throw Object.assign(new HttpError(409, 'medication_warning', `${warnings.map((w) => w.text).join('. ')}. Enter a reason for continuing.`), { details: { warnings: warnings.map((w) => ({ text: w.text, match_id: w.match_id ?? null })) } });
}

/** Before a step that adds several medications at once: asked about all of them before the first one is written. */
export async function assertMedicationsAccepted(ctx: Ctx, memberId: string, names: string[]): Promise<void> {
  const all: Warning[] = [];
  for (const name of names) if (name.trim()) all.push(...(await medicationWarnings(ctx, memberId, name, {})).map((w) => ({ ...w, text: names.length > 1 ? `${name.trim()}: ${w.text}` : w.text })));
  goOn(ctx, all);
}

export interface Acknowledged { step: string; by: string; by_name: string; at: string; reason: string; warnings: string[] }
/**
 * For a step on an order that is already written (signature, second check, dose): each person says once why they go on past an allergy,
 * and again when the chart says something new. Returns what to add to the order, or nothing.
 */
export async function acknowledgeAllergies(ctx: Ctx, order: Record<string, unknown>, step: string): Promise<{ reason: string; warnings: string[]; acknowledged: Acknowledged[] } | null> {
  const warnings = await allergyWarnings(ctx, String(order.member_id), String(order.name)); if (!warnings.length) return null;
  const before = (order.acknowledged as Acknowledged[] | null) ?? [];
  const known = new Set([...before.filter((a) => a.by === ctx.user.id).flatMap((a) => a.warnings), ...(order.entered_by === ctx.user.id && order.override_reason ? ((order.warnings as Array<{ text: string }> | null) ?? []).map((w) => w.text) : [])]);
  if (warnings.every((w) => known.has(w.text))) return null;
  const reason = goOn(ctx, warnings)!; const texts = warnings.map((w) => w.text);
  return { reason, warnings: texts, acknowledged: [...before, { step, by: ctx.user.id, by_name: ctx.user.name, at: now().toISOString(), reason, warnings: texts }] };
}

const LISTED = ['active', 'on_hold'];
export function installMedicationSafety(): void {
  // A line of the medication list that a person writes: a new one, a new name, or one taken up again.
  registerSaveCheck('medication', async (ctx, input, id) => {
    const existing = id ? await getRecord(ctx, 'medication', id) : null;
    const memberId = String(input.member_id ?? existing?.member_id ?? ''); const name = String(input.name ?? existing?.name ?? '').trim(); const status = String(input.status ?? existing?.status ?? 'active');
    if (!memberId || !name || !LISTED.includes(status)) return undefined;
    const renamed = Boolean(existing) && name.toLowerCase() !== String(existing!.name).trim().toLowerCase();
    if (existing && !renamed && LISTED.includes(String(existing.status))) return undefined;
    await getRecord(ctx, 'member', memberId); // Nothing is said about the chart of a member this person may not open.
    const warnings = await medicationWarnings(ctx, memberId, name, { medication_id: id });
    const reason = goOn(ctx, warnings);
    const hidden = warnings.some((w) => w.kind === 'restricted'); const shown = warnings.filter((w) => !w.restricted);
    return {
      values: { warnings: shown.length ? shown : null, override_reason: shown.length ? reason : null, override_by: shown.length ? ctx.user.name : null },
      after: hidden ? (saved) => continueMatch(ctx, memberId, name, { object: 'medication', id: saved.id }, reason!) : undefined,
    };
  });
  // An allergy recorded after the medication: nothing is refused (the allergy is a fact), and somebody is asked to look.
  onRecordEvent(async ({ type, object, record: a, ctx, changes }) => {
    if (object !== 'allergy' || type === 'deleted' || a.status !== 'active' || a.no_known_allergies || !a.member_id) return;
    if (type === 'updated' && !changes.allergen && !changes.status) return;
    const rows = await query<{ name: string; prescriber_id: string | null }>(
      `select name, null as prescriber_id from o_medication where agency_id = $1 and member_id = $2 and deleted_at is null and status in ('active','on_hold')
       union all select name, prescriber_id from o_med_order where agency_id = $1 and member_id = $2 and deleted_at is null and status in ('unsigned','unchecked','active','held')
       union all select name, prescriber_id from o_prescription where agency_id = $1 and member_id = $2 and deleted_at is null and status in ('draft','pending','signed','error')`, [ctx.agency.id, a.member_id]);
    const met = rows.filter((r) => meetsAllergy(r.name, String(a.allergen)));
    if (!met.length) return;
    const names = [...new Set(met.map((r) => r.name))];
    const [member] = await query<{ name: string }>(`select trim(concat_ws(' ', first_name, last_name)) as name from o_member where agency_id = $1 and id = $2`, [ctx.agency.id, a.member_id]);
    const assignee = met.find((r) => r.prescriber_id)?.prescriber_id ?? (await medManager(ctx.agency.id)) ?? ctx.user.id;
    await createTask(ctx, {
      subject: `Check the medications of ${member?.name ?? 'a member'} against a new allergy`, member_id: String(a.member_id), assignee_id: assignee, priority: 'high', source: 'Medications', source_key: `allergy:${a.id}:medications`,
      lines: [['Allergy', String(a.allergen)], ['Medications it concerns', names.join(', ')], { open: 'Open health record', to: `/o/member/${String(a.member_id)}?tab=chart-health` }],
    });
  });
}
