// The defaults of the whole agency on one page: each with what it does, the value SupportSync ships and the way back to it. They stay in the settings of their own area, so the page of
// that area shows the same value. Precedent: Google Workspace Admin (a setting shows whether it is inherited or overridden); athenaOne practice preferences.
import { z } from 'zod';
import { query, transaction } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, fieldError } from '../../lib/errors.js';
import { count } from '../../lib/words.js';
import { defineAction } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { invalidateAgencySetup } from '../../platform/engine.js';
import { getObject } from '../../platform/registry.js';
import { sameState } from '../../platform/setup-history.js';
import { contactOf, PAPERS, type Paper } from './brand.js';
import { DATE_FORMATS, NUMBER_FORMATS } from './formats.js';

type Value = string | number | boolean | null;
export interface DefaultDef { key: string; group: string; label: string; help: string; type: 'number' | 'choice' | 'switch'; /** Where it stands in the agency's settings. */ path: string[]; shipped: Value; options?: Array<{ value: Value; label: string }>; min?: number; max?: number; suffix?: string; /** May be left empty, and what empty means. */ empty?: string; to: string; permission: string }
const s = 'setup.customize'; const a = 'setup.agency';
const ADDRESS_HELP: Record<Paper, string> = { letter: 'Letters to members and partners.', statement: 'What a member who can be billed receives.', records: 'Printed notes, care plans and records packets.', form: 'Consents and other forms sent for a signature.', order: 'Orders sent to a lab or another provider.' };
export const DEFAULTS: DefaultDef[] = [
  { key: 'date_format', group: 'Formats', label: 'Date format for new staff', help: 'Each person can choose their own under Settings, Language and region.', type: 'choice', path: ['formats', 'date'], shipped: 'words', options: Object.entries(DATE_FORMATS).map(([value, label]) => ({ value, label })), to: '/setup/defaults', permission: a },
  { key: 'number_format', group: 'Formats', label: 'Number format for new staff', help: 'Amounts of money always read as US dollars.', type: 'choice', path: ['formats', 'number'], shipped: 'us', options: Object.entries(NUMBER_FORMATS).map(([value, label]) => ({ value, label })), to: '/setup/defaults', permission: a },
  { key: 'week_start', group: 'Formats', label: 'First day of the week for new staff', help: 'The calendar starts its weeks on this day.', type: 'choice', path: ['scheduling', 'week_start'], shipped: 0, options: [{ value: 0, label: 'Sunday' }, { value: 1, label: 'Monday' }, { value: 6, label: 'Saturday' }], to: '/admin/scheduling', permission: s },

  { key: 'type_color_style', group: 'Scheduling', label: 'Color of an appointment type', help: 'Used as the background of the entry, or for its text and border.', type: 'choice', path: ['scheduling', 'type_color_style'], shipped: 'fill', options: [{ value: 'fill', label: 'Background' }, { value: 'outline', label: 'Text and border' }], to: '/admin/scheduling', permission: s },
  { key: 'late_cancel_hours', group: 'Scheduling', label: 'Late cancellation', help: 'An appointment canceled this close to its start counts as a late cancellation.', type: 'number', path: ['scheduling', 'late_cancel_hours'], shipped: 24, min: 0, max: 168, suffix: 'hours', to: '/admin/scheduling', permission: s },
  { key: 'follow_up_no_show', group: 'Scheduling', label: 'Follow-up task after a no-show', help: 'The care manager gets a task to call the member.', type: 'switch', path: ['scheduling', 'follow_up_task_on_no_show'], shipped: true, to: '/admin/scheduling', permission: s },
  { key: 'room_double_booking', group: 'Scheduling', label: 'Room booked twice', help: 'A shareable room is never checked.', type: 'choice', path: ['scheduling', 'room_double_booking'], shipped: 'block', options: [{ value: 'block', label: 'Refuse' }, { value: 'warn', label: 'Ask for a reason' }], to: '/admin/scheduling', permission: s },
  { key: 'class_capacity', group: 'Scheduling', label: 'Places in a class', help: 'For a class that sets no number of its own.', type: 'number', path: ['scheduling', 'class_capacity'], shipped: 15, min: 1, max: 200, suffix: 'members', to: '/admin/scheduling', permission: s },
  { key: 'contact_from', group: 'Scheduling', label: 'Earliest message to a member', help: 'Quiet hours a member set come first.', type: 'choice', path: ['messaging', 'quietEnd'], shipped: '09:00', options: ['07:00', '08:00', '09:00', '10:00', '11:00'].map((v) => ({ value: v, label: `${Number(v.slice(0, 2))}:00 AM` })), to: '/setup/messaging?tab=rules', permission: a },
  { key: 'contact_to', group: 'Scheduling', label: 'Latest message to a member', help: 'Later messages wait until the next morning.', type: 'choice', path: ['messaging', 'quietStart'], shipped: '19:00', options: ['17:00', '18:00', '19:00', '20:00', '21:00'].map((v) => ({ value: v, label: `${Number(v.slice(0, 2)) - 12}:00 PM` })), to: '/setup/messaging?tab=rules', permission: a },

  { key: 'missing_note_days', group: 'Notes and letters', label: 'Note is overdue after', help: 'Counted from the day of the visit.', type: 'number', path: ['scheduling', 'missing_note_days'], shipped: 3, min: 0, max: 60, suffix: 'days', to: '/admin/scheduling', permission: s },
  { key: 'note_without_appointment', group: 'Notes and letters', label: 'Notes without an appointment', help: 'Off: every note starts from an appointment.', type: 'switch', path: ['scheduling', 'note_without_appointment'], shipped: true, to: '/admin/scheduling', permission: s },
  { key: 'records_logo', group: 'Notes and letters', label: 'Logo on copies of notes and records', help: 'Letters follow the letterhead on Agency profile.', type: 'switch', path: ['paper', 'records_logo'], shipped: true, to: '/setup/agency', permission: a },
  ...Object.entries(PAPERS).map(([kind, label]): DefaultDef => ({ key: `address_${kind}`, group: 'Address on paper', label, help: ADDRESS_HELP[kind as Paper], type: 'choice', path: ['paper', kind], shipped: 'place', options: [{ value: 'place', label: 'Site or program' }, { value: 'street', label: 'Agency’s street address' }, { value: 'mailing', label: 'Agency’s mailing address' }], to: '/setup/agency', permission: a })),

  { key: 'eligibility_service', group: 'Eligibility and billing', label: 'Service type of an eligibility check', help: 'What a payer is asked about when the check names nothing else.', type: 'choice', path: ['eligibility', 'defaultServiceTypes'], shipped: '30', options: [{ value: '30', label: 'Health benefit plan coverage (30)' }, { value: '1', label: 'Medical care (1)' }, { value: 'MH', label: 'Mental health (MH)' }, { value: 'AI', label: 'Substance abuse (AI)' }, { value: '98', label: 'Professional office visit (98)' }], to: '/billing/setup', permission: a },
  { key: 'recheck_days', group: 'Eligibility and billing', label: 'Coverage check is good for', help: 'Older checks count as not verified.', type: 'number', path: ['eligibility', 'recheckDays'], shipped: 30, min: 1, max: 365, suffix: 'days', to: '/billing/setup', permission: a },
  { key: 'statement_days', group: 'Eligibility and billing', label: 'Days between member statements', help: 'Only for members who can be billed. A Medi-Cal member never gets a statement.', type: 'number', path: ['billing', 'memberBilling', 'statementCycleDays'], shipped: 30, min: 1, max: 120, suffix: 'days', to: '/billing/setup', permission: a },

  { key: 'lead_response', group: 'Leads and records', label: 'First answer to a new lead within', help: 'Later than this, the lead is marked overdue.', type: 'number', path: ['crm', 'lead_response_hours'], shipped: 24, min: 1, max: 720, suffix: 'hours', to: '/admin/crm', permission: s },
  { key: 'agreement_reminder', group: 'Leads and records', label: 'Remind before a partner agreement ends', help: 'The owner of the organization gets a task.', type: 'number', path: ['crm', 'agreement_reminder_days'], shipped: 60, min: 1, max: 365, suffix: 'days', to: '/admin/crm', permission: s },
];
/** Kept as a list of one: the eligibility settings allow several service types, chosen on their own page. */
const LISTED = new Set(['eligibility_service']);
const at = (settings: unknown, path: string[]): unknown => path.reduce<unknown>((v, k) => (v && typeof v === 'object' ? (v as Record<string, unknown>)[k] : undefined), settings);
const own = (ctx: Ctx, d: DefaultDef): Value | undefined => { const v = at(ctx.agency.settings, d.path); if (v === undefined || (v === null && !d.empty)) return undefined; return (LISTED.has(d.key) ? (Array.isArray(v) ? v[0] : v) : v) as Value; };
export const wordOf = (d: DefaultDef, v: Value): string => (v === null ? d.empty ?? 'Empty' : d.type === 'switch' ? (v ? 'On' : 'Off') : d.options?.find((o) => o.value === v)?.label ?? `${String(v)}${d.suffix ? ` ${v === 1 ? d.suffix.replace(/s$/, '') : d.suffix}` : ''}`);
export const defaultsOf = (ctx: Ctx) => DEFAULTS.map((d) => { const mine = own(ctx, d); const value = mine === undefined ? d.shipped : mine; const several = LISTED.has(d.key) && Array.isArray(at(ctx.agency.settings, d.path)) && (at(ctx.agency.settings, d.path) as unknown[]).length > 1; const { path: _p, permission, ...rest } = d; return { ...rest, value, changed: value !== d.shipped || several, value_words: `${wordOf(d, value)}${several ? ' and others' : ''}`, shipped_words: wordOf(d, d.shipped), can_edit: ctx.can(permission) }; });

