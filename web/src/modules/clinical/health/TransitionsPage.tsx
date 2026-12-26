// Transitions of care and pregnancy support: hospital stays, releases from custody, housing and plan changes, with the
// deadlines after each. A work queue: the counts sit on the filter, not in a row of tiles. Each row opens its own page.
import { PlusOutlined, SettingOutlined } from '@ant-design/icons';
import { Button, Segmented, Select, Tabs, Tag } from 'antd';
import { Narrow } from '../../../platform/Views';
import type { ColumnsType } from 'antd/es/table';
import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { formatDate } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import type { RecordRow } from '../../../lib/types';
import { DataTable } from '../../../platform/DataTable';
import { RecordForm } from '../../../platform/RecordForm';
import { useClinical, useRefreshClinical } from '../api';
import { Blank, Loadable, MemberLink, PageHead, PickTag } from '../shared';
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
const cell = (clocks: Clock[], key: string) => { const c = clocks.find((x) => x.key === key); return !c || (c.state === 'waiting' && !c.due) ? <span className="ss-empty">—</span> : <span className="cls-due">{formatDate(c.done ?? c.due)} <ClockTag clock={c} /></span>; };

function Transitions({ adding, onAdded }: { adding: boolean; onAdded: () => void }) {
  const refresh = useRefreshClinical(); const navigate = useNavigate(); const [mine, setMine] = useState(false); const [days, setDays] = useState(30); const [filter, setFilter] = useState<Filter>('open');
  const query = useClinical<Worklist>(['transitions', mine, days], `/transitions/worklist?days=${days}${mine ? '&mine=1' : ''}`, { keep: true });
  const columns: ColumnsType<EventRow> = [
    { title: 'Member', key: 'member', fixed: 'left', render: (_, e) => <MemberLink id={e.member_id} name={[e.last_name, e.first_name].filter(Boolean).join(', ')} /> },
    { title: 'Type', dataIndex: 'type', render: (v: string, e) => <span><PickTag list="transition_type" value={v} />{e.readmission ? <Tag color="volcano" variant="outlined">Readmission</Tag> : null}</span> },
    { title: 'Facility', dataIndex: 'facility', render: (v: string | null) => v || <span className="ss-empty">—</span> },
    { title: 'Risk', dataIndex: 'care_path', render: (v: string | null, e) => (e.qualifies ? <PickTag list="care_path" value={v ?? 'review'} /> : <span className="ss-empty">—</span>) },
    { title: 'Admitted', dataIndex: 'admit_date', sorter: (a, b) => String(a.admit_date ?? '').localeCompare(String(b.admit_date ?? '')), render: (v: string | null) => formatDate(v) || <span className="ss-empty">—</span> },
    { title: 'Discharged', dataIndex: 'discharge_date', render: (v: string | null, e) => formatDate(v) || <span className="ss-empty">{STAYS.includes(e.type) ? 'Still admitted' : '—'}</span> },
    ...(filter === 'closed' ? [{ title: 'Closed', dataIndex: 'closed_on', render: (v: string | null) => formatDate(v) }] : [
      { title: 'Live contact', key: 'contact', sorter: (a: EventRow, b: EventRow) => String(a.clocks[0]?.due ?? '9').localeCompare(String(b.clocks[0]?.due ?? '9')), render: (_: unknown, e: EventRow) => cell(e.clocks, 'contact') },
      { title: 'Provider visit', key: 'visit', render: (_: unknown, e: EventRow) => cell(e.clocks, 'visit') },
    ]),
    { title: 'Lead', dataIndex: 'owner_name', render: (v: string | null) => v ?? <Tag color="gold" variant="outlined">Unassigned</Tag> },
  ];
  return <>
    <p className="l-quiet">No admission, discharge or transfer feed is connected. Staff add each transition.</p>
    <div className="cl-toolbar">
      <Narrow label="Whose" value={mine ? 'mine' : 'all'} onChange={(v) => setMine(v === 'mine')} options={[{ value: 'all', label: 'Everyone’s transitions' }, { value: 'mine', label: 'My transitions' }]} />
      {filter === 'closed' && <Select aria-label="Closed in" className="cls-filter-wide" value={days} onChange={setDays} options={[{ value: 30, label: 'Closed in the last 30 days' }, { value: 90, label: 'Closed in the last 90 days' }, { value: 365, label: 'Closed in the last year' }]} />}
    </div>
    <Loadable query={query}>{(data) => {
      const rows = data.events.filter(TEST[filter]); const n = (value: number) => (value ? ` (${value})` : '');
      return <>
        <Segmented<Filter> aria-label="Status" className="ss-gap-bottom" value={filter} onChange={setFilter} options={[
          { value: 'open', label: `Open${n(data.counts.open)}` }, { value: 'overdue', label: `Overdue${n(data.counts.overdue)}` }, { value: 'to_screen', label: `To screen${n(data.counts.toScreen)}` }, { value: 'not_acknowledged', label: `Unacknowledged${n(data.counts.notAcknowledged)}` },
          { value: 'admitted', label: `Still admitted${n(data.counts.stillAdmitted)}` }, { value: 'closed', label: 'Closed' }]} />
        <div className="cl-table"><DataTable<EventRow> opens={{ to: (e) => `/clinical/hospital-follow-ups/${e.id}` }} rowKey="id" size="middle" columns={columns} dataSource={rows} scroll={{ x: 'max-content' }} showSorterTooltip={false}
          pagination={rows.length > 25 ? { pageSize: 25, showSizeChanger: false } : false} locale={{ emptyText: <Blank>No transitions</Blank> }} /></div>
      </>;
    }}</Loadable>
    <RecordForm object="transition_event" open={adding} onClose={onAdded} onSaved={(r) => { refresh(); void navigate(`/clinical/hospital-follow-ups/${r.id}`); }} title="Add transition" />
  </>;
}

