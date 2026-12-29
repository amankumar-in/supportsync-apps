// Foster care: who is placed, who needs a home, the homes, what is due, payments and reports. Precedent: Binti's work lists; the
// one title with the views beside it and a state row over one sheet, after Zillow Rental Manager's Properties.
import { useQuery } from '@tanstack/react-query';
import { App, Button, Input, Tag } from 'antd';
import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { api } from '../../lib/api';
import { listRecords } from '../../lib/records';
import { agencyToday, formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DataTable } from '../../platform/DataTable';
import { PartsFrame } from '../../platform/PartsFrame';
import { Stopped } from '../../platform/Stopped';
import { States, useViews, type ViewDef } from '../../platform/Views';
import { Icon } from '../../ui/Icon';
import { useSize } from '../../ui/size';
import { NewButton } from '../../ui/ListBar';
import { Nothing, Status } from '../../ui/Page';
import { ObjectListPage } from '../../platform/ObjectListPage';
import { RecordForm } from '../../platform/RecordForm';
import { StepDialog } from '../compliance/StepDialog';
import { StatusTag } from './CaseFrame';
import { Reports } from './Reports';
import { PATHS } from './types';
import { count } from '../../lib/format';

interface Home { id: string; number: string; name: string; status: string; home_type: string; county: string | null; city: string | null; capacity: number | null; placed: number; planned: number; open_beds: number; needed: number; blocking: number; overdue: number; update_due: string | null; on_hold_until: string | null; worker: string | null }
interface Due { key: string; kind: string; what: string; about: string; due_on: string | null; overdue: boolean; worker: string | null; path: string }
type State = 'current' | 'beds' | 'applicant' | 'ended';

