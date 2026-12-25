// Working through charges: what a member's charge starts with, the diagnosis codes on file and where each comes from, steps on many
// charges at once, services that share time, and the lists that show what is missing or was left out. Precedent: the charge review,
// missing charge and claim hold worklists of ambulatory billing systems.
import { assertOurs } from '../../platform/ours.js';
import { holdersOf } from '../../platform/by-role.js';
import { titleFor } from '../scheduling/access.js';
import { programName, programNameSql } from '../../platform/program-name.js';
import { z } from 'zod';
import type { Ctx } from '../../lib/context.js';
import { ifMissing, badRequest, forbidden, HttpError } from '../../lib/errors.js';
import { now } from '../../lib/clock.js';
import { addDays } from '../../lib/agency-date.js';
import { count, usDays } from '../../lib/words.js';
import { query, rehearse } from '../../db/client.js';
import { openTags } from '../../db/scope.js';
import { tagsSql } from '../../platform/sensitive.js';
import { registerDdl } from '../../platform/ddl.js';
import { defineAction, fieldError, mine } from './access.js';
import { agencyPicklists, getRecord } from '../../platform/engine.js';
import { createTask } from '../clinical/common.js';
import { calendarDaysBetween } from '../workflow/calendar.js';
import { notify } from '../workflow/store.js';
import { classesWithoutCharge } from './claim-county.js';
import { acceptCheck, correctLine } from './claims.js';
import { primeCodeSets, codeMeaning } from './code-sets.js';
import { loadCodes, overrideCheck, previewCharge, recheckLine, resolveCoverage, restoreBillable, setNonBillable, supervisorOfRecord } from './lines.js';
import { billingSettings, find, get, logBilling, rows, today, update, type Row } from './store.js';

registerDdl(
  // Charges held before the day was kept: the day their first open fix was found, else the day they were made.
  `update o_service_line l set held_at = coalesce((select min(f.created_at) from billing_fix f where f.line_id = l.id), l.created_at) where l.status = 'held' and l.held_at is null`,
  `create table if not exists billing_staff_review (agency_id uuid not null references agency(id) on delete cascade, user_id text not null, month text not null, reviewed_by text not null, by_name text not null, reviewed_at timestamptz not null, note text, primary key (agency_id, user_id, month))`,
);

const OPEN = ['ready', 'held', 'encounter_only'];
const day = z.iso.date('Enter a date.'); const chargeId = z.uuid('Charge is required.'); const chargeIds = z.array(z.uuid()).min(1, 'Choose at least one charge.').max(500).describe('The charges.');
const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Enter a month.');
const why = z.string().trim().min(3, 'Give a reason.').max(300);
const isOpen = (l: Row) => OPEN.includes(String(l.status)) && !l.claim_id;

// ---------- Entering a charge ----------

export interface DiagnosisChoice { code: string; description: string; source: string; from_plan: boolean; to: string | null; social: boolean }
/** Diagnosis codes on file for a member on a date, each with the record it was documented in. Nothing is chosen for the person. */
export async function diagnosisChoices(ctx: Ctx, memberId: string, date: string): Promise<DiagnosisChoice[]> {
  const seeAll = ctx.can('phi.sensitive'); const out = new Map<string, DiagnosisChoice>(); const names = new Map<string, string>();
  const add = (code: unknown, description: string, source: string, fromPlan: boolean, to: string | null) => { const c = String(code ?? '').trim().toUpperCase(); if (c && !out.has(c)) out.set(c, { code: c, description, source, from_plan: fromPlan, to, social: /^Z(5[5-9]|6[0-5])/.test(c) }); };
  const auths = await rows(ctx, 'authorization', `t.member_id = $2 and t.diagnosis_code is not null and t.status in ('approved', 'partial') and (t.start_date is null or t.start_date <= $3) and (t.end_date is null or t.end_date >= $3)`, [memberId, date], 'order by t.start_date desc nulls last');
  const problems = await rows(ctx, 'diagnosis', `t.member_id = $2 and t.code is not null and coalesce(t.status, 'active') <> 'entered_in_error' and (t.resolved_date is null or t.resolved_date >= $3) and ($4::boolean or t.sensitive is not true) and ${tagsSql('t')}`, [memberId, date, seeAll], 'order by t.is_primary desc nulls last, t.rank asc nulls last, t.created_at');
  const codes = [...new Set([...auths.map((a) => a.diagnosis_code), ...problems.map((p) => p.code)].map((c) => String(c).toUpperCase()))];
  for (const r of await query<{ code: string; description: string }>(`select code, description from ref_icd10_all where code = any($1::text[])`, [codes])) names.set(r.code, r.description);
  // The plan's own words come first in the source, so a code the plan gave is never shown as something staff found.
  for (const a of auths) add(a.diagnosis_code, names.get(String(a.diagnosis_code).toUpperCase()) ?? '', `Authorization ${a.plan_reference ?? a.number}`, true, `/o/authorization/${a.id}`);
  const SOURCES: Record<string, string> = Object.fromEntries(((await agencyPicklists(ctx.agency.id)).find((p) => p.key === 'med_source')?.options ?? []).map((o) => [o.value, o.label]));
  for (const p of problems) add(p.code, names.get(String(p.code).toUpperCase()) ?? String(p.description), `Problem list${p.source ? `, ${(SOURCES[p.source] ?? String(p.source)).toLowerCase()}` : ''}`, p.source === 'plan', null);
  return [...out.values()];
}

