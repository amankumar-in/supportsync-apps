// Transitions of care and pregnancy support: hospital stays, releases from custody, housing and plan changes, with the
// deadlines after each. A work queue: the counts sit on the states, not in a row of tiles. Each row opens its own page.
// Layout after Stripe's invoices (https://mobbin.com/screens/90ed1ed3-2dff-43c5-90fd-4df445f5a64b): views as the title, states, one sheet with the list.
import { Button } from 'antd';
import { PartsFrame } from '../../../platform/PartsFrame';
import { Narrow, States, type ViewDef } from '../../../platform/Views';
import { MoreActions, Nothing, Status } from '../../../ui/Page';
import { useSize } from '../../../ui/size';
import type { ColumnsType } from 'antd/es/table';
import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { formatDate } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import type { RecordRow } from '../../../lib/types';
import { DataTable } from '../../../platform/DataTable';
import { RecordForm } from '../../../platform/RecordForm';
import { useClinical, useRefreshClinical } from '../api';
import { Loadable, usePickLabel } from '../shared';
import { ClockTag, type Clock } from './clocks';
import { TransitionSettings } from './TransitionSettings';

interface EventRow {
  id: string; number: string; type: string; facility: string | null; status: string; care_path: string | null; screened_on: string | null; admit_date: string | null; discharge_date: string | null; acknowledged_at: string | null; closed_on: string | null;
  readmission: boolean | null; owner_name: string | null; member_id: string; first_name: string | null; last_name: string | null; qualifies: boolean; clocks: Clock[];
}
interface Worklist { events: EventRow[]; counts: { open: number; stillAdmitted: number; toScreen: number; overdue: number; notAcknowledged: number } }
type Filter = 'open' | 'overdue' | 'to_screen' | 'not_acknowledged' | 'admitted' | 'closed';
const STAYS = ['ed_visit', 'hospital_admission', 'psychiatric_admission', 'snf', 'residential_treatment'];
const late = (e: EventRow) => e.clocks.some((c) => c.state === 'late' && c.key !== 'support');
const TEST: Record<Filter, (e: EventRow) => boolean> = {
  open: (e) => e.status !== 'closed', overdue: (e) => e.status !== 'closed' && late(e), to_screen: (e) => e.status !== 'closed' && e.qualifies && !e.screened_on,
  not_acknowledged: (e) => e.status !== 'closed' && !e.acknowledged_at, admitted: (e) => e.status !== 'closed' && STAYS.includes(e.type) && !e.discharge_date, closed: (e) => e.status === 'closed',
};
const EMPTY: Record<Filter, string> = { open: 'No open transitions', overdue: 'Nothing is overdue', to_screen: 'Nobody to screen', not_acknowledged: 'Every transition is acknowledged', admitted: 'Nobody is still admitted', closed: 'No closed transitions' };
/** The deadline that leads: what is late, else what is due first. */
const nextOf = (clocks: Clock[]) => clocks.filter((c) => c.key !== 'support' && c.due && !c.done && c.state !== 'moved').sort((a, b) => Number(b.state === 'late') - Number(a.state === 'late') || String(a.due).localeCompare(String(b.due)))[0];
/** What is late stands first, then what is due first; whoever has nothing open comes last. */
const urgent = <T extends { clocks: Clock[] }>(rows: T[]) => { const of = (r: T) => { const c = nextOf(r.clocks); return c ? `${c.state === 'late' ? 0 : 1}${c.due}` : '2'; }; return [...rows].sort((a, b) => of(a).localeCompare(of(b))); };
/** The next deadline in a table: what it is, with its day and how long there is. */
const nextCell = (clocks: Clock[]) => { const c = nextOf(clocks); return c ? <span className="cls-next"><b>{c.label}</b><span className="cls-due">{formatDate(c.due)} <ClockTag clock={c} /></span></span> : <span className="ss-empty">Nothing due</span>; };
/** A phone's row: who, how long there is, and for what. */
const onPhone = <T extends { clocks: Clock[] }>(member: ColumnsType<T>[number], what: (row: T) => string): ColumnsType<T> => [member, { title: 'Status', key: 'status', render: (_, r) => { const c = nextOf(r.clocks); return c ? <ClockTag clock={c} /> : null; } },
  { title: 'Next', key: 'next', render: (_, r) => { const c = nextOf(r.clocks); return [c && `${c.label} by ${formatDate(c.due)}`, what(r)].filter(Boolean).join(' · '); } }];
const cell = (clocks: Clock[], key: string) => { const c = clocks.find((x) => x.key === key); return !c || (c.state === 'waiting' && !c.due) ? <span className="ss-empty">—</span> : <span className="cls-due">{formatDate(c.done ?? c.due)} <ClockTag clock={c} /></span>; };