// ---------- Record numbers ----------
/** Types whose number people read out and print. Claims, charges and files keep the numbers that payers and clearinghouses already hold. */
export const NUMBERED = ['member', 'referral', 'episode', 'care_plan', 'note', 'authorization', 'referral_out', 'lead', 'opportunity', 'grievance', 'incident_report'];
interface Numbering { prefix: string; digits: number }
async function numbers(ctx: Ctx) {
  const saved = (ctx.agency.settings?.numbering ?? {}) as Record<string, Partial<Numbering> | undefined>; const last = new Map((await query<{ key: string; value: number }>(`select key, value from counter where agency_id = $1 and key = any($2)`, [ctx.agency.id, NUMBERED])).map((r) => [r.key, Number(r.value)]));
  return NUMBERED.map((key) => { const def = getObject(key)!; const prefix = saved[key]?.prefix ?? def.numberPrefix!; const digits = saved[key]?.digits ?? 6; const next = (last.get(key) ?? 0) + 1; return { object: key, label: def.label, prefix, digits, next, example: `${prefix}-${String(next).padStart(digits, '0')}`, shipped: { prefix: def.numberPrefix!, digits: 6 }, changed: prefix !== def.numberPrefix || digits !== 6 }; });
}

async function put(ctx: Ctx, path: string[], value: unknown): Promise<void> {
  await transaction(async (q) => {
    const [row] = await q<{ settings: Record<string, unknown> }>(`select settings from agency where id = $1 for update`, [ctx.agency.id]); const settings = structuredClone(row!.settings ?? {}); let here = settings;
    for (const k of path.slice(0, -1)) { const v = here[k]; here[k] = v && typeof v === 'object' && !Array.isArray(v) ? v : {}; here = here[k] as Record<string, unknown>; }
    if (value === undefined) delete here[path.at(-1)!]; else here[path.at(-1)!] = value;
    await q(`update agency set settings = jsonb_set(settings, array[$2::text], $3::jsonb), updated_at = $4 where id = $1`, [ctx.agency.id, path[0], JSON.stringify(settings[path[0]!]), now()]); ctx.agency.settings = settings;
  });
  invalidateAgencySetup(ctx.agency.id);
}
const noted = (ctx: Ctx, summary: string, changes: Record<string, { from: unknown; to: unknown }>) => audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'setup', summary, changes, ip: ctx.ip });

