// What an AI draft proposes for an approved plan, shown at its place in the text with a card beside it: a status, a new action, a new goal. The plan
// does not change: what the person accepts starts the next version, the rest is left out. The owner approved both pictures this joins ("Care plan being
// written" and "Update to review").
import { useQueryClient } from '@tanstack/react-query';
import { App, Button, Form, Input, Modal } from 'antd';
import { useMemo, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { formatDate } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { PicklistInput } from '../../../platform/FieldInput';
import { Suggested } from '../../../platform/Suggested';
import { Icon } from '../../../ui/Icon';
import type { NoteCard } from '../../../ui/document/Editor';
import { PROPOSED, Sources, useDrafts, type Draft, type Fact } from '../../ai/Drafts';
import { act } from '../../cards/data';
import { errorText } from '../api';
import type { PlanView } from './data';

export interface Change { key: string; type: 'new_goal' | 'progress' | 'new_action' | 'check'; title: string; detail: string | null; goal: string | null; goal_id: string | null; was: string | null; status: string | null; status_label: string | null; domain: string | null; action: string | null; sources: Array<{ note_id: string; date: string; quote: string }> }
export interface Proposals { set: (key: string, on: boolean | undefined) => void; change: (key: string, value: Partial<Change>) => void; may: boolean; busy: boolean; draft: Draft<{ changes: Change[]; facts?: Fact[] }> | null; changes: Change[]; chosen: Record<string, boolean>; rows: Record<string, string[]>; goals: string[]; statusOf: (goalId: string) => Change | undefined; cards: NoteCard[]; /** What two notes disagree about: a question for the member, not a change. */ asks: ReactNode[]; bar: ReactNode; accepted: number; undecided: number; start: () => void; starting: boolean; dialog: ReactNode }
const day = (d: string) => formatDate(d).replace(/, \d{4}$/, '');

export function useProposals(view: PlanView, onVersion: (id: string) => void): Proposals {
  const { can, picklist } = useMeta(); const { message, modal } = App.useApp(); const client = useQueryClient(); const [form] = Form.useForm();
  const q = useDrafts({ type: 'care_plan', id: view.plan.id }); const draft = (view.plan.status === 'active' ? q.data?.drafts.find((d) => d.kind === 'care_plan') : undefined) as Draft<{ changes: Change[]; facts?: Fact[] }> | undefined ?? null;
  const [edited, setEdited] = useState<Record<string, Partial<Change>>>({}); const [chosen, setChosen] = useState<Record<string, boolean>>({}); const [edit, setEdit] = useState<Change | null>(null); const [busy, setBusy] = useState(false); const [tasks, setTasks] = useState<string[]>([]);
  const all = useMemo(() => (draft?.content.changes ?? []).map((c) => ({ ...c, ...edited[c.key] })), [draft, edited]);
  // A change to a goal that is no longer on the plan has no place on the page.
  const changes = all.filter((c) => c.type === 'new_goal' || ((c.type === 'progress' || c.type === 'new_action') && view.goals.some((g) => g.id === c.goal_id))); const checks = all.filter((c) => c.type === 'check');
  const shown = changes.filter((c) => chosen[c.key] !== false); const accepted = changes.filter((c) => chosen[c.key]).length; const undecided = changes.filter((c) => chosen[c.key] === undefined).length; const may = can('care_plan.create');
  const run = async (work: () => Promise<void>) => { setBusy(true); try { await work(); await client.invalidateQueries({ queryKey: ['assistant', 'drafts'] }); } catch (e) { void message.error(errorText(e)); } finally { setBusy(false); } };
  const make = () => run(async () => { const r = await act<{ care_plan_id: string }>('accept_care_plan_draft', { id: draft!.id, changes: changes.filter((c) => chosen[c.key]).map((c) => ({ key: c.key, title: c.title, action: c.action, domain: c.domain, status: c.status })) }); void message.success('New version started'); onVersion(r.care_plan_id); });
  const start = () => { if (!undecided) void make(); else modal.confirm({ title: undecided === 1 ? '1 suggestion is not decided' : `${undecided} suggestions are not decided`, content: 'They are left out of the new version.', okText: 'Start version', onOk: make }); };
  const dismiss = () => modal.confirm({ title: 'Reject all suggestions?', content: 'The care plan stays as it is. New suggestions are prepared after the next signed note.', okText: 'Reject all', onOk: () => run(async () => { await act('dismiss_ai_draft', { id: draft!.id }); }) });
  const set = (key: string, on: boolean | undefined) => setChosen((was) => { const next = { ...was }; if (on === undefined) delete next[key]; else next[key] = on; return next; });
  const says = (c: Change) => (c.type === 'progress' ? c.title : c.type === 'new_action' ? 'Adds an action to this goal.' : c.type === 'new_goal' ? 'Adds a goal.' : c.detail);
  const from = (c: Change) => c.sources.map((s, i) => <p key={`${s.note_id}${i}`} className="dc-quote">“{s.quote}” <Link to={`/notes/${s.note_id}`}>Note of {day(s.date)}</Link></p>);
  const place = (c: Change) => { if (c.type === 'new_goal') return 'New goal'; const i = view.goals.findIndex((g) => g.id === c.goal_id); return i < 0 ? '' : `Goal ${i + 1}`; };
  const card = (c: Change): NoteCard => ({
    key: c.key, part: 'Suggested by AI', node: (
      <>
        <header><Icon name="ai" /><b>Suggested by AI</b><span>{place(c)}</span></header><p>{says(c)}</p>{from(c)}
        {may && <div className="dc-do">{chosen[c.key] ? <><span className="pl-taken"><Icon name="check" />Accepted</span><Button size="small" type="text" onClick={() => set(c.key, undefined)}>Undo</Button></> : <><Button size="small" onClick={() => set(c.key, true)}>Accept</Button><Button size="small" type="text" onClick={() => set(c.key, false)}>Reject</Button></>}<Button size="small" type="text" onClick={() => { form.setFieldsValue(c); setEdit(c); }}>Edit</Button></div>}
      </>
    ),
  });
  const rows: Record<string, string[]> = {}; for (const c of shown) if (c.type === 'new_action') (rows[c.goal_id!] ??= []).push(c.key);
  const bar = draft && (changes.length > 0 || checks.length > 0) ? (
    <div className="dc-count pl-bar"><Icon name="ai" /><b>{changes.length === 1 ? '1 suggestion' : changes.length ? `${changes.length} suggestions` : checks.length === 1 ? '1 question for the member' : `${checks.length} questions for the member`}</b><span className="l-quiet">{PROPOSED}<span className="pl-wide">, from {draft.made_from}. The plan has not changed.</span></span>
      {may && <span className="dc-do"><Button size="small" type="text" disabled={busy} onClick={dismiss}>Reject all</Button>{undecided > 0 && <Button size="small" disabled={busy} onClick={() => setChosen(Object.fromEntries(changes.map((c) => [c.key, chosen[c.key] ?? true])))}>Accept all</Button>}</span>}<Sources facts={draft.content.facts} /></div>
  ) : null;
  const dialog = (
    <Modal open={Boolean(edit)} title="Edit suggestion" okText="Accept with changes" onCancel={() => setEdit(null)} onOk={() => form.submit()} destroyOnHidden>
      {edit && <Form form={form} layout="vertical" initialValues={edit} onFinish={(v: Partial<Change>) => { const label = v.status ? picklist('goal_status')?.options.find((o) => o.value === v.status)?.label : undefined; setEdited({ ...edited, [edit.key]: { ...edited[edit.key], ...v, ...(label ? { status_label: label } : {}) } }); set(edit.key, true); setEdit(null); }}>
        <Form.Item name="title" label={edit.type === 'new_goal' ? 'Goal' : edit.type === 'progress' ? 'Progress' : 'Action'} rules={[{ required: true, whitespace: true, message: 'This is required.' }]}><Input.TextArea autoSize={{ minRows: 2 }} maxLength={500} /></Form.Item>
        {edit.type === 'new_goal' && <><Form.Item name="domain" label="Care domain"><PicklistInput picklist="care_domain" /></Form.Item><Form.Item name="action" label="First action"><Input.TextArea autoSize={{ minRows: 2 }} maxLength={500} /></Form.Item></>}
        {edit.type === 'progress' && <Form.Item name="status" label="Status"><PicklistInput picklist="goal_status" /></Form.Item>}
      </Form>}
    </Modal>
  );
  const asks = checks.map((c) => <div key={c.key}><p><b>{c.title}</b></p><p>{c.detail}</p>{from(c)}{can('task.create') && <Button size="small" disabled={tasks.includes(c.key) || busy} onClick={() => void run(async () => { await act('task_from_draft_check', { id: draft!.id, key: c.key }); setTasks([...tasks, c.key]); void message.success('Task added'); })}>{tasks.includes(c.key) ? 'Task added' : 'Add task'}</Button>}</div>);
  const change = (key: string, value: Partial<Change>) => setEdited((was) => ({ ...was, [key]: { ...was[key], ...value } }));
  return { set, change, may, busy, draft, changes, chosen, rows, goals: shown.filter((c) => c.type === 'new_goal').map((c) => c.key), statusOf: (id) => shown.find((c) => c.type === 'progress' && c.goal_id === id && c.status && c.status !== view.goals.find((g) => g.id === id)?.status), cards: shown.map(card), asks, bar, accepted, undecided, start, starting: busy, dialog };
}

const HEADS: Record<Change['type'], string> = { new_goal: 'Suggested new goal', new_action: 'Suggested action', progress: 'Suggested progress', check: '' };
/** On the reading page each suggestion stands under the goal it is about; a new goal stands after the goals. */
export function Beside({ p, goalId }: { p: Proposals; goalId: string | null }) {
  const mine = p.changes.filter((c) => p.chosen[c.key] !== false && (goalId ? c.goal_id === goalId && c.type !== 'new_goal' : c.type === 'new_goal'));
  return <>{mine.map((c) => (
    <Suggested key={c.key} label={HEADS[c.type]} value={c.type === 'progress' && c.status_label ? `${c.status_label}. ${c.title}` : c.title} why={c.type === 'new_goal' && c.action ? `First action: ${c.action}` : ''} fixed={c.type === 'progress'} readOnly={!p.may}
      sources={c.sources.map((s) => ({ label: `Note of ${day(s.date)}`, path: `/notes/${s.note_id}`, quote: s.quote }))} taken={p.chosen[c.key] ? () => p.set(c.key, undefined) : undefined}
      onUse={(value) => { if (c.type !== 'progress') p.change(c.key, { title: value }); p.set(c.key, true); }} onDismiss={() => p.set(c.key, false)} />))}</>;
}