defineAction({
  name: 'get_charge_defaults', title: 'Get charge defaults', effect: 'read', permission: ['service_line.create'], description: 'For a member and date of service: the open case, program, site, place of service, staff, referring and supervising provider, coverages in order, authorizations that cover the date and the diagnosis codes on file with their source.',
  input: z.object({ member_id: z.uuid('Member is required.').describe('The member.'), date: day.describe('Date of service.') }),
  run: async (ctx, i) => {
    const person = await getRecord(ctx, 'member', i.member_id);
    const episodes = await rows(ctx, 'episode', `t.member_id = $2 and coalesce(t.stage, '') not in ('declined') and (t.enrolled_on is null or t.enrolled_on <= $3) and (t.closed_on is null or t.closed_on >= $3) and ${tagsSql('t')}`, [i.member_id, i.date], 'order by t.created_at desc'); const episode = episodes.length === 1 ? episodes[0]! : null;
    const coverages = await query<Row>(`select c.id, c.payer_id, p.name as payer, c.rank, c.member_number_text as member_number from o_coverage c left join o_payer p on p.id = c.payer_id where c.agency_id = $1 and c.member_id = $2 and c.deleted_at is null and coalesce(c.status, 'active') = 'active' and c.effective_date <= $3 and (c.end_date is null or c.end_date >= $3) order by coalesce(c.rank, 1), c.effective_date desc limit 3`, [ctx.agency.id, i.member_id, i.date]);
    const first = episode?.payer_id ? await resolveCoverage(ctx, i.member_id, i.date, String(episode.payer_id)) : null;
    const site = await find(ctx, 'site', episode?.site_id); const staff = (episode?.care_manager_id as string) ?? null;
    const [referral] = await query<Row>(`select r.source_contact_id as id, concat_ws(' ', c.first_name, c.last_name) as name from o_referral r join o_contact c on c.id = r.source_contact_id where r.agency_id = $1 and r.member_id = $2 and r.deleted_at is null and c.npi is not null and coalesce(r.direction, 'in') = 'in' order by r.received_at desc limit 1`, [ctx.agency.id, i.member_id]);
    const authorizations = await query<Row>(`select a.id, coalesce(a.plan_reference, a.number) as number, a.payer_id, p.name as payer, a.start_date::text as start_date, a.end_date::text as end_date, a.service_code, a.units_authorized::float as units_authorized, a.units_used::float as units_used from o_authorization a left join o_payer p on p.id = a.payer_id
      where a.agency_id = $1 and a.member_id = $2 and a.deleted_at is null and a.status in ('approved', 'partial') and (a.start_date is null or a.start_date <= $3) and (a.end_date is null or a.end_date >= $3) order by a.end_date nulls last`, [ctx.agency.id, i.member_id, i.date]);
    return {
      member_pays: Boolean(person.self_pay) && (await import('./member-billing.js')).memberBillingSettings(ctx).on,
      episode_id: episode?.id ?? null, program_id: episode?.program_id ?? null, payer_id: first?.payer_id ?? coverages[0]?.payer_id ?? null, site_id: site?.id ?? null, place_of_service: site?.place_of_service ?? null, rendering_user_id: staff,
      supervising_user_id: await supervisorOfRecord(ctx.agency.id, staff, i.date), referring_provider: referral ?? null, coverages, authorizations, diagnoses: await diagnosisChoices(ctx, i.member_id, i.date), more_cases: episodes.length > 1,
      names: { episode: episode ? String(episode.number ?? '') : null, program: await programName(ctx.agency.id, episode?.program_id as string | null, i.member_id), site: site?.name ?? null },
    };
  },
});
defineAction({
  name: 'preview_charge', title: 'Preview a charge', effect: 'read', permission: ['service_line.create'], description: 'What a charge would come to before it is saved: the units and total that saving it would give, and charges it repeats.',
  input: z.object({ member_id: z.uuid('Member is required.').describe('The member.'), service_date: day.describe('Date of service.'), service_code: z.string().trim().min(4).max(5).describe('Procedure or revenue code.'), modifiers: z.array(z.string().trim().length(2)).max(4).default([]).describe('Modifiers.'), units: z.number().min(0).nullish().describe('Units, when entered.'), minutes: z.number().min(0).max(1440).nullish().describe('Minutes, when entered.'), payer_id: z.uuid().nullish().describe('Payer.'), program_id: z.uuid().nullish().describe('Program.'), rendering_user_id: z.string().nullish().describe('Staff.'), coverage_id: z.uuid().nullish().describe('Coverage.'), authorization_id: z.uuid().nullish().describe('Authorization.'), episode_id: z.uuid().nullish().describe('Case.'), site_id: z.uuid().nullish().describe('Site.'), place_of_service: z.string().max(2).nullish().describe('Place of service.'), diagnoses: z.array(z.string().max(8)).max(4).optional().describe('Diagnosis codes.'), telehealth: z.boolean().optional().describe('Telehealth.'), is_outreach: z.boolean().optional().describe('Outreach attempt.'), service_to: day.nullish().describe('Last date, for several days.') }),
  run: async (ctx, i) => previewCharge(ctx, i),
});
defineAction({
  name: 'preview_correction', title: 'Preview a charge correction', effect: 'read', permission: ['service_line.edit'], description: 'The units and amount a charge would have after a correction, before it is saved.',
  input: z.object({ charge_id: chargeId.describe('The charge.'), service_date: day.optional().describe('Date of service.'), service_code: z.string().trim().max(5).nullish().describe('Procedure code.'), revenue_code: z.string().trim().max(4).nullish().describe('Revenue code.'), modifier_1: z.string().max(2).nullish().describe('First modifier.'), modifier_2: z.string().max(2).nullish().describe('Second modifier.'), modifier_3: z.string().max(2).nullish().describe('Third modifier.'), modifier_4: z.string().max(2).nullish().describe('Fourth modifier.'), units: z.number().min(0).optional().describe('Units, when changed.'), minutes: z.number().min(0).max(1440).nullish().describe('Minutes.'), charge: z.number().min(0).optional().describe('Amount, when changed.') }),
  run: async (ctx, i) => {
    const { charge_id: id, ...patch } = i;
    // The correction is made as it will be and taken back, so that what is shown is what saving gives.
    const saved = await rehearse(() => correctLine(ctx, id, patch, 'Preview')).catch((e: unknown) => { if (e instanceof HttpError) return null; throw e; });
    const differs = (((saved?.check_results as Row | null)?.findings ?? []) as Row[]).find((f) => f.code === 'units_changed')?.message as string | undefined;
    return { units: saved ? Number(saved.units) : null, charge: saved?.charge === null || saved?.charge === undefined ? null : Number(saved.charge), differs: differs ?? null };
  },
});
defineAction({
  name: 'get_charge_diagnoses', title: 'Get diagnosis codes for a charge', effect: 'read', permission: ['service_line.view'], description: 'The diagnosis codes on file for the member on the date of a charge, each with its source, for example the plan’s authorization or the problem list.', input: z.object({ charge_id: chargeId.describe('The charge.') }),
  run: async (ctx, i) => { const line = await getRecord(ctx, 'service_line', i.charge_id); return { diagnoses: await diagnosisChoices(ctx, String(line.member_id), String(line.service_date)) }; },
});

