// Work that a received file leaves for people: rows with errors or an unclear person, and coverage nobody recorded yet. Each has an owner and
// one task per file. Precedent: the claim edit work queues of athenaOne and Epic: an owner, the reason on the row, and bulk release.
import { z } from 'zod';
import { query } from '../../db/client.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, forbidden, HttpError } from '../../lib/errors.js';
import { count } from '../../lib/words.js';
import { defineAction } from '../../platform/actions.js';
import { getRecord } from '../../platform/engine.js';
import { closeTask, createTask } from '../clinical/common.js';
import { coverageTask } from '../eligibility/reviews.js';
import { resolveRow, setCorrected } from './inbound.js';
import { planFilePeople } from './people.js';
import { logEvent } from './settings.js';

export const checkTask = (fileId: string) => `exchange_file:${fileId}:check`;
const rowsTask = (fileId: string, owner: string) => `exchange_file:${fileId}:rows:${owner}`;
/** Rows that wait for a decision. A file that could not be read at all has none: it is the file that is wrong. */
export const OPEN_ROW = `r.match_status in ('review', 'invalid') and f.status in ('checked', 'applied') and f.deleted_at is null`;

/** Keeps the tasks of a file in step with what is still open in it. */
export async function syncFileTasks(ctx: Ctx, fileId: string): Promise<void> {
  const file = await getRecord(ctx, 'exchange_file', fileId, { system: true }); const number = String(file.number);
  const open = await query<{ owner_id: string | null }>(`select distinct r.owner_id from exchange_file_row r join o_exchange_file f on f.id = r.file_id where r.agency_id = $1 and r.file_id = $2 and ${OPEN_ROW}`, [ctx.agency.id, fileId]);
  const fallback = open.some((o) => !o.owner_id) ? (await planFilePeople(ctx.agency.id)).owner?.id ?? null : null; const owners = new Set(open.map((o) => o.owner_id ?? fallback));
  for (const id of owners) await createTask(ctx, { subject: `Decide on the open rows of plan file ${number}`, description: 'Rows with missing or wrong values, or without a clear member, are not taken in by themselves. Each row says why.', type: 'review', assignee_id: id, source: 'Plan data files', source_key: rowsTask(fileId, id ?? 'nobody') });
  for (const t of await query<{ source_key: string }>(`select source_key from o_task where agency_id = $1 and source_key like $2 and deleted_at is null and status not in ('done', 'cancelled')`, [ctx.agency.id, `exchange_file:${fileId}:rows:%`])) if (![...owners].some((id) => rowsTask(fileId, id ?? 'nobody') === t.source_key)) await closeTask(ctx, t.source_key);
  if (file.status !== 'checked') await closeTask(ctx, checkTask(fileId));
  const [listed] = await query<{ n: number }>(`select count(*)::int as n from o_coverage_change where agency_id = $1 and status = 'open' and deleted_at is null and coverage_id is null and new_coverage->>'file_id' = $2`, [ctx.agency.id, fileId]);
  if (listed?.n) await createTask(ctx, { subject: `Confirm the coverage that plan file ${number} lists`, description: 'The file lists members who have no coverage with the plan on record. Add it for all of them together, or open one to check it first.', type: 'eligibility_check', assignee_id: (await planFilePeople(ctx.agency.id)).owner?.id ?? null, source: 'Plan data files', source_key: coverageTask(fileId) });
}

