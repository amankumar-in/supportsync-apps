// The mark of a possible crisis: above a conversation and on a member it says who was told and whether somebody is on it. It stands until a person writes down what was done or calls it a false alarm.
// Precedent: the incident bar of PagerDuty (acknowledge, then resolve with a note) and the best practice alert of Epic, which closes with an action or a reason.
import { useQuery } from '@tanstack/react-query';
import { App, Button, Dropdown, Input, Modal, Space } from 'antd';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { api } from '../../lib/api';
import { formatDate, formatDateTime } from '../../lib/format';
import { hideName, usePrivacy } from '../../lib/privacy';
import { useMeta } from '../../lib/meta';
import { answerDoneWith } from '../../lib/what-was-done';
import { Icon } from '../../ui/Icon';
import { Notice, Status, type Situation } from '../../ui/Page';
import { act } from '../cards/data';

export interface OpenCrisis { task_id: string; mark: string; since: string; on_it: string | null; people: string[] }
const list = (names: string[]) => (names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0]);
const REASONS = ['A figure of speech', 'About something in the past', 'Nobody is in danger, I checked with them'];

function CrisisActions({ crisis, onChanged }: { crisis: OpenCrisis; onChanged: () => void }) {
  const { message } = App.useApp(); const { meta, can } = useMeta(); const [busy, setBusy] = useState<string | null>(null); const [other, setOther] = useState<string | null>(null);
  const put = async (what: string, values: Record<string, unknown>, said: string) => {
    setBusy(what); try { await api(`/api/o/task/${crisis.task_id}`, { method: 'PATCH', json: values }); void message.success(said); setOther(null); onChanged(); }
    catch (e) { if ((e as { code?: string }).code !== 'not_closed') void message.error(e instanceof Error ? e.message : 'Not saved. Try again.'); } finally { setBusy(null); }
  };
  const wrong = (reason: string) => void put('wrong', { status: 'cancelled', cancel_reason: reason }, 'Closed as a false alarm');
  return (
    <Space wrap size={8}>
      {can('task.edit') && crisis.on_it !== meta.user.name && <Button size="small" type="primary" loading={busy === 'on'} onClick={() => void put('on', { status: 'in_progress', assignee_id: meta.user.id }, 'The others see that you are on it')}>I’m on it</Button>}
      {can('task.complete') && <Button size="small" type={crisis.on_it === meta.user.name ? 'primary' : 'default'} loading={busy === 'done'} onClick={() => void put('done', { status: 'done' }, 'Saved')}>Write what was done</Button>}
      {can('task.cancel') && <Dropdown trigger={['click']} menu={{ items: [...REASONS, 'Other reason'].map((label) => ({ key: label, label })), onClick: ({ key }) => (key === 'Other reason' ? setOther('') : wrong(key)) }}><Button size="small" loading={busy === 'wrong'}>False alarm <Icon name="down" size={12} /></Button></Dropdown>}
      <Link to={`/tasks?task=${crisis.task_id}`}>Open task</Link>
      <Modal open={other !== null} title="False alarm" okText="Close mark" okButtonProps={{ disabled: !other?.trim() }} confirmLoading={busy === 'wrong'} onOk={() => wrong(other!.trim())} onCancel={() => setOther(null)} width={480}>
        <Input.TextArea aria-label="Reason" placeholder="Reason" value={other ?? ''} onChange={(e) => setOther(e.target.value)} maxLength={250} autoSize={{ minRows: 2, maxRows: 5 }} />
      </Modal>
    </Space>
  );
}

/** The line for a page's Notice. */
export const crisisLine = (crisis: OpenCrisis | null | undefined, onChanged: () => void): Situation | null => (crisis ? {
  tone: 'bad', title: `${crisis.mark}. ${crisis.on_it ? `${crisis.on_it} is on it` : 'Nobody has started yet'}`,
  why: `Raised ${formatDateTime(crisis.since)}.${crisis.people.length ? ` ${list(crisis.people)} ${crisis.people.length === 1 ? 'has' : 'have'} an urgent task.` : ''}`, action: <CrisisActions crisis={crisis} onChanged={onChanged} />,
} : null);

export function MemberCrisis({ memberId }: { memberId: string }) {
  const q = useQuery({ queryKey: ['crisis', memberId], queryFn: () => act<{ crisis: OpenCrisis | null }>('get_open_crisis', { member_id: memberId }), refetchInterval: 60_000 });
  return <Notice of={[crisisLine(q.data?.crisis, () => void q.refetch())]} />;
}

/** On top of Home, above visits and late work: whoever got an urgent task about somebody's safety sees it first. */
export function MyDanger() {
  const { can } = useMeta(); const [privacy] = usePrivacy();
  const q = useQuery({ queryKey: ['crisis', 'mine'], queryFn: () => act<{ urgent: Array<{ task_id: string; subject: string; due: string | null; member: string | null; first_name: string | null; last_name: string | null }>; crises: Array<OpenCrisis & { subject: string; first_name: string | null; last_name: string | null }> }>('list_my_open_crises', {}), refetchInterval: 60_000, enabled: can('task.view') });
  const mark = (words: string) => <><Status tone="bad">Urgent</Status> {words}</>;
  const crises = (q.data?.crises ?? []).map((c): Situation => ({
    ...crisisLine(c, () => void q.refetch())!, title: mark(privacy ? hideName(c.subject, c.first_name, c.last_name) : c.subject),
    why: `${c.on_it ? `${c.on_it} is on it` : 'Nobody has started yet'}. Raised ${formatDateTime(c.since)}.${c.people.length > 1 ? ` ${list(c.people)} have an urgent task.` : ''}`,
  }));
  const urgent = (q.data?.urgent ?? []).map((t): Situation => ({
    tone: 'bad', title: mark(privacy ? hideName(t.subject, t.first_name, t.last_name) : t.subject),
    why: [t.member && (privacy ? hideName(t.member, t.first_name, t.last_name) : t.member), t.due && `Due ${formatDate(t.due)}`].filter(Boolean).join('. '), action: <Link to={`/tasks?task=${t.task_id}`}>Open task</Link>,
  }));
  return <Notice of={[...crises, ...urgent]} />;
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
