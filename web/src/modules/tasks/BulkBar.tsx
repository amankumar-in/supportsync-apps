// Acting on several selected tasks at once (Asana multi-select). The server applies its rules to each task on its
// own; what could not be changed is counted with its reason.
import { App, Button, Dropdown, Select } from 'antd';
import dayjs from 'dayjs';
import { api } from '../../lib/api';
import { DatePicker } from '../../platform/pickers';
import { useMeta } from '../../lib/meta';
import { searchBox } from '../../ui/Choose';
import { Icon } from '../../ui/Icon';
import type { TaskRow } from './taskUtils';

export function BulkBar({ tasks, sections, onMove, onDone, onClear, phone }: {
  tasks: TaskRow[]; sections: Array<{ id: string; name: string }>; onMove: (ids: string[], sectionId: string) => Promise<void>; onDone: () => void; onClear: () => void; /** The bar of every list on a phone: it stands at the bottom, the count at the top. */ phone?: boolean;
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
  const complete = () => void run(async (t) => { if (t.source === 'workflow') throw new Error('A workflow step is completed from the task itself.'); await api(`/api/o/task/${t.id}`, { method: 'PATCH', json: { status: 'done' } }); }, (c) => `${n(c)} completed`);
  const dated = (size?: 'small') => <DatePicker size={size} placeholder="Due date" format="MMM D, YYYY" value={null} onChange={(d) => { if (d) void patch({ due_date: dayjs(d).format('YYYY-MM-DD') }, (c) => `Due date set on ${n(c)}`); }} aria-label="Set due date" />;
  const priorities = (picklist('priority')?.options ?? []).map((o) => ({ value: o.value, label: o.label }));
  const remove = () => modal.confirm({ title: `Delete ${n(tasks.length)}?`, content: 'They can be restored from Recently deleted.', okText: `Delete ${n(tasks.length)}`, okButtonProps: { danger: true },
    onOk: () => run(async (t) => { if (t.source === 'workflow') throw new Error('A workflow step cannot be deleted.'); await api(`/api/o/task/${t.id}`, { method: 'DELETE' }); }, (c) => `${n(c)} deleted`) });
  if (phone) {
    const more = [
      ...(can('task.edit') ? [
        { type: 'group' as const, label: 'Priority', children: priorities.map((p) => ({ key: `priority:${p.value}`, label: p.label })) },
        ...(sections.length ? [{ type: 'group' as const, label: 'Move to', children: sections.map((s) => ({ key: `move:${s.id}`, label: s.name })) }] : []),
        { type: 'group' as const, label: 'Assign to', children: people.map((p) => ({ key: `to:${p.value}`, label: p.label })) },
      ] : []),
      ...(can('task.delete') ? [{ key: 'delete', label: 'Delete', danger: true }] : []),
    ];
    const picked = (key: string) => {
      const [what, value] = key.split(/:(.*)/s);
      if (what === 'to') void patch({ assignee_id: value }, (c) => `${n(c)} assigned`);
      else if (what === 'priority') void patch({ priority: value }, (c) => `Priority set on ${n(c)}`);
      else if (what === 'move') void onMove(tasks.map((t) => t.id), value!).then(onClear);
      else remove();
    };
    return (
      <div className="ss-bulk-bar tk-bulk-phone" role="toolbar" aria-label="Selected tasks">
        <strong>{tasks.length} selected</strong>
        {can('task.edit') && <><Button type="text" icon={<Icon name="check" />} onClick={complete}>Complete</Button>{dated()}</>}
        {more.length > 0 && <Dropdown trigger={['click']} classNames={{ root: 'ss-sheet' }} menu={{ items: more, onClick: ({ key }) => picked(key) }}><Button type="text" icon={<Icon name="more" />} aria-label="More" /></Dropdown>}
      </div>
    );
  }
  return (
    <div className="tk-bulk" role="toolbar" aria-label="Selected tasks">
      <strong>{tasks.length} selected</strong>
      {can('task.edit') && (
        <>
          <Button size="small" onClick={complete}>Complete</Button>
          {dated('small')}
          <Select size="small" className="tk-bulk-pick" placeholder="Priority" value={null} onChange={(v: string) => void patch({ priority: v }, (c) => `Priority set on ${n(c)}`)} options={priorities} aria-label="Set priority" />
          <Select size="small" className="tk-bulk-pick" placeholder="Assign to" value={null} showSearch={searchBox(people.length)} onChange={(v: string) => void patch({ assignee_id: v }, (c) => `${n(c)} assigned`)} options={people} aria-label="Assign to" />
          {sections.length > 0 && (
            <Dropdown trigger={['click']} menu={{ items: sections.map((s) => ({ key: s.id, label: s.name })), onClick: ({ key }) => void onMove(tasks.map((t) => t.id), key).then(onClear) }}>
              <Button size="small">Move to</Button>
            </Dropdown>
          )}
        </>
      )}
      {can('task.delete') && (
        <Button size="small" danger onClick={remove}>Delete</Button>
      )}
      <Button size="small" type="link" onClick={onClear}>Clear</Button>
    </div>
  );
}
