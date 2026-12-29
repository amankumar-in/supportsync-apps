// Before a file is added: whose is it, and who will be able to open it. A file added without a member is the agency's own and
// opens to everyone who sees documents, so the screen asks, says it in words, and proposes the member a file points to.
// Files already filed that way which name a member are listed for an administrator; none is moved by itself.
import { readFile } from 'node:fs/promises';
import { z } from 'zod';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { forbidden, logFailure } from '../../lib/errors.js';
import { defineAction } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { openSql } from '../../platform/engine.js';
import { listedName } from '../../platform/member-name.js';
import { folderAccess } from './access.js';
import { allFolders, getDocument, linkDocument, listDocuments } from './files.js';
import { assertClean, type Received } from './storage.js';
import { extractText } from './text.js';
import { assertAllowedType } from './uploads.js';

export interface Proposal { member: { id: string; name: string } | null; from: 'name' | 'text' | null }
const NOBODY: Proposal = { member: null, from: null };
const READ_UP_TO = 15 * 1024 * 1024;

/** Lower-case words with one space around each, so that "Ana" is not found inside "Banana". */
const words = (value: string) => ` ${value.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean).join(' ')} `;
const stem = (name: string) => words(name.replace(/\.[a-z0-9]{1,8}$/i, ''));

type Named = { id: string; first_name: string; preferred_name: string | null; last_name: string };

/** Which of these people a text names. In a letter the two names stand together; in a file's name they may stand apart ("Consent Ortiz 2027 Ana"). */
function namedIn(rows: Named[], text: string, together: boolean): Array<{ id: string; name: string }> {
  return rows.filter((row) => {
    const last = words(row.last_name);
    // A letter or a file's name may use the legal first name or the name the member goes by.
    return [row.first_name, row.preferred_name ?? ''].filter((given) => given.trim()).map(words).some((first) =>
      together ? text.includes(`${first.trimEnd()}${last}`) || text.includes(`${last.trimEnd()}${first}`) : text.includes(first) && text.includes(last));
  }).map((row) => ({ id: row.id, name: listedName(row) }));
}

/** Only people this person may open are ever named back to them. With a text, the last name narrows the list in the database. */
async function people(ctx: Ctx, text?: string): Promise<Named[]> {
  const params: unknown[] = [ctx.agency.id]; const p = (value: unknown) => { params.push(value); return `$${params.length}`; };
  const near = text === undefined ? '' : `and strpos(${p(text)}, lower(split_part(btrim(last_name), ' ', 1))) > 0`;
  return query<Named>(`select id, first_name, preferred_name, last_name from o_member where agency_id = $1 and deleted_at is null and coalesce(first_name, '') <> '' and coalesce(last_name, '') <> ''
    ${near} and ${openSql(ctx, 'member', 'id', p)} limit ${text === undefined ? 20000 : 500}`, params);
}

/** The one member a file points to, by its name and then by what it says. Two candidates are none: nothing is guessed. */
async function proposalFor(ctx: Ctx, file: { name: string; received: Received }): Promise<Proposal> {
  const name = stem(file.name);
  const byName = namedIn(await people(ctx, name), name, false);
  if (byName.length === 1) return { member: byName[0]!, from: 'name' };
  if (file.received.size > READ_UP_TO) return NOBODY;
  const { mime } = assertAllowedType(ctx, file.name, file.received.head);
  await assertClean(file.received);
  const read = await extractText(() => readFile(file.received.tmpPath), mime);
  if (!read?.text) return NOBODY;
  const text = words(read.text);
  const inText = namedIn(await people(ctx, text), text, true);
  const both = byName.length ? inText.filter((m) => byName.some((n) => n.id === m.id)) : inText;
  return both.length === 1 ? { member: both[0]!, from: 'text' } : NOBODY;
}

export async function proposeOwners(ctx: Ctx, files: Array<{ name: string; received: Received }>): Promise<Proposal[]> {
  const out: Proposal[] = [];
  // A file that cannot be read or will be refused gets no proposal; the upload itself says why it is refused.
  for (const file of files) out.push(ctx.can('member.view') ? await proposalFor(ctx, file).catch((error: unknown) => { logFailure('Proposing whose file it is')(error); return NOBODY; }) : NOBODY);
  return out;
}

