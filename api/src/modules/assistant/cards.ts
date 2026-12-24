// Cards that deserve their own words: what will happen, to whom, with the facts a person checks before pressing. Every other
// final step uses the title of the action and the facts found by `cardDetails` in tools.ts.
import { query } from '../../db/client.js';
import type { Ctx } from '../../lib/context.js';
import { count } from '../../lib/words.js';

export interface CardLine { label: string; value: string; path?: string }
/** `steps` say what was found and checked for this card; `lead` is the sentence before it. */
export interface CardWords { title: string; button: string; details?: CardLine[]; steps?: string[]; lead?: string }
const money = (n: number) => n.toLocaleString('en-US', { style: 'currency', currency: 'USD' });
const span = (from: string | null, to: string | null) => { if (!from) return ''; const words = (d: string, year: boolean) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...(year ? { year: 'numeric' } : {}), timeZone: 'UTC' }); return !to || from === to ? words(from, true) : `${words(from, from.slice(0, 4) !== to.slice(0, 4))} to ${words(to, true)}`; };

const CARDS: Record<string, (ctx: Ctx, input: Record<string, unknown>) => Promise<CardWords | null>> = {
  send_claim_batch: async (ctx, input) => {
    const [b] = await query<{ id: string; number: string; payer: string | null; claims: string[] | null; total: number; first: string | null; last: string | null; errors: number; unchecked: number }>(
      `select b.id, b.number, coalesce(p.short_name, p.name) as payer, array_agg(distinct c.number order by c.number) filter (where c.id is not null) as claims, coalesce((select sum(x.total_charge) from o_claim x where x.agency_id = b.agency_id and x.id in (select s.claim_id from o_claim_submission s where s.batch_record_id = b.id and s.deleted_at is null)), 0)::float as total,
              to_char(min(l.service_date), 'YYYY-MM-DD') as first, to_char(max(l.service_date), 'YYYY-MM-DD') as last,
              count(distinct c.id) filter (where c.scrub_passed is false)::int as errors, count(distinct c.id) filter (where c.id is not null and c.scrub_passed is null)::int as unchecked
         from o_billing_batch b left join o_payer p on p.id = b.payer_id left join o_claim_submission s on s.batch_record_id = b.id and s.deleted_at is null left join o_claim c on c.id = s.claim_id left join o_service_line l on l.claim_id = c.id and l.deleted_at is null
        where b.agency_id = $1 and b.id = $2 and b.deleted_at is null group by b.id, p.short_name, p.name`, [ctx.agency.id, input.id]);
    if (!b || !b.claims?.length) return null; const n = b.claims.length; const names = n <= 3 ? b.claims.join(', ') : `${b.claims[0]} to ${b.claims.at(-1)}`;
    const who = b.payer ?? 'the payer';
    return { steps: [`Found ${count(n, 'claim')} ready for ${who} in batch ${b.number}`, b.errors ? `The last check found errors on ${count(b.errors, 'claim')}` : b.unchecked ? `${count(b.unchecked, 'claim')} not checked yet` : 'Checked for errors: none found'],
      lead: `The batch is ready. ${n === 1 ? 'A claim' : 'Claims'} can’t be recalled after ${n === 1 ? 'it is' : 'they are'} sent, so please confirm.`, title: `Send ${count(n, 'claim')} to ${who}`, button: n === 1 ? 'Send claim' : 'Send claims', details: [{ label: 'Batch', value: b.number, path: `/billing/batches/${b.id}` }, { label: 'Claims', value: names }, { label: 'Total charge', value: money(b.total) }, { label: 'Dates of service', value: span(b.first, b.last) }] };
  },
};
/** A card's own words, or null when the action has none. A fault here never blocks the card: the general one is shown. */
export async function cardWords(ctx: Ctx, action: string, input: Record<string, unknown>): Promise<CardWords | null> { return CARDS[action] ? CARDS[action]!(ctx, input).catch(() => null) : null; }