type PregnancyRow = RecordRow & { clocks: Clock[] };
function Pregnancies({ adding, onAdded }: { adding: boolean; onAdded: () => void }) {
  const refresh = useRefreshClinical(); const navigate = useNavigate(); const { personName } = useMeta(); const [closed, setClosed] = useState(false); const query = useClinical<{ rows: PregnancyRow[] }>(['pregnancies'], '/pregnancies/worklist');
  return <>
    <Segmented aria-label="Status" className="ss-gap-bottom" value={closed ? 'closed' : 'open'} onChange={(v) => setClosed(v === 'closed')} options={[{ value: 'open', label: 'Open' }, { value: 'closed', label: 'Closed' }]} />
    <Loadable query={query}>{(data) => <DataTable<PregnancyRow> rowKey="id" size="middle" opens={{ to: (r) => `/clinical/pregnancies/${r.id}` }} dataSource={data.rows.filter((r) => (r.status === 'closed') === closed)} scroll={{ x: 'max-content' }} pagination={{ pageSize: 25, hideOnSinglePage: true }} locale={{ emptyText: <Blank>No pregnancies</Blank> }} columns={[
      { title: 'Member', key: 'm', fixed: 'left', render: (_, r) => <MemberLink id={String(r.member_id)} name={(r._labels as Record<string, string> | undefined)?.member_id} /> }, { title: 'Number', dataIndex: 'number' }, { title: 'Intensity', render: (_, r) => <PickTag list="care_path" value={r.care_path ?? 'review'} /> }, { title: 'Due date', render: (_, r) => formatDate(r.due_date) || <span className="ss-empty">—</span> },
      { title: 'Support start', render: (_, r) => cell(r.clocks, 'start') }, { title: 'Live contact', render: (_, r) => cell(r.clocks, 'contact') }, { title: 'Support until', render: (_, r) => cell(r.clocks, 'support') }, { title: 'Lead', render: (_, r) => (r.owner_user_id ? personName(String(r.owner_user_id)) : <Tag color="gold">Unassigned</Tag>) },
    ]} />}</Loadable>
    <RecordForm object="pregnancy" open={adding} onClose={onAdded} onSaved={(r) => { refresh(); void navigate(`/clinical/pregnancies/${r.id}`); }} title="Add pregnancy" />
  </>;
}

export function TransitionsPage() {
  const { can } = useMeta(); const [params, setParams] = useSearchParams(); const [adding, setAdding] = useState(false); const [settings, setSettings] = useState(false);
  const pregnancies = params.get('tab') === 'pregnancies' && can('pregnancy.view'); const object = pregnancies ? 'pregnancy' : 'transition_event';
  return (
    <div className="ss-page">
      <PageHead title="Transitions of care" extra={<span className="l-mid l-flex l-wrap l-g8">{can('setup.customize') && <Button icon={<SettingOutlined />} onClick={() => setSettings(true)}>Settings</Button>}{can(`${object}.create`) && <Button type="primary" icon={<PlusOutlined />} onClick={() => setAdding(true)}>{pregnancies ? 'Add pregnancy' : 'Add transition'}</Button>}</span>} />
      <Tabs activeKey={pregnancies ? 'pregnancies' : 'transitions'} onChange={(k) => { setAdding(false); setParams(k === 'pregnancies' ? { tab: k } : {}, { replace: true }); }} destroyOnHidden items={[
        { key: 'transitions', label: 'Transitions', children: <Transitions adding={adding && !pregnancies} onAdded={() => setAdding(false)} /> },
        ...(can('pregnancy.view') ? [{ key: 'pregnancies', label: 'Pregnancies', children: <Pregnancies adding={adding && pregnancies} onAdded={() => setAdding(false)} /> }] : []),
      ]} />
      <TransitionSettings open={settings} onClose={() => setSettings(false)} />
    </div>
  );
}
