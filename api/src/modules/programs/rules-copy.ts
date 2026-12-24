// The rule list of one health plan as the start for another (PROG-254). Across plans only the list travels: each rule stands there without a value, as not yet researched,
// so that no number, form, route or contact of one plan is ever read as the rule of another.
import { z } from 'zod';
import { query, transaction } from '../../db/client.js';
import { agencyToday } from '../../lib/agency-date.js';
import type { Ctx } from '../../lib/context.js';
import { conflict } from '../../lib/errors.js';
import { count } from '../../lib/words.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { createRecord, getRecord } from '../../platform/engine.js';
import { recordSetupChange } from '../../platform/setup-history.js';
import { ruleEntry } from './rule-catalog.js';

defineAction({
  name: 'copy_rule_list', title: 'Copy rule list', effect: 'change', permission: ['program_rule.edit'],
  description: 'Adds the rules that another health plan has in this program to a health plan, without their values. Each one shows as not yet researched until the plan’s own answer is recorded.',
  input: z.object({ program_id: z.uuid('Program is required.').describe('The program.'), from_payer_id: z.uuid('Copy from is required.').describe('The health plan whose list of rules is copied.'), to_payer_id: z.uuid('Health plan is required.').describe('The health plan that gets the list.') }),
  run: async (ctx: Ctx, i: { program_id: string; from_payer_id: string; to_payer_id: string }) => {
    if (i.from_payer_id === i.to_payer_id) throw fieldError('from_payer_id', 'Choose another health plan.');
    const program = await getRecord(ctx, 'program', i.program_id); const from = await getRecord(ctx, 'payer', i.from_payer_id); const to = await getRecord(ctx, 'payer', i.to_payer_id); const today = agencyToday(ctx);
    const keys = async (payer: string) => new Set((await query<{ rule_key: string }>(`select distinct rule_key from o_program_rule where agency_id = $1 and program_id = $2 and payer_id = $3 and deleted_at is null and (effective_to is null or effective_to >= $4::date)`, [ctx.agency.id, i.program_id, payer, today])).map((r) => r.rule_key));
    const [theirs, own] = [await keys(i.from_payer_id), await keys(i.to_payer_id)]; const missing = [...theirs].filter((k) => !own.has(k) && ruleEntry(k));
    if (!missing.length) throw conflict(theirs.size ? `${String(to.name)} already has every rule of ${String(from.name)}.` : `${String(from.name)} has no rules of its own in this program.`);
    await transaction(async () => { for (const key of missing) await createRecord(ctx, 'program_rule', { program_id: i.program_id, payer_id: i.to_payer_id, rule_key: key, value: null, status: 'not_confirmed', effective_from: today }); });
    await recordSetupChange(ctx, { kind: 'program_rule', item: `${i.program_id}:${i.to_payer_id}:list`, label: `${String(program.name)}: rules to research (${String(to.name)})`, before: null, after: { Rules: missing.map((k) => ruleEntry(k)!.label).join(', '), 'List taken from': String(from.name) } });
    return { added: missing.length, message: `${count(missing.length, 'rule')} added. None has a value yet.` };
  },
});