const RISK: Record<string, 'bad' | 'warn' | 'none'> = { high: 'bad', maternal_high: 'bad' };
const Risk = ({ value }: { value: string | null }) => { const label = usePickLabel(); return <Status tone={RISK[value ?? ''] ?? 'none'}>{label('care_path', value ?? 'review')}</Status>; };
const Unassigned = () => <Status tone="warn">Unassigned</Status>;

function Transitions({ filter, days, setDays, mine, setMine, query }: { filter: Filter; days: number; setDays: (n: number) => void; mine: boolean; setMine: (v: boolean) => void; query: ReturnType<typeof useClinical<Worklist>> }) {
  const label = usePickLabel(); const phone = useSize() === 'phone';
  const columns: ColumnsType<EventRow> = [
    { title: 'Member', key: 'member', fixed: 'left', render: (_, e) => <strong>{[e.last_name, e.first_name].filter(Boolean).join(', ')}</strong> },
    ...(filter === 'closed' ? [] : [{ title: 'Next', key: 'next', render: (_: unknown, e: EventRow) => nextCell(e.clocks) }]),
    { title: 'Type', dataIndex: 'type', render: (v: string, e) => <span>{label('transition_type', v)} {e.readmission ? <Status tone="warn">Readmission</Status> : null}</span> },
    { title: 'Facility', dataIndex: 'facility', render: (v: string | null) => v || <span className="ss-empty">—</span> },
    { title: 'Risk', dataIndex: 'care_path', render: (v: string | null, e) => (e.qualifies ? <Risk value={v} /> : <span className="ss-empty">—</span>) },
    { title: 'Discharged', dataIndex: 'discharge_date', render: (v: string | null, e) => formatDate(v) || <span className="ss-empty">{STAYS.includes(e.type) ? 'Still admitted' : '—'}</span> },
    { title: 'Lead', dataIndex: 'owner_name', render: (v: string | null) => v ?? <Unassigned /> },
    ...(filter === 'closed' ? [{ title: 'Closed', dataIndex: 'closed_on', render: (v: string | null) => formatDate(v) }] : [
      { title: 'Live contact', key: 'contact', sorter: (a: EventRow, b: EventRow) => String(a.clocks[0]?.due ?? '9').localeCompare(String(b.clocks[0]?.due ?? '9')), render: (_: unknown, e: EventRow) => cell(e.clocks, 'contact') },
      { title: 'Provider visit', key: 'visit', render: (_: unknown, e: EventRow) => cell(e.clocks, 'visit') },
    ]),
    { title: 'Admitted', dataIndex: 'admit_date', sorter: (a, b) => String(a.admit_date ?? '').localeCompare(String(b.admit_date ?? '')), render: (v: string | null) => formatDate(v) || <span className="ss-empty">—</span> },
  ];
  return <>
    <div className="ss-list-toolbar">
      <Narrow label="Whose" value={mine ? 'mine' : 'all'} onChange={(v) => setMine(v === 'mine')} options={[{ value: 'all', label: 'Everyone’s transitions' }, { value: 'mine', label: 'My transitions' }]} />
      {filter === 'closed' && <Narrow label="Closed in" value={String(days)} onChange={(v) => setDays(Number(v))} options={[{ value: '30', label: 'Last 30 days' }, { value: '90', label: 'Last 90 days' }, { value: '365', label: 'Last year' }]} />}
    </div>
    <Loadable query={query}>{(data) => { const rows = filter === 'closed' ? data.events.filter(TEST.closed) : urgent(data.events.filter(TEST[filter])); return (
      <DataTable<EventRow> opens={{ to: (e) => `/clinical/hospital-follow-ups/${e.id}` }} rowKey="id" size="middle" columns={phone ? onPhone(columns[0]!, (e) => label('transition_type', e.type)) : columns} dataSource={rows} cards={['Status', 'Next']} scroll={{ x: 'max-content' }} showSorterTooltip={false}
        pagination={rows.length > 25 ? { pageSize: 25, showSizeChanger: false } : false} locale={{ emptyText: <Nothing sign="check" title={EMPTY[filter]} /> }} />
    ); }}</Loadable>
    <p className="l-quiet l-small ss-gap-top">No admission, discharge or transfer feed is connected. Staff add each transition.</p>
  </>;
}

