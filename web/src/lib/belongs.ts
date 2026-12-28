import type { RecordRow } from './types';
import { memberWay, placeOf } from './member-places';
import type { Crumb } from './trail';

/** The page this record belongs to, for its way back: the place on its member that holds records of its kind, else its case, its organization. `self` is the record's type. */
export function belongsTo(record: RecordRow | null | undefined, can: (permission: string) => boolean, self?: string): (Crumb & { above?: Crumb[] }) | null {
  const labels = (record?._labels ?? {}) as Record<string, string | null | undefined>;
  // A check-in note is read on the page of the staff member it is about.
  if (self === 'staff_checkin' && typeof record?.user_id === 'string' && labels.user_id) return { to: `/workforce/staff/${record.user_id}`, label: labels.user_id };
  if (self !== 'member' && typeof record?.member_id === 'string' && labels.member_id && can('member.view')) return memberWay(record.member_id, labels.member_id, placeOf(self));
  for (const [field, object] of [['episode_id', 'episode'], ['organization_id', 'organization'], ['contact_id', 'contact'], ['lead_id', 'lead'], ['opportunity_id', 'opportunity']] as const) {
    const id = record?.[field]; const label = labels[field]; if (object !== self && typeof id === 'string' && label && can(`${object}.view`)) return { to: `/o/${object}/${id}`, label };
  }
  return null;
}
