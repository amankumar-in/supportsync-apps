// A PDF from Documents shown inside a form. Only a file of the agency's own may be used: never one that belongs to a member or any other record, never
// one marked restricted. It is checked when the form is published and again each time it is sent, so a file that changes afterwards stops showing.
import { query } from '../../db/client.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, notFound } from '../../lib/errors.js';
import { readBlob } from '../documents/storage.js';
import { getDocument } from '../documents/files.js';
import { allFields, tr, type FormDefinition } from '../clinical/forms-eval.js';

const usable = async (agencyId: string, id: string) => (await query<{ name: string; sha256: string }>(
  `select name, sha256 from o_document d where agency_id = $1 and id = $2 and deleted_at is null and member_id is null and coalesce(sensitive, false) = false and mime = 'application/pdf' and not exists (select 1 from doc_link l where l.document_id = d.id)`, [agencyId, id]))[0] ?? null;

/** Publishing: the person must be able to see each file, and it must be one anybody filling the form may read. */
export async function checkEmbedded(ctx: Ctx, def: FormDefinition): Promise<void> {
  for (const field of allFields(def)) {
    if (field.type !== 'pdf' || !field.document) continue;
    await getDocument(ctx, field.document.id);
    if (!(await usable(ctx.agency.id, field.document.id))) throw badRequest(`“${tr(field.label, 'en')}”: choose a PDF that belongs to no record and is not restricted.`);
  }
}

export async function embeddedFile(agencyId: string, id: string): Promise<{ name: string; bytes: Buffer }> {
  const file = await usable(agencyId, id);
  if (!file) throw notFound('File');
  return { name: file.name, bytes: await readBlob(agencyId, file.sha256) };
}

/** The file of the question named, in the version of the form being filled. */
export async function fileFor(agencyId: string, def: FormDefinition, field: string) {
  const asked = allFields(def).find((f) => f.key === field && f.type === 'pdf');
  if (!asked?.document) throw notFound('File');
  return embeddedFile(agencyId, asked.document.id);
}

/** For staff: a file some form of the agency shows. */
export async function staffFile(ctx: Ctx, id: string) {
  const [used] = await query(`select 1 from o_form_definition where agency_id = $1 and deleted_at is null and draft::text like $2 union all select 1 from o_form_version where agency_id = $1 and definition::text like $2 limit 1`, [ctx.agency.id, `%${id}%`]);
  if (!used) throw notFound('File');
  return embeddedFile(ctx.agency.id, id);
}
