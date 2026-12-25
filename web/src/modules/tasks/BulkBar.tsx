// Acting on several selected tasks at once (Asana multi-select). The server applies its rules to each task on its
// own; what could not be changed is counted with its reason.
import { App, Button, Dropdown, Select } from 'antd';
import dayjs from 'dayjs';
import { api } from '../../lib/api';
import { DatePicker } from '../../platform/pickers';
import { useMeta } from '../../lib/meta';
import { searchBox } from '../../ui/Choose';
import type { TaskRow } from './taskUtils';

export function BulkBar({ tasks, sections, onMove, onDone, onClear }: {
  tasks: TaskRow[]; sections: Array<{ id: string; name: string }>; onMove: (ids: string[], sectionId: string) => Promise<void>; onDone: () => void; onClear: () => void;
}) {
  const { meta, can, picklist } = useMeta();
  const { message, modal } = App.useApp();
  const run = async (work: (t: TaskRow) => Promise<unknown>, done: (n: number) => string) => {
    const results = await Promise.allSettled(tasks.map(work));
    const failed = results.flatMap((r) => (r.status === 'rejected' ? [r.reason instanceof Error ? r.reason.message : 'Could not save.'] : []));
    onDone();
    if (!failed.length) { void message.success(done(tasks.length)); onClear(); return; }
    const reasons = [...new Set(failed)].slice(0, 3).join(' ');
    void message.warning(`${tasks.length - failed.length} changed, ${failed.length} not changed: ${reasons}`, 8);
  };
  const patch = (values: Record<string, unknown>, done: (n: number) => string) => run((t) => api(`/api/o/task/${t.id}`, { method: 'PATCH', json: values }), done);
  const n = (count: number) => (count === 1 ? '1 task' : `${count} tasks`);
  const people = meta.people.filter((p) => p.status === 'active').map((p) => ({ value: p.id, label: p.name }));
  if (!tasks.length) return null;
  return (
    <div className="tk-bulk" role="toolbar" aria-label="Selected tasks">
      <strong>{tasks.length} selected</strong>
      {can('task.edit') && (
        <>
          <Button size="small" onClick={() => void run(async (t) => { if (t.source === 'workflow') throw new Error('A workflow step is completed from the task itself.'); await api(`/api/o/task/${t.id}`, { method: 'PATCH', json: { status: 'done' } }); }, (c) => `${n(c)} completed`)}>Complete</Button>
          <DatePicker size="small" placeholder="Due date" format="MMM D, YYYY" value={null} onChange={(d) => { if (!d) return; const day = dayjs(d).format('YYYY-MM-DD'); let held = 0; void run(async (t) => { const saved = await api<{ due_date: string | null }>(`/api/o/task/${t.id}`, { method: 'PATCH', json: { due_date: day } }); if (saved.due_date?.slice(0, 10) !== day) held += 1; }, (c) => `Due date set on ${n(c)}${held ? `, ${held} held at the last day allowed` : ''}`); }} aria-label="Set due date" />
          <Select size="small" className="tk-bulk-pick" placeholder="Priority" value={null} onChange={(v: string) => void patch({ priority: v }, (c) => `Priority set on ${n(c)}`)} options={(picklist('priority')?.options ?? []).map((o) => ({ value: o.value, label: o.label }))} aria-label="Set priority" />
          <Select size="small" className="tk-bulk-pick" placeholder="Assign to" value={null} showSearch={searchBox(people.length)} onChange={(v: string) => void patch({ assignee_id: v }, (c) => `${n(c)} assigned`)} options={people} aria-label="Assign to" />
          {sections.length > 0 && (
            <Dropdown trigger={['click']} menu={{ items: sections.map((s) => ({ key: s.id, label: s.name })), onClick: ({ key }) => void onMove(tasks.map((t) => t.id), key).then(onClear) }}>
              <Button size="small">Move to</Button>
            </Dropdown>
          )}
        </>
      )}
      {can('task.delete') && (
        <Button size="small" danger onClick={() => modal.confirm({ title: `Delete ${n(tasks.length)}?`, content: 'They can be restored from Recently deleted.', okText: `Delete ${n(tasks.length)}`, okButtonProps: { danger: true },
          onOk: () => run(async (t) => { if (t.source === 'workflow') throw new Error('A workflow step cannot be deleted.'); await api(`/api/o/task/${t.id}`, { method: 'DELETE' }); }, (c) => `${n(c)} deleted`) })}>Delete</Button>
      )}
      <Button size="small" type="link" onClick={onClear}>Clear</Button>
    </div>
  );
}
