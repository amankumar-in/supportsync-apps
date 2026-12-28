// Emergency access to one member outside the caseload. Precedent: Epic Break-the-Glass: find the exact person, say why,
// open the record under a banner, and a supervisor reviews it.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Form, Input, Modal, Radio, Segmented, Select, Tag } from 'antd';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { ApiError } from '../../lib/api';
import { formatDate, formatDateTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DataTable } from '../../platform/DataTable';
import { DateInput } from '../../platform/FieldInput';
import { Icon } from '../../ui/Icon';
import { Notice } from '../../ui/Page';
import { act } from '../cards/data';
import '../../styles/security.css';

interface Found { id: string; number: string; name: string; date_of_birth: string; already_open: boolean }
interface Use {
  id: string; member_id: string; member_name: string; user_id: string; user_name: string | null; reason: string; details: string | null; started_at: string; expires_at: string; ended_at: string | null;
  open: boolean; opened: number; review_due: string | null; reviewed_at: string | null; reviewed_by_name: string | null; outcome: string | null; review_note: string | null;
}
const text = (e: unknown, other: string) => (e instanceof ApiError ? e.message : other);
const memberPath = (id: string) => `/o/member/${id}`;

export function EmergencyAccessButton() {
  const { can, meta } = useMeta();
  const [open, setOpen] = useState(false);
  if (!can('phi.break_glass') || meta.role.record_access === 'all') return null;
  return <><Button icon={<Icon name="unlock" />} onClick={() => setOpen(true)}>Emergency access</Button>{open && <EmergencyDialog onClose={() => setOpen(false)} />}</>;
}

function EmergencyDialog({ onClose }: { onClose: () => void }) {
  const { picklist } = useMeta();
  const go = useNavigate(); const client = useQueryClient();
  const [by, setBy] = useState<'name' | 'number'>('name');
  const [found, setFound] = useState<Found[] | null>(null); const [member, setMember] = useState<Found | null>(null);
  const [busy, setBusy] = useState(false); const [error, setError] = useState<string | null>(null);
  const [form] = Form.useForm();
  const run = async (work: () => Promise<void>) => { setBusy(true); setError(null); try { await work(); } catch (e) { setError(text(e, 'Try again.')); } finally { setBusy(false); } };
  const open = (id: string) => { void client.invalidateQueries(); onClose(); go(memberPath(id)); };
  const find = async () => {
    const v = await form.validateFields().catch(() => null); if (!v) return;
    await run(async () => { const r = await act<{ members: Found[] }>('find_emergency_member', by === 'number' ? { number: v.number } : { last_name: v.last_name, date_of_birth: v.date_of_birth }); setFound(r.members); setMember(r.members.length === 1 ? r.members[0]! : null); });
  };
  const start = async () => {
    const v = await form.validateFields().catch(() => null); if (!v || !member) return;
    await run(async () => { await act('start_emergency_access', { member_id: member.id, reason: v.reason, details: v.details }); open(member.id); });
  };
  const footer = member?.already_open ? { okText: 'Member’s record', onOk: () => open(member.id) } : member ? { okText: 'Open record', onOk: () => void start() } : { okText: 'Find member', onOk: () => void find() };
  return (
    <Modal open title="Emergency access" {...footer} okButtonProps={{ loading: busy }} onCancel={onClose} width={520} destroyOnHidden>
      <Notice of={[error && { tone: 'bad', title: error }]} />
      <Form form={form} layout="vertical" requiredMark={false}>
        {!member && <>
          <Form.Item><Segmented block value={by} onChange={(v) => { setBy(v as 'name' | 'number'); setFound(null); }} options={[{ value: 'name', label: 'Name and date of birth' }, { value: 'number', label: 'Medi-Cal or member number' }]} /></Form.Item>
          {by === 'number' ? <Form.Item name="number" label="Medi-Cal or member number" rules={[{ required: true, whitespace: true, message: 'Medi-Cal or member number is required.' }]}><Input autoFocus onPressEnter={() => void find()} /></Form.Item> : <>
            <Form.Item name="last_name" label="Last name" rules={[{ required: true, whitespace: true, message: 'Last name is required.' }]}><Input autoFocus /></Form.Item>
            <Form.Item name="date_of_birth" label="Date of birth" rules={[{ required: true, message: 'Date of birth is required.' }]}><DateInput /></Form.Item>
          </>}
          {found?.length === 0 && <Notice of={[{ tone: 'warn', title: 'No member matches exactly' }]} />}
          {found && found.length > 1 && <Form.Item label="Member"><Radio.Group className="l-grid l-g8" onChange={(e) => setMember(found.find((m) => m.id === e.target.value) ?? null)} options={found.map((m) => ({ value: m.id, label: `${m.name}, ${formatDate(m.date_of_birth)}, ${m.number}` }))} /></Form.Item>}
        </>}
        {member && <div className="sec-member"><span><strong>{member.name}</strong><br />{formatDate(member.date_of_birth)}, {member.number}</span><Button size="small" onClick={() => { setMember(null); setFound(null); }}>Change</Button></div>}
        {member && !member.already_open && <>
          <Form.Item name="reason" label="Reason" rules={[{ required: true, message: 'Reason is required.' }]}><Select options={(picklist('emergency_access_reason')?.options ?? []).filter((o) => o.active !== false).map((o) => ({ value: o.value, label: o.label }))} /></Form.Item>
          <Form.Item name="details" label="What is happening" rules={[{ required: true, min: 10, message: 'Describe the need in at least 10 characters.' }]}><Input.TextArea rows={3} maxLength={1000} /></Form.Item>
          <Notice of={[{ tone: 'warn', title: 'Your supervisor and the privacy officer are notified now. The record stays open to you for 24 hours.' }]} />
        </>}
      </Form>
    </Modal>
  );
}

