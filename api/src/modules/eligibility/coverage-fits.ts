// What a coverage may not be, however it is written (form, card scan, a confirmed eligibility answer, import, assistant):
// a second one of the same kind in the same place of the payer order for the same days, and a Medicare number that is none.
// What the product writes by itself and records moved from a prior system are kept, and told on the member's coverage (order.ts).
import { badRequest, needs } from '../../lib/errors.js';
import { cleanMbi, MBI } from '../../lib/mbi.js';
import type { HookContext, RecordRow } from '../../platform/types.js';
import { payerKind } from './order.js';

const day = (v: unknown) => (v ? (v instanceof Date ? v.toISOString() : String(v)).slice(0, 10) : null);
const before = (d: string) => new Date(Date.parse(`${d}T00:00:00Z`) - 86400000).toISOString().slice(0, 10);
const us = (d: string) => `${d.slice(5, 7)}/${d.slice(8, 10)}/${d.slice(0, 4)}`;
const active = (c: Record<string, unknown>) => (c.status ?? 'active') === 'active';

export async function coverageFits(ctx: HookContext, patch: Record<string, unknown>, existing: RecordRow | null): Promise<void> {
  // On a change the hook is given what changes: the record as it will stand is that over what is there.
  const next: Record<string, unknown> = { ...existing, ...patch };
  if (ctx.system || ctx.incomplete || !next.payer_id) return;
  const differs = (key: string) => !existing || String(day(next[key]) ?? next[key] ?? '') !== String(day(existing[key]) ?? existing[key] ?? '');
  const [payer] = await ctx.query<{ type: string | null }>(`select type from o_payer where agency_id = $1 and id = $2`, [ctx.agencyId, next.payer_id]);
  const type = payer?.type ?? '';
  if (type === 'medicare_b' && next.member_number_text && (differs('member_number_text') || differs('payer_id')) && !MBI.test(cleanMbi(next.member_number_text))) {
    throw badRequest('Member ID: this is not a Medicare number. Enter the 11 characters exactly as on the card, such as 1EG4TE5MK73.');
  }
  if (!active(next) || !['payer_id', 'rank', 'effective_date', 'end_date', 'status'].some(differs)) return;
  const from = day(next.effective_date); const to = day(next.end_date); const rank = Number(next.rank ?? 1);
  const others = await ctx.query<{ id: string; payer: string; type: string | null; from: string | null; to: string | null }>(
    `select c.id, coalesce(p.short_name, p.name) as payer, p.type, c.effective_date::text as from, c.end_date::text as to from o_coverage c join o_payer p on p.id = c.payer_id
      where c.agency_id = $1 and c.member_id = $2 and c.deleted_at is null and coalesce(c.status, 'active') = 'active' and coalesce(c.rank, 1) = $3 and ($4::uuid is null or c.id <> $4)
        and coalesce(c.effective_date, '-infinity'::date) <= coalesce($6::date, 'infinity'::date) and coalesce(c.end_date, 'infinity'::date) >= coalesce($5::date, '-infinity'::date)
      order by c.effective_date nulls first`, [ctx.agencyId, next.member_id, rank, existing?.id ?? null, from, to]);
  for (const o of others) {
    if (payerKind(o.type ?? '') !== payerKind(type)) continue;
    // Two that already stood like this may be shortened or otherwise put right; only a new overlap, or a longer one, is refused.
    const was = existing && active(existing) && Number(existing.rank ?? 1) === rank && !differs('payer_id')
      && (day(existing.effective_date) ?? '0000') <= (from ?? '0000') && (day(existing.end_date) ?? '9999') >= (to ?? '9999')
      && (day(existing.effective_date) ?? '0000') <= (o.to ?? '9999') && (o.from ?? '0000') <= (day(existing.end_date) ?? '9999');
    if (was) continue;
    const newer = from && (!o.from || o.from < from) ? from : null;
    throw needs(`${o.payer} is already on file in the same place of the payer order for these days. ${newer ? `End it on ${us(before(newer))}, or give one of the two another payer order.` : 'End one of the two, or give one another payer order.'}`,
      { to: `/o/coverage/${o.id}?edit=1`, label: 'Open that coverage', may: 'coverage.edit' });
  }
}
