// Medications: the pass, orders, stored medications, counts, entries to confirm and reports, each a view of one page. Precedent: PointClickCare eMAR; the frame after Stripe's invoices (platform/PartsFrame.tsx).
import { useQuery } from '@tanstack/react-query';
import { Button, Skeleton } from 'antd';
import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { api } from '../../lib/api';
import { useMeta } from '../../lib/meta';
import { ObjectListPage } from '../../platform/ObjectListPage';
import { PartsFrame } from '../../platform/PartsFrame';
import type { ViewDef } from '../../platform/Views';
import { Head, MoreActions, Nothing, Page } from '../../ui/Page';
import { MedOrderDrawer } from './MedOrderDrawer';
import { MedPass } from './MedPass';
import { problem } from './parts';
import { Reports } from './Reports';
import { CountDrawer, Counts, ReceiveDrawer, StoredList, ToConfirm } from './Stored';
import type { Person } from './types';
import { AskAdmin } from '../../platform/denied';

type View = 'pass' | 'orders' | 'stored' | 'counts' | 'confirm' | 'reports';
export function MedicationsPage() {
  const { can, meta } = useMeta(); const navigate = useNavigate(); const [params] = useSearchParams(); const [adding, setAdding] = useState<'order' | 'receive' | 'count' | null>(null); const on = can('feature.medications');
  const form = useQuery({ queryKey: ['meds', 'form', undefined], queryFn: () => api<{ programs: Person[] }>('/api/meds/form'), enabled: on }); const waiting = useQuery({ queryKey: ['meds', 'confirm'], queryFn: () => api<{ items: unknown[] }>('/api/meds/confirm'), enabled: on });
  const settings = can('setup.agency') || can('meds.manage');
  if (!on && (meta.agency.settings.meds as { on?: boolean } | undefined)?.on === true) return <Page cards parts><Head title="Medications" tab="Medications" /><Nothing title="Your role can’t open medications"><AskAdmin /></Nothing></Page>;
  if (!on) return <Page cards parts><Head title="Medications" tab="Medications" /><Nothing title="Medication administration is off" action={settings ? <Link to="/admin/medications">Medication settings</Link> : undefined}>{settings ? undefined : 'An administrator can turn it on.'}</Nothing></Page>;
  if (form.error) return <Page cards parts><Head title="Medications" /><Nothing title={(form.error as { status?: number }).status === 403 ? 'Your role can’t open medications' : 'Medications could not be loaded'} action={<Button onClick={() => void form.refetch()}>Try again</Button>}>{problem(form.error, 'Check the connection and try again.')}</Nothing></Page>;
  if (!form.data) return <Page cards parts><Skeleton active paragraph={{ rows: 8 }} /></Page>;
  const programs = form.data.programs; const n = waiting.data?.items.length ?? 0;
  const views: Array<ViewDef<View>> = [
    { key: 'pass', label: 'Medication pass' }, { key: 'orders', label: 'Orders' }, { key: 'stored', label: 'Stored medications', may: 'med_supply.view' }, { key: 'counts', label: 'Counts', may: 'med_count.view' }, { key: 'confirm', label: 'To confirm', may: 'meds.give' }, { key: 'reports', label: 'Reports' },
  ];
  const tab = views.find((v) => v.key === params.get('tab') && (!v.may || can(String(v.may))))?.key ?? 'pass';
  const main = ['pass', 'orders'].includes(tab) && can('med_order.create') ? { label: 'New order', key: 'order' as const } : tab === 'stored' && can('meds.give') ? { label: 'Receive', key: 'receive' as const } : tab === 'counts' && can('meds.give') ? { label: 'Start count', key: 'count' as const } : null;
  return (
    <PartsFrame title="Medications" by="tab" views={views} count={{ confirm: n }} bare
      actions={<><MoreActions items={settings ? [{ key: 'settings', label: <Link to="/admin/medications">Medication settings</Link> }] : []} />{main && <Button type={tab === 'pass' ? 'default' : 'primary'} className={tab === 'pass' ? 'pg-later' : undefined} onClick={() => setAdding(main.key)}>{main.label}</Button>}</>}>
      {tab === 'orders' ? <section className="pg-sheet pg-rows"><ObjectListPage object="med_order" embedded noCreate /></section> : tab === 'stored' ? <StoredList /> : tab === 'counts' ? <section className="pg-sheet"><Counts canManage={can('meds.manage')} /></section> : tab === 'confirm' ? <section className="pg-sheet"><ToConfirm /></section> : tab === 'reports' ? <Reports /> : <MedPass programs={programs} />}
      {adding === 'order' && <MedOrderDrawer onClose={() => setAdding(null)} onSaved={(r) => navigate(`/medications/orders/${r.id}`)} />}
      {adding === 'receive' && <ReceiveDrawer programs={programs} onClose={() => setAdding(null)} onSaved={(r) => navigate(`/medications/stored/${r.id}`)} />}
      {adding === 'count' && <CountDrawer programs={programs} onClose={() => setAdding(null)} />}
    </PartsFrame>
  );
}