const rowIds = z.array(z.uuid()).min(1, 'Choose at least one row.').max(500).describe('The rows of plan files.');
const openRows = async (ctx: Ctx, ids: string[]) => {
  const rows = await query<{ id: string; file_id: string; row_index: number; fits: 'matched' | 'new' | null; candidates: Array<{ id: string }> }>(`select r.id, r.file_id, r.row_index, r.fits, r.candidates from exchange_file_row r join o_exchange_file f on f.id = r.file_id where r.agency_id = $1 and r.id = any($2::uuid[]) and ${OPEN_ROW} order by r.row_index`, [ctx.agency.id, ids]);
  if (rows.length < new Set(ids).size) throw badRequest('Someone already decided on one of these rows. Reload the list.'); return rows;
};
defineAction({
  name: 'assign_plan_file_rows', title: 'Assign rows of a plan file', effect: 'change', permission: ['exchange_file.edit'], description: 'Gives the open rows of plan files to a person who works on plan files. That person gets a task.',
  input: z.object({ row_ids: rowIds, user_id: z.string().min(1, 'Owner is required.').describe('The person who takes them.') }),
  run: async (ctx, i) => {
    const [who] = await query<{ name: string }>(`select u.name from membership m join role r on r.id = m.role_id join "user" u on u.id = m.user_id where m.agency_id = $1 and m.user_id = $2 and m.status = 'active' and held_permissions(m.agency_id, m.user_id) && array['exchange_file.edit', 'exchange_file.create']::text[]`, [ctx.agency.id, i.user_id]); if (!who) throw badRequest('Owner: choose somebody whose role works on plan files.');
    const rows = await openRows(ctx, i.row_ids); await query(`update exchange_file_row set owner_id = $3 where agency_id = $1 and id = any($2::uuid[])`, [ctx.agency.id, i.row_ids, i.user_id]);
    for (const file of new Set(rows.map((r) => r.file_id))) { const mine = rows.filter((r) => r.file_id === file); await logEvent(ctx, file, 'rows_assigned', `${ctx.user.name} gave ${count(mine.length, 'row')} to ${who.name}.`); await syncFileTasks(ctx, file); }
    return { assigned: rows.length };
  },
});
defineAction({
  name: 'take_in_plan_file_rows', title: 'Take in rows without their wrong values', effect: 'change', permission: ['exchange_file.edit'], description: 'For rows whose person is clear and only some values are missing or wrong: takes the rows in and leaves those values out. They stay readable in the file.',
  input: z.object({ row_ids: rowIds }),
  run: async (ctx, i) => {
    let taken = 0; const failed: Array<{ id: string; row: number; why: string }> = [];
    for (const r of await openRows(ctx, i.row_ids)) try {
      if (!r.fits) throw badRequest('Say who this is first.'); const { result } = await resolveRow(ctx, r.id, r.fits === 'matched' ? { decision: 'use_existing', memberId: r.candidates[0]!.id } : { decision: 'create_new' });
      if (result?.action === 'failed') throw badRequest(result.error ?? 'The row could not be taken in.'); taken += 1;
    } catch (e) { if (!(e instanceof HttpError)) throw e; failed.push({ id: r.id, row: r.row_index + 1, why: e.message }); }
    return { taken, failed };
  },
});
defineAction({
  name: 'set_corrected_plan_file', title: 'Say which file a received one corrects', effect: 'change', permission: ['exchange_file.edit'], description: 'Links a received plan file to the earlier file it corrects, or takes the link away. Both files stay on record.',
  input: z.object({ file_id: z.uuid().describe('The corrected file.'), earlier_id: z.uuid().nullable().describe('The file it corrects, or nothing when it corrects none.') }),
  run: async (ctx, i) => { const f = await setCorrected(ctx, i.file_id, i.earlier_id); return { file_id: f.id, corrects: f.previous_file_id ?? null }; },
});

/** Which row of which file the values on a member come from. Clinical facts of the plan go only to who may read clinical records. */
export async function planSources(ctx: Ctx, memberId: string) {
  if (!ctx.can('member.view')) throw forbidden('You can’t open members.'); const member = await getRecord(ctx, 'member', memberId, { audit: false }); const { LAST_PCP_VISIT } = await import('./plan-data.js'); const { plain } = await import('./values.js');
  const rows = await query<{ field: string; value: string; file_id: string; file: string; plan: string | null; on: string; row_id: string | null; row_index: number | null; sha256: string }>(`select v.field, v.value, v.file_id, f.number as file, p.name as plan, to_char(f.created_at at time zone $3, 'YYYY-MM-DD') as "on", v.row_id, v.row_index, f.sha256 from exchange_plan_value v join o_exchange_file f on f.id = v.file_id left join o_payer p on p.id = f.payer_id where v.agency_id = $1 and v.member_id = $2`, [ctx.agency.id, memberId, ctx.agency.timezone]);
  const shown = rows.filter((r) => (r.field === LAST_PCP_VISIT ? ctx.can('diagnosis.view') : r.field in member && plain(member[r.field]).toLowerCase() === plain(r.value).toLowerCase()));
  return { values: shown.map((r) => ({ field: r.field, value: r.value, plan: r.plan, file_id: r.file_id, file: r.file, fingerprint: r.sha256, on: r.on, row_id: r.row_id, row: r.row_index === null ? null : r.row_index + 1 })), may_open: ctx.can('exchange_file.view') && (ctx.can('exchange_file.edit') || ctx.can('exchange_file.create')) };
}
defineAction({ name: 'show_plan_file_sources', title: 'Show which values come from a plan’s file', effect: 'read', permission: ['member.view'], description: 'For one member: which values on the record a health plan’s file gave, with the file, its date and the row.', input: z.object({ member_id: z.uuid().describe('The member.') }), run: (ctx, i) => planSources(ctx, i.member_id) });
