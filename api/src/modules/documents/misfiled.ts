// "Filed under the wrong person": one way for every file, also one that a signed or finished record holds. The file goes to the right person's documents, or
// back to the unfiled queue when nobody knows whose it is. The record it came from keeps its signature and one line that a file was removed, without saying whose or which.
// Precedent: Epic and athenahealth, where a scan filed to the wrong chart is moved with a reason and the first chart shows only that something was removed.
import { z } from 'zod';
import { atOnce, query } from '../../db/client.js';
import { openTags } from '../../db/scope.js';
import { agencyToday } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, forbidden, logFailure } from '../../lib/errors.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { holdersOf as peopleWho } from '../../platform/by-role.js';
import { registerDdl, tableOf } from '../../platform/ddl.js';
import { getRecord } from '../../platform/engine.js';
import { chosenMember } from '../../platform/lookup-purposes.js';
import { getObject } from '../../platform/registry.js';
import { createTask } from '../clinical/common.js';
import { getDocument, memberOfRecord } from './files.js';
import { holdersOf, mayBeError, mayMoveFiles, pointsWith } from './signed-papers.js';

registerDdl(`create table if not exists removed_file (agency_id uuid not null references agency(id) on delete cascade, object text not null, record_id uuid not null, document_id uuid not null, member_id uuid, removed_at timestamptz not null, removed_by text not null, removed_by_name text not null, primary key (object, record_id, document_id))`);
registerDdl(`create index if not exists removed_file_document on removed_file (agency_id, document_id)`);

export interface Removed { record_id: string; removed_at: Date; removed_by_name: string }
/** The files that were taken off a record because they were filed under the wrong person: when and by whom, never whose or which. */
export const removedFrom = (agencyId: string, object: string, id: string): Promise<Removed[]> => query<Removed>(`select record_id::text, removed_at, removed_by_name from removed_file where agency_id = $1 and object = $2 and record_id::text = $3 order by removed_at`, [agencyId, object, id]);
/** The one line that stays, the same on the page, in the list of files and on paper. */
export const removedLine = (day: string, by: string): string => `A file was removed on ${day} by ${by}, filed under the wrong person.`;
/** Which of these files were taken off records of this kind. What was signed keeps its words and its seal, so the names of these files are left out where it is read. */
export async function removedAmong(agencyId: string, object: string, ids: string[]): Promise<Set<string>> {
  return ids.length ? new Set((await query<{ id: string }>(`select distinct document_id::text as id from removed_file where agency_id = $1 and object = $2 and document_id::text = any($3::text[])`, [agencyId, object, ids])).map((r) => r.id)) : new Set();
}
type Attached = { object: string; id: string };
export async function withoutRemoved<T>(agencyId: string, attached: T): Promise<T> {
  const list = (Array.isArray(attached) ? attached : []) as Attached[]; const gone = await removedAmong(agencyId, 'note', list.filter((a) => a.object === 'document').map((a) => a.id));
  return gone.size ? list.filter((a) => !gone.has(a.id)) as T : attached;
}

const REMOVED = 'A file was removed, filed under the wrong person';
/** Records whose file the product made or somebody signed for: the file is as right or as wrong as its record. */
async function refuseMade(ctx: Ctx, doc: { id: string; kind: string | null; locked: boolean | null }): Promise<void> {
  const [request] = await query<{ number: string; status: string }>(`select number, status from o_signature_request where agency_id = $1 and deleted_at is null and (document_id::text = $2 or signed_document_id::text = $2) and status not in ('cancelled', 'declined', 'expired') order by created_at desc limit 1`, [ctx.agency.id, doc.id]);
  if (request) throw badRequest(request.status === 'completed' ? `This file was signed as signature request ${request.number}, so it stays with the person who signed it. If a record made from it is wrong, mark that record as entered in error.` : `This file is out for signature as ${request.number}. Cancel the signature request first.`);
  if (doc.locked || doc.kind === 'record_copy') throw badRequest('This file is a copy that was made from a finished record. If it is about the wrong person, the record is: mark the record as entered in error, or correct it there, and its copies follow.');
}

