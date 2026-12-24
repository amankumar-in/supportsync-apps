// What works now and what happened in the last 90 days, for anybody, signed in or not. Precedent: Atlassian Statuspage. It names no agency.
import { useQuery } from '@tanstack/react-query';
import { Alert, Timeline, Typography } from 'antd';
import { api } from '../../lib/api';
import { formatDateTime, setDisplayTimeZone } from '../../lib/format';
import { DataTable } from '../../platform/DataTable';
import { PublicFrame } from '../calendar/public/PublicFrame';
import { Loadable } from '../clinical/shared';
import { Head, Section, Status as Tag } from '../../ui/Page';
import { toneOf } from '../../ui/tone';

interface Data { checked_at: string | null; components: Array<{ key: string; name: string; state: 'working' | 'trouble' | 'down' | 'unknown' }>; incidents: Array<{ number: string; title: string; component: string; state: string; open: boolean; started_at: string; resolved_at: string | null; updates: Array<{ at: string; state: string; text: string }> }> }
const STATE = { working: ['Working', 'green'], trouble: ['Degraded performance', 'gold'], down: ['Not working', 'red'], unknown: ['Not checked', undefined] } as const;
export function StatusPage() {
  const query = useQuery({ queryKey: ['status'], queryFn: () => api<Data>('/api/status'), refetchInterval: 60_000 });
  setDisplayTimeZone('America/Los_Angeles', true);
  return (
    <PublicFrame own agency={{ name: 'SupportSync' }}>
      <Head title="System status" about={query.data?.checked_at ? `Checked ${formatDateTime(query.data.checked_at)}` : undefined} />
      <Loadable query={query}>{(d) => { const open = d.incidents.filter((i) => i.open); const past = d.incidents.filter((i) => !i.open); return <>
        {open.map((i) => <Incident key={i.number} i={i} />)}
        <DataTable<Data['components'][number]> rowKey="key" size="small" pagination={false} showHeader={false} opens={null} dataSource={d.components} columns={[{ title: 'Part', render: (_, c) => <strong>{c.name}</strong> }, { title: 'State', align: 'right', render: (_, c) => <Tag tone={toneOf(STATE[c.state][1])}>{STATE[c.state][0]}</Tag> }]} />
        {past.length > 0 && <Section title="Last 90 days">{past.map((i) => <Incident key={i.number} i={i} />)}</Section>}
      </>; }}</Loadable>
    </PublicFrame>
  );
}
const Incident = ({ i }: { i: Data['incidents'][number] }) => <Section title={i.title} extra={<Tag tone={i.open ? 'warn' : 'good'}>{i.state}</Tag>}>{i.open && <Alert type="warning" showIcon className="ss-gap-bottom" title={`${i.component}, since ${formatDateTime(i.started_at)}`} />}<Timeline items={i.updates.map((u) => ({ content: <><strong>{u.state}</strong> {u.text}<div><Typography.Text type="secondary">{formatDateTime(u.at)}</Typography.Text></div></> }))} /></Section>;