// ---------- Many charges at once ----------

export interface BulkResult { done: number; ready: number; skipped: Array<{ id: string; number: string; reason: string }> }
/** Runs one step on each charge. What cannot be done says why and does not stop the others. */
async function each(ctx: Ctx, ids: string[], step: (line: Row) => Promise<Row | void>): Promise<BulkResult> {
  const out: BulkResult = { done: 0, ready: 0, skipped: [] };
  for (const id of new Set(ids)) {
    const line = await getRecord(ctx, 'service_line', id).catch(ifMissing(null)); if (!line) { out.skipped.push({ id, number: '', reason: 'This charge does not exist, or you may not see it.' }); continue; }
    try { const saved = await step(await get(ctx, 'service_line', id)); out.done++; if (saved && ['ready', 'encounter_only'].includes(String(saved.status))) out.ready++; } catch (e) { if (!(e instanceof HttpError)) throw e; out.skipped.push({ id, number: String(line.number), reason: e.message }); }
  }
  return out;
}
const mustBeOpen = (l: Row) => { if (!isOpen(l)) throw badRequest('This charge isn\'t ready to bill.'); };

defineAction({
  name: 'approve_charges', title: 'Approve charges', effect: 'final', permission: ['billing.submit'], description: 'Records that a person looked at these ready charges and they may go on claims. A later change to the code, units or price takes the approval away.', input: z.object({ charge_ids: chargeIds }),
  run: async (ctx, i) => each(ctx, i.charge_ids, async (l) => { mustBeOpen(l); if (l.status === 'held') throw badRequest('This charge is on hold.'); if (l.approved_at) throw badRequest('This charge is already approved.'); return update(ctx, 'service_line', l.id, { approved_at: now().toISOString(), approved_by: ctx.user.id }, 'Approved for claims'); }),
});
defineAction({
  name: 'withdraw_charge_approval', title: 'Unapprove charges', effect: 'final', permission: ['billing.submit'], description: 'Puts approved charges that are not on a claim back to review.', input: z.object({ charge_ids: chargeIds }),
  run: async (ctx, i) => each(ctx, i.charge_ids, async (l) => { mustBeOpen(l); if (!l.approved_at) throw badRequest('This charge is not approved.'); return update(ctx, 'service_line', l.id, { approved_at: null, approved_by: null }, 'Approval taken back'); }),
});
defineAction({
  name: 'hold_charges', title: 'Put charges on hold', effect: 'final', permission: ['service_line.edit'], description: 'Keeps the chosen charges off claims until a person releases them.',
  input: z.object({ charge_ids: chargeIds, reason: z.string().min(1, 'Reason is required.').describe('A value of the Hold reason list.'), note: z.string().trim().max(200).nullish().describe('What they are waiting for.') }),
  run: async (ctx, i) => {
    const option = (await agencyPicklists(ctx.agency.id)).find((p) => p.key === 'hold_reason')?.options.find((o) => o.value === i.reason && o.active !== false); if (!option) throw fieldError('reason', 'Choose a hold reason from the list.');
    const hold = { reason: i.reason, label: option.label, note: i.note || null, by: ctx.user.id, by_name: ctx.user.name, at: now().toISOString() };
    return each(ctx, i.charge_ids, async (l) => { mustBeOpen(l); await update(ctx, 'service_line', l.id, { manual_hold: hold }, `Put on hold: ${option.label}${i.note ? `. ${i.note}` : ''}`); return recheckLine(ctx, String(l.id)); });
  },
});
defineAction({
  name: 'release_charges', title: 'Release charges from hold', effect: 'final', permission: ['service_line.edit'], description: 'Ends holds that people put on the chosen charges. Each is checked again and stays held if a check still fails.', input: z.object({ charge_ids: chargeIds, reason: why.describe('Why they are released.') }),
  run: async (ctx, i) => each(ctx, i.charge_ids, async (l) => { if (!l.manual_hold) throw badRequest('This hold comes from a billing check, not a person.'); await update(ctx, 'service_line', l.id, { manual_hold: null }, `Released from hold: ${i.reason}`); return recheckLine(ctx, String(l.id)); }),
});
defineAction({
  name: 'accept_charge_checks', title: 'Accept a check on many charges', effect: 'final', permission: ['billing.submit'], description: 'Accepts one failed check, such as a possible duplicate, on the chosen charges with one reason. Only checks a person may accept.', input: z.object({ charge_ids: chargeIds, code: z.string().min(1).max(60).describe('The check.'), reason: why.describe('Why it is accepted.') , basis: z.string().max(500).optional().describe('For a charge without an authorization: the plan rule or plan answer that allows it.') }),
  run: async (ctx, i) => each(ctx, i.charge_ids, async (l) => { const f = ((l.check_results as Row | null)?.findings ?? []) as Row[]; if (!f.some((x) => x.code === i.code && x.level === 'hold')) throw badRequest('This check isn\'t holding this charge.'); return acceptCheck(ctx, String(l.id), i.code, i.reason, i.basis); }),
});
defineAction({
  name: 'mark_charges_not_billable', title: 'Mark charges not billable', effect: 'final', permission: ['service_line.edit'], description: 'Takes the chosen charges out of billing with a reason. The service stays in the member’s record.', input: z.object({ charge_ids: chargeIds, reason: why.describe('Why no claim is made.') }),
  run: async (ctx, i) => each(ctx, i.charge_ids, (l) => setNonBillable(ctx, String(l.id), i.reason)),
});
defineAction({
  name: 'restore_charges', title: 'Put charges back in billing', effect: 'final', permission: ['service_line.edit'], description: 'Makes charges marked not billable billable again and checks them.', input: z.object({ charge_ids: chargeIds }), run: async (ctx, i) => each(ctx, i.charge_ids, (l) => restoreBillable(ctx, String(l.id))),
});
defineAction({
  name: 'correct_charges', title: 'Correct many charges', effect: 'final', permission: ['service_line.edit'], description: 'Sets the same place of service, first diagnosis, modifiers or supervising provider on the chosen charges, with one reason.',
  input: z.object({ charge_ids: chargeIds, reason: why.describe('Why they are corrected.'), place_of_service: z.string().length(2, 'Choose a place of service.').optional().describe('Place of service.'), diagnosis_1: z.string().trim().min(3, 'Enter a diagnosis code.').max(8).optional().describe('First diagnosis code.'), modifiers: z.array(z.string().trim().regex(/^[A-Za-z0-9]{2}$/, 'A modifier has 2 characters.')).max(4).optional().describe('All modifiers, in order; an empty list removes them.'), supervising_user_id: z.string().max(64).optional().describe('Supervising provider.') }),
  run: async (ctx, i) => {
    const { charge_ids: ids, reason, modifiers, ...rest } = i; const patch: Row = { ...rest, ...(modifiers ? Object.fromEntries([0, 1, 2, 3].map((k) => [`modifier_${k + 1}`, modifiers[k]?.toUpperCase() ?? null])) : {}) };
    if (!Object.keys(patch).length) throw badRequest('Choose what to change.'); if (patch.diagnosis_1) patch.diagnosis_1 = String(patch.diagnosis_1).toUpperCase();
    return each(ctx, ids, async (l) => { mustBeOpen(l); return correctLine(ctx, String(l.id), patch, reason); });
  },
});

