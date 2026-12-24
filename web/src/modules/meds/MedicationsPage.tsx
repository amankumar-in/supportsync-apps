// Medications: the pass, orders, stored medications, counts, entries to confirm and reports. Precedent: PointClickCare eMAR.
import { useQuery } from '@tanstack/react-query';
import { Button, Skeleton, Tabs } from 'antd';
import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { api } from '../../lib/api';
import { useMeta } from '../../lib/meta';
import { ObjectListPage } from '../../platform/ObjectListPage';
import { Head, MoreActions, Nothing, Page } from '../../ui/Page';
import { MedOrderDrawer } from './MedOrderDrawer';
import { MedPass } from './MedPass';
import { problem } from './parts';
import { Reports } from './Reports';
import { CountDrawer, Counts, ReceiveDrawer, StoredList, ToConfirm } from './Stored';
import type { Person } from './types';
import { AskAdmin } from '../../platform/denied';

export function MedicationsPage() {
  const { can, meta } = useMeta(); const navigate = useNavigate(); const [params, setParams] = useSearchParams(); const [adding, setAdding] = useState<'order' | 'receive' | 'count' | null>(null); const on = can('feature.medications');
  const form = useQuery({ queryKey: ['meds', 'form', undefined], queryFn: () => api<{ programs: Person[] }>('/api/meds/form'), enabled: on }); const waiting = useQuery({ queryKey: ['meds', 'confirm'], queryFn: () => api<{ items: unknown[] }>('/api/meds/confirm'), enabled: on });
  const settings = can('setup.agency') || can('meds.manage');
  if (!on && (meta.agency.settings.meds as { on?: boolean } | undefined)?.on === true) return <Page><Head title="Medications" tab="Medications" /><Nothing title="Your role can’t open medications"><AskAdmin /></Nothing></Page>;
  if (!on) return <Page><Head title="Medications" tab="Medications" /><Nothing title="Medication administration is off" action={settings ? <Link to="/admin/medications">Medication settings</Link> : undefined}>{settings ? undefined : 'An administrator can turn it on.'}</Nothing></Page>;
  if (form.error) return <Page><Head title="Medications" /><Nothing title={(form.error as { status?: number }).status === 403 ? 'Your role can’t open medications' : 'Medications could not be loaded'} action={<Button onClick={() => void form.refetch()}>Try again</Button>}>{problem(form.error, 'Check the connection and try again.')}</Nothing></Page>;
  if (!form.data) return <Page><Skeleton active paragraph={{ rows: 8 }} /></Page>;
  const programs = form.data.programs; const n = waiting.data?.items.length ?? 0;
  const items = [
    { key: 'pass', label: 'Medication pass', children: <MedPass programs={programs} /> }, { key: 'orders', label: 'Orders', children: <ObjectListPage object="med_order" embedded noCreate /> },
    ...(can('med_supply.view') ? [{ key: 'stored', label: 'Stored medications', children: <StoredList /> }] : []),
    ...(can('med_count.view') ? [{ key: 'counts', label: 'Counts', children: <Counts canManage={can('meds.manage')} /> }] : []),
    ...(can('meds.give') ? [{ key: 'confirm', label: `To confirm${n ? ` (${n})` : ''}`, children: <ToConfirm /> }] : []), { key: 'reports', label: 'Reports', children: <Reports /> },
  ];
  const tab = items.some((i) => i.key === params.get('tab')) ? params.get('tab')! : 'pass';
  const main = ['pass', 'orders'].includes(tab) && can('med_order.create') ? { label: 'New medication order', key: 'order' as const } : tab === 'stored' && can('meds.give') ? { label: 'Receive medication', key: 'receive' as const } : tab === 'counts' && can('meds.give') ? { label: 'Start count', key: 'count' as const } : null;
  return (
    <Page>
      <Head title="Medications" tab="Medications" actions={<><MoreActions items={settings ? [{ key: 'settings', label: <Link to="/admin/medications">Medication settings</Link> }] : []} />{main && <Button type="primary" onClick={() => setAdding(main.key)}>{main.label}</Button>}</>} />
      <Tabs activeKey={tab} onChange={(key) => setParams(key === 'pass' ? {} : { tab: key }, { replace: true })} destroyOnHidden items={items} />
      {adding === 'order' && <MedOrderDrawer onClose={() => setAdding(null)} onSaved={(r) => navigate(`/medications/orders/${r.id}`)} />}
      {adding === 'receive' && <ReceiveDrawer programs={programs} onClose={() => setAdding(null)} onSaved={(r) => navigate(`/medications/stored/${r.id}`)} />}
      {adding === 'count' && <CountDrawer programs={programs} onClose={() => setAdding(null)} />}
    </Page>
  );
}
