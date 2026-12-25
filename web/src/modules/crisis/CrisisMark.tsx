// The mark of a possible crisis: above a conversation and on a member it says who was told and whether somebody is on it. It stands until a person writes down what was done or calls it a false alarm.
// Precedent: the incident bar of PagerDuty (acknowledge, then resolve with a note) and the best practice alert of Epic, which closes with an action or a reason.
import { useQuery } from '@tanstack/react-query';
import { App, Button, Dropdown, Input, Modal, Space, Tooltip } from 'antd';
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { api } from '../../lib/api';
import { formatDateTime, formatPhone, waited } from '../../lib/format';
import { hideName, usePrivacy } from '../../lib/privacy';
import { useMeta } from '../../lib/meta';
import { useSaidHere } from '../../lib/said-here';
import { answerDoneWith } from '../../lib/what-was-done';
import { Icon } from '../../ui/Icon';
import { Notice, type Situation } from '../../ui/Page';
import { act } from '../cards/data';

export interface OpenCrisis { task_id: string; kind: string | null; mark: string; since: string; on_it: string | null; on_me: boolean; told_me: boolean; people: string[]; call: string | null }
export interface MyCrisis extends OpenCrisis { subject: string; who: string | null; first_name: string | null; last_name: string | null }
const REASONS = ['A figure of speech', 'About something in the past', 'Nobody is in danger, I checked with them'];

function CrisisActions({ crisis, onChanged, inTask }: { crisis: OpenCrisis; onChanged: () => void; inTask?: boolean }) {
  useSaidHere([crisis.task_id]);
  const { message } = App.useApp(); const { meta, can } = useMeta(); const navigate = useNavigate(); const [busy, setBusy] = useState<string | null>(null); const [other, setOther] = useState<string | null>(null);
  const put = async (what: string, values: Record<string, unknown>, said: string) => {
    setBusy(what); try { await api(`/api/o/task/${crisis.task_id}`, { method: 'PATCH', json: values }); void message.success(said); setOther(null); onChanged(); }
    catch (e) { if ((e as { code?: string }).code !== 'not_closed') void message.error(e instanceof Error ? e.message : 'Not saved. Try again.'); } finally { setBusy(null); }
  };
  const mine = crisis.on_me; const phone = crisis.call ? formatPhone(crisis.call) : null; const take = () => put('on', { status: 'in_progress', assignee_id: meta.user.id }, 'The others see that you are on it');
  const wrong = (reason: string) => void put('wrong', { status: 'cancelled', cancel_reason: reason }, 'Closed as a false alarm');
  return (
    <Space wrap size={8}>
      {/* First the call. It also tells the others who is on it; after that, writing down what was done is the next step. */}
      {!mine && phone && <Button size="small" href={`tel:${crisis.call}`} type={crisis.on_it ? 'default' : 'primary'} icon={<Icon name="phone" />} onClick={() => { if (can('task.edit')) void take(); }}>Call {phone}</Button>}
      {!crisis.on_it && can('task.edit') && <Button size="small" type={phone ? 'default' : 'primary'} loading={busy === 'on'} onClick={() => void take()}>I’m on it</Button>}
      {crisis.on_it && can('task.complete') && <Button size="small" type={mine ? 'primary' : 'default'} loading={busy === 'done'} onClick={() => void put('done', { status: 'done' }, 'Saved')}>Write what was done</Button>}
      {mine && phone && <Button size="small" href={`tel:${crisis.call}`} icon={<Icon name="phone" />}>Call {phone}</Button>}
      {(!inTask || can('task.cancel')) && <Dropdown trigger={['click']} menu={{
        items: [
          ...(inTask ? [] : [{ key: 'task', label: 'Open task' }]),
          ...(can('task.cancel') ? [{ type: 'group' as const, key: 'false', label: 'False alarm', children: [...REASONS, 'Other reason'].map((label) => ({ key: label, label })) }] : []),
        ],
        onClick: ({ key }) => { if (key === 'task') void navigate(`/tasks?task=${crisis.task_id}`); else if (key === 'Other reason') setOther(''); else wrong(key); },
      }}><Button size="small" aria-label="More for this alarm" loading={busy === 'wrong'} icon={<Icon name="more" />} /></Dropdown>}
      <Modal open={other !== null} title="False alarm" okText="Close mark" okButtonProps={{ disabled: !other?.trim() }} confirmLoading={busy === 'wrong'} onOk={() => wrong(other!.trim())} onCancel={() => setOther(null)} width={480}>
        <Input.TextArea aria-label="Reason" placeholder="Reason" value={other ?? ''} onChange={(e) => setOther(e.target.value)} maxLength={250} autoSize={{ minRows: 2, maxRows: 5 }} />
      </Modal>
    </Space>
  );
}

/** How long nobody has started, or who has. The exact time is there for whoever points at it. */
function Standing({ crisis }: { crisis: OpenCrisis }) {
  const [, again] = useState(0); useEffect(() => { const t = window.setInterval(() => again((n) => n + 1), 30_000); return () => window.clearInterval(t); }, []);
  return <Tooltip title={`Raised ${formatDateTime(crisis.since)}`}><span className="cr-since">{crisis.on_it ? `${crisis.on_me ? 'You are' : `${crisis.on_it} is`} on it` : `Waiting ${waited(crisis.since)}`}</span></Tooltip>;
}
/** The line for a page's Notice. Who else was told is left out on a phone: the call is what matters there. */
export const crisisLine = (crisis: OpenCrisis | null | undefined, onChanged: () => void, inTask?: boolean): Situation | null => (crisis ? {
  tone: 'bad', title: crisis.mark, why: <><Standing crisis={crisis} />{crisis.people.length > 0 && <span className="cr-told">{crisis.told_me ? 'Also told' : 'Told'}: {crisis.people.join(', ')}</span>}</>, action: <CrisisActions crisis={crisis} onChanged={onChanged} inTask={inTask} />,
} : null);
/** The mark on this member's page, asked once for the notice and the head. */
export const useMemberCrisis = (memberId: string) => useQuery({ queryKey: ['crisis', memberId], queryFn: () => act<{ crisis: OpenCrisis | null }>('get_open_crisis', { member_id: memberId }), refetchInterval: 60_000 });
/** The alert of a screening that says the same as an open mark: the head does not repeat it while the mark stands. */
export const SAME_ALERT: Record<string, string> = { self: 'suicide_risk', others: 'harm_to_others_risk', abuse: 'safety_concern' };

export function MemberCrisis({ memberId }: { memberId: string }) {
  const q = useMemberCrisis(memberId);
  return <Notice of={[crisisLine(q.data?.crisis, () => void q.refetch())]} />;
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
  // Each person stands open with the number to call: nobody in danger waits behind "and 1 more".
  return (q.data?.crises ?? []).map((c) => { const line = crisisLine(c, () => void q.refetch())!; const who = c.who && (privacy ? hideName(c.who, c.first_name, c.last_name) : c.who); return <Notice key={c.task_id} of={[{ ...line, title: who ?? c.mark, why: <>{who && <span className="cr-kind">{/^Possible /.test(c.mark) ? <><span className="cr-maybe">Possible </span>{c.mark.slice(9)}</> : c.mark}</span>}{line.why}</> }]} />; });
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
