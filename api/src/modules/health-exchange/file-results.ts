// A result that arrives electronically and names one of our orders goes to that order at once, so that it waits for the ordering
// provider's review (CLIN-247). It is filed only when the member is certain, the order number is that member's and the order can take
// it. Anything else stays where every outside record waits, the outside record review: nothing is attached by a guess.
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { logFailure } from '../../lib/errors.js';
import type { RecordRow } from '../../platform/types.js';
import { todayOf } from '../clinical/common.js';
import { enterResults, type ResultInput } from '../meds/clinical-orders.js';
import type { Entry } from './model.js';

const WAITING = ['ordered', 'collected', 'in_process', 'partial']; const DONE = ['final', 'corrected', 'completed'];

/** Files what matches and says how many entries went to their orders, with a warning for each result that looks ours and could not be filed. */
export async function fileMatchedResults(ctx: Ctx, record: RecordRow): Promise<{ filed: number; warnings: string[] }> {
  const items = await query<{ id: string; entry: Entry; restricted: boolean }>(`select id, entry, restricted from outside_item where agency_id = $1 and record_id = $2 and kind = 'result' and state = 'open' order by position`, [ctx.agency.id, record.id]);
  const numberOf = (i: { entry: Entry }) => String(i.entry.data.order_number ?? '');
  const numbers = [...new Set(items.map(numberOf).filter(Boolean))]; if (!numbers.length) return { filed: 0, warnings: [] };
  const orders = await query<{ id: string; number: string; member_id: string; type: string; status: string }>(`select id, number, member_id, type, status from o_clinical_order where agency_id = $1 and deleted_at is null and number = any($2)`, [ctx.agency.id, numbers]);
  let filed = 0; const warnings: string[] = [];
  for (const number of numbers) {
    const order = orders.find((o) => o.number === number); if (!order) continue;
    if (order.member_id !== record.member_id) { warnings.push(`Order ${number} is for another member, so its results were not filed.`); continue; }
    if (!['lab', 'imaging'].includes(order.type)) { warnings.push(`Order ${number} does not take electronic results.`); continue; }
    const mine = items.filter((i) => numberOf(i) === number);
    for (const state of ['preliminary', 'final', 'corrected']) {
      const together = mine.filter((i) => (i.entry.data.result_status ?? 'final') === state); if (!together.length) continue;
      const [{ status: at } = { status: order.status }] = await query<{ status: string }>(`select status from o_clinical_order where id = $1`, [order.id]);
      if (!(WAITING.includes(at) || (DONE.includes(at) && state === 'corrected'))) { warnings.push(at === 'unsigned' ? `Order ${number} is not signed, so its results were not filed.` : at === 'cancelled' ? `Order ${number} is canceled, so its results were not filed.` : `Order ${number} already has its final result.`); continue; }
      const day = (k: string) => together.map((i) => i.entry.data[k] as string | null).find(Boolean) ?? null;
      const input: ResultInput = {
        lines: together.map((i) => ({ test_name: i.entry.name, loinc_code: (i.entry.data.loinc_code as string | null) ?? null, value: String(i.entry.data.value), unit: (i.entry.data.unit as string | null) ?? null, reference_range: (i.entry.data.reference_range as string | null) ?? null, flag: String(i.entry.data.flag ?? 'unknown'), sensitive: i.restricted })),
        status: state === 'preliminary' ? 'partial' : state === 'corrected' ? 'corrected' : 'final', collected_on: day('collected_on'), resulted_on: day('resulted_on') ?? todayOf(ctx), lab_name: day('lab_name'), document_id: (record.document_id as string | null) ?? null, notes: null,
      };
      try {
        await enterResults(ctx, order.id, input, { electronic: true });
      } catch (error) {
        const known = error as { statusCode?: number; message: string }; if (!known.statusCode || known.statusCode >= 500) logFailure('An electronic result could not be filed')(error);
        warnings.push(`Order ${number}: ${known.statusCode && known.statusCode < 500 ? known.message : 'the results could not be filed.'}`); continue;
      }
      await query(`update outside_item set state = 'added', object = 'clinical_order', target_id = $3, decided_by = null, decided_at = $4 where agency_id = $1 and id = any($2::uuid[])`, [ctx.agency.id, together.map((i) => i.id), order.id, now()]);
      filed += together.length;
    }
  }
  return { filed, warnings };
}
