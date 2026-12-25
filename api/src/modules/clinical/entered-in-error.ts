// "Mark as entered in error", one way for every kind of locked record (objects/entered-in-error.ts). It counts nowhere afterwards, because it
// leaves as a deleted record does; unlike one, it says why, is listed under "Entered in error", opens to read with its paper, and cannot be brought back.
import { z } from 'zod';
import { atOnce, query } from '../../db/client.js';
import { openTags } from '../../db/scope.js';
import type { Ctx } from '../../lib/context.js';
import { ifMissing } from '../../lib/errors.js';
import { now } from '../../lib/clock.js';
import { ERROR_TYPES } from '../../objects/entered-in-error.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { getObject } from '../../platform/registry.js';
import { deleteRecord, getRecord } from '../../platform/engine.js';
import { getDocument } from '../documents/files.js';
import { fileRecordCopies } from '../documents/record-copies.js';
import { filesOf, holdersOf } from '../documents/signed-papers.js';
import { closeTask } from './common.js';

/** The files that belong to the record: its own, those of its signature request and its fixed copies. What a person hung on it besides stays where it is. */
async function papersOf(ctx: Ctx, object: string, record: Record<string, unknown>): Promise<{ files: string[]; requests: string[] }> {
  const id = String(record.id); const own = [record.signature_request_id, record.document_id].filter((v): v is string => typeof v === 'string' && v !== '');
  const requests = own.length ? await query<{ id: string; document_id: string | null; signed_document_id: string | null }>(`select id::text, document_id::text, signed_document_id::text from o_signature_request where agency_id = $1 and id::text = any($2::text[]) and (deleted_at is null or error_at is not null)`, [ctx.agency.id, own]) : [];
  const copies = await query<{ id: string }>(`select d.id::text from o_document d join doc_link l on l.document_id = d.id where d.agency_id = $1 and d.kind = 'record_copy' and (d.deleted_at is null or d.error_at is not null) and l.object = $2 and l.record_id::text = $3 order by d.created_at desc`, [ctx.agency.id, object, id]);
  return { requests: requests.map((r) => r.id), files: [...new Set([...requests.flatMap((r) => [r.signed_document_id, r.document_id]), ...filesOf(object, record), ...copies.map((c) => c.id)].filter((f): f is string => Boolean(f)))] };
}

/** The papers leave the chart, the member website and the document lists with their record, and stay with it. One that another record uses too stays where it is. */
async function keepPapers(ctx: Ctx, object: string, record: Record<string, unknown>): Promise<void> {
  const id = String(record.id); const { files, requests } = await papersOf(ctx, object, record); const alone: string[] = [];
  for (const file of files) if (!(await openTags('keeping', () => holdersOf(ctx.agency.id, file))).some((h) => h.id !== id && !h.row.error_at)) alone.push(file);
  await query(`update o_signature_request set deleted_at = $3, error_at = $3, updated_at = $3, updated_by = $4 where agency_id = $1 and deleted_at is null and id::text = any($2::text[])`, [ctx.agency.id, requests, now(), ctx.user.id]);
  await query(`update o_document set deleted_at = $3, error_at = $3, error_object = $5, error_record_id = $6, updated_at = $3, updated_by = $4 where agency_id = $1 and error_at is null and id::text = any($2::text[])`, [ctx.agency.id, alone, now(), ctx.user.id, object, id]);
}

defineAction({
  name: 'mark_entered_in_error', title: 'Mark as entered in error', effect: 'final', permission: [],
  description: 'Takes a consent, sent referral, care plan, completed form, notice or partner agreement that was entered by mistake (such as on the wrong member) out of the chart and every count. It stays listed under "Entered in error" with who, when and why, opens there to read with its signed paper, and cannot be brought back.',
  input: z.object({ object: z.enum(ERROR_TYPES).describe('The kind of record'), record_id: z.uuid().describe('The record'), reason: z.string().trim().max(500).describe('Why it was entered in error') }),
  run: async (ctx, i) => {
    if (i.reason.length < 3) throw fieldError('reason', 'Reason is required.');
    const record = await getRecord(ctx, i.object, i.record_id);
    // A care plan and a form are read on pages of their own. Their fixed copy is what stays to read, so it is there before they leave.
    await fileRecordCopies(ctx.agency.id, 5, { object: i.object, id: i.record_id });
    await atOnce(async () => { await deleteRecord(ctx, i.object, i.record_id, { reason: i.reason, inError: true }); await keepPapers(ctx, i.object, record); });
    const tasks = await query<{ source_key: string }>(`select distinct source_key from o_task where agency_id = $1 and deleted_at is null and status not in ('done','cancelled') and source_key like '%:' || $2 || ':%'`, [ctx.agency.id, i.record_id]);
    for (const t of tasks) await closeTask(ctx, t.source_key);
    return { marked: true };
  },
});

defineAction({
  name: 'show_entered_in_error', title: 'Open a record entered in error', effect: 'read', permission: [],
  description: 'One record that was marked as entered in error, only to read: its fields, who marked it, when and why, and its papers.',
  input: z.object({ object: z.enum(ERROR_TYPES).describe('The kind of record'), record_id: z.uuid().describe('The record') }),
  run: async (ctx, i) => {
    const record = await getRecord(ctx, i.object, i.record_id, { inError: true, audit: true }); if (!record.error_at) return { record: null, papers: [] };
    const { files } = await papersOf(ctx, i.object, record);
    const papers = ctx.can('document.view') ? (await Promise.all(files.map((id) => getDocument(ctx, id, { deleted: true }).catch(ifMissing(null))))).filter((d) => d !== null) : [];
    // Answers are read in the fixed copy, which knows what is hidden from whom.
    const own = new Set(getObject(i.object)!.fields.filter((f) => f.ownScreen || f.wholeFile).map((f) => f.key));
    return { record: Object.fromEntries(Object.entries(record).filter(([k]) => !own.has(k))), papers: papers.map((d) => ({ id: d.id, name: d.name, kind: d.kind, number: d.number })) };
  },
});
