// Which value of a rule holds for a program, a health plan and a day. The plan's own value comes first, then the program's value for every plan, then the
// starting value of the catalog. A value of another plan or another program is never used (PROG-007).
import { z } from 'zod';
import { query } from '../../db/client.js';
import { agencyToday } from '../../lib/agency-date.js';
import { usDay } from '../../lib/words.js';
import type { Ctx } from '../../lib/context.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { createRecord, getRecord, updateRecord } from '../../platform/engine.js';
import { recordSetupChange, registerSetupItem } from '../../platform/setup-history.js';
import type { HookContext } from '../../platform/types.js';
import { planNamed } from '../platform-console/registry.js';
import { ruleEntry, ruleText, rulesForType, startOf, type RuleEntry, type RuleLabel } from './rule-catalog.js';

registerSetupItem({ kind: 'program_rule', label: 'Program rule', permission: 'program_rule.edit' });
type Q = HookContext['query'];
export interface RuleValue {
  key: string; label: string; value: string | null; text: string; confirmed: boolean;
  /** Where the value comes from: the plan's own record, the program's record for every plan, or the product's starting value. */
  from: 'plan' | 'program' | 'start'; sourceLabel: RuleLabel | 'AGENCY'; source: string | null; id: string | null; effective_from: string | null; effective_to: string | null; confirmed_on: string | null; confirmed_by: string | null;
}
interface Row { id: string; program_id: string; payer_id: string | null; rule_key: string; value: string | null; status: string; source_document: string | null; source_edition: string | null; source_page: string | null; effective_from: string | null; effective_to: string | null; confirmed_on: string | null; confirmed_by: string | null }

const starting = (e: RuleEntry, type: string | undefined, plan?: string | null, first = startOf(e, type, plan)): RuleValue => ({ key: e.key, label: e.label, value: first.value, text: ruleText(e, first.value), confirmed: false, from: 'start', sourceLabel: first.label, source: first.source, id: null, effective_from: null, effective_to: null, confirmed_on: null, confirmed_by: null });
const recorded = (e: RuleEntry, r: Row): RuleValue => ({
  key: e.key, label: e.label, value: r.value, text: ruleText(e, r.value), confirmed: r.status === 'confirmed', from: r.payer_id ? 'plan' : 'program', sourceLabel: r.status === 'confirmed' ? 'PLAN' : 'AGENCY',
  source: [r.source_document, r.source_edition, r.source_page && (/^\d/.test(r.source_page) ? `page ${r.source_page}` : r.source_page)].filter(Boolean).join(', ') || null, id: r.id, effective_from: r.effective_from, effective_to: r.effective_to, confirmed_on: r.confirmed_on, confirmed_by: r.confirmed_by,
});
const COLUMNS = `r.id, r.program_id, r.payer_id, r.rule_key, r.value, r.status, r.source_document, r.source_edition, r.source_page, to_char(r.effective_from, 'YYYY-MM-DD') as effective_from, to_char(r.effective_to, 'YYYY-MM-DD') as effective_to, to_char(r.confirmed_on, 'YYYY-MM-DD') as confirmed_on, r.confirmed_by`;

/** Every rule of a program for one plan (or for every plan) on a day. */
export async function rulesOn(q: Q, agencyId: string, programId: string, payerId: string | null, on: string): Promise<RuleValue[]> {
  const [program] = await q<{ type: string }>(`select type from o_program where id = $1 and agency_id = $2`, [programId, agencyId]);
  const rows = await q<Row>(`select ${COLUMNS} from o_program_rule r where r.agency_id = $1 and r.program_id = $2 and r.deleted_at is null and (r.payer_id is null or r.payer_id = $3::uuid) and (r.effective_from is null or r.effective_from <= $4::date) and (r.effective_to is null or r.effective_to >= $4::date)`, [agencyId, programId, payerId, on]);
  const [payer] = payerId ? await q<{ name: string; short_name: string | null }>(`select name, short_name from o_payer where id = $1 and agency_id = $2`, [payerId, agencyId]) : []; const plan = payer ? planNamed(payer.name, payer.short_name) : null;
  return rulesForType(program?.type).map((e) => { const own = rows.find((r) => r.rule_key === e.key && r.payer_id) ?? rows.find((r) => r.rule_key === e.key); return own ? recorded(e, own) : starting(e, program?.type, plan); });
}
/** One rule. Null when the program has no such rule: nothing is borrowed from another program. */
export async function ruleFor(q: Q, agencyId: string, at: Record<string, unknown> | { program_id?: unknown; payer_id?: unknown }, key: string, on: string): Promise<RuleValue | null> {
  if (!at.program_id) return null;
  return (await rulesOn(q, agencyId, String(at.program_id), at.payer_id ? String(at.payer_id) : null, on)).find((r) => r.key === key) ?? null;
}
export const ruleNumber = (rule: RuleValue | null): number | null => (rule?.value === null || rule?.value === undefined || rule.value === '' ? null : Number(rule.value));