type PregnancyRow = RecordRow & { clocks: Clock[] };
function Pregnancies({ closed, query }: { closed: boolean; query: ReturnType<typeof useClinical<{ rows: PregnancyRow[] }>> }) {
  const { personName } = useMeta(); const phone = useSize() === 'phone'; const label = usePickLabel();
  const columns: ColumnsType<PregnancyRow> = [
    { title: 'Member', key: 'm', fixed: 'left', render: (_, r) => <strong>{(r._listed as Record<string, string> | undefined)?.member_id ?? (r._labels as Record<string, string> | undefined)?.member_id}</strong> }, { title: 'Intensity', render: (_, r) => <Risk value={(r.care_path as string | null) ?? null} /> }, { title: 'Due date', render: (_, r) => formatDate(r.due_date) || <span className="ss-empty">—</span> },
    { title: 'Support start', render: (_, r) => cell(r.clocks, 'start') }, { title: 'Live contact', render: (_, r) => cell(r.clocks, 'contact') }, { title: 'Support until', render: (_, r) => cell(r.clocks, 'support') }, { title: 'Lead', render: (_, r) => (r.owner_user_id ? personName(String(r.owner_user_id)) : <Unassigned />) }, { title: 'Number', dataIndex: 'number' },
  ];
  return <Loadable query={query}>{(data) => <DataTable<PregnancyRow> rowKey="id" size="middle" opens={{ to: (r) => `/clinical/pregnancies/${r.id}` }} dataSource={urgent(data.rows.filter((r) => (r.status === 'closed') === closed))} columns={phone ? onPhone(columns[0]!, (r) => (r.due_date ? `Due ${formatDate(r.due_date)}` : label('care_path', r.care_path ?? 'review'))) : columns} cards={['Status', 'Next']}
    scroll={{ x: 'max-content' }} pagination={{ pageSize: 25, hideOnSinglePage: true }} locale={{ emptyText: <Nothing sign="check" title={closed ? 'No closed pregnancies' : 'No open pregnancies'} /> }} />}</Loadable>;
}

const VIEWS: Array<ViewDef<'transitions' | 'pregnancies'>> = [{ key: 'transitions', label: 'Transitions of care' }, { key: 'pregnancies', label: 'Pregnancies', may: 'pregnancy.view' }];
export function TransitionsPage() {
  const { can } = useMeta(); const [params] = useSearchParams(); const refresh = useRefreshClinical(); const navigate = useNavigate(); const [adding, setAdding] = useState(false); const [settings, setSettings] = useState(false);
  const [mine, setMine] = useState(false); const [days, setDays] = useState(30); const [filter, setFilter] = useState<Filter>('open'); const [closed, setClosed] = useState(false);
  const pregnancies = params.get('tab') === 'pregnancies' && can('pregnancy.view'); const object = pregnancies ? 'pregnancy' : 'transition_event';
  const query = useClinical<Worklist>(['transitions', mine, days], pregnancies ? null : `/transitions/worklist?days=${days}${mine ? '&mine=1' : ''}`, { keep: true }); const n = query.data?.counts;
  const pregnant = useClinical<{ rows: PregnancyRow[] }>(['pregnancies'], pregnancies ? '/pregnancies/worklist' : null);
  const states: Array<{ value: Filter; label: string; count?: number; late?: boolean }> = [{ value: 'open', label: 'Open', count: n?.open }, { value: 'overdue', label: 'Overdue', count: n?.overdue, late: true }, { value: 'to_screen', label: 'To screen', count: n?.toScreen }, { value: 'not_acknowledged', label: 'Unacknowledged', count: n?.notAcknowledged }, { value: 'admitted', label: 'Still admitted', count: n?.stillAdmitted }, { value: 'closed', label: 'Closed' }];
  return (
    <PartsFrame title="Transitions of care" by="tab" views={VIEWS}
      actions={<><MoreActions items={can('setup.customize') ? [{ key: 'settings', label: 'Settings', onClick: () => setSettings(true) }] : []} />{can(`${object}.create`) && <Button type="primary" onClick={() => setAdding(true)}>{pregnancies ? 'Add pregnancy' : 'Add transition'}</Button>}</>}
      between={pregnancies ? <States value={closed ? 'closed' : 'open'} go={(v) => setClosed(v === 'closed')} options={[{ value: 'open', label: 'Open', count: pregnant.data?.rows.filter((r) => r.status !== 'closed').length }, { value: 'closed', label: 'Closed' }]} /> : <States value={filter} go={setFilter} options={states} />}>
      {pregnancies ? <Pregnancies closed={closed} query={pregnant} /> : <Transitions filter={filter} days={days} setDays={setDays} mine={mine} setMine={setMine} query={query} />}
      <RecordForm key={object} object={object} open={adding} onClose={() => setAdding(false)} onSaved={(r) => { refresh(); void navigate(`/clinical/${pregnancies ? 'pregnancies' : 'hospital-follow-ups'}/${r.id}`); }} title={pregnancies ? 'Add pregnancy' : 'Add transition'} />
      <TransitionSettings open={settings} onClose={() => setSettings(false)} />
    </PartsFrame>
  );
}
