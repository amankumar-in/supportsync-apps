// The mark of a possible crisis: above a conversation and on a member it says who was told and whether somebody is on it. It stands until a person writes down what was done or calls it a false alarm.
// Precedent: the incident bar of PagerDuty (acknowledge, then resolve with a note) and the best practice alert of Epic, which closes with an action or a reason.
import { useQuery } from '@tanstack/react-query';
import { App, Button, Dropdown, Input, Modal, Space } from 'antd';
import { useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router';
import { api } from '../../lib/api';
import { agencyToday, dayIn, formatClock, formatDateTime, formatPhone, fromNow } from '../../lib/format';
import { hideName, usePrivacy } from '../../lib/privacy';
import { useMeta } from '../../lib/meta';
import { taskHere } from '../../lib/member-places';
import { useSaidHere } from '../../lib/said-here';
import { answerDoneWith } from '../../lib/what-was-done';
import { Icon } from '../../ui/Icon';
import { useSize } from '../../ui/size';
import { Band } from '../../ui/Cards';
import { Notice, type Situation } from '../../ui/Page';
import { act } from '../cards/data';

export interface OpenCrisis { task_id: string; mark: string; since: string; on_it: string | null; care_on_it: boolean; may_close: boolean; on_me: boolean; people: string[]; /** The reason in the person's own words, where whoever asks may read them. */ why?: string | null; /** How it came: "Text", "Answer on a form". */ from?: string | null; /** The reason stands in a restricted answer; `read_at` where this person may read it. */ closed_reason?: boolean; read_at?: string | null; call: string | null }
export interface MyCrisis extends OpenCrisis { subject: string; who: string | null; person?: string; first_name: string | null; last_name: string | null }
const list = (names: string[]) => (names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0]);
const REASONS = ['A figure of speech', 'About something in the past', 'Nobody is in danger, I checked with them'];

function CrisisActions({ crisis, onChanged, inTask, record, name, slim }: { crisis: OpenCrisis; onChanged: () => void; inTask?: boolean; /** On the member's own page: at most two buttons; closing it as false is in the task, which the title opens. */ record?: boolean; name?: string; slim?: boolean }) {
  useSaidHere([crisis.task_id]); const on = /^\/o\/member\/([^/]+)$/.exec(useLocation().pathname)?.[1]; const task = `/tasks?task=${crisis.task_id}`;
  const { message } = App.useApp(); const { can } = useMeta(); const [busy, setBusy] = useState<string | null>(null); const [other, setOther] = useState<string | null>(null);
  const put = async (what: string, values: Record<string, unknown>, said: string) => {
    setBusy(what); try { await api(`/api/o/task/${crisis.task_id}`, { method: 'PATCH', json: values }); void message.success(said); setOther(null); onChanged(); }
    catch (e) { if ((e as { code?: string }).code !== 'not_closed') void message.error(e instanceof Error ? e.message : 'Not saved. Try again.'); } finally { setBusy(null); }
  };
  const mine = crisis.on_me; const phone = crisis.call ? formatPhone(crisis.call) : null; const ends = crisis.may_close;
  // Whoever has no task for it gets one of their own, so that nobody loses theirs.
  const take = async () => { setBusy('on'); try { await act('start_on_crisis', { task_id: crisis.task_id }); void message.success('The others see that you are on it'); onChanged(); } catch (e) { void message.error(e instanceof Error ? e.message : 'Not saved. Try again.'); } finally { setBusy(null); } };
  const wrong = (reason: string) => void put('wrong', { status: 'cancelled', cancel_reason: reason }, 'Closed as a false alarm');
  const closing = <Modal open={other !== null} title="False alarm" okText="Close mark" okButtonProps={{ disabled: !other?.trim() }} confirmLoading={busy === 'wrong'} onOk={() => wrong(other!.trim())} onCancel={() => setOther(null)} width={480}>
    <Input.TextArea aria-label="Reason" placeholder="Reason" value={other ?? ''} onChange={(e) => setOther(e.target.value)} maxLength={250} autoSize={{ minRows: 2, maxRows: 5 }} />
  </Modal>;
  const alarm = [...REASONS, 'Other reason'].map((label) => ({ key: label, label })); const falsely = (key: string) => setOther(key === 'Other reason' ? '' : key);
  const small = useSize() === 'phone';
  if (record) {
    // The number itself where a computer may not call; on a phone the name. In a slim line on a phone only the first of them has room.
    const call = phone && <Button key="call" href={`tel:${crisis.call}`} type="primary" danger={!crisis.on_it || mine} icon={<Icon name="phone" />} onClick={() => { if (!mine && can('task.edit')) void take(); }}>{small && slim ? 'Call' : small && name ? `Call ${name}` : `Call ${phone}`}</Button>;
    const on_it = !mine && (!crisis.on_it || (ends && !crisis.care_on_it)) && can('task.edit') && <Button key="on" type={phone ? 'default' : 'primary'} danger={!phone} loading={busy === 'on'} onClick={() => void take()}>I’m on it</Button>;
    const done = ends && crisis.on_it && can('task.complete') && <Button key="done" type={mine && !phone ? 'primary' : 'default'} loading={busy === 'done'} onClick={() => void put('done', { status: 'done' }, 'Saved')}>Write what was done</Button>;
    const all = [on_it, done, call].filter(Boolean); return <>{slim && small ? all.slice(-1) : all}</>;
  }
  const size = inTask ? 'middle' : 'small';
  return (
    <Space wrap size={8} className={inTask ? 'tk-danger-do' : undefined}>
      {/* First the call. It also tells the others who is on it; after that, writing down what was done is the next step. */}
      {!mine && phone && <Button size={size} href={`tel:${crisis.call}`} type={crisis.on_it ? 'default' : 'primary'} icon={<Icon name="phone" />} onClick={() => { if (can('task.edit')) void take(); }}><span>Call<span className="cr-num"> {phone}</span></span></Button>}
      {!mine && (!crisis.on_it || (ends && !crisis.care_on_it)) && can('task.edit') && <Button size={size} type={phone ? 'default' : 'primary'} loading={busy === 'on'} onClick={() => void take()}>I’m on it</Button>}
      {ends && crisis.on_it && can('task.complete') && <Button size={size} type={mine ? 'primary' : 'default'} loading={busy === 'done'} onClick={() => void put('done', { status: 'done' }, 'Saved')}>Write what was done</Button>}
      {mine && phone && <Button size={size} href={`tel:${crisis.call}`} icon={<Icon name="phone" />}><span>Call<span className="cr-num"> {phone}</span></span></Button>}
      {ends && can('task.cancel') && <Dropdown trigger={['click']} menu={{ items: alarm, onClick: ({ key }) => falsely(key) }}><Button size={size} loading={busy === 'wrong'}>False alarm <Icon name="down" size={12} /></Button></Dropdown>}
      {!inTask && <Link to={on ? taskHere(on, task) : task}>Open task</Link>}
      {closing}
    </Space>
  );
}

