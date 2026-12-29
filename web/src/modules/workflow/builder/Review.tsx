// From a draft to a version in use, on one page in the order the work goes: what has to be fixed, what changes, the test on made-up cases, and the approval of a second person.
// Precedent: the flow test and change approval of the leading service desk. The rules are on the server (workflow/draft-check.ts); this page only shows and asks.
import { useQuery } from '@tanstack/react-query';
import { App, Button, Form, Input, Select, Skeleton } from 'antd';
import { useState } from 'react';
import { api } from '../../../lib/api';
import { count, formatDate, formatDateTime } from '../../../lib/format';
import { DataTable } from '../../../platform/DataTable';
import { searchBox } from '../../../ui/Choose';
import { Facts, Fold, Nothing, Section, Status } from '../../../ui/Page';
import { act } from '../../cards/data';
import { Ask } from '../../programs/Ask';
import { errorText, sameStart, useDefinitions, useEditor, useRefreshWorkflows, type Check, type Detail, type PartChange } from './model';

interface TestedStep { key: string; title: string; phase: string; round: number; owner: string | null; responsible: string | null; nobody: boolean; due: string | null; dueConfirmed: boolean; outcome: string | null; waited: string | null; actions: string[] }
interface DraftTest { cases: Array<{ name: string; steps: TestedStep[]; end: string }>; problems: string[]; notes: string[]; steps: number; reached: number; passed: boolean; current: boolean; at: string; by: string }
interface DraftApproval { id: string; status: 'waiting' | 'approved' | 'returned' | 'withdrawn'; note: string | null; askedBy: string; askedAt: string; approver: { id: string; name: string }; decidedAt: string | null; comment: string | null; current: boolean; mine: boolean; forMe: boolean }
interface DraftCheck { draft: { version: number; updatedAt: string; problems: string[] } | null; changes: PartChange[]; comparedWith: number | null; test: DraftTest | null; approval: DraftApproval | null; approvers: Array<{ id: string; name: string; role: string }> }
type Published = { version: number; runningOnOlder: number };

const KIND = { added: 'Added', changed: 'Changed', removed: 'Removed' } as const;

/** What differs between two versions, with the old and the new words of each setting. */
export function Changes({ of, onStep }: { of: PartChange[]; onStep?: (key: string) => void }) {
  const opens = onStep ? { run: (c: PartChange) => (c.part === 'step' && c.kind !== 'removed' ? onStep(c.key) : undefined) } : null;
  return <DataTable<PartChange> opens={opens} rowKey={(c) => `${c.part}:${c.key}`} dataSource={of} pagination={of.length > 20 ? { pageSize: 20, showSizeChanger: false } : false} cards={['fields']} locale={{ emptyText: <Nothing title="No changes" /> }} columns={[
    { title: 'Name', key: 'name', width: '28%', render: (_, c) => <><b>{c.name}</b><div className="l-quiet l-plain">{c.part.charAt(0).toUpperCase() + c.part.slice(1)}, {KIND[c.kind].toLowerCase()}</div></> },
    // What changed is the point of the list: it is never put away.
    { title: 'What changed', key: 'fields', className: 'ls-keep', render: (_, c) => (c.kind === 'changed' ? <dl className="wfb-changes l-grid l-g8 l-m0">{c.fields.map((f) => <div key={f.label}><dt>{f.label}</dt><dd><del>{f.before ?? 'Nothing'}</del> <ins>{f.after ?? 'Nothing'}</ins></dd></div>)}</dl> : <dl className="wfb-changes l-grid l-g8 l-m0">{c.fields.slice(0, 4).map((f) => <div key={f.label}><dt>{f.label}</dt><dd>{f.after ?? f.before}</dd></div>)}</dl>) },
  ]} />;
}

