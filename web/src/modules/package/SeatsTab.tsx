// Seats: who holds one, of which type, and how many are left. Precedents: Salesforce permission set licenses, Atlassian managed users.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Button, Card, Input, Modal, Select, Space, Tag, Typography } from 'antd';
import { useState } from 'react';
import { act } from '../cards/data';
import { formatDate, formatDateTime, formatNumber } from '../../lib/format';
import { DataTable } from '../../platform/DataTable';
import { Loadable } from '../clinical/shared';
import { errorText } from '../imports/data';

interface Seat { user_id: string; name: string; email: string; role: string; status: string; type: string | null; fixed: boolean; ends_on: string | null; assigned_at: string | null; last_sign_in: string | null }
interface Data { seats: Seat[]; types: Array<{ key: string; name: string; used: number; max: number | null }>; total: { used: number; max: number | null }; roles: Array<{ id: string; name: string; type: string }>; me: string }
const ACCESS: Record<string, string> = { active: 'Active', invited: 'Invited', deactivated: 'Deactivated', suspended: 'Suspended' };
export function SeatsTab() {
  const { message, modal } = App.useApp(); const client = useQueryClient(); const query = useQuery({ queryKey: ['seats'], queryFn: () => act<Data>('list_seats', {}) }); const [chosen, setChosen] = useState<string[]>([]); const [text, setText] = useState(''); const [assign, setAssign] = useState<string[] | null>(null); const [type, setType] = useState<string | null>(null); const [roles, setRoles] = useState(false); const [busy, setBusy] = useState(false);
  const run = async (name: string, input: Record<string, unknown>, done: string) => { setBusy(true); try { await act(name, input); await client.invalidateQueries({ queryKey: ['seats'] }); setChosen([]); setAssign(null); void message.success(done); } catch (e) { void message.error(errorText(e)); } finally { setBusy(false); } };
  const release = (ids: string[], d: Data) => modal.confirm({ title: ids.length === 1 ? `Release the seat of ${d.seats.find((s) => s.user_id === ids[0])?.name}?` : `Release ${ids.length} seats?`, content: 'They cannot work here until they have a seat again. Their records stay.', okText: 'Release', okButtonProps: { danger: true }, onOk: () => run('release_seats', { user_ids: ids }, 'Seats released') });
  return (
    <Loadable query={query}>{(d) => { const over = [{ key: '', name: 'All seats', ...d.total }, ...d.types].filter((t) => t.max !== null && t.used > t.max); const rows = d.seats.filter((s) => (s.type || s.status === 'active') && `${s.name} ${s.email} ${s.role}`.toLowerCase().includes(text.trim().toLowerCase())); return <>
      {over.length > 0 && <Alert type="warning" showIcon className="ss-gap-bottom" title={`Over the limit: ${over.map((t) => `${t.name} (${t.used} of ${t.max})`).join(', ')}`} />}
      <Card size="small" className="ss-gap-bottom"><Space wrap size="large">{[{ key: '', name: 'All seats', ...d.total }, ...d.types].map((t) => <span key={t.key}>{t.name} <strong>{formatNumber(t.used)}{t.max !== null && ` of ${formatNumber(t.max)}`}</strong></span>)}</Space></Card>
      <Space wrap className="ss-gap-bottom"><Input.Search allowClear placeholder="Search staff" value={text} onChange={(e) => setText(e.target.value)} /><Button disabled={!chosen.length} onClick={() => { setType(null); setAssign(chosen); }}>Assign seats</Button><Button disabled={!chosen.length} onClick={() => release(chosen, d)}>Release seats</Button><Button onClick={() => setRoles(true)}>Seat types by role</Button></Space>
      <DataTable<Seat> rowKey="user_id" opens={{ to: (s) => `/workforce/staff/${s.user_id}` }} pagination={{ pageSize: 50, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} dataSource={rows} rowSelection={{ selectedRowKeys: chosen, onChange: (k) => setChosen(k as string[]), getCheckboxProps: (s) => ({ disabled: s.status !== 'active', name: s.name }) }} columns={[
        { title: 'Staff', render: (_, s) => <><strong>{s.name}</strong><div><Typography.Text type="secondary">{s.email}</Typography.Text></div></> }, { title: 'Role', dataIndex: 'role' }, { title: 'Seat', render: (_, s) => (s.type ? d.types.find((t) => t.key === s.type)?.name : <Tag color="gold">No seat</Tag>) }, { title: 'Status', render: (_, s) => <Tag color={s.status === 'active' ? 'green' : undefined}>{ACCESS[s.status] ?? s.status}</Tag> }, { title: 'Last sign-in', render: (_, s) => formatDateTime(s.last_sign_in) }, { title: 'Placement ends', render: (_, s) => formatDate(s.ends_on) },
      ]} />
      <Modal open={assign !== null} title={assign?.length === 1 ? 'Assign seat' : `Assign ${assign?.length ?? 0} seats`} okText="Assign" confirmLoading={busy} onOk={() => void run('assign_seats', { user_ids: assign, type }, 'Seats assigned')} onCancel={() => setAssign(null)} width={400}><Select className="ss-full" allowClear aria-label="Seat type" placeholder="Type of the role" value={type} onChange={(v) => setType(v ?? null)} options={d.types.map((t) => ({ value: t.key, label: t.name }))} /></Modal>
      <Modal open={roles} title="Seat types by role" footer={<Button onClick={() => setRoles(false)}>Close</Button>} onCancel={() => setRoles(false)}><DataTable rowKey="id" size="small" pagination={false} opens={null} dataSource={d.roles} columns={[{ title: 'Role', render: (_, r) => <strong>{r.name}</strong> }, { title: 'Seat type', width: 220, render: (_, r) => <Select className="ss-full" aria-label={`Seat type, ${r.name}`} value={r.type} loading={busy} onChange={(v) => void run('set_role_seat_type', { role_id: r.id, type: v }, 'Seat type saved')} options={d.types.map((t) => ({ value: t.key, label: t.name }))} /> }]} /></Modal>
    </>; }}</Loadable>
  );
}
