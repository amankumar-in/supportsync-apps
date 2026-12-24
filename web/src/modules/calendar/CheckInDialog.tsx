// Front desk check-in: read back the member's contact details and coverage, then mark them arrived. Precedent: athenaOne check-in.
import { useQuery } from '@tanstack/react-query';
import { Button, Checkbox, Descriptions, Modal, Skeleton, Space, Tag } from 'antd';
import { useState } from 'react';
import { formatPhone, fromNow } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { useRecord } from '../../lib/records';
import { RecordForm } from '../../platform/RecordForm';
import { ScanCardButton } from '../cards/ScanCardButton';
import { fetchEvent, useCalContext } from './api';
import { whenText } from './time';
import type { CalEvent } from './types';

export function CheckInDialog({ event, onClose, onCheckIn }: { event: CalEvent; onClose: () => void; onCheckIn: (confirmed: boolean) => Promise<void> }) {
  const { tz, format } = useCalContext();
  const { can } = useMeta();
  const member = useRecord('member', event.member_id ?? undefined);
  const visit = useQuery({ queryKey: ['cal', 'event', event.instance_id], queryFn: () => fetchEvent(event.instance_id) });
  const [right, setRight] = useState(false);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const m = member.data as Record<string, unknown> | undefined;
  const cover = visit.data?.care?.coverage;
  if (editing && m) return <RecordForm object="member" open record={m as never} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); void member.refetch(); }} title="Edit member" />;
  const address = m ? [m.street, m.unit, m.city, m.state, m.zip].filter(Boolean).join(', ') : '';
  return (
    <Modal open title="Check in" okText="Check in" okButtonProps={{ loading: busy }} onCancel={onClose} onOk={() => { setBusy(true); void onCheckIn(right).finally(() => setBusy(false)); }} width={520} destroyOnHidden>
      {member.isPending || visit.isPending ? <Skeleton active /> : (
        <>
          <Descriptions column={1} size="small" items={[
            { key: 'm', label: 'Member', children: <strong>{event._labels?.member_id ?? String(m?._name ?? '')}</strong> }, { key: 'w', label: 'Appointment', children: whenText(event, tz, format) },
            ...(m ? [{ key: 'p', label: 'Phone', children: formatPhone(m.phone) || 'Not on file' }, { key: 'e', label: 'Email', children: String(m.email ?? '') || 'Not on file' }, { key: 'a', label: 'Address', children: m.confidential_address === true ? 'Confidential' : address || 'Not on file' }] : []),
            ...(cover ? [{ key: 'c', label: 'Coverage', children: cover.checked_at ? <Space size={4} wrap>{cover.payer}<Tag color={cover.active ? 'green' : cover.active === false ? 'red' : undefined}>{cover.active ? 'Active' : cover.active === false ? 'Not active' : 'Not answered'}</Tag>{`Checked ${fromNow(cover.checked_at)}`}</Space> : 'Not checked' }] : []),
          ]} />
          <Space wrap className="ss-gap-top ss-gap-bottom">
            {m && can('member.edit') && <Button size="small" onClick={() => setEditing(true)}>Edit details</Button>}
            {event.member_id && can('coverage.edit') && <ScanCardButton size="small" kind="insurance" memberId={event.member_id} onSaved={() => void visit.refetch()} />}
          </Space>
          {m && <div><Checkbox checked={right} onChange={(e) => setRight(e.target.checked)}>Contact details and coverage confirmed with the member</Checkbox></div>}
        </>
      )}
    </Modal>
  );
}
