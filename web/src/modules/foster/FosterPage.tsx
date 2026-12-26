// Foster care: who is placed, who needs a home, the homes, what is due, payments and reports. Precedent: Binti's work lists.
import { PlusOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { App, Button, Input, Result, Segmented, Tabs, Tag, Typography } from 'antd';
import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { api } from '../../lib/api';
import { agencyToday, formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DataTable } from '../../platform/DataTable';
import { ObjectListPage } from '../../platform/ObjectListPage';
import { RecordForm } from '../../platform/RecordForm';
import { StepDialog } from '../compliance/StepDialog';
import { StatusTag } from './CaseFrame';
import { Reports } from './Reports';
import { PATHS } from './types';

interface Home { id: string; number: string; name: string; status: string; home_type: string; county: string | null; city: string | null; capacity: number | null; placed: number; planned: number; open_beds: number; needed: number; blocking: number; overdue: number; update_due: string | null; on_hold_until: string | null; worker: string | null }
interface Due { key: string; kind: string; what: string; about: string; due_on: string | null; overdue: boolean; worker: string | null; path: string }

function Homes() {
  const { can, option } = useMeta(); const navigate = useNavigate(); const [show, setShow] = useState('current'); const [text, setText] = useState(''); const [open, setOpen] = useState(useSearchParams()[0].get('new') === '1' && can('foster_home.create')); const today = agencyToday();
  const q = useQuery({ queryKey: ['foster', 'homes'], queryFn: () => api<{ homes: Home[] }>('/api/foster/homes') }); const all = q.data?.homes ?? [];
  const applies = (h: Home) => ['applicant', 'submitted'].includes(h.status); const current = (h: Home) => ['applicant', 'submitted', 'approved', 'inactive'].includes(h.status); const views: Record<string, (h: Home) => boolean> = { current, beds: (h) => h.open_beds > 0 && !(h.on_hold_until && h.on_hold_until >= today), applicant: applies, ended: (h) => !current(h) };
  const rows = all.filter(views[show]!).filter((h) => !text || [h.name, h.number, h.city].some((v) => v?.toLowerCase().includes(text.toLowerCase())));
  return (
    <>
      <div className="cp-bar">
        <div className="fc-tools l-mid l-flex l-wrap l-g8"><Segmented className="cp-scroll" value={show} onChange={(v) => setShow(String(v))} options={[{ value: 'current', label: 'Current' }, { value: 'beds', label: 'Open beds' }, { value: 'applicant', label: 'Applicants' }, { value: 'ended', label: 'Ended' }]} /><Input.Search allowClear placeholder="Search homes" aria-label="Search homes" className="cp-filter" onChange={(e) => setText(e.target.value)} /></div>
        {can('foster_home.create') && <Button type="primary" icon={<PlusOutlined />} onClick={() => setOpen(true)}>New home</Button>}
      </div>
      <DataTable<Home> rowKey="id" loading={q.isLoading} dataSource={rows} opens={{ to: (h) => `${PATHS.foster_home}/${h.id}` }} pagination={{ pageSize: 25, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} locale={{ emptyText: 'No homes' }} columns={[
        { title: 'Home', render: (_, h) => <strong>{h.name}</strong>, sorter: (a, b) => a.name.localeCompare(b.name) }, { title: 'Status', render: (_, h) => <><StatusTag list="foster_home_status" value={h.status} />{h.on_hold_until && h.on_hold_until >= today && <Tag color="gold">On hold</Tag>}</> },
        { title: 'Open beds', align: 'right', sorter: (a, b) => a.open_beds - b.open_beds, render: (_, h) => (h.capacity ? `${h.open_beds} of ${h.capacity}` : '') }, { title: 'City', dataIndex: 'city' }, { title: 'County', render: (_, h) => option('county_ca', h.county)?.label },
        { title: 'Requirements', render: (_, h) => (current(h) && h.needed ? <>{h.needed} needed {h.overdue > 0 && <Tag color="red">Overdue</Tag>}</> : '') }, { title: 'Approval update due', render: (_, h) => (current(h) && h.update_due ? <>{formatDate(h.update_due)} {h.update_due < today && <Tag color="red">Overdue</Tag>}</> : '') }, { title: 'Social worker', dataIndex: 'worker' },
      ]} />
      {open && <RecordForm object="foster_home" open onClose={() => setOpen(false)} onSaved={(r) => navigate(`${PATHS.foster_home}/${r.id}?tab=people`)} />}
    </>
  );
}

function DueList({ items, loading }: { items: Due[]; loading: boolean }) {
  return <DataTable<Due> rowKey="key" loading={loading} dataSource={items} opens={{ to: (i) => i.path }} pagination={{ pageSize: 25, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} locale={{ emptyText: 'Nothing due in the next 60 days' }} columns={[
    { title: 'Requirement', dataIndex: 'what', render: (v: string) => <strong>{v}</strong> }, { title: 'For', dataIndex: 'about' }, { title: 'Type', dataIndex: 'kind' }, { title: 'Due date', dataIndex: 'due_on', render: (v: string | null, i) => <>{v ? formatDate(v) : 'No date'} {i.overdue && <Tag color="red">Overdue</Tag>}</> }, { title: 'Social worker', dataIndex: 'worker' },
  ]} />;
}

function Payments() {
  const { can } = useMeta(); const { message } = App.useApp(); const [params, setParams] = useSearchParams(); const view = ['families', 'rates'].find((v) => v === params.get('view')) ?? 'counties'; const setView = (v: string) => setParams({ tab: 'payments', ...(v === 'counties' ? {} : { view: v }) }, { replace: true }); const [open, setOpen] = useState(false); const today = agencyToday();
  const months = Array.from({ length: 12 }, (_, i) => { const d = new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 2 - i, 1)); return { value: d.toISOString().slice(0, 7), label: d.toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' }) }; });
  const prepare = async (v: Record<string, unknown>) => {
    const r = await api<{ made: number; refreshed: number; kept: number; without_agency: string[] }>('/api/foster/statements/prepare', { json: v });
    void message.success(r.made + r.refreshed ? `${r.made + r.refreshed} ${r.made + r.refreshed === 1 ? 'statement' : 'statements'} prepared` : 'No new statements for this month');
    if (r.without_agency.length) void message.warning(`Add the placement agency to ${r.without_agency.join(', ')}.`, 8);
  };
  return (
    <>
      <div className="cp-bar"><Segmented value={view} onChange={(v) => setView(String(v))} options={[{ value: 'counties', label: 'From counties' }, { value: 'families', label: 'To families' }, { value: 'rates', label: 'Rates' }]} />{view !== 'rates' && can('foster.pay') && <Button type="primary" onClick={() => setOpen(true)}>Prepare statements</Button>}</div>
      {view !== 'rates' ? <ObjectListPage key={view} object="foster_statement" embedded noCreate fixedFilters={[{ field: 'kind', op: 'eq', value: view === 'counties' ? 'county' : 'family' }]} /> : <ObjectListPage object="foster_rate" embedded openCreated />}
      {open && <StepDialog step={{ label: 'Prepare statements', asks: [{ key: 'month', label: 'Month', type: 'picklist', options: months, required: true, initial: months[0]!.value }], run: prepare }} onClose={() => setOpen(false)} />}
    </>
  );
}

export function FosterPage() {
  const { can } = useMeta(); const [params, setParams] = useSearchParams(); const on = can('feature.foster_care'); const homes = can('foster_home.view');
  const due = useQuery({ queryKey: ['foster', 'due'], queryFn: () => api<{ items: Due[] }>('/api/foster/due'), enabled: on && homes });
  if (!on) return <Result status="403" title="Foster care is off" subTitle="An administrator can turn it on in Admin, under Foster care settings." />;
  const items = [
    ...(can('foster_placement.view') ? [{ key: 'placements', label: 'Placements', children: <ObjectListPage object="foster_placement" embedded noCreate /> }] : []),
    ...(can('foster_request.view') ? [{ key: 'requests', label: 'Placement requests', children: <ObjectListPage object="foster_request" embedded openCreated /> }] : []),
    ...(homes ? [{ key: 'homes', label: 'Homes', children: <Homes /> }, { key: 'due', label: `Due${due.data?.items.length ? ` (${due.data.items.length})` : ''}`, children: <DueList items={due.data?.items ?? []} loading={due.isLoading} /> }] : []),
    ...(can('foster.pay') || can('foster.manage') ? [{ key: 'payments', label: 'Payments', children: <Payments /> }, { key: 'reports', label: 'Reports', children: <Reports /> }] : []),
  ];
  const tab = items.some((i) => i.key === params.get('tab')) ? params.get('tab')! : items[0]?.key;
  return (
    <div className="ss-page">
      <header className="ss-page-head"><Typography.Title level={1} className="ss-page-title">Foster care</Typography.Title></header>
      <Tabs activeKey={tab} onChange={(key) => setParams(key === items[0]!.key ? {} : { tab: key }, { replace: true })} destroyOnHidden items={items} />
    </div>
  );
}