defineAction({
  name: 'list_agency_defaults', title: 'View agency defaults', effect: 'read', permission: [], description: 'The defaults of the whole agency: formats, scheduling, notes, eligibility, billing and leads, each with what it does, its value now and the value SupportSync ships; and how record numbers look.', input: z.object({}),
  run: async (ctx) => { if (![s, a].some((p) => ctx.can(p))) throw badRequest('Only an administrator can open the agency’s defaults.'); return { defaults: defaultsOf(ctx), numbers: await numbers(ctx), can_number: ctx.can(a) }; },
});
defineAction({
  name: 'save_agency_default', title: 'Change an agency default', effect: 'change', permission: [], description: 'Sets one default of the whole agency, or puts back the value SupportSync ships. It counts from now on and changes nothing on file.',
  input: z.object({ key: z.enum(DEFAULTS.map((d) => d.key) as [string, ...string[]]).describe('The default, from list_agency_defaults'), value: z.union([z.string().max(60), z.number(), z.boolean(), z.null()]).optional().describe('The new value: for a choice one of its values, for a switch true or false'), shipped: z.boolean().optional().describe('true: put back the value SupportSync ships') }),
  run: async (ctx, i) => {
    const d = DEFAULTS.find((x) => x.key === i.key)!; if (!ctx.can(d.permission)) throw badRequest('Your role cannot change this default.'); const before = own(ctx, d) ?? d.shipped; const value = i.shipped ? d.shipped : i.value ?? null;
    if (value === null && !d.empty) throw fieldError('value', `${d.label}: a value is required.`);
    if (d.type === 'choice' && !d.options!.some((o) => o.value === value)) throw fieldError('value', 'Choose one of the options.'); if (d.type === 'switch' && typeof value !== 'boolean') throw fieldError('value', 'Choose on or off.');
    if (d.type === 'number' && value !== null && (typeof value !== 'number' || !Number.isInteger(value) || value < d.min! || value > d.max!)) throw fieldError('value', `Enter a whole number from ${d.min} to ${d.max}.`);
    if (d.group === 'Address on paper' && value === 'mailing' && !contactOf(ctx.agency).mailing?.street) throw fieldError('value', 'Enter the mailing address on Agency profile first.');
    if (d.key === 'contact_from' || d.key === 'contact_to') { const all = Object.fromEntries(defaultsOf(ctx).map((x) => [x.key, x.value])); all[d.key] = value; if (String(all.contact_from) >= String(all.contact_to)) throw fieldError('value', 'The earliest time must be before the latest.'); }
    if (value === before && !i.shipped) return { changed: false, value_words: wordOf(d, before) }; await put(ctx, d.path, i.shipped ? undefined : LISTED.has(d.key) ? [value] : value); await noted(ctx, `Changed the default “${d.label}” to ${wordOf(d, value)}`, { [d.label]: { from: wordOf(d, before), to: wordOf(d, value) } });
    return { changed: true, value_words: wordOf(d, value) };
  },
});
defineAction({
  name: 'save_record_numbers', title: 'Change how records are numbered', effect: 'change', permission: [a], description: 'Sets the letters in front, the number of digits and the next number of one record type. Records on file keep their numbers.',
  input: z.object({ object: z.enum(NUMBERED as [string, ...string[]]).describe('The record type, from list_agency_defaults'), prefix: z.string().trim().toUpperCase().describe('1 to 6 letters or digits in front of the number, starting with a letter'), digits: z.number().int().min(4, 'Use 4 to 10 digits.').max(10, 'Use 4 to 10 digits.').describe('How many digits the number has'), next: z.number().int().min(1, 'Enter a number above zero.').max(999_999_999).optional().describe('The next number. It can only go up') }),
  run: async (ctx, i) => {
    if (!/^[A-Z][A-Z0-9]{0,5}$/.test(i.prefix)) throw fieldError('prefix', 'Use 1 to 6 letters or digits, starting with a letter.'); const rows = await numbers(ctx); const was = rows.find((r) => r.object === i.object)!; const next = i.next ?? was.next;
    // Two types with the same letters would give two records the same number to the eye.
    const same = allPrefixes(rows).find((r) => r.object !== i.object && r.prefix === i.prefix); if (same) throw fieldError('prefix', `${same.label} numbers already start with ${i.prefix}.`);
    if (next < was.next) throw fieldError('next', `The next number can only go up. ${count(was.next - 1, 'number is', 'numbers are')} already used.`); if (String(next).length > i.digits) throw fieldError('digits', `${next} has more digits than that.`);
    const value = { prefix: i.prefix, digits: i.digits }; if (sameState(value, { prefix: was.prefix, digits: was.digits }) && next === was.next) return { example: was.example };
    if (next !== was.next) await query(`insert into counter (agency_id, key, value) values ($1, $2, $3) on conflict (agency_id, key) do update set value = greatest(counter.value, excluded.value)`, [ctx.agency.id, i.object, next - 1]);
    await put(ctx, ['numbering', i.object], sameState(value, was.shipped) ? undefined : value); const example = `${i.prefix}-${String(next).padStart(i.digits, '0')}`; await noted(ctx, `Changed ${was.label.toLowerCase()} numbers: the next one is ${example}`, { 'Next number': { from: was.example, to: example } }); return { example };
  },
});
const allPrefixes = (rows: Array<{ object: string; label: string; prefix: string }>) => [...rows, ...['service_line', 'claim', 'document', 'consent', 'task', 'signature_request', 'form_response', 'coverage_change', 'records_request', 'privacy_incident', 'legal_hold', 'plan_form', 'group_session'].flatMap((k) => { const d = getObject(k); return d?.numberPrefix ? [{ object: k, label: d.label, prefix: d.numberPrefix }] : []; })];
