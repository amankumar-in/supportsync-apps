// Two services that may cover the same work. A person looks at it once; nothing is denied or ended by itself.
// ECM beside recuperative care (PROG-040), and community health worker charges on days that turn out to be ECM days, also when the ECM start is entered late or moved back (PROG-037).
import { query } from '../../db/client.js';
import type { Ctx } from '../../lib/context.js';
import { usDay } from '../../lib/words.js';
import { onRecordEvent } from '../../platform/engine.js';
import type { RecordRow } from '../../platform/types.js';
import { isEcmSql, isEcmType } from '../casework/program-rules.js';
import { createTask } from '../clinical/common.js';

const day = (v: unknown) => (v ? String(v instanceof Date ? v.toISOString() : v).slice(0, 10) : null);
const asked = async (ctx: Ctx, key: string) => (await query(`select 1 from o_task where agency_id = $1 and source_key = $2 and deleted_at is null limit 1`, [ctx.agency.id, key])).length > 0;

async function besideRecuperativeCare(ctx: Ctx, memberId: string): Promise<void> {
  const rows = await query<{ id: string; number: string; lead: string | null; other: string }>(
    `select e.id, e.number, coalesce(e.care_manager_id, e.supervisor_id)::text as lead, r.number as other from o_episode e join o_program p on p.id = e.program_id and ${isEcmSql('p')}
       join o_episode r on r.agency_id = e.agency_id and r.member_id = e.member_id and r.service_key = 'recuperative_care' and r.deleted_at is null and r.stage in ('outreach', 'enrolled')
      where e.agency_id = $1 and e.member_id = $2 and e.deleted_at is null and e.stage = 'enrolled' order by r.created_at desc limit 1`, [ctx.agency.id, memberId]);
  for (const r of rows) {
    const key = `episode:${r.id}:recuperative`; if (await asked(ctx, key)) continue;
    await createTask(ctx, { subject: 'Compare what ECM and recuperative care each cover', short: 'Compare the two programs', assignee_id: r.lead, member_id: memberId, episode_id: r.id, source: 'Case', source_key: key, description: `The member also has recuperative care (${r.other}). Check that the two do not cover the same work. Both stay open until you decide.` });
  }
}
async function besideHealthWorker(ctx: Ctx, episode: RecordRow): Promise<void> {
  const from = day(episode.enrolled_on); if (!from && episode.stage !== 'enrolled') return;
  const [p] = await query<{ type: string }>(`select type from o_program where id = $1 and agency_id = $2`, [episode.program_id, ctx.agency.id]); if (!isEcmType(p?.type)) return;
  // Without a start date nobody can say which days overlap, so every charge of the service is looked at.
  const lines = await query<{ id: string; on: string }>(`select l.id, to_char(l.service_date, 'YYYY-MM-DD') as on from o_service_line l join o_program p on p.id = l.program_id and p.type = 'chw' where l.agency_id = $1 and l.member_id = $2 and l.deleted_at is null and l.voided_at is null and l.status <> 'non_billable'
      and ($3::date is null or l.service_date >= $3::date) and ($4::date is null or l.service_date <= $4::date) order by l.service_date`, [ctx.agency.id, episode.member_id, from, day(episode.closed_on)]);
  if (!lines.length) return; const { recheckWhere } = await import('../billing/lines.js'); await recheckWhere(ctx, 't.id = any($2::uuid[])', [lines.map((l) => l.id)]);
  const key = `episode:${episode.id}:chw-overlap:${from ?? 'unknown'}`; if (await asked(ctx, key)) return; const { billingOwner } = await import('../billing/visit-link.js');
  const days = [...new Set(lines.map((l) => l.on))]; const shown = days.slice(0, 5).map(usDay).join(', ');
  await createTask(ctx, { subject: 'Review community health worker charges beside ECM', short: 'Review charges beside ECM', assignee_id: await billingOwner(ctx), member_id: String(episode.member_id), episode_id: episode.id, source: 'Billing', source_key: key,
    description: `${from ? `ECM starts ${usDay(from)}.` : 'The ECM start date is not recorded, so the overlap is not known.'} Community health worker services are charged for ${shown}${days.length > 5 ? ` and ${days.length - 5} more days` : ''}. ECM covers this work unless the plan says the service is separate.` });
}
onRecordEvent(async ({ type, ctx, object, record, changes }) => {
  if (object !== 'episode' || type === 'deleted' || !record.member_id) return;
  if (type === 'updated' && !['stage', 'enrolled_on', 'closed_on', 'service_key', 'program_id'].some((k) => k in (changes ?? {}))) return;
  await besideRecuperativeCare(ctx, String(record.member_id)); await besideHealthWorker(ctx, record);
});
