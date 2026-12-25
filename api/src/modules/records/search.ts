// The search of the whole product and what a person keeps at hand: the words they searched for last, and their favorites.
// Precedents: Salesforce global search (top results by record type, then a page with one tab for each) and its Favorites; Slack for recent searches.
import { wordsFindable } from '../tasks/plain-view.js';
import { z } from 'zod';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest } from '../../lib/errors.js';
import { openText, sealText } from '../../lib/seal.js';
import { defineAction } from '../../platform/actions.js';
import { registerDdl, tableOf } from '../../platform/ddl.js';
import { getObject } from '../../platform/registry.js';
import { lookupSearch, objectsFor, searchTypes, visibleNames, type LookupOption } from '../../platform/engine.js';
import { byPriorId } from '../migration/kept.js';

registerDdl(
  `create table if not exists recent_search (agency_id uuid not null references agency(id) on delete cascade, user_id text not null, words text not null, mark text not null, searched_at timestamptz not null, primary key (agency_id, user_id, mark))`,
  `create table if not exists person_favorite (id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, user_id text not null, object text, record_id uuid, path text, label text, added_at timestamptz not null, check ((record_id is not null and object is not null) or path is not null))`,
  `create unique index if not exists person_favorite_record on person_favorite (agency_id, user_id, object, record_id) where record_id is not null`,
  `create unique index if not exists person_favorite_page on person_favorite (agency_id, user_id, path) where record_id is null`,
);

/** What people look for most stands first; the other types follow by how many records match. */
const FIRST = ['member', 'referral', 'episode', 'lead', 'organization', 'contact', 'opportunity', 'task', 'claim', 'authorization', 'payer'];
const PEOPLE = ['member', 'lead', 'contact']; const NAMED = [...PEOPLE, 'organization'];
/** "Names as initials": the words of a member's name, wherever a result about them says it, are cut to their first letter. */
const cut = (text: string, names: unknown[]) => names.join(' ').split(/[\s,]+/).filter((w) => w.length > 1)
  .reduce((out, word) => out.replace(new RegExp(`(?<![\\p{L}\\p{N}])${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])`, 'giu'), `${word.charAt(0).toUpperCase()}.`), text);
/** The names that results of one type may say: the member's own, the member a record is about, and the person a referral or lead was made for. Only results the person was already given are passed in. */
export async function inInitials<T extends object>(ctx: Ctx, object: string, results: T[], keys: Array<keyof T>, idOf: (r: T) => string): Promise<T[]> {
  const def = getObject(object); if (!def || !results.length) return results; const has = (key: string) => def.fields.some((f) => f.key === key); const own = object === 'member' || object === 'lead';
  const columns = [...(own ? ['t.first_name', 't.last_name'] : []), ...(has('person_first_name') ? ['t.person_first_name', 't.person_last_name'] : []), ...(has('member_id') ? ['m.first_name', 'm.last_name'] : [])];
  if (!columns.length) return results;
  const rows = await query<{ id: string; names: Array<string | null> }>(`select t.id, array[${columns.join(', ')}]::text[] as names from ${tableOf(def)} t ${has('member_id') ? 'left join o_member m on m.id = t.member_id and m.agency_id = t.agency_id' : ''} where t.agency_id = $1 and t.id = any($2::uuid[])`, [ctx.agency.id, results.map(idOf)]);
  const names = new Map(rows.map((r) => [r.id, r.names.filter(Boolean)]));
  return results.map((r) => { const of = names.get(idOf(r)); if (!of?.length) return r; return { ...r, ...Object.fromEntries(keys.map((k) => [k, typeof r[k] === 'string' ? cut(r[k] as string, of) : r[k]])) }; });
}
export interface Found { object: string; label: string; total: number; results: LookupOption[] }

