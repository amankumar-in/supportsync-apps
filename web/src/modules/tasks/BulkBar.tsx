// Acting on several selected tasks at once (Asana multi-select). The server applies its rules to each task on its
// own; what could not be changed is counted with its reason.
import { App, Button, Dropdown, Select } from 'antd';
import dayjs from 'dayjs';
import { useEffect, type ReactNode } from 'react';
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
  // Escape ends the choice, unless it is closing a list, a calendar or a window.
  const chosen = tasks.length > 0;
  useEffect(() => {
    if (!chosen) return;
    const out = (e: KeyboardEvent) => { if (e.key === 'Escape' && !e.defaultPrevented && !(e.target as HTMLElement).closest('.ant-select, .ant-picker, .ant-dropdown, .ant-modal, .ant-drawer')) onClear(); };
    window.addEventListener('keydown', out); return () => window.removeEventListener('keydown', out);
  }, [chosen, onClear]);
  const run = async (work: (t: TaskRow) => Promise<unknown>, done: (n: number) => ReactNode) => {
    const results = await Promise.allSettled(tasks.map(work));
    const failed = results.flatMap((r) => (r.status === 'rejected' ? [r.reason instanceof Error ? r.reason.message : 'Could not save.'] : []));
    onDone();
    if (!failed.length) { void message.success(done(tasks.length) as never); onClear(); return; }
    const reasons = [...new Set(failed)].slice(0, 3).join(' ');
    void message.warning(`${tasks.length - failed.length} changed, ${failed.length} not changed: ${reasons}`, 8);
  };
  const patch = (values: Record<string, unknown>, done: (n: number) => string) => run((t) => api(`/api/o/task/${t.id}`, { method: 'PATCH', json: values }), done);
  const n = (count: number) => (count === 1 ? '1 task' : `${count} tasks`);
  const people = meta.people.filter((p) => p.status === 'active').map((p) => ({ value: p.id, label: p.name }));
  if (!tasks.length) return null;
  // As with one task, a wrong press can be taken back.
  const complete = () => {
    const before = tasks.map((t) => ({ id: t.id, status: String(t.status) })); const key = `bulk-done-${Date.now()}`;
    const undo = () => { message.destroy(key); void Promise.allSettled(before.map((t) => api(`/api/o/task/${t.id}`, { method: 'PATCH', json: { status: t.status } }))).then((r) => { onDone(); const failed = r.filter((x) => x.status === 'rejected').length; if (failed) void message.warning(`${n(failed)} could not be restored.`, 8); }); };
    void run(async (t) => { if (t.source === 'workflow') throw new Error('A workflow step is completed from the task itself.'); await api(`/api/o/task/${t.id}`, { method: 'PATCH', json: { status: 'done' } }); },
      (c) => ({ key, duration: 8, content: <span>{n(c)} completed <Button size="small" type="link" onClick={undo}>Undo</Button></span> }) as never);
  };
  return (
    <div className="tk-bulk" role="toolbar" aria-label="Selected tasks">
      <strong>{tasks.length} selected</strong>
      {can('task.edit') && (
        <>
          <Button size="small" onClick={complete}>Complete</Button>
          <DatePicker size="small" placeholder="Due date" format="MMM D, YYYY" value={null} onChange={(d) => { if (d) void patch({ due_date: dayjs(d).format('YYYY-MM-DD') }, (c) => `Due date set on ${n(c)}`); }} aria-label="Set due date" />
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
