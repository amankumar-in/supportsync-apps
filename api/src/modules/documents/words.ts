// A document on screen whose words belong to records. The record keeps the plain words, which every list, print, plan file and search reads; this
// module keeps what plain words cannot hold: paragraphs, bold, lists, open suggestions and comments. The record always wins: when its words were
// changed elsewhere, the kept form no longer fits and is not used. Precedents: Google Docs (suggestions, comments), Epic NoteWriter.
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { HttpError, badRequest, conflict, notFound } from '../../lib/errors.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { registerDdl } from '../../platform/ddl.js';
import { getRecord, updateRecord } from '../../platform/engine.js';
import type { RecordRow } from '../../platform/types.js';
import { requirePen } from '../clinical/pen.js';
import { COMMENTED, addComment, assertCommented, commentsOf, commentsOn, knownComments, resolveComment, type Commented } from './comments.js';
import type { DocNode } from './signed-doc.js';

registerDdl(`create table if not exists doc_part (agency_id uuid not null references agency(id) on delete cascade, root_object text not null, root_id uuid not null, object text not null, record_id uuid not null, field text not null, plain text not null, doc jsonb not null, updated_at timestamptz not null, updated_by text, primary key (agency_id, object, record_id, field))`);
registerDdl(`create index if not exists doc_part_root on doc_part (agency_id, root_object, root_id)`);
registerDdl(`create table if not exists doc_suggestion (agency_id uuid not null references agency(id) on delete cascade, root_object text not null, root_id uuid not null, id text not null, by_user text not null, by_name text not null, why text, created_at timestamptz not null, settled_at timestamptz, settled_by text, settled_name text, taken boolean, primary key (agency_id, root_object, root_id, id))`);

/** A record that is read and written as one document: which fields of which records it is made of. */
interface Kind { fields: Record<string, { parent?: string; fields: string[]; /** Fields that keep words by name, such as the answers to a note template. */ maps?: string[] }>; /** Its words are saved together with the rest of the record, by the record's own route. */ own?: boolean; /** May its words be changed now. */ open: (record: RecordRow) => boolean; label: string }
const kinds = new Map<string, Kind>();
export const documentKind = (object: string, kind: Kind) => { kinds.set(object, kind); };
const kindOf = (object: string): Kind => { const k = kinds.get(object); if (!k) throw badRequest('This record is not written as a document.'); return k; };

const HOLD = /\u200b/g;
const BLOCKS = new Set(['paragraph', 'heading', 'blockquote', 'bulletList', 'orderedList', 'listItem', 'horizontalRule', 'table', 'tableRow', 'tableHeader', 'tableCell']);
const MARKS = new Set(['bold', 'italic', 'underline', 'strike', 'link', 'comment', 'insertion', 'deletion', 'modification']);
const has = (n: DocNode, kind: string) => (n.marks ?? []).some((m) => m.type === kind);