/** Everything the page and its one solid button need. The button is the next thing to do: test, ask, approve, or publish where nobody else can approve. */
export function useReview(detail: Detail | undefined, enabled: boolean, onPublished: (p: Published) => void) {
  const { message } = App.useApp(); const refresh = useRefreshWorkflows(); const [busy, setBusy] = useState(false); const [asking, setAsking] = useState<'ask' | 'approve' | 'return' | 'publish' | null>(null); const id = detail?.definition.id ?? '';
  const query = useQuery({ queryKey: ['workflow', 'definition', id, 'check', detail?.draft?.version], enabled: enabled && Boolean(detail?.draft), queryFn: () => act<DraftCheck>('show_workflow_draft_check', { definition_id: id }), staleTime: 0 });
  const run = async (name: string, done: string) => { setBusy(true); try { await act(name, { definition_id: id }); if (done) void message.success(done); await refresh(); } catch (e) { void message.error(errorText(e)); } finally { setBusy(false); } };
  const c = query.data; const ready = Boolean(c?.draft && !c.draft.problems.length); const tested = Boolean(c?.test?.current && c.test.passed); const waiting = c?.approval?.status === 'waiting';
  const test = () => void run('test_workflow_draft', '');
  const main = !c || !ready ? null : waiting ? (c.approval!.forMe ? { label: 'Approve', run: () => setAsking('approve') } : null) : !tested ? { label: 'Test draft', run: test } : c.approvers.length ? { label: 'Ask for approval', run: () => setAsking('ask') } : { label: 'Publish', run: () => setAsking('publish') };
  const other = waiting && c?.approval?.forMe ? { label: 'Send back', run: () => setAsking('return') } : waiting && c?.approval?.mine ? { label: 'Withdraw request', run: () => void run('withdraw_workflow_approval', 'Request withdrawn') } : null;
  return { id, query, busy, main, other, test, tested, waiting, asking, close: () => setAsking(null), onPublished };
}
export type ReviewState = ReturnType<typeof useReview>;

export function ReviewDialogs({ review, running }: { review: ReviewState; running: number }) {
  const { id, asking, close, query, onPublished } = review; const { definition } = useEditor(); const all = useDefinitions().data?.definitions ?? []; const twice = definition.auto_start ? sameStart(all, definition) : null; const c = query.data; if (!asking || !c) return null;
  const effect = `New cases start with it at once.${running ? ` ${count(running, 'active case')} ${running === 1 ? 'keeps its' : 'keep their'} version until you move ${running === 1 ? 'it' : 'them'}.` : ''}`; const people = c.approvers.map((a) => ({ value: a.id, label: `${a.name}, ${a.role}` }));
  const decide = async (approve: boolean, comment: unknown) => { const r = await act<{ published: Published | null }>('decide_workflow_draft', { definition_id: id, approve, comment: comment || null }); if (r.published) onPublished(r.published); };
  if (asking === 'ask') return <Ask title="Ask for approval" ok="Ask for approval" done="Approval requested" onClose={close} initial={{ approver_id: people.length === 1 ? people[0]!.value : undefined }} run={(v) => act('ask_workflow_approval', { definition_id: id, approver_id: v.approver_id, note: v.note || null })}>
    <Form.Item name="approver_id" label="Approver" rules={[{ required: true, message: 'Approver is required.' }]}><Select placeholder="Person" options={people} showSearch={searchBox(people.length)} /></Form.Item>
    <Form.Item name="note" label="What changed and why"><Input.TextArea autoSize={{ minRows: 3, maxRows: 8 }} maxLength={1000} /></Form.Item>
  </Ask>;
  if (asking === 'return') return <Ask title="Send back" ok="Send back" done="Sent back" onClose={close} run={(v) => decide(false, v.comment)}><Form.Item name="comment" label="What has to change" rules={[{ required: true, whitespace: true, message: 'What has to change is required.' }]}><Input.TextArea autoFocus autoSize={{ minRows: 3, maxRows: 8 }} maxLength={1000} /></Form.Item></Ask>;
  if (asking === 'approve') return <Ask title={`Approve version ${c.draft?.version ?? ''}`} ok="Approve" done="Approved and in use" onClose={close} run={(v) => decide(true, v.comment)}><p className="wfb-say">{effect}</p>{twice && <p className="wfb-say">{twice}</p>}<Form.Item name="comment" label="Comment"><Input.TextArea autoSize={{ minRows: 2, maxRows: 6 }} maxLength={1000} /></Form.Item></Ask>;
  return <Ask title={`Publish version ${c.draft?.version ?? ''}`} ok="Publish" done="Published" onClose={close} run={async (v) => onPublished(await api<Published>(`/api/workflow/definitions/${id}/publish`, { json: { notes: v.notes || null } }))}><p className="wfb-say">{effect}</p>{twice && <p className="wfb-say">{twice}</p>}<Form.Item name="notes" label="What changed and why"><Input.TextArea autoSize={{ minRows: 2, maxRows: 6 }} maxLength={1000} /></Form.Item></Ask>;
}

