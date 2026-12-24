// Who confirms identity: who merges two records of one person and decides a doubtful match (MEMB-231). A program may name
// the roles that do it, like the roles that review eligibility; a program that names none leaves it to the permission.
import { z } from 'zod';
import { query } from '../../db/client.js';
import type { Ctx } from '../../lib/context.js';
import { defineAction } from '../../platform/actions.js';
import { hasRole } from '../../platform/by-role.js';
import { heldIds } from '../../platform/staff-roles.js';

/** The steward roles of the programs these members have a case in; of every program when no members are given. */
async function namedRoles(ctx: Ctx, memberIds: string[] | null): Promise<string[]> {
  const rows = await query<{ roles: string[] | null }>(`select steward_role_ids as roles from o_program p where p.agency_id = $1 and p.deleted_at is null
    and ($2::uuid[] is null or exists (select 1 from o_episode e where e.agency_id = $1 and e.program_id = p.id and e.member_id = any($2::uuid[]) and e.deleted_at is null))`, [ctx.agency.id, memberIds]);
  return [...new Set(rows.flatMap((r) => r.roles ?? []))];
}

export async function mayMergeMembers(ctx: Ctx, memberIds: string[]): Promise<boolean> {
  const named = await namedRoles(ctx, memberIds);
  return named.length ? hasRole(ctx, 'agency_admin') || heldIds(ctx).some((r) => named.includes(r)) : ctx.can('data.merge_members');
}

defineAction({
  name: 'get_member_merge_access', title: 'Check who may merge member records', effect: 'read', permission: ['member.view'], description: 'Whether your role may merge two member records, by your permissions or because a program names it.', input: z.object({}),
  run: async (ctx) => ({ may: ctx.can('data.merge_members') || (await namedRoles(ctx, null)).some((r) => heldIds(ctx).includes(r)) }),
});
