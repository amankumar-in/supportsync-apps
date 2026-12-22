// The approver's screen for a pay period: who is working now, corrections to decide, and every card with its hours. Follows BambooHR's
// timesheet approvals: select the ones that are ready and approve them together, or open one to see its days.
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Tag, Typography } from 'antd';
import { useState } from 'react';
import { api } from '../../lib/api';
import { formatClock, formatDate } from '../../lib/format';
import { DataTable } from '../../platform/DataTable';
import { Loading, useActions, usePick } from '../workforce/people/helpers';
import { PeriodNav, StateTag } from './shared';
import { DecideCorrection } from './TimeCard';
import { hm, type CardSummary, type Correction, type TeamView } from './types';

export function Team({ period, onPeriod, onOpen }: { period: string | null; onPeriod: (day: string) => void; onOpen: (userId: string, period: string) => void }) {
  const q = useQuery({ queryKey: ['time', 'team', period], queryFn: () => api<TeamView>(`/api/time/team${period ? `?period=${period}` : ''}`), refetchInterval: 60_000 }); const act = useActions(); const pick = usePick(); const [chosen, setChosen] = useState<string[]>([]); const [busy, setBusy] = useState(false); const [failed, setFailed] = useState<Array<{ user_id: string; message: string }>>([]);
  const approve = async (v: TeamView) => {
    setBusy(true); setFailed([]);
    try { const r = await api<{ approved: number; failed: Array<{ user_id: string; message: string }> }>('/api/time/card/approve', { json: { period: v.period.start, user_ids: chosen } }); setChosen([]); setFailed(r.failed); if (r.approved) void act.message.success(r.approved === 1 ? '1 time card approved' : `${r.approved} time cards approved`); } catch (e) { act.fail(e); } finally { setBusy(false); }
  };
  const ready = (c: CardSummary & { own: boolean }) => !c.own && c.status === 'submitted' && !c.undecided && !c.missing && !c.requests;
  return (
    <Loading query={q}>{(v) => (
      <div className="tm-stack">
        <div className="cp-bar"><PeriodNav period={v.period} previous={v.previous} next={v.next} today={v.today} onChange={(d) => { setChosen([]); setFailed([]); onPeriod(d); }} /><Button type="primary" disabled={!chosen.length} loading={busy} onClick={() => void approve(v)}>{chosen.length ? `Approve ${chosen.length}` : 'Approve'}</Button></div>
        {failed.map((f) => <Alert key={f.user_id} type="error" showIcon title={`${v.cards.find((c) => c.user_id === f.user_id)?.name ?? 'Time card'}: ${f.message}`} />)}
        {v.working.length > 0 && <div className="tm-working"><Typography.Text type="secondary">Clocked in now</Typography.Text>{v.working.map((w) => <Tag key={w.id} variant="filled" color={w.missing_out ? 'red' : w.kind === 'meal' ? undefined : 'blue'}>{w.name} · {w.missing_out ? `missing clock-out since ${formatDate(w.start_at)}` : w.kind === 'meal' ? 'meal period' : `since ${formatClock(w.shift_start)}`}{w.place && !w.missing_out ? ` · ${pick('time_place', w.place)}` : ''}</Tag>)}</div>}
        {v.requests.length > 0 && <section><Typography.Title level={5}>Corrections to decide</Typography.Title>
          <DataTable<Correction> rowKey="id" size="middle" pagination={false} dataSource={v.requests} opens={{ run: (r) => onOpen(r.user_id, r.day) }} scroll={{ x: 'max-content' }} columns={[
            { title: 'Staff member', key: 'n', render: (_, r) => <strong>{r.name}</strong> }, { title: 'Date', key: 'd', render: (_, r) => formatDate(r.day) },
            { title: 'Correction', key: 'c', render: (_, r) => (r.action === 'void' ? `Void ${formatClock(r.old_start)} – ${formatClock(r.old_end)}` : `${r.action === 'change' ? `${formatClock(r.old_start)} – ${formatClock(r.old_end)} to ` : 'Add '}${formatClock(r.start_at ?? r.old_start)} – ${formatClock(r.end_at ?? r.old_end)}${r.kind === 'meal' ? ' (meal period)' : ''}`) },
            { title: 'Reason', dataIndex: 'reason' }, { title: '', key: 'a', align: 'right', render: (_, r) => <span className="tm-actions"><DecideCorrection id={r.id} /></span> },
          ]} /></section>}
        <DataTable<CardSummary & { own: boolean }> rowKey="user_id" size="middle" pagination={v.cards.length > 50 ? { pageSize: 50, showSizeChanger: false } : false} dataSource={v.cards} opens={{ run: (c) => onOpen(c.user_id, v.period.start) }} scroll={{ x: 'max-content' }} locale={{ emptyText: 'No time cards' }}
          rowSelection={{ selectedRowKeys: chosen, onChange: (keys) => setChosen(keys as string[]), getCheckboxProps: (c) => ({ disabled: !ready(c), 'aria-label': `Select ${c.name}` }) }}
          columns={[
            { title: 'Staff member', key: 'n', sorter: (a, b) => a.name.localeCompare(b.name), render: (_, c) => <strong>{c.name}</strong> }, { title: 'Status', key: 's', sorter: (a, b) => a.status.localeCompare(b.status), render: (_, c) => <StateTag list="time_card_status" value={c.status} /> },
            { title: 'Worked', key: 'w', align: 'right', sorter: (a, b) => a.totals.worked - b.totals.worked, render: (_, c) => hm(c.totals.worked) }, { title: 'Overtime', key: 'o', align: 'right', sorter: (a, b) => a.totals.overtime - b.totals.overtime, render: (_, c) => (c.totals.overtime ? hm(c.totals.overtime) : '') }, { title: 'Double time', key: 'x', align: 'right', responsive: ['lg'], render: (_, c) => (c.totals.double ? hm(c.totals.double) : '') }, { title: 'Time off', key: 'f', align: 'right', responsive: ['lg'], render: (_, c) => (c.totals.off ? hm(c.totals.off) : '') },
            { title: 'To resolve', key: 'r', render: (_, c) => <span className="tm-tags">{c.missing > 0 && <Tag color="red" variant="filled">Missing clock-out</Tag>}{c.requests > 0 && <Tag color="gold" variant="filled">{c.requests === 1 ? '1 correction' : `${c.requests} corrections`}</Tag>}{c.undecided > 0 && <Tag color="orange" variant="filled">{c.undecided === 1 ? '1 meal period' : `${c.undecided} meal periods`}</Tag>}{c.reopened && c.status !== 'approved' && <Tag variant="filled">Changed after payroll</Tag>}</span> },
          ]} />
      </div>
    )}</Loading>
  );
}