/** The rules page of a program: each rule with the value in effect for the chosen plan, and the plans that differ. */
export async function programRules(ctx: Ctx, programId: string, payerId: string | null) {
  const program = await getRecord(ctx, 'program', programId); const today = agencyToday(ctx); const rules = await rulesOn(query, ctx.agency.id, programId, payerId, today);
  const later = await query<Row>(`select ${COLUMNS} from o_program_rule r where r.agency_id = $1 and r.program_id = $2 and r.deleted_at is null and r.payer_id is not distinct from $3::uuid and r.effective_from > $4::date order by r.effective_from`, [ctx.agency.id, programId, payerId, today]);
  const entries = rulesForType(program.type as string);
  // The plans to choose from, those with open cases in this program first, and how many rules each has of its own.
  const plans = await query<{ id: string; name: string; cases: number; own: number }>(
    `select p.id, p.name, (select count(*)::int from o_episode e where e.agency_id = p.agency_id and e.program_id = $2 and e.payer_id = p.id and e.deleted_at is null and coalesce(e.stage, 'referral') <> 'closed') as cases,
            (select count(distinct r.rule_key)::int from o_program_rule r where r.agency_id = p.agency_id and r.program_id = $2 and r.payer_id = p.id and r.deleted_at is null and (r.effective_to is null or r.effective_to >= $3::date)) as own
       from o_payer p where p.agency_id = $1 and p.deleted_at is null and coalesce(p.status, 'active') = 'active' and p.type <> 'self_pay' order by cases desc, own desc, p.name`, [ctx.agency.id, programId, today]);
  return {
    program: { id: program.id, name: program.name, type: program.type }, plans, today, can_edit: ctx.can('program_rule.edit'),
    rules: rules.map((r) => { const e = ruleEntry(r.key)!; return { ...r, group: e.group, type: e.type, unit: e.unit ?? null, choices: e.choices ?? null, min: e.min ?? null, max: e.max ?? null, next: later.filter((l) => l.rule_key === r.key).map((l) => ({ id: l.id, value: ruleText(e, l.value), from: l.effective_from }))[0] ?? null }; }),
    open: entries.length ? rules.filter((r) => !r.confirmed).length : 0,
  };
}

defineAction({
  name: 'show_program_rules', title: 'View program rules', effect: 'read', permission: ['program_rule.view'], description: 'The rules of a program for one health plan, each with its source and whether the plan confirmed it.',
  input: z.object({ program_id: z.uuid('Program is required.').describe('The program.'), payer_id: z.uuid().nullish().describe('The health plan. Leave out for the values that hold for every plan.') }),
  run: (ctx, i) => programRules(ctx, i.program_id, i.payer_id ?? null),
});
defineAction({
  name: 'set_program_rule', title: 'Set program rule', effect: 'change', permission: ['program_rule.edit'], description: 'Sets the value of one rule for a program and a health plan. A confirmed value needs the document it comes from. With a later start date the current value stays in effect until the day before.',
  input: z.object({
    program_id: z.uuid('Program is required.').describe('The program.'), payer_id: z.uuid().nullish().describe('The health plan. Leave out for every plan.'), rule_key: z.string().min(1).describe('The rule, from show_program_rules.'), value: z.string().trim().max(60).nullish().describe('The new value: a whole number, yes or no, or one of the listed choices.'),
    confirmed: z.boolean().default(false).describe('True only when the plan or the law says so in a document.'), source_document: z.string().trim().max(200).nullish().describe('The document.'), source_edition: z.string().trim().max(80).nullish().describe('Its edition or date.'), source_page: z.string().trim().max(80).nullish().describe('Page or section.'),
    effective_from: z.iso.date().nullish().describe('The first day the value holds. Leave out for today.'), notes: z.string().trim().max(1000).nullish().describe('Notes.'),
  }),
  run: async (ctx, i) => {
    const entry = ruleEntry(i.rule_key); if (!entry) throw fieldError('rule_key', 'Rule is required.'); if (i.confirmed && !i.source_document) throw fieldError('source_document', 'Source document is required for a confirmed rule.');
    const today = agencyToday(ctx); const from = i.effective_from ?? today;
    const [at] = await query<Row>(`select ${COLUMNS} from o_program_rule r where r.agency_id = $1 and r.program_id = $2 and r.payer_id is not distinct from $3::uuid and r.rule_key = $4 and r.deleted_at is null and (r.effective_to is null or r.effective_to >= $5::date) and (r.effective_from is null or r.effective_from <= $5::date)`, [ctx.agency.id, i.program_id, i.payer_id ?? null, i.rule_key, from]);
    const values = { value: i.value ?? null, status: i.confirmed ? 'confirmed' : 'not_confirmed', source_document: i.source_document ?? null, source_edition: i.source_edition ?? null, source_page: i.source_page ?? null, notes: i.notes ?? null };
    // The same value with a new source or confirmation, or a new value from the day the old one began, is a correction. A later day keeps the old value on file up to the day before, so that work done under it can still be explained.
    const [names] = await query<{ program: string; plan: string | null }>(`select name as program, (select name from o_payer where id = $3 and agency_id = $1) as plan from o_program where id = $2 and agency_id = $1`, [ctx.agency.id, i.program_id, i.payer_id ?? null]);
    const said = (r: Pick<Row, 'value' | 'status' | 'source_document' | 'source_edition' | 'source_page'>, start: string | null) => ({ Value: ruleText(entry, r.value), Confirmed: r.status === 'confirmed' ? 'Yes' : 'No', Source: [r.source_document, r.source_edition, r.source_page].filter(Boolean).join(', '), 'In effect from': start ? usDay(start) : 'The beginning' });
    // The rule's own page keeps every value with its dates; the setup history shows it beside everything else that was set up (PROG-029).
    const keep = (start: string | null) => recordSetupChange(ctx, { kind: 'program_rule', item: `${i.program_id}:${i.payer_id ?? 'every'}:${i.rule_key}`, label: `${names?.program ?? 'Program'}: ${entry.label}${names?.plan ? ` (${names.plan})` : ''}`, before: at ? said(at, at.effective_from) : null, after: said(values, start), note: i.notes ?? null });
    if (at && (at.effective_from === from || (!i.effective_from && at.value === (i.value ?? null)))) { const { id } = await updateRecord(ctx, 'program_rule', at.id, values); await keep(at.effective_from); return { id }; }
    if (at) { const before = new Date(`${from}T12:00:00Z`); before.setUTCDate(before.getUTCDate() - 1); await updateRecord(ctx, 'program_rule', at.id, { effective_to: before.toISOString().slice(0, 10) }, { reason: 'A new value follows' }); }
    const { id } = await createRecord(ctx, 'program_rule', { program_id: i.program_id, payer_id: i.payer_id ?? null, rule_key: i.rule_key, effective_from: from, effective_to: at?.effective_to ?? null, ...values }); await keep(from); return { id };
  },
});

