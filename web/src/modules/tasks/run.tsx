// Going through the day's tasks one after another. The run stays while a person works on the member or contact a task is about: a bar on
// every page says which task is open, and finishing or skipping it opens the next one. Precedents: HubSpot task queues, Salesforce sales cadences.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button } from 'antd';
import { useSyncExternalStore } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router';
import { api } from '../../lib/api';
import { useMeta } from '../../lib/meta';
import { Icon } from '../../ui/Icon';
import type { TaskRow } from './taskUtils';

const KEY = 'supportsync.task-run';
export interface Run { agency: string; user: string; ids: string[]; at: number; done: number }
let held: { text: string | null; run: Run | null } = { text: null, run: null }; const waiting = new Set<() => void>();
function read(): Run | null { const text = sessionStorage.getItem(KEY); if (text !== held.text) { try { held = { text, run: text ? (JSON.parse(text) as Run) : null }; } catch { held = { text, run: null }; } } return held.run; }
function put(run: Run | null) { if (run) sessionStorage.setItem(KEY, JSON.stringify(run)); else sessionStorage.removeItem(KEY); waiting.forEach((f) => f()); }
const tasks = (n: number) => `${n} ${n === 1 ? 'task' : 'tasks'}`;
const listen = (f: () => void) => { waiting.add(f); return () => { waiting.delete(f); }; };

/** The run of this person in this agency, with the ways to go on. */
export function useRun() {
  const { meta } = useMeta(); const { message } = App.useApp(); const navigate = useNavigate(); const kept = useSyncExternalStore(listen, read); const run = kept && kept.agency === meta.agency.id && kept.user === meta.user.id ? kept : null;
  const open = (id: string) => void navigate(`/tasks?task=${id}`);
  const start = (ids: string[]) => { if (!ids.length) return; put({ agency: meta.agency.id, user: meta.user.id, ids, at: 0, done: 0 }); open(ids[0]!); };
  const next = (finished: boolean) => {
    const now = read(); if (!now) return; const done = now.done + (finished ? 1 : 0); const at = now.at + 1;
    if (at < now.ids.length) { put({ ...now, at, done }); open(now.ids[at]!); return; }
    put(null); const left = now.ids.length - done; message.success(left ? `${tasks(done)} done, ${left} skipped` : `${tasks(done)} done`); void navigate('/tasks');
  };
  return { run, id: run?.ids[run.at] ?? null, start, next, stop: () => put(null) };
}

/** Shown on every page while a run is going, unless the task itself is open. */
export function RunBar() {
  const { run, id, next, stop } = useRun(); const { pathname } = useLocation(); const [params] = useSearchParams(); const { message } = App.useApp(); const client = useQueryClient();
  const task = useQuery({ queryKey: ['record', 'task', id], queryFn: () => api<TaskRow>(`/api/o/task/${id}`), enabled: Boolean(id), retry: false });
  if (!run || !id || (pathname === '/tasks' && params.get('task') === id)) return null;
  const finish = async () => { try { await api(`/api/o/task/${id}`, { method: 'PATCH', json: { status: 'done' } }); void client.invalidateQueries({ queryKey: ['records', 'task'] }); void client.invalidateQueries({ queryKey: ['tasks'] }); void client.invalidateQueries({ queryKey: ['activity'] }); const before = read(); const was = task.data?.status ?? 'open'; const subject = task.data?.subject ?? 'Task'; next(true);
    // One press finishes a task and moves on, so a wrong press can be taken back for a few seconds.
    const key = `run-done-${id}`; const undo = async () => { message.destroy(key); try { await api(`/api/o/task/${id}`, { method: 'PATCH', json: { status: was } }); void client.invalidateQueries({ queryKey: ['records', 'task'] }); void client.invalidateQueries({ queryKey: ['tasks'] }); void client.invalidateQueries({ queryKey: ['record', 'task', id] }); if (before) put(before); } catch (e) { message.error(e instanceof Error ? e.message : 'Could not reopen the task.'); } };
    void message.open({ key, type: 'success', duration: 8, content: <span>Completed: {subject} <Button type="link" size="small" onClick={() => void undo()}>Undo</Button></span> });
    } catch (e) { message.error(e instanceof Error ? e.message : 'Could not save.'); } };
  return (
    <section className="tk-run" aria-label="Task queue">
      <span className="tk-run-at">{run.at + 1} of {run.ids.length}</span>
      <Link to={`/tasks?task=${id}`}>{task.data?.subject ?? (task.error ? 'Task no longer open' : 'Task')}</Link>
      {/* Whose task it is, on every page: nobody finishes another person's task by mistake. */}
      {task.data?.member_id && !task.data.subject.includes(String((task.data as { _labels?: Record<string, string> })._labels?.member_id ?? '\u0000')) && <Link className="tk-run-who" to={`/o/member/${task.data.member_id}`}>{String((task.data as { _labels?: Record<string, string> })._labels?.member_id ?? 'Member')}</Link>}
      <span className="tk-run-do"><Button onClick={() => next(task.data?.status === 'done')}>{task.data?.status === 'done' ? 'Next task' : 'Skip'}</Button>{task.data && task.data.source !== 'workflow' && task.data.status !== 'done' && <Button onClick={() => void finish()}>Mark complete</Button>}<Button type="text" icon={<Icon name="close" />} aria-label="End task queue" onClick={stop} /></span>
    </section>
  );
}
