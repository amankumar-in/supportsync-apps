// Small questions the stored checks answer: was the member covered on a day, how do two checks differ, how many messages were sent.
import { useQuery } from '@tanstack/react-query';
import { Button, Drawer, Select, Skeleton } from 'antd';
import { useState } from 'react';
import { formatDate, formatDateTime, formatMoney, formatNumber } from '../../lib/format';
import { DataTable } from '../../platform/DataTable';
import { DateInput } from '../../platform/FieldInput';
import { searchBox } from '../../ui/Choose';
import { Nothing, Status } from '../../ui/Page';
import { act } from '../cards/data';
import { useMemberHistory } from './data';
import { useSaveRows } from '../../platform/save-rows';
import { errorText, methodLabel, statusShort } from './shared';
import type { Check } from './types';

interface Answer { payer: string; check_id: string; number: string; covered: boolean; checked_on: string; from: string | null; to: string | null }
export function CoveredOn({ memberId, onOpen }: { memberId: string; onOpen: (id: string) => void }) {
  const [on, setOn] = useState<string | null>(null); const q = useQuery({ queryKey: ['eligibility', 'covered-on', memberId, on], enabled: Boolean(on), queryFn: () => act<{ answers: Answer[] }>('was_member_covered_on', { member_id: memberId, on }) });
  return (
    <>
      <DateInput value={on ?? undefined} onChange={(v: string | null) => setOn(v)} aria-label="Day" />
      {on && q.isLoading && <Skeleton active paragraph={{ rows: 1 }} title={false} />}{on && q.error && <p className="elig-none">{errorText(q.error, 'This could not be loaded.')}</p>}
      {on && q.data && (q.data.answers.length ? <ul className="elig-checks l-list">{q.data.answers.map((a) => <li key={a.check_id}><button type="button" onClick={() => onOpen(a.check_id)}><span><Status tone={a.covered ? 'good' : 'bad'}>{a.covered ? 'Covered' : 'Not covered'}</Status><b>{a.payer}</b></span><small>{`${a.number}, checked ${formatDate(a.checked_on)}`}</small></button></li>)}</ul> : <p className="elig-none">No eligibility check for this date</p>)}
    </>
  );
}

const money = (v: unknown) => (v === null || v === undefined || v === '' ? '' : formatMoney(Number(v)));
const LINES: Array<[string, (c: Check) => string]> = [
  ['Result', (c) => statusShort(c.status)], ['Date of service', (c) => formatDate(c.service_date)], ['Payer', (c) => c.payer_name ?? c._labels?.payer_id ?? ''], ['Plan', (c) => c.plan_name ?? ''], ['Managed care plan', (c) => c.managed_care_plan ?? ''], ['Coverage start', (c) => formatDate(c.coverage_start)], ['Coverage end', (c) => formatDate(c.coverage_end)], ['Aid code', (c) => c.aid_code ?? ''], ['County code', (c) => c.county_code ?? ''],
  ['Share of cost', (c) => money(c.share_of_cost)], ['Primary care provider', (c) => c.pcp ?? ''], ['Other health coverage', (c) => c.other_coverage ?? ''], ['Medicare', (c) => (c.medicare === null ? '' : c.medicare ? 'Yes' : 'No')], ['Method', (c) => methodLabel(c.method)],
];
export function CompareChecks({ check }: { check: Check }) {
  const others = (useMemberHistory(check.member_id).data?.checks ?? []).filter((c) => c.id !== check.id); const [id, setId] = useState<string | null>(null); const other = others.find((c) => c.id === (id ?? check.previous_check_id)) ?? null; if (!others.length) return <p className="elig-none">No other checks</p>;
  return (
    <>
      <Select className="ss-full ss-gap-bottom" aria-label="Compare with" placeholder="Choose a check" showSearch={searchBox(others.length)} value={other?.id} onChange={setId} options={others.map((c) => ({ value: c.id, label: `${c.number}, ${formatDateTime(c.run_at)}, ${statusShort(c.status)}` }))} />
      {other && <DataTable opens={null} size="middle" pagination={false} rowKey="label" dataSource={LINES.map(([label, read]) => ({ label, a: read(other), b: read(check) })).filter((x) => x.a || x.b)} columns={[{ title: 'Detail', render: (_, x) => <strong>{x.label}</strong> }, { title: String(other.number), render: (_, x) => x.a || 'Not given' }, { title: `${check.number}, this check`, render: (_, x) => <>{x.b || 'Not given'}{x.a !== x.b && <> <Status tone="warn">Different</Status></>}</> }]} />}
    </>
  );
}

export function MessagesSent({ open, onClose }: { open: boolean; onClose: () => void }) {
  const save = useSaveRows(); const q = useQuery({ queryKey: ['eligibility', 'messages'], enabled: open, queryFn: () => act<{ rows: Array<{ month: string; payer: string; method: string; checks: number; messages: number }> }>('count_eligibility_messages', { months: 12 }) }); const rows = q.data?.rows ?? []; const month = (m: string) => formatDate(`${m}-01`).replace(/ 1,/, '');
  return (
    <Drawer title="Messages sent to payers" open={open} onClose={onClose} size={640} destroyOnHidden footer={<div className="ss-drawer-footer"><Button onClick={onClose}>Close</Button>{save && <Button type="primary" disabled={!rows.length} onClick={() => save('eligibility-messages.csv', ['Month', 'Payer', 'Connection', 'Checks', 'Messages'], rows.map((r) => [r.month, r.payer, methodLabel(r.method), r.checks, r.messages]))}>Export</Button>}</div>}>
      {q.error ? <Nothing title="Messages could not be counted">{errorText(q.error, '')}</Nothing> : <DataTable opens={null} size="middle" pagination={false} loading={q.isLoading} rowKey={(r) => `${r.month}${r.payer}${r.method}`} dataSource={rows} locale={{ emptyText: <Nothing title="No messages in the last 12 months" /> }} columns={[{ title: 'Month', render: (_, r) => <strong>{month(r.month)}</strong> }, { title: 'Payer', dataIndex: 'payer' }, { title: 'Connection', render: (_, r) => methodLabel(r.method) }, { title: 'Checks', align: 'right', render: (_, r) => formatNumber(r.checks) }, { title: 'Messages', align: 'right', render: (_, r) => formatNumber(r.messages) }]} />}
    </Drawer>
  );
}
