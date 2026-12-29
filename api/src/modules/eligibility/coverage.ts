// What people do with a coverage besides editing it: stop using it and take it back, confirm it with a check, and answer the Medicare Secondary Payer questions.
import { z } from 'zod';
import { query } from '../../db/client.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, conflict } from '../../lib/errors.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { getRecord, updateRecord } from '../../platform/engine.js';
import { settle } from '../../platform/facts.js';
import { todayOf } from '../clinical/common.js';
import { now } from '../../lib/clock.js';
import { currentSql, finishedSql, serviceDaySql, VERIFIED } from './latest.js';

const id = z.uuid('Coverage is required.').describe('The coverage.');
async function setStatus(ctx: Ctx, coverageId: string, status: 'active' | 'inactive', reason: string) { const c = await getRecord(ctx, 'coverage', coverageId, { audit: false }); if ((c.status ?? 'active') === status) throw conflict(status === 'active' ? 'This coverage is already in use.' : 'This coverage is already inactive.'); await updateRecord(ctx, 'coverage', coverageId, { status }, { reason }); return { coverage_id: coverageId, status }; }
defineAction({ name: 'deactivate_coverage', title: 'Deactivate coverage', effect: 'change', permission: ['coverage.edit'], description: 'The coverage stays on file and is no longer used for checks and new charges. It can be used again later. To record when a plan ended, set the end date instead.', input: z.object({ coverage_id: id, reason: z.string().trim().min(3, 'Reason is required.').max(500).describe('Why it is no longer used.') }), run: (ctx, i) => setStatus(ctx, i.coverage_id, 'inactive', i.reason) });
defineAction({ name: 'reactivate_coverage', title: 'Reactivate coverage', effect: 'change', permission: ['coverage.edit'], description: 'Puts an inactive coverage back in use. It counts as verified only after a new check.', input: z.object({ coverage_id: id }), run: (ctx, i) => setStatus(ctx, i.coverage_id, 'active', 'In use again') });

/** Only a definite answer for this member and payer confirms a coverage: never a test, a refusal, silence, or a check that was corrected (ELIG-017). */
defineAction({
  name: 'mark_coverage_verified', title: 'Mark a coverage as verified', effect: 'change', permission: ['coverage.edit', 'eligibility.run'], description: 'Confirms a coverage with one stored eligibility check that says it is active. The date and result of the check are kept on the coverage.',
  input: z.object({ coverage_id: id, check_id: z.uuid('Check is required.').describe('The eligibility check that proves it.') }),
  run: async (ctx, i) => {
    const c = await getRecord(ctx, 'coverage', i.coverage_id, { audit: false }); const k = await getRecord(ctx, 'eligibility_check', i.check_id, { audit: false }); if (k.member_id !== c.member_id || k.payer_id !== c.payer_id) throw fieldError('check_id', 'Choose a check of this member with this payer.');
    if (k.test_check || k.replaced_by_id || k.status !== 'active' || k.active !== true) throw fieldError('check_id', 'Only a check that says the coverage is active can confirm it.');
    const [newer] = await query<{ number: string }>(`select x.number from o_eligibility_check x where x.agency_id = $1 and x.member_id = $2 and x.payer_id = $3 and (x.coverage_id is null or x.coverage_id = $4) and x.status in ('inactive', 'not_found') and ${finishedSql('x')}
      and exists (select 1 from o_eligibility_check k where k.id = $5 and k.agency_id = x.agency_id and (${serviceDaySql('x')}, x.run_at) > (${serviceDaySql('k')}, k.run_at) and ${serviceDaySql('x')} <= agency_day(x.agency_id, $6::timestamptz)) order by ${currentSql('x')} limit 1`, [ctx.agency.id, c.member_id, c.payer_id, c.id, k.id, now()]);
    if (newer) throw fieldError('check_id', `A newer check (${newer.number}) says that this coverage is not active. Check again first.`);
    await updateRecord(ctx, 'coverage', i.coverage_id, { last_check_id: i.check_id, imported_unverified: false }, { system: true, reason: `Confirmed with check ${String(k.number)}` }); await settle(ctx, VERIFIED, [i.coverage_id]);
    const [saved] = await query<{ on: string }>(`select last_verified_on::text as "on" from o_coverage where id = $1 and agency_id = $2`, [i.coverage_id, ctx.agency.id]); return { coverage_id: i.coverage_id, verified_on: saved!.on };
  },
});

/** The subjects of the CMS Medicare Secondary Payer questionnaire. A yes to any of them means that somebody else may pay before Medicare. */
export const MSP_QUESTIONS = [
  { key: 'work', label: 'Is the illness or injury from work, and is workers’ compensation or another employer program responsible?' }, { key: 'accident', label: 'Is it from an accident that a car, home or liability insurance may pay for?' }, { key: 'black_lung', label: 'Does the member receive Black Lung benefits?' },
  { key: 'government', label: 'Does a research grant or the Department of Veterans Affairs pay for these services?' }, { key: 'own_job', label: 'Does the member have a health plan through their own current job?' }, { key: 'family_job', label: 'Does the member have a health plan through the current job of a spouse or family member?' },
  { key: 'kidney', label: 'Does the member have Medicare because of kidney failure and also have a group health plan?' },
] as const;
defineAction({ name: 'list_medicare_secondary_questions', title: 'See the Medicare Secondary Payer questions', effect: 'read', permission: ['coverage.view'], description: 'The questions about who may pay before Medicare.', input: z.object({}), run: async () => ({ questions: MSP_QUESTIONS }) });
const answer = z.enum(['yes', 'no', 'unknown'], { error: 'Choose an answer.' });
defineAction({
  name: 'save_medicare_secondary_questions', title: 'Record the Medicare Secondary Payer questions', effect: 'change', permission: ['coverage.edit'], description: 'Stores the answers about who may pay before Medicare, with the date and who answered. A yes marks that another payer is primary to Medicare.',
  input: z.object({ coverage_id: id, answered_by: z.string().trim().min(2, 'Respondent is required.').max(160).describe('The member or the person who answered for them.'), answered_on: z.iso.date('Date is required.').describe('The day they answered.'), answers: z.object(Object.fromEntries(MSP_QUESTIONS.map((q) => [q.key, answer.describe(q.label)])) as Record<(typeof MSP_QUESTIONS)[number]['key'], typeof answer>).describe('yes, no or unknown for each question.'), details: z.string().trim().max(2000).nullish().describe('Names and policy numbers of the other payers.') }),
  run: async (ctx, i) => {
    const c = await getRecord(ctx, 'coverage', i.coverage_id, { audit: false }); const [p] = await query<{ type: string }>(`select type from o_payer where id = $1 and agency_id = $2`, [c.payer_id, ctx.agency.id]); if (!p?.type?.startsWith('medicare')) throw badRequest('These questions belong to a Medicare coverage.'); if (i.answered_on > todayOf(ctx)) throw fieldError('answered_on', 'The date cannot be in the future.');
    const yes = Object.values(i.answers).includes('yes'); await updateRecord(ctx, 'coverage', i.coverage_id, { msp_answers: { answers: i.answers, answered_by: i.answered_by, details: i.details ?? null, recorded_by: ctx.user.name }, msp_answered_on: i.answered_on, medicare_secondary: yes }, { system: true, reason: 'Medicare Secondary Payer questions answered' }); return { coverage_id: i.coverage_id, another_payer_first: yes };
  },
});