// ---------- Services that share time ----------

defineAction({
  name: 'resolve_overlap', title: 'Review overlapping services', effect: 'final', permission: ['service_line.view'], description: 'Records the outcome of a review of services for one member at the same time: all are valid, one is not billable, or a time must be corrected.',
  input: z.object({ charge_id: chargeId.describe('One of the charges.'), outcome: z.enum(['all_valid', 'not_billable', 'correct_time']).describe('What was found.'), other_id: z.uuid().nullish().describe('The charge that is not billable, or whose time is wrong. Leave out for charge_id itself.'), reason: why.describe('What the review found.') }),
  run: async (ctx, i) => {
    if (!ctx.can('billing.submit') && !ctx.can('notes.cosign')) throw forbidden('A supervisor or biller must review overlapping services.');
    const line = await get(ctx, 'service_line', i.charge_id); mustBeOpen(line); const group = [line, ...(await overlapping(ctx, line))]; const target = i.other_id ? group.find((l) => l.id === i.other_id) : line; if (!target) throw fieldError('other_id', 'Choose one of the overlapping services.');
    if (i.outcome === 'all_valid') { for (const l of group.filter(isOpen)) await overrideCheck(ctx, String(l.id), 'possible_overlap', i.reason); }
    else if (i.outcome === 'not_billable') { mustBeOpen(target); await setNonBillable(ctx, String(target.id), i.reason); }
    else {
      const note = await find(ctx, 'note', target.note_id); if (!note) throw badRequest('This charge has no note. Correct its times on the charge.');
      await createTask(ctx, { subject: 'Correct the time on the note', lines: [['Note', String(note.number)], i.reason], assignee_id: (note.author_id as string) ?? null, member_id: String(target.member_id), due_date: addDays(today(ctx), 2), type: 'to_do', source: 'Billing', source_key: `service_line:${target.id}:time` });
    }
    await logBilling(ctx, `Overlapping services reviewed: ${group.map((l) => l.number).join(', ')}. ${i.outcome === 'all_valid' ? 'All valid' : i.outcome === 'not_billable' ? `${target.number} is not billable` : `Time of ${target.number} to correct`}. ${i.reason}`, 'service_line', String(line.id));
    for (const l of group) if (l.id !== target.id || i.outcome !== 'not_billable') await recheckLine(ctx, String(l.id));
    return { charge: await get(ctx, 'service_line', i.charge_id) };
  },
});
/** The member's other services that day whose time this one shares. */
async function overlapping(ctx: Ctx, line: Row): Promise<Row[]> {
  if (!line.start_time || !line.end_time) return [];
  return rows(ctx, 'service_line', `t.member_id = $2 and t.service_date = $3 and t.id <> $4 and t.status <> 'non_billable' and t.start_time < $6::time and t.end_time > $5::time`, [line.member_id, line.service_date, line.id, line.start_time, line.end_time], 'order by t.start_time');
}
defineAction({
  name: 'get_same_day_services', title: 'Get a member’s other services of the day', effect: 'read', permission: ['service_line.view'], description: 'The other charges of the member on the date of a charge, with times, staff and program, to compare a possible duplicate or overlap.', input: z.object({ charge_id: chargeId.describe('The charge.') }),
  run: async (ctx, i) => {
    const line = await getRecord(ctx, 'service_line', i.charge_id);
    const params: unknown[] = [ctx.agency.id, line.member_id, line.service_date]; const open = mine(ctx, 'service_line', 't.id', params);
    const services = await query<Row>(`select t.id, t.number, t.start_time::text as start_time, t.end_time::text as end_time, t.service_code, array_remove(array[t.modifier_1, t.modifier_2, t.modifier_3, t.modifier_4], null) as modifiers, t.units::float as units, t.status, u.name as staff, ${programNameSql('p', 't.member_id')} as program, c.number as claim
      from o_service_line t left join "user" u on u.id = t.rendering_user_id left join o_program p on p.id = t.program_id left join o_claim c on c.id = t.claim_id where t.agency_id = $1 and t.deleted_at is null and t.voided_at is null and t.member_id = $2 and t.service_date = $3 and ${open} order by t.start_time nulls last, t.created_at`, params);
    return { services };
  },
});