export async function searchAll(ctx: Ctx, q: string, perType = 6, initials = false): Promise<{ groups: Found[]; alike: Found[]; near: Found[] }> {
  const place = (k: string) => { const i = FIRST.indexOf(k); return i < 0 ? FIRST.length : i; };
  const found = (await searchTypes(ctx, q, perType)).sort((a, b) => place(a.object) - place(b.object) || b.total - a.total);
  const groups: Found[] = await Promise.all(found.slice(0, 40).map(async (g) => {
    // Named the way a drop-down names them: number, member and date of birth tell similar names apart.
    const named = await lookupSearch(ctx, g.object, '', perType, [{ field: 'id', op: 'in', value: g.ids }]);
    const open = g.object === 'task' ? await wordsFindable(ctx, g.ids) : null;
    return { object: g.object, label: g.label, total: open ? open.size : g.total, results: g.ids.flatMap((id) => (!open || open.has(id) ? named.find((n) => n.id === id) ?? [] : [])) };
  }));
  const types = new Map((await objectsFor(ctx)).map((o) => [o.key, o]));
  // A record that was moved from another system is also found by the number it had there.
  for (const key of ['member', 'episode', 'claim', 'authorization', 'referral', 'organization']) {
    if (!types.has(key) || !ctx.can(`${key}.view`)) continue; const there = groups.find((g) => g.object === key); if ((there?.results.length ?? 0) >= perType) continue;
    const prior = await byPriorId(ctx, key, q, there?.results.map((r) => r.id) ?? []); if (!prior.length) continue;
    if (there) { there.results.push(...prior); there.total += prior.length; } else groups.push({ object: key, label: types.get(key)!.plural, total: prior.length, results: prior });
  }
  const close = async (how: 'alike' | 'near', keys: string[]) => (await Promise.all(keys.filter((k) => ctx.can(`${k}.view`) && types.has(k)).map(async (key) => { const results = await lookupSearch(ctx, key, q, 5, [], false, undefined, { how, without: groups.find((g) => g.object === key)?.results.map((r) => r.id) ?? [] }); return { object: key, label: types.get(key)!.plural, total: results.length, results }; }))).filter((g) => g.results.length);
  const people = groups.filter((g) => PEOPLE.includes(g.object)).reduce((n, g) => n + g.total, 0);
  const alike = people < 5 ? await close('alike', PEOPLE) : [];
  const out = { groups, alike, near: !groups.length && !alike.length ? await close('near', NAMED) : [] };
  if (initials) for (const g of [...out.groups, ...out.alike, ...out.near]) g.results = await inInitials(ctx, g.object, g.results, ['name', 'subtitle'], (r) => r.id);
  return out;
}

// ----- Recent searches -----
const KEEP = 8; const whose = (ctx: Ctx) => `${ctx.agency.id}:${ctx.user.id}`;
defineAction({
  name: 'remember_search', title: 'Remember a search', effect: 'change', permission: [], description: 'Puts words on the person’s own list of recent searches.', input: z.object({ words: z.string().trim().min(2).max(120).describe('The words searched for') }),
  run: async (ctx, i) => {
    const rows = await list(ctx); const same = rows.find((r) => r.words.toLowerCase() === i.words.toLowerCase());
    if (same) await query(`update recent_search set searched_at = $4 where agency_id = $1 and user_id = $2 and mark = $3`, [ctx.agency.id, ctx.user.id, same.mark, now()]);
    else await query(`insert into recent_search (agency_id, user_id, words, mark, searched_at) values ($1,$2,$3,gen_random_uuid()::text,$4)`, [ctx.agency.id, ctx.user.id, sealText('recent-search', whose(ctx), i.words), now()]);
    await query(`delete from recent_search where agency_id = $1 and user_id = $2 and mark not in (select mark from recent_search where agency_id = $1 and user_id = $2 order by searched_at desc limit ${KEEP})`, [ctx.agency.id, ctx.user.id]);
    return { ok: true };
  },
});
const list = async (ctx: Ctx) => (await query<{ words: string; mark: string }>(`select words, mark from recent_search where agency_id = $1 and user_id = $2 order by searched_at desc`, [ctx.agency.id, ctx.user.id])).flatMap((r) => { const words = openText('recent-search', whose(ctx), r.words); return words ? [{ words, mark: r.mark }] : []; });
defineAction({ name: 'list_recent_searches', title: 'List recent searches', effect: 'read', permission: [], description: 'The words this person searched for last.', input: z.object({}), run: async (ctx) => ({ searches: (await list(ctx)).map((r) => r.words) }) });
defineAction({ name: 'clear_recent_searches', title: 'Clear recent searches', effect: 'change', permission: [], description: 'Empties the person’s own list of recent searches.', input: z.object({}), run: async (ctx) => { await query(`delete from recent_search where agency_id = $1 and user_id = $2`, [ctx.agency.id, ctx.user.id]); return { ok: true }; } });

