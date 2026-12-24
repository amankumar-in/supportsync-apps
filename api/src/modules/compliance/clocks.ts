// The next date that a compliance item has to meet, once for every place: the list of open items, the registers and their filters (COMP-025).
// Worked out when it is read, so a register is never behind its own dates.
import { now } from '../../lib/clock.js';
import { bool, date } from '../../objects/helpers.js';
import type { FieldDef } from '../../platform/types.js';

/** The date as SQL, by record type. Empty when the item is finished or no date applies. */
export const DUE_SQL: Record<string, (t: string) => string> = {
  grievance: (t) => `(case when ${t}.status = 'closed' then null when ${t}.handled_by = 'plan' and ${t}.status = 'received' then least(${t}.send_by, ${t}.appeal_by, case when ${t}.continue_asked_on is null then ${t}.continue_by end) when ${t}.status = 'received' then coalesce(${t}.ack_due, ${t}.resolution_due)
    when ${t}.status in ('resolved', 'next_level') then (case when ${t}.status = 'resolved' and ${t}.outcome in ('upheld', 'partly_overturned', 'dismissed') then ${t}.hearing_by end) else ${t}.resolution_due end)`,
  incident_report: (t) => `(case when ${t}.status <> 'closed' then agency_day(${t}.agency_id, ${t}.outside_due) end)`,
  privacy_incident: (t) => `(case when ${t}.stage = 'closed' or ${t}.practice is true then null when ${t}.stage = 'reported' then agency_day(${t}.agency_id, ${t}.triage_due) when ${t}.notice_due is not null and coalesce(${t}.decision, 'breach') = 'breach' and ${t}.stage <> 'review' then ${t}.notice_due else ${t}.review_due end)`,
  records_request: (t) => `(case when ${t}.status not in ('completed', 'denied', 'withdrawn') then ${t}.due_on end)`,
  corrective_action: (t) => `(case when ${t}.status in ('open', 'done') then ${t}.due_on end)`,
  corrective_plan: (t) => `(case when ${t}.status = 'open' then ${t}.due_on end)`,
};
/** “Next due” and “Overdue” of a register, to show, sort and filter by. */
export const clockFields = (object: string): FieldDef[] => {
  const due = DUE_SQL[object]!;
  return [
    { ...date('next_due_on', 'Next due'), readOnly: true, sql: due },
    { ...bool('overdue', 'Overdue'), readOnly: true, sql: (t) => `coalesce(${due(t)} < agency_day(${t}.agency_id, '${now().toISOString()}'::timestamptz), false)` },
  ];
};
