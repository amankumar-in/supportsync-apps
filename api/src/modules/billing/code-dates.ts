// The published codes an agency chooses from: a code outside its dates is refused for a service of that day (CUST-050), and a code the agency does not use
// can be left out of its lists (CUST-055). A hidden code keeps its meaning and stays valid: old records, claims and files that carry it are untouched.
import { z } from 'zod';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { usDay } from '../../lib/words.js';
import { registerDdl } from '../../platform/ddl.js';
import { registerHiddenOptions } from '../../platform/hidden-options.js';
import { recordSetupChange, registerSetupItem } from '../../platform/setup-history.js';
import { codeOn, codeProblem } from '../clinical/icd10.js';
import { defineAction, fieldError } from './access.js';
import { CODE_SETS, codeListed, primeCodeSets } from './code-sets.js';
import { isoDate, rows, type Row } from './store.js';

registerSetupItem({ kind: 'code_table', label: 'Code table', permission: 'setup.agency' });

registerDdl(`create table if not exists hidden_code (agency_id uuid not null references agency(id) on delete cascade, code_set text not null, code text not null, hidden_by text, hidden_at timestamptz not null, primary key (agency_id, code_set, code))`);

export const DIAGNOSES = 'icd10';
/** Lists of the record screens that hold the codes of a published set. */
const LISTS: Record<string, string> = { place_of_service: 'place_of_service' };
registerHiddenOptions(async (agencyId) => {
  const found = await query<{ code_set: string; code: string }>(`select code_set, code from hidden_code where agency_id = $1 and code_set = any($2)`, [agencyId, Object.keys(LISTS)]);
  const by = new Map<string, Set<string>>(); for (const r of found) { const key = LISTS[r.code_set]!; by.set(key, (by.get(key) ?? new Set()).add(r.code)); } return by;
});
export const hiddenCodes = async (agencyId: string, set: string): Promise<Set<string>> => new Set((await query<{ code: string }>(`select code from hidden_code where agency_id = $1 and code_set = $2`, [agencyId, set])).map((r) => r.code));

defineAction({
  name: 'hide_code', title: 'Hide or show a code', effect: 'change', permission: ['setup.agency', 'service_code.edit'], description: 'Leaves a published code out of the lists staff choose from, or puts it back. Its meaning and every record that has it stay as they are.',
  input: z.object({ set: z.enum([DIAGNOSES, ...CODE_SETS.map((s) => s.key)] as [string, ...string[]]).describe('The code table, such as place_of_service, or icd10 for diagnoses.'), code: z.string().trim().min(1, 'Code is required.').max(12).describe('The code.'), hidden: z.boolean().describe('true hides it, false shows it again.') }),
  run: async (ctx, i) => {
    const code = i.code.toUpperCase(); const was = (await hiddenCodes(ctx.agency.id, i.set)).has(code); if (was === i.hidden) return { code, hidden: i.hidden };
    if (i.hidden) await query(`insert into hidden_code (agency_id, code_set, code, hidden_by, hidden_at) values ($1,$2,$3,$4,$5) on conflict do nothing`, [ctx.agency.id, i.set, code, ctx.user.id, now()]);
    else await query(`delete from hidden_code where agency_id = $1 and code_set = $2 and code = $3`, [ctx.agency.id, i.set, code]);
    const label = i.set === DIAGNOSES ? 'Diagnosis codes (ICD-10-CM)' : CODE_SETS.find((s) => s.key === i.set)!.label;
    await recordSetupChange(ctx, { kind: 'code_table', item: `${i.set}:${code}`, label: `${label}: ${code}`, before: { hidden: was }, after: { hidden: i.hidden } });
    return { code, hidden: i.hidden };
  },
});

export interface ChosenCodes { code: string | null; modifiers: string[]; place: string | null; diagnoses: string[] }
/** Refuses a code a person chose for a service of a day on which it does not count. A table nobody loaded says nothing, so nothing is refused by it. */
export async function refuseOutside(ctx: Ctx, date: string, c: ChosenCodes): Promise<void> {
  const day = usDay(date); await primeCodeSets(ctx.agency.id);
  if (c.code) {
    const mine = (await rows<Row>(ctx, 'service_code', `upper(t.code) = $2 and coalesce(t.status, '') <> 'inactive'`, [c.code])).map((r) => ({ from: isoDate(r.effective_from), to: isoDate(r.effective_to) }));
    if (mine.length && !mine.some((r) => (!r.from || r.from <= date) && (!r.to || r.to >= date))) {
      const { from, to } = mine[0]!; throw fieldError('service_code', from && from > date ? `${c.code} starts on ${usDay(from)}, after the date of service.` : `${c.code} ended on ${usDay(to!)}, before the date of service.`);
    }
    if (codeListed(ctx.agency.id, /^[A-V]\d{4}$/.test(c.code) ? 'hcpcs' : 'cpt', c.code, date) === false) throw fieldError('service_code', `${c.code} is not in the procedure codes in use on ${day}.`);
  }
  const mod = c.modifiers.find((m) => codeListed(ctx.agency.id, 'modifier', m, date) === false); if (mod) throw fieldError('modifiers', `${mod} is not in the modifiers in use on ${day}.`);
  if (c.place && codeListed(ctx.agency.id, 'place_of_service', c.place, date) === false) throw fieldError('place_of_service', `${c.place} is not in the places of service in use on ${day}.`);
  for (const raw of c.diagnoses) { const dx = raw.trim().toUpperCase(); if (dx && !(await codeOn(dx, date))) throw fieldError('diagnoses', (await codeProblem(dx, date)) ?? `${dx} is not in use on ${day}.`); }
}
