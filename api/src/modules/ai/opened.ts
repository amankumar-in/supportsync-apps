// Whether the AI may read a restricted record that a person opened (TELE-201). Off for every tag until the privacy officer allows it for that tag. Even then only for a
// record that carries every tag that is open, so that what the AI writes stays with a record that is just as restricted, and only while this person has it open with a reason.
// The chat never reads restricted records: nothing is ever open there (platform/sensitive.ts). Precedent: Epic, whose AI answers read what the person may open and no more.
import { AsyncLocalStorage } from 'node:async_hooks';
import { query } from '../../db/client.js';
import { openedTags, scopeNow } from '../../db/scope.js';
import type { Ctx } from '../../lib/context.js';
import { now } from '../../lib/clock.js';
import { registerDdl } from '../../platform/ddl.js';
import { rowOpened, type SensitiveTag } from '../../platform/sensitive.js';

registerDdl(
  `create table if not exists ai_tag_allowed (id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, tag text not null, reason text not null, lawyer text, allowed_by text not null, allowed_by_name text not null, allowed_at timestamptz not null, ended_by_name text, ended_at timestamptz, end_reason text)`,
  `create unique index if not exists ai_tag_allowed_now on ai_tag_allowed (agency_id, tag) where ended_at is null`,
);
export interface TagAllowed { tag: SensitiveTag; reason: string; lawyer: string | null; allowed_by_name: string; allowed_at: Date }
export const allowedForAi = (agencyId: string): Promise<TagAllowed[]> => query<TagAllowed>(`select tag, reason, lawyer, allowed_by_name, allowed_at from ai_tag_allowed where agency_id = $1 and ended_at is null`, [agencyId]);
export async function allowForAi(ctx: Ctx, tag: SensitiveTag, reason: string, lawyer: string | null): Promise<boolean> { return (await query(`insert into ai_tag_allowed (agency_id, tag, reason, lawyer, allowed_by, allowed_by_name, allowed_at) values ($1,$2,$3,$4,$5,$6,$7) on conflict do nothing returning 1`, [ctx.agency.id, tag, reason, lawyer, ctx.user.id, ctx.user.name, now()])).length > 0; }
export async function endForAi(ctx: Ctx, tag: SensitiveTag, reason: string): Promise<boolean> { return (await query(`update ai_tag_allowed set ended_at = $3, ended_by_name = $4, end_reason = $5 where agency_id = $1 and tag = $2 and ended_at is null returning 1`, [ctx.agency.id, tag, now(), ctx.user.name, reason])).length > 0; }

/** The one record an AI text is for. Only these kinds keep the text under the same tags. */
export interface ForRecord { object: 'note' | 'conversation'; id: string }
const TABLE = { note: 'o_note', conversation: 'o_conversation' } as const;
const reading = new AsyncLocalStorage<string[]>();
/** The tags the AI may read in this piece of work. Empty for all but a record that passed `mayReadOpened`. */
export const tagsForAi = (): string[] => reading.getStore() ?? [];
export const readingOpened = <T>(tags: string[], run: () => T): T => reading.run(tags, run);
/** Whether a row marked as restricted may still be read: it has tags, this person opened it, and the AI may read all of them. */
export const aiMayRead = (given: object): boolean => { const row = given as Record<string, unknown>; const tags = row.sensitive_tags as string[] | null | undefined; return Boolean(tags?.length) && tags!.every((t) => tagsForAi().includes(t)) && rowOpened(row); };
/** The tags that are open now, when the AI may read them for this record. Null: it may not. */
export async function mayReadOpened(target: ForRecord | null | undefined): Promise<string[] | null> {
  const agencyId = scopeNow()?.agency; if (!target || !agencyId) return null; const open = [...new Set(openedTags().split(';').flatMap((o) => o.split(':')[1]?.split(',') ?? []))]; if (!open.length) return null;
  const allowed = (await allowedForAi(agencyId)).map((a) => a.tag as string); if (!open.every((t) => allowed.includes(t))) return null;
  const [row] = await query<{ id: string; member_id: string | null; sensitive_tags: string[] | null }>(`select id::text, member_id::text, sensitive_tags from ${TABLE[target.object]} where agency_id = $1 and id = $2`, [agencyId, target.id]);
  return row && open.every((t) => row.sensitive_tags?.includes(t)) && rowOpened(row) ? open : null;
}
