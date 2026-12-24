// "Entered after outage" (NFR-161): said wherever a record shows when it took place, when that was during an outage and the record was saved once the system was back.
// Worked out from the outages the agency recorded (Compliance program, Downtime), never ticked. The same rule on the server is `outageOf` in compliance/outages.ts.
import dayjs from 'dayjs';
import { fromAgencyWall } from '../lib/agencyTime';
import { useMeta } from '../lib/meta';
import type { Meta } from '../lib/types';
import { Status } from '../ui/Page';

type Row = Record<string, unknown>;
const TIMES: Record<string, string> = { outreach_attempt: 'attempted_at', incident_report: 'occurred_at', med_dose: 'at' };
/** A note has a day and often a time; without one the whole day counts. */
const span = (object: string, r: Row, zone: string): [number, number] | null => {
  if (object === 'note') { if (!r.service_date) return null; const day = String(r.service_date).slice(0, 10); const at = (t: string) => Date.parse(fromAgencyWall(dayjs(`${day}T${t}`), zone)); const start = r.start_time ? String(r.start_time).slice(0, 5) : null; return [at(start ?? '00:00'), at(start ?? '23:59')]; }
  const key = TIMES[object]; const at = key && r[key] ? Date.parse(String(r[key])) : NaN; return Number.isNaN(at) ? null : [at, at];
};
export function afterOutage(meta: Pick<Meta, 'outages' | 'agency'>, object: string, r: Row): { from: string; to: string } | null {
  if (!meta.outages?.length) return null; const when = span(object, r, meta.agency.timezone); const saved = Date.parse(String(r.created_at ?? r.entered_at ?? '')); if (!when || Number.isNaN(saved)) return null;
  return meta.outages.find((o) => when[1] >= Date.parse(o.from) && when[0] <= Date.parse(o.to) && saved >= Date.parse(o.to)) ?? null;
}
export function AfterOutage({ object, record }: { object: string; record: object }) { const { meta } = useMeta(); return afterOutage(meta, object, record as Row) ? <Status tone="info">Entered after outage</Status> : null; }
