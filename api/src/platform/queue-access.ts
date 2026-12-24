/** Queues whose records this person sees: their members, the owner and backup owner, and the supervisor of any of them. */
export const myQueuesSql = (agency: string, me: string) => `(select q.id from o_task_queue q where q.agency_id = ${agency} and q.deleted_at is null and (q.owner_id = ${me} or q.backup_user_id = ${me}
  or coalesce(q.member_ids, '[]'::jsonb) ? ${me} or exists (select 1 from staff_account s where s.agency_id = q.agency_id and s.supervisor_user_id = ${me} and (coalesce(q.member_ids, '[]'::jsonb) ? s.user_id or s.user_id = q.owner_id))))`;

