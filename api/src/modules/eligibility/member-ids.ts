// A corrected Medi-Cal ID or Medicare number reaches the coverage that carried the old one, and a corrected name or birth date the coverage on which the member is the subscriber (R-2100). The claim and the eligibility check take the number from the coverage, so a
// correction on the member alone would go on sending the wrong number. Precedent: use_medicare_number (medicare-number.ts), which puts a found number on the
// member and on the Medicare coverage in force. A coverage with another number of its own is left as it is: the charge check says that the two differ.
import { query } from '../../db/client.js';
import { agencyToday } from '../../lib/agency-date.js';
import { logFailure } from '../../lib/errors.js';
import { getRecord, onRecordEvent, updateRecord } from '../../platform/engine.js';
import { systemCtx } from '../workflow/store.js';
import { coverageInUseSql } from './in-use.js';

/** Two member IDs are the same number, however they were typed. */
export const sameId = (a: unknown, b: unknown): boolean => String(a ?? '').toUpperCase().replace(/[\s-]+/g, '') === String(b ?? '').toUpperCase().replace(/[\s-]+/g, '');

const nameOf = (m: Record<string, unknown> | null | undefined) => `${String(m?.first_name ?? '')} ${String(m?.last_name ?? '')}`.trim();
const day = (v: unknown) => (v instanceof Date ? v.toISOString() : String(v ?? '')).slice(0, 10);
onRecordEvent(async ({ type, ctx, object, record, previous, changes }) => {
  if (object !== 'member' || type !== 'updated' || !previous) return;
  // The number a payer knows the member by: the Medi-Cal ID for Medi-Cal, the Medicare number for Medicare. The member's own name and birth date stand on a coverage where the member is the subscriber.
  const ids = ([['cin', 'medi_cal%'], ['mbi', 'medicare%']] as const).filter(([key]) => changes[key] && record[key]); const self = Boolean(changes.first_name || changes.last_name || changes.date_of_birth);
  if (!ids.length && !self) return;
  const agencyId = ctx.agency.id; const memberId = String(record.id); const reason = (what: string) => `${what} corrected on the member by ${ctx.user.name}`;
  await (async () => {
    const system = await systemCtx(agencyId); let changed = 0;
    const rows = await query<{ id: string; type: string | null }>(`select c.id, y.type from o_coverage c join o_payer y on y.id = c.payer_id and y.agency_id = c.agency_id where c.agency_id = $1 and c.member_id = $2 and ${coverageInUseSql('c', '$3::date')}`, [agencyId, memberId, agencyToday(system)]);
    for (const r of rows) {
      const coverage = await getRecord(system, 'coverage', r.id, { audit: false, system: true }); const patch: Record<string, unknown> = {}; const has = coverage.member_number_text;
      // Only the coverage that had the member's own number, or none: a number that differed before is not ours to overwrite.
      for (const [key, types] of ids) if (String(r.type ?? '').startsWith(types.slice(0, -1)) && !sameId(has, record[key]) && (!has || sameId(has, previous[key]))) patch.member_number_text = record[key];
      // The member was the subscriber under the old name and birth date: they still are.
      if (self && coverage.subscriber_name && String(coverage.subscriber_name).trim().toLowerCase() === nameOf(previous).toLowerCase() && (!coverage.subscriber_date_of_birth || day(coverage.subscriber_date_of_birth) === day(previous.date_of_birth))) {
        if (nameOf(record) !== nameOf(previous)) patch.subscriber_name = nameOf(record);
        if (coverage.subscriber_date_of_birth && day(record.date_of_birth) !== day(previous.date_of_birth)) patch.subscriber_date_of_birth = day(record.date_of_birth) || null;
      }
      if (!Object.keys(patch).length) continue;
      await updateRecord(system, 'coverage', r.id, patch, { system: true, reason: reason(patch.member_number_text ? (String(r.type ?? '').startsWith('medicare') ? 'Medicare number' : 'Medi-Cal ID') : 'Name or date of birth') }); changed += 1;
    }
    // Charges that wait are checked with the new number.
    if (changed) await (await import('../billing/lines.js')).recheckWhere(system, 't.member_id = $2', [memberId]);
  })().catch(logFailure('A correction on the member did not reach the coverage'));
});
