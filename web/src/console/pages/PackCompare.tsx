// Two versions of a setup pack beside each other, in words. Precedent: GitHub's compare view.
import { Drawer, Select, Space } from 'antd';
import { useState } from 'react';
import { DataTable } from '../../platform/DataTable';
import { Status, type Tone } from '../../ui/Page';
import { useConsole } from '../api';
import { QueryState } from '../bits';

interface Row { id: string; sectionLabel: string; label: string; what: 'Added' | 'Changed' | 'Removed'; lines: string[] }
const TONE: Record<Row['what'], Tone> = { Added: 'good', Changed: 'info', Removed: 'warn' };
export function ComparePanel({ packId, version, draft, onClose }: { packId: string; version: number; draft: boolean; onClose: () => void }) {
  const [from, setFrom] = useState(String(draft ? version : Math.max(1, version - 1))); const [to, setTo] = useState(draft ? 'draft' : String(version)); const options = [...(draft ? [{ value: 'draft', label: 'Draft' }] : []), ...Array.from({ length: version }, (_, n) => ({ value: String(version - n), label: `Version ${version - n}` }))];
  const q = useConsole<{ items: Row[] }>(['packs', packId, 'compare', from, to], `/api/console/packs/${packId}/compare?from=${from}&to=${to}`);
  return <Drawer open size={960} title="Compare versions" onClose={onClose}><Space wrap className="ss-gap-bottom"><Select aria-label="From" className="pc-pick" value={from} onChange={setFrom} options={options} /><span>to</span><Select aria-label="To" className="pc-pick" value={to} onChange={setTo} options={options} /></Space>
    <QueryState query={q}>{(d) => <DataTable<Row> rowKey="id" opens={null} size="small" pagination={{ pageSize: 50, hideOnSinglePage: true }} cards={['Change', 'Kind', 'Difference']} dataSource={d.items} locale={{ emptyText: 'No differences' }} columns={[{ title: 'Item', render: (_, r) => <strong>{r.label}</strong> }, { title: 'Kind', dataIndex: 'sectionLabel' }, { title: 'Change', render: (_, r) => <Status tone={TONE[r.what]}>{r.what}</Status> }, { title: 'Difference', render: (_, r) => r.lines.map((l, n) => <div key={n}>{l}</div>) }]} />}</QueryState></Drawer>;
}