/** Every value one rule has had for a plan (or for every plan): what it was, for which days, from which document, and who changed it when. A correction of a value keeps the old one here. */
async function ruleHistory(ctx: Ctx, programId: string, payerId: string | null, key: string) {
  const entry = ruleEntry(key); if (!entry) throw fieldError('rule_key', 'Rule is required.'); await getRecord(ctx, 'program', programId);
  const rows = await query<Row & { notes: string | null }>(`select ${COLUMNS}, r.notes from o_program_rule r where r.agency_id = $1 and r.program_id = $2 and r.payer_id is not distinct from $3::uuid and r.rule_key = $4 and r.deleted_at is null order by r.effective_from desc nulls last, r.created_at desc`, [ctx.agency.id, programId, payerId, key]);
  const changes = await query<{ at: Date; by: string | null; record_id: string; action: string; changes: Record<string, { from: unknown; to: unknown }> | null; now: string | null }>(
    `select a.at, a.user_name as by, a.record_id, a.action, a.changes, r.value as now from audit_log a join o_program_rule r on r.id::text = a.record_id::text
      where a.agency_id = $1 and a.object = 'program_rule' and a.action in ('create', 'update', 'delete') and r.agency_id = $1 and r.program_id = $2 and r.payer_id is not distinct from $3::uuid and r.rule_key = $4 order by a.at desc, a.id desc limit 100`, [ctx.agency.id, programId, payerId, key]);
  // The entry for a new record holds no values: what it began with is what the first later change replaced, or the value it still has.
  const began = (c: (typeof changes)[number]) => { const first = [...changes].reverse().find((x) => x.record_id === c.record_id && x.changes?.value); return first ? first.changes!.value!.from : c.now; };
  return {
    values: rows.map((r) => ({ id: r.id, raw: r.value, value: ruleText(entry, r.value), confirmed: r.status === 'confirmed', source_document: r.source_document, source_edition: r.source_edition, source_page: r.source_page, from: r.effective_from, to: r.effective_to, notes: r.notes })),
    changes: changes.flatMap((c) => {
      const was = (k: string) => c.changes?.[k]; const say = (v: unknown) => ruleText(entry, v === null || v === undefined ? null : String(v)); const value = was('value'); const status = was('status');
      const what = c.action === 'delete' ? 'Removed' : c.action === 'create' ? `Set to ${say(began(c))}` : [value && `Changed from ${say(value.from)} to ${say(value.to)}`, status && (status.to === 'confirmed' ? 'Confirmed' : 'No longer confirmed'), was('effective_to') && (was('effective_to')!.to ? `Ends on ${usDay(String(was('effective_to')!.to).slice(0, 10))}` : 'End date removed'), !value && !status && !was('effective_to') && 'Source or notes changed'].filter(Boolean).join('. ');
      return what ? [{ at: c.at, by: c.by, what }] : [];
    }),
  };
}
defineAction({
  name: 'show_program_rule_history', title: 'View rule history', effect: 'read', permission: ['program_rule.view'], description: 'Every value one rule of a program has had for a health plan, with its dates and source, and who changed it.',
  input: z.object({ program_id: z.uuid('Program is required.').describe('The program.'), payer_id: z.uuid().nullish().describe('The health plan. Leave out for the value that holds for every plan.'), rule_key: z.string().min(1).describe('The rule, from show_program_rules.') }),
  run: (ctx, i) => ruleHistory(ctx, i.program_id, i.payer_id ?? null, i.rule_key),
});
