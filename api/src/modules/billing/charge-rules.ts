// The agency's own billing and booking rules (CUST-140 to 142): written as a draft, tried on charges already on file, then published with a first day. A published
// version is never edited: it ends, or a new version takes its place on a day. Precedent: the dated claim rules of the leading claim clearinghouses.
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { atOnce, query } from '../../db/client.js';
import { addDays } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, notFound } from '../../lib/errors.js';
import { usDay } from '../../lib/words.js';
import { registerDdl } from '../../platform/ddl.js';
import { agencyPicklists } from '../../platform/engine.js';
import { calendarDaysBetween } from '../workflow/calendar.js';
import { defineAction, fieldError } from './access.js';
import {
  ageOn, BOOKING_FIELDS, conditionProblem, REQUIRED_FIELDS, RULE_EFFECTS, RULE_FIELDS, RULE_OPS, RULE_OWNERS, ruleFinding, ruleInUse, ruleMet, SET_FIELDS,
  type AgencyRule, type RuleCondition, type RuleFacts, type RuleOwner,
} from './check-extras.js';
import { isoDate, logBilling, modifiersOf, n, rows, today, type Row } from './store.js';

// A rule from before versions was in use, or switched off: the first is published, the second is a draft.
registerDdl(
  `create table if not exists billing_check (id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, name text not null, conditions jsonb not null, level text not null, message text not null, owner text not null,
     active boolean not null default true, created_by text, created_at timestamptz not null default now(), updated_by text, updated_at timestamptz not null default now())`,
  `alter table billing_check add column if not exists rule_id uuid, add column if not exists version int not null default 1, add column if not exists status text, add column if not exists category text, add column if not exists applies jsonb not null default '["charge"]',
     add column if not exists field text, add column if not exists value text, add column if not exists hold_reason text, add column if not exists effective_from date, add column if not exists effective_to date,
     add column if not exists tested jsonb, add column if not exists published_by_name text, add column if not exists published_at timestamptz, add column if not exists ended_by_name text, add column if not exists ended_at timestamptz, add column if not exists end_reason text`,
  `update billing_check set rule_id = coalesce(rule_id, id), status = coalesce(status, case when active then 'published' else 'draft' end) where rule_id is null or status is null`,
  `create unique index if not exists billing_check_version on billing_check (agency_id, rule_id, version)`,
);

interface Saved extends AgencyRule {
  rule_id: string; status: 'draft' | 'published'; category: string | null; tested: { key: string; at: string; by: string; tried: number; met: number } | null; published_by_name: string | null; published_at: string | null; ended_by_name: string | null; ended_at: string | null; end_reason: string | null;
}
const COLUMNS = `id, rule_id, version, name, status, category, applies, conditions, level, field, value, hold_reason, message, owner, effective_from::text as effective_from, effective_to::text as effective_to, tested, published_by_name, published_at, ended_by_name, ended_at, end_reason`;
const all = (ctx: Ctx) => query<Saved>(`select ${COLUMNS} from billing_check where agency_id = $1 order by lower(name), version desc`, [ctx.agency.id]);
/** Every published version, whatever its dates: which one counts is decided by the day of the service. */
export const publishedRules = (ctx: Ctx) => query<Saved>(`select ${COLUMNS} from billing_check where agency_id = $1 and status = 'published' order by lower(name), version desc`, [ctx.agency.id]);
async function one(ctx: Ctx, id: string): Promise<Saved> { const [r] = await query<Saved>(`select ${COLUMNS} from billing_check where agency_id = $1 and id = $2`, [ctx.agency.id, id]); if (!r) throw notFound('Rule'); return r; }