// ---------- What is missing ----------

defineAction({
  name: 'get_missing_charges', title: 'Get missing charges', effect: 'read', permission: ['service_line.view'], description: 'Kept appointments without a charge, signed notes without a charge, classes on a county invoice without a charge, and charges that are ready but went on no claim within the agency’s target days.',
  input: z.object({ from: day.nullish().describe('First date; 90 days back when left out.'), to: day.nullish().describe('Last date; today when left out.') }),
  run: async (ctx, i) => {
    const to = i.to ?? today(ctx); const from = i.from ?? addDays(to, -90); if (from > to) throw fieldError('from', 'The first date is after the last.'); const target = billingSettings(ctx).claimTargetDays;
    const forVisits: unknown[] = [ctx.agency.id, from, to]; const openVisits = mine(ctx, 'member', 'e.member_id', forVisits); const forNotes: unknown[] = [ctx.agency.id, from, to]; const openNotes = mine(ctx, 'note', 'n.id', forNotes); const forLate: unknown[] = [ctx.agency.id, from, to, today(ctx), target]; const openLate = mine(ctx, 'service_line', 't.id', forLate);
    // Billing is told that a service has no charge, whatever its note holds. The list says nothing of what the note is about.
    const visits = await openTags('billing', () => query<Row>(`select e.id, agency_day(e.agency_id, e.start_at)::text as date, e.member_id, concat_ws(', ', m.last_name, m.first_name) as member, u.name as staff, e.title, e.kind, e.sensitive_tags, n.id as note_id, n.number as note, n.status as note_status, n.billable
        from o_calendar_event e join o_member m on m.id = e.member_id left join "user" u on u.id = e.staff_id left join o_note n on n.id = e.note_id and n.deleted_at is null
       where e.agency_id = $1 and e.deleted_at is null and e.kind = 'appointment' and e.status = 'completed' and coalesce(e.billable, true) and agency_day(e.agency_id, e.start_at) between $2::date and $3::date and (n.id is null or n.status not in ('signed', 'amended'))
         and not exists (select 1 from o_service_line l where l.agency_id = e.agency_id and l.deleted_at is null and (l.calendar_event_id = e.id or (n.id is not null and l.note_id = n.id))) and ${openVisits} order by e.start_at limit 500`, forVisits));
    const notes = await openTags('billing', () => query<Row>(`select n.id, n.number, n.service_date::text as date, n.member_id, concat_ws(', ', m.last_name, m.first_name) as member, u.name as staff from o_note n join o_member m on m.id = n.member_id left join "user" u on u.id = n.author_id
       where n.agency_id = $1 and n.deleted_at is null and n.status in ('signed', 'amended') and coalesce(n.billable, false) and n.superseded_by_id is null and n.error_at is null and coalesce(n.encounter_status, 'completed') = 'completed' and n.service_date between $2::date and $3::date
         and not exists (select 1 from o_service_line l where l.note_id = n.id and l.deleted_at is null) and n.service_line_id is null and ${openNotes} order by n.service_date limit 500`, forNotes));
    const late = await query<Row>(`select t.id, t.number, t.service_date::text as date, t.member_id, concat_ws(', ', m.last_name, m.first_name) as member, p.name as payer, t.charge::float as charge, ($4::date - t.service_date)::int as days from o_service_line t join o_member m on m.id = t.member_id left join o_payer p on p.id = t.payer_id
       where t.agency_id = $1 and t.deleted_at is null and t.claim_id is null and t.status in ('ready', 'encounter_only') and t.service_date between $2::date and $3::date and ($4::date - t.service_date) > coalesce((select k.filing_target_days from o_payer_contract k where k.id = t.contract_id), $5) and ${openLate} order by t.service_date limit 500`, forLate);
    const { classes, classes_hidden } = await classesWithoutCharge(ctx, from, to);
    return { from, to, target_days: target, visits: visits.map(({ kind, sensitive_tags, ...v }) => ({ ...v, title: titleFor({ ...v, kind, sensitive_tags } as Parameters<typeof titleFor>[0]) })), notes, late, classes, classes_hidden };
  },
});
defineAction({
  name: 'get_not_billable_decisions', title: 'Get not billable decisions', effect: 'read', permission: ['service_line.view'], description: 'Charges a person marked not billable in a month: who decided, when, and the reason. Can be limited to one person.', input: z.object({ month: month.describe('YYYY-MM.'), user_id: z.string().max(64).nullish().describe('Only this person’s decisions.') }),
  run: async (ctx, i) => {
    const params: unknown[] = [ctx.agency.id, i.month, i.user_id ?? null]; const open = mine(ctx, 'service_line', 't.id', params);
    const list = await query<Row>(`select t.id, t.number, t.service_date::text as date, t.member_id, concat_ws(', ', m.last_name, m.first_name) as member, t.service_code, t.units::float as units, t.charge::float as charge, t.non_billable_reason as reason, t.non_billable_at as at, t.non_billable_by as user_id, u.name as person
      from o_service_line t join o_member m on m.id = t.member_id left join "user" u on u.id = t.non_billable_by where t.agency_id = $1 and t.deleted_at is null and t.status = 'non_billable' and t.non_billable_by is not null and to_char(agency_day(t.agency_id, t.non_billable_at), 'YYYY-MM') = $2 and ($3::text is null or t.non_billable_by = $3) and ${open} order by t.non_billable_at desc limit 1000`, params);
    const people = [...new Map(list.map((l) => [l.user_id, { user_id: l.user_id, name: l.person, decisions: list.filter((x) => x.user_id === l.user_id).length }])).values()].sort((a, b) => b.decisions - a.decisions);
    return { month: i.month, decisions: list, people };
  },
});

// ---------- A staff member's own services, in plain words and without amounts ----------

