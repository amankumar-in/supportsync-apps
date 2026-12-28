// Incident reports of a period, counted one way at a time. Precedent: the event trend report of RLDatix.
import { useQuery } from '@tanstack/react-query';
import { Button, Select } from 'antd';
import { useState } from 'react';
import { api } from '../../lib/api';
import { saveCsv } from '../../lib/csv';
import { DataTable } from '../../platform/DataTable';
import { MoreActions, Section } from '../../ui/Page';
import { useSize } from '../../ui/size';
import { Figures } from './Figures';

interface Line { name: string; total: number; open: number; serious: number; outside: number; on_time: number; due: number; median_days: number | null; hidden?: boolean }
const BY = [['type', 'Type'], ['severity', 'Severity'], ['site', 'Site'], ['program', 'Program'], ['month', 'Month']] as const;
export function IncidentReport({ from, to }: { from: string; to: string }) {
  const [by, setBy] = useState<string>('type'); const phone = useSize() === 'phone'; const name = BY.find(([k]) => k === by)![1];
  const q = useQuery({ queryKey: ['compliance', 'reports', 'incidents', by, from, to], queryFn: () => api<{ rows: Line[]; total: Omit<Line, 'name'>; note: string }>(`/api/compliance/reports/incidents?by=${by}&from=${from}&to=${to}`), enabled: Boolean(from && to) });
  const rows = q.data?.rows.length ? [...q.data.rows, { name: 'Total', ...q.data.total }] : [];
  const cells = (l: Line) => [l.name, l.total, l.open, l.serious, l.outside, l.due ? `${l.on_time} of ${l.due}` : 'None due', l.median_days ?? ''];
  const heads = [name, 'Reports', 'Open', 'Major or critical', 'Outside reports made', 'Outside reports on time', 'Median days to close'];
  // A small count, and everything worked out from it, stays out of a copy for somebody outside.
  const outside = () => { const any = q.data!.rows.some((r) => r.hidden); saveCsv(`Incidents by ${name.toLowerCase()}, small counts left out`, [name, 'Reports'], [...q.data!.rows.map((r) => [r.name, r.hidden ? 'Not shown' : r.total]), ['Total', q.data!.total.total > 0 && q.data!.total.total < 11 ? 'Not shown' : q.data!.total.total], ...(any ? [[q.data!.note]] : [])]); };
  return (
    <Section title="Incident reports" extra={<span className="l-flex l-mid l-g4"><Select size="small" aria-label="Count incidents by" value={by} onChange={setBy} options={BY.map(([value, label]) => ({ value, label: `By ${label.toLowerCase()}` }))} popupMatchSelectWidth={false} />
      <MoreActions items={[{ key: 'table', label: 'Export for staff', disabled: !rows.length, onClick: () => saveCsv(`Incidents by ${name.toLowerCase()}`, heads, rows.map(cells)) }, { key: 'outside', label: 'Export for someone outside the agency', disabled: !rows.length, onClick: outside }]} /></span>}>
      {phone && rows.length ? <Figures heads={heads} rows={rows.map(cells)} /> : <DataTable<Line> rowKey="name" loading={q.isLoading} pagination={false} dataSource={rows} opens={null} cards={['Reports', 'Major or critical', 'Median days to close']} locale={{ emptyText: 'No incident reports' }}
        columns={heads.map((title, i) => ({ title, render: (_: unknown, l: Line) => (i === 0 ? <strong>{l.name}</strong> : cells(l)[i]) }))} />}
      {q.error && <Button onClick={() => void q.refetch()}>Try again</Button>}
    </Section>
  );
}
