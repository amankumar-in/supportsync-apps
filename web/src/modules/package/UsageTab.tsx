// What the agency uses, its health plans and what the signed order says. Amounts are only what SupportSync entered from the order.
import { useQuery } from '@tanstack/react-query';
import { App, Button, Card, Select, Space, Tag, Typography } from 'antd';
import { useState } from 'react';
import { act } from '../cards/data';
import { formatDate } from '../../lib/format';
import { DataTable } from '../../platform/DataTable';
import { monthName, OrderTable, UsageTable, type OrderLine, type UsageLine } from '../../console/pages/AgencyUsage';
import { Loadable } from '../clinical/shared';
import { fetchBytes, saveBytes } from '../documents/api';
import { errorText } from '../imports/data';

interface Cell { plan: string; program: string; level: number; level_name: string; live: boolean }
interface Data { usage: { period: string; lines: UsageLine[]; months: string[] }; order: OrderLine[]; units: Array<{ value: string; label: string }>; cells: Cell[]; changed_at: string | null; over_limit: string | null }
export function UsageTab() {
  const { message } = App.useApp(); const [month, setMonth] = useState<string | null>(null); const query = useQuery({ queryKey: ['subscription', month], queryFn: () => act<Data>('get_subscription', { month }) }); const get = async () => { try { const f = await fetchBytes('/api/package/quote'); saveBytes(f.data, f.type, f.name); } catch (e) { void message.error(errorText(e)); } };
  return (
    <Loadable query={query}>{(d) => <>
      <Card size="small" className="ss-gap-bottom" title={<Space>Usage<Select size="small" aria-label="Month" value={d.usage.period} onChange={setMonth} options={[...new Set([d.usage.period, ...d.usage.months])].sort().reverse().map((p) => ({ value: p, label: monthName(p) }))} /></Space>}><UsageTable lines={d.usage.lines.filter((l) => l.state !== 'not_defined')} />{d.over_limit && <Typography.Paragraph className="ss-gap-top">Over a limit: {d.over_limit}</Typography.Paragraph>}</Card>
      <Card size="small" className="ss-gap-bottom" title="Signed order" extra={<Button size="small" onClick={() => void get()}>Download summary</Button>}><OrderTable rows={d.order} units={d.units} />{d.changed_at && <Typography.Text type="secondary">Last change {formatDate(d.changed_at)}</Typography.Text>}</Card>
      <Card size="small" title="Health plans and programs"><DataTable<Cell> rowKey={(c) => c.plan + c.program} size="small" pagination={false} opens={null} dataSource={d.cells} locale={{ emptyText: 'No health plans' }} columns={[{ title: 'Health plan', render: (_, c) => <strong>{c.plan}</strong> }, { title: 'Program', dataIndex: 'program' }, { title: 'Readiness', dataIndex: 'level_name' }, { title: 'Status', render: (_, c) => <Tag color={c.live ? 'green' : undefined}>{c.live ? 'Live' : 'Not live'}</Tag> }]} /></Card>
    </>}</Loadable>
  );
}
