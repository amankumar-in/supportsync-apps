// Under the history of a record: which version of each setting it was made with and which one applies now (CUST-201). Opened when somebody asks why an old record looks different.
import { useQuery } from '@tanstack/react-query';
import { Skeleton } from 'antd';
import { act } from '../lib/act';
import { formatDate, formatDateTime } from '../lib/format';
import { Fold, Notice } from '../ui/Page';
import { DataTable } from './DataTable';

interface Applied {
  created_at: string; settings: Array<{ kind: string; item: string; label: string; first: number; first_at: string | null; now: number; now_at: string | null }>;
  workflows: Array<{ name: string; version: number; started_at: string; now: number | null; status: string }>; rules: Array<{ name: string; version: number; at: string; now: number }>;
}
interface Row { key: string; label: string; then: string; when: string | null; now: string }
const version = (n: number, at?: string | null) => (n ? `Version ${n}${at ? `, ${formatDate(at)}` : ''}` : 'Standard');

function Versions({ object, id }: { object: string; id: string }) {
  const q = useQuery({ queryKey: ['applied-setup', object, id], queryFn: () => act<Applied>('show_applied_setup', { object, id }) });
  if (q.error) return <Notice of={[{ tone: 'bad', title: q.error.message }]} />; if (!q.data) return <Skeleton active />;
  const d = q.data; const rows: Row[] = [
    ...d.workflows.map((w, i) => ({ key: `w${i}`, label: `Workflow: ${w.name}`, then: `Version ${w.version}`, when: w.started_at, now: w.status === 'active' ? `Version ${w.version}` : 'Ended' })),
    ...d.settings.map((s) => ({ key: `${s.kind}:${s.item}`, label: s.label, then: version(s.first, s.first_at), when: d.created_at, now: version(s.now, s.now_at) })),
    ...d.rules.map((r, i) => ({ key: `r${i}`, label: `Rule: ${r.name}`, then: `Version ${r.version}`, when: r.at, now: `Version ${r.now}` })),
  ];
  return <DataTable<Row> opens={null} size="small" rowKey="key" dataSource={rows} pagination={false} cards={['Applied', 'Now']} locale={{ emptyText: 'Standard setup, never changed' }} columns={[
    { title: 'Setting', key: 'label', render: (_, r) => <strong>{r.label}</strong> },
    { title: 'Applied', key: 'then', render: (_, r) => <>{r.then}{r.when && <div className="ss-quiet">{formatDateTime(r.when)}</div>}</> },
    { title: 'Now', key: 'now', render: (_, r) => r.now },
  ]} />;
}
export const AppliedSetup = (p: { object: string; id: string }) => <Fold title="Setup versions" summary="Page layout, fields, lists, workflow and rules that applied to this record"><Versions {...p} /></Fold>;