/** The line for a page's Notice. */
export const crisisLine = (crisis: OpenCrisis | null | undefined, onChanged: () => void, inTask?: boolean): Situation | null => (crisis ? {
  tone: 'bad', title: `${crisis.mark}. ${crisis.on_it ? `${crisis.on_it} is on it` : 'Nobody has started yet'}`,
  why: `Raised ${dayIn(crisis.since) === agencyToday() ? `today, ${formatClock(crisis.since)}` : formatDateTime(crisis.since)}.${crisis.people.length ? ` ${list(crisis.people)} ${crisis.people.length === 1 ? 'has' : 'have'} the task.` : ''}`, action: <CrisisActions crisis={crisis} onChanged={onChanged} inTask={inTask} />,
} : null);

/** Whether the red line of a person in danger stands on this member's page. The page then keeps its other warnings inside or behind that line. */
export const useOpenCrisis = (memberId: string) => useQuery({ queryKey: ['crisis', memberId], queryFn: () => act<{ crisis: OpenCrisis | null }>('get_open_crisis', { member_id: memberId }), refetchInterval: 60_000 });

/** On the member's own page: what it is, why and since when, whether somebody is on it, and the call. On every place but the first it is one line (docs/design-rules.md, section 15). */
export function MemberCrisis({ memberId, name, slim, hold }: { memberId: string; /** What the member is called. */ name: string; slim?: boolean; /** What a safety hold means for this member, said here and not a second time. */ hold?: string | null }) {
  const q = useOpenCrisis(memberId); const c = q.data?.crisis; const small = useSize() === 'phone'; if (!c) return null;
  const at = (dayIn(c.since) === agencyToday() ? `today ${formatClock(c.since)}` : formatDateTime(c.since)).replace(`, ${agencyToday().slice(0, 4)}`, ','); const nobody = <span className="is-late">Nobody is on it yet</span>; const who = c.on_it ? <span>{c.on_me ? 'You are on it' : `${c.on_it} is on it`}</span> : nobody;
  // Words that this person may not read are not hinted at: the line says how it came, and the title opens the task.
  const why = c.why ?? null; const from = c.from?.replace(/^\w+ assessment$/i, 'Assessment'); const where = from ? `${from}, ${at}` : `Since ${at}`; const task = taskHere(memberId, `/tasks?task=${c.task_id}`); const actions = <CrisisActions crisis={c} onChanged={() => void q.refetch()} record name={name} slim={slim} />;
  const harm = hold && <b className="is-late">Safety hold: {hold}.</b>;
  if (slim) return <Band slim title={c.mark} to={task} actions={actions}><span className="cd-now-why">{why ?? (c.closed_reason ? 'The reason is private' : null) ?? from ?? `Since ${at}`}</span> {who}</Band>;
  return <Band title={c.mark} to={task} actions={actions} foot={<>{harm} {who}{c.on_it ? '.' : <>. {c.call && 'Calling puts your name on it.'}</>}</>}>{why && <span className="cd-now-why">{why}</span>}{!why && c.closed_reason && <span className="cd-now-why">The reason is private. {c.read_at ? <><Link to={c.read_at}>Read the answer</Link>.</> : 'Only staff who may open restricted records can read it.'} </span>}{why && !small ? ` (${where.charAt(0).toLowerCase()}${where.slice(1)})` : <span className="cd-now-where">{where}</span>}</Band>;
}

