import { Button, Input, Select, Space, Typography } from 'antd';
import { FilterFold } from '../../platform/Views';
import { useState } from 'react';
import { Link } from 'react-router';
import { count, formatDate, formatDateTime } from '../../lib/format';
import { DataTable } from '../../platform/DataTable';
import { amountOf } from './AgencyUsage';
import { useConsole, useOperator, useOptions } from '../api';
import { PageHead, QueryState } from '../bits';
import { STATUS } from '../status';
import { MoreActions, Page, Status as Tag } from '../../ui/Page';
import { Icon } from '../../ui/Icon';
import { toneOf } from '../../ui/tone';

export interface Tenant { id: string; name: string; slug: string; status: string; created_at: string; staff: number; members: number; last_seen: string | null; cells: number; live: number; seats: number; seat_limit: number | null; bytes: number; alerts: number; kind: string; company: boolean; baa: boolean; ends_on: string | null; package: string | null }

export function AgenciesPage() {
  const query = useConsole<{ agencies: Tenant[] }>(['agencies'], '/api/console/agencies');
  const options = useOptions().data;
  const me = useOperator().data;
  const [text, setText] = useState('');
  const [kind, setKind] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [health, setHealth] = useState<string | null>(null);
  const kindName = (k: string) => options?.kinds.find((x) => x.value === k)?.label ?? k;
  return (
    <Page>
      <PageHead title="Agencies" actions={me?.keys.includes('tenants.manage') && !me.scopeAgencyId ? <><Link to="/console/agencies/setup"><Button type="primary" icon={<Icon name="plus" />}>New agency</Button></Link><MoreActions items={[{ key: 'form', label: <Link to="/console/agencies/new">New agency with the long form</Link> }]} /></> : undefined} />
      <QueryState query={query}>
        {({ agencies }) => {
          const needle = text.trim().toLowerCase();
          const rows = agencies.filter((a) => !a.company && (!needle || `${a.name} ${a.slug}`.toLowerCase().includes(needle)) && (!kind || a.kind === kind) && (!status || a.status === status) && (!health || (health === 'alerts' ? a.alerts > 0 : a.alerts === 0)));
          return (
            <>
              <Space wrap className="ss-gap-bottom">
                <Input.Search allowClear placeholder="Search agencies" aria-label="Search agencies" value={text} onChange={(e) => setText(e.target.value)} />
                <FilterFold active={(kind ? 1 : 0) + (status ? 1 : 0) + (health ? 1 : 0)}>
                <Select allowClear placeholder="Type" aria-label="Type" className="pc-filter" value={kind} onChange={(v) => setKind(v ?? null)} options={options?.kinds} />
                <Select allowClear placeholder="Status" aria-label="Status" className="pc-filter" value={status} onChange={(v) => setStatus(v ?? null)} options={Object.entries(STATUS).map(([value, [label]]) => ({ value, label }))} />
                <Select allowClear placeholder="Health" aria-label="Health" className="pc-filter" value={health} onChange={(v) => setHealth(v ?? null)} options={[{ value: 'alerts', label: 'Open alerts' }, { value: 'none', label: 'No open alerts' }]} />
                </FilterFold>
              </Space>
              <DataTable<Tenant> cards={['Status', 'Type', 'Members', 'Staff', 'Last activity']} rowKey="id" dataSource={rows} opens={{ to: (a) => `/console/agencies/${a.id}` }} pagination={{ pageSize: 25, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} locale={{ emptyText: 'No agencies' }} columns={[
                { title: 'Agency', sorter: (a, b) => a.name.localeCompare(b.name), render: (_, a) => <><strong>{a.name}</strong><br /><Typography.Text type="secondary">{a.slug}</Typography.Text></> },
                { title: 'Type', render: (_, a) => <Space size={4}><Tag tone={a.kind === 'production' ? 'info' : 'none'}>{kindName(a.kind)}</Tag>{a.kind === 'production' && !a.baa && <Tag tone="warn">No BAA</Tag>}</Space> },
                { title: 'Status', render: (_, a) => <Tag tone={toneOf(STATUS[a.status]?.[1])}>{STATUS[a.status]?.[0] ?? a.status}</Tag> },
                { title: 'Package', render: (_, a) => options?.packages.find((p) => p.key === a.package)?.name ?? '' },
                { title: 'Staff', dataIndex: 'staff', align: 'right', sorter: (a, b) => a.staff - b.staff }, { title: 'Seats', align: 'right', sorter: (a, b) => a.seats - b.seats, render: (_, a) => (a.seat_limit !== null ? `${a.seats} of ${a.seat_limit}` : a.seats || '') }, { title: 'Members', dataIndex: 'members', align: 'right', sorter: (a, b) => a.members - b.members },
                { title: 'Storage', align: 'right', sorter: (a, b) => a.bytes - b.bytes, render: (_, a) => (a.bytes ? amountOf('storage', a.bytes / 1073741824) : '') },
                { title: 'Health', render: (_, a) => (a.alerts ? <Tag tone="warn">{count(a.alerts, 'open alert')}</Tag> : '') },
                { title: 'Active health plans', align: 'right', render: (_, a) => (a.cells ? `${a.live} of ${a.cells}` : '') },
                { title: 'Ends', render: (_, a) => formatDate(a.ends_on) },
                { title: 'Last activity', sorter: (a, b) => (a.last_seen ?? '').localeCompare(b.last_seen ?? ''), render: (_, a) => (a.last_seen ? formatDateTime(a.last_seen) : '') },
              ]} />
            </>
          );
        }}
      </QueryState>
    </Page>
  );
}
