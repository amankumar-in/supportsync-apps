// An agency's own eligibility categories for a program other than ECM (MEMB-131): which criteria passed and which did
// not, each marked by a person, and an override by a named reviewer with a reason. ECM keeps the state's tables
// (criteria.ts). Precedent: an eligibility screening with determination and override in a human services case system.
import { isTraineeRole } from '../../platform/trainee-grants.js';
import { heldIds } from '../../platform/staff-roles.js';
import { z } from 'zod';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import { badRequest, forbidden } from '../../lib/errors.js';
import type { Ctx } from '../../lib/context.js';
import { defineAction } from '../../platform/actions.js';
import { getRecord, updateRecord } from '../../platform/engine.js';
import type { RecordRow } from '../../platform/types.js';
import { assistantScope } from '../assistant/scope.js';
import { isEcmType } from '../casework/program-rules.js';

interface Mark { met: boolean; by: string; byName: string; at: string }
interface Override { by: string; byName: string; at: string; reason: string }

const mapOf = <T>(v: unknown) => (v && typeof v === 'object' ? v : {}) as Record<string, T>;

/** Lines of "Category: criterion". A line without a colon belongs to the category "Eligibility". */
export function categoriesOf(text: unknown): Array<{ name: string; items: string[] }> {
  const out = new Map<string, string[]>();
  for (const line of String(text ?? '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean)) {
    const at = line.indexOf(':'); const name = at > 0 ? line.slice(0, at).trim() : 'Eligibility'; const item = at > 0 ? line.slice(at + 1).trim() : line;
    if (item) out.set(name, [...(out.get(name) ?? []), item]);
  }
  return [...out].map(([name, items]) => ({ name, items }));
}

async function view(ctx: Ctx, r: RecordRow) {
  const [p] = r.program_id ? await query<{ type: string; criteria: string | null; reviewers: string[] | null }>(`select type, eligibility_criteria as criteria, reviewer_role_ids as reviewers from o_program where agency_id = $1 and id = $2`, [ctx.agency.id, r.program_id]) : [];
  const categories = p && !isEcmType(p.type) ? categoriesOf(p.criteria) : [];
  const marks = mapOf<Mark>(r.program_criteria);
  // Without reviewer roles on the program, a supervisor or administrator overrides.
  const reviewers = p?.reviewers ?? [];
  const mayOverride = reviewers.length ? heldIds(ctx).some((r) => reviewers.includes(r)) : ['supervisor', 'agency_admin'].includes(ctx.role.key ?? '');
  return {
    categories: categories.map((c) => {
      const items = c.items.map((text) => ({ key: `${c.name}: ${text}`, text, mark: marks[`${c.name}: ${text}`] ?? null }));
      return { name: c.name, items, result: items.some((i) => i.mark?.met === false) ? 'not_met' as const : items.every((i) => i.mark?.met) ? 'met' as const : 'open' as const };
    }),
    override: (r.program_eligibility_override as Override | null) ?? null, may_override: mayOverride,
  };
}

async function forMark(ctx: Ctx, id: string): Promise<RecordRow> {
  if (assistantScope()) throw forbidden('A person marks eligibility. Open the referral and do it there.');
  if (isTraineeRole(ctx.role)) throw forbidden('A trainee cannot mark eligibility.');
  return getRecord(ctx, 'referral', id);
}

const referralId = z.uuid('Referral is required.').describe('The referral.');
const save = (ctx: Ctx, id: string, patch: Record<string, unknown>, reason: string) => updateRecord(ctx, 'referral', id, patch, { system: true, reason });

defineAction({
  name: 'get_program_criteria', title: 'Read the program’s eligibility criteria on a referral', effect: 'read', permission: ['referral.view'],
  description: 'The agency’s own categories and criteria for the referral’s program, with what was marked and any override.',
  input: z.object({ referral_id: referralId }),
  run: async (ctx, i) => view(ctx, await getRecord(ctx, 'referral', i.referral_id)),
});

defineAction({
  name: 'mark_program_criterion', title: 'Mark a program eligibility criterion', effect: 'change', permission: ['referral.edit'],
  description: 'Marks one of the program’s criteria as met, not met or blank, in your name.',
  input: z.object({ referral_id: referralId, criterion: z.string().describe('The criterion’s key.'), met: z.boolean().nullable().describe('Met, not met, or null to clear it.') }),
  run: async (ctx, i) => {
    const r = await forMark(ctx, i.referral_id);
    if (!(await view(ctx, r)).categories.some((c) => c.items.some((x) => x.key === i.criterion))) throw badRequest('That criterion is not on this program.');
    const marks = { ...mapOf<Mark>(r.program_criteria) };
    if (i.met === null) delete marks[i.criterion]; else marks[i.criterion] = { met: i.met, by: ctx.user.id, byName: ctx.user.name, at: now().toISOString() };
    // An override was about the marks as they stood.
    return view(ctx, await save(ctx, r.id, { program_criteria: marks, program_eligibility_override: null }, `Eligibility criterion marked: ${i.criterion}`.slice(0, 200)));
  },
});

defineAction({
  name: 'override_program_eligibility', title: 'Override the program eligibility result', effect: 'final', permission: ['referral.edit'],
  description: 'Accepts the referral as eligible for the program although not every criterion is met, in your name with a reason.',
  input: z.object({ referral_id: referralId, reason: z.string().trim().min(1, 'Say why.').max(1000).describe('Why.') }),
  run: async (ctx, i) => {
    const r = await forMark(ctx, i.referral_id);
    const v = await view(ctx, r);
    if (!v.may_override) throw forbidden('Only a reviewer of this program may override.');
    if (!v.categories.length || v.categories.every((c) => c.result === 'met')) throw badRequest('There is nothing to override.');
    return view(ctx, await save(ctx, r.id, { program_eligibility_override: { by: ctx.user.id, byName: ctx.user.name, at: now().toISOString(), reason: i.reason } }, 'Program eligibility overridden'));
  },
});
