// The doses staff gave a member, a month at a time: a line for each time of day, a cell for each day, and the paper forms. Precedent: the medication administration record of PointClickCare.
import { useQuery } from '@tanstack/react-query';
import { Button, Dropdown, Skeleton, Space } from 'antd';
import dayjs from 'dayjs';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { api } from '../../lib/api';
import { agencyToday, formatClock, formatDate, initials } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { useRecords } from '../../lib/records';
import type { RecordRow } from '../../lib/types';
import { Rows } from '../../ui/Cards';
import { Icon } from '../../ui/Icon';
import { Nothing, Panel } from '../../ui/Page';
import { Term } from '../help/PlaceHelp';
import { Quiet } from '../clinical/chart/kit';
import { DoseDetail } from './DoseDetail';
import { DoseDialog, type DoseTarget } from './DoseDialogs';
import { MedStatus, problem, useFile } from './parts';
import { nameOf, TAKEN, type Dose } from './types';

interface Cell { day: string; at: string; state: 'recorded' | 'held' | 'later' | 'due' | 'overdue'; dose: Dose | null }
interface Month { month: string; from: string; to: string; lines: Array<{ order: RecordRow; cells: Cell[] }>; corrected: number; can: { give: boolean; manage: boolean; order: boolean } }
/** Opens the month at today, which otherwise sits out of sight on the right. */
const toToday = (el: HTMLElement | null) => { const box = el?.closest<HTMLElement>('.md-grid-wrap'); if (el && box) box.scrollLeft = el.offsetLeft - box.clientWidth / 2 - 60; };
const CODES: Record<string, string> = { refused: 'R', held: 'H', away: 'A', unavailable: 'N', missed: 'M', other: 'O' };

