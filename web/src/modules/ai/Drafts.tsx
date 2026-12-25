// Drafts the AI prepared: the list on Home, the update on a care plan, and the summary before a visit. The owner approved their pictures.
// Nothing here is in the record until the person accepts it.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Button, Card, Checkbox, Form, Input, Modal, Tag } from 'antd';
import { Suspense, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { NotRead } from '../../platform/LeftOut';
import { formatDate, formatDateTime } from '../../lib/format';
import { DataTable } from '../../platform/DataTable';
import { FieldInput } from '../../platform/FieldInput';
import type { FieldDef } from '../../lib/types';
import { useMeta } from '../../lib/meta';
import { Section } from '../../ui/Page';
import { act } from '../cards/data';
import { lazy } from '../../lib/ahead';
import { Spark, useAssistant } from '../assistant/Panel';
import '../../styles/ai.css';

// Loaded when a message is started: Home reads this file too.
const ComposeWindow = lazy(() => import('../messaging/ComposeWindow').then((m) => ({ default: m.ComposeWindow })));

export interface Draft<C = Record<string, unknown>> { id: string; kind: string; title: string; member_id: string | null; member: string | null; record_type: string; record_id: string; made_from: string; made_at: string; content: C }
interface Source { note_id: string; date: string; quote: string }
interface Change { key: string; type: 'new_goal' | 'progress' | 'new_action' | 'check'; title: string; detail: string | null; goal: string | null; was: string | null; status: string | null; status_label: string | null; domain: string | null; action: string | null; sources: Source[] }
interface Visit { summary: string[]; ask: string[]; notes: Array<{ id: string; date: string }>; tasks: Array<{ subject: string; due: string | null }>; facts?: Fact[] }
const day = (d: string) => formatDate(d).replace(/, \d{4}$/, '');

export interface Fact { label: string; path: string | null; known: 'verified' | 'member_reported' | 'staff_entered' }
const KNOWN: Record<Fact['known'], { text: string; color?: string }> = { verified: { text: 'Verified', color: 'green' }, member_reported: { text: 'Member reported', color: 'gold' }, staff_entered: { text: 'Entered by staff' } };
/** What a draft rests on, folded under it: each source with its place and how it is known (TELE-213). A draft made before the list existed has none. */
export function Sources({ facts }: { facts: Fact[] | undefined }) {
  return facts?.length ? <details className="ai-facts"><summary>Sources ({facts.length})</summary><ul>{facts.map((f, i) => <li key={`${f.label}${i}`}>{f.path ? <Link to={f.path}>{f.label}</Link> : <span>{f.label}</span>}<Tag variant="filled" color={KNOWN[f.known].color}>{KNOWN[f.known].text}</Tag></li>)}</ul></details> : null;
}
/** The mark that every AI draft carries until a person decides about it. */
export const PROPOSED = 'AI draft, not reviewed';

export function useDrafts(record?: { type: string; id: string }) { const on = useAssistant().data?.problem === null; return useQuery({ queryKey: ['assistant', 'drafts', record?.type ?? null, record?.id ?? null], queryFn: () => act<{ drafts: Draft[] }>('list_ai_drafts', record ? { record_type: record.type, record_id: record.id } : {}), enabled: on, staleTime: 60_000 }); }
/** Where a draft is reviewed. A visit summary opens where it stands. */
export const draftPlace = (d: Draft): string => (d.kind === 'visit' ? `/appointments/${d.record_id}` : PLACE[d.kind]?.(d) ?? '/');
const PLACE: Record<string, (d: Draft) => string> = { care_plan: (d) => `/care-plans/${d.record_id}?draft=${d.id}`, reply: (d) => `/inbox?c=${d.record_id}&draft=${d.id}`, renewal: (d) => `/o/member/${d.member_id}?group=case&draft=${d.id}`, stay: (d) => `/clinical/hospital-follow-ups/${d.record_id}?draft=${d.id}`, denial: (d) => `/billing/follow-up/${d.record_id}?draft=${d.id}`, closing: (d) => `/closing/${d.record_id}?draft=${d.id}`, report: (d) => `/reports/required/${d.record_id}`, missed: (d) => `/appointments/${d.record_id}` };

export function DraftsCard() {
  const q = useDrafts(); const navigate = useNavigate(); const [visit, setVisit] = useState<Draft<Visit> | null>(null); const rows = q.data?.drafts ?? []; if (!rows.length) return null;
  const open = (d: Draft) => { if (d.kind === 'visit') setVisit(d as unknown as Draft<Visit>); else navigate(PLACE[d.kind]!(d)); };
  return (
    <Section className="ai-drafts" title={<span className="ai-title"><span className="ai-spark"><Spark /></span>Drafts to review</span>} extra={<span className="ai-note">Written with AI. Nothing is saved to the record until you accept it.</span>}>
      <DataTable<Draft> opens={{ run: open }} rowKey="id" dataSource={rows} pagination={{ pageSize: 8, hideOnSinglePage: true, showSizeChanger: false }} columns={[
        { title: 'Draft', dataIndex: 'title', render: (v: string) => <strong>{v}</strong> }, { title: 'Member', key: 'm', render: (_, d) => (d.member_id ? <Link to={`/o/member/${d.member_id}`}>{d.member}</Link> : '—') }, { title: 'Prepared from', dataIndex: 'made_from', responsive: ['md'] },
        { title: 'Status', key: 's', render: () => <Tag variant="filled" color="gold">Proposed</Tag> }, { title: '', key: 'a', align: 'right', render: (_, d) => <Button size="small" onClick={() => open(d)}>{d.kind === 'visit' ? 'Open' : 'Review'}</Button> },
      ]} />
      {visit && <VisitSummary draft={visit} onClose={() => { setVisit(null); void q.refetch(); }} />}
    </Section>
  );
}

function VisitSummary({ draft, onClose }: { draft: Draft<Visit>; onClose: () => void }) {
  const { message } = App.useApp(); const [busy, setBusy] = useState(false); const c = draft.content; const done = async () => { setBusy(true); try { await act('use_ai_draft', { id: draft.id }); onClose(); } catch (e) { void message.error(e instanceof Error ? e.message : 'Could not save.'); } finally { setBusy(false); } };
  return (
    <Modal open title={<>{draft.title} <Tag variant="filled" color="gold">{PROPOSED}</Tag></>} onCancel={onClose} width={600} footer={[<Button key="d" loading={busy} onClick={() => void done()}>Remove from list</Button>, <Link key="m" to={`/o/member/${draft.member_id}`}><Button type="primary">Open member</Button></Link>]}>
      <p><Link to={`/o/member/${draft.member_id}`}>{draft.member}</Link></p>
      <ul className="ai-points">{c.summary.map((s) => <li key={s}>{s}</li>)}</ul>
      {c.ask.length > 0 && <><h4 className="ai-sub">Ask today</h4><ul className="ai-points">{c.ask.map((s) => <li key={s}>{s}</li>)}</ul></>}
      {c.tasks.length > 0 && <><h4 className="ai-sub">Open tasks</h4><ul className="ai-points">{c.tasks.map((t) => <li key={t.subject}>{t.subject}{t.due ? ` · ${formatDate(t.due)}` : ''}</li>)}</ul></>}
      <p className="ai-note">Written with AI from {c.notes.map((n, i) => <span key={n.id}>{i ? ', ' : ''}<Link to={`/notes/${n.id}`}>note {day(n.date)}</Link></span>)}</p><Sources facts={c.facts} />
    </Modal>
  );
}

const TYPE: Record<Change['type'], string> = { new_goal: 'New goal', progress: 'Progress', new_action: 'New action', check: 'Check this' };
/** The update waiting on an approved care plan: tick what to keep, change the words, and it becomes a new version. */
export function CarePlanDraft({ planId, onVersion }: { planId: string; onVersion: (id: string) => void }) {
  const q = useDrafts({ type: 'care_plan', id: planId }); const d = q.data?.drafts.find((x) => x.kind === 'care_plan') as Draft<{ changes: Change[] }> | undefined; return d ? <Review key={d.id} draft={d} onVersion={onVersion} /> : null;
}
function Review({ draft, onVersion }: { draft: Draft<{ changes: Change[]; facts?: Fact[] }>; onVersion: (id: string) => void }) {
  const { message, modal } = App.useApp(); const { picklist, meta, can } = useMeta(); const client = useQueryClient(); const [params] = useSearchParams(); const [list, setList] = useState(draft.content.changes); const real = list.filter((c) => c.type !== 'check'); const [keep, setKeep] = useState<string[]>(real.map((c) => c.key)); const [edit, setEdit] = useState<Change | null>(null); const [tasks, setTasks] = useState<string[]>([]); const [busy, setBusy] = useState(false); const [form] = Form.useForm();
  const run = async (work: () => Promise<void>) => { setBusy(true); try { await work(); await client.invalidateQueries({ queryKey: ['assistant', 'drafts'] }); } catch (e) { void message.error(e instanceof Error ? e.message : 'Could not save.'); } finally { setBusy(false); } };
  const add = () => run(async () => { const r = await act<{ care_plan_id: string }>('accept_care_plan_draft', { id: draft.id, changes: real.filter((c) => keep.includes(c.key)).map((c) => ({ key: c.key, title: c.title, action: c.action, domain: c.domain, status: c.status })) }); void message.success('New version started'); onVersion(r.care_plan_id); });
  const dismiss = () => modal.confirm({ title: 'Dismiss this draft?', content: 'The care plan is unchanged. A new draft will be prepared after the next signed note.', okText: 'Dismiss', onOk: () => run(async () => { await act('dismiss_ai_draft', { id: draft.id }); }) });
  const options = (key: string) => (picklist(key)?.options ?? []).filter((o) => o.active !== false); const who = meta.user.name;
  const saveEdit = (v: Partial<Change>) => { setList(list.map((c) => (c.key === edit!.key ? { ...c, ...v, status_label: v.status ? options('goal_status').find((o) => o.value === v.status)?.label ?? c.status_label : c.status_label } : c))); setEdit(null); };
  const from = (c: Change) => <>From {c.sources.map((s, i) => <span key={`${s.note_id}${i}`}>{i ? ' and ' : ''}<Link to={`/notes/${s.note_id}`}>note {day(s.date)}</Link></span>)}{c.type !== 'check' && c.sources[0] && <span className="ai-quote">: “{c.sources[0].quote}”</span>}</>;
  const pick = (key: string, list_: string): FieldDef => ({ key, label: key, type: 'picklist', picklist: list_ }) as FieldDef;
  return (
    <Card className={`cl-card ai-review${params.get('draft') === draft.id ? ' is-asked' : ''}`}>
      <header className="ai-review-head"><div><h3 className="ai-title"><span className="ai-spark"><Spark /></span>{PROPOSED}: update to this care plan</h3><span className="ai-note">Prepared {formatDateTime(draft.made_at)} from {draft.made_from}</span></div>
        <div className="ai-review-act is-top"><Button disabled={busy} onClick={dismiss}>Dismiss</Button>{can('care_plan.create') && real.length > 0 && <Button type="primary" loading={busy} disabled={!keep.length} onClick={() => void add()}><span>Add {keep.length} {keep.length === 1 ? 'change' : 'changes'}<span className="ai-wide"> to a new version</span></span></Button>}</div></header>
      <ul className="ai-changes">{list.map((c) => (
        <li key={c.key}>
          <span className="ai-tick">{c.type !== 'check' && <Checkbox aria-label={`Keep: ${c.title}`} checked={keep.includes(c.key)} onChange={(e) => setKeep(e.target.checked ? [...keep, c.key] : keep.filter((k) => k !== c.key))} />}</span>
          <div className="ai-change"><div><Tag className="ai-tag" variant="filled" color={c.type === 'check' ? 'gold' : 'blue'}>{TYPE[c.type]}</Tag><strong>{c.title}</strong></div>
            {c.type === 'new_goal' && c.action && <p className="ai-more">Action: {c.action}{/[.!?]$/.test(c.action) ? '' : '.'} Owner: {who}</p>}{c.type === 'progress' && <p className="ai-more">{c.was && c.status_label && c.was !== c.status_label ? `Was: ${c.was}. Now: ${c.status_label}` : `Status: ${c.status_label ?? c.was ?? ''}`}</p>}{c.type === 'new_action' && <p className="ai-more">Goal: {c.goal}{/[.!?]$/.test(c.goal ?? '') ? '' : '.'} Owner: {who}</p>}{c.type === 'check' && c.detail && <p className="ai-more">{c.detail}</p>}
            <p>{from(c)}</p></div>
          {c.type === 'check' ? can('task.create') && <Button size="small" disabled={tasks.includes(c.key)} onClick={() => void run(async () => { await act('task_from_draft_check', { id: draft.id, key: c.key }); setTasks([...tasks, c.key]); void message.success('Task added'); })}>{tasks.includes(c.key) ? 'Task added' : 'Add task'}</Button> : <Button size="small" onClick={() => { form.setFieldsValue(c); setEdit(c); }}>Edit</Button>}
        </li>))}</ul>
      <Sources facts={draft.content.facts} /><NotRead />
      {!real.length && <Alert type="info" showIcon title="No changes to add. Resolve the item above first." />}
      <Modal open={Boolean(edit)} title="Edit change" okText="Done" onCancel={() => setEdit(null)} onOk={() => form.submit()} destroyOnHidden>
        {edit && <Form form={form} layout="vertical" initialValues={edit} onFinish={saveEdit}>
          <Form.Item name="title" label={edit.type === 'new_goal' ? 'Goal' : edit.type === 'progress' ? 'Progress' : 'Action'} rules={[{ required: true, whitespace: true, message: 'This is required.' }]}><Input.TextArea autoSize={{ minRows: 2 }} maxLength={500} /></Form.Item>
          {edit.type === 'new_goal' && <><Form.Item name="domain" label="Care domain"><FieldInput field={pick('domain', 'care_domain')} /></Form.Item><Form.Item name="action" label="First action"><Input.TextArea autoSize={{ minRows: 2 }} maxLength={500} /></Form.Item></>}
          {edit.type === 'progress' && <Form.Item name="status" label="Status"><FieldInput field={pick('status', 'goal_status')} /></Form.Item>}
        </Form>}
      </Modal>
    </Card>
  );
}

/** Rejecting a draft asks why, and takes no reason for an answer too (TELE-214). */
function useReject(id: string | undefined, after: () => Promise<unknown>) {
  const { modal, message } = App.useApp();
  return () => {
    let reason = '';
    modal.confirm({ title: 'Reject this draft?', icon: null, okText: 'Reject', content: <Input.TextArea aria-label="Reason" placeholder="Reason (optional)" maxLength={300} autoSize={{ minRows: 2 }} onChange={(e) => { reason = e.target.value; }} />,
      onOk: async () => { try { await act('dismiss_ai_draft', { id: id!, reason: reason.trim() || undefined }); await after(); } catch (e) { void message.error(e instanceof Error ? e.message : 'Could not save.'); } } });
  };
}

/** A reply the AI prepared for the last message, above the box where the person writes. It is only a start: the person sends their own text. */
export function ReplyDraft({ threadId, onUse }: { threadId: string; onUse: (text: string) => void }) {
  const { message } = App.useApp(); const q = useDrafts({ type: 'conversation', id: threadId }); const d = q.data?.drafts.find((x) => x.kind === 'reply') as Draft<{ text: string; facts?: Fact[] }> | undefined; const [busy, setBusy] = useState(false); const reject = useReject(d?.id, () => q.refetch()); if (!d) return null;
  const end = async (name: string) => { setBusy(true); try { await act(name, { id: d.id }); if (name === 'use_ai_draft') onUse(d.content.text); await q.refetch(); } catch (e) { void message.error(e instanceof Error ? e.message : 'Could not save.'); } finally { setBusy(false); } };
  return <div className="ai-reply"><div className="ai-title"><span className="ai-spark"><Spark /></span><strong>AI draft reply, not reviewed</strong></div><p>{d.content.text}</p><Sources facts={d.content.facts} /><NotRead /><p className="ai-note">Starting with it puts the text in your reply. Nothing is sent until you send it.</p><div className="ai-review-act"><Button size="small" type="primary" ghost loading={busy} onClick={() => void end('use_ai_draft')}>Start with this draft</Button><Button size="small" disabled={busy} onClick={reject}>Reject</Button></div></div>;
}

interface Part { label: string; text?: string; items?: string[] }
/** A draft made of text and lists beside the work it is for. `onUse` puts its text into the field on the screen. */
export function TextDraft({ kind, record, useLabel, onUse }: { kind: string; record: { type: string; id: string }; useLabel?: string; onUse?: (text: string) => void }) {
  const { message } = App.useApp(); const q = useDrafts(record); const d = q.data?.drafts.find((x) => x.kind === kind) as Draft<{ sections: Part[]; use?: string; facts?: Fact[] }> | undefined; const [busy, setBusy] = useState(false); const reject = useReject(d?.id, () => q.refetch()); if (!d) return null;
  const end = async (name: string) => { setBusy(true); try { await act(name, { id: d.id }); if (name === 'use_ai_draft' && d.content.use) onUse?.(d.content.use); await q.refetch(); } catch (e) { void message.error(e instanceof Error ? e.message : 'Could not save.'); } finally { setBusy(false); } };
  return (
    <Card size="small" className="ss-gap-bottom ai-text">
      <header className="ai-review-head"><div><h3 className="ai-title"><span className="ai-spark"><Spark /></span>AI draft, not reviewed: {d.title.charAt(0).toLowerCase() + d.title.slice(1)}</h3><span className="ai-note">Prepared {formatDateTime(d.made_at)} · {d.made_from}</span></div><div className="ai-review-act"><Button disabled={busy} onClick={reject}>{onUse ? 'Reject' : 'Remove'}</Button>{onUse && d.content.use && <Button type="primary" loading={busy} onClick={() => void end('use_ai_draft')}>{useLabel ?? 'Use this text'}</Button>}</div></header>
      {d.content.sections.map((s) => <section key={s.label}><h4 className="ai-sub">{s.label}</h4>{s.items ? <ul className="ai-points">{s.items.map((x) => <li key={x}>{x}</li>)}</ul> : <p className="ai-body">{s.text}</p>}</section>)}
      {onUse && d.content.use && <p className="ai-note">Using it puts the text in the field, where you can change it. It is not saved until you save.</p>}
      <Sources facts={d.content.facts} /><NotRead />
    </Card>
  );
}

/** What the AI prepared for a visit, on the visit's own page and, in short, on the member's page: what happened last and what to ask, with its sources. It is reading matter; nothing is saved from it. */
export function VisitPrepared({ visitId, memberId, short }: { visitId?: string; memberId?: string; short?: boolean }) {
  const { message } = App.useApp(); const q = useDrafts(visitId ? { type: 'calendar_event', id: visitId } : undefined); const [busy, setBusy] = useState(false);
  const d = q.data?.drafts.find((x) => x.kind === 'visit' && (visitId || x.member_id === memberId)) as Draft<Visit> | undefined; if (!d) return null; const c = d.content;
  const remove = async () => { setBusy(true); try { await act('use_ai_draft', { id: d.id }); await q.refetch(); } catch (e) { void message.error(e instanceof Error ? e.message : 'Could not remove it.'); } finally { setBusy(false); } };
  return (
    <section className={short ? 'ai-prepared is-short' : 'ai-prepared'} aria-label={d.title}>
      <header><h3 className="ai-title"><span className="ai-spark"><Spark /></span>{short ? d.title : 'Prepared for this visit'}</h3><span className="ai-note">{PROPOSED} · {d.made_from.charAt(0).toLowerCase() + d.made_from.slice(1)}</span>{!short && <Button type="text" size="small" loading={busy} onClick={() => void remove()}>Remove</Button>}</header>
      <ul className="ai-points">{(short ? c.summary.slice(0, 2) : c.summary).map((s) => <li key={s}>{s}</li>)}</ul>
      {!short && c.ask.length > 0 && <><h4 className="ai-sub">Ask today</h4><ul className="ai-points">{c.ask.map((s) => <li key={s}>{s}</li>)}</ul></>}
      {short ? <p className="ai-go"><Link to={draftPlace(d as unknown as Draft)}>Open the visit</Link></p> : <Sources facts={c.facts} />}
    </section>
  );
}

interface Since { since: string | null; changes: Array<{ id: string; at: string; what: string; path: string | null }> }
/** What others changed on this member since the person last had the page open. The app finds the changes and shows them as lines; where a text was prepared beforehand it stands instead. Both are asked for first, so that nothing changes under the reader's eyes. */
export function SinceLast({ memberId }: { memberId: string }) {
  const drafts = useDrafts({ type: 'member', id: memberId }); const q = useQuery({ queryKey: ['since-last-here', memberId], queryFn: () => act<Since>('since_last_here', { member_id: memberId }), staleTime: Infinity }); const [all, setAll] = useState(false);
  const changes = q.data?.changes ?? []; if (drafts.isLoading || !q.data?.since || !changes.length) return null;
  const d = drafts.data?.drafts.find((x) => x.kind === 'since') as Draft<{ lines: string[]; facts?: Fact[] }> | undefined; const on = day(q.data.since); const rest = changes.length - 3;
  return (
    <section className="ai-prepared is-short" aria-label="Since you were last here">
      <header><h3 className="ai-title">{d && <span className="ai-spark"><Spark /></span>}Since you were last here</h3><span className="ai-note">{d ? `${PROPOSED} · made from ${d.made_from} since ${on}` : on}</span></header>
      {d ? <ul className="ai-points">{d.content.lines.map((l) => <li key={l}>{l}</li>)}</ul> : <ul className="ai-points">{(all ? changes : changes.slice(0, 3)).map((c) => <li key={c.id}>{c.path ? <Link to={c.path}>{c.what}</Link> : c.what}</li>)}</ul>}
      {d ? <Sources facts={d.content.facts} /> : rest > 0 && !all && <p className="ai-go"><Button type="link" className="ai-more-link" onClick={() => setAll(true)}>Show {rest} more</Button></p>}
    </section>
  );
}

/** The message that finds a new time for a visit that did not take place. The person opens it as a message of their own, changes it and sends it. */
export function MissedPrepared({ visitId, member }: { visitId: string; member: { id: string; name: string } }) {
  const { message } = App.useApp(); const navigate = useNavigate(); const { can } = useMeta(); const q = useDrafts({ type: 'calendar_event', id: visitId }); const d = q.data?.drafts.find((x) => x.kind === 'missed') as Draft<{ text: string; facts?: Fact[] }> | undefined;
  const [writing, setWriting] = useState<string | null>(null); const [busy, setBusy] = useState(false); const reject = useReject(d?.id, () => q.refetch());
  const start = async () => { if (!d) return; setBusy(true); try { await act('use_ai_draft', { id: d.id }); setWriting(d.content.text); await q.refetch(); } catch (e) { void message.error(e instanceof Error ? e.message : 'Could not open it.'); } finally { setBusy(false); } };
  return (
    <>
      {d && can('conversation.create') && (
        <section className="ai-prepared" aria-label={d.title}>
          <header><h3 className="ai-title"><span className="ai-spark"><Spark /></span>Message to find a new time</h3><span className="ai-note">{PROPOSED} · made from {d.made_from.charAt(0).toLowerCase() + d.made_from.slice(1)}</span></header>
          <p className="ai-body">{d.content.text}</p>
          <div className="ai-review-act"><Button loading={busy} onClick={() => void start()}>Start message with this text</Button><Button type="text" disabled={busy} onClick={reject}>Reject</Button></div>
          <Sources facts={d.content.facts} />
        </section>
      )}
      {writing !== null && <Suspense fallback={null}><ComposeWindow open text={writing} preset={{ object: 'member', id: member.id, name: member.name }} onClose={() => setWriting(null)} onSent={(id) => { setWriting(null); navigate(`/inbox?c=${id}`); }} /></Suspense>}
    </>
  );
}