function Homes({ all, loading, show, add }: { all: Home[]; loading: boolean; show: State; add: (() => void) | null }) {
  const { option } = useMeta(); const [text, setText] = useState(''); const today = agencyToday();
  const applies = (h: Home) => ['applicant', 'submitted'].includes(h.status); const current = (h: Home) => ['applicant', 'submitted', 'approved', 'inactive'].includes(h.status);
  const states: Record<State, (h: Home) => boolean> = { current, beds: (h) => h.open_beds > 0 && !(h.on_hold_until && h.on_hold_until >= today), applicant: applies, ended: (h) => !current(h) };
  const none: Record<State, string> = { current: 'No homes yet', beds: 'No home has an open bed', applicant: 'No applicants', ended: 'No ended homes' };
  const rows = all.filter(states[show]).filter((h) => !text || [h.name, h.number, h.city].some((v) => v?.toLowerCase().includes(text.toLowerCase())));
  if (!loading && !all.length) return <Nothing sign="members" title={none.current} action={add && <Button type="primary" onClick={add}>New home</Button>}>A family that applies to care for children is added here, with what it still needs before approval.</Nothing>;
  return (
    <>
      <div className="ss-list-toolbar"><Input className="ss-list-search" prefix={<Icon name="search" />} allowClear placeholder="Search homes" aria-label="Search homes" value={text} onChange={(e) => setText(e.target.value)} /></div>
      {!loading && !rows.length ? <Nothing title={text ? 'No home matches' : none[show]} /> : <DataTable<Home> rowKey="id" loading={loading} dataSource={rows} opens={{ to: (h) => `${PATHS.foster_home}/${h.id}` }} pagination={{ pageSize: 25, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} cards={['Status', 'Open beds', 'City']} columns={[
        { title: 'Home', render: (_, h) => <strong>{h.name}</strong>, sorter: (a, b) => a.name.localeCompare(b.name) }, { title: 'Status', render: (_, h) => <><StatusTag list="foster_home_status" value={h.status} />{h.on_hold_until && h.on_hold_until >= today && <Tag color="gold">On hold</Tag>}</> },
        { title: 'Open beds', align: 'right', sorter: (a, b) => a.open_beds - b.open_beds, render: (_, h) => (h.capacity ? `${h.open_beds} of ${h.capacity} open` : '') }, { title: 'City', render: (_, h) => [h.city, option('county_ca', h.county)?.label].filter(Boolean).join(', ') },
        { title: 'Requirements', render: (_, h) => (current(h) && h.needed ? (h.overdue > 0 ? <Status tone="bad">{h.needed} needed, overdue</Status> : `${h.needed} needed`) : '') }, { title: 'Approval update due', render: (_, h) => (current(h) && h.update_due ? (h.update_due < today ? <Status tone="bad">{formatDate(h.update_due)}</Status> : formatDate(h.update_due)) : '') }, { title: 'Social worker', dataIndex: 'worker' },
      ]} />}
    </>
  );
}

/** What is due, grouped by whose it is, so that a child or family is named once. The group with the earliest date comes first. */
function DueList({ items, loading }: { items: Due[]; loading: boolean }) {
  const today = agencyToday(); const phone = useSize() === 'phone';
  if (!loading && !items.length) return <Nothing sign="check" title="Nothing due in the next 60 days">Requirements of homes and placements show here before their date.</Nothing>;
  // Whose it is stands once, on the first line of its group; the group with the earliest date comes first.
  const groups = new Map<string, Due[]>(); for (const i of items) groups.set(`${i.kind}:${i.about}`, [...(groups.get(`${i.kind}:${i.about}`) ?? []), i]);
  const rows = [...groups.values()].flat(); const first = new Set([...groups.values()].map((g) => g[0]!.key));
  const due = (i: Due) => {
    if (!i.due_on) return <span className="l-quiet">No date</span>;
    const days = Math.round((Date.parse(i.due_on.slice(0, 10)) - Date.parse(today)) / 86400000);
    if (days > 7) return formatDate(i.due_on);
    const words = days < 0 ? `${count(-days, 'day')} late` : days === 0 ? 'Today' : days === 1 ? 'Tomorrow' : `In ${days} days`;
    return <>{formatDate(i.due_on)} <Status tone={days < 0 ? 'bad' : 'warn'}>{words}</Status></>;
  };
  const whose = { title: 'For', render: (_: unknown, i: Due) => (phone || first.has(i.key) ? <><strong>{i.about}</strong><div className="l-quiet l-small">{i.kind}</div></> : null) };
  const what = { title: 'Requirement', dataIndex: 'what' };
  return <DataTable<Due> rowKey="key" loading={loading} dataSource={rows} opens={{ to: (i) => i.path }} pagination={false} cards={['For']} when={phone ? due : undefined} columns={[
    ...(phone ? [{ ...what, render: (v: string) => <strong>{v}</strong> }, { title: 'For', render: (_: unknown, i: Due) => i.about }] : [whose, what]),
    ...(phone ? [] : [{ title: 'Due', render: (_: unknown, i: Due) => due(i) }, { title: 'Social worker', dataIndex: 'worker' }]),
  ]} />;
}

export function FosterPage() {
  const { can } = useMeta(); const { message } = App.useApp(); const navigate = useNavigate(); const [params] = useSearchParams(); const on = can('feature.foster_care');
  const views: Array<ViewDef<'placements' | 'requests' | 'homes' | 'due' | 'payments' | 'family_payments' | 'rates' | 'reports'>> = [
    { key: 'placements', label: 'Placements', may: 'foster_placement.view' }, { key: 'requests', label: 'Placement requests', may: 'foster_request.view' }, { key: 'homes', label: 'Homes', may: 'foster_home.view' }, { key: 'due', label: 'Due', may: 'foster_home.view' }, { key: 'payments', label: 'County payments', may: ['foster.pay', 'foster.manage'] }, { key: 'family_payments', label: 'Family payments', may: ['foster.pay', 'foster.manage'] }, { key: 'rates', label: 'Rates', may: ['foster.pay', 'foster.manage'] }, { key: 'reports', label: 'Reports', may: ['foster.pay', 'foster.manage'] },
  ];
  const { view } = useViews(views, 'tab'); const homes = can('foster_home.view');
  const due = useQuery({ queryKey: ['foster', 'due'], queryFn: () => api<{ items: Due[] }>('/api/foster/due'), enabled: on && homes });
  const homeList = useQuery({ queryKey: ['foster', 'homes'], queryFn: () => api<{ homes: Home[] }>('/api/foster/homes'), enabled: on && view === 'homes' });
  // Whether there is anything yet: an empty view offers its one button in the middle, not also in the head.
  const kind = view === 'payments' ? 'county' : view === 'family_payments' ? 'family' : null;
  const object = view === 'requests' ? 'foster_request' : view === 'rates' ? 'foster_rate' : kind ? 'foster_statement' : null;
  const some = useQuery({ queryKey: ['foster', 'some', object, kind], enabled: on && Boolean(object), queryFn: () => listRecords(object!, { pageSize: 1, filters: kind ? [{ field: 'kind', op: 'eq', value: kind }] : [] }) });
  const any = Boolean(some.data?.total);
  const [show, setShow] = useState<State>('current'); const [adding, setAdding] = useState<string | null>(params.get('new') === '1' && can('foster_home.create') ? 'foster_home' : null); const [preparing, setPreparing] = useState(false); const today = agencyToday();
  if (!on) return <Stopped kind="refused" title="Foster care is off" why="An administrator can turn it on in Admin, under Foster care settings." />;
  const months = Array.from({ length: 12 }, (_, i) => { const d = new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 2 - i, 1)); return { value: d.toISOString().slice(0, 7), label: d.toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' }) }; });
  const prepare = async (v: Record<string, unknown>) => {
    const r = await api<{ made: number; refreshed: number; kept: number; without_agency: string[] }>('/api/foster/statements/prepare', { json: v });
    void message.success(r.made + r.refreshed ? `${r.made + r.refreshed} ${r.made + r.refreshed === 1 ? 'statement' : 'statements'} prepared` : 'No new statements for this month');
    if (r.without_agency.length) void message.warning(`Add the placement agency to ${r.without_agency.join(', ')}.`, 8);
  };
  const newRequest = can('foster_request.create') ? () => setAdding('foster_request') : null; const newHome = can('foster_home.create') ? () => setAdding('foster_home') : null; const newRate = can('foster_rate.create') ? () => setAdding('foster_rate') : null;
  const actions = view === 'requests' ? (any && newRequest ? <NewButton words="New placement request" onClick={newRequest} /> : null)
    : view === 'homes' ? (homeList.data?.homes.length && newHome ? <NewButton words="New home" onClick={newHome} /> : null)
      : view === 'rates' ? (any && newRate ? <NewButton words="New rate" onClick={newRate} /> : null)
        : kind && any && can('foster.pay') ? <Button type="primary" onClick={() => setPreparing(true)}>Prepare statements</Button> : null;
  const between = view === 'homes' && homeList.data?.homes.length ? <States value={show} go={setShow} keeps options={[{ value: 'current', label: 'Current' }, { value: 'beds', label: 'Open beds' }, { value: 'applicant', label: 'Applicants' }, { value: 'ended', label: 'Ended' }]} /> : null;
  const content = view === 'placements' ? <ObjectListPage object="foster_placement" embedded noCreate empty={{ says: 'A placement starts from a placement request.', action: can('foster_request.view') ? <Link to="/foster-care?tab=requests"><Button>Open placement requests</Button></Link> : undefined }} />
    : view === 'requests' ? <ObjectListPage object="foster_request" embedded openCreated noCreate empty={{ says: 'A child who needs a home is added here and matched with an approved home.', action: newRequest ? <Button type="primary" onClick={newRequest}>New placement request</Button> : undefined }} />
      : view === 'homes' ? <Homes all={homeList.data?.homes ?? []} loading={homeList.isLoading} show={show} add={newHome} />
        : view === 'due' ? <DueList items={due.data?.items ?? []} loading={due.isLoading} />
          : view === 'rates' ? <ObjectListPage key={view} object="foster_rate" embedded openCreated noCreate empty={{ says: 'What a county pays and what a family receives, by day or month.', action: newRate ? <Button type="primary" onClick={newRate}>New rate</Button> : undefined }} />
          : kind ? <ObjectListPage key={view} object="foster_statement" embedded noCreate fixedFilters={[{ field: 'kind', op: 'eq', value: kind }]} empty={{ says: 'Each month’s statement is prepared from the placements of that month.', action: can('foster.pay') ? <Button type="primary" onClick={() => setPreparing(true)}>Prepare statements</Button> : undefined }} />
            : view === 'reports' ? <Reports /> : null;
  return (
    <PartsFrame title="Foster care" by="tab" className="cp-page pg-rows" views={views} count={{ due: due.data?.items.length }} actions={actions} between={between} bare={view === 'reports'}>
      {content}
      {adding && <RecordForm object={adding} open onClose={() => setAdding(null)} onSaved={(r) => { setAdding(null); if (adding === 'foster_home') void navigate(`${PATHS.foster_home}/${r.id}?tab=people`); else if (adding === 'foster_request') void navigate(`${PATHS.foster_request}/${r.id}`); }} />}
      {preparing && <StepDialog step={{ label: 'Prepare statements', asks: [{ key: 'month', label: 'Month', type: 'picklist', options: months, required: true, initial: months[0]!.value }], run: prepare }} onClose={() => setPreparing(false)} />}
    </PartsFrame>
  );
}