export const ruleFactsOf = (line: Row, day: string, birth: unknown): RuleFacts => ({
  payer: line.payer_id ?? null, program: line.program_id ?? null, staff: line.rendering_user_id ?? null, code: line.service_code ?? line.revenue_code ?? null, modifier: modifiersOf(line),
  diagnosis: [line.diagnosis_1, line.diagnosis_2, line.diagnosis_3, line.diagnosis_4].filter(Boolean) as string[], place_of_service: line.place_of_service ?? null, staff_classification: line.staff_classification ?? null, contact_method: line.contact_method ?? null,
  units: line.units === null || line.units === undefined ? null : n(line.units), minutes: line.minutes === null || line.minutes === undefined ? null : n(line.minutes), charge: line.charge === null || line.charge === undefined ? null : n(line.charge),
  days_since_service: calendarDaysBetween(String(isoDate(line.service_date)), day), member_age: ageOn(isoDate(birth), String(isoDate(line.service_date))),
  referring_provider: line.referring_provider_id ?? null, supervising_provider: line.supervising_user_id ?? null, authorization: line.authorization_id ?? null, start_time: line.start_time ?? null, line_note: line.line_note ?? null,
});

/** What published rules put on a charge before its price and checks are worked out. A rule of the payer stands before one of the agency. */
export async function ruleValues(ctx: Ctx, line: Row): Promise<{ modifiers: string[]; pos: string | null; by: Array<{ name: string; version: number; field: string; value: string }> }> {
  const out = { modifiers: [] as string[], pos: null as string | null, by: [] as Array<{ name: string; version: number; field: string; value: string }> };
  const date = String(isoDate(line.service_date)); const rules = (await publishedRules(ctx)).filter((r) => r.level === 'set' && r.applies.includes('charge') && ruleInUse(r, date)); if (!rules.length) return out;
  const [member] = await rows(ctx, 'member', 't.id = $2', [line.member_id], 'limit 1'); const facts = ruleFactsOf(line, today(ctx), member?.date_of_birth);
  for (const r of rules) if (ruleMet(r, facts) && r.value) {
    if (r.field === 'modifier') out.modifiers.push(r.value); else if (r.field === 'place_of_service' && !out.pos) out.pos = r.value; else continue;
    out.by.push({ name: r.name, version: r.version, field: r.field!, value: r.value });
  }
  return out;
}

/** What published booking rules say about a visit. A stop cannot be overridden, a warning asks for a reason like every other one. */
export async function bookingWarnings(ctx: Ctx, visit: { date: string; payer: string | null; program: string | null; staff: string[]; code: string | null; member: string | null; minutes: number }): Promise<Array<{ message: string; blocking: boolean }>> {
  const rules = (await publishedRules(ctx)).filter((r) => r.applies.includes('appointment') && (r.level === 'hold' || r.level === 'warning') && ruleInUse(r, visit.date)); if (!rules.length) return [];
  const [member] = visit.member ? await query<{ dob: string | null }>(`select date_of_birth::text as dob from o_member where agency_id = $1 and id = $2`, [ctx.agency.id, visit.member]) : [];
  const people = visit.staff.length ? await query<{ id: string; kind: string | null }>(`select user_id as id, staff_classification as kind from o_staff_profile where agency_id = $1 and deleted_at is null and user_id = any($2::text[])`, [ctx.agency.id, visit.staff]) : [];
  const facts: RuleFacts = { payer: visit.payer, program: visit.program, staff: visit.staff, code: visit.code, staff_classification: people.map((p) => p.kind).filter(Boolean) as string[], minutes: visit.minutes, member_age: ageOn(member?.dob ?? null, visit.date) };
  return rules.filter((r) => ruleMet(r, facts)).map((r) => ({ message: `${r.name}: ${r.message}`, blocking: r.level === 'hold' }));
}

// ---------- Charges a rule speaks about ----------

