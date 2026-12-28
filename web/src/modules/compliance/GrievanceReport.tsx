// Grievances and appeals of a period, counted one way at a time, and the log as a file. Precedent: the grievance summary of a case management system.
import { useQuery } from '@tanstack/react-query';
import { Button, Select } from 'antd';
import { useState } from 'react';
import { api } from '../../lib/api';
import { useSaveRows } from '../../platform/save-rows';
import { DataTable } from '../../platform/DataTable';
import { MoreActions, Section } from '../../ui/Page';
import { useSize } from '../../ui/size';
import { Figures } from './Figures';
import { ExportLog } from './GrievanceLayout';

interface Line { name: string; grievances: number; appeals: number; open: number; ack_on_time: number; ack_due: number; decided_on_time: number; decided_due: number; median_days: number | null }
const BY = [['category', 'Category'], ['program', 'Program'], ['site', 'Site'], ['plan', 'Health plan'], ['outcome', 'Outcome'], ['decided_by', 'Decided by']] as const;
const share = (n: number, of: number) => (of ? `${Math.round((n / of) * 100)}% (${n} of ${of})` : 'None due');

export function GrievanceReport({ from, to }: { from: string; to: string }) {
  const save = useSaveRows(); const phone = useSize() === 'phone'; const [by, setBy] = useState<string>('category'); const [exporting, setExporting] = useState(false); const name = BY.find(([k]) => k === by)![1];
  const q = useQuery({ queryKey: ['compliance', 'reports', 'grievances', by, from, to], queryFn: () => api<{ rows: Line[]; total: Omit<Line, 'name'> }>(`/api/compliance/reports/grievances?by=${by}&from=${from}&to=${to}`), enabled: Boolean(from && to) });
  const rows = q.data?.rows.length ? [...q.data.rows, { name: 'Total', ...q.data.total }] : [];
  const cells = (l: Line) => [l.name, l.grievances, l.appeals, l.open, share(l.ack_on_time, l.ack_due), share(l.decided_on_time, l.decided_due), l.median_days ?? '—'];
  const heads = [name, 'Grievances', 'Appeals', 'Open', 'Acknowledged on time', 'Decided on time', 'Median days to decide'];
  return (
    <Section title="Grievances and appeals" extra={<span className="l-flex l-mid l-g4"><Select size="small" aria-label="Count by" value={by} onChange={setBy} options={BY.map(([value, label]) => ({ value, label: `By ${label.toLowerCase()}` }))} popupMatchSelectWidth={false} />
      {save && <MoreActions items={[{ key: 'table', label: 'Export this table', disabled: !rows.length, onClick: () => save(`Grievances by ${name.toLowerCase()}`, heads, rows.map(cells)) }, { key: 'log', label: 'Export grievance log', onClick: () => setExporting(true) }]} />}</span>}>
      {phone && rows.length ? <Figures heads={heads} rows={rows.map(cells)} /> : <DataTable<Line> rowKey="name" loading={q.isLoading} pagination={false} dataSource={rows} opens={null} cards={['Grievances', 'Appeals', 'Decided on time']} locale={{ emptyText: 'No grievances or appeals' }}
        columns={heads.map((title, i) => ({ title, align: i ? 'right' as const : undefined, render: (_: unknown, l: Line) => (i === 0 ? <strong>{l.name}</strong> : cells(l)[i]) }))} />}
      {exporting && <ExportLog from={from} to={to} onClose={() => setExporting(false)} />}
      {q.error && <Button onClick={() => void q.refetch()}>Try again</Button>}
    </Section>
  );
}