const useUses = (status: string, member?: string) => useQuery({ queryKey: ['emergency-access', status, member ?? null], queryFn: () => act<{ uses: Use[]; can_review: boolean }>('list_emergency_access', { status, ...(member ? { member_id: member } : {}) }) });

export function EmergencyBanner({ memberId }: { memberId: string }) {
  const { meta } = useMeta(); const { message } = App.useApp(); const client = useQueryClient(); const go = useNavigate();
  const { data } = useUses('open', memberId);
  const mine = data?.uses.find((u) => u.user_id === meta.user.id);
  if (!mine) return null;
  const end = async () => { try { await act('end_emergency_access', { access_id: mine.id }); void message.success('Emergency access ended'); go('/o/member'); void client.invalidateQueries(); } catch (e) { void message.error(text(e, 'Couldn’t end emergency access.')); } };
  return <Notice of={[{ tone: 'warn', title: `Emergency access until ${formatDateTime(mine.expires_at)}`, why: 'Your supervisor reviews it afterwards. End it as soon as you are done.', action: <Button size="small" onClick={() => void end()}>End access</Button> }]} />;
}

const OUTCOME: Record<string, [string, string | undefined]> = { appropriate: ['Appropriate', 'green'], add_to_team: ['Added to care team', 'green'], not_appropriate: ['Not appropriate', 'red'] };

