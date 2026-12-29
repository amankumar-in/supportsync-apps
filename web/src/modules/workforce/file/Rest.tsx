// What stands in a file beside its papers: how to reach the person, whom to call for them, equipment, check-ins and time off. These are records of their own and are edited in place.
// What is empty is one row each at the end, with the way to add the first, and never a heading over nothing.
import { Button } from 'antd';
import { useState } from 'react';
import { useMeta } from '../../../lib/meta';
import { useRecords } from '../../../lib/records';
import { RecordForm } from '../../../platform/RecordForm';
import { Rows } from '../../../ui/Cards';
import { Section } from '../../../ui/Page';
import { RecordsCard } from '../../billing/RecordsCard';
import { PersonalContact } from '../people/PersonalContact';
import { useWorkforceRefresh } from '../people/shared';
import type { StaffFileData } from './model';

type Has = StaffFileData['has'];
type Kind = 'staff_personal_contact' | 'staff_emergency_contact' | 'staff_equipment' | 'staff_checkin' | 'payer_enrollment';
const of = (userId: string) => ({ filters: [{ field: 'user_id', op: 'eq' as const, value: userId }], defaults: { user_id: userId } });
const Emergency = ({ userId, readOnly }: { userId: string; readOnly?: boolean }) => <RecordsCard object="staff_emergency_contact" title="Emergency contacts" addText="Add contact" empty="No emergency contacts" {...of(userId)} columns={['name', 'relationship', 'phone', 'is_primary']} readOnly={readOnly} />;

/** The parts with nothing on file yet. */
function Empty({ userId, items }: { userId: string; items: Array<{ object: Kind; title: string; add: boolean }> }) {
  const [adding, setAdding] = useState<Kind | null>(null); const refresh = useWorkforceRefresh(); if (!items.length) return null;
  return (
    <Section title="Not on file yet">
      <Rows label="Not on file yet" items={items.map((i) => ({ key: i.object, title: i.title, ...(i.add ? { actions: <Button size="small" aria-label={`Add: ${i.title}`} onClick={() => setAdding(i.object)}>Add</Button> } : { end: 'None' }) }))} />
      {adding && <RecordForm object={adding} open onClose={() => setAdding(null)} defaults={{ ...(adding === 'payer_enrollment' ? { kind: 'individual' } : {}), user_id: userId }} onSaved={() => { setAdding(null); refresh(); }} />}
    </Section>
  );
}

/** The person keeps these two themselves. */
export const MyContact = ({ userId, has }: { userId: string; has: Has }) => (
  <>
    {has.personal && <PersonalContact userId={userId} canEdit />}
    {has.contacts > 0 && <Emergency userId={userId} />}
    <Empty userId={userId} items={[...(has.personal ? [] : [{ object: 'staff_personal_contact' as const, title: 'Home address and personal phone', add: true }]), ...(has.contacts ? [] : [{ object: 'staff_emergency_contact' as const, title: 'Emergency contact', add: true }])]} />
  </>
);

export function FileRest({ userId, has, sees, enroll }: { userId: string; has: Has; sees: { hr: boolean; personal: boolean; emergency: boolean; timeOff: boolean; self: boolean }; /** No payer enrollment yet, and this person may add one. */ enroll: boolean }) {
  const { can } = useMeta(); const own = sees.hr || sees.self; const off = useRecords('time_off_request', { filters: of(userId).filters, pageSize: 1 }, sees.timeOff && can('time_off_request.view')); const equips = can('staff_equipment.create'); const notes = can('staff_checkin.create');
  return (
    <>
      {sees.personal && has.personal && <PersonalContact userId={userId} canEdit={own} />}
      {sees.emergency && has.contacts > 0 && <Emergency userId={userId} readOnly={!own} />}
      {has.equipment > 0 && <RecordsCard object="staff_equipment" title="Equipment" addText="Add equipment" empty="No equipment" {...of(userId)} columns={['name', 'type', 'asset_number', 'issued_on', 'returned_on']} readOnly={!equips} />}
      {has.checkins > 0 && <RecordsCard object="staff_checkin" title="Check-ins" addText="Add check-in" empty="No check-ins" {...of(userId)} columns={['date', 'type', 'summary', 'author_id']} readOnly={!notes} />}
      {(off.data?.total ?? 0) > 0 && <RecordsCard object="time_off_request" title="Time off" addText="" empty="No time off requests" readOnly filters={of(userId).filters} columns={['type', 'start_date', 'end_date', 'status']} />}
      <Empty userId={userId} items={[
        ...(sees.personal && !has.personal ? [{ object: 'staff_personal_contact' as const, title: 'Home address and personal phone', add: own }] : []), ...(sees.emergency && !has.contacts ? [{ object: 'staff_emergency_contact' as const, title: 'Emergency contact', add: own }] : []),
        ...(!has.equipment && equips ? [{ object: 'staff_equipment' as const, title: 'Equipment', add: true }] : []), ...(!has.checkins && notes ? [{ object: 'staff_checkin' as const, title: 'Check-ins', add: true }] : []), ...(enroll ? [{ object: 'payer_enrollment' as const, title: 'Payer enrollment', add: true }] : []),
      ]} />
    </>
  );
}