const OPEN = `t.claim_id is null and t.status in ('ready', 'held', 'encounter_only')`;
/** Open charges whose findings name one of these rules. */
const carrying = async (ctx: Ctx, ids: string[]): Promise<string[]> => (await rows<{ id: string }>(ctx, 'service_line', `${OPEN} and exists (select 1 from jsonb_array_elements(coalesce(t.check_results->'findings', '[]'::jsonb)) f where f->>'code' = any($2::text[]))`, [ids.map((id) => `agency_rule:${id}`)])).map((r) => r.id);
async function births(ctx: Ctx, lines: Row[]): Promise<Map<string, string | null>> { const ids = [...new Set(lines.map((l) => String(l.member_id)))]; return new Map((ids.length ? await query<{ id: string; dob: string | null }>(`select id, date_of_birth::text as dob from o_member where agency_id = $1 and id = any($2::uuid[])`, [ctx.agency.id, ids]) : []).map((m) => [m.id, m.dob])); }
async function touched(ctx: Ctx, rules: AgencyRule[]): Promise<string[]> {
  const mine = rules.filter((r) => r.applies.includes('charge')); if (!mine.length) return [];
  const day = today(ctx); const lines = await rows(ctx, 'service_line', OPEN); const dob = await births(ctx, lines);
  return lines.filter((l) => mine.some((r) => ruleInUse(r, String(isoDate(l.service_date))) && ruleMet(r, ruleFactsOf(l, day, dob.get(String(l.member_id)))))).map((l) => String(l.id));
}
const recheck = async (ctx: Ctx, ids: Iterable<string>): Promise<number> => { const { recheckLine } = await import('./lines.js'); let done = 0; for (const id of new Set(ids)) { await recheckLine(ctx, id); done += 1; } return done; };

type Outcome = 'held' | 'warned' | 'set' | 'filled' | 'passes' | 'other_dates';
/** What this wording would do with charges of the last 12 months, on a claim or not. Nothing is saved on them. */
async function tryOn(ctx: Ctx, r: AgencyRule) {
  const day = today(ctx); const lines = await rows(ctx, 'service_line', `t.service_date >= $2::date and t.voided_at is null`, [addDays(day, -365)], 'order by t.service_date desc limit 2000'); const dob = await births(ctx, lines);
  const seen = lines.map((l) => {
    const facts = ruleFactsOf(l, day, dob.get(String(l.member_id))); const met = ruleMet(r, facts); const inDates = ruleInUse(r, String(isoDate(l.service_date)));
    const outcome: Outcome = !met ? 'passes' : !inDates ? 'other_dates' : r.level === 'set' ? 'set' : r.level === 'require' ? (ruleFinding(r, facts) ? 'held' : 'filled') : r.level === 'hold' ? 'held' : 'warned';
    return { line: l, outcome };
  });
  const counts = Object.fromEntries((['held', 'warned', 'set', 'filled', 'passes', 'other_dates'] as Outcome[]).map((o) => [o, seen.filter((s) => s.outcome === o).length])) as Record<Outcome, number>;
  // Some of every kind, so that a person sees what is stopped beside what is let through.
  const examples = (['held', 'warned', 'set', 'filled', 'other_dates', 'passes'] as Outcome[]).flatMap((o) => seen.filter((s) => s.outcome === o).slice(0, o === 'passes' ? 5 : 10));
  return { tried: seen.length, open: seen.filter((s) => ['held', 'warned', 'set'].includes(s.outcome) && !s.line.claim_id && ['ready', 'held', 'encounter_only'].includes(String(s.line.status))).length, counts,
    examples: examples.map(({ line: l, outcome }) => ({ id: String(l.id), number: String(l.number), date: String(isoDate(l.service_date)), code: [l.service_code ?? l.revenue_code, ...modifiersOf(l)].filter(Boolean).join(' '), units: l.units === null ? null : n(l.units), outcome })) };
}
export const testKey = (r: Pick<AgencyRule, 'conditions' | 'level' | 'field' | 'value' | 'applies'>): string => createHash('sha256').update(JSON.stringify([r.conditions.map((c) => [c.field, c.op, c.values]), r.level, r.field ?? null, r.value ?? null, [...r.applies].sort()])).digest('hex');

// ---------- Named actions ----------