export type ServiceMark = 'billed' | 'ready' | 'needs_fix' | 'not_billable' | 'not_signed' | 'no_charge';
/** How billing stands for one contact, as the person who made it reads it. */
export function serviceMark(s: { line_status: string | null; note_status: string | null; billable: boolean | null }): ServiceMark {
  if (s.line_status === 'held') return 'needs_fix';
  if (s.line_status === 'non_billable') return 'not_billable';
  if (s.line_status === 'ready' || s.line_status === 'encounter_only') return 'ready';
  if (s.line_status) return 'billed';
  if (s.billable === false) return 'not_billable';
  return s.note_status && !['signed', 'amended', 'pending_cosign'].includes(s.note_status) ? 'not_signed' : 'no_charge';
}
defineAction({
  name: 'list_my_services', title: 'List my services and how billing stands', effect: 'read', permission: ['note.view'], description: 'The signed-in person’s own notes and outreach attempts in a period, each marked ready, billed, needs a fix, not billable, not signed or without a charge, with what to fix. No rates or amounts.',
  input: z.object({ from: day.nullish().describe('First date; 30 days back when left out.'), to: day.nullish().describe('Last date; today when left out.') }),
  run: async (ctx, i) => {
    const to = i.to ?? today(ctx); const from = i.from ?? addDays(to, -30); if (from > to) throw fieldError('from', 'The first date is after the last.');
    const list = await query<Row>(`with mine as (
        select 'note' as kind, n.id, n.number, n.service_date as date, n.member_id, n.status as note_status, n.billable, null::text as why_not, (select l.id from o_service_line l where l.note_id = n.id and l.deleted_at is null and l.voided_at is null order by l.created_at desc limit 1) as line_id
          from o_note n where n.agency_id = $1 and n.author_id = $2 and n.deleted_at is null and n.superseded_by_id is null and n.error_at is null and n.service_date between $3::date and $4::date and n.status <> 'closed_unsigned'
        union all
        select 'outreach_attempt', a.id, null, agency_day(a.agency_id, a.attempted_at), a.member_id, null, a.billable, a.not_billable_reason, (select l.id from o_service_line l where l.outreach_attempt_id = a.id and l.deleted_at is null and l.voided_at is null order by l.created_at desc limit 1)
          from o_outreach_attempt a where a.agency_id = $1 and a.staff_id = $2 and a.deleted_at is null and agency_day(a.agency_id, a.attempted_at) between $3::date and $4::date)
      select x.kind, x.id, x.number, x.date::text as date, x.member_id, concat_ws(', ', m.last_name, m.first_name) as member, x.note_status, x.billable, x.why_not, l.id as line_id, l.status as line_status, l.non_billable_reason, l.check_results->'findings' as findings
        from mine x join o_member m on m.id = x.member_id left join o_service_line l on l.id = x.line_id order by x.date desc, x.id limit 1000`, [ctx.agency.id, ctx.user.id, from, to]);
    const WHY = Object.fromEntries(((await agencyPicklists(ctx.agency.id)).find((p) => p.key === 'non_billable_reason')?.options ?? []).map((o) => [o.value, o.label]));
    const services = list.map(({ findings, line_status, why_not, non_billable_reason, billable, ...s }) => {
      const mark = serviceMark({ line_status, note_status: s.note_status, billable });
      return { ...s, mark, fixes: mark === 'needs_fix' ? ((findings ?? []) as Row[]).filter((f) => !f.overridden && (f.level === 'hold' || f.level === 'refuse')).map((f) => ({ message: String(f.message), owner: f.owner ? String(f.owner) : null })) : [], reason: mark === 'not_billable' ? String(non_billable_reason ?? WHY[String(why_not)] ?? '') || null : null };
    });
    return { from, to, services };
  },
});

// ---------- One staff member's month ----------

