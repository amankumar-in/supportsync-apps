// The files of what was signed, sent or approved stay with it, whether the paper was signed on screen or uploaded. Every way to delete, replace or take away a file asks here.
// Nobody marks the file itself: the record that points to it decides, so a paper is kept from the moment its record is signed. Precedent: Epic, where a scan filed to a signed document cannot be removed from it.
import { query } from '../../db/client.js';
import { openTags } from '../../db/scope.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, HttpError } from '../../lib/errors.js';
import { audit } from '../../platform/audit.js';
import { tableOf } from '../../platform/ddl.js';
import { allObjects, getObject } from '../../platform/registry.js';
import type { HookContext, ObjectDef, RecordRow } from '../../platform/types.js';

/** What says that a record was signed, sent or approved. */
const SIGNED = ['signed_on', 'signed_at', 'member_signed_at', 'approved_at', 'approved_on', 'sent_on', 'sent_at'];
/** These cannot be deleted while other records use them, which says nothing about their own files. */
const IN_USE = new Set(['member', 'coverage', 'task', 'training_course']);
/** Checked by themselves: a request for a signature, a sending. */
const APART = new Set(['document', 'signature_request', 'document_send']);

type Who = Omit<HookContext, 'query' | 'system'> & { ip?: string | null; userAgent?: string | null };
export const whoIs = (ctx: Ctx): Who => ({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, can: (p) => ctx.can(p), ip: ctx.ip, userAgent: ctx.userAgent });

/** The kinds that are marked as entered in error (objects/entered-in-error.ts). A note has a way of its own and stays in the chart. */
export const mayBeError = (def: ObjectDef): boolean => def.key !== 'note' && def.fields.some((f) => f.key === 'error_at');

interface Pointer { def: ObjectDef; one: string[]; many: string[] }
let known: Pointer[] | null = null;
const pointers = (): Pointer[] => (known ??= allObjects().filter((def) => !APART.has(def.key)).map((def) => ({ def, one: def.fields.filter((f) => !f.custom && !f.sql && f.ref === 'document').map((f) => f.key), many: def.fields.filter((f) => !f.custom && !f.sql && f.listOf === 'document').map((f) => f.key) })).filter((p) => p.one.length + p.many.length > 0));

/** Who may put a file right that a signed or finished record holds: whoever may mark such a record as entered in error. */
export const mayMoveFiles = (can: (permission: string) => boolean): boolean => can('document.edit') && (can('notes.amend_signed') || allObjects().some((o) => mayBeError(o) && can(`${o.key}.delete`)));
/** The fields with which a record of this kind points to a file. */
export const pointsWith = (object: string): { one: string[]; many: string[] } => pointers().find((x) => x.def.key === object) ?? { one: [], many: [] };
/** The files a record of this kind points to with fields of its own. */
export const filesOf = (object: string, record: Record<string, unknown>): string[] => { const p = pointers().find((x) => x.def.key === object); return p ? [...p.one.map((f) => record[f]), ...p.many.flatMap((f) => (Array.isArray(record[f]) ? record[f] as unknown[] : []))].filter((v): v is string => typeof v === 'string' && v !== '') : []; };

export interface Holder { object: string; id: string; row: RecordRow }
/** The records that point to this file with a field of their own and are on file, those entered in error too. Call inside `openTags('keeping', …)`. */
export async function holdersOf(agencyId: string, documentId: string): Promise<Holder[]> {
  const found = await query<{ object: string; id: string }>(pointers().map(({ def, one, many }) => `select '${def.key}' as object, t.id::text as id from ${tableOf(def)} t where t.agency_id = $1 and (t.deleted_at is null${def.fields.some((f) => f.key === 'error_at') ? ' or t.error_at is not null' : ''}) and (${[...one.map((f) => `t.${f}::text = $2`), ...many.map((f) => `t.${f}::text like '%' || $2 || '%'`)].join(' or ')})`).join(' union all '), [agencyId, documentId]);
  return Promise.all(found.map(async (h) => ({ ...h, row: (await query<RecordRow>(`select * from ${tableOf(h.object)} where id = $1 and agency_id = $2`, [h.id, agencyId]))[0]! })));
}