const condition = z.object({
  field: z.enum(RULE_FIELDS).describe('What to look at. Payer, program and staff take ids; code, modifier and diagnosis take codes, where F1* means every code that starts with F1. Units, minutes, charge, days since the service and member age are numbers.'),
  op: z.enum(RULE_OPS).describe('How to compare.'), values: z.array(z.string().trim().max(80)).max(50).describe('Any one of these is a match. Empty for is_empty and is_not_empty.'),
});
const wording = {
  category: z.string().trim().max(60).nullish().describe('A value of the Billing rule category list.'), applies: z.array(z.enum(['charge', 'appointment'])).min(1, 'Choose what it checks.').default(['charge']).describe('What it checks: charges, appointments when they are booked, or both.'),
  conditions: z.array(condition).min(1, 'Add at least one condition.').max(10).describe('All of them must be true.'),
  level: z.enum(RULE_EFFECTS).describe('hold stops the charge or the booking; warning lets it go on with a note; require holds the charge while a field is empty; set puts a value on the charge.'),
  field: z.string().max(40).nullish().describe(`For require: ${REQUIRED_FIELDS.join(', ')}. For set: ${SET_FIELDS.join(' or ')}.`), value: z.string().trim().max(10).nullish().describe('For set: the place of service or the modifier to add.'),
  hold_reason: z.string().max(60).nullish().describe('For hold and require: a value of the Hold reason list.'), effective_from: z.iso.date('Enter a date.').nullish().describe('First day of service it counts for.'), effective_to: z.iso.date('Enter a date.').nullish().describe('Last day of service it counts for.'),
};
type Wording = z.output<z.ZodObject<typeof wording>>;
async function check(ctx: Ctx, w: Wording): Promise<Omit<AgencyRule, 'id' | 'name' | 'version' | 'message' | 'owner'> & { category: string | null }> {
  w.conditions.forEach((c, i) => { const problem = conditionProblem(c as RuleCondition); if (problem) throw fieldError(`conditions.${i}.values`, problem); if (w.applies.includes('appointment') && !(BOOKING_FIELDS as readonly string[]).includes(c.field)) throw fieldError(`conditions.${i}.values`, 'An appointment does not have this yet. Choose something else, or check charges only.'); });
  if (w.applies.includes('appointment') && !['hold', 'warning'].includes(w.level)) throw fieldError('level', 'For appointments, choose stop or warn.');
  const lists = await agencyPicklists(ctx.agency.id); const known = (key: string, value: string) => lists.find((p) => p.key === key)?.options.some((o) => o.value === value && o.active !== false);
  if (w.level === 'require' && !(REQUIRED_FIELDS as readonly string[]).includes(String(w.field ?? ''))) throw fieldError('field', 'Field is required.');
  const value = w.level === 'set' ? (w.value ?? '').toUpperCase() : null;
  if (w.level === 'set') { if (!(SET_FIELDS as readonly string[]).includes(String(w.field ?? ''))) throw fieldError('field', 'Field is required.'); if (w.field === 'modifier' ? !/^[A-Z0-9]{2}$/.test(value!) : !known('place_of_service', value!)) throw fieldError('value', w.field === 'modifier' ? 'Enter 2 letters or digits.' : 'Place of service is required.'); }
  if (w.category && !known('billing_rule_category', w.category)) throw fieldError('category', 'Choose a category from the list.');
  if (w.hold_reason && !known('hold_reason', w.hold_reason)) throw fieldError('hold_reason', 'Choose a hold reason from the list.');
  if (w.effective_from && w.effective_to && w.effective_to < w.effective_from) throw fieldError('effective_to', 'The last day cannot be before the first day.');
  return { category: w.category || null, applies: [...new Set(w.applies)], conditions: w.conditions as RuleCondition[], level: w.level, field: ['require', 'set'].includes(w.level) ? w.field! : null, value, hold_reason: ['hold', 'require'].includes(w.level) ? w.hold_reason || null : null, effective_from: w.effective_from ?? null, effective_to: w.effective_to ?? null };
}
const EDIT = ['payer_contract.edit']; const ruleId = z.uuid('Rule is required.').describe('The version of the rule.');
const usable = (r: Saved, key: string) => r.tested?.key === key;

