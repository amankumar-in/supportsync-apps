// The agency's own case statuses in each program: which of the five state engagement values each one counts as, and which status a case may move to from it.
// Precedent: Salesforce path settings and status models in CaseWorthy, where an agency's finer statuses sit on top of the fixed ones reports use (MEMB-145).
import { z } from 'zod';
import { defineAction, fieldError } from '../../platform/actions.js';
import { agencyPicklists, getRecord, updateRecord } from '../../platform/engine.js';
import type { Ctx } from '../../lib/context.js';

export interface CaseStatus { status: string; engagement: string | null; next: string[] }

const listed = async (ctx: Ctx, key: string) => ((await agencyPicklists(ctx.agency.id)).find((l) => l.key === key)?.options ?? []).filter((o) => o.active !== false);
const rowsOf = (program: Record<string, unknown>) => (Array.isArray(program.case_statuses) ? (program.case_statuses as CaseStatus[]) : []);

defineAction({
  name: 'show_case_statuses', title: 'View case statuses', effect: 'read', permission: ['program.view'], description: 'The case statuses of a program: what each one counts as for the state and which statuses a case may move to from it.',
  input: z.object({ program_id: z.uuid('Program is required.').describe('The program.') }),
  run: async (ctx, i) => {
    const program = await getRecord(ctx, 'program', i.program_id); const set = new Map(rowsOf(program).map((r) => [r.status, r]));
    const stages = new Map((await listed(ctx, 'episode_stage')).map((o) => [o.value, o.label])); const statuses = (await listed(ctx, 'episode_sub_status')).map((o) => ({ status: o.value, label: o.label, in_stage: o.in_stage ? stages.get(o.in_stage) ?? null : null, engagement: set.get(o.value)?.engagement ?? null, next: set.get(o.value)?.next ?? [] }));
    return { statuses, engagement: (await listed(ctx, 'engagement_status')).map((o) => ({ value: o.value, label: o.label })), can_edit: ctx.can('program.edit') };
  },
});

defineAction({
  name: 'set_case_status', title: 'Set a case status', effect: 'change', permission: ['program.edit'], description: 'Sets, for one program, what a case status counts as for the state and which statuses a case may move to from it.',
  input: z.object({
    program_id: z.uuid('Program is required.').describe('The program.'), status: z.string().min(1).describe('The case status, from the list “Episode sub-status”.'),
    engagement: z.string().nullish().describe('The state engagement value a case in this status counts as. Leave out to leave the engagement as it is.'),
    next: z.array(z.string()).describe('The statuses a case may move to from this one. Empty means any.'),
  }),
  run: async (ctx, i) => {
    const program = await getRecord(ctx, 'program', i.program_id);
    const known = new Set((await listed(ctx, 'episode_sub_status')).map((o) => o.value));
    if (!known.has(i.status)) throw fieldError('status', 'Choose a status from the list.');
    if (i.next.some((n) => !known.has(n))) throw fieldError('next', 'Choose statuses from the list.');
    if (i.engagement && !(await listed(ctx, 'engagement_status')).some((o) => o.value === i.engagement)) throw fieldError('engagement', 'Choose one of the state engagement values.');
    const rows = rowsOf(program).filter((r) => r.status !== i.status);
    if (i.engagement || i.next.length) rows.push({ status: i.status, engagement: i.engagement ?? null, next: i.next.filter((n) => n !== i.status) });
    await updateRecord(ctx, 'program', i.program_id, { case_statuses: rows }, { system: true });
    return { saved: true };
  },
});
