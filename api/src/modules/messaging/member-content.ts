// Who reads what is said in a conversation about a member. Billing does not by default (minimum necessary); an agency gives it per role.
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';

/** The SQL that keeps member conversations from a role without the permission, on the conversation table `t`. Null when nothing is kept from it.
 *  A person still reads a conversation they were brought into. What came to a colleague's own mailbox stays theirs, unless access was approved (COMM-276). */
export function memberContentSql(ctx: Ctx, param: (value: unknown) => string): string | null {
  const me = param(ctx.user.id); const at = param(now());
  const own = `(t.private_to is null or t.private_to = ${me} or t.assignee_id = ${me} or exists (select 1 from msg_participant op where op.thread_id = t.id and op.user_id = ${me}) or exists (select 1 from msg_private_access pa where pa.agency_id = t.agency_id and pa.owner_id = t.private_to and pa.user_id = ${me} and pa.approved and pa.ends_at > ${at}))`;
  if (ctx.can('messaging.members')) return own;
  return `${own} and (t.member_id is null or t.assignee_id = ${me} or t.created_by = ${me} or exists (select 1 from msg_participant vp where vp.thread_id = t.id and vp.user_id = ${me}))`;
}
