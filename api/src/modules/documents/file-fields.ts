// A file chosen in a field of a record is attached to that record, so that it stands in its documents and is as closed as the record.
import { onRecordEvent, resolveObject } from '../../platform/engine.js';
import { query } from '../../db/client.js';
import { inAgency, openTags } from '../../db/scope.js';
import type { Ctx } from '../../lib/context.js';
import { ifMissing, logFailure } from '../../lib/errors.js';
import { once } from '../../lib/jobs.js';
import { tableOf } from '../../platform/ddl.js';
import { allObjects, getObject } from '../../platform/registry.js';
import { moduleOpen } from '../platform-console/holdings.js';
import { systemCtx } from '../workflow/store.js';
import { fileOn, linkDocument, memberOfRecord } from './files.js';

/** These name a file that is handed on, which may be the agency's own (a brochure, a blank form). */
const HANDED_ON = ['document', 'document_send', 'signature_request', 'plan_form'];
/** The fields of a record about a member that hold a paper of theirs: a signed consent, an order, a proof of income. */
const papers = () => allObjects().filter((o) => !HANDED_ON.includes(o.key) && (o.key === 'member' || o.fields.some((f) => f.key === 'member_id' && f.ref === 'member'))).flatMap((o) => o.fields.filter((f) => f.type === 'lookup' && f.ref === 'document' && !f.custom).map((f) => ({ object: o.key, table: tableOf(o), key: f.key })));
/** An uploaded file that nobody filed anywhere: not under a member, on a record or in a folder. Chosen there, it is that member's paper; in a folder of the library it is the agency's own and stays so. */
const LOOSE = `d.member_id is null and d.folder_id is null and d.deleted_at is null and coalesce(d.kind, 'file') = 'file' and d.source in ('upload', 'scan') and not exists (select 1 from doc_link l where l.document_id = d.id)`;
/** Uploaded for this record: by whoever saved it, at most a day before. A paper of the agency that was on file already and is only named here stays the agency's. */
const forRecord = (r: string) => `d.created_by in (${r}.created_by, ${r}.updated_by) and d.created_at > ${r}.created_at - interval '1 day' and d.created_at <= greatest(${r}.created_at, ${r}.updated_at)`;
type Loose = { id: string; sensitive_tags: string[] | null };
/** A file is uploaded before the record is saved that names it, so it belongs to nobody until then, and everybody who sees agency documents would read it. Once the record stands, the file is that member's. */
async function fileLoose(ctx: Ctx, documentId: string, object: string, recordId: string): Promise<void> {
  const [doc] = await query<Loose>(`select d.id, d.sensitive_tags from o_document d join ${tableOf(getObject(object)!)} r on r.agency_id = d.agency_id and r.id = $3 where d.agency_id = $1 and d.id = $2 and ${LOOSE} and ${forRecord('r')}`, [ctx.agency.id, documentId, recordId]);
  if (doc && await memberOfRecord(ctx, object, recordId)) await fileOn(ctx, doc, object, recordId);
}
/** The files chosen in a record before this was so. One that records of two members name stays where it is, for a person to look at (owner.ts). */
export async function fileLooseOnes(): Promise<number> {
  let done = 0;
  for (const a of await query<{ id: string }>(`select id from agency where ${moduleOpen('id', 'documents')}`)) await inAgency(a.id, () => openTags('inherit', async () => {
    const ctx = await systemCtx(a.id); const found = new Map<string, Array<{ object: string; record: string; member: string }>>();
    for (const p of papers()) for (const r of await query<{ doc: string; record: string; member: string | null }>(`select d.id as doc, r.id as record, r.${p.object === 'member' ? 'id' : 'member_id'} as member from ${p.table} r join o_document d on d.id = r."${p.key}" and d.agency_id = r.agency_id where r.agency_id = $1 and r.deleted_at is null and ${LOOSE} and ${forRecord('r')}`, [a.id])) if (r.member) found.set(r.doc, [...(found.get(r.doc) ?? []), { object: p.object, record: r.record, member: r.member }]);
    for (const [doc, on] of found) if (new Set(on.map((x) => x.member)).size === 1) { await fileLoose(ctx, doc, on[0]!.object, on[0]!.record).then(() => { done += 1; }).catch(logFailure('A file filed on its member')); }
  }));
  return done;
}
once(() => fileLooseOnes().catch(logFailure('Files filed on their members')), 60_000);

onRecordEvent(async ({ type, ctx, object, record, changes }) => {
  if (type === 'deleted' || object === 'document' || !getObject(object)) return;
  const fields = (await resolveObject(ctx.agency.id, object)).fields.filter((f) => f.display === 'file' && (type === 'created' || (changes && f.key in changes)));
  for (const f of fields) { const id = record[f.key]; if (typeof id === 'string' && ctx.can('document.edit')) await linkDocument(ctx, id, object, String(record.id)).catch(ifMissing(undefined)).catch(logFailure('File of a field')); }
  for (const p of papers()) if (p.object === object && (type === 'created' || (changes && p.key in changes))) { const id = record[p.key]; if (typeof id === 'string') await fileLoose(ctx, id, object, String(record.id)).catch(logFailure('File of a field')); }
});