/** Only what a document may hold comes in; a link goes to a page, a mail address or a phone and nowhere else. */
function check(n: DocNode, depth = 0): void {
  if (depth > 20) throw badRequest('This text is nested too deeply to save.');
  if (!(BLOCKS.has(n.type) || n.type === 'text' || n.type === 'hardBreak')) throw badRequest(`This text holds something that cannot be saved (${n.type}).`);
  for (const m of n.marks ?? []) { if (!MARKS.has(m.type)) throw badRequest(`This text holds something that cannot be saved (${m.type}).`); if (m.type === 'link' && !/^(https?:|mailto:|tel:)/i.test(String(m.attrs?.href ?? ''))) throw badRequest('Links must start with https://.'); }
  for (const c of n.content ?? []) check(c, depth + 1);
}
/** The words as they stand on the record: a suggestion changes nothing until someone accepts it. */
export function plainOf(blocks: DocNode[]): string {
  const inline = (n: DocNode): string => (has(n, 'insertion') ? '' : n.type === 'hardBreak' ? '\n' : n.type === 'text' ? (n.text ?? '').replace(HOLD, '') : (n.content ?? []).map(inline).join(''));
  const lines = (n: DocNode, indent = ''): string[] => {
    if (has(n, 'insertion') || n.type === 'horizontalRule') return [];
    if (n.type === 'bulletList' || n.type === 'orderedList') return (n.content ?? []).filter((x) => !has(x, 'insertion')).flatMap((item, i) => { const [first = '', ...rest] = (item.content ?? []).flatMap((c) => lines(c, `${indent}  `)); return [`${indent}${n.type === 'orderedList' ? `${i + 1}.` : '-'} ${first.trimStart()}`, ...rest]; });
    if (n.type === 'tableRow') { const cells = (n.content ?? []).map((c) => inline(c).trim()); return cells.some(Boolean) ? [cells.join(' | ')] : []; }
    if (n.type === 'table' || n.type === 'blockquote') return (n.content ?? []).flatMap((c) => lines(c, indent));
    return [`${indent}${inline(n)}`];
  };
  return blocks.flatMap((b) => lines(b)).join('\n').replace(/[ \t]+$/gm, '').replace(/^\s+|\s+$/g, '');
}
/** Suggested and commented places taken out, so that two forms can be compared by their words and looks alone. */
const without = (blocks: DocNode[], drop: string[]): DocNode[] => {
  const walk = (list: DocNode[]): DocNode[] => { const out: DocNode[] = []; for (const n of list) { const c: DocNode = { ...n, marks: (n.marks ?? []).filter((m) => !drop.includes(m.type)), ...(n.content ? { content: walk(n.content) } : {}) }; if (!c.marks!.length) delete c.marks; const last = out.at(-1); if (c.type === 'text' && last?.type === 'text' && JSON.stringify(last.marks) === JSON.stringify(c.marks)) last.text = `${last.text ?? ''}${c.text ?? ''}`; else out.push(c); } return out; };
  return walk(blocks);
};
/** One spelling, whatever order the keys came in (the database keeps its own) and whether an unset value is null or missing. */
const spelled = (v: unknown): string => JSON.stringify(v, (_k, x: unknown) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).filter(([, y]) => y !== null && y !== undefined && !(typeof y === 'object' && !Object.values(y as object).some((z) => z !== null))).sort(([a], [b]) => (a < b ? -1 : 1))) : x));
const idsIn = (blocks: DocNode[], types: string[], out = new Set<string>()): Set<string> => { for (const n of blocks) { for (const m of n.marks ?? []) if (types.includes(m.type)) out.add(String(m.attrs?.id)); idsIn(n.content ?? [], types, out); } return out; };
const SUGGESTED = ['insertion', 'deletion', 'modification'];

/** `objectives.2` is the third line of a list kept on the record, `content.plan` the answer named plan. */
const valueOf = (r: RecordRow, field: string): string => { const [name, index] = field.split('.'); const list = r[name!]; const v = index === undefined ? list : Array.isArray(list) ? (list as Array<{ text?: string }>)[Number(index)]?.text : (list as Record<string, unknown> | null)?.[index]; return String(v ?? '').replace(/\r\n/g, '\n').replace(/[ \t]+$/gm, '').replace(/^\s+|\s+$/g, ''); };
export const partKey = (object: string, id: unknown, field: string) => `${object}:${String(id)}:${field}`;

