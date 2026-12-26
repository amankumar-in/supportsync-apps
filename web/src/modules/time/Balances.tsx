// Time off balances: a line per type with the allowance, what was used, what is approved ahead and what is left. Follows BambooHR.
import { useQuery } from '@tanstack/react-query';
import { Button, Form, InputNumber, Modal, Select } from 'antd';
import { useState } from 'react';
import { api } from '../../lib/api';
import { agencyToday } from '../../lib/format';
import { DataTable } from '../../platform/DataTable';
import { PicklistInput } from '../../platform/FieldInput';
import { errorText, Loading, usePick } from '../workforce/people/helpers';
import { hours } from './types';
import '../../styles/time.css';
import '../../styles/compliance.css';
import { Notice } from '../../ui/Page';

interface Balance { type: string; allowed: number | null; used: number; scheduled: number; left: number | null }
interface View { year: number; can_edit: boolean; mine: Balance[]; team: Array<{ user_id: string; name: string; balances: Balance[] }> }
const useBalances = (year?: number) => useQuery({ queryKey: ['time', 'balances', year ?? 'now'], queryFn: () => api<View>(`/api/time/balances${year ? `?year=${year}` : ''}`) });

export function MyBalances() {
  const q = useBalances(); const pick = usePick();
  return (
    <Loading query={q} rows={2}>{(v) => (!v.mine.length ? null :
      <DataTable<Balance> opens={null} rowKey="type" size="middle" pagination={false} dataSource={v.mine} locale={{ emptyText: `No time off in ${v.year}` }} cards={[]} scroll={{ x: 'max-content' }}
        columns={[{ title: `Time off in ${v.year}`, key: 't', render: (_, b) => <strong>{pick('time_off_type', b.type)}</strong> }, { title: 'Allowance', key: 'a', align: 'right', render: (_, b) => (b.allowed === null ? '' : hours(b.allowed)) }, { title: 'Used', key: 'u', align: 'right', render: (_, b) => hours(b.used) }, { title: 'Scheduled', key: 's', align: 'right', render: (_, b) => hours(b.scheduled) }, { title: 'Available', key: 'l', align: 'right', render: (_, b) => (b.left === null ? '' : <strong>{hours(b.left)}</strong>) }]} />
    )}</Loading>
  );
}
type Row = { user_id: string; name: string } & Partial<Balance>;
export function TeamBalances() {
  const now = Number(agencyToday().slice(0, 4)); const [year, setYear] = useState(now); const q = useBalances(year); const pick = usePick(); const [chosen, setChosen] = useState<string[]>([]); const [edit, setEdit] = useState<{ ids: string[]; type?: string; hours?: number | null } | null>(null);
  return (
    <Loading query={q}>{(v) => (
      <div className="tm-stack l-flex l-col l-g16 l-min0">
        <div className="cp-bar"><Select aria-label="Year" value={year} onChange={setYear} options={[now - 1, now, now + 1].map((y) => ({ value: y, label: String(y) }))} />{v.can_edit && <Button type="primary" disabled={!chosen.length} onClick={() => setEdit({ ids: chosen })}>Set allowance</Button>}</div>
        <DataTable<{ user_id: string; name: string; balances: Balance[] }> rowKey="user_id" size="middle" dataSource={v.team} pagination={v.team.length > 50 ? { pageSize: 50, showSizeChanger: false } : false} locale={{ emptyText: 'No staff' }} opens={v.can_edit ? { run: (p) => setEdit({ ids: [p.user_id] }) } : null} rowSelection={v.can_edit ? { selectedRowKeys: chosen, onChange: (k) => setChosen(k as string[]), getCheckboxProps: (p) => ({ 'aria-label': `Select ${p.name}` }) } : undefined} cards={[]} scroll={{ x: 'max-content' }}
          columns={[{ title: 'Staff member', key: 'n', sorter: (a, b) => a.name.localeCompare(b.name), render: (_, p) => <strong>{p.name}</strong> }, ...([['Type', (b: Balance) => pick('time_off_type', b.type)], ['Allowance', (b: Balance) => (b.allowed === null ? '' : hours(b.allowed))], ['Used', (b: Balance) => hours(b.used)], ['Scheduled', (b: Balance) => hours(b.scheduled)], ['Available', (b: Balance) => (b.left === null ? '' : hours(b.left))]] as Array<[string, (b: Balance) => string]>).map(([title, show], i) => ({ title, key: title, align: (i ? 'right' : 'left') as 'right' | 'left', render: (_: unknown, p: { balances: Balance[] }) => <span className="tm-entries">{p.balances.map((b) => <span key={b.type}>{show(b)}</span>)}</span> }))]} />
        {edit && <Allowance ids={edit.ids} year={year} names={v.team} onClose={() => { setEdit(null); setChosen([]); }} />}
      </div>
    )}</Loading>
  );
}
function Allowance({ ids, year, names, onClose }: { ids: string[]; year: number; names: Array<Row & { balances: Balance[] }>; onClose: () => void }) {
  const [form] = Form.useForm(); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null); const one = ids.length === 1 ? names.find((n) => n.user_id === ids[0]) : undefined;
  return (
    <Modal open title={`Allowance for ${year}`} okText="Save" confirmLoading={busy} onCancel={onClose} onOk={() => form.submit()} destroyOnHidden>
      <p>{one?.name ?? `${ids.length} staff`}</p>
      <Form form={form} layout="vertical" onValuesChange={(c: { type?: string }) => { if (c.type && one) form.setFieldValue('hours', one.balances.find((b) => b.type === c.type)?.allowed ?? undefined); }} onFinish={(v: { type: string; hours?: number | null }) => { setBusy(true); setProblem(null); api('/api/time/balances', { method: 'PUT', json: { user_ids: ids, type: v.type, year, hours: v.hours ?? null } }).then(onClose, (e: unknown) => { setProblem(errorText(e)); setBusy(false); }); }}>
        <Notice of={[problem && { tone: 'bad', title: problem }]} />
        <Form.Item name="type" label="Type" rules={[{ required: true, message: 'Type is required.' }]}><PicklistInput picklist="time_off_type" /></Form.Item><Form.Item name="hours" label="Hours" extra="Leave empty for no allowance."><InputNumber min={0} max={8784} step={8} className="ss-full" /></Form.Item>
      </Form>
    </Modal>
  );
}
