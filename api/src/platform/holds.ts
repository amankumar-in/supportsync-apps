// What a legal hold covers. A hold is on a member, on one Episode, on one folder of documents with everything inside it, or on the whole agency, and can be limited to records of certain dates.
// One condition in SQL decides it for a record on screen, for a list and for a job, so that no way of deleting reads a hold differently.
import { openTags } from '../db/scope.js';
import { query } from '../db/client.js';
import type { Ctx } from '../lib/context.js';
import { badRequest } from '../lib/errors.js';
import { getObject } from './registry.js';

/** What a record is about, as SQL: its members (text[]), its Episode (text or null), its dates (date[]) and, for a document, the folder it is in (uuid). */
export interface About { members: string; episode: string; days: string; folder?: string }
/** The folder `folder` is `root` or stands somewhere inside it. A deleted folder still counts, because what was in it is still held. */
const insideFolder = (folder: string, root: string): string => `exists (with recursive up as (select f.id, f.parent_id from o_document_folder f where f.id = ${folder} union select f.id, f.parent_id from o_document_folder f join up on f.id = up.parent_id) select 1 from up where up.id = ${root})`;
/** The hold `h` covers this record. In doubt it does: a record of the member that names no Episode is held with the Episode, one without a date is held with any dates. */
export const covers = (h: string, r: About): string => `(${h}.deleted_at is null and (${h}.folder_id is null${r.folder ? ` or ${insideFolder(r.folder, `${h}.folder_id`)}` : ''}) and (${h}.member_id is null or ${h}.member_id::text = any(${r.members})) and (${h}.episode_id is null or ${r.episode} is null or ${h}.episode_id::text = ${r.episode}) and ((${h}.from_on is null and ${h}.to_on is null) or cardinality(${r.days}) = 0 or exists (select 1 from unnest(${r.days}) d where d >= coalesce(${h}.from_on, '-infinity'::date) and d <= coalesce(${h}.to_on, 'infinity'::date))))`;
export const active = (h: string): string => `${h}.released_on is null`;

/** How a row `t` of a record type reads as `About`. */
export function aboutRow(object: string, t = 't'): About {
  const def = getObject(object)!; const has = (k: string) => def.fields.some((f) => f.key === k);
  if (object === 'member') return { members: `array[${t}.id::text]`, episode: 'null::text', days: `'{}'::date[]` };
  const own = has('member_id') ? `array_remove(array[${t}.member_id::text], null)` : `'{}'::text[]`;
  const linked = (o: string) => `(select array_agg(l.record_id::text) from doc_link l where l.document_id = ${t}.id and l.object = '${o}')`;
  const dated = def.fields.find((f) => f.key === def.dateField && ['date', 'datetime'].includes(f.type));
  return {
    ...(object === 'document' ? { folder: `${t}.folder_id` } : {}),
    members: object === 'document' ? `(${own} || coalesce(${linked('member')}, '{}'::text[]))` : own,
    episode: object === 'episode' ? `${t}.id::text` : has('episode_id') ? `${t}.episode_id::text` : object === 'document' ? `(${linked('episode')})[1]` : 'null::text',
    days: `array_remove(array[agency_day(${t}.agency_id, ${t}.created_at)${dated ? `, ${dated.type === 'date' ? `${t}."${dated.key}"` : `agency_day(${t}.agency_id, ${t}."${dated.key}")`}` : ''}], null)`,
  };
}

export interface HoldName { id: string; number: string }
/** Which of these records a hold keeps, and under which hold: what a job that deletes leaves alone and reports. */
export async function heldIds(agencyId: string, object: string, ids: string[]): Promise<Map<string, HoldName[]>> {
  const out = new Map<string, HoldName[]>(); if (!ids.length || !getObject('legal_hold')) return out;
  for (const r of await openTags('keeping', () => query<{ id: string; hold: string; number: string }>(`select t.id::text as id, h.id::text as hold, h.number from o_${getObject(object)!.key} t join o_legal_hold h on h.agency_id = t.agency_id and ${active('h')} and ${covers('h', aboutRow(object))} where t.agency_id = $1 and t.id = any($2::uuid[]) order by h.number`, [agencyId, ids]))) out.set(r.id, [...(out.get(r.id) ?? []), { id: r.hold, number: r.number }]);
  return out;
}
/** The same for something that is not a record of its own, such as a recording: say whose it is and from which day. */
export async function heldAbout(agencyId: string, r: { memberId: string | null; episodeId?: string | null; day?: Date | string | null }): Promise<HoldName[]> {
  if (!getObject('legal_hold')) return [];
  return query<HoldName>(`select h.id::text as id, h.number from o_legal_hold h where h.agency_id = $1 and ${active('h')} and ${covers('h', { members: `array_remove(array[$2::text], null)`, episode: '$3::text', days: `array_remove(array[agency_day($1::uuid, $4::timestamptz)], null)` })} order by h.number`, [agencyId, r.memberId, r.episodeId ?? null, r.day ?? null]);
}

/** Only the people who place holds and run compliance hear of one. Everyone else is told who to ask. */
export function sayHeld(ctx: Ctx, holds: HoldName[]): string {
  return ctx.can('compliance.legal_hold') || ctx.can('compliance.manage') ? `This record is under legal hold ${holds.map((h) => h.number).join(', ')} and cannot be deleted.` : 'This record cannot be deleted. Ask your Privacy Officer.';
}
/** Refuses to delete a record that a legal hold keeps, whoever asks. */
export async function refuseHeld(ctx: Ctx, object: string, record: { id: string }): Promise<void> {
  const holds = (await heldIds(ctx.agency.id, object, [record.id])).get(record.id); if (holds) throw badRequest(sayHeld(ctx, holds));
}

/** What is inside a held folder stays there: moved out, it would no longer be held, and nobody would notice. */
export async function refuseLeaving(agencyId: string, from: string | null | undefined, to: string | null | undefined): Promise<void> {
  if (!from || from === to || !getObject('legal_hold')) return;
  const held = await openTags('keeping', () => query(`select 1 from o_legal_hold h where h.agency_id = $1 and h.deleted_at is null and ${active('h')} and h.folder_id is not null and ${insideFolder('$2::uuid', 'h.folder_id')} and not ${insideFolder('$3::uuid', 'h.folder_id')} limit 1`, [agencyId, from, to ?? null]));
  if (held.length) throw badRequest('What is in this folder must stay there for now. Ask your Privacy Officer.');
}
