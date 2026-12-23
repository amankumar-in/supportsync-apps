// Seats: who holds one, of which type, and how many are left. Precedents: Salesforce permission set licenses, Atlassian managed users.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Button, Card, Input, Modal, Select, Space, Tag, Typography } from 'antd';
import { useState } from 'react';
import { act } from '../cards/data';
import { formatDate, formatDateTime, formatNumber } from '../../lib/format';
import { DataTable } from '../../platform/DataTable';
import { UserInput } from '../../platform/FieldInput';
import { Loadable } from '../clinical/shared';
import { errorText } from '../imports/data';

interface Seat { user_id: string; name: string; email: string; role: string; status: string; type: string | null; fixed: boolean; ends_on: string | null; assigned_at: string | null; last_sign_in: string | null }
interface Data { seats: Seat[]; types: Array<{ key: string; name: string; used: number; max: number | null }>; total: { used: number; max: number | null }; roles: Array<{ id: string; name: string; type: string }>; me: string }
const ACCESS: Record<string, string> = { active: 'Active', invited: 'Invited', deactivated: 'Deactivated', suspended: 'Suspended' };
export function SeatsTab() {
  const { message } = App.useApp(); const client = useQueryClient(); const query = useQuery({ queryKey: ['seats'], queryFn: () => act<Data>('list_seats', {}) }); const [chosen, setChosen] = useState<string[]>([]); const [text, setText] = useState(''); const [assign, setAssign] = useState<string[] | null>(null); const [type, setType] = useState<string | null>(null); const [roles, setRoles] = useState(false); const [busy, setBusy] = useState(false);
  const run = async (name: string, input: Record<string, unknown>, done: string) => { setBusy(true); try { await act(name, input); await client.invalidateQueries({ queryKey: ['seats'] }); setChosen([]); setAssign(null); void message.success(done); } catch (e) { void message.error(errorText(e)); } finally { setBusy(false); } };
  const [release, setRelease] = useState<string[] | null>(null);
  return (
    <Loadable query={query}>{(d) => { const over = [{ key: '', name: 'All seats', ...d.total }, ...d.types].filter((t) => t.max !== null && t.used > t.max); const rows = d.seats.filter((s) => (s.type || s.status === 'active') && `${s.name} ${s.email} ${s.role}`.toLowerCase().includes(text.trim().toLowerCase())); return <>
      {over.length > 0 && <Alert type="warning" showIcon className="ss-gap-bottom" title={`Over the limit: ${over.map((t) => `${t.name} (${t.used} of ${t.max})`).join(', ')}`} />}
      <Card size="small" className="ss-gap-bottom"><Space wrap size="large">{[{ key: '', name: 'All seats', ...d.total }, ...d.types].map((t) => <span key={t.key}>{t.name} <strong>{formatNumber(t.used)}{t.max !== null && ` of ${formatNumber(t.max)}`}</strong></span>)}</Space></Card>
      <Space wrap className="ss-gap-bottom"><Input.Search allowClear placeholder="Search staff" value={text} onChange={(e) => setText(e.target.value)} /><Button disabled={!chosen.length} onClick={() => { setType(null); setAssign(chosen); }}>Assign seats</Button><Button disabled={!chosen.length} onClick={() => setRelease(chosen)}>Release seats</Button><Button onClick={() => setRoles(true)}>Seat types by role</Button></Space>
      <DataTable<Seat> rowKey="user_id" opens={{ to: (s) => `/workforce/staff/${s.user_id}` }} pagination={{ pageSize: 50, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} dataSource={rows} rowSelection={{ selectedRowKeys: chosen, onChange: (k) => setChosen(k as string[]), getCheckboxProps: (s) => ({ disabled: s.status !== 'active', name: s.name }) }} columns={[
        { title: 'Staff', render: (_, s) => <><strong>{s.name}</strong><div><Typography.Text type="secondary">{s.email}</Typography.Text></div></> }, { title: 'Role', dataIndex: 'role' }, { title: 'Seat', render: (_, s) => (s.type ? d.types.find((t) => t.key === s.type)?.name : <Tag color="gold">No seat</Tag>) }, { title: 'Status', render: (_, s) => <Tag color={s.status === 'active' ? 'green' : undefined}>{ACCESS[s.status] ?? s.status}</Tag> }, { title: 'Last sign-in', render: (_, s) => formatDateTime(s.last_sign_in) }, { title: 'Placement ends', render: (_, s) => formatDate(s.ends_on) },
      ]} />
      {release && <ReleaseDialog ids={release} onClose={() => setRelease(null)} onDone={() => { setRelease(null); setChosen([]); }} />}
      <Modal open={assign !== null} title={assign?.length === 1 ? 'Assign seat' : `Assign ${assign?.length ?? 0} seats`} okText="Assign" confirmLoading={busy} onOk={() => void run('assign_seats', { user_ids: assign, type }, 'Seats assigned')} onCancel={() => setAssign(null)} width={400}><Select className="ss-full" allowClear aria-label="Seat type" placeholder="Type of the role" value={type} onChange={(v) => setType(v ?? null)} options={d.types.map((t) => ({ value: t.key, label: t.name }))} /></Modal>
      <Modal open={roles} title="Seat types by role" footer={<Button onClick={() => setRoles(false)}>Close</Button>} onCancel={() => setRoles(false)}><DataTable rowKey="id" size="small" pagination={false} opens={null} dataSource={d.roles} columns={[{ title: 'Role', render: (_, r) => <strong>{r.name}</strong> }, { title: 'Seat type', width: 220, render: (_, r) => <Select className="ss-full" aria-label={`Seat type, ${r.name}`} value={r.type} loading={busy} onChange={(v) => void run('set_role_seat_type', { role_id: r.id, type: v }, 'Seat type saved')} options={d.types.map((t) => ({ value: t.key, label: t.name }))} /> }]} /></Modal>
    </>; }}</Loadable>
  );
}

interface Work { user_id: string; name: string; items: Array<{ key: string; label: string; path: string; n: number; can_move: boolean }> }
interface Moved { moved: number; not_moved: Array<{ label: string; reason: string; n: number }>; still_open: Work['items'] }
/** Shows what each person still has open. It can be handed over one person at a time, or left with that person's name on it. */
function ReleaseDialog({ ids, onClose, onDone }: { ids: string[]; onClose: () => void; onDone: () => void }) {
  const { message } = App.useApp(); const client = useQueryClient(); const q = useQuery({ queryKey: ['seats', 'open-work', ids], queryFn: () => act<{ people: Work[] }>('list_open_work_of_staff', { user_ids: ids }) }); const [to, setTo] = useState<Record<string, string | undefined>>({}); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null); const [stayed, setStayed] = useState<string[]>([]);
  const people = q.data?.people ?? []; const open = people.filter((p) => p.items.length);
  const hand = async (p: Work) => { setBusy(true); setProblem(null); try { const r = await act<Moved>('hand_over_staff_work', { from_user_id: p.user_id, to_user_id: to[p.user_id] }); setStayed(r.not_moved.map((x) => `${x.label} (${x.n}): ${x.reason}`)); void message.success(`${formatNumber(r.moved)} handed over`); await client.invalidateQueries({ queryKey: ['seats', 'open-work'] }); } catch (e) { setProblem(errorText(e)); } finally { setBusy(false); } };
  const go = async () => { setBusy(true); setProblem(null); try { await act('release_seats', { user_ids: ids, leave_open: true }); await client.invalidateQueries({ queryKey: ['seats'] }); void message.success(ids.length === 1 ? 'Seat released' : 'Seats released'); onDone(); } catch (e) { setProblem(errorText(e)); } finally { setBusy(false); } };
  return (
    <Modal open title={ids.length === 1 ? `Release the seat of ${people[0]?.name ?? ''}` : `Release ${ids.length} seats`} okText={open.length ? 'Release and leave open work' : 'Release'} okButtonProps={{ danger: true, disabled: !q.data }} confirmLoading={busy} onOk={() => void go()} onCancel={onClose} width={640}>
      {(problem ?? q.error) && <Alert type="error" showIcon className="ss-gap-bottom" title={problem ?? errorText(q.error)} />}{stayed.length > 0 && <Alert type="warning" showIcon className="ss-gap-bottom" title="Not handed over" description={stayed.map((x) => <div key={x}>{x}</div>)} />}
      <Typography.Paragraph>{ids.length === 1 ? 'This person' : 'These people'} cannot work here without a seat. Records stay.</Typography.Paragraph>
      {open.map((p) => <Card key={p.user_id} size="small" className="ss-gap-bottom" title={`Open work of ${p.name}`}>{p.items.map((x) => <div key={x.key}><a href={x.path}>{x.label}</a>: {formatNumber(x.n)}{!x.can_move && <Typography.Text type="secondary"> (stays)</Typography.Text>}</div>)}{p.items.some((x) => x.can_move) && <Space.Compact className="ss-full ss-gap-top"><UserInput value={to[p.user_id]} onChange={(v) => setTo({ ...to, [p.user_id]: (v as string | undefined) ?? undefined })} placeholder="Hand over to" /><Button loading={busy} disabled={!to[p.user_id] || to[p.user_id] === p.user_id} onClick={() => void hand(p)}>Hand over</Button></Space.Compact>}</Card>)}
    </Modal>
  );
}