export function EmergencyAccessTab() {
  const { option, picklist, meta } = useMeta(); const { message } = App.useApp(); const client = useQueryClient();
  const [status, setStatus] = useState<'to_review' | 'all'>('to_review');
  const { data, isLoading } = useUses(status);
  const [picked, setPicked] = useState<Use | null>(null); const [busy, setBusy] = useState(false); const [error, setError] = useState<string | null>(null);
  const [form] = Form.useForm(); const outcome = Form.useWatch('outcome', form) as string | undefined;
  const reasonOf = (u: Use) => option('emergency_access_reason', u.reason)?.label ?? u.reason;
  const mayDecide = picked && data?.can_review && !picked.reviewed_at && picked.user_id !== meta.user.id;
  const close = () => { setPicked(null); setError(null); form.resetFields(); };
  const save = async () => {
    if (!mayDecide) { close(); return; }
    const v = await form.validateFields().catch(() => null); if (!v) return;
    setBusy(true); setError(null);
    try { await act('review_emergency_access', { access_id: picked.id, outcome: v.outcome, ...(v.role ? { team_role: v.role } : {}), ...(v.note ? { note: v.note } : {}) }); void message.success('Review saved'); void client.invalidateQueries({ queryKey: ['emergency-access'] }); close(); }
    catch (e) { setError(text(e, 'Not saved.')); } finally { setBusy(false); }
  };
  return (
    <>
      <div className="cp-bar"><Segmented value={status} onChange={setStatus} options={[{ value: 'to_review', label: 'To review' }, { value: 'all', label: 'All' }]} /></div>
      <DataTable<Use> rowKey="id" loading={isLoading} dataSource={data?.uses ?? []} opens={{ run: (u) => setPicked(u) }} pagination={{ pageSize: 25, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} locale={{ emptyText: 'No emergency access to show. A line appears when somebody opens a member outside their caseload in an emergency.' }} columns={[
        { title: 'Staff', render: (_, u) => <strong>{u.user_name}</strong> }, { title: 'Member', dataIndex: 'member_name' }, { title: 'Reason', render: (_, u) => reasonOf(u) }, { title: 'Started', render: (_, u) => formatDateTime(u.started_at) },
        { title: 'Access', render: (_, u) => (u.open ? <Tag color="gold">Open</Tag> : 'Ended') },
        { title: 'Review', render: (_, u) => { const o = u.outcome ? OUTCOME[u.outcome] : null; return o ? <Tag color={o[1]}>{o[0]}</Tag> : <>Due {formatDate(u.review_due)}</>; } },
      ]} />
      {picked && <Modal open title="Emergency access" okText={mayDecide ? 'Save review' : 'Close'} okButtonProps={{ loading: busy }} onOk={() => void save()} onCancel={close} width={560} destroyOnHidden cancelButtonProps={{ hidden: !mayDecide }}>
        <Notice of={[error && { tone: 'bad', title: error }]} />
        <dl className="sec-facts">
          <dt>Staff</dt><dd>{picked.user_name}</dd><dt>Member</dt><dd>{picked.member_name}</dd><dt>Reason</dt><dd>{reasonOf(picked)}</dd><dt>What is happening</dt><dd>{picked.details}</dd>
          <dt>Access</dt><dd>{formatDateTime(picked.started_at)} to {formatDateTime(picked.ended_at ?? picked.expires_at)}</dd><dt>Record opened</dt><dd>{picked.opened} {picked.opened === 1 ? 'time' : 'times'}</dd>
          {picked.reviewed_at && <><dt>Review</dt><dd>{picked.outcome ? OUTCOME[picked.outcome]?.[0] : ''}, {picked.reviewed_by_name}, {formatDateTime(picked.reviewed_at)}{picked.review_note ? `. ${picked.review_note}` : ''}</dd></>}
        </dl>
        {mayDecide && <Form form={form} layout="vertical" requiredMark={false}>
          <Form.Item name="outcome" label="Decision" rules={[{ required: true, message: 'Decision is required.' }]}><Radio.Group className="l-grid l-g8" options={[{ value: 'appropriate', label: 'Appropriate' }, { value: 'add_to_team', label: 'Appropriate, and add to the care team' }, { value: 'not_appropriate', label: 'Not appropriate' }]} /></Form.Item>
          {outcome === 'add_to_team' && <Form.Item name="role" label="Care team role" rules={[{ required: true, message: 'Care team role is required.' }]}><Select showSearch={{ optionFilterProp: 'label' }} options={(picklist('care_team_role')?.options ?? []).filter((o) => o.active !== false).map((o) => ({ value: o.value, label: o.label }))} /></Form.Item>}
          <Form.Item name="note" label="Comments" rules={outcome === 'not_appropriate' ? [{ required: true, whitespace: true, message: 'Comments are required.' }] : []}><Input.TextArea rows={3} maxLength={1000} /></Form.Item>
        </Form>}
      </Modal>}
    </>
  );
}
