// The forms of one state: a fact with its source, a score with its reason, a line of the comparison with California, a question, an answer of the checklist, and leaving it for now.
// Precedent: Salesforce's opportunity record, where each part is changed in its own small form.
import { AutoComplete, Button, Checkbox, Drawer, Form, Input, Modal, Select } from 'antd';
import type { ReactNode } from 'react';
import { Choose, searchBox } from '../../ui/Choose';
import { Problem } from '../bits';
import { DayInput } from '../DayInput';
import { useSave } from '../useSave';
import { GAPS, need, SURE_LIST, WHOM, type Certainty, type Fact, type Factor, type Gap, type MethodLine, type Question, type Stop } from './state-parts';

interface Of { root: string; onClose: () => void }
/** One small form: what stands in it, where it goes, and what is said afterwards. */
function Ask({ title, act, path, method = 'PUT', done, start, make = (v) => v, remove, onClose, children }: { title: string; act: string; path: string; method?: string; done: string; start?: object; make?: (v: Record<string, unknown>) => unknown; remove?: { act: string; path: string; done: string } | null; onClose: () => void; children: ReactNode }) {
  const { save, busy, problem } = useSave(); const [form] = Form.useForm();
  return <Modal open title={title} onCancel={onClose} footer={<>{remove && <Button data-saves danger type="text" disabled={busy} onClick={async () => { if (await save(remove.path, 'DELETE', undefined, remove.done)) onClose(); }}>{remove.act}</Button>}<Button onClick={onClose}>Cancel</Button><Button data-saves type="primary" loading={busy} onClick={() => form.submit()}>{act}</Button></>}>
    <Problem error={problem} /><Form form={form} layout="vertical" initialValues={start} onFinish={async (v) => { if (await save(path, method, make(v), done)) onClose(); }}>{children}</Form></Modal>;
}

export function FactDrawer({ root, fact, program, programs, today, onClose }: Of & { fact: Fact | null; program?: string; programs: string[]; today: string }) {
  const { save, busy, problem } = useSave(); const [form] = Form.useForm(); const sure = Form.useWatch('certainty', form) as Certainty | undefined; const open = sure === 'unconfirmed'; const read = sure === 'read' ? need : () => [];
  return (
    <Drawer open size={640} className="ss-form-drawer" title={fact?.label ?? 'Add a fact'} onClose={onClose} extra={fact && <Button data-saves danger type="text" disabled={busy} onClick={async () => { if (await save(`${root}/facts/${fact.id}`, 'DELETE', undefined, 'Fact removed')) onClose(); }}>Remove</Button>} footer={<div className="ss-drawer-footer"><Button onClick={onClose}>Cancel</Button><Button data-saves type="primary" loading={busy} onClick={() => form.submit()}>Save fact</Button></div>}>
      <Problem error={problem} />
      <Form form={form} layout="vertical" initialValues={fact ? { program: fact.program, label: fact.label, value: fact.value, certainty: fact.certainty, source_title: fact.sourceTitle, source_link: fact.sourceLink, source_dated: fact.sourceDated, checked_on: fact.checkedOn } : { program, checked_on: today }} onFinish={async (v) => { if (await save(fact ? `${root}/facts/${fact.id}` : `${root}/facts`, fact ? 'PUT' : 'POST', { ...v, value: v.certainty === 'unconfirmed' ? null : v.value }, 'Fact saved')) onClose(); }}>
        <Form.Item name="program" label="Program" rules={need('Program')}><AutoComplete options={programs.map((p) => ({ value: p }))}><Input maxLength={120} /></AutoComplete></Form.Item><Form.Item name="label" label="Question" rules={need('Question')}><Input maxLength={160} /></Form.Item>
        <Form.Item name="certainty" label="How sure" rules={need('How sure')}><Choose options={SURE_LIST} /></Form.Item>{!open && <Form.Item name="value" label="Answer" extra="Leave amounts out" rules={need('Answer')}><Input.TextArea rows={3} maxLength={1000} /></Form.Item>}
        <Form.Item name="source_title" label="Source" rules={read('Source')}><Input maxLength={300} /></Form.Item><Form.Item name="source_link" label="Link" rules={[...read('Link'), { type: 'url', message: 'Enter a web address.' }]}><Input maxLength={600} inputMode="url" /></Form.Item>
        <div className="pc-two"><Form.Item name="source_dated" label="Date on the page"><Input maxLength={80} /></Form.Item><Form.Item name="checked_on" label="Checked"><DayInput /></Form.Item></div>
      </Form>
    </Drawer>
  );
}
/** `null` cannot stand in a list of answers, so "Not known" travels as -1 until it is sent. */
export const ScoreModal = ({ root, factor: f, onClose }: Of & { factor: Factor }) => <Ask title={f.label} act="Save score" path={`${root}/scores/${f.key}`} done="Score saved" onClose={onClose} start={{ points: f.reason === null ? undefined : f.points ?? -1, reason: f.reason }} make={(v) => ({ ...v, points: v.points === -1 ? null : v.points })}>
  <Form.Item name="points" label="Points" rules={[{ required: true, message: 'Points is required.' }]}><Choose options={[...f.scale.map((note, value) => ({ value, label: String(value), note })), { value: -1, label: 'Not known', note: 'Counts as 0' }]} /></Form.Item><Form.Item name="reason" label="Reason" rules={need('Reason')}><Input.TextArea rows={3} maxLength={500} /></Form.Item></Ask>;