export function DoseMonth({ member, onOrder }: { member: RecordRow; /** Opens a new medication order. */ onOrder?: () => void }) {
  const { meta, can, option } = useMeta(); const navigate = useNavigate(); const file = useFile(); const [month, setMonth] = useState<string | null>(null); const [seen, setSeen] = useState<{ dose: Dose; order: RecordRow } | null>(null); const [paper, setPaper] = useState<DoseTarget | null>(null); const name = String(member._name ?? '');
  const q = useQuery({ queryKey: ['meds', 'record', member.id, month], queryFn: () => api<Month>(`/api/meds/record/${member.id}${month ? `?month=${month}` : ''}`), placeholderData: (old) => old }); const d = q.data;
  // An order that waits for its signature or second check is not on the record yet, and must not look as if it did not exist.
  const waiting = useRecords('med_order', { filters: [{ field: 'member_id', op: 'eq', value: member.id }, { field: 'status', op: 'in', value: ['unsigned', 'unchecked'] }], pageSize: 50 }, can('med_order.view')).data?.records ?? [];
  const title = <Term of="mar">Doses given by staff</Term>;
  if (!d) return <Panel title={title}>{q.error ? <Nothing title="The medication record could not be loaded" action={<Button onClick={() => void q.refetch()}>Try again</Button>}>{problem(q.error, 'Check the connection and try again.')}</Nothing> : <Skeleton active />}</Panel>;
  const today = agencyToday(); const days = Array.from({ length: Number(d.to.slice(8)) }, (_, i) => `${d.month}-${String(i + 1).padStart(2, '0')}`); const move = (n: number) => setMonth(dayjs(d.from).add(n, 'month').format('YYYY-MM')); const print = (blank: boolean) => file(`/api/meds/record/${member.id}/pdf?month=${d.month}&blank=${blank}`);
  const act = (o: RecordRow, c: Cell) => { if (c.dose) setSeen({ dose: c.dose, order: o }); else if (o.method === 'family') setPaper({ order: o, due_at: c.at, member: name, mode: 'paper' }); else navigate(`/medications?day=${c.day}&member=${member.id}`); };
  const show = (c: Cell) => (!c.dose ? '' : TAKEN.includes(c.dose.outcome) ? initials(c.dose.given_by_name) : CODES[c.dose.outcome] ?? 'O'); const say = (o: RecordRow, c: Cell) => `${nameOf(o)}, ${formatDate(c.day)} ${formatClock(c.at)}: ${c.dose ? `${option('dose_outcome', c.dose.outcome)?.label}, ${c.dose.given_by_name}` : { held: 'On hold', later: 'Not due yet', due: 'Due now', overdue: 'Not recorded', recorded: '' }[c.state]}`;
  return (
    <>
      {waiting.length > 0 && <Panel title="Orders that are not active yet" count={waiting.length}><Rows label="Orders that are not active yet" items={waiting.map((o, i) => ({ key: o.id, icon: 'signature', next: i === 0, title: nameOf(o), note: String(o.directions ?? '') || undefined, end: <MedStatus list="med_order_status" value={o.status} />, to: `/medications/orders/${o.id}` }))} /></Panel>}
      <Panel title={title} extra={onOrder && <Quiet onClick={onOrder}>New medication order</Quiet>}>
        <div className="mhl-bar"><Space.Compact><Button icon={<Icon name="left" />} aria-label="Previous month" onClick={() => move(-1)} /><Button className="md-month">{dayjs(d.from).format('MMMM YYYY')}</Button><Button icon={<Icon name="right" />} aria-label="Next month" onClick={() => move(1)} /></Space.Compact>
          {can('feature.print') && <Dropdown trigger={['click']} menu={{ items: [{ key: 'full', label: 'Medication record', onClick: () => print(false) }, { key: 'blank', label: 'Blank log for a caregiver', onClick: () => print(true) }] }}><Button icon={<Icon name="print" />}>Print</Button></Dropdown>}</div>
        {!d.lines.length ? <p className="mhl-none">No doses to give in this month. A signed medication order puts them here.</p> : <>
          <div className="md-grid-wrap" tabIndex={0} role="region" aria-label="Medication record"><table className="md-mar"><thead><tr><th scope="col">Medication</th><th scope="col">Time</th>{days.map((x) => <th scope="col" key={x} ref={x === today ? toToday : undefined} className={x === today ? 'is-today' : undefined}>{Number(x.slice(8))}</th>)}</tr></thead><tbody>
            {d.lines.flatMap(({ order: o, cells }) => { const prn = o.schedule === 'prn'; const times = prn ? [''] : [...new Set(cells.map((c) => formatClock(c.at)))].sort((a, b) => dayjs(`2000-01-01 ${a}`, 'YYYY-MM-DD h:mm A').valueOf() - dayjs(`2000-01-01 ${b}`, 'YYYY-MM-DD h:mm A').valueOf()); return (times.length ? times : ['']).map((t, i) => <tr key={`${o.id}${t}`}>
              {i === 0 && <th scope="rowgroup" rowSpan={times.length || 1}><Link to={`/medications/orders/${o.id}`}>{nameOf(o)}</Link><small>{String(o.directions ?? '')}</small></th>}<td className="md-at">{prn ? 'As needed' : t}</td>
              {days.map((x) => { const here = cells.filter((c) => c.day === x && (prn || formatClock(c.at) === t)); return <td key={x}>{here.map((c) => (c.state === 'later' || (c.state === 'held' && !c.dose) ? <span key={c.at} className={`md-cell is-${c.state}`} title={say(o, c)} /> : <button key={c.dose?.id ?? c.at} type="button" className={`md-cell is-${c.dose && !TAKEN.includes(c.dose.outcome) ? 'not' : c.state}`} title={say(o, c)} aria-label={say(o, c)} onClick={() => act(o, c)}>{show(c)}</button>))}</td>; })}
            </tr>); })}
          </tbody></table></div>
          <p className="md-legend"><span><strong>AB</strong> Initials of who gave it</span>{Object.entries(CODES).map(([k, v]) => <span key={k}><strong>{v}</strong> {option('dose_outcome', k)?.label}</span>)}<span><i className="md-key is-overdue" /> Not recorded</span><span><i className="md-key is-due" /> Due now</span>{d.corrected > 0 && <span>{d.corrected} entered in error, not shown</span>}</p>
        </>}
      </Panel>
      {seen && <DoseDetail {...seen} canGive={d.can.give} canManage={d.can.manage} onClose={() => setSeen(null)} />}{paper && d.can.give && <DoseDialog target={paper} communityCare={(meta.agency.settings.meds as { community_care?: boolean } | undefined)?.community_care === true} canInject={can('meds.inject')} onClose={() => setPaper(null)} />}
    </>
  );
}
