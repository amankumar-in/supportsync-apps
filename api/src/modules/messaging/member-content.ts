// Who reads what is said in a conversation about a member. Billing does not by default (minimum necessary); an agency gives it per role.
import type { Ctx } from '../../lib/context.js';

/** The SQL that keeps member conversations from a role without the permission, on the conversation table `t`. Null when nothing is kept from it.
 *  A person still reads a conversation they were brought into. */
export function memberContentSql(ctx: Ctx, param: (value: unknown) => string): string | null {
  if (ctx.can('messaging.members')) return null;
  const me = param(ctx.user.id);
  return `(t.member_id is null or t.assignee_id = ${me} or t.created_by = ${me} or exists (select 1 from msg_participant vp where vp.thread_id = t.id and vp.user_id = ${me}))`;
}