const clock = (t: unknown) => (t ? String(t).slice(0, 5) : null);
const minutesBetween = (a: unknown, b: unknown) => { const x = clock(a); const y = clock(b); if (!x || !y) return null; const m = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5)); return m(y) >= m(x) ? m(y) - m(x) : null; };
/** What does not agree between a charge, its note and its appointment. */
export function serviceMismatches(s: { minutes: number | null; note_minutes: number | null; start: string | null; end: string | null; visit_minutes: number | null; visit_status: string | null; same_day: number; note_corrected: boolean }): string[] {
  const out: string[] = []; const spoken = minutesBetween(s.start, s.end);
  if (s.minutes !== null && s.note_minutes !== null && s.minutes !== s.note_minutes) out.push(`The charge has ${count(s.minutes, 'minute')} and the note ${s.note_minutes}.`);
  if (spoken !== null && s.note_minutes !== null && Math.abs(spoken - s.note_minutes) > 1) out.push(`The note’s times total ${count(spoken, 'minute')}, but it says ${s.note_minutes}.`);
  if (s.visit_minutes !== null && s.note_minutes !== null && s.note_minutes > s.visit_minutes + 15) out.push(`The note is longer than the ${s.visit_minutes}-minute appointment.`);
  if (s.visit_status && ['no_show', 'cancelled_by_member', 'cancelled_by_agency'].includes(s.visit_status)) out.push('The appointment is marked as missed.');
  if (s.same_day > 1) out.push(`${s.same_day} services for this member that day by this person.`);
  if (s.note_corrected) out.push('The note was corrected after signing.');
  return out;
}
defineAction({
  name: 'get_staff_service_review', title: 'Get a staff member’s services to review', effect: 'read', permission: ['service_line.view'], description: 'One staff member’s services in a month with the signature, co-signature and attendance evidence of each, what does not agree between charge, note and appointment, and corrections. Without a person, everyone with services that month. No amounts.',
  input: z.object({ month: month.describe('YYYY-MM.'), user_id: z.string().max(64).nullish().describe('The staff member.') }),
  run: async (ctx, i) => {
    const forPeople: unknown[] = [ctx.agency.id, i.month]; const openPeople = mine(ctx, 'service_line', 't.id', forPeople); const forList: unknown[] = [ctx.agency.id, i.month, i.user_id]; const openList = mine(ctx, 'service_line', 't.id', forList);
    const people = await query<Row>(`select t.rendering_user_id as user_id, u.name, count(*)::int as services, count(*) filter (where t.status = 'held')::int as held, r.reviewed_at, r.by_name as reviewed_by from o_service_line t join "user" u on u.id = t.rendering_user_id left join billing_staff_review r on r.agency_id = t.agency_id and r.user_id = t.rendering_user_id and r.month = $2
      where t.agency_id = $1 and t.deleted_at is null and t.voided_at is null and to_char(t.service_date, 'YYYY-MM') = $2 and ${openPeople} group by 1, 2, r.reviewed_at, r.by_name order by u.name`, forPeople);
    if (!i.user_id) return { month: i.month, people, services: [], review: null };
    const list = await openTags('billing', () => query<Row>(`select t.id, t.number, t.service_date::text as date, t.member_id, concat_ws(', ', m.last_name, m.first_name) as member, t.service_code, array_remove(array[t.modifier_1, t.modifier_2, t.modifier_3, t.modifier_4], null) as modifiers, t.units::float as units, t.minutes::float as minutes, t.status, t.is_outreach, t.check_results->'findings' as findings,
        t.outreach_attempt_id, n.id as note_id, n.number as note, n.status as note_status, n.duration_minutes::float as note_minutes, n.start_time::text as start, n.end_time::text as "end", n.cosign_required, n.cosigned_at, (n.corrects_id is not null or jsonb_array_length(case when jsonb_typeof(n.amendments) = 'array' then n.amendments else '[]'::jsonb end) > 0) as note_corrected,
        e.status as visit_status, (extract(epoch from (e.end_at - e.start_at)) / 60)::float as visit_minutes, count(*) over (partition by t.member_id, t.service_date)::int as same_day
      from o_service_line t join o_member m on m.id = t.member_id left join o_note n on n.id = t.note_id and n.deleted_at is null left join o_calendar_event e on e.id = t.calendar_event_id and e.deleted_at is null
      where t.agency_id = $1 and t.deleted_at is null and t.voided_at is null and t.rendering_user_id = $3 and to_char(t.service_date, 'YYYY-MM') = $2 and ${openList} order by t.service_date, n.start_time nulls last`, forList));
    const services = list.map((s) => {
      const signed = ['signed', 'amended'].includes(String(s.note_status)); const missing: string[] = [];
      if (!s.note_id && !s.outreach_attempt_id) missing.push('No note'); else if (s.note_id && !signed) missing.push('Note not signed'); if (s.note_id && s.cosign_required && !s.cosigned_at) missing.push('No co-signature'); if (((s.findings ?? []) as Row[]).some((f) => f.code === 'participation_evidence')) missing.push('No proof of attendance');
      const { findings: _f, start, end, ...rest } = s; return { ...rest, missing, mismatches: serviceMismatches({ ...s, start, end } as Parameters<typeof serviceMismatches>[0]) };
    });
    const me = people.find((p) => p.user_id === i.user_id); return { month: i.month, people, services, review: me?.reviewed_at ? { at: me.reviewed_at, by: me.reviewed_by } : null };
  },
});
defineAction({
  name: 'finish_staff_review', title: 'Finish a staff member’s monthly review', effect: 'final', permission: ['service_line.view', 'notes.cosign'], description: 'Records that a supervisor went through one staff member’s services of a month.', input: z.object({ month: month.describe('YYYY-MM.'), user_id: z.string().min(1, 'Staff member is required.').max(64).describe('The staff member.'), note: z.string().trim().max(500).nullish().describe('What was found.') }),
  run: async (ctx, i) => {
    if (i.user_id === ctx.user.id) throw forbidden('Another person must review your services.'); if (i.month > today(ctx).slice(0, 7)) throw fieldError('month', 'This month has not started.'); await assertOurs(ctx.agency.id, 'user_id', 'user', i.user_id);
    await query(`insert into billing_staff_review (agency_id, user_id, month, reviewed_by, by_name, reviewed_at, note) values ($1,$2,$3,$4,$5,$6,$7) on conflict (agency_id, user_id, month) do update set reviewed_by = excluded.reviewed_by, by_name = excluded.by_name, reviewed_at = excluded.reviewed_at, note = excluded.note`, [ctx.agency.id, i.user_id, i.month, ctx.user.id, ctx.user.name, now(), i.note || null]);
    await logBilling(ctx, `Reviewed the services of ${i.month} of one staff member${i.note ? `: ${i.note}` : ''}`); return { ok: true };
  },
});

// ---------- Holds nobody clears ----------

