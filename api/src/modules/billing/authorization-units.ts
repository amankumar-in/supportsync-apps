// How many units of an authorization are used (the charges that count against it, and what was used before SupportSync) and how many are booked (visits that no charge counts yet).
// Units left is approved less both, in every place that says it. Nobody types either number and no other code writes them (platform/facts.ts).
import { query } from '../../db/client.js';
import { both, defineCopy } from '../../platform/facts.js';

export const UNITS = 'authorization_units';
/** A charge that uses up an authorization. */
export const usesUnitsSql = (l: string): string => `${l}.deleted_at is null and coalesce(${l}.auth_counted, false) and coalesce(${l}.status, '') <> 'non_billable'`;
defineCopy({
  key: UNITS, reason: 'Charges on file', object: 'authorization',
  sets: { units_used: (a) => `round((coalesce(${a}.units_used_prior, 0) + coalesce((select sum(l.units) from o_service_line l where l.agency_id = ${a}.agency_id and l.authorization_id = ${a}.id and ${usesUnitsSql('l')}), 0))::numeric, 2)` },
  follows: { authorization: (c) => (c.type === 'created' || c.changes.units_used_prior || c.changes.units_used ? [c.record.id] : []), service_line: (c) => both(c, 'authorization_id') },
});

defineCopy({
  key: 'authorization_booked', reason: 'Visits on the calendar', object: 'authorization', workSets: ['units_booked'],
  work: async (ctx, row) => ({ units_booked: await (await import('../scheduling/events.js')).bookedUnits(ctx, row.id) }),
  follows: {
    authorization: (c) => (c.type === 'created' || c.type === 'restored' || ['service_code', 'start_date', 'end_date', 'units_booked'].some((k) => c.changes[k]) ? [c.record.id] : []),
    calendar_event: (c) => both(c, 'authorization_id'),
    // A charge or a signed note can end the hold that a visit which took place still has on the units.
    service_line: async (c) => [...both(c, 'authorization_id'), ...(await query<{ id: string }>(`select authorization_id as id from o_calendar_event where agency_id = $1 and id = any($2::uuid[])`, [c.ctx.agency.id, both(c, 'calendar_event_id').filter(Boolean)])).map((e) => e.id)],
    note: async (c) => (c.type !== 'updated' || c.changes.signed_at || c.changes.status || c.changes.appointment_id
      ? (await query<{ id: string }>(`select id from o_authorization where agency_id = $1 and member_id = $2 and deleted_at is null`, [c.ctx.agency.id, c.record.member_id])).map((a) => a.id) : []),
  },
});
