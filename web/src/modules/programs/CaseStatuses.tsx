// The case statuses of one program: what each counts as for the state, and where a case may go from it (MEMB-145). The statuses themselves are the agency's list in Setup.
import { useQuery } from '@tanstack/react-query';
import { Button, Form, Select, Skeleton } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { DataTable } from '../../platform/DataTable';
import { Nothing } from '../../ui/Page';
import { act } from '../cards/data';
import { Ask } from './Ask';

interface Row { in_stage: string | null; status: string; label: string; engagement: string | null; next: string[] }
interface View { statuses: Row[]; engagement: Array<{ value: string; label: string }>; can_edit: boolean }

export function CaseStatuses({ programId }: { programId: string }) {
  const [open, setOpen] = useState<Row | null>(null);
  const q = useQuery({ queryKey: ['program', programId, 'case-statuses'], queryFn: () => act<View>('show_case_statuses', { program_id: programId }) }); const d = q.data;
  if (q.isLoading) return <Skeleton active paragraph={{ rows: 4 }} />;
  if (q.error || !d) return <Nothing title="Case statuses could not be loaded." action={<Button onClick={() => void q.refetch()}>Try again</Button>} />;
  const name = (v: string) => d.statuses.find((s) => s.status === v)?.label ?? v;
  return (
    <>
      <DataTable<Row> rowKey="status" dataSource={d.statuses} pagination={false} opens={d.can_edit ? { run: setOpen } : null} cards={['Counts to the state as']} locale={{ emptyText: <Nothing title="No case statuses" /> }} columns={[
        { title: 'Status', key: 'label', render: (_, r) => <b>{r.label}</b> },
        ...(d.statuses.some((s) => s.in_stage) ? [{ title: 'Stage', key: 'stage', render: (_: unknown, r: Row) => r.in_stage ?? <span className="pr-quiet">Any stage</span> }] : []),
        { title: 'Counts to the state as', key: 'engagement', render: (_, r) => d.engagement.find((e) => e.value === r.engagement)?.label ?? <span className="pr-quiet">Engagement stays as it is</span> },
        { title: 'Can change to', key: 'next', render: (_, r) => (r.next.length ? r.next.map(name).join(', ') : <span className="pr-quiet">Any status</span>) },
      ]} />
      {d.can_edit && <p><Link to="/setup/lists/episode_sub_status">Add or rename statuses</Link></p>}
      {open && (
        <Ask title={open.label} ok="Save" done="Saved" onClose={() => setOpen(null)} initial={{ engagement: open.engagement ?? undefined, next: open.next }}
          run={(v) => act('set_case_status', { program_id: programId, status: open.status, engagement: (v.engagement as string | undefined) ?? null, next: (v.next as string[] | undefined) ?? [] })}>
          <Form.Item name="engagement" label="Counts to the state as"><Select allowClear placeholder="Engagement stays as it is" options={d.engagement} /></Form.Item>
          <Form.Item name="next" label="Can change to" extra="Leave empty to allow any status."><Select mode="multiple" allowClear placeholder="Any status" options={d.statuses.filter((s) => s.status !== open.status).map((s) => ({ value: s.status, label: s.label }))} /></Form.Item>
        </Ask>
      )}
    </>
  );
}