/** Once per charge: supervisors hear of charges on hold for longer than the agency's days. The text names no member. */
export async function escalateHolds(ctx: Ctx): Promise<number> {
  const days = billingSettings(ctx).holdEscalationDays; if (!days) return 0;
  const old = (await rows<Row>(ctx, 'service_line', `t.status = 'held' and t.hold_escalated_at is null and t.held_at is not null and agency_day(t.agency_id, t.held_at) < $2::date`, [addDays(today(ctx), -days)])).filter((l) => calendarDaysBetween(String(l.service_date), today(ctx)) >= 0); if (!old.length) return 0;
  const people = await holdersOf(ctx.agency.id, 'supervisor');
  for (const p of people) await notify(ctx.agency.id, p.user_id, { title: `${count(old.length, 'charge')} on hold for more than ${count(days, 'day')}`, body: 'Each hold shows who needs to fix it.', link: '/billing/charges?tab=held&sort=held_at', kind: 'action' });
  await query(`update o_service_line set hold_escalated_at = $3 where agency_id = $1 and id = any($2::uuid[])`, [ctx.agency.id, old.map((l) => l.id), now()]);
  return old.length;
}
/** Everything about charges that happens by the clock. Called on a timer; one server at a time. */
/** A sent file leaves "waiting for the acknowledgment" by its 999. Where none came and the payer has answered every claim in it, the answers say that the file arrived. */
export async function closeAnsweredFiles(ctx: Ctx): Promise<number> {
  // An answer counts only where it is on record for this sending: on the submission itself, or on the claim after this file went and with no later sending of that claim. A status answer that says the payer cannot find the claim (A4), or that does not mention it, is no answer: it means the file did not arrive. A claim that was voided, replaced or taken back says nothing about the payer, so its file goes on waiting.
  const done = await query<{ id: string }>(`select b.id from o_billing_batch b where b.agency_id = $1 and b.deleted_at is null and b.status = 'transmitted'
      and exists (select 1 from o_claim_submission s where s.agency_id = b.agency_id and s.deleted_at is null and s.batch_id in (b.id::text, b.number))
      and not exists (select 1 from o_claim_submission s left join o_claim c on c.id = s.claim_id and c.agency_id = s.agency_id and c.deleted_at is null
        where s.agency_id = b.agency_id and s.deleted_at is null and s.batch_id in (b.id::text, b.number)
          and not (s.ack_277_at is not null or s.answered_on is not null
            or (s.sent_at is not null and (coalesce(c.adjudicated_at >= s.sent_at, false)
                or (coalesce(c.last_status_at >= s.sent_at, false) and (select q.category is not null and q.category <> 'A4' from o_claim_status_inquiry q where q.agency_id = c.agency_id and q.claim_id = c.id and q.deleted_at is null and q.answered_at >= s.sent_at order by q.answered_at desc limit 1)))
              and not exists (select 1 from o_claim_submission later where later.agency_id = s.agency_id and later.claim_id = s.claim_id and later.deleted_at is null and later.id <> s.id and later.sent_at > s.sent_at))))`, [ctx.agency.id]);
  for (const b of done) await update(ctx, 'billing_batch', b.id, { status: 'acknowledged', ack_999_result: 'No acknowledgment file (999) arrived. The payer answered every claim in this file.' }, 'Every claim in the file has the payer’s answer');
  return done.length;
}

export async function runChargeUpkeep(ctx: Ctx): Promise<void> { await closeAnsweredFiles(ctx).catch((e: Error) => console.error('Closing answered files failed', e)); /* A charge that was called ready without its checks (an import, older data) and has no amount is checked now. */ await (await import('./lines.js')).recheckWhere(ctx, `t.status = 'ready' and t.charge is null and t.self_pay is not true`, []).catch((e: Error) => console.error('Rechecking charges without an amount failed', e)); await (await import('./member-names.js')).fillMemberNames(ctx); await (await import('./claim-record.js')).fillClaimFinders(ctx); const { endPastHolds } = await import('./agency-checks.js'); await endPastHolds(ctx); await (await import('./blockers.js')).syncAllBlockers(ctx); await escalateHolds(ctx); await askForNewCodes(ctx); await (await import('./plan-contacts.js')).compareReturnFiles(ctx); }

/** Once a year, from August 1: the diagnosis code release of October 1 has to be in place, and codes in use that end need another one (BILL-037). */
export async function askForNewCodes(ctx: Ctx): Promise<boolean> {
  const day = today(ctx); const year = day.slice(0, 4); if (day < `${year}-08-01` || day > `${year}-09-30`) return false; const key = `icd10_release:${year}`;
  if ((await rows(ctx, 'task', 't.source_key = $2', [key], 'limit 1')).length) return false;
  const { codeOn, RELEASE } = await import('../clinical/icd10.js'); const next = `${year}-10-01`;
  const used = await query<{ code: string }>(`select distinct unnest(array[diagnosis_1, diagnosis_2, diagnosis_3, diagnosis_4]) as code from o_service_line where agency_id = $1 and deleted_at is null and service_date >= $2::date`, [ctx.agency.id, addDays(day, -180)]);
  const ending: string[] = []; for (const { code } of used) if (code) { const known = await codeOn(code, next); if (known?.valid_to && known.valid_to < next) ending.push(known.code); }
  const [admin] = await holdersOf(ctx.agency.id, 'agency_admin');
  await createTask(ctx, { subject: `Prepare for the diagnosis code changes on ${usDays(next)}`, description: `ICD-10-CM changes on ${usDays(next)}. Current release: ${RELEASE}. ${ending.length ? `Codes in use that are ending: ${ending.sort().join(', ')}. Choose a replacement for each.` : 'No code used in the last 180 days is ending in this release.'}\nCheck templates and favorite codes too.`, assignee_id: admin?.user_id ?? null, due_date: `${year}-09-15`, priority: 'normal', source: 'Billing', source_key: key });
  return true;
}

// ---------- What a code means ----------

defineAction({
  name: 'get_service_names', title: 'Get what service codes mean', effect: 'read', permission: [], description: 'The name of each service code with its modifiers: from the agency’s code library, else from the code tables it loaded. No member data.',
  input: z.object({}),
  run: async (ctx) => {
    if (!['service_line.view', 'claim.view', 'remittance.view', 'authorization.view'].some((p) => ctx.can(p))) throw forbidden('Your role does not include billing.');
    const library = (await loadCodes(ctx)).filter((c) => c.name).map((c) => ({ code: c.code, modifiers: c.modifiers, name: String(c.name) }));
    // Codes in use that the library does not have: revenue codes, and services that came with a payer's file.
    const used = await query<{ code: string }>(`select distinct code from (select service_code as code from o_service_line where agency_id = $1 and deleted_at is null union select revenue_code from o_service_line where agency_id = $1 and deleted_at is null
      union select service_code from o_remittance_line where agency_id = $1 and deleted_at is null) x where code is not null limit 3000`, [ctx.agency.id]);
    await primeCodeSets(ctx.agency.id);
    for (const { code } of used) {
      if (library.some((c) => c.code === code && !c.modifiers.length)) continue;
      const found = ['hcpcs', 'cpt', 'revenue_code'].map((set) => codeMeaning(ctx.agency.id, set, code)).find(Boolean); if (found) library.push({ code, modifiers: [], name: found.description });
    }
    return { names: library };
  },
});
