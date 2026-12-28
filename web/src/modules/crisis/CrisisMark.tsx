// The mark of a possible crisis: above a conversation and on a member it says who was told and whether somebody is on it. It stands until a person writes down what was done or calls it a false alarm.
// Precedent: the incident bar of PagerDuty (acknowledge, then resolve with a note) and the best practice alert of Epic, which closes with an action or a reason.
import { useQuery } from '@tanstack/react-query';
import { App, Button, Dropdown, Input, Modal, Space } from 'antd';
import { useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router';
import { api } from '../../lib/api';
import { agencyToday, dayIn, formatClock, formatDateTime, formatPhone } from '../../lib/format';
import { hideName, usePrivacy } from '../../lib/privacy';
import { useMeta } from '../../lib/meta';
import { taskHere } from '../../lib/member-places';
import { useSaidHere } from '../../lib/said-here';
import { answerDoneWith } from '../../lib/what-was-done';
import { Icon } from '../../ui/Icon';
import { Notice, type Situation } from '../../ui/Page';
import { act } from '../cards/data';

export interface OpenCrisis { task_id: string; mark: string; since: string; on_it: string | null; care_on_it: boolean; may_close: boolean; on_me: boolean; people: string[]; call: string | null }
export interface MyCrisis extends OpenCrisis { subject: string; who: string | null; person?: string; first_name: string | null; last_name: string | null }
const list = (names: string[]) => (names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0]);
const REASONS = ['A figure of speech', 'About something in the past', 'Nobody is in danger, I checked with them'];

function CrisisActions({ crisis, onChanged, inTask, record }: { crisis: OpenCrisis; onChanged: () => void; inTask?: boolean; record?: boolean }) {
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
  // On the member's own page the call and one more step stand open; closing it as false and its task are one press away, so that the page keeps one thing that leads.
  const more = [...(ends && can('task.cancel') ? [{ key: 'false', label: 'False alarm', children: alarm }] : []), { key: 'task', label: <Link to={on ? taskHere(on, task) : task}>Open task</Link> }];
  return (
    <Space wrap size={8}>
      {/* First the call. It also tells the others who is on it; after that, writing down what was done is the next step. */}
      {!mine && phone && <Button size="small" href={`tel:${crisis.call}`} type={crisis.on_it ? 'default' : 'primary'} icon={<Icon name="phone" />} onClick={() => { if (can('task.edit')) void take(); }}><span>Call<span className="cr-num"> {phone}</span></span></Button>}
      {!mine && (!crisis.on_it || (ends && !crisis.care_on_it)) && can('task.edit') && <Button size="small" type={phone ? 'default' : 'primary'} loading={busy === 'on'} onClick={() => void take()}>I’m on it</Button>}
      {ends && crisis.on_it && can('task.complete') && <Button size="small" type={mine ? 'primary' : 'default'} loading={busy === 'done'} onClick={() => void put('done', { status: 'done' }, 'Saved')}>Write what was done</Button>}
      {mine && phone && <Button size="small" href={`tel:${crisis.call}`} icon={<Icon name="phone" />}><span>Call<span className="cr-num"> {phone}</span></span></Button>}
      {!record && ends && can('task.cancel') && <Dropdown trigger={['click']} menu={{ items: alarm, onClick: ({ key }) => falsely(key) }}><Button size="small" loading={busy === 'wrong'}>False alarm <Icon name="down" size={12} /></Button></Dropdown>}
      {record && <Dropdown trigger={['click']} menu={{ items: more, onClick: ({ key }) => { if (key !== 'task') falsely(key); } }}><Button size="small" aria-label="More about this" icon={<Icon name="more" />} loading={busy === 'wrong'} /></Dropdown>}
      {!inTask && !record && <Link to={on ? taskHere(on, task) : task}>Open task</Link>}
      {closing}
    </Space>
  );
}

/** The line for a page's Notice. */
export const crisisLine = (crisis: OpenCrisis | null | undefined, onChanged: () => void, inTask?: boolean, record?: boolean): Situation | null => (crisis ? {
  tone: 'bad', title: `${crisis.mark}. ${crisis.on_it ? `${crisis.on_it} is on it` : 'Nobody has started yet'}`,
  why: `Raised ${dayIn(crisis.since) === agencyToday() ? `today, ${formatClock(crisis.since)}` : formatDateTime(crisis.since)}.${crisis.people.length ? ` ${list(crisis.people)} ${crisis.people.length === 1 ? 'has' : 'have'} the task.` : ''}`, action: <CrisisActions crisis={crisis} onChanged={onChanged} inTask={inTask} record={record} />,
} : null);

/** Whether the red line of a person in danger stands on this member's page. The page then keeps its other warnings inside or behind that line. */
export const useOpenCrisis = (memberId: string) => useQuery({ queryKey: ['crisis', memberId], queryFn: () => act<{ crisis: OpenCrisis | null }>('get_open_crisis', { member_id: memberId }), refetchInterval: 60_000 });

/** `hold`: the member has a safety hold, which is then said inside the red block and not on a line of its own. */
export function MemberCrisis({ memberId, hold }: { memberId: string; hold?: boolean }) {
  const q = useOpenCrisis(memberId); const line = crisisLine(q.data?.crisis, () => void q.refetch(), false, true);
  return <Notice of={[line && hold ? { ...line, why: <><b className="pg-notice-harm">Safety hold.</b>{line.why}</> } : line]} />;
}

/** In the task itself, above why it was made. */
export function TaskCrisis({ taskId, onChanged }: { taskId: string; onChanged: () => void }) {
  const q = useQuery({ queryKey: ['crisis', 'task', taskId], queryFn: () => act<{ crisis: OpenCrisis | null }>('get_crisis_of_task', { task_id: taskId }), refetchInterval: 60_000 });
  return <Notice of={[crisisLine(q.data?.crisis, () => { void q.refetch(); onChanged(); }, true)]} />;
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