export const GapModal = ({ root, gap: g, base, onClose }: Of & { gap: Gap | null; base: boolean }) => { const theirs = Boolean(g && g.own !== 'added' && !base); return <Ask title={theirs ? g!.title : g ? 'Edit line' : 'Add a line'} act="Save line" path={g ? `${root}/gaps/${g.id}` : `${root}/gaps`} method={g ? 'PUT' : 'POST'} done="Line saved" onClose={onClose} start={g ?? { kind: 'setting' }} make={(v) => ({ ...v, title: theirs ? g!.title : v.title })} remove={g && (base || g.own) ? { act: g.own === 'changed' ? 'As in California' : 'Remove', path: `${root}/gaps/${g.id}`, done: g.own === 'changed' ? 'Line reset' : 'Line removed' } : null}>
  {!theirs && <Form.Item name="title" label="What" rules={need('What')}><Input maxLength={200} /></Form.Item>}<Form.Item name="kind" label="Type" rules={need('Type')}><Choose options={GAPS} /></Form.Item><Form.Item name="note" label="Note"><Input.TextArea rows={3} maxLength={500} /></Form.Item></Ask>; };
export const QuestionModal = ({ root, question: x, onClose }: Of & { question: Question | null }) => <Ask title={x ? 'Question' : 'Add a question'} act="Save question" path={x ? `${root}/questions/${x.id}` : `${root}/questions`} method={x ? 'PUT' : 'POST'} done="Question saved" onClose={onClose} start={x ?? undefined} remove={x && { act: 'Remove', path: `${root}/questions/${x.id}`, done: 'Question removed' }}>
  <Form.Item name="whom" label="Ask" rules={need('Whom to ask')}><Choose options={WHOM} /></Form.Item><Form.Item name="question" label="Question" rules={need('Question')}><Input.TextArea rows={2} maxLength={500} /></Form.Item><Form.Item name="answer" label="Answer"><Input.TextArea rows={3} maxLength={1000} /></Form.Item></Ask>;
export const StepModal = ({ root, step: s, onClose }: Of & { step: MethodLine }) => <Ask title={s.title} act="Save step" path={`${root}/steps/${s.key}`} done="Step saved" onClose={onClose} start={{ done: true, note: s.done?.note }}>
  <Form.Item name="note" label="What was found, and who confirmed it" rules={need('This')}><Input.TextArea rows={3} maxLength={1000} /></Form.Item>{s.done ? <Form.Item name="done" valuePropName="checked"><Checkbox>Done</Checkbox></Form.Item> : <Form.Item name="done" hidden valuePropName="checked"><Checkbox /></Form.Item>}</Ask>;
export const StopModal = ({ root, stop: s, onClose }: Of & { stop: Stop }) => <Ask title={s.text} act="Save answer" path={`${root}/stops/${s.key}`} done="Answer saved" onClose={onClose} start={{ answer: s.answer ?? undefined, note: s.note }}>
  <Form.Item name="answer" label="Is this so?" rules={need('Answer')}><Choose options={[{ value: 'clear', label: 'No' }, { value: 'stop', label: 'Yes, it stops us' }]} /></Form.Item><Form.Item name="note" label="How we know" rules={need('How we know')}><Input.TextArea rows={3} maxLength={1000} /></Form.Item></Ask>;
export const EditModal = ({ root, start, people, mustLook, onClose }: Of & { start: object; people: Array<{ value: string; label: string }>; mustLook: boolean }) => <Ask title="Edit state" act="Save state" path={root} done="State saved" onClose={onClose} start={start}>
  <Form.Item name="owner_id" label="Owner"><Select allowClear showSearch={searchBox(people.length)} options={people} placeholder="Select" /></Form.Item><Form.Item name="next_step" label="Next step"><Input maxLength={200} /></Form.Item><Form.Item name="look_again_on" label="Look again on" rules={mustLook ? need('Look again on') : []}><DayInput /></Form.Item></Ask>;
export const NotNowModal = ({ root, onClose }: Of) => <Ask title="Not now" act="Set to not now" path={`${root}/stage`} method="POST" done="Set to not now" onClose={onClose} make={(v) => ({ ...v, to: 'not_now' })}>
  <Form.Item name="reason" label="Reason" rules={need('Reason')}><Input.TextArea rows={3} maxLength={500} /></Form.Item><Form.Item name="look_again_on" label="Look again on" rules={need('Look again on')}><DayInput /></Form.Item></Ask>;
export const AskModal = ({ root, gate, onClose }: Of & { gate: { title: string; question: string } }) => <Ask title={gate.question} act="Ask for a decision" path={`${root}/ask`} method="POST" done="Sent for approval" onClose={onClose}>
  <Form.Item name="reason" label="Your recommendation"><Input.TextArea rows={3} maxLength={500} /></Form.Item></Ask>;
