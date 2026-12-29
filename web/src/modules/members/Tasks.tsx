// The place "Tasks" of a member (design/member-pages, tasks): at the left what is open, by how late it is, with what was finished this month below it, or everything that is done; at the
// right the open task, on a phone in a panel of its own. A circle finishes a task. Precedents: Asana's list of a project, and the To Dos of a patient in the benchmark EHR.
import { useQueryClient } from '@tanstack/react-query';
import { Button, Select, Skeleton } from 'antd';
import dayjs from 'dayjs';
import { Fragment, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useAsked } from '../../lib/asked';
import { agencyToday } from '../../lib/format';
import { memberAddress } from '../../lib/member-places';
import { useMeta } from '../../lib/meta';
import { useRecords } from '../../lib/records';
import type { RecordRow } from '../../lib/types';
import { PlaceActions } from '../../platform/Places';
import { Face } from '../../ui/Face';
import { Icon } from '../../ui/Icon';
import { Nothing, Panel } from '../../ui/Page';
import { useSize } from '../../ui/size';
import { TaskDrawer } from '../tasks/TaskDrawer';
import { useTaskActions } from '../tasks/TaskRowView';
import { addDaysIso, compareTasks, endsAlarm, isSafety, oneCallPerDanger, type TaskRow } from '../tasks/taskUtils';
import { useCase } from './case';
import { saidName } from './Head';
import { NewTask } from './NewTask';
import { caseWithin, ListCase, useListCase } from './ListCase';
import '../../styles/tasks.css';
import '../../styles/member.css';

const OPEN = ['open', 'in_progress', 'waiting'];
const GROUPS = [{ key: 'now', label: 'Now' }, { key: 'late', label: 'Late' }, { key: 'today', label: 'Today' }, { key: 'week', label: 'This week' }, { key: 'later', label: 'Later' }, { key: 'none', label: 'No due date' }] as const;
const groupOf = (t: TaskRow, today: string): (typeof GROUPS)[number]['key'] => (isSafety(t) ? 'now' : !t.due_date ? 'none' : t.due_date < today ? 'late' : t.due_date === today ? 'today' : t.due_date <= addDaysIso(today, 7) ? 'week' : 'later');
/** A day as a row says it. */
const dayWord = (day: string, today: string) => (day === today ? 'Today' : day === addDaysIso(today, 1) ? 'Tomorrow' : day === addDaysIso(today, -1) ? 'Yesterday' : dayjs(day).format(day.slice(0, 4) === today.slice(0, 4) ? 'MMM D' : 'MMM D, YYYY'));

