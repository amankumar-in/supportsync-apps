// What a trainee may open of one member's restricted records, and until when. Precedent: MedTrainer, where a preceptor opens a case to a student for the length of the placement.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Drawer, Form, Input, Select } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { agencyToday, formatDate } from '../../../lib/format';
import { DataTable } from '../../../platform/DataTable';
import { DateInput } from '../../../platform/FieldInput';
import { MoreActions, Notice, Status } from '../../../ui/Page';
import { errorText, FormDialog, Loaded, required } from '../../billing/shared';
import { RecordSelect } from '../../calendar/shared';
import { act } from '../../cards/data';
import type { Card } from './shared';

interface Grant { id: string; member_id: string; member_name: string; tags: string[]; reason: string; starts_on: string; ends_on: string; granted_by_name: string; ended_at: string | null; ended_by_name: string | null; state: 'active' | 'expired' | 'ended' }
interface Access { placement_end: string | null; may_grant: Array<{ value: string; label: string }>; grants: Grant[] }

export function TraineeAccess({ card, onClose }: { card: Card; onClose: () => void }) {
  const client = useQueryClient(); const { modal, message } = App.useApp(); const [adding, setAdding] = useState(false);
  const query = useQuery({ queryKey: ['supervision', 'trainee-access', card.user_id], queryFn: () => act<Access>('list_trainee_grants', { trainee_id: card.user_id }) });
  const end = (g: Grant) => modal.confirm({ title: `End access to ${g.member_name}?`, content: `${card.name} can no longer open the restricted records of this member.`, okText: 'End access', okButtonProps: { danger: true }, onOk: async () => { try { await act('end_trainee_access', { grant_id: g.id }); message.success('Access ended'); void client.invalidateQueries(); } catch (e) { message.error(errorText(e)); } } });
  const d = query.data;
  // The form takes the place of the drawer while it is open: no dialog stands on another.
  if (adding && d) return (
    <FormDialog<{ member_id: string; tags: string[]; ends_on: string; reason: string }> title={`Grant ${card.name} access`} ok="Grant access" initial={{ ends_on: d.placement_end ?? undefined, tags: d.may_grant.length === 1 ? [d.may_grant[0]!.value] : [] }} onClose={() => setAdding(false)}
      onSave={async (v) => { await act('grant_trainee_access', { ...v, trainee_id: card.user_id, reason: v.reason.trim() }); message.success('Access granted'); void client.invalidateQueries(); }}>
      <Form.Item name="member_id" label="Member" rules={[required('Member')]}><RecordSelect object="member" placeholder="Search members" /></Form.Item>
      <Form.Item name="tags" label="Records" rules={[required('Records')]}><Select mode="multiple" options={d.may_grant} optionFilterProp="label" placeholder="Select" /></Form.Item>
      <Form.Item name="ends_on" label="Last day" extra={d.placement_end ? `The placement ends ${formatDate(d.placement_end)}.` : undefined} rules={[required('Last day'), { validator: async (_, v?: string) => { if (v && v < agencyToday()) throw new Error('The last day cannot be in the past.'); if (v && d.placement_end && v > d.placement_end) throw new Error(`The placement ends ${formatDate(d.placement_end)}.`); } }]}><DateInput /></Form.Item>
      <Form.Item name="reason" label="Reason" rules={[required('Reason'), { min: 10, message: 'Give the reason in at least 10 characters.' }]}><Input.TextArea rows={3} maxLength={500} /></Form.Item>
    </FormDialog>
  );
  return (
    <Drawer open onClose={onClose} size={640} rootClassName="bl-phone-drawer" title={`Restricted records: ${card.name}`} extra={d?.placement_end && <Button onClick={() => setAdding(true)}>Grant access</Button>}>
      <Loaded query={query} rows={4} title="Could not load the access">{(a) => (
        <div className="wf-stack l-flex l-col l-g16">
          <Notice of={[!a.placement_end && { tone: 'warn' as const, title: 'The placement has no end date', why: 'Access ends with the placement, so it needs that date first.', action: <Link to={`/workforce/staff/${card.user_id}?tab=supervision`}>Add the date</Link> }]} />
          <DataTable<Grant> opens={null} rowKey="id" dataSource={a.grants} pagination={false} cards={['r', 'e', 's']} locale={{ emptyText: 'No access granted' }}
            columns={[
              { title: 'Member', key: 'm', render: (_, g) => (g.member_name === 'Restricted' ? 'Restricted' : <Link to={`/o/member/${g.member_id}`}><b>{g.member_name}</b></Link>) },
              { title: 'Records', key: 'r', render: (_, g) => <>{g.tags.join(', ')}<span className="wf-sub l-quiet l-block l-small">{g.reason}</span></> },
              { title: 'Last day', key: 'e', render: (_, g) => formatDate(g.ends_on) },
              { title: 'Status', key: 's', render: (_, g) => <><Status tone={g.state === 'active' ? 'good' : 'none'}>{g.state === 'active' ? 'Active' : g.state === 'ended' ? 'Ended' : 'Expired'}</Status><span className="wf-sub l-quiet l-block l-small">{g.state === 'ended' && g.ended_by_name ? `Ended by ${g.ended_by_name}` : `Granted by ${g.granted_by_name}`}</span></> },
              { title: '', key: 'x', align: 'right', render: (_, g) => (g.state === 'active' ? <MoreActions label={`More for ${g.member_name}`} items={[{ key: 'end', label: 'End access', danger: true, onClick: () => end(g) }]} /> : null) },
            ]} />
        </div>
      )}</Loaded>
    </Drawer>
  );
}
