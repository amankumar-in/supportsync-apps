// Assigning a case's lead care manager. Follows the Salesforce owner assignment dialog and the Epic care team
// picker: each person with their caseload against capacity, time off and anything that stops the assignment, so the
// person assigning sees it before choosing. The server refuses what the rules refuse.
import { UserSwitchOutlined } from '@ant-design/icons';
import { App, Button, Modal, Skeleton, Typography, type TableColumnType } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { api, ApiError } from '../../../lib/api';
import { formatDate } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { useInvalidateRecords } from '../../../lib/records';
import type { RecordRow } from '../../../lib/types';
import { caseloadText, useWorkforce } from './shared';
import { DataTable } from '../../../platform/DataTable';
import { Notice, Status } from '../../../ui/Page';

interface Assignable { user_id: string; name: string; title: string | null; role: string; languages: string[]; /** Required training is missing: said, and never a reason to refuse. */ training: boolean; in_program: boolean | null; caseload: number; capacity: number | null; open_slots: number | null; over_capacity: boolean; away_until: string | null; blocked: string | null; warning: string | null }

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
      <Notice of={[problem && { tone: 'bad', title: problem }]} />
      {list.error ? <Notice of={[{ tone: 'bad', title: 'Could not load staff', why: (list.error as Error).message }]} /> : !list.data ? <Skeleton active /> : (
        <DataTable<Assignable> opens={null} size="small" rowKey="user_id" dataSource={list.data.people} pagination={list.data.people.length > 12 ? { pageSize: 12, showSizeChanger: false } : false} locale={{ emptyText: 'No staff' }} cards={[]} scroll={{ x: 'max-content' }}
          columns={([
            { title: 'Staff member', key: 'n', render: (_, p) => <><Link to={`/workforce/staff/${p.user_id}`} target="_blank">{p.name}</Link>{p.user_id === episode.care_manager_id ? <span className="wf-tag-gap"><Status tone="none">Current</Status></span> : null}<br /><Typography.Text type="secondary">{p.title ?? p.role}</Typography.Text></> },
            { title: 'Caseload', key: 'c', align: 'right', sorter: (a, b) => a.caseload - b.caseload, render: (_, p) => <span className={p.over_capacity ? 'wf-late' : undefined}>{caseloadText(p.caseload, p.capacity)}</span> },
            { title: 'Open slots', key: 'o', align: 'right', sorter: (a, b) => (a.open_slots ?? -1) - (b.open_slots ?? -1), render: (_, p) => p.open_slots ?? '' },
            { title: 'Languages', key: 'l', responsive: ['md'], render: (_, p) => p.languages.join(', ') },
            { title: 'Status', key: 's', render: (_, p) => (p.blocked ? <Status tone="bad">Blocked</Status> : p.away_until ? <Status tone="warn">Out until {formatDate(p.away_until)}</Status> : p.over_capacity ? <Status tone="warn">At capacity</Status> : p.warning ? <Status tone="warn">{p.training ? 'Training missing' : 'Credential expired'}</Status> : p.in_program === false && programStaffed ? <Status tone="none">Not in program</Status> : <Status tone="good">Available</Status>) },
            { title: 'Details', key: 'd', responsive: ['lg'], render: (_, p) => <Typography.Text type="secondary">{p.blocked ?? p.warning ?? ''}</Typography.Text> },
            { title: 'Actions', key: 'a', render: (_, p) => <Button size="small" disabled={Boolean(p.blocked) || p.user_id === episode.care_manager_id} loading={busy === p.user_id} onClick={() => void assign(p)}>Assign</Button> },
          ] as Array<TableColumnType<Assignable>>).filter((c) => !['o', 'l', 'd'].includes(String(c.key)) || list.data!.people.some((p) => (c.key === 'o' ? p.open_slots !== null : c.key === 'l' ? p.languages.length > 0 : Boolean(p.blocked ?? p.warning))))} />
      )}
    </Modal>
  );
}