function TestedCases({ test }: { test: DraftTest }) {
  const editor = useEditor();
  return <>{test.cases.map((c, i) => <Fold key={i} title={c.name} summary={`${count(c.steps.length, 'step')}. ${c.end}`} open={test.cases.length === 1}>
    <DataTable<TestedStep> opens={{ run: (s) => editor.openStep(s.key) }} rowKey={(s) => `${s.key}:${s.round}:${c.steps.indexOf(s)}`} dataSource={c.steps} pagination={c.steps.length > 25 ? { pageSize: 25, showSizeChanger: false } : false} cards={['who', 'due']} columns={[
      { title: 'Step', key: 'title', width: '28%', render: (_, s) => <b>{s.title}{s.round > 1 ? `, round ${s.round}` : ''}</b> },
      { title: 'Phase', key: 'phase', render: (_, s) => s.phase },
      { title: 'Given to', key: 'who', render: (_, s) => (s.nobody ? <Status tone="warn">No one found</Status> : s.owner ? `${s.owner}${s.responsible ? ` (${s.responsible})` : ''}` : s.responsible ?? <span className="l-quiet l-plain">No one</span>) },
      { title: 'Due', key: 'due', render: (_, s) => (s.due ? <>{formatDate(s.due)}{!s.dueConfirmed && <> <Status tone="warn">Not confirmed</Status></>}</> : <span className="l-quiet l-plain">None</span>) },
      { title: 'What happened', key: 'what', render: (_, s) => { const lines = [s.waited, s.outcome && `Answer: ${s.outcome}`, ...s.actions].filter(Boolean); return lines.length ? <ul className="wfb-links">{lines.map((l, k) => <li key={k}>{l}</li>)}</ul> : <span className="l-quiet l-plain">Done</span>; } },
    ]} />
  </Fold>)}</>;
}

export function Review({ review, problems, soft, onTab }: { review: ReviewState; problems: string[]; soft: Check[]; onTab: (tab: string) => void }) {
  const editor = useEditor(); const [all, setAll] = useState(false); const { query } = review; const c = query.data;
  if (query.isLoading) return <Skeleton active paragraph={{ rows: 8 }} />;
  if (query.error || !c) return <Nothing title="The review could not be loaded" action={<Button onClick={() => void query.refetch()}>Try again</Button>}>{errorText(query.error)}</Nothing>;
  const test = c.test; const a = c.approval; const shown = all ? soft : soft.slice(0, 5);
  // The sentence names its step first, so it is also the way to that step.
  const fix = (list: string[]) => <ul className="wfb-todo">{list.map((p) => { const step = editor.body.steps.find((s) => p.startsWith(`“${s.title}”`)); return <li key={p}>{step ? <button type="button" className="wf-link-button" onClick={() => editor.openStep(step.key)}>{p}</button> : p}</li>; })}</ul>;
  const said = a && { waiting: <Status tone="info">Waiting</Status>, approved: <Status tone="good">Approved</Status>, returned: <Status tone="bad">Sent back</Status>, withdrawn: <Status tone="none">Withdrawn</Status> }[a.status];
  return (
    <>
      {problems.length > 0 && <Section title="To fix first" count={problems.length}>{fix(problems)}</Section>}
      <Section title="Approval">
        {a ? <Facts items={[['Status', said], ['Requested by', `${a.askedBy}, ${formatDateTime(a.askedAt)}`], ['Approver', a.approver.name], a.note && ['What changed and why', a.note], a.decidedAt && ['Answered', formatDateTime(a.decidedAt)], a.comment && ['Comment', a.comment]]} />
          : <p className="wfb-say">{problems.length ? 'You can request approval once everything is fixed and tested.' : !review.tested ? 'You can request approval after the test.' : c.approvers.length ? 'Not requested.' : 'No one else in the agency may approve workflows, so you can publish this one yourself.'}</p>}
      </Section>
      <Section title="Test on made-up cases" extra={test && !problems.length && (review.tested || review.waiting) && <Button loading={review.busy} onClick={review.test}>Test again</Button>}>
        {!test ? <p className="wfb-say">Not tested.</p> : <>
          <Facts items={[['Result', !test.current ? <Status tone="warn">The draft changed since this test</Status> : test.passed ? <Status tone="good">Passed</Status> : <Status tone="bad">Something to fix</Status>], ['Tested by', `${test.by}, ${formatDateTime(test.at)}`], ['Steps reached', `${test.reached} of ${test.steps}`]]} />
          {test.problems.length > 0 && fix(test.problems)}
          {test.notes.length > 0 && <ul className="wfb-links">{test.notes.map((p) => <li key={p}>{p}</li>)}</ul>}
          <TestedCases test={test} />
        </>}
      </Section>
      {soft.length > 0 && <Section title="Warnings" count={soft.length}><ul className="wfb-links">{shown.map((s) => <li key={s.message}><button type="button" className="wf-link-button" onClick={() => (s.step ? editor.openStep(s.step) : s.tab && onTab(s.tab))}>{s.message}</button></li>)}</ul>{soft.length > 5 && <p className="wfb-more"><Button onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${soft.length}`}</Button></p>}</Section>}
      {c.comparedWith !== null && <Section title={`Changes since version ${c.comparedWith}`} count={c.changes.length}><Changes of={c.changes} onStep={editor.openStep} /></Section>}
    </>
  );
}
