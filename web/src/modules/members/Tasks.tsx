// The place "Tasks" of a member: a line to add one, then what is open by how urgent it is, each with the circle that finishes it, and what is done as one row. A task opens in a panel over
// this place. The rows and what they can do are those of Tasks (modules/tasks/TaskRowView.tsx). Precedents: Asana's list of a project, and the To Dos of a patient in the benchmark EHR.
import { useQueryClient } from '@tanstack/react-query';
import { App, Button, Skeleton } from 'antd';
import { useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { api } from '../../lib/api';
import { useAsked } from '../../lib/asked';
import { agencyToday } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { useRecords } from '../../lib/records';
import type { RecordRow } from '../../lib/types';
import { PlaceActions } from '../../platform/Places';
import { RecordForm } from '../../platform/RecordForm';
import { Chips } from '../../ui/Cards';
import { Icon } from '../../ui/Icon';
import { MoreActions, Nothing, Panel } from '../../ui/Page';
import { CopyTask } from '../tasks/CopyTask';
import { QuickRow } from '../tasks/QuickRow';
import { TaskDrawer } from '../tasks/TaskDrawer';
import { TaskRowView, useTaskActions } from '../tasks/TaskRowView';
import { addDaysIso, compareTasks, isSafety, type TaskRow } from '../tasks/taskUtils';
import { useCase } from './case';
import { caseWithin, ListCase, useListCase } from './ListCase';
import '../../styles/tasks.css';
import '../../styles/member-contact.css';

const OPEN = ['open', 'in_progress', 'waiting'];
const GROUPS = [{ key: 'now', label: 'Now' }, { key: 'late', label: 'Late' }, { key: 'today', label: 'Today' }, { key: 'next', label: 'Next 7 days' }, { key: 'later', label: 'Later' }, { key: 'none', label: 'Without a day' }] as const;
const groupOf = (t: TaskRow, today: string): (typeof GROUPS)[number]['key'] => (isSafety(t) ? 'now' : !t.due_date ? 'none' : t.due_date < today ? 'late' : t.due_date === today ? 'today' : t.due_date <= addDaysIso(today, 7) ? 'next' : 'later');

export function MemberTasks({ member }: { member: RecordRow }) {
  const id = String(member.id); const { meta, can } = useMeta(); const { message } = App.useApp(); const client = useQueryClient(); const navigate = useNavigate(); const today = agencyToday(); const chosen = useListCase(id); const ep = useCase(id).data?.episode; const name = String(member.preferred_name || member.first_name || 'this member');
  const [params, setParams] = useSearchParams(); const opened = params.get('task'); const [asked, adding, startAdding] = useAsked('task'); const [who, setWho] = useState<'all' | 'mine' | 'nobody'>('all'); const [finished, setFinished] = useState(false); const [full, setFull] = useState(false); const [copying, setCopying] = useState<TaskRow | null>(null); const [focus, setFocus] = useState(0);
  const show = (task: string | null) => setParams((was) => { const next = new URLSearchParams(was); if (task) next.set('task', task); else next.delete('task'); return next; }, { replace: true });
  const actions = useTaskActions(show); const within = caseWithin(chosen); const mine = { field: 'member_id', op: 'eq' as const, value: id };
  const open = useRecords('task', { filters: [mine, { field: 'status', op: 'in', value: OPEN }], within, sort: [{ field: 'due_date', dir: 'asc' }], pageSize: 200 }, can('task.view'));
  const done = useRecords('task', { filters: [mine, { field: 'status', op: 'eq', value: 'done' }], within, sort: [{ field: 'completed_at', dir: 'desc' }], pageSize: finished ? 50 : 1 }, can('task.view'));
  // The address or the button asks for a new task: the line to write it in takes the focus, also when this place stood open already.
  useEffect(() => { if (asked) { setFocus((n) => n + 1); adding(); } }, [asked]); // eslint-disable-line react-hooks/exhaustive-deps
  const line = useRef<HTMLDivElement>(null); useEffect(() => { if (focus) line.current?.querySelector('input')?.focus(); }, [focus]);
  // The words beside the places and the next step follow what is done here.
  const state = (open.data?.records ?? []).map((t) => `${t.id}${String(t.due_date)}${String(t.status)}`).join(); const known = useRef<string | null>(null);
  useEffect(() => { if (!open.data) return; if (known.current !== null && known.current !== state) void client.invalidateQueries({ queryKey: ['case', id] }); known.current = state; }, [state, open.data, client, id]);
  if (!can('task.view')) return <Nothing title="Your role does not see tasks">An administrator can change that.</Nothing>;

  const all = [...((open.data?.records ?? []) as unknown as TaskRow[])].sort(compareTasks); const own = all.filter((t) => t.assignee_id === meta.user.id); const nobody = all.filter((t) => !t.assignee_id); const rows = who === 'mine' ? own : who === 'nobody' ? nobody : all; const late = (list: TaskRow[]) => list.some((t) => groupOf(t, today) === 'late');
  const mayAdd = can('task.create'); const values = { member_id: id, type: 'to_do', ...(ep && ep.stage !== 'closed' ? { episode_id: ep.id } : {}) };
  const remove = async (t: TaskRow) => { try { await api(`/api/o/task/${t.id}`, { method: 'DELETE' }); actions.refresh(); actions.undoable('Task deleted', () => void actions.restore([t.id])); } catch (e) { void message.error(e instanceof Error ? e.message : 'The task could not be deleted.'); } };
  const row = (t: TaskRow) => (
    <li key={t.id}><TaskRowView task={t} today={today} open={opened === t.id} onOpen={show} actions={actions} showAssignee trailing={<MoreActions label={`More for ${t.subject}`} items={[
      { key: 'o', label: 'Open', onClick: () => show(t.id) }, ...(can('task.edit') && t.assignee_id !== meta.user.id && t.status !== 'done' ? [{ key: 'me', label: 'Take it', onClick: () => { const before = t.assignee_id; void actions.patch(t, { assignee_id: meta.user.id }).then(() => actions.undoable('The task is yours', () => void actions.patch(t, { assignee_id: before }, 'Given back'))); } }] : []),
      ...(mayAdd ? [{ key: 'c', label: 'Copy', onClick: () => setCopying(t) }] : []), { key: 'q', label: 'Show in Tasks', onClick: () => void navigate(`/tasks?task=${t.id}`) },
      ...(can('task.delete') ? [{ type: 'divider' as const }, { key: 'd', label: 'Delete', danger: true, onClick: () => void remove(t) }] : []),
    ]} />} /></li>
  );
  const many = done.data?.total ?? 0;
  return (
    <div className="plc-stack mc-place mc-tasks">
      <PlaceActions>{mayAdd && <Button type="primary" icon={<Icon name="plus" />} onClick={startAdding}>Add task</Button>}</PlaceActions>
      <ListCase memberId={id} />
      {mayAdd && <section className="pg-panel mc-quick" aria-label="Add a task"><div ref={line}><QuickRow today={today} label={`Add task for ${name}`} values={values} onAdded={() => { actions.refresh(); line.current?.querySelector('input')?.focus(); }} /></div><p>Write it and press Enter. A day, a person or a priority can stand in it: “Call the pharmacy tomorrow @{meta.user.name.split(' ')[0]} !high”. <button type="button" className="mc-inline" onClick={() => setFull(true)}>Add one with all details</button></p></section>}
      {all.length > 0 && (own.length < all.length || nobody.length > 0) && <Chips label="Whose tasks" items={[{ key: 'all', label: 'All', count: all.length, late: late(all), on: who === 'all', onPick: () => setWho('all') }, { key: 'mine', label: 'Mine', count: own.length, late: late(own), on: who === 'mine', onPick: () => setWho('mine') }, ...(nobody.length ? [{ key: 'nobody', label: 'Unassigned', count: nobody.length, on: who === 'nobody', onPick: () => setWho('nobody') }] : [])]} />}
      {open.isLoading ? <Panel><Skeleton active paragraph={{ rows: 6 }} /></Panel>
        : open.error ? <Panel><Nothing title="The tasks could not be loaded" action={<Button onClick={() => void open.refetch()}>Try again</Button>}>{open.error.message}</Nothing></Panel>
          : !rows.length ? <Panel><Nothing title={all.length ? 'No task here' : `Nothing is open for ${name}`} action={all.length ? <Button onClick={() => setWho('all')}>Show all</Button> : undefined}>{!all.length && mayAdd ? 'Write the first task in the line above.' : null}</Nothing></Panel>
            : GROUPS.map((g) => { const list = rows.filter((t) => groupOf(t, today) === g.key); return list.length ? <Panel key={g.key} title={g.label} count={list.length} className={g.key === 'late' || g.key === 'now' ? 'is-late' : undefined}><ul className="mc-list">{list.map(row)}</ul></Panel> : null; })}
      {many > 0 && <Panel>
        <button type="button" className="cd-row mc-fold" aria-expanded={finished} onClick={() => setFinished(!finished)}><span className="cd-mark is-good"><Icon name="check" size={20} /></span><span className="cd-row-words"><b>Done</b><small>{finished ? 'Press the circle to open one again.' : 'What was finished for this member.'}</small></span><span className="cd-row-end">{many}</span><Icon name={finished ? 'up' : 'down'} size={16} className="cd-go" /></button>
        {finished && (done.isPlaceholderData ? <Skeleton active paragraph={{ rows: 3 }} /> : <ul className="mc-list">{((done.data?.records ?? []) as unknown as TaskRow[]).map(row)}</ul>)}
        {finished && many > 50 && <p className="mc-quiet">The 50 newest. The others are in the full list.</p>}
      </Panel>}
      <TaskDrawer taskId={opened} onClose={() => show(null)} onChanged={actions.refresh} onOpenTask={show} onDeleted={(t) => { show(null); actions.refresh(); actions.undoable('Task deleted', () => void actions.restore([t.id])); }} />
      {copying && <CopyTask task={copying} onClose={() => setCopying(null)} onCopied={() => { setCopying(null); actions.refresh(); }} />}
      {full && <RecordForm object="task" open title="Add task" defaults={{ ...values, status: 'open', assignee_id: meta.user.id }} defaultLabels={{ member_id: String(member._name ?? '') }} onClose={() => setFull(false)} onSaved={() => { setFull(false); actions.refresh(); }} />}
    </div>
  );
}