/** Who can open a file that is the agency's own, in words, for the folder it goes into. */
export async function agencyAudience(ctx: Ctx, folderId: string | null): Promise<string> {
  const folders = folderId ? await allFolders(ctx.agency.id) : [];
  const folder = folders.find((f) => f.id === folderId);
  if (folder && folderAccess(ctx, folders, folder.id).limited) return `The people who were given access to the folder “${folder.name}”.`;
  return `Everyone at ${ctx.agency.name} who can see documents.`;
}

// ---------- Files already filed as the agency's own that may belong to a member ----------

/** Who puts them right: somebody who sets up the agency, may change documents and opens members. */
const assertSorter = (ctx: Ctx) => { if (!(ctx.can('setup.customize') && ctx.can('document.edit') && ctx.can('member.view'))) throw forbidden('An administrator sorts out whose files these are.'); };

export interface Doubtful { id: string; name: string; added_on: string; added_by: string | null; folder: string | null; member_id: string; member: string; found_in: 'name' | 'text' }

/** The agency's own files that name exactly one member. Nothing is moved: each one waits for a person. */
export async function doubtfulFiles(ctx: Ctx): Promise<Doubtful[]> {
  assertSorter(ctx);
  const rows = await query<{ id: string; name: string; added_on: Date; added_by: string | null; folder: string | null; content: string | null }>(
    `select d.id, d.name, d.created_at as added_on, u.name as added_by, f.name as folder, left(t.content, 20000) as content
       from o_document d join doc_text t on t.document_id = d.id and t.agency_id = d.agency_id
       left join "user" u on u.id = d.created_by left join o_document_folder f on f.id = d.folder_id
      where d.agency_id = $1 and d.deleted_at is null and d.superseded_by_id is null and d.member_id is null and coalesce(d.kind, 'file') not in ('generated', 'template')
        and t.agency_kept_at is null and not exists (select 1 from doc_link l where l.document_id = d.id)
        and not exists (select 1 from doc_intake i where i.document_id = d.id and i.filed_at is null)
      order by d.created_at desc limit 2000`, [ctx.agency.id]);
  if (!rows.length) return [];
  const all = await people(ctx);
  const found: Doubtful[] = [];
  for (const row of rows) {
    const byName = namedIn(all, stem(row.name), false);
    const byText = byName.length === 1 || !row.content ? [] : namedIn(all, words(row.content), true);
    const member = byName.length === 1 ? byName[0] : byText.length === 1 ? byText[0] : null;
    if (member) found.push({ id: row.id, name: row.name, added_on: row.added_on.toISOString(), added_by: row.added_by, folder: row.folder, member_id: member.id, member: member.name, found_in: byName.length === 1 ? 'name' : 'text' });
  }
  if (!found.length) return [];
  // Only those this person may open: a closed folder or a sensitive file stays closed here too.
  const open = new Set((await listDocuments(ctx, { ids: found.map((f) => f.id), pageSize: found.length })).documents.map((d) => d.id));
  return found.filter((f) => open.has(f.id));
}

/** A person's answer about one of them: it is the member's, or it is the agency's own and is not asked about again. */
export async function decideOwner(ctx: Ctx, documentId: string, memberId: string | null): Promise<void> {
  assertSorter(ctx);
  await getDocument(ctx, documentId);
  if (memberId) { await linkDocument(ctx, documentId, 'member', memberId); return; }
  await query(`update doc_text set agency_kept_at = $3, agency_kept_by = $4 where document_id = $1 and agency_id = $2`, [documentId, ctx.agency.id, now(), ctx.user.id]);
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'update', object: 'document', recordId: documentId, summary: 'Kept as the agency’s own file' });
}

defineAction({ name: 'list_agency_files_about_members', title: 'See agency files that name a member', effect: 'read', permission: ['setup.customize', 'document.edit', 'member.view'],
  description: 'Files filed as the agency’s own, and so open to everyone who sees documents, whose name or words point to one member. For an administrator to put right.',
  input: z.object({}), run: async (ctx) => ({ files: await doubtfulFiles(ctx) }) });
defineAction({ name: 'set_whose_agency_file', title: 'Say whose an agency file is', effect: 'change', permission: ['setup.customize', 'document.edit', 'member.view'],
  description: 'Moves an agency file to a member, so that it opens only with that member, or keeps it as the agency’s own.',
  input: z.object({ document_id: z.uuid().describe('The document.'), member_id: z.uuid().nullable().describe('The member it belongs to. Null keeps it as the agency’s own file.') }),
  run: async (ctx, i) => { await decideOwner(ctx, i.document_id, i.member_id); return { saved: true }; } });
