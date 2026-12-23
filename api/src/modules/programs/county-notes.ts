// What a counselor writes stays in the clinical record. A county hears how often somebody came and what staff write for it, never what was said (PROG-226).
import type { Ctx } from '../../lib/context.js';
import { query } from '../../db/client.js';
import type { HookContext } from '../../platform/types.js';

/** Services where the note itself is private: counseling, and the two kinds of domestic violence group. */
const PRIVATE = ['county_counseling', 'dv_survivor', 'dv_accountability'];

/** A new note about such a service starts restricted, whoever writes it and wherever it is started. Someone who may see restricted records can open it up later. */
export async function restrictCountyNote(ctx: HookContext, next: Record<string, unknown>): Promise<void> {
  if (!next.member_id || next.sensitive === true) return;
  const [found] = await ctx.query(
    `select 1 from o_county_authorization c where c.agency_id = $1 and c.member_id = $2 and c.deleted_at is null and c.status in ('active', 'closed') and c.service = any($3::text[])
       and c.program_id = coalesce($4::uuid, (select program_id from o_episode where id = $5 and agency_id = $1), c.program_id) limit 1`, [ctx.agencyId, next.member_id, PRIVATE, next.program_id ?? null, next.episode_id ?? null]);
  if (found) { next.sensitive = true; next.restriction_reason ??= 'county_service'; }
}

const RUN = 8; const wordsOf = (t: unknown): string[] => String(t ?? '').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
/** Whether a text for a county repeats a passage of a restricted note of that month, eight words or more in a row. */
export async function repeatsPrivateNote(ctx: Ctx, text: string, s: { from: string; to: string; payerId: string | null }): Promise<boolean> {
  const words = wordsOf(text); if (words.length < RUN) return false; const said = new Set(words.slice(0, words.length - RUN + 1).map((_, k) => words.slice(k, k + RUN).join(' ')));
  const notes = await query<Record<string, unknown>>(
    `select n.narrative, n.member_response, n.plan, n.shared_section, n.content from o_note n where n.agency_id = $1 and n.deleted_at is null and n.sensitive is true and n.service_date between $2::date - 31 and $3::date + 31
       and exists (select 1 from o_county_authorization c where c.agency_id = $1 and c.member_id = n.member_id and c.deleted_at is null and ($4::uuid is null or c.payer_id = $4))`, [ctx.agency.id, s.from, s.to, s.payerId]);
  const parts = (v: unknown): string[] => (typeof v === 'string' ? [v] : v && typeof v === 'object' ? Object.values(v).flatMap(parts) : []);
  return notes.some((n) => Object.values(n).flatMap(parts).some((part) => { const w = wordsOf(part); return w.some((_, k) => k + RUN <= w.length && said.has(w.slice(k, k + RUN).join(' '))); }));
}
