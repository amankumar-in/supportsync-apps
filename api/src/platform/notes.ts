// What a note on a record can hold beside its words: simple formatting, people it is meant for, and files of the record. A note is kept
// as plain text, which search, export, print and the checks read. Its formatting stands beside it and is only for the screen.
import { registerDdl } from './ddl.js';
import { query } from '../db/client.js';
import { now } from '../lib/clock.js';
import type { Ctx } from '../lib/context.js';
import { badRequest } from '../lib/errors.js';
import { notify, registerNotificationEvent } from '../modules/messaging/notify.js';
import { fieldError } from './actions.js';
import { visibleIds } from './engine.js';
import type { RecordRow } from './types.js';

registerDdl(
  `create table if not exists activity_draft (agency_id uuid not null references agency(id) on delete cascade, user_id text not null, object text not null, record_id uuid not null, body text not null, updated_at timestamptz not null, primary key (agency_id, user_id, object, record_id))`,
);
registerNotificationEvent({ key: 'record.mention', group: 'Records', label: 'Someone mentions me in a note', defaults: { push: true, email: 'daily' } });

const KEPT = new Set(['b', 'strong', 'i', 'em', 'u', 's', 'ul', 'ol', 'li', 'a', 'p', 'div', 'br', 'h3', 'h4', 'pre', 'code', 'table', 'tbody', 'thead', 'tr', 'td', 'th', 'img', 'span']);
/** Marks that start a line of their own in the plain words. */
const LINES = ['p', 'div', 'li', 'ul', 'ol', 'h3', 'h4', 'pre', 'table', 'tr'];
const attr = (rest: string, name: string): string => { const m = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i').exec(rest); return plain(m?.[1] ?? m?.[2] ?? '').trim(); };
/** A mention of a person or a record is kept as its ID. A record's name is never stored: each reader is shown only what they may see (TASK-009). */
const REF = /^(member|task|episode|referral|user):[0-9A-Za-z_-]{6,64}$/;
const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const plain = (s: string) => s.replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|([a-z]+));/gi, (all, d?: string, x?: string, n?: string) => {
  if (n) return NAMED[n.toLowerCase()] ?? all;
  const code = d ? Number(d) : parseInt(x!, 16); return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
});
const safe = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Formatted text built again from its words and the few allowed marks, so nothing else that was sent is kept, and the same as plain text. */
export function readNote(html: string): { text: string; html: string | null } {
  let text = ''; let out = ''; let marked = false; const open: string[] = []; const lists: Array<number | null> = []; let hidden = false;
  const line = () => { if (text && !text.endsWith('\n')) text += '\n'; };
  for (const [part] of html.replace(/<(script|style|iframe|object|svg|template)\b[\s\S]*?<\/\1\s*>/gi, '').replace(/<!--[\s\S]*?-->/g, '').matchAll(/<\/?[a-z][^>]*>|[^<]+|</gi)) {
    const tag = /^<(\/?)([a-z][a-z0-9]*)\b([^>]*)>$/i.exec(part);
    if (!tag) { if (hidden) continue; const words = plain(part); text += words; out += safe(words); continue; }
    const name = tag[2]!.toLowerCase(); if (!KEPT.has(name)) continue;
    if (name === 'br') { text += '\n'; out += '<br>'; continue; }
    if (name === 'img') {
      // A picture is one of the files on record, fetched with the reader's own access; an address from outside is never kept.
      const file = attr(tag[3]!, 'data-doc'); if (tag[1] || !/^[0-9a-f-]{36}$/i.test(file)) continue;
      text += '[Image]'; marked = true; out += `<img data-doc="${file}" alt="Image">`; continue;
    }
    if (tag[1]) {
      const at = open.lastIndexOf(name); if (at < 0) continue;
      while (open.length > at) { const was = open.pop()!; out += `</${was}>`; if (was === 'ul' || was === 'ol') lists.pop(); if (LINES.includes(was)) line(); if (was === 'td' || was === 'th') text += ' '; if (was === 'a') hidden = false; }
      continue;
    }
    let mark = `<${name}>`; const ref = name === 'a' || name === 'span' ? attr(tag[3]!, 'data-ref') : '';
    if (name === 'span' && !REF.test(ref)) continue;
    if (name === 'a') {
      if (REF.test(ref) && !ref.startsWith('user:')) { const word = `@${ref.split(':')[0]}`; out += `<a data-ref="${ref}">${word}`; text += word; marked = true; hidden = true; open.push('a'); continue; }
      const href = attr(tag[3]!, 'href'); // A web address, an email or a number, or a screen of the app itself (never a route of the server).
      if (!/^(https?:|mailto:|tel:)/i.test(href) && !/^\/(?!api\/|[/\\])/.test(href)) continue; mark = `<a href="${safe(href)}">`;
    }
    if (name === 'span') mark = `<span data-ref="${ref}">`;
    if (name === 'ul' && attr(tag[3]!, 'data-check')) mark = '<ul data-check="list">';
    const ticked = name === 'li' && attr(tag[3]!, 'data-done') === 'yes'; if (ticked) mark = '<li data-done="yes">';
    if (LINES.includes(name)) line(); if (!['p', 'div', 'ul', 'ol', 'li'].includes(name)) marked = true;
    if (name === 'ul') lists.push(null); if (name === 'ol') lists.push(0);
    if (name === 'li') { marked = true; const n = lists.at(-1); if (typeof n === 'number') { lists[lists.length - 1] = n + 1; text += `${n + 1}. `; } else text += ticked ? '- (done) ' : '- '; }
    open.push(name); out += mark;
  }
  while (open.length) out += `</${open.pop()!}>`;
  return { text: text.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim(), html: marked ? out : null };
}

