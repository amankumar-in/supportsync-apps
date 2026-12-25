import type { RecordRow } from './types';

/** The record that this one belongs to (its member, case or organization), for the way back of a page that was opened directly. */
export function belongsTo(record: RecordRow | null | undefined, can: (permission: string) => boolean, self?: string): { to: string; label: string } | null {
  const labels = (record?._labels ?? {}) as Record<string, string | null | undefined>;
  // A check-in note is read on the page of the staff member it is about.
  if (self === 'staff_checkin' && typeof record?.user_id === 'string' && labels.user_id) return { to: `/workforce/staff/${record.user_id}`, label: labels.user_id };
  for (const [field, object] of [['member_id', 'member'], ['episode_id', 'episode'], ['organization_id', 'organization'], ['contact_id', 'contact'], ['lead_id', 'lead'], ['opportunity_id', 'opportunity']] as const) {
    const id = record?.[field]; const label = labels[field]; if (object !== self && typeof id === 'string' && label && can(`${object}.view`)) return { to: `/o/${object}/${id}`, label };
  }
  return null;
}