export interface Words { parts: Record<string, DocNode[]>; suggestions: Array<{ id: string; by: string; mine: boolean; why: string | null; at: string }>; comments: Array<{ id: string; by: string; at: string; words: string; quote: string | null; mayResolve: boolean; replies: Array<{ id: string; by: string; at: string; words: string }> }> }
/** Everything a document holds beyond the plain words of its records. A kept form whose words the record no longer has is left out. */
export async function wordsOf(ctx: Ctx, object: string, id: string, records: Record<string, RecordRow[]>): Promise<Words> {
  const [parts, suggestions, comments] = await Promise.all([
    query<{ object: string; record_id: string; field: string; plain: string; doc: DocNode[] }>(`select object, record_id, field, plain, doc from doc_part where agency_id = $1 and root_object = $2 and root_id = $3`, [ctx.agency.id, object, id]),
    query<{ id: string; by_user: string; by_name: string; why: string | null; created_at: Date }>(`select id, by_user, by_name, why, created_at from doc_suggestion where agency_id = $1 and root_object = $2 and root_id = $3 and settled_at is null`, [ctx.agency.id, object, id]),
    commentsOn(ctx.agency.id, object, id),
  ]);
  const fits = parts.filter((p) => { const r = records[p.object]?.find((x) => x.id === p.record_id); return r && valueOf(r, p.field) === p.plain; });
  const open = new Set(fits.flatMap((p) => [...idsIn(p.doc, SUGGESTED)])); const line = (c: (typeof comments)[number]) => ({ id: c.id, by: c.by_name, at: new Date(c.created_at).toISOString(), words: c.words });
  return {
    parts: Object.fromEntries(fits.map((p) => [partKey(p.object, p.record_id, p.field), p.doc])),
    suggestions: suggestions.filter((s) => open.has(s.id)).map((s) => ({ id: s.id, by: s.by_name, mine: s.by_user === ctx.user.id, why: s.why, at: new Date(s.created_at).toISOString() })),
    comments: comments.filter((c) => !c.parent_id && !c.resolved_at).map((c) => ({ ...line(c), quote: c.quote, mayResolve: c.by_user === ctx.user.id || ctx.can(`${object}.edit`), replies: comments.filter((r) => r.parent_id === c.id).map(line) })),
  };
}
/** How many suggestions nobody has decided yet. A document with one cannot be approved or signed. */
export const openSuggestions = (w: Words): number => new Set(Object.values(w.parts).flatMap((p) => [...idsIn(p, SUGGESTED)])).size;
export const withoutComments = (parts: Words['parts']): Words['parts'] => Object.fromEntries(Object.entries(parts).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, p]) => [k, without(p, ['comment'])]));
/** The kept forms go with the records into a new version. Comments and suggestions stay with the version they were about. */
export async function copyWords(ctx: Ctx, object: string, from: string, to: string, ids: Map<string, string>): Promise<void> {
  const parts = await query<{ object: string; record_id: string; field: string; plain: string; doc: DocNode[] }>(`select object, record_id, field, plain, doc from doc_part where agency_id = $1 and root_object = $2 and root_id = $3`, [ctx.agency.id, object, from]);
  for (const p of parts) { const next = p.record_id === from ? to : ids.get(p.record_id); if (next && !idsIn(p.doc, SUGGESTED).size) await keep(ctx, { object, id: to }, { object: p.object, id: next, field: p.field, plain: p.plain, doc: without(p.doc, ['comment']) }); }
}
const keep = (ctx: Ctx, root: { object: string; id: string }, p: { object: string; id: string; field: string; plain: string; doc: DocNode[] }) => query(
  `insert into doc_part (agency_id, root_object, root_id, object, record_id, field, plain, doc, updated_at, updated_by) values ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10)
   on conflict (agency_id, object, record_id, field) do update set plain = excluded.plain, doc = excluded.doc, updated_at = excluded.updated_at, updated_by = excluded.updated_by`,
  [ctx.agency.id, root.object, root.id, p.object, p.id, p.field, p.plain, JSON.stringify(p.doc), now(), ctx.user.id]);

const root = { object: z.enum(['care_plan', 'note']).describe('Kind of document.'), record_id: z.uuid().describe('The document.') };
/** The kept form of one part, written by the record's own route after the plain words are on the record. */
export const keepPart = (ctx: Ctx, root: { object: string; id: string }, field: string, doc: DocNode[]) => keep(ctx, root, { object: root.object, id: root.id, field, plain: plainOf(doc), doc });
export function checkPart(doc: DocNode[]): string { for (const b of doc) check(b); if (JSON.stringify(doc).length > 400_000) throw badRequest('This text is too long. Shorten it and save again.'); return plainOf(doc); }
export const block = z.custom<DocNode>((v) => Boolean(v) && typeof v === 'object' && typeof (v as DocNode).type === 'string');
const Part = z.object({ object: z.string().max(60).describe('Kind of record the words belong to.'), id: z.uuid().describe('That record.'), field: z.string().max(80).describe('Its field.'), was: z.string().max(100_000).describe('The plain words this window started from.'), doc: z.array(block).max(2000).describe('The words with their form.') });
async function partOf(ctx: Ctx, i: { object: string; record_id: string }, p: { object: string; id: string; field: string }): Promise<RecordRow> {
  const kind = kindOf(i.object); const own = kind.fields[p.object]; const [name, index] = p.field.split('.');
  if (!own?.fields.includes(name!) || (index !== undefined && !(own.maps?.includes(name!) ? /^[\w-]{1,80}$/ : /^\d{1,3}$/).test(index))) throw badRequest('This text isn’t part of this document. Refresh the page.');
  const r = await getRecord(ctx, p.object, p.id); if (own.parent ? r[own.parent] !== i.record_id : r.id !== i.record_id) throw badRequest('This text isn’t part of this document. Refresh the page.'); return r;
}