/** The mark of one task. The drawer asks it too: while the mark stands, closing the task is written down in the notice and not ticked off. */
export const useTaskCrisis = (taskId: string | null, on: boolean) => useQuery({ queryKey: ['crisis', 'task', taskId], queryFn: () => act<{ crisis: OpenCrisis | null }>('get_crisis_of_task', { task_id: taskId! }), refetchInterval: 60_000, enabled: Boolean(taskId) && on });
/** In the task itself, above why it was made. `speaks`: the member's language, which has to be known before the call starts. */
export function TaskCrisis({ taskId, speaks, hold, onChanged }: { taskId: string; speaks?: string; /** Why there is no number to press. */ hold?: boolean; onChanged: () => void }) {
  const q = useTaskCrisis(taskId, true); const c = q.data?.crisis; const line = crisisLine(c, () => { void q.refetch(); onChanged(); }, true);
  // Whoever is on it stands in the title and is not named again.
  const told = c ? c.people.filter((name) => name !== c.on_it) : [];
  return <Notice of={[c && line && { ...line, why: <><span>Raised {fromNow(c.since)}, {formatDateTime(c.since)}.{told.length ? ` ${list(told)} ${told.length === 1 ? 'has' : 'have'} an urgent task.` : ''}</span>{hold && <strong className="tk-danger-speaks"><Icon name="shield" />Safety hold</strong>}{speaks && <strong className="tk-danger-speaks"><Icon name="translate" />{speaks}</strong>}</> }]} />;
}

/** The people this person has an urgent task for. */
export const useMyCrises = () => { const { can } = useMeta(); return useQuery({ queryKey: ['crisis', 'mine'], queryFn: () => act<{ crises: MyCrisis[] }>('list_my_open_crises', {}), refetchInterval: 60_000, enabled: can('task.view') }); };
/** On top of Home, above visits and late work: whoever got an urgent task sees the person first. */
export function MyDanger() {
  const [privacy] = usePrivacy(); const q = useMyCrises();
  // A task about a restricted answer names nobody in its subject: the box says whom it is about, or nobody could tell whom to call.
  const named = (c: { subject: string; who: string | null }) => (c.who && !c.subject.includes(c.who) ? `${c.who}: ${c.subject}` : c.subject);
  return <Notice of={(q.data?.crises ?? []).map((c) => ({
    ...crisisLine(c, () => void q.refetch())!, title: privacy ? hideName(named(c), c.first_name, c.last_name) : named(c),
    why: `${c.on_it ? `${c.on_it} is on it` : 'Nobody has started yet'}. Raised ${formatDateTime(c.since)}.${c.people.length > 1 ? ` ${list(c.people)} have an urgent task.` : ''}`,
  }))} />;
}

/** One dialog in the shell for every place that can close such a task. */
export function WhatWasDone() {
  const [text, setText] = useState<string | null>(null); const answer = useRef<((words: string | null) => void) | null>(null);
  useEffect(() => { answerDoneWith(() => new Promise((resolve) => { answer.current = resolve; setText(''); })); return () => answerDoneWith(null); }, []);
  const finish = (words: string | null) => { setText(null); answer.current?.(words); answer.current = null; };
  return (
    <Modal open={text !== null} title="What was done?" okText="Save and close" okButtonProps={{ disabled: !text?.trim() }} onOk={() => finish(text!.trim())} onCancel={() => finish(null)} width={520} zIndex={1150}>
      <Input.TextArea aria-label="What was done" placeholder="Whom you reached, how they are, and what happens next" value={text ?? ''} onChange={(e) => setText(e.target.value)} maxLength={2000} autoSize={{ minRows: 4, maxRows: 10 }} />
      <p className="ss-quiet">This closes the urgent tasks of everybody who was told.</p>
    </Modal>
  );
}
