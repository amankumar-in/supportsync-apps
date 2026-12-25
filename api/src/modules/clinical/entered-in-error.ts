// "Mark as entered in error", one way for every kind of locked record (objects/entered-in-error.ts). It counts nowhere afterwards, because it
// leaves as a deleted record does; unlike one, it says why, is listed under "Entered in error" and cannot be brought back.
import { z } from 'zod';
import { query } from '../../db/client.js';
import type { Ctx } from '../../lib/context.js';
import { now } from '../../lib/clock.js';
import { ERROR_TYPES } from '../../objects/entered-in-error.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { deleteRecord, getRecord } from '../../platform/engine.js';
import { closeTask } from './common.js';

/** What was made from the record and would still reach somebody: the signature requests, the signed copy and the fixed copies. Files that a person added stay. */
async function takeBackPapers(ctx: Ctx, object: string, record: Record<string, unknown>): Promise<void> {
  const id = String(record.id); const own = [record.signature_request_id, record.document_id].filter((v) => typeof v === 'string' && v) as string[];
  const requests = await query<{ id: string; document_id: string | null; signed_document_id: string | null }>(`update o_signature_request set deleted_at = $3, updated_at = $3, updated_by = $4 where agency_id = $1 and deleted_at is null and id::text = any($2::text[]) returning id, document_id, signed_document_id`, [ctx.agency.id, own, now(), ctx.user.id]);
  const files = [...requests.flatMap((r) => [r.document_id, r.signed_document_id]), record.document_id].filter(Boolean).map(String);
  await query(`update o_document d set deleted_at = $3, updated_at = $3, updated_by = $4 where d.agency_id = $1 and d.deleted_at is null and (d.id::text = any($2::text[])
    or (d.kind = 'record_copy' and exists (select 1 from doc_link l where l.document_id = d.id and l.object = $5 and l.record_id::text = $6)))`, [ctx.agency.id, files, now(), ctx.user.id, object, id]);
  const tasks = await query<{ source_key: string }>(`select distinct source_key from o_task where agency_id = $1 and deleted_at is null and status not in ('done','cancelled') and source_key like '%:' || $2 || ':%'`, [ctx.agency.id, id]);
  for (const t of tasks) await closeTask(ctx, t.source_key);
}

defineAction({
  name: 'mark_entered_in_error', title: 'Mark as entered in error', effect: 'final', permission: [],
  description: 'Takes a consent, sent referral, care plan, completed form, notice or partner agreement that was entered by mistake (such as on the wrong member) out of the chart and every count. It stays listed under "Entered in error" with who, when and why, and cannot be brought back.',
  input: z.object({ object: z.enum(ERROR_TYPES).describe('The kind of record'), record_id: z.uuid().describe('The record'), reason: z.string().trim().max(500).describe('Why it was entered in error') }),
  run: async (ctx, i) => {
    if (i.reason.length < 3) throw fieldError('reason', 'Reason is required.');
    const record = await getRecord(ctx, i.object, i.record_id);
    await deleteRecord(ctx, i.object, i.record_id, { reason: i.reason, inError: true });
    await takeBackPapers(ctx, i.object, record);
    return { marked: true };
  },
});