defineAction({
  name: 'move_misfiled_document', title: 'Move a file that was filed under the wrong person', effect: 'final', permission: ['document.edit'],
  description: 'For a file that is about somebody else than the member it was filed under, also one that a signed note, an eligibility check, a grievance or another finished record holds. The file goes to the documents of the right member, or to the unfiled documents when it is not known whose it is. It leaves every list of the first member; the record it was on keeps its signature and one line that a file was removed.',
  input: z.object({ document_id: z.uuid().describe('The file'), member_id: z.uuid().nullable().describe('The member the file is about. Empty when it is not known.'), reason: z.string().trim().max(500).describe('How it is known that the file is about somebody else') }),
  run: async (ctx, i) => {
    if (!mayMoveFiles((p) => ctx.can(p))) throw forbidden('Only people who may mark a record as entered in error can move a file that was filed under the wrong person.');
    if (i.reason.length < 3) throw fieldError('reason', 'Reason is required.');
    const doc = await getDocument(ctx, i.document_id, { deleted: true }); if (doc.deleted_at && !doc.error_at) throw badRequest('This file is in the trash. Restore it first.');
    const { assertChangeable, assertFileLevel } = await import('./files.js'); if (!doc.error_at) { await assertFileLevel(ctx, doc, 'editor'); await assertChangeable(ctx, { ...doc, locked: false }, 'move'); }
    const { refuseHeld } = await import('../../platform/holds.js'); await refuseHeld(ctx, 'document', { id: doc.id });
    const from = doc.member_id as string | null; if (i.member_id && i.member_id === from && !doc.error_at) throw fieldError('member_id', 'The file is already filed under this member. Choose the member it is about.');
    if (i.member_id) await chosenMember(ctx, i.member_id, 'document', doc.id);
    const found = await openTags('keeping', async () => {
      await refuseMade(ctx, doc as never); const holders = await holdersOf(ctx.agency.id, doc.id); const all = new Map<string, { object: string; id: string; number: string | null; pointed: boolean }>();
      const add = (object: string, id: string, number: unknown, pointed: boolean) => { const key = `${object}:${id}`; const was = all.get(key); all.set(key, { object, id, number: number ? String(number) : null, pointed: pointed || Boolean(was?.pointed) }); };
      for (const h of holders) if (!i.member_id || (h.object === 'member' ? h.id : h.row.member_id) !== i.member_id) add(h.object, h.id, h.row.number, true);
      for (const l of await query<{ object: string; record_id: string }>(`select object, record_id::text from doc_link where agency_id = $1 and document_id = $2`, [ctx.agency.id, doc.id])) {
        const about = await memberOfRecord(ctx, l.object, l.record_id); if (i.member_id && about === i.member_id) continue; const def = getObject(l.object); const [row] = def ? await query<{ number: string | null }>(`select ${def.fields.some((f) => f.key === 'number') ? 'number' : 'null as number'} from ${tableOf(def)} where agency_id = $1 and id::text = $2`, [ctx.agency.id, l.record_id]) : [];
        add(l.object, l.record_id, row?.number, false);
      }
      // A note names the files that were put on it from the chart, without a link of theirs.
      const notes = from ? (await query<{ id: string; number: string; status: string; attached: Attached[] | null }>(`select id::text, number, status, attached from o_note where agency_id = $1 and member_id = $2 and deleted_at is null and attached is not null`, [ctx.agency.id, from])).filter((n) => Array.isArray(n.attached) && n.attached.some((a) => a.id === doc.id)) : [];
      for (const n of notes) add('note', n.id, n.number, false);
      return { records: [...all.values()], drafts: notes.filter((n) => n.status === 'draft') };
    });
    const at = now(); const on = found.records.filter((r) => !['member', 'task'].includes(r.object));
    const reached = await atOnce(async () => openTags('keeping', async () => {
      for (const r of found.records.filter((x) => x.pointed)) {
        const { one, many } = pointsWith(r.object); const table = tableOf(getObject(r.object)!);
        for (const f of one) await query(`update ${table} set ${f} = null, updated_at = $4 where agency_id = $1 and id::text = $2 and ${f}::text = $3`, [ctx.agency.id, r.id, doc.id, at]);
        for (const f of many) { const [row] = await query<{ v: unknown }>(`select ${f} as v from ${table} where agency_id = $1 and id::text = $2`, [ctx.agency.id, r.id]); if (Array.isArray(row?.v) && row.v.includes(doc.id)) await query(`update ${table} set ${f} = $3::jsonb, updated_at = $4 where agency_id = $1 and id::text = $2`, [ctx.agency.id, r.id, JSON.stringify(row.v.filter((x) => x !== doc.id)), at]); }
      }
      for (const n of found.drafts) await query(`update o_note set attached = $3::jsonb, updated_at = $4 where agency_id = $1 and id::text = $2`, [ctx.agency.id, n.id, JSON.stringify(n.attached!.filter((a) => a.id !== doc.id)), at]);
      for (const r of found.records) await query(`delete from doc_link where agency_id = $1 and document_id = $2 and object = $3 and record_id::text = $4`, [ctx.agency.id, doc.id, r.object, r.id]);
      for (const r of on) {
        await query(`insert into removed_file (agency_id, object, record_id, document_id, member_id, removed_at, removed_by, removed_by_name) values ($1,$2,$3,$4,$5,$6,$7,$8) on conflict do nothing`, [ctx.agency.id, r.object, r.id, doc.id, r.object === 'member' ? r.id : from, at, ctx.user.id, ctx.user.name]);
        await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'file_removed', object: r.object, recordId: r.id, recordLabel: r.number, summary: REMOVED, ip: ctx.ip, userAgent: ctx.userAgent });
      }
      // Nobody outside keeps a way to it through the first member: links by email and the member website.
      const links = await query<{ opens: number }>(`update doc_public_link set revoked_at = $3 where agency_id = $1 and target_type = 'file' and target_id::text = $2 and revoked_at is null returning opens`, [ctx.agency.id, doc.id, at]);
      const website = await query<{ viewed_at: Date | null }>(`delete from portal_share where agency_id = $1 and kind = 'document' and ref_id::text = $2 returning viewed_at`, [ctx.agency.id, doc.id]);
      const sent = await query<{ id: string }>(`select id::text from o_document_send where agency_id = $1 and document_id::text = $2 and deleted_at is null`, [ctx.agency.id, doc.id]);
      await query(`update o_document set member_id = $3, deleted_at = null, error_at = null, error_object = null, error_record_id = null, updated_at = $4, updated_by = $5 where agency_id = $1 and id = $2`, [ctx.agency.id, doc.id, i.member_id, at, ctx.user.id]);
      if (i.member_id) { await query(`insert into doc_link (agency_id, document_id, object, record_id, created_by, created_at) values ($1,$2,'member',$3,$4,$5) on conflict do nothing`, [ctx.agency.id, doc.id, i.member_id, ctx.user.id, at]); await query(`update doc_intake set filed_at = $3, filed_by = $4, needs_check = false where agency_id = $1 and document_id = $2`, [ctx.agency.id, doc.id, at, ctx.user.id]); }
      // Whose it is is not known: only the people who file may open it until then.
      else await query(`insert into doc_intake (document_id, agency_id, source, received_at) values ($1,$2,'upload',$3) on conflict (document_id) do update set filed_at = null, filed_by = null, needs_check = false, received_at = excluded.received_at`, [doc.id, ctx.agency.id, at]);
      return { sent: sent.length > 0 || links.some((l) => l.opens > 0) || website.some((w) => w.viewed_at) };
    }));
    // The whole story stands in the audit trail, beside no record of either person, so that neither chart tells of the other.
    const numbers = new Map((await query<{ id: string; number: string }>(`select id::text, number from o_member where agency_id = $1 and id::text = any($2::text[])`, [ctx.agency.id, [from, i.member_id].filter(Boolean)])).map((m) => [m.id, m.number])); const who = (id: string | null) => (id ? `member ${numbers.get(id) ?? ''}`.trim() : 'no member');
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'document_refile', object: 'document', recordId: doc.id, recordLabel: doc.name, summary: 'Moved, filed under the wrong person', ip: ctx.ip, userAgent: ctx.userAgent });
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'document_refile', object: 'misfiled_document', recordId: doc.id, recordLabel: doc.number, reason: i.reason, summary: `${String(doc.number)} moved from ${who(from)} to ${who(i.member_id)}${on.length ? `; taken off ${on.map((r) => `${getObject(r.object)!.label.toLowerCase()} ${r.number ?? ''}`.trim()).join(', ')}` : ''}`, ip: ctx.ip, userAgent: ctx.userAgent });
    if (reached.sent) { const [officer] = await peopleWho(ctx.agency.id, 'privacy_officer'); await createTask(ctx, { subject: `Check who received document ${String(doc.number)}, which was filed under the wrong person`, assignee_id: officer?.user_id ?? null, due_date: agencyToday(ctx), priority: 'high', source: 'Documents', source_key: `document:${doc.id}:misfiled`, lines: [['Document', String(doc.number)], ['Moved by', ctx.user.name], { open: 'Open audit log', to: '/setup/audit' }] }); }
    // The paper of a finished record is gone: somebody looks whether the record still stands without it.
    for (const r of on.filter((x) => x.pointed)) await createTask(ctx, { subject: `Check ${getObject(r.object)!.label.toLowerCase()} ${r.number ?? ''}: its file was about another person`.replace('  ', ' '), assignee_id: ctx.user.id, due_date: agencyToday(ctx), member_id: from, source: 'Documents', source_key: `document:${doc.id}:${r.id}`, lines: [{ open: 'Open record', to: `/o/${r.object}/${r.id}` }] });
    // The fixed copies of a finished record may name the file. They leave the chart, and a new copy without it is made.
    for (const r of on.filter((x) => ['note', 'form_response'].includes(x.object))) {
      const old = await openTags('keeping', () => query<{ id: string }>(`update o_document set deleted_at = $4, error_at = $4, error_object = $2, error_record_id = $3, updated_at = $4 where agency_id = $1 and error_at is null and deleted_at is null and id in (select document_id from record_copy where agency_id = $1 and object = $2 and record_id::text = $3 and document_id is not null) returning id`, [ctx.agency.id, r.object, r.id, at]));
      if (old.length) await (await import('./record-copies.js')).fileRecordCopies(ctx.agency.id, 1, { object: r.object, id: r.id }).catch(logFailure('Copy without the removed file'));
    }
    return { moved: true, unfiled: !i.member_id };
  },
});

defineAction({
  name: 'list_removed_files', title: 'List the files taken off a record', effect: 'read', permission: ['document.view'],
  description: 'The files that were taken off a record because they were filed under the wrong person: when and by whom. It never says whose they are.',
  input: z.object({ object: z.string().max(60).describe('The kind of record'), record_id: z.uuid().describe('The record') }),
  run: async (ctx, i) => { await getRecord(ctx, i.object, i.record_id, { audit: false }); return { removed: (await removedFrom(ctx.agency.id, i.object, i.record_id)).map((r) => ({ at: r.removed_at, by: r.removed_by_name })) }; },
});
