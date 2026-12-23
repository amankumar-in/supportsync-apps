// What works now and what happened in the last 90 days. Precedent: Atlassian Statuspage. It names no agency.
import { useQuery } from '@tanstack/react-query';
import { Alert, Card, Tag, Timeline, Typography } from 'antd';
import { api } from '../../lib/api';
import { formatDateTime } from '../../lib/format';
import { DataTable } from '../../platform/DataTable';
import { Loadable } from '../clinical/shared';

interface Data { components: Array<{ key: string; name: string; state: 'working' | 'trouble' | 'down' }>; incidents: Array<{ number: string; title: string; component: string; state: string; open: boolean; started_at: string; resolved_at: string | null; updates: Array<{ at: string; state: string; text: string }> }> }
const STATE = { working: ['Working', 'green'], trouble: ['Some trouble', 'gold'], down: ['Not working', 'red'] } as const;
export function StatusPage() {
  const query = useQuery({ queryKey: ['status'], queryFn: () => api<Data>('/api/status'), refetchInterval: 60_000 });
  return (
    <div className="ss-page">
      <header className="ss-page-head"><Typography.Title level={3} className="ss-page-title">System status</Typography.Title></header>
      <Loadable query={query}>{(d) => { const open = d.incidents.filter((i) => i.open); const past = d.incidents.filter((i) => !i.open); return <>
        {open.map((i) => <Incident key={i.number} i={i} />)}
        <Card size="small" className="ss-gap-bottom"><DataTable<Data['components'][number]> rowKey="key" size="small" pagination={false} showHeader={false} opens={null} dataSource={d.components} columns={[{ title: 'Part', render: (_, c) => <strong>{c.name}</strong> }, { title: 'State', align: 'right', render: (_, c) => <Tag color={STATE[c.state][1]}>{STATE[c.state][0]}</Tag> }]} /></Card>
        {past.length > 0 && <Typography.Title level={5}>Last 90 days</Typography.Title>}{past.map((i) => <Incident key={i.number} i={i} />)}
      </>; }}</Loadable>
    </div>
  );
}
const Incident = ({ i }: { i: Data['incidents'][number] }) => <Card size="small" className="ss-gap-bottom" title={i.title} extra={<Tag color={i.open ? 'gold' : 'green'}>{i.state}</Tag>}>{i.open && <Alert type="warning" showIcon className="ss-gap-bottom" title={`${i.component}, since ${formatDateTime(i.started_at)}`} />}<Timeline items={i.updates.map((u) => ({ content: <><strong>{u.state}</strong> {u.text}<div><Typography.Text type="secondary">{formatDateTime(u.at)}</Typography.Text></div></> }))} /></Card>;
