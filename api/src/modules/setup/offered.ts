// Who a template is offered to (CUST-148, CUST-154): roles and programs, each empty for everybody. A role decides what a person sees at all (the record type's own filter); a program decides for whom a template is used.
import { z } from 'zod';
import { query } from '../../db/client.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest } from '../../lib/errors.js';
import { defineAction } from '../../platform/actions.js';
import { tableOf } from '../../platform/ddl.js';
import { openSql } from '../../platform/engine.js';
import { heldIds } from '../../platform/staff-roles.js';

export interface About { memberId?: string | null; episodeId?: string | null }
const list = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : []);

/** For `rowFilter`: a template limited to roles is there for those roles, for whoever wrote it, and for who sets the agency up. */
export const roleOffersSql = (ctx: Ctx, p: (v: unknown) => string): string | null => (ctx.can('setup.customize') || !ctx.membership.id ? null : `(coalesce(jsonb_array_length(case when jsonb_typeof(t.role_ids) = 'array' then t.role_ids end), 0) = 0 or t.role_ids ?| ${p(heldIds(ctx))}::text[] or t.created_by = ${p(ctx.user.id)})`);

/** The programs of the case, or of every open case of the member that this person may open. Null when the work is about nobody yet. */
export async function programsAbout(ctx: Ctx, about: About): Promise<string[] | null> {
  if (!about.memberId && !about.episodeId) return null; const params: unknown[] = [ctx.agency.id, about.episodeId ?? null, about.memberId ?? null];
  const rows = await query<{ program_id: string }>(`select distinct e.program_id::text from o_episode e where e.agency_id = $1 and e.deleted_at is null and e.program_id is not null and (case when $2::uuid is not null then e.id = $2 else e.member_id = $3::uuid and coalesce(e.stage, '') <> 'closed' end) and ${openSql(ctx, 'episode', 'e.id', (v) => `$${params.push(v)}`)}`, params);
  return rows.map((r) => r.program_id);
}
/** A template for certain programs, asked for a member who is in none of them. */
export const fitsProgram = (templatePrograms: unknown, programs: string[] | null): boolean => { const own = list(templatePrograms); return !own.length || programs === null || programs.some((p) => own.includes(p)); };
/** Work that a rule of the agency starts names its template itself, so nothing is asked there. */
export async function assertOffered(ctx: Ctx, template: { program_ids?: unknown }, about: About): Promise<void> {
  if (!ctx.membership.id || !list(template.program_ids).length) return;
  if (!fitsProgram(template.program_ids, await programsAbout(ctx, about))) throw badRequest('This template is for other programs than the member’s. Choose another one.');
}

defineAction({
  name: 'list_templates_for_other_programs', title: 'Templates for other programs', effect: 'read', permission: [],
  description: 'Lists the IDs of the document or task templates that are kept for programs the member is not in. They are left out when a template is chosen for that member.',
  input: z.object({ object: z.enum(['document_template', 'task_template']).describe('Which kind of template.'), member_id: z.uuid().nullable().optional().describe('The member the work is about.'), episode_id: z.uuid().nullable().optional().describe('The case, when it is known.') }),
  run: async (ctx, i) => {
    const programs = await programsAbout(ctx, { memberId: i.member_id, episodeId: i.episode_id }); if (programs === null) return { ids: [] as string[] };
    const rows = await query<{ id: string; program_ids: unknown }>(`select id, program_ids from ${tableOf(i.object)} where agency_id = $1 and deleted_at is null and jsonb_typeof(program_ids) = 'array' and jsonb_array_length(program_ids) > 0`, [ctx.agency.id]);
    return { ids: rows.filter((r) => !fitsProgram(r.program_ids, programs)).map((r) => r.id) };
  },
});
