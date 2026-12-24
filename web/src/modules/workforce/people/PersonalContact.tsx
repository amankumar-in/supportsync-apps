// Staff › one person › HR: the home address, personal phone and personal email. One entry per person, as on the BambooHR Personal tab.
import { Button, Skeleton } from 'antd';
import { useState } from 'react';
import { formatPhone } from '../../../lib/format';
import { useRecords } from '../../../lib/records';
import { RecordForm } from '../../../platform/RecordForm';
import { Facts, Nothing, Section } from '../../../ui/Page';

export function PersonalContact({ userId, canEdit }: { userId: string; canEdit: boolean }) {
  const found = useRecords('staff_personal_contact', { filters: [{ field: 'user_id', op: 'eq', value: userId }], pageSize: 1 }); const [open, setOpen] = useState(false);
  const r = found.data?.records[0]; const text = (key: string) => (typeof r?.[key] === 'string' ? (r[key] as string) : '');
  const line2 = [text('city'), [text('state').toUpperCase(), text('zip')].filter(Boolean).join(' ')].filter(Boolean).join(', '); const address = [[text('street'), text('unit')].filter(Boolean).join(', '), line2].filter(Boolean);
  return (
    <Section title="Personal contact" extra={canEdit && found.data && <Button size="small" onClick={() => setOpen(true)}>{r ? 'Edit' : 'Add personal contact'}</Button>}>
      {found.error ? <Nothing title="Could not load personal contact" action={<Button onClick={() => void found.refetch()}>Try again</Button>} /> : !found.data ? <Skeleton active paragraph={{ rows: 2 }} /> : !r ? <Nothing title="No personal contact" /> : (
        <Facts items={[text('mobile_phone') && ['Mobile phone', formatPhone(text('mobile_phone'))], text('home_phone') && ['Home phone', formatPhone(text('home_phone'))], text('email') && ['Personal email', text('email')], address.length > 0 && ['Home address', <>{address.map((l) => <div key={l}>{l}</div>)}</>]]} />
      )}
      {open && <RecordForm object="staff_personal_contact" open onClose={() => setOpen(false)} record={r} defaults={{ user_id: userId }} onSaved={() => setOpen(false)} title="Personal contact" />}
    </Section>
  );
}