export function MemberTasks({ member }: { member: RecordRow }) {
  const id = String(member.id); const { meta, can, personName } = useMeta(); const client = useQueryClient(); const today = agencyToday(); const chosen = useListCase(id); const ep = useCase(id).data?.episode; const name = String(member.preferred_name || member.first_name || 'this member');
  const size = useSize(); const phone = size === 'phone'; const beside = size === 'web';
  const [params, setParams] = useSearchParams(); const opened = params.get('task'); const [asked, adding] = useAsked('task'); const [who, setWho] = useState(''); const [tab, setTab] = useState<'open' | 'done'>('open'); const [full, setFull] = useState(false);
  const show = (task: string | null) => setParams((was) => { const next = new URLSearchParams(was); if (task) next.set('task', task); else next.delete('task'); return next; }, { replace: true });
  const actions = useTaskActions(show); const within = caseWithin(chosen); const mine = { field: 'member_id', op: 'eq' as const, value: id };
  const open = useRecords('task', { filters: [mine, { field: 'status', op: 'in', value: OPEN }], within, sort: [{ field: 'due_date', dir: 'asc' }], pageSize: 200 }, can('task.view'));
  const done = useRecords('task', { filters: [mine, { field: 'status', op: 'eq', value: 'done' }, ...(who && who !== 'nobody' ? [{ field: 'assignee_id', op: 'eq' as const, value: who }] : [])], within, sort: [{ field: 'completed_at', dir: 'desc' }], pageSize: 50 }, can('task.view'));
  // The address asks for a new task (the Add menu): the form opens once and leaves the address.
  useEffect(() => { if (asked) { setFull(true); adding(); } }, [asked]); // eslint-disable-line react-hooks/exhaustive-deps
  // The words beside the places and the next step follow what is done here.
  const state = (open.data?.records ?? []).map((t) => `${t.id}${String(t.due_date)}${String(t.status)}`).join(); const known = useRef<string | null>(null);
  useEffect(() => { if (!open.data) return; if (known.current !== null && known.current !== state) void client.invalidateQueries({ queryKey: ['case', id] }); known.current = state; }, [state, open.data, client, id]);
  if (!can('task.view')) return <Nothing title="Your role does not see tasks">An administrator can change that.</Nothing>;

  const all = [...((open.data?.records ?? []) as unknown as TaskRow[])].sort(compareTasks);
  const theirs = (t: TaskRow) => !who || (who === 'nobody' ? !t.assignee_id : t.assignee_id === who);
  const rows = oneCallPerDanger(all.filter(theirs), meta.user.id); const finished = ((done.data?.records ?? []) as unknown as TaskRow[]).filter(theirs);
  const completed = (t: TaskRow) => String(t.completed_at ?? '').slice(0, 10); const thisMonth = finished.filter((t) => completed(t).slice(0, 7) === today.slice(0, 7)).slice(0, 4);
  const people = [...new Set([...all, ...finished].map((t) => t.assignee_id).filter((x): x is string => Boolean(x)))];
  const mayAdd = can('task.create'); const values = { member_id: id, type: 'to_do', ...(ep && ep.stage !== 'closed' ? { episode_id: ep.id } : {}) };
  // Beside the list the first task stands open before anybody chose one.
  const at = opened ?? (beside ? (tab === 'open' ? rows[0]?.id : finished[0]?.id) ?? null : null);
  const face = (t: TaskRow) => (t.assignee_id ? <span className="mt-who" title={personName(t.assignee_id)}><Face name={personName(t.assignee_id)} size="small" /><span className="ss-sr-only">{personName(t.assignee_id)}</span></span> : <span className="mt-who"><span className="ss-sr-only">Unassigned</span></span>);
  const row = (t: TaskRow) => {
    const late = t.due_date && t.due_date < today; const said = String(t.description ?? '').split('\n')[0]!;
    const may = t.source === 'workflow' || (isSafety(t) ? endsAlarm(can) : can('task.complete'));
    return (
      <li key={t.id} className={at === t.id ? 'is-open' : undefined}>
        {may && !isSafety(t) ? <button type="button" className="mt-check" aria-label={`Complete ${t.subject}`} onClick={() => void actions.complete(t)} /> : <span className="mt-check is-none" aria-hidden />}
        <button type="button" className="mt-open" onClick={() => show(t.id)}>
          <b>{t.subject}</b>
          {phone ? <small className={late ? 'is-late' : 'l-cut'}>{late ? `Late since ${dayWord(t.due_date!, today).replace('Yesterday', 'yesterday')}` : [t.due_date && dayWord(t.due_date, today), said].filter(Boolean).join('. ')}</small> : said && <small className="l-cut">{said}</small>}
        </button>
        {face(t)}
        {!phone && <time className={late ? 'is-late' : undefined}>{t.due_date ? dayWord(t.due_date, today) : ''}</time>}
      </li>
    );
  };
  const past = (t: TaskRow) => (
    <li key={t.id} className={at === t.id ? 'is-done is-open' : 'is-done'}>
      {can('task.complete') ? <button type="button" className="mt-check is-on" aria-label={`Reopen ${t.subject}`} onClick={() => void actions.complete(t)}><Icon name="check" size={16} /></button> : <span className="mt-check is-on" aria-hidden><Icon name="check" size={16} /></span>}
      <button type="button" className="mt-open" onClick={() => show(t.id)}><span>{t.subject}</span></button>
      {!phone && face(t)}
      <time>{completed(t) ? dayWord(completed(t), today) : ''}</time>
    </li>
  );
  const count = done.data?.total ?? 0; const none = !all.length && !count && Boolean(open.data && done.data);
  const months = [...new Set(finished.map((t) => completed(t).slice(0, 7)))];
  const list = (
    <section className="pg-panel mt-card" aria-label="Tasks">
      <div className="mt-tools">
        <div className="mo-seg" role="group" aria-label="What to show">{(['open', 'done'] as const).map((k) => <button key={k} type="button" aria-pressed={tab === k} onClick={() => setTab(k)}>{k === 'open' ? `Open ${rows.length}` : `Done ${count}`}</button>)}</div>
        <Select aria-label="Whose tasks" variant="borderless" popupMatchSelectWidth={false} value={who} onChange={setWho} options={[{ value: '', label: 'Everyone' }, ...people.map((p) => ({ value: p, label: p === meta.user.id ? 'You' : personName(p) })), ...(all.some((t) => !t.assignee_id) ? [{ value: 'nobody', label: 'Unassigned' }] : [])]} />
      </div>
      {tab === 'open' ? <>
        {!rows.length && <p className="mt-none">{all.length ? 'No task here' : `Nothing is open for ${name}`}</p>}
        {GROUPS.map((g) => { const some = rows.filter((t) => groupOf(t, today) === g.key); return some.length ? <Fragment key={g.key}><h3 className={g.key === 'late' || g.key === 'now' ? 'is-late' : undefined}>{g.label}</h3><ul>{some.map(row)}</ul></Fragment> : null; })}
        {thisMonth.length > 0 && <><h3>Done in {dayjs(today).format('MMMM')}</h3><ul>{thisMonth.map(past)}</ul></>}
      </> : <>
        {!finished.length && <p className="mt-none">Nothing is done yet</p>}
        {months.map((m) => <Fragment key={m}><h3>{m ? dayjs(`${m}-01`).format(m.slice(0, 4) === today.slice(0, 4) ? 'MMMM' : 'MMMM YYYY') : 'Earlier'}</h3><ul>{finished.filter((t) => completed(t).slice(0, 7) === m).map(past)}</ul></Fragment>)}
        {count > 50 && <p className="mt-none"><Link to={memberAddress(id, 'tasks', 'rel-task-member_id')}>Every task</Link></p>}
      </>}
    </section>
  );
  return (
    <div className="plc-stack mt-place">
      <PlaceActions>{mayAdd && !none && <Button icon={<Icon name="plus" />} onClick={() => setFull(true)}>{phone ? 'Task' : 'New task'}</Button>}</PlaceActions>
      <ListCase memberId={id} />
      {open.isLoading ? <Panel><Skeleton active paragraph={{ rows: 6 }} /></Panel>
        : open.error ? <Panel><Nothing title="The tasks could not be loaded" action={<Button onClick={() => void open.refetch()}>Try again</Button>}>{open.error.message}</Nothing></Panel>
          : none ? <Panel><Nothing sign="tasks" title="No tasks yet" action={mayAdd && <Button onClick={() => setFull(true)}>Add task</Button>}>What has to be done for {name} shows here, with its day and who does it.</Nothing></Panel>
            : <div className={beside && at ? 'mt-two' : 'mt-two is-one'}>
              {list}
              {beside && at && <TaskDrawer pane drawn={{ member: saidName(member) ?? name }} taskId={at} onClose={() => show(null)} onChanged={actions.refresh} onOpenTask={show} onDeleted={(t) => { show(null); actions.refresh(); actions.undoable('Task deleted', () => void actions.restore([t.id])); }} />}
            </div>}
      {!beside && <TaskDrawer drawn={{ member: saidName(member) ?? name }} taskId={opened} onClose={() => show(null)} onChanged={actions.refresh} onOpenTask={show} onDeleted={(t) => { show(null); actions.refresh(); actions.undoable('Task deleted', () => void actions.restore([t.id])); }} />}
      {full && mayAdd && <NewTask memberId={id} memberName={String(member._name ?? '')} values={values} onClose={() => setFull(false)} onSaved={() => { setFull(false); actions.refresh(); }} />}
    </div>
  );
}
