// The hours staff may use the product, by day of the week. Outside them a person either gives a reason, which an
// administrator can read afterwards, or is refused. Administrators and named exceptions are never held.
import { z } from 'zod';
import { query } from '../db/client.js';
import { now } from '../lib/clock.js';
import { registerDdl } from '../platform/ddl.js';

registerDdl(
  `create table if not exists after_hours_access (id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, user_id text not null, reason text not null, at timestamptz not null, until timestamptz not null, ip text)`,
  `create index if not exists after_hours_access_idx on after_hours_access (agency_id, user_id, until desc)`,
);

const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Enter a time.');
const range = z.object({ from: clock, to: clock }).refine((r) => r.from !== r.to, 'The end must be different from the start.');
/** days[0] is Sunday. Null: no access that day. A range whose end is before its start runs past midnight. */
export const accessHoursSchema = z.object({ mode: z.enum(['reason', 'block']), days: z.array(range.nullable()).length(7), exemptRoles: z.array(z.string()).default([]), exemptUsers: z.array(z.string()).default([]) });
export type AccessHours = z.infer<typeof accessHoursSchema>;

export function insideHours(hours: AccessHours, zone: string, at: Date): boolean {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: zone, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(at).map((p) => [p.type, p.value]));
  const day = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(parts.weekday!); const time = `${parts.hour}:${parts.minute}`;
  const today = hours.days[day]; const before = hours.days[(day + 6) % 7];
  if (today && (today.from < today.to ? time >= today.from && time < today.to : time >= today.from)) return true;
  return Boolean(before && before.from > before.to && time < before.to);
}

export async function openGrant(agencyId: string, userId: string): Promise<{ until: Date } | null> {
  const [row] = await query<{ until: Date }>(`select until from after_hours_access where agency_id = $1 and user_id = $2 and until > $3 order by until desc limit 1`, [agencyId, userId, now()]);
  return row ?? null;
}
