// How many units of an authorization are used: the charges that count against it, and what was used before SupportSync. Nobody types it and no other code writes it (platform/facts.ts).
import { both, defineCopy } from '../../platform/facts.js';

export const UNITS = 'authorization_units';
/** A charge that uses up an authorization. */
export const usesUnitsSql = (l: string): string => `${l}.deleted_at is null and coalesce(${l}.auth_counted, false) and coalesce(${l}.status, '') <> 'non_billable'`;
defineCopy({
  key: UNITS, reason: 'Charges on file', object: 'authorization',
  sets: { units_used: (a) => `round((coalesce(${a}.units_used_prior, 0) + coalesce((select sum(l.units) from o_service_line l where l.agency_id = ${a}.agency_id and l.authorization_id = ${a}.id and ${usesUnitsSql('l')}), 0))::numeric, 2)` },
  follows: { authorization: (c) => (c.type === 'created' || c.changes.units_used_prior || c.changes.units_used ? [c.record.id] : []), service_line: (c) => both(c, 'authorization_id') },
});
