// A sentence the product wrote names the member. When the name they go by changes, the sentences of their open tasks change with it, so that one row never holds two names. What a person typed stays.
import { query } from '../../db/client.js';
import { inAgency } from '../../db/scope.js';
import type { Ctx } from '../../lib/context.js';
import { onRecordEvent, updateRecord } from '../../platform/engine.js';
import { calledName, calledNameSql } from '../../platform/member-name.js';

const NAMES = ['first_name', 'preferred_name', 'last_name'] as const;
type Names = Partial<Record<(typeof NAMES)[number], string | null>>;
const whole = (name: string) => new RegExp(`(?<![\\p{L}\\p{N}])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}-])`, 'gu');

/** The sentence with the name of today in place of an earlier one. */
export const renamed = (sentence: string, earlier: string[], today: string): string => earlier.filter((n) => n && n !== today && /\s/.test(n)).reduce((words, n) => words.replace(whole(n), () => today), sentence);

async function nameToday(ctx: Ctx, memberId: string | null, earlier: string[]): Promise<void> {
  const open = await query<{ id: string; subject: string; legal: string; called: string | null }>(`select t.id, t.subject, concat_ws(' ', btrim(m.first_name), btrim(m.last_name)) as legal, ${calledNameSql('m')} as called from o_task t join o_member m on m.id = t.member_id and m.agency_id = t.agency_id
    where t.agency_id = $1 and t.source_key is not null and t.deleted_at is null and t.status not in ('done', 'cancelled') and ${memberId ? 't.member_id = $2' : `$2::uuid is null and nullif(btrim(m.preferred_name), '') is not null`}`, [ctx.agency.id, memberId]);
  for (const t of open) { if (!t.called) continue; const subject = renamed(t.subject, [t.legal, ...earlier], t.called).slice(0, 250); if (subject !== t.subject) await updateRecord(ctx, 'task', t.id, { subject }, { system: true, reason: 'The member’s name changed.' }); }
}
/** At the start: tasks that were written before the product used the name somebody goes by. */
export async function namesOnFile(): Promise<void> {
  const { systemCtx } = await import('../workflow/store.js');
  for (const a of await query<{ id: string }>(`select id from agency where coalesce(status, 'active') = 'active' order by created_at`)) await inAgency(a.id, async () => nameToday(await systemCtx(a.id), null, []));
}
onRecordEvent(async ({ ctx, object, record, previous, changes }) => {
  if (object !== 'member' || !previous || !NAMES.some((n) => changes[n])) return;
  const was = previous as Names; await nameToday(ctx, String(record.id), [calledName(was), calledName({ ...was, preferred_name: null })]);
});