defineAction({
  name: 'get_charge_rules', title: 'Get the agency’s billing rules', effect: 'read', permission: ['service_line.view'], description: 'The checks the agency wrote for its charges and bookings: every version with its dates, whether it is a draft, and how many open charges it stops or warns about now.', input: z.object({}),
  run: async (ctx) => {
    const counts = await query<{ code: string; n: number }>(`select f->>'code' as code, count(*)::int as n from o_service_line t, jsonb_array_elements(coalesce(t.check_results->'findings', '[]'::jsonb)) f where t.agency_id = $1 and t.deleted_at is null and ${OPEN} and f->>'code' like 'agency_rule:%' group by 1`, [ctx.agency.id]);
    const day = today(ctx); const list = await all(ctx);
    return {
      rules: list.map((r) => ({ ...r, tested: r.tested ? { at: r.tested.at, by: r.tested.by, tried: r.tested.tried, met: r.tested.met, current: usable(r, testKey(r)) } : null, charges: counts.find((c) => c.code === `agency_rule:${r.id}`)?.n ?? 0,
        state: r.status === 'draft' ? 'draft' : r.effective_to && r.effective_to < day ? 'ended' : r.effective_from && r.effective_from > day ? 'later' : 'on' })), can_edit: EDIT.every((p) => ctx.can(p)),
    };
  },
});
defineAction({
  name: 'check_charge_rule', title: 'Try a billing rule', effect: 'read', permission: EDIT, description: 'Says what a wording would do with the charges of the last 12 months, before it is saved: how many it holds, warns about, sets a value on or lets pass, with examples.',
  input: z.object(wording), run: async (ctx, i) => { const w = await check(ctx, i); return tryOn(ctx, { ...w, id: '', name: '', version: 1, message: '', owner: 'billing' }); },
});
defineAction({
  name: 'save_charge_rule', title: 'Save a draft billing rule', effect: 'change', permission: EDIT, description: 'Adds or changes the draft of a rule of the agency’s own: when every condition is true, a charge or booking is stopped, warned about, asked for a field, or gets a value. A draft checks nothing. A published version cannot be changed: make a new version.',
  input: z.object({ id: z.uuid().nullish().describe('The draft to change; leave out to add a rule.'), name: z.string().trim().min(1, 'Name is required.').max(80).describe('Its name.'), ...wording, message: z.string().trim().min(5, 'Say what to do.').max(300).describe('What the person who fixes it reads.'), owner: z.enum(Object.keys(RULE_OWNERS) as [RuleOwner, ...RuleOwner[]]).describe('Who fixes it.') }),
  run: async (ctx, i) => {
    const w = await check(ctx, i); const before = i.id ? await one(ctx, i.id) : null; if (before && before.status !== 'draft') throw badRequest('This version is published and cannot be changed. Make a new version.');
    const [twin] = await query(`select 1 from billing_check where agency_id = $1 and lower(name) = lower($2) and rule_id is distinct from $3::uuid`, [ctx.agency.id, i.name, before?.rule_id ?? null]); if (twin) throw fieldError('name', 'Another rule has this name.');
    const v = [i.name, w.category, JSON.stringify(w.applies), JSON.stringify(w.conditions), w.level, w.field, w.value, w.hold_reason, w.effective_from, w.effective_to, i.message, i.owner, ctx.user.id, now()];
    const [saved] = before
      ? await query<{ id: string }>(`update billing_check set name = $3, category = $4, applies = $5::jsonb, conditions = $6::jsonb, level = $7, field = $8, value = $9, hold_reason = $10, effective_from = $11, effective_to = $12, message = $13, owner = $14, updated_by = $15, updated_at = $16 where agency_id = $1 and id = $2 and status = 'draft' returning id`, [ctx.agency.id, before.id, ...v])
      : await query<{ id: string }>(`with new as (select gen_random_uuid() as id) insert into billing_check (agency_id, id, rule_id, version, status, active, name, category, applies, conditions, level, field, value, hold_reason, effective_from, effective_to, message, owner, updated_by, updated_at, created_by, created_at)
          select $1, new.id, new.id, 1, 'draft', false, $2,$3,$4::jsonb,$5::jsonb,$6,$7,$8,$9,$10::date,$11::date,$12,$13,$14,$15::timestamptz,$14,$15::timestamptz from new returning id`, [ctx.agency.id, ...v]);
    if (!saved) throw badRequest('This version was published in the meantime.'); await logBilling(ctx, `${before ? 'Changed' : 'Added'} the draft billing rule “${i.name}”`); return { id: saved.id };
  },
});
defineAction({
  name: 'test_charge_rule', title: 'Test a draft billing rule', effect: 'change', permission: EDIT, description: 'Tries a saved draft on the charges of the last 12 months and records the test. Without a test of the present wording it cannot be published. No charge is changed.', input: z.object({ id: ruleId }),
  run: async (ctx, i) => {
    const r = await one(ctx, i.id); if (r.status !== 'draft') throw badRequest('This version is already published.'); const result = await tryOn(ctx, r); const met = result.tried - result.counts.passes - result.counts.other_dates;
    await query(`update billing_check set tested = $3::jsonb where agency_id = $1 and id = $2`, [ctx.agency.id, r.id, JSON.stringify({ key: testKey(r), at: now().toISOString(), by: ctx.user.name, tried: result.tried, met })]); return result;
  },
});
defineAction({
  name: 'publish_charge_rule', title: 'Publish a billing rule', effect: 'final', permission: EDIT, description: 'Puts a tested draft in use from its first day of service. The version before it ends the day before. Open charges it speaks about are checked again.',
  input: z.object({ id: ruleId, effective_from: z.iso.date('First day is required.').describe('First day of service it counts for.'), effective_to: z.iso.date('Enter a date.').nullish().describe('Last day, if known.') }),
  run: async (ctx, i) => {
    if (i.effective_to && i.effective_to < i.effective_from) throw fieldError('effective_to', 'The last day cannot be before the first day.');
    const changed = await atOnce(async () => {
      await query('select pg_advisory_xact_lock(hashtext($1))', [`billing-rule:${ctx.agency.id}`]); const r = await one(ctx, i.id); if (r.status !== 'draft') throw badRequest('This version is already published.');
      if (!usable(r, testKey(r))) throw badRequest('Test this wording first.');
      const before = (await publishedRules(ctx)).filter((p) => p.rule_id === r.rule_id && (!p.effective_to || p.effective_to >= i.effective_from));
      if (before.some((p) => p.effective_from && p.effective_from >= i.effective_from)) throw fieldError('effective_from', `Version ${before.find((p) => p.effective_from && p.effective_from >= i.effective_from)!.version} starts on ${usDay(before.find((p) => p.effective_from && p.effective_from >= i.effective_from)!.effective_from!)}. Choose a later day, or end that version first.`);
      for (const p of before) await query(`update billing_check set effective_to = $3::date, ended_by_name = $4, ended_at = $5, end_reason = $6 where agency_id = $1 and id = $2`, [ctx.agency.id, p.id, addDays(i.effective_from, -1), ctx.user.name, now(), `Replaced by version ${r.version}`]);
      await query(`update billing_check set status = 'published', active = true, effective_from = $3, effective_to = $4, published_by_name = $5, published_at = $6 where agency_id = $1 and id = $2`, [ctx.agency.id, r.id, i.effective_from, i.effective_to ?? null, ctx.user.name, now()]);
      await logBilling(ctx, `Published the billing rule “${r.name}”, version ${r.version}, from ${usDay(i.effective_from)}`); return { rule: await one(ctx, r.id), before };
    });
    return { id: i.id, checked: await recheck(ctx, [...(await carrying(ctx, changed.before.map((p) => p.id))), ...(await touched(ctx, [changed.rule]))]) };
  },
});
defineAction({
  name: 'new_charge_rule_version', title: 'Make a new version of a billing rule', effect: 'change', permission: EDIT, description: 'Copies a published version into a draft with the next number. The published one stays in use until the draft is published.', input: z.object({ id: ruleId }),
  run: async (ctx, i) => {
    const r = await one(ctx, i.id); if (r.status === 'draft') return { id: r.id }; const [draft] = await query<{ id: string }>(`select id from billing_check where agency_id = $1 and rule_id = $2 and status = 'draft'`, [ctx.agency.id, r.rule_id]); if (draft) return { id: draft.id };
    const [made] = await query<{ id: string }>(`insert into billing_check (agency_id, rule_id, version, status, active, name, category, applies, conditions, level, field, value, hold_reason, message, owner, created_by, updated_by, created_at, updated_at)
      select agency_id, rule_id, (select max(version) + 1 from billing_check x where x.agency_id = $1 and x.rule_id = c.rule_id), 'draft', false, name, category, applies, conditions, level, field, value, hold_reason, message, owner, $3, $3, $4, $4 from billing_check c where agency_id = $1 and id = $2 returning id`, [ctx.agency.id, r.id, ctx.user.id, now()]);
    await logBilling(ctx, `Started a new version of the billing rule “${r.name}”`); return { id: made!.id };
  },
});
defineAction({
  name: 'end_charge_rule', title: 'End a billing rule', effect: 'final', permission: EDIT, description: 'Ends a published version after a last day of service. Charges after that day are checked again without it; charges on or before it keep it. With no last day it stops counting for every charge.',
  input: z.object({ id: ruleId, last_day: z.iso.date('Enter a date.').nullish().describe('Last day of service it counts for. Left out: it counts for no charge any more.'), reason: z.string().trim().min(3, 'Reason is required.').max(300).describe('Why it ends.') }),
  run: async (ctx, i) => {
    const r = await one(ctx, i.id); if (r.status !== 'published') throw badRequest('This version is not in use.'); if (r.effective_to && r.effective_to < today(ctx) && (!i.last_day || i.last_day >= r.effective_to)) throw badRequest('This version has already ended.');
    if (i.last_day && r.effective_from && i.last_day < r.effective_from) throw fieldError('last_day', 'The last day cannot be before the first day.');
    // One day before its first day: it is in no day of service, and its history stays.
    const last = i.last_day ?? addDays(r.effective_from ?? '2000-01-02', -1);
    await query(`update billing_check set effective_from = coalesce(effective_from, $7::date), effective_to = $3, ended_by_name = $4, ended_at = $5, end_reason = $6 where agency_id = $1 and id = $2`, [ctx.agency.id, r.id, last, ctx.user.name, now(), i.reason, i.last_day ? null : '2000-01-02']);
    await logBilling(ctx, `Ended the billing rule “${r.name}”, version ${r.version}${i.last_day ? `, after ${usDay(i.last_day)}` : ' for every charge'}: ${i.reason}`); return { checked: await recheck(ctx, await carrying(ctx, [r.id])) };
  },
});
defineAction({
  name: 'remove_charge_rule', title: 'Delete a draft billing rule', effect: 'change', permission: EDIT, description: 'Deletes a draft. A published version is ended instead, so its history stays.', input: z.object({ id: ruleId }),
  run: async (ctx, i) => { const r = await one(ctx, i.id); if (r.status !== 'draft') throw badRequest('A published version is ended, not deleted.'); await query(`delete from billing_check where agency_id = $1 and id = $2 and status = 'draft'`, [ctx.agency.id, i.id]); await logBilling(ctx, `Deleted the draft billing rule “${r.name}”`); return { ok: true }; },
});
