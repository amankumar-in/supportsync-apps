// What the agency uses, its health plans and what the signed order says. Amounts are only what SupportSync entered from the order.
import { useQuery } from '@tanstack/react-query';
import { Select, Space, Typography } from 'antd';
import { useState } from 'react';
import { act } from '../cards/data';
import { formatDate } from '../../lib/format';
import { DataTable } from '../../platform/DataTable';
import { monthName, OrderTable, UsageTable, type OrderLine, type UsageLine } from '../../console/pages/AgencyUsage';
import { Loadable } from '../clinical/shared';
import { Section, Status as Tag } from '../../ui/Page';

interface Cell { plan: string; program: string; level: number; level_name: string; live: boolean }
interface Data { usage: { period: string; lines: UsageLine[]; months: string[] }; order: OrderLine[]; units: Array<{ value: string; label: string }>; cells: Cell[]; changed_at: string | null; over_limit: string | null }
export function UsageTab() {
  const [month, setMonth] = useState<string | null>(null); const query = useQuery({ queryKey: ['subscription', month], queryFn: () => act<Data>('get_subscription', { month }) });
  return (
    <Loadable query={query}>{(d) => <>
      <Section title={<Space>Usage<Select size="small" aria-label="Month" value={d.usage.period} onChange={setMonth} options={[...new Set([d.usage.period, ...d.usage.months])].sort().reverse().map((p) => ({ value: p, label: monthName(p) }))} /></Space>}><UsageTable lines={d.usage.lines.filter((l) => l.state !== 'not_defined')} />{d.over_limit && <Typography.Paragraph className="ss-gap-top">Over a limit: {d.over_limit}</Typography.Paragraph>}</Section>
      <Section title="Signed order"><OrderTable rows={d.order} units={d.units} />{d.changed_at && <Typography.Text type="secondary">Last change {formatDate(d.changed_at)}</Typography.Text>}</Section>
      <Section title="Health plans and programs"><DataTable<Cell> className="pg-rows" rowKey={(c) => c.plan + c.program} size="small" pagination={false} opens={null} dataSource={d.cells} locale={{ emptyText: 'No health plans' }} columns={[{ title: 'Health plan', render: (_, c) => <strong>{c.plan}</strong> }, { title: 'Program', dataIndex: 'program' }, { title: 'Readiness', dataIndex: 'level_name' }, { title: 'Status', render: (_, c) => <Tag tone={c.live ? 'good' : 'none'}>{c.live ? 'Live' : 'Not live'}</Tag> }]} /></Section>
    </>}</Loadable>
  );
}