defineAction({
  name: 'save_document_words', title: 'Save document text', effect: 'change', permission: [], description: 'Saves what was typed into a document, each part to the record it belongs to. Used by the writing screen only.',
  input: z.object({ ...root, tab: z.string().min(8).max(64).describe('Names the open window.'), parts: z.array(Part).min(1).max(60).describe('The parts that changed.') }),
  run: async (ctx, i) => {
    const kind = kindOf(i.object); const doc = await getRecord(ctx, i.object, i.record_id); if (!ctx.can(`${i.object}.edit`)) throw notFound(kind.label); if (!kind.open(doc)) throw badRequest(`This ${kind.label.toLowerCase()} is locked.`); if (kind.own) throw badRequest('This section is saved with the document.');
    await requirePen(ctx, i.object, i.record_id, i.tab); const refused: Array<{ key: string; message: string; stale: boolean }> = []; const saved: Array<{ key: string; plain: string }> = [];
    for (const p of i.parts) {
      const key = partKey(p.object, p.id, p.field); for (const b of p.doc) check(b); if (JSON.stringify(p.doc).length > 400_000) throw badRequest('This text is too long. Shorten it and save again.');
      const r = await partOf(ctx, i, p); const before = valueOf(r, p.field); const plain = plainOf(p.doc);
      if (before !== p.was && before !== plain) { refused.push({ key, message: 'Someone else changed this text. Refresh and try again.', stale: true }); continue; }
      const [name, index] = p.field.split('.');
      try {
        if (before !== plain) {
          if (index === undefined) await updateRecord(ctx, p.object, p.id, { [name!]: plain || null });
          else { const list = [...((r[name!] as Array<Record<string, unknown>> | null) ?? [])]; if (!list[Number(index)]) throw badRequest('This line is no longer in the plan.'); if (!plain) throw badRequest('Write the objective, or remove it.'); list[Number(index)] = { ...list[Number(index)], text: plain }; await updateRecord(ctx, p.object, p.id, { [name!]: list }); }
        }
        await keep(ctx, { object: i.object, id: i.record_id }, { object: p.object, id: p.id, field: p.field, plain, doc: p.doc }); saved.push({ key, plain });
      } catch (e) { if (e instanceof HttpError && e.statusCode === 400) refused.push({ key, message: e.message, stale: false }); else throw e; }
    }
    return { at: now().toISOString(), saved, refused };
  },
});
defineAction({
  name: 'keep_suggestion', title: 'Record who suggested a change', effect: 'change', permission: [], description: 'Keeps who suggested a change in a document and why, or that it was accepted or rejected. Used by the writing screen only.',
  input: z.object({ ...root, ids: z.array(z.string().min(1).max(64)).min(1).max(200).describe('The suggestions.'), why: z.string().trim().max(500).nullish().describe('The reason, in a sentence.'), settled: z.enum(['accepted', 'rejected']).nullish().describe('What was decided.') }),
  run: async (ctx, i) => {
    const doc = await getRecord(ctx, i.object, i.record_id); if (!ctx.can(`${i.object}.edit`) || !kindOf(i.object).open(doc)) throw badRequest('This document is locked.'); const base = [ctx.agency.id, i.object, i.record_id];
    if (i.settled) await query(`update doc_suggestion set settled_at = $5, settled_by = $6, settled_name = $7, taken = $8 where agency_id = $1 and root_object = $2 and root_id = $3 and id = any($4::text[]) and settled_at is null`, [...base, i.ids, now(), ctx.user.id, ctx.user.name, i.settled === 'accepted']);
    else for (const id of i.ids) await query(`insert into doc_suggestion (agency_id, root_object, root_id, id, by_user, by_name, why, created_at) values ($1, $2, $3, $4, $5, $6, $7, $8) on conflict (agency_id, root_object, root_id, id) do update set why = excluded.why where doc_suggestion.by_user = excluded.by_user`, [...base, id, ctx.user.id, ctx.user.name, i.why || null, now()]);
    return { kept: i.ids.length };
  },
});
/** The place of a comment is marked in the text. On a locked document nothing else about the text may differ. Answers with the ID the mark carries. */
async function markPlace(ctx: Ctx, i: { object: Commented; record_id: string }, part: { object: string; id: string; field: string; doc: DocNode[] }): Promise<string> {
  const marks = [...idsIn(part.doc, ['comment'])]; const known = await knownComments(ctx, i.object, i.record_id, marks); const fresh = marks.filter((m) => !known.has(m)); const id = fresh.length === 1 && z.uuid().safeParse(fresh[0]).success ? fresh[0]! : randomUUID();
  for (const b of part.doc) check(b); const r = await partOf(ctx, i, part); const plain = plainOf(part.doc); if (plain !== valueOf(r, part.field)) throw conflict('The text changed. Select it again.');
  const [old] = await query<{ doc: DocNode[]; plain: string }>(`select doc, plain from doc_part where agency_id = $1 and object = $2 and record_id = $3 and field = $4`, [ctx.agency.id, part.object, part.id, part.field]);
  if (old && old.plain === plain && spelled(without(old.doc, ['comment'])) !== spelled(without(part.doc, ['comment'])) && !(kindOf(i.object).open(await getRecord(ctx, i.object, i.record_id)) && ctx.can(`${i.object}.edit`))) throw conflict('A comment cannot change the text.');
  await keep(ctx, { object: i.object, id: i.record_id }, { ...part, plain }); return id;
}
const about = { object: z.enum(COMMENTED).describe('Kind of document: a file, a care plan or a note.'), record_id: z.uuid().describe('The document.') };
defineAction({
  name: 'list_document_comments', title: 'See comments on a document', effect: 'read', permission: [], description: 'Comments on a file, a care plan or a note, with their replies, and whether each is resolved.',
  input: z.object(about), run: (ctx, i) => commentsOf(ctx, i.object, i.record_id),
});
defineAction({
  name: 'comment_on_document', title: 'Comment on a document', effect: 'change', permission: [], description: 'Adds a comment about a file, or about a few words of a care plan or a note, or a reply to one, and tells the people it concerns. A comment changes no words and is not part of the signed copy.',
  input: z.object({ ...about, words: z.string().trim().min(1, 'Write the comment.').max(4000).describe('The comment.'), quote: z.string().max(400).nullish().describe('The words it is about. Needed for a care plan or a note.'), page: z.number().int().min(1).nullish().describe('The page of the file it is about.'), reply_to: z.uuid().nullish().describe('The comment it answers.'), mentions: z.array(z.string()).max(20).optional().describe('User IDs of people to tell.'), part: Part.omit({ was: true }).nullish().describe('The part of the document with the place marked. Given by the writing screen.') }),
  run: async (ctx, i) => {
    await assertCommented(ctx, i.object, i.record_id, i.reply_to ?? null); if (i.object !== 'document' && !i.reply_to && !i.quote) throw fieldError('quote', 'Select the text to comment on.');
    const id = i.part && !i.reply_to ? await markPlace(ctx, i, i.part) : randomUUID(); await addComment(ctx, { id, object: i.object, record_id: i.record_id, words: i.words, quote: i.quote ?? null, page: i.page ?? null, reply_to: i.reply_to ?? null, mentions: i.mentions ?? [] }); return { id };
  },
});
defineAction({
  name: 'resolve_comment', title: 'Resolve a comment', effect: 'change', permission: [], description: 'Closes a comment on a file, a care plan or a note, or opens it again. The comment and its replies stay in the history.',
  input: z.object({ ...about, id: z.uuid().describe('The comment.'), resolved: z.boolean().optional().describe('False opens it again.') }), run: async (ctx, i) => { await resolveComment(ctx, i.object, i.record_id, i.id, i.resolved ?? true); return { resolved: i.resolved ?? true }; },
});
