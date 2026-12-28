// One task for each case chosen in the list by case: for each case's own care manager, or for one person (MEMB-170). It stands in place of the general "Create tasks", which did the same twice.
import { App, Button } from 'antd';
import { useState } from 'react';
import { act } from '../../lib/act';
import { agencyToday } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { listEvery, useInvalidateRecords } from '../../lib/records';
import { TasksDialog } from '../../platform/list/Chosen';
import { Icon } from '../../ui/Icon';
import { registerBulkInstead } from '../registry';

registerBulkInstead('episode', ['tasks']);
/** As many as the server takes in one go. */
const PART = 200;

export function CaseTasks({ ids, onDone }: { ids: string[]; onDone: () => void }) {
  const { can, meta } = useMeta(); const invalidate = useInvalidateRecords(); const [open, setOpen] = useState(false);
  if (!can('task.create')) return null;
  const save = async (v: { subject: string; due_date: string | null; assign_to: string | null; description?: string }) => {
    const sum = { tasks: 0, assigned_to_you: 0 };
    const make = async (some: string[], who: string) => { for (let i = 0; i < some.length; i += PART) sum.tasks += (await act<{ tasks: number }>('create_record_tasks', { ...v, object: 'episode', ids: some.slice(i, i + PART), assign_to: who })).tasks; };
    if (v.assign_to) await make(ids, v.assign_to);
    else {
      // Whose case it is, is its care manager. A case without one goes to whoever makes the task.
      const cases: Array<{ id: string; care_manager_id?: unknown }> = []; for (let i = 0; i < ids.length; i += PART) cases.push(...(await listEvery('episode', { filters: [{ field: 'id', op: 'in', value: ids.slice(i, i + PART) }] })).records);
      const works = (id: unknown) => typeof id === 'string' && meta.people.some((p) => p.id === id && p.status === 'active'); const by = new Map<string, string[]>();
      for (const e of cases) { const who = works(e.care_manager_id) ? String(e.care_manager_id) : meta.user.id; if (!works(e.care_manager_id)) sum.assigned_to_you += 1; by.set(who, [...(by.get(who) ?? []), e.id]); }
      for (const [who, some] of by) await make(some, who);
    }
    invalidate('task'); return sum;
  };
  return (
    <>
      <Button size="small" type="text" icon={<Icon name="tasks" />} onClick={() => setOpen(true)}>Create tasks</Button>
      {open && <TasksDialog total={ids.length} owner="Care manager of each case" save={save} onClose={(done) => { setOpen(false); if (done) onDone(); }} />}
    </>
  );
}
/** The caseload as counts: how many cases by program, stage and care manager, and no member (MEMB-171). */
export function ExportCounts() {
  const { can } = useMeta(); const { message } = App.useApp();
  if (!can('data.export&task.export')) return null;
  const run = async () => {
    try {
      const { rows } = await act<{ rows: Array<{ program: string; stage: string; care_manager: string; cases: number }> }>('count_caseload', {});
      const cell = (v: unknown) => `"${String(v).replace(/^[=+\-@]/, "'$&").replace(/"/g, '""')}"`;
      const csv = [['Program', 'Stage', 'Care manager', 'Cases'], ...rows.map((r) => [r.program, r.stage, r.care_manager, r.cases])].map((l) => l.map(cell).join(',')).join('\r\n');
      const link = document.createElement('a'); link.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' })); link.download = `caseload-counts-${agencyToday()}.csv`; link.click(); URL.revokeObjectURL(link.href);
    } catch (e) { void message.error((e as Error).message); }
  };
  return <Button onClick={() => void run()}>Export counts</Button>;
}
