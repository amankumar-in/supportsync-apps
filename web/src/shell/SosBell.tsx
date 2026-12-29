// Somebody may be in danger: the bell itself says it, and its panel holds who and what to do. No strip and no card stands over the pages.
// Precedent: the incoming incident of PagerDuty and Opsgenie, which rings until the person opens it and stays marked until somebody takes it on.
import { useQueries, useQueryClient } from '@tanstack/react-query';
import { App, Button, Dropdown, Input, Modal } from 'antd';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useNavigate } from 'react-router';
import { api } from '../lib/api';
import { agencyToday, dayIn, formatClock, formatDate } from '../lib/format';
import { useMeta } from '../lib/meta';
import { hideName, usePrivacy } from '../lib/privacy';
import { act } from '../modules/cards/data';
import { useMyCrises, type OpenCrisis } from '../modules/crisis/CrisisMark';
import { Drop } from '../ui/Drop';
import { Icon } from '../ui/Icon';

interface Notice { id: string; kind: string; link: string | null; read_at: string | null; created_at: string; member?: string }
/** One open danger as this person may know it. Never what kind: the panel can be opened beside another member. */
export interface Danger { task_id: string; name: string; since: string; on_it: string | null; on_me: boolean; may_close: boolean; call: string | null; link: string }

const taskOf = (n: Notice) => /[?&]task=([\w-]+)/.exec(n.link ?? '')?.[1] ?? null;

/** Every open danger of this person, newest first: their own urgent tasks, and those they were only told about (a supervisor is told without a task of their own). */
export function useDanger(items: Notice[] | undefined) {
  const [privacy] = usePrivacy(); const mine = useMyCrises().data?.crises;
  const told = (items ?? []).filter((n) => n.kind === 'crisis');
  const others = mine ? [...new Set(told.map(taskOf).filter((id): id is string => Boolean(id) && !mine.some((c) => c.task_id === id)))].slice(0, 10) : [];
  const asked = useQueries({ queries: others.map((id) => ({ queryKey: ['crisis', 'task', id], queryFn: () => act<{ crisis: OpenCrisis | null }>('get_crisis_of_task', { task_id: id }), refetchInterval: 60_000 })) });
  const noticeOf = (id: string) => told.find((n) => taskOf(n) === id);
  const entry = (c: OpenCrisis, name: string): Danger => ({ task_id: c.task_id, name, since: c.since, on_it: c.on_it, on_me: c.on_me, may_close: c.may_close, call: c.call, link: `/tasks?task=${c.task_id}` });
  const all = [
    ...(mine ?? []).map((c) => entry(c, (c.who && privacy ? hideName(c.who, c.first_name, c.last_name) : c.who) ?? noticeOf(c.task_id)?.member ?? 'Somebody')),
    ...asked.flatMap((q, i) => {
      const c = q.data?.crisis; const n = noticeOf(others[i]!);
      return c ? [entry({ ...c, task_id: others[i]! }, n?.member ?? 'Somebody')] : [];
    }),
  ].sort((a, b) => b.since.localeCompare(a.since));
  // One person, one line: two tasks about the same danger are not two dangers.
  const open = all.filter((d, i) => all.findIndex((x) => x.name === d.name && x.since === d.since) === i);
  // The bell stays marked while nobody is on it, or while this person is.
  const active = open.filter((d) => !d.on_it || d.on_me);
  const unseen = active.length ? told.filter((n) => !n.read_at).map((n) => n.id) : [];
  return { open, active, unseen };
}

const since = (at: string) => (dayIn(at) === agencyToday() ? formatClock(at) : formatDate(dayIn(at)));
const REASONS = ['A figure of speech', 'About something in the past', 'Nobody is in danger, I checked with them'];

function DangerRow({ d, onGo }: { d: Danger; onGo: () => void }) {
  const { can } = useMeta(); const { message } = App.useApp(); const client = useQueryClient(); const navigate = useNavigate(); const [other, setOther] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  const refresh = () => { void client.invalidateQueries({ queryKey: ['crisis'] }); void client.invalidateQueries({ queryKey: ['notifications'] }); };
  // Calling says that this person is on it, as the call on the task does.
  const take = () => { if (!d.on_me && can('task.edit')) void act('start_on_crisis', { task_id: d.task_id }).then(refresh).catch((e: unknown) => void message.error(e instanceof Error ? e.message : 'Not saved. Try again.')); };
  const wrong = async (reason: string) => {
    setBusy(true);
    try { await api(`/api/o/task/${d.task_id}`, { method: 'PATCH', json: { status: 'cancelled', cancel_reason: reason } }); void message.success('Closed as a false alarm'); setOther(null); refresh(); }
    catch (e) { if ((e as { code?: string }).code !== 'not_closed') void message.error(e instanceof Error ? e.message : 'Not saved. Try again.'); } finally { setBusy(false); }
  };
  const wrongly = d.may_close && can('task.cancel');
  return (
    <li>
      <p><b>{d.name}</b> may be in danger</p>
      <small>Since {since(d.since)} · {d.on_me ? 'you are on it' : d.on_it ? `${d.on_it} is on it` : 'nobody is on it yet'}</small>
      <div>
        {d.call && <Button type="primary" danger href={`tel:${d.call}`} icon={<Icon name="phone" />} onClick={take}>Call</Button>}
        <Button onClick={() => { onGo(); void navigate(d.link); }}>Open</Button>
        {wrongly && <Dropdown trigger={['click']} menu={{ items: [{ key: 'group', type: 'group', label: 'False alarm', children: [...REASONS, 'Other reason'].map((label) => ({ key: label, label })) }], onClick: ({ key }) => (key === 'Other reason' ? setOther('') : void wrong(key)) }}><Button type="text" loading={busy} aria-label={`More about ${d.name}: false alarm`} icon={<Icon name="more" size={20} />} /></Dropdown>}
      </div>
      <Modal open={other !== null} title="False alarm" okText="Close mark" okButtonProps={{ disabled: !other?.trim() }} confirmLoading={busy} onOk={() => void wrong(other!.trim())} onCancel={() => setOther(null)} width={480}>
        <Input.TextArea aria-label="Reason" placeholder="Reason" value={other ?? ''} onChange={(e) => setOther(e.target.value)} maxLength={250} autoSize={{ minRows: 2, maxRows: 5 }} />
      </Modal>
    </li>
  );
}