export interface NoteInput { rich?: string | null; files?: string[]; mentions?: string[] }
/** The marks a note keeps beside its text. Colleagues it names must be able to open the record, and its files must be the record's own. */
export async function noteMarks(ctx: Ctx, object: string, recordId: string, text: string, html: string | null, input: NoteInput): Promise<Record<string, unknown> & { not_told?: string[] }> {
  const marks: Record<string, unknown> & { not_told?: string[] } = {}; if (html) marks.rich = html;
  if (input.files?.length) {
    const ids = [...new Set(input.files)]; const { listDocuments } = await import('../modules/documents/files.js');
    const own = ctx.can('document.view') ? (await listDocuments(ctx, { object, recordId, viaRecord: true, pageSize: 500 })).documents : [];
    if (ids.some((id) => !own.some((o) => o.id === id))) throw badRequest('A file of this note is no longer on the record. Attach it again.');
    marks.files = ids;
  }
  const groups = await groupMentions(ctx, object, recordId, text, input.mentions ?? []); if (groups.names.length) { marks.mention_groups = groups.names; if (groups.shut.length) marks.not_told = groups.shut; }
  if (input.mentions?.length) {
    const people = (await query<{ id: string; name: string }>(`select u.id, u.name from membership m join "user" u on u.id = m.user_id where m.agency_id = $1 and m.status = 'active' and u.id = any($2)`, [ctx.agency.id, input.mentions])).filter((p) => text.includes(`@${p.name}`));
    const { ctxForUser } = await import('../modules/reports/store.js'); const closed: string[] = [];
    for (const p of people) { const theirs = p.id === ctx.user.id ? ctx : await ctxForUser(ctx.agency.id, p.id); if (!theirs?.can(`${object}.view`) || !(await visibleIds(theirs, object, [recordId])).has(recordId)) closed.push(p.name); }
    if (closed.length) throw fieldError('body', `${closed.join(' and ')} cannot open this record. Take the name out.`);
    if (people.length || groups.people.length) marks.mentions = [...new Set([...people.map((p) => p.id), ...groups.people])];
  }
  return marks;
}

