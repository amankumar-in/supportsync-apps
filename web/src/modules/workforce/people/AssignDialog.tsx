// Assigning a case's lead care manager. Follows the Salesforce owner assignment dialog and the Epic care team
// picker: each person with their caseload against capacity, time off and anything that stops the assignment, so the
// person assigning sees it before choosing. The server refuses what the rules refuse.
import { UserSwitchOutlined } from '@ant-design/icons';
import { Alert, App, Button, Modal, Skeleton, Tag, Typography , type TableColumnType } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { api, ApiError } from '../../../lib/api';
import { formatDate } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { useInvalidateRecords } from '../../../lib/records';
import type { RecordRow } from '../../../lib/types';
import { caseloadText, useWorkforce } from './shared';
import { DataTable } from '../../../platform/DataTable';

interface Assignable { user_id: string; name: string; title: string | null; role: string; languages: string[]; in_program: boolean | null; caseload: number; capacity: number | null; open_slots: number | null; over_capacity: boolean; away_until: string | null; blocked: string | null; warning: string | null }

export function AssignCareManager({ episode }: { episode: RecordRow }) {
  const { can } = useMeta();
  const [open, setOpen] = useState(false);
  if (!can('episode.edit') || episode.stage === 'closed') return null;
  return (
    <>
      <Button icon={<UserSwitchOutlined />} onClick={() => setOpen(true)}>{episode.care_manager_id ? 'Reassign care manager' : 'Assign care manager'}</Button>
      {open && <AssignModal episode={episode} onClose={() => setOpen(false)} />}
    </>
  );
}

function AssignModal({ episode, onClose }: { episode: RecordRow; onClose: () => void }) {
  const { message } = App.useApp();
  const invalidate = useInvalidateRecords();
  const list = useWorkforce<{ people: Assignable[] }>(`assignable${episode.program_id ? `?programId=${String(episode.program_id)}` : ''}`);
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  // "Not in program" means something only once the agency has put people in programs.
  const programStaffed = (list.data?.people ?? []).some((p) => p.in_program === true);
  const assign = async (person: Assignable) => {
    setBusy(person.user_id); setProblem(null);
    try {
      await api(`/api/o/episode/${String(episode.id)}`, { method: 'PATCH', json: { care_manager_id: person.user_id } });
      invalidate('episode');
      void message.success(`Assigned to ${person.name}`);
      onClose();
    } catch (e) { setProblem(e instanceof ApiError ? e.message : 'Could not assign care manager.'); } finally { setBusy(null); }
  };
  return (
    <Modal open title="Assign care manager" footer={null} onCancel={onClose} width={860} destroyOnHidden>
      {problem && <Alert className="ss-gap-bottom" type="error" showIcon title={problem} />}
      {list.error ? <Alert type="error" showIcon title="Could not load staff" description={(list.error as Error).message} /> : !list.data ? <Skeleton active /> : (
        <DataTable<Assignable> opens={null} size="small" rowKey="user_id" dataSource={list.data.people} pagination={list.data.people.length > 12 ? { pageSize: 12, showSizeChanger: false } : false} locale={{ emptyText: 'No staff' }} scroll={{ x: 'max-content' }}
          columns={([
            { title: 'Staff member', key: 'n', render: (_, p) => <><Link to={`/workforce/staff/${p.user_id}`} target="_blank">{p.name}</Link>{p.user_id === episode.care_manager_id ? <Tag variant="filled" className="wf-tag-gap">Current</Tag> : null}<br /><Typography.Text type="secondary">{p.title ?? p.role}</Typography.Text></> },
            { title: 'Caseload', key: 'c', align: 'right', sorter: (a, b) => a.caseload - b.caseload, render: (_, p) => <span className={p.over_capacity ? 'wf-late' : undefined}>{caseloadText(p.caseload, p.capacity)}</span> },
            { title: 'Open slots', key: 'o', align: 'right', sorter: (a, b) => (a.open_slots ?? -1) - (b.open_slots ?? -1), render: (_, p) => p.open_slots ?? '' },
            { title: 'Languages', key: 'l', responsive: ['md'], render: (_, p) => p.languages.join(', ') },
            { title: 'Status', key: 's', render: (_, p) => (p.blocked ? <Tag color="red" variant="filled">Blocked</Tag> : p.away_until ? <Tag color="gold" variant="filled">Out until {formatDate(p.away_until)}</Tag> : p.over_capacity ? <Tag color="orange" variant="filled">At capacity</Tag> : p.warning ? <Tag color="orange" variant="filled">Credential expired</Tag> : p.in_program === false && programStaffed ? <Tag variant="filled">Not in program</Tag> : <Tag color="green" variant="filled">Available</Tag>) },
            { title: 'Details', key: 'd', responsive: ['lg'], render: (_, p) => <Typography.Text type="secondary">{p.blocked ?? p.warning ?? ''}</Typography.Text> },
            { title: 'Actions', key: 'a', render: (_, p) => <Button size="small" type={p.blocked || p.over_capacity ? 'default' : 'primary'} disabled={Boolean(p.blocked) || p.user_id === episode.care_manager_id} loading={busy === p.user_id} onClick={() => void assign(p)}>Assign</Button> },
          ] as Array<TableColumnType<Assignable>>).filter((c) => !['o', 'l', 'd'].includes(String(c.key)) || list.data!.people.some((p) => (c.key === 'o' ? p.open_slots !== null : c.key === 'l' ? p.languages.length > 0 : Boolean(p.blocked ?? p.warning))))} />
      )}
    </Modal>
  );
}