export function DangerRows({ dangers, onGo }: { dangers: Danger[]; onGo: () => void }) {
  if (!dangers.length) return null;
  return <ul className="sos-list" aria-label="People who may be in danger">{dangers.map((d) => <DangerRow key={d.task_id} d={d} onGo={onGo} />)}</ul>;
}

const watchPage = (on: () => void) => { document.addEventListener('visibilitychange', on); return () => document.removeEventListener('visibilitychange', on); };

/** The white bell on its crimson disc. It swings like a bell while `ringing`; the body and the clapper are the two parts of the bell of the bar. */
export function SosSign({ on, ringing, count }: { on: boolean; ringing: boolean; count: number }) {
  const sign = useRef<HTMLSpanElement>(null); const seen = useSyncExternalStore(watchPage, () => document.visibilityState === 'visible');
  const swing = ringing && seen;
  useEffect(() => {
    const el = sign.current; if (!el || !swing) return undefined; el.classList.add('is-ringing');
    return () => {
      // The swing that runs ends at the middle from wherever it is.
      const parts = [...el.querySelectorAll<SVGGElement>('g')].map((g) => [g, getComputedStyle(g).transform] as const);
      el.classList.remove('is-ringing');
      const time = parseFloat(getComputedStyle(el).getPropertyValue('--ss-motion-sos-rest')) * 1000 || 300;
      for (const [g, from] of parts) if (from !== 'none') g.animate([{ transform: from }, { transform: 'rotate(0deg)' }], { duration: time, easing: 'ease-out' });
    };
  }, [swing]);
  return (
    <span ref={sign} className={on ? `sos-sign is-on${count > 1 ? ' is-many' : ''}` : 'sos-sign'} aria-hidden="true">
      <svg viewBox="0 0 256 256" fill="currentColor">
        <g className="sos-body"><path d="M221.8,175.94C216.25,166.38,208,139.33,208,104a80,80,0,1,0-160,0c0,35.34-8.26,62.38-13.81,71.94A16,16,0,0,0,48,200H208a16,16,0,0,0,13.8-24.06ZM48,184c7.7-13.24,16-43.92,16-80a64,64,0,1,1,128,0c0,36.05,8.28,66.73,16,80Z" /></g>
        <g className="sos-clapper"><path d="M88.81,200a40,40,0,0,0,78.38,0H150.62a24,24,0,0,1-45.24,0Z" /></g>
      </svg>
      <em>{count}</em>
    </span>
  );
}

export const inDanger = (dangers: Danger[]) => (dangers.length > 1 ? `${dangers.length} people may be in danger` : dangers[0] ? `${dangers[0].name} may be in danger` : '');

/** Opening the panel is “seen”, for this person only. */
export const seeDanger = (ids: string[], done: () => void) => { if (ids.length) void api('/api/notifications/read', { json: { ids } }).then(done).catch(() => undefined); };

const useNotices = () => useQueries({ queries: [{ queryKey: ['notifications', 'all'], queryFn: () => api<{ items: Notice[]; unread: number }>('/api/notifications'), refetchInterval: 60_000 }] })[0].data?.items;

/** The tasks whose danger already stands in these rows, so that a page does not say it a second time. */
export const useDangerTasks = () => new Set(useDanger(useNotices()).open.map((d) => d.task_id));

/** The same rows on the page of all notifications, first over every filter of it. */
export function DangerHere() {
  const { open } = useDanger(useNotices());
  return <DangerRows dangers={open} onGo={() => undefined} />;
}

/** The bell for a page that has no bar of the app: it stands in that page’s own top line, only while there is danger. */
export function SosBell() {
  const client = useQueryClient(); const [open, setOpen] = useState(false);
  const { open: dangers, active, unseen } = useDanger(useNotices());
  if (!active.length && !open) return null;
  const see = (now: boolean) => { setOpen(now); if (now) seeDanger(unseen, () => void client.invalidateQueries({ queryKey: ['notifications'] })); };
  return (
    <Drop end title="Notifications" done="Close" open={open} onOpen={see} content={<div className="ss-notifications"><DangerRows dangers={dangers} onGo={() => setOpen(false)} />{!dangers.length && <p className="ss-quiet">No one is waiting now</p>}</div>}>
      <Button type="text" className="ss-sos sos-own" aria-label={`Notifications. ${inDanger(active)}`} icon={<SosSign on={active.length > 0} ringing={unseen.length > 0} count={active.length} />} />
    </Drop>
  );
}
