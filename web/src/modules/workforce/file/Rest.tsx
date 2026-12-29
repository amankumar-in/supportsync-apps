// What stands in a file beside its papers: how to reach the person, whom to call for them, equipment, check-ins and time off. These are records of their own and are edited in place.
import { useMeta } from '../../../lib/meta';
import { RecordsCard } from '../../billing/RecordsCard';
import { PersonalContact } from '../people/PersonalContact';

const of = (userId: string) => ({ filters: [{ field: 'user_id', op: 'eq' as const, value: userId }], defaults: { user_id: userId } });
const Emergency = ({ userId, readOnly }: { userId: string; readOnly?: boolean }) => <RecordsCard object="staff_emergency_contact" title="Emergency contacts" addText="Add contact" empty="No emergency contacts" {...of(userId)} columns={['name', 'relationship', 'phone', 'is_primary']} readOnly={readOnly} />;
/** The person keeps these two themselves. */
export const MyContact = ({ userId }: { userId: string }) => <><PersonalContact userId={userId} canEdit /><Emergency userId={userId} /></>;

export function FileRest({ userId, sees }: { userId: string; sees: { hr: boolean; personal: boolean; emergency: boolean; timeOff: boolean; self: boolean } }) {
  const { can } = useMeta();
  return (
    <>
      {sees.personal && <PersonalContact userId={userId} canEdit={sees.hr || sees.self} />}
      {sees.emergency && <Emergency userId={userId} readOnly={!sees.hr && !sees.self} />}
      <RecordsCard object="staff_equipment" title="Equipment" addText="Add equipment" empty="No equipment" {...of(userId)} columns={['name', 'type', 'asset_number', 'issued_on', 'returned_on']} readOnly={!can('staff_equipment.create')} />
      <RecordsCard object="staff_checkin" title="Check-ins" addText="Add check-in" empty="No check-ins" {...of(userId)} columns={['date', 'type', 'summary', 'author_id']} readOnly={!can('staff_checkin.create')} />
      {sees.timeOff && <RecordsCard object="time_off_request" title="Time off" addText="" empty="No time off requests" readOnly filters={of(userId).filters} columns={['type', 'start_date', 'end_date', 'status']} />}
    </>
  );
}