const signedDay = (def: ObjectDef, row: RecordRow): string | null => { const at = SIGNED.filter((k) => def.fields.some((f) => f.key === k) && row[k]).map((k) => (row[k] instanceof Date ? (row[k] as Date).toISOString() : String(row[k])).slice(0, 10)).sort(); return at[0] ?? null; };
/** Signed, sent, approved, finished or entered in error: such a record is not deleted, so neither is its paper. */
async function isFinal(who: Who, object: string, row: RecordRow): Promise<boolean> {
  const def = getObject(object)!; if (row.error_at || signedDay(def, row)) return true;
  if (IN_USE.has(object)) return false; if (def.neverDeleted) return true; if (!def.hooks?.beforeDelete) return false;
  try { await def.hooks.beforeDelete({ agencyId: who.agencyId, userId: who.userId, userName: who.userName, query, can: who.can }, row); return false; }
  catch (e) { if (e instanceof HttpError && e.statusCode < 500) return true; throw e; }
}

/** The signed or finished record that keeps this file, or null. A file hung on a record later than its signature is an attachment and no part of it. */
export const keptWith = (who: Who, documentId: string, only?: { object: string; id: string }): Promise<Holder | null> => openTags('keeping', async () => {
  if (!only) for (const h of await holdersOf(who.agencyId, documentId)) if (await isFinal(who, h.object, h.row)) return h;
  const links = await query<{ object: string; record_id: string; day: string }>(`select object, record_id::text, agency_day(agency_id, created_at)::text as day from doc_link where agency_id = $1 and document_id = $2 and object <> 'member' and ($3::text is null or (object = $3 and record_id::text = $4))`, [who.agencyId, documentId, only?.object ?? null, only?.id ?? null]);
  for (const l of links) {
    const def = getObject(l.object); if (!def || APART.has(l.object)) continue;
    const [row] = await query<RecordRow>(`select * from ${tableOf(def)} where id = $1 and agency_id = $2`, [l.record_id, who.agencyId]); if (!row || (row.deleted_at && !row.error_at)) continue;
    const day = signedDay(def, row); if (day ? l.day <= day : mayBeError(def) && await isFinal(who, l.object, row)) return { object: l.object, id: l.record_id, row };
  }
  return null;
});

/** Refuses to delete, replace or take away the paper of a signed or finished record, and keeps the refusal in the audit trail. */
export async function refuseSigned(who: Who, documentId: string, tried: string, only?: { object: string; id: string }): Promise<void> {
  const holder = await keptWith(who, documentId, only); if (!holder) return;
  await audit({ agencyId: who.agencyId, userId: who.userId, userName: who.userName, action: 'security_event', object: 'document', recordId: documentId, summary: `Refused to ${tried} the paper of a signed or finished record`, ip: who.ip, userAgent: who.userAgent });
  // Which record it is says something about the member: only for who may read that kind, and never of a restricted one.
  const def = getObject(holder.object)!; const name = who.can(`${holder.object}.view`) && !holder.row.sensitive_tags && holder.row.number ? `${def.label} ${String(holder.row.number)}` : null;
  // A copy that the product made of the record says what the record says. Any other file can be about somebody else than its record.
  const [file] = await openTags('keeping', () => query<{ kind: string | null; signature: boolean }>(`select kind, exists (select 1 from o_signature_request r where r.agency_id = $1 and r.deleted_at is null and (r.document_id = d.id or r.signed_document_id = d.id)) as signature from o_document d where d.agency_id = $1 and d.id = $2`, [who.agencyId, documentId]));
  const own = file?.kind === 'record_copy' || file?.signature; const wrong = !name || holder.row.error_at ? '' : holder.object === 'note' || mayBeError(def) ? ' If the record is wrong, mark it as entered in error.' : '';
  const way = own ? '' : mayMoveFiles(who.can) ? ' If the file is about another person, choose “Filed under the wrong person” in its menu.' : ' If the file is about another person, ask somebody who may mark records as entered in error, such as a supervisor.';
  throw badRequest(`This file belongs to ${name ? `${name}, which` : 'a record that'} is signed or finished, so it stays with it.${way}${wrong}`);
}
