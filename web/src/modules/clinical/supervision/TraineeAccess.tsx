// The Trainee role on the screens: what a trainee tells the member, and which trainee may open a member while a safety hold is on.
import { useQuery } from '@tanstack/react-query';
import { Button, Form, Input, Modal, Select, Skeleton } from 'antd';
import { useState } from 'react';
import { formatDate } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import type { RecordRow } from '../../../lib/types';
import { DataTable } from '../../../platform/DataTable';
import { Notice } from '../../../ui/Page';
import { act } from '../../cards/data';
import { Ask } from '../../programs/Ask';
import { useClinicalSettings } from '../api';
import { LoadError } from '../shared';

/** The agency's own wording, from its lawyer. Nothing is shown when the agency wrote none. */
export function TraineeWords() {
  const { meta } = useMeta(); const trainee = meta.role.key === 'trainee'; const q = useClinicalSettings(); const words = (q.data?.settings as unknown as { traineeDisclosure?: string } | undefined)?.traineeDisclosure;
  return trainee && words ? <Notice of={[{ tone: 'info', title: 'What to tell the member about your status', why: words }]} /> : null;
}

interface View { hold: boolean; may_change: boolean; open: Array<{ user_id: string; name: string; reason: string; granted_by_name: string | null; granted_at: string }>; trainees: Array<{ id: string; name: string }> }
export function TraineeHoldAccess({ member }: { member: RecordRow }) {
  const { can } = useMeta(); const [open, setOpen] = useState(false); const [adding, setAdding] = useState(false); const [ending, setEnding] = useState<View['open'][number] | null>(null); const on = member.safety_hold === true && can('safety.lift_hold');
  const q = useQuery({ queryKey: ['trainee-hold', member.id], enabled: on, queryFn: () => act<View>('list_trainee_hold_access', { member_id: member.id }) });
  if (!on || (q.data && !q.data.trainees.length)) return null;
  const left = (q.data?.trainees ?? []).filter((t) => !q.data!.open.some((o) => o.user_id === t.id));
  return (
    <>
      <Button onClick={() => setOpen(true)}>Trainee access</Button>
      <Modal open={open} title="Trainee access during the safety hold" onCancel={() => setOpen(false)} footer={<Button type="primary" disabled={!left.length} onClick={() => setAdding(true)}>Let a trainee in</Button>}>
        {q.error ? <LoadError error={q.error} onRetry={() => void q.refetch()} /> : !q.data ? <Skeleton active /> : <>
          <p>Trainees can’t open this member while the hold is on, except those listed here.</p>
          <DataTable rowKey="user_id" opens={null} pagination={false} dataSource={q.data.open} locale={{ emptyText: 'No trainees' }} columns={[
            { title: 'Trainee', key: 'n', render: (_, o) => <b>{o.name}</b> }, { title: 'Reason', dataIndex: 'reason' }, { title: 'Let in by', key: 'by', render: (_, o) => `${o.granted_by_name ?? ''}, ${formatDate(o.granted_at)}` },
            { title: '', key: 'x', render: (_, o) => <Button size="small" onClick={() => setEnding(o)}>End access</Button> }]} /></>}
      </Modal>
      {adding && <Ask title="Let a trainee in" ok="Let in" done="Access given" onClose={() => setAdding(false)} run={(v) => act('set_trainee_hold_access', { member_id: member.id, allowed: true, user_id: v.user_id, reason: v.reason })}>
        <Form.Item name="user_id" label="Trainee" rules={[{ required: true, message: 'Trainee is required.' }]}><Select options={left.map((t) => ({ value: t.id, label: t.name }))} /></Form.Item>
        <Form.Item name="reason" label="Reason" rules={[{ required: true, whitespace: true, message: 'Reason is required.' }]}><Input.TextArea rows={3} maxLength={500} /></Form.Item>
      </Ask>}
      {ending && <Ask title={`End access for ${ending.name}?`} ok="End access" danger done="Access ended" onClose={() => setEnding(null)} run={() => act('set_trainee_hold_access', { member_id: member.id, allowed: false, user_id: ending.user_id })}><p>This trainee can no longer open the member while the hold is on.</p></Ask>}
    </>
  );
}
