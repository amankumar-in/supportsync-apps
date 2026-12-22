// On the member record: the medication record for a month, and the member's orders and results.
import { LeftOutlined, PlusOutlined, PrinterOutlined, RightOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { App, Button, Dropdown, Empty, Skeleton, Space, Typography } from 'antd';
import dayjs from 'dayjs';
import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { api, ApiError, download } from '../../lib/api';
import { agencyToday, formatClock, formatDate, initials } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import type { RecordRow } from '../../lib/types';
import { DoseDetail } from './DoseDetail';
import { DoseDialog, type DoseTarget } from './DoseDialogs';
import { MedOrderDrawer } from './MedOrderDrawer';
import { OrderDrawer } from './OrderDrawer';
import { OrderTable } from './OrdersPage';
import { nameOf, TAKEN, type Dose } from './types';

interface Cell { day: string; at: string; state: 'recorded' | 'held' | 'later' | 'due' | 'overdue'; dose: Dose | null }
interface Month { month: string; from: string; to: string; lines: Array<{ order: RecordRow; cells: Cell[] }>; corrected: number; can: { give: boolean; manage: boolean; order: boolean } }
/** Opens the month at today, which otherwise sits out of sight on the right. */
const toToday = (el: HTMLElement | null) => { const box = el?.closest<HTMLElement>('.rx-grid-wrap'); if (el && box) box.scrollLeft = el.offsetLeft - box.clientWidth / 2 - 60; };
const CODES: Record<string, string> = { refused: 'R', held: 'H', away: 'A', unavailable: 'N', missed: 'M', other: 'O' };

export function MedRecordTab({ member }: { member: RecordRow }) {
  const { meta, can, option } = useMeta(); const { message } = App.useApp(); const navigate = useNavigate(); const [month, setMonth] = useState<string | null>(null); const [seen, setSeen] = useState<{ dose: Dose; order: RecordRow } | null>(null); const [paper, setPaper] = useState<DoseTarget | null>(null); const [adding, setAdding] = useState(false); const name = String(member._name ?? '');
  const q = useQuery({ queryKey: ['meds', 'record', member.id, month], queryFn: () => api<Month>(`/api/meds/record/${member.id}${month ? `?month=${month}` : ''}`), placeholderData: (old) => old }); const d = q.data; if (!d) return <Skeleton active />;
  const today = agencyToday(); const days = Array.from({ length: Number(d.to.slice(8)) }, (_, i) => `${d.month}-${String(i + 1).padStart(2, '0')}`); const move = (n: number) => setMonth(dayjs(d.from).add(n, 'month').format('YYYY-MM')); const print = (blank: boolean) => void download(`/api/meds/record/${member.id}/pdf?month=${d.month}&blank=${blank}`).catch((e: unknown) => message.error(e instanceof ApiError ? e.message : 'The download failed. Please try again.'));
  const act = (o: RecordRow, c: Cell) => { if (c.dose) setSeen({ dose: c.dose, order: o }); else if (o.method === 'family') setPaper({ order: o, due_at: c.at, member: name, mode: 'paper' }); else navigate(`/medications?day=${c.day}&member=${member.id}`); };
  const show = (c: Cell) => (!c.dose ? '' : TAKEN.includes(c.dose.outcome) ? initials(c.dose.given_by_name) : CODES[c.dose.outcome] ?? 'O'); const say = (o: RecordRow, c: Cell) => `${nameOf(o)}, ${formatDate(c.day)} ${formatClock(c.at)}: ${c.dose ? `${option('dose_outcome', c.dose.outcome)?.label}, ${c.dose.given_by_name}` : { held: 'On hold', later: 'Not due yet', due: 'Due now', overdue: 'Not recorded', recorded: '' }[c.state]}`;
  return (
    <>
      <div className="cp-bar"><Space.Compact><Button icon={<LeftOutlined />} aria-label="Previous month" onClick={() => move(-1)} /><Button className="rx-month">{dayjs(d.from).format('MMMM YYYY')}</Button><Button icon={<RightOutlined />} aria-label="Next month" onClick={() => move(1)} /></Space.Compact>
        <Space wrap><Dropdown trigger={['click']} menu={{ items: [{ key: 'full', label: 'Medication record', onClick: () => print(false) }, { key: 'blank', label: 'Blank log for a caregiver', onClick: () => print(true) }] }}><Button icon={<PrinterOutlined />}>Print</Button></Dropdown>{can('med_order.create') && <Button type="primary" icon={<PlusOutlined />} onClick={() => setAdding(true)}>New medication order</Button>}</Space></div>
      {!d.lines.length ? <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No medication orders in this month" /> : <>
        <div className="rx-grid-wrap" tabIndex={0} role="region" aria-label="Medication record"><table className="rx-mar"><thead><tr><th scope="col">Medication</th><th scope="col">Time</th>{days.map((x) => <th scope="col" key={x} ref={x === today ? toToday : undefined} className={x === today ? 'is-today' : undefined}>{Number(x.slice(8))}</th>)}</tr></thead><tbody>
          {d.lines.flatMap(({ order: o, cells }) => { const prn = o.schedule === 'prn'; const times = prn ? [''] : [...new Set(cells.map((c) => formatClock(c.at)))].sort((a, b) => dayjs(`2000-01-01 ${a}`, 'YYYY-MM-DD h:mm A').valueOf() - dayjs(`2000-01-01 ${b}`, 'YYYY-MM-DD h:mm A').valueOf()); return (times.length ? times : ['']).map((t, i) => <tr key={`${o.id}${t}`}>
            {i === 0 && <th scope="rowgroup" rowSpan={times.length || 1}><Link to={`/medications/orders/${o.id}`}>{nameOf(o)}</Link><Typography.Text type="secondary">{String(o.directions ?? '')}</Typography.Text></th>}<td className="rx-at">{prn ? 'As needed' : t}</td>
            {days.map((x) => { const here = cells.filter((c) => c.day === x && (prn || formatClock(c.at) === t)); return <td key={x}>{here.map((c) => (c.state === 'later' || (c.state === 'held' && !c.dose) ? <span key={c.at} className={`rx-cell is-${c.state}`} title={say(o, c)} /> : <button key={c.dose?.id ?? c.at} type="button" className={`rx-cell is-${c.dose && !TAKEN.includes(c.dose.outcome) ? 'not' : c.state}`} title={say(o, c)} aria-label={say(o, c)} onClick={() => act(o, c)}>{show(c)}</button>))}</td>; })}
          </tr>); })}
        </tbody></table></div>
        <p className="rx-legend">{Object.entries(CODES).map(([k, v]) => <span key={k}><strong>{v}</strong> {option('dose_outcome', k)?.label}</span>)}{d.corrected > 0 && <span>{d.corrected} entered in error, not shown</span>}</p>
      </>}
      {seen && <DoseDetail {...seen} canGive={d.can.give} canManage={d.can.manage} onClose={() => setSeen(null)} />}{paper && d.can.give && <DoseDialog target={paper} communityCare={(meta.agency.settings.meds as { community_care?: boolean } | undefined)?.community_care === true} canInject={can('meds.inject')} onClose={() => setPaper(null)} />}
      {adding && <MedOrderDrawer member={{ id: member.id, name }} onClose={() => setAdding(false)} onSaved={(r) => navigate(`/medications/orders/${r.id}`)} />}
    </>
  );
}

export function MemberOrdersTab({ member }: { member: RecordRow }) {
  const { can } = useMeta(); const navigate = useNavigate(); const [params] = useSearchParams(); const order = params.get('order'); const [adding, setAdding] = useState(Boolean(order)); const q = useQuery({ queryKey: ['orders', 'member', member.id], queryFn: async () => { const get = (tab: string) => api<{ rows: Array<RecordRow & { flag: string | null }> }>(`/api/orders?tab=${tab}&member_id=${member.id}`); return (await Promise.all(['sign', 'review', 'overdue', 'open', 'closed'].map(get))).flatMap((r) => r.rows); } });
  const rule = useQuery({ queryKey: ['record', 'med_monitoring', order], queryFn: () => api<{ record: RecordRow }>(`/api/o/med_monitoring/${order}`), enabled: Boolean(order) }); const waiting = Boolean(order) && rule.isLoading; const m = rule.data?.record;
  return (
    <>
      <div className="cp-bar"><span />{can('clinical_order.create') && <Button type="primary" icon={<PlusOutlined />} onClick={() => setAdding(true)}>New order</Button>}</div>
      <OrderTable rows={q.data ?? []} loading={q.isLoading} member />
      {adding && !waiting && can('clinical_order.create') && <OrderDrawer member={{ id: member.id, name: String(member._name ?? '') }} start={m ? { type: 'lab', names: [String(m.what)], reason: `Monitoring: ${String(m.name)}`, monitoring_id: m.id } : undefined} onClose={() => setAdding(false)} onSaved={(r) => navigate(`/orders/${r.id}`)} />}
    </>
  );
}