/** A team or a role stands for its people (`team:<id>`, `role:<id>`). Whoever cannot open the record is left out, and the writer hears who. */
export async function groupMentions(ctx: Ctx, object: string, recordId: string, text: string, ids: string[]): Promise<{ names: string[]; people: string[]; shut: string[] }> {
  const out = { names: [] as string[], people: [] as string[], shut: [] as string[] }; const of = (kind: string) => ids.filter((i) => i.startsWith(`${kind}:`)).map((i) => i.slice(5)).filter((i) => /^[0-9a-f-]{36}$/.test(i)); const teams = of('team'); const roles = of('role'); if (!teams.length && !roles.length) return out;
  const found = await query<{ group_name: string; id: string; name: string }>(
    `select t.name as group_name, u.id, u.name from team t join membership m on m.team_id = t.id and m.agency_id = t.agency_id and m.status = 'active' join "user" u on u.id = m.user_id where t.agency_id = $1 and t.id = any($2::uuid[])
     union select r.name, u.id, u.name from role r join membership m on m.agency_id = r.agency_id and m.status = 'active' and (m.role_id = r.id or exists (select 1 from staff_role s where s.agency_id = m.agency_id and s.user_id = m.user_id and s.role_id = r.id and s.ends_on is null)) join "user" u on u.id = m.user_id where r.agency_id = $1 and r.id = any($3::uuid[]) and r.retired_at is null`, [ctx.agency.id, teams, roles]);
  const { ctxForUser } = await import('../modules/reports/store.js'); const seen = new Map<string, boolean>();
  for (const p of found.filter((x) => text.includes(`@${x.group_name}`))) {
    if (!out.names.includes(p.group_name)) out.names.push(p.group_name); if (p.id === ctx.user.id || seen.has(p.id)) continue;
    const theirs = await ctxForUser(ctx.agency.id, p.id); const may = Boolean(theirs?.can(`${object}.view`) && (await visibleIds(theirs, object, [recordId])).has(recordId)); seen.set(p.id, may); (may ? out.people : out.shut).push(may ? p.id : p.name);
  }
  return out;
}

/** Tells the people a note names, once each. The notice says where the note is and nothing of what it says. */
export async function tellMentioned(ctx: Ctx, object: string, label: string, record: RecordRow, ids: unknown, before: unknown = []): Promise<void> {
  const told = new Set(Array.isArray(before) ? before : []);
  for (const id of Array.isArray(ids) ? (ids as string[]) : []) if (id !== ctx.user.id && !told.has(id)) await notify(ctx.agency.id, id, { event: 'record.mention', kind: 'mention', title: `${ctx.user.name} mentioned you in a note`, body: `${label}: ${String(record._name ?? record.number ?? '')}`, link: `/o/${object}/${record.id}` });
}

/** Files are kept on a note by number. Their names are read now, and only of the files this person may open. */
export async function withFiles<T extends { meta?: unknown }>(ctx: Ctx, entries: T[]): Promise<T[]> {
  const filesOf = (e: T) => (e.meta as { files?: string[] } | null)?.files ?? []; const ids = [...new Set(entries.flatMap(filesOf))]; if (!ids.length) return entries;
  const { listDocuments } = await import('../modules/documents/files.js');
  // The person may read the record the note is on, so its files are read the way the record's own list of files is.
  const names = new Map((ctx.can('document.view') ? (await listDocuments(ctx, { ids, viaRecord: true, pageSize: 500 })).documents : []).map((d) => [d.id, d.name]));
  return entries.map((e) => (filesOf(e).length ? { ...e, meta: { ...(e.meta as object), files: filesOf(e).filter((id) => names.has(id)).map((id) => ({ id, name: names.get(id) })) } } : e));
}

const DRAFT_DAYS = 30;
/** What this person began to write on this record and did not save as a note yet. Only they read it. */
export async function noteDraft(ctx: Ctx, object: string, recordId: string): Promise<string | null> {
  const [d] = await query<{ body: string }>(`select body from activity_draft where agency_id = $1 and user_id = $2 and object = $3 and record_id = $4 and updated_at > $5::timestamptz - make_interval(days => ${DRAFT_DAYS})`, [ctx.agency.id, ctx.user.id, object, recordId, now()]); return d?.body ?? null;
}
export async function keepDraft(ctx: Ctx, object: string, recordId: string, html: string): Promise<void> {
  const note = readNote(html); const at = now();
  await query(`delete from activity_draft where agency_id = $1 and ((user_id = $2 and object = $3 and record_id = $4) or updated_at < $5::timestamptz - make_interval(days => ${DRAFT_DAYS}))`, [ctx.agency.id, ctx.user.id, object, recordId, at]);
  if (note.text) await query(`insert into activity_draft (agency_id, user_id, object, record_id, body, updated_at) values ($1,$2,$3,$4,$5,$6) on conflict (agency_id, user_id, object, record_id) do update set body = excluded.body, updated_at = excluded.updated_at`, [ctx.agency.id, ctx.user.id, object, recordId, note.html ?? safe(note.text).replace(/\n/g, '<br>'), at]);
}
