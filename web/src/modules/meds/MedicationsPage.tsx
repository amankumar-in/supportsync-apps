// Medications: the pass, orders, stored medications, counts and reports. Precedent: PointClickCare eMAR.
import { PlusOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Button, Result, Skeleton, Tabs, Typography } from 'antd';
import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { api } from '../../lib/api';
import { useMeta } from '../../lib/meta';
import { ObjectListPage } from '../../platform/ObjectListPage';
import { MedOrderDrawer } from './MedOrderDrawer';
import { MedPass } from './MedPass';
import { Reports } from './Reports';
import { Counts, StoredList, ToConfirm } from './Stored';
import type { Person } from './types';

export function MedicationsPage() {
  const { can } = useMeta(); const navigate = useNavigate(); const [params, setParams] = useSearchParams(); const [adding, setAdding] = useState(false); const on = can('feature.medications');
  const form = useQuery({ queryKey: ['meds', 'form', undefined], queryFn: () => api<{ programs: Person[] }>('/api/meds/form'), enabled: on }); const waiting = useQuery({ queryKey: ['meds', 'confirm'], queryFn: () => api<{ items: unknown[] }>('/api/meds/confirm'), enabled: on });
  if (!on) return <Result status="403" title="Medication administration is off" subTitle="An administrator can turn it on in Admin, under Medications and orders." />;
  if (!form.data) return <div className="ss-page"><Skeleton active /></div>; const programs = form.data.programs; const n = waiting.data?.items.length ?? 0;
  const items = [
    { key: 'pass', label: 'Medication pass', children: <MedPass programs={programs} /> }, { key: 'orders', label: 'Orders', children: <ObjectListPage object="med_order" embedded noCreate /> },
    ...(can('med_supply.view') ? [{ key: 'stored', label: 'Stored medications', children: <StoredList programs={programs} /> }] : []),
    ...(can('med_count.view') ? [{ key: 'counts', label: 'Counts', children: <Counts programs={programs} canCount={can('meds.give')} canManage={can('meds.manage')} /> }] : []),
    ...(can('meds.give') ? [{ key: 'confirm', label: `To confirm${n ? ` (${n})` : ''}`, children: <ToConfirm /> }] : []), { key: 'reports', label: 'Reports', children: <Reports /> },
  ];
  const tab = items.some((i) => i.key === params.get('tab')) ? params.get('tab')! : 'pass';
  return (
    <div className="ss-page">
      <header className="ss-page-head"><Typography.Title level={3} className="ss-page-title">Medications</Typography.Title>{can('med_order.create') && ['pass', 'orders'].includes(tab) && <Button type="primary" icon={<PlusOutlined />} onClick={() => setAdding(true)}>New medication order</Button>}</header>
      <Tabs activeKey={tab} onChange={(key) => setParams(key === 'pass' ? {} : { tab: key }, { replace: true })} destroyOnHidden items={items} />
      {adding && <MedOrderDrawer onClose={() => setAdding(false)} onSaved={(r) => navigate(`/medications/orders/${r.id}`)} />}
    </div>
  );
}