// ----- Favorites -----
/** A record by its type and ID, or a page by its address. */
interface Favorite { id: string; name: string; kind: string; object?: string; record_id?: string; path?: string }
const MOST = 40;
const target = z.object({ object: z.string().regex(/^[a-z_]+$/).max(60).optional().describe('Record type, for a record'), id: z.uuid().optional().describe('The record'), path: z.string().regex(/^\/[\w\-/.?=&%]*$/).max(300).optional().describe('Address of a page of the app, for a list, a report or a page'), label: z.string().trim().max(120).optional().describe('Name of the page') });
const where = (i: z.infer<typeof target>) => { if (i.object && i.id) return { sql: 'object = $3 and record_id = $4::uuid', at: [i.object, i.id] }; if (i.path) return { sql: 'record_id is null and path = $3 and $4::text is null', at: [i.path, null] }; throw badRequest('Name a record or a page.'); };
defineAction({
  name: 'list_favorites', title: 'List favorites', effect: 'read', permission: [], description: 'The records, lists, reports and pages this person marked as favorites.', input: z.object({}),
  run: async (ctx) => {
    const rows = await query<{ id: string; object: string | null; record_id: string | null; path: string | null; label: string | null }>(`select id, object, record_id, path, label from person_favorite where agency_id = $1 and user_id = $2 order by added_at`, [ctx.agency.id, ctx.user.id]);
    const types = new Map((await objectsFor(ctx)).map((o) => [o.key, o])); const kinds = [...new Set(rows.flatMap((r) => (r.object && types.has(r.object) ? [r.object] : [])))];
    const names = new Map(await Promise.all(kinds.map(async (k) => [k, await visibleNames(ctx, k, rows.filter((r) => r.object === k).map((r) => r.record_id!))] as const)));
    // A record this person may not open anymore is left out, and comes back with their access.
    return { favorites: rows.flatMap((r): Favorite[] => { if (!r.record_id) return [{ id: r.id, path: r.path!, name: r.label ?? r.path!, kind: 'Page' }]; const name = names.get(r.object!)?.get(r.record_id); return name === undefined ? [] : [{ id: r.id, object: r.object!, record_id: r.record_id, name, kind: types.get(r.object!)!.label }]; }) };
  },
});
defineAction({
  name: 'add_favorite', title: 'Add a favorite', effect: 'change', permission: [], description: 'Marks a record, a list, a report or a page as a favorite of this person. It then stands in their menu.', input: target,
  run: async (ctx, i) => {
    const w = where(i); if (i.object && !(await visibleNames(ctx, i.object, [i.id!])).size) throw badRequest('This record cannot be a favorite.'); if (!i.object && !i.label) throw badRequest('The page needs a name.');
    const [n] = await query<{ n: number }>(`select count(*)::int as n from person_favorite where agency_id = $1 and user_id = $2`, [ctx.agency.id, ctx.user.id]); if (n!.n >= MOST) throw badRequest(`You have ${MOST} favorites. Remove one first.`);
    const [there] = await query(`select 1 as ok from person_favorite where agency_id = $1 and user_id = $2 and ${w.sql}`, [ctx.agency.id, ctx.user.id, ...w.at]);
    if (!there) await query(`insert into person_favorite (agency_id, user_id, object, record_id, path, label, added_at) values ($1,$2,$3,$4,$5,$6,$7) on conflict do nothing`, [ctx.agency.id, ctx.user.id, i.object ?? null, i.object ? i.id : null, i.object ? null : i.path, i.object ? null : i.label, now()]);
    return { ok: true };
  },
});
defineAction({ name: 'remove_favorite', title: 'Remove a favorite', effect: 'change', permission: [], description: 'Takes a record or a page out of this person’s favorites.', input: target, run: async (ctx, i) => { const w = where(i); await query(`delete from person_favorite where agency_id = $1 and user_id = $2 and ${w.sql}`, [ctx.agency.id, ctx.user.id, ...w.at]); return { ok: true }; } });
