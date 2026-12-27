// One care plan version, read and written as a document (/care-plans/:id and the member's Care plan tab). The words are edited on the page; goals,
// objectives and actions stay records, with their status, person and date in the text. An approved plan is locked: progress and comments go on, the
// words need a new version. AI proposals stand in the text with their source beside them. The owner approved the pictures of this page on 2026-12-23.
import { filesItem, historyItem } from '../../../platform/FieldValue';
import type { Editor as Core } from '@tiptap/react';
import { Alert, App, Button, ConfigProvider, Modal, Segmented } from 'antd';
import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { agencyToday, formatClock, formatDate, formatDateTime } from '../../../lib/format';
import { useWayBack } from '../../../lib/way-back';
import { api, isMissing } from '../../../lib/api';
import type { RecordRow } from '../../../lib/types';
import { OwnFields } from '../OwnFields';
import { useMeta } from '../../../lib/meta';
import { UserInput } from '../../../platform/FieldInput';
import { DocumentEditor } from '../../../ui/document/Editor';
import { PenNotice, useKeptWords, usePen } from '../../../ui/document/pen';
import { Icon } from '../../../ui/Icon';
import { Head, MoreActions, Page, Status, type Tone } from '../../../ui/Page';
import { useMarkInError } from '../../../platform/EnteredInError';
import { OrInError } from '../../../platform/EnteredInErrorPage';
import { act } from '../../cards/data';
import { MemberFacts } from '../../members/Head';
import { cPost, errorText, useRefreshClinical, useToday } from '../api';
import { NewReferralDrawer } from '../referrals/NewReferral';
import { AskSignature, useMemberSignature } from '../MemberSignature';
import { Loadable, MemberLink, useAsk, usePickLabel } from '../shared';
import { useProposals } from './ai';
import { CompareDrawer, TemplateDrawer } from './Compare';
import { ThreadDrawer } from './ThreadPage';
import { ActionDrawer, DatesModal, GoalDrawer, ProgressModal, SignatureModal, TeamDrawer } from './Editors';
import { GoalSteps, type StepObjective } from './GoalSteps';
import { lastPlace, removeRow, saveRow, usePlan, type ActionRow, type GoalRow, type PlanView, type TeamRow } from './data';
import { planDoc, plainParts, splitKey, type Ghosts } from './plan-doc';
import { PlanFoot, PlanHead } from './PlanFoot';
import { PlanNext, PlanRest } from './PlanSide';
import { FundRequest, RateModal, SummaryModal } from './PlanWork';
import { PlanSlot, PlanToolsContext, type PlanTools } from './Slots';
import { useWords } from './useWords';
import '../../../styles/careplan.css';

const TONE: Record<string, Tone> = { active: 'good', in_review: 'info', returned: 'warn', draft: 'none', superseded: 'none', closed: 'none' };
const SLOT = [PlanSlot];

export function CarePlanView({ planId, embedded, onOpenPlan }: { planId: string; embedded?: boolean; onOpenPlan: (id: string) => void }) {
  const query = usePlan(planId);
  const body = <Loadable query={query} rows={10}>{(view) => <PlanBody view={view} embedded={embedded} onOpenPlan={onOpenPlan} reload={() => void query.refetch()} />}</Loadable>;
  if (!embedded && isMissing(query.error)) return <OrInError object="care_plan" id={planId}><Page>{body}</Page></OrInError>;
  return embedded ? body : <Page>{body}</Page>;
}

function PlanBody({ view, embedded, onOpenPlan, reload }: { view: PlanView; embedded?: boolean; onOpenPlan: (id: string) => void; reload: () => void }) {
  const { plan } = view; const signature = useMemberSignature('care_plan', plan.id); const [askSign, setAskSign] = useState(false); const back = useWayBack({ to: `/o/member/${plan.member_id}?tab=chart-care-plan`, label: 'Member' }, !embedded); const { can, meta, personName } = useMeta(); const { message, modal } = App.useApp(); const refresh = useRefreshClinical(); const ask = useAsk(); const today = useToday(); const label = usePickLabel(); const navigate = useNavigate(); const kept = useKeptWords();
  const inError = useMarkInError('care_plan', plan.id, () => onOpenPlan(''));
  const [goalEdit, setGoalEdit] = useState<{ goal?: GoalRow; domain?: string } | null>(null); const [actionEdit, setActionEdit] = useState<{ action?: ActionRow; goalId?: string } | null>(null); const [teamEdit, setTeamEdit] = useState<{ person?: TeamRow } | null>(null);
  const [threadOpen, setThreadOpen] = useState(() => new URLSearchParams(window.location.search).get('thread') === '1');
  const [progressGoal, setProgressGoal] = useState<GoalRow | null>(null); const [referGoal, setReferGoal] = useState<GoalRow | null>(null); const [stepsGoal, setStepsGoal] = useState<GoalRow | null>(null); const [rating, setRating] = useState<{ goal: GoalRow; index: number } | null>(null); const [asking, setAsking] = useState<'funds' | 'summary' | null>(null); const [signOpen, setSignOpen] = useState(false); const [compareOpen, setCompareOpen] = useState(false); const [libraryOpen, setLibraryOpen] = useState(false); const [submitOpen, setSubmitOpen] = useState(false);
  const [reviewer, setReviewer] = useState<string | null>(plan.reviewer_id ?? null); const [busy, setBusy] = useState(false); const [suggesting, setSuggesting] = useState(false); const [added, setAdded] = useState<Array<{ after: string; id: string; kind: 'objective' | 'action'; record?: string }>>([]); const [wanted, setWanted] = useState<string | null>(null); const [core, setCore] = useState<Core | null>(null);

  // One person writes at a time; the others read along. A returned plan is its author's: whoever sent it back reads along until they choose to edit it.
  const [helps, setHelps] = useState(false); const othersReturn = plan.status === 'returned' && meta.user.id !== (plan.submitted_by ?? plan.author_id); const reads = othersReturn && !helps;
  const pen = usePen('care_plan', plan.id, view.can.edit && !reads); const edit = view.can.edit && pen.state === 'mine';
  useEffect(() => { if (pen.state !== 'other') return undefined; const t = setInterval(reload, 10_000); return () => clearInterval(t); }, [pen.state, reload]);
  const words = useWords({ view, tab: pen.tab, on: edit, refresh: reload, onNew: (id, record) => setAdded((was) => was.map((a) => (a.id === id ? { ...a, record } : a))) });
  const [hadPen, setHadPen] = useState(false); if (edit && !hadPen) setHadPen(true);
  const lost = hadPen && pen.state === 'other'; const { unsaved, forget } = words;
  useEffect(() => { if (lost) kept(unsaved(), forget); // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lost]);

  const proposals = useProposals(view, (id) => { refresh(); onOpenPlan(id); });
  const done = () => { reload(); refresh(); };
  const run = async (work: () => Promise<unknown>, text?: string) => {
    setBusy(true);
    try { await words.flush(); await work(); if (text) message.success(text); done(); return true; }
    catch (e) { if (!(e && typeof e === 'object' && 'errorFields' in e)) message.error(errorText(e)); return false; } finally { setBusy(false); }
  };
  // A new line stays until its record is on the page.
  const fresh = useMemo(() => { const there = plainParts(view); return added.filter((a) => !a.record || !there.has(a.record)); }, [view, added]);
  const ghosts = JSON.stringify({ rows: proposals.rows, goals: proposals.goals }); const value = useMemo(() => planDoc(view, edit, JSON.parse(ghosts) as Ghosts, fresh), [view, edit, fresh, ghosts]);
  useEffect(() => { if (wanted && core) toPart(core, wanted); // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the new line has come onto the page
  }, [wanted]);

  /** A new line stands ready for its words. It becomes a record with the first of them, and goes again when it stays empty. */
  const add = (kind: 'objective' | 'action', goalId: string) => { const waiting = added.find((a) => a.after === goalId && a.kind === kind && !a.record); const id = waiting?.id ?? crypto.randomUUID(); if (!waiting) setAdded([...added, { after: goalId, id, kind }]); setWanted(`new:${id}:${kind}/${goalId}`); if (waiting) toPart(core, `new:${id}:${kind}/${goalId}`); };
  const drop = (id: string) => { words.drop(id); setAdded((was) => was.filter((a) => a.id !== id)); };
  const lineEnd = (key: string): boolean => {
    const { id, field } = splitKey(key); const goal = view.goals.find((g) => g.interventions.some((a) => a.id === id)); if (field === 'description' && goal?.interventions.at(-1)?.id === id) { add('action', goal.id); return true; }
    if (field.startsWith('action/')) { void words.flush().then(() => add('action', field.split('/')[1]!)); return true; } return false;
  };
  const tools: PlanTools = {
    view, edit, progress: plan.status === 'active' && can('care_plan_goal.edit'), proposals, run, goalForm: (goal) => setGoalEdit(goal ? { goal } : {}), actionForm: (action, goalId) => setActionEdit({ action, goalId }), record: setProgressGoal, refer: setReferGoal, steps: setStepsGoal, rate: (goal, index) => setRating({ goal, index }), add, drop, library: () => setLibraryOpen(true),
    move: (goal, by) => { const order = view.goals.map((g) => g.id); const i = order.indexOf(goal.id); [order[i], order[i + by]] = [order[i + by]!, order[i]!]; void run(() => Promise.all(order.map((id, position) => (view.goals.find((g) => g.id === id)?.position === position ? null : saveRow('care_plan_goal', id, { position }))))); },
    task: (action) => void run(() => cPost(`/interventions/${action.id}/task`), 'Task created'),
    remove: (what) => {
      if ('action' in what) modal.confirm({ title: 'Remove this action?', content: what.action.description, okText: 'Remove', okButtonProps: { danger: true }, onOk: () => run(() => removeRow('care_plan_intervention', what.action.id), 'Action removed') });
      else if ('objective' in what) { const list = what.goal.objectives ?? []; modal.confirm({ title: 'Remove this objective?', content: list[what.objective]?.text, okText: 'Remove', okButtonProps: { danger: true }, onOk: () => run(() => saveRow('care_plan_goal', what.goal.id, { objectives: list.filter((_, i) => i !== what.objective) }), 'Objective removed') }); }
      else modal.confirm({ title: 'Remove this goal and its actions?', content: what.goal.goal, okText: 'Remove', okButtonProps: { danger: true }, onOk: () => run(async () => { for (const a of what.goal.interventions) await removeRow('care_plan_intervention', a.id); await removeRow('care_plan_goal', what.goal.id); }, 'Goal removed') });
    },
  };

  const participationMissing = plan.member_participated === null || plan.member_participated === undefined; const blockers = [...view.problems, ...(participationMissing ? ['Member participation is required.'] : [])];
  const soon = plan.status === 'active' && Boolean(view.review.due) && !view.review.overdue && view.review.due! <= new Date(Date.parse(today) + 30 * 86_400_000).toISOString().slice(0, 10);
  const submit = async () => { if (await run(() => cPost(`/care-plans/${plan.id}/submit`, { reviewerId: reviewer }), 'Submitted for approval')) setSubmitOpen(false); };
  /** With something missing there is one list of it, beside the page: the button leads there. */
  const openSubmit = async () => { if (blockers.length) { const el = document.querySelector<HTMLElement>('.pl-next'); el?.scrollIntoView({ behavior: 'smooth', block: 'center' }); el?.focus({ preventScroll: true }); return; } if (await words.flush()) { reload(); setSubmitOpen(true); } else message.error('Some text isn’t saved yet. See the notice at the top of the page.'); };
  const approve = async () => {
    const comment = await ask({ title: 'Approve care plan', label: 'Comment', okText: 'Approve', intro: <p>Approving locks this version. It is not the member’s signature.</p> }); if (comment === null) return; setBusy(true);
    try { const r = await cPost<PlanView>(`/care-plans/${plan.id}/review`, { decision: 'approved', comment: comment || null }); message.success(`Care plan approved${r.tasksCreated ? `. ${r.tasksCreated} ${r.tasksCreated === 1 ? 'task' : 'tasks'} created` : ''}`); done(); } catch (e) { message.error(errorText(e)); } finally { setBusy(false); }
  };
  const sendBack = async () => { const comment = await ask({ title: 'Return care plan', label: 'What needs to change', okText: 'Return', required: true }); if (comment) void run(() => cPost(`/care-plans/${plan.id}/review`, { decision: 'returned', comment }), 'Returned'); };
  const newVersion = async () => {
    const reason = await ask({ title: 'Create new version', label: 'Change reason', okText: 'Create version', required: true, rows: 3 }); if (!reason) return; setBusy(true);
    try { const next = await cPost<PlanView>(`/care-plans/${plan.id}/new-version`, { reason }); message.success(`Version ${next.plan.version} created`); refresh(); onOpenPlan(next.plan.id); } catch (e) { message.error(errorText(e)); } finally { setBusy(false); }
  };
  const reviewed = async () => { const note = await ask({ title: 'Record review', label: 'Note', okText: 'Record review', rows: 3 }); if (note !== null) void run(() => cPost(`/care-plans/${plan.id}/reviewed`, { note: note || null }), 'Review recorded'); };
  const discard = () => modal.confirm({ title: 'Delete draft?', content: 'The draft and its goals are removed.', okText: 'Delete draft', okButtonProps: { danger: true }, onOk: async () => { try { words.forget(); await removeRow('care_plan', plan.id); message.success('Draft deleted'); refresh(); const other = view.versions.find((v) => v.id !== plan.id); onOpenPlan(other?.id ?? ''); } catch (e) { message.error(errorText(e)); } } });

  const active = plan.status === 'active'; const mayVersion = active && can('care_plan.create'); const template = `/care-plans/start?episode=${plan.episode_id}&plan=${plan.id}`;
  // The one solid button is the real next step of this version, for this person.
  const main = view.can.edit && othersReturn ? null : view.can.edit ? <Button type="primary" disabled={!edit} onClick={() => void openSubmit()}>Submit for approval</Button> : view.can.approve ? <Button type="primary" loading={busy} onClick={() => void approve()}>Approve</Button>
    : proposals.accepted > 0 ? <Button type="primary" loading={proposals.starting} onClick={proposals.start}>Start version {plan.version + 1} with {proposals.accepted === 1 ? '1 change' : `${proposals.accepted} changes`}</Button>
    : active && can('care_plan.edit') ? (view.review.overdue || soon ? <Button type="primary" onClick={() => void reviewed()}>Record review</Button> : !plan.member_signed_at && !plan.member_declined_signature && !signature.waiting ? (signature.mayAsk ? <Button type="primary" onClick={() => setAskSign(true)}>Ask for signature</Button> : <Button type="primary" onClick={() => setSignOpen(true)}>Record signature</Button>) : mayVersion ? <Button type="primary" loading={busy} onClick={() => void newVersion()}>Create new version</Button> : null) : null;
  const actions = (
    <>
      <MoreActions items={[
        ...(view.can.edit && reads ? [{ key: 'help', label: 'Edit this plan', onClick: () => setHelps(true) }] : []), ...(view.can.edit && othersReturn && helps ? [{ key: 'submit', label: 'Submit for approval', onClick: () => void openSubmit() }] : []),
        ...(edit ? [{ key: 'goal', label: 'Add goal', onClick: () => setGoalEdit({}) }, { key: 'library', label: 'Add from library', onClick: () => setLibraryOpen(true) }, { key: 'assessment', label: 'Add from assessment', onClick: () => void navigate(`${template}&from=assessment`) }, { key: 'template', label: 'Add from template', onClick: () => void navigate(template) }, { key: 'dates', label: 'Plan start and review cycle', onClick: () => setDates(true) }, { type: 'divider' as const }] : []),
        ...(active && can('care_plan.edit') ? [{ key: 'review', label: 'Record review', onClick: () => void reviewed() }] : []), ...(mayVersion ? [{ key: 'version', label: 'Create new version', onClick: () => void newVersion() }] : []),
        ...(view.versions.length > 1 ? [{ key: 'compare', label: 'Compare versions', onClick: () => setCompareOpen(true) }] : []), ...(view.copy_id ? [{ key: 'pdf', label: <Link to={`/o/document/${view.copy_id}`}>Open approved PDF</Link> }] : []), ...(can('flex_fund.create') && !['superseded', 'closed'].includes(plan.status) ? [{ key: 'funds', label: 'Request flexible funds', onClick: () => setAsking('funds') }] : []), { key: 'thread', label: 'Needs, notes and charges', onClick: () => setThreadOpen(true) }, ...(can('feature.print') ? [{ key: 'print', label: <Link to={`/care-plans/${plan.id}/print`}>Print member copy</Link> }] : []), ...(embedded ? [{ key: 'open', label: <Link to={`/care-plans/${plan.id}`}>Open full page</Link> }] : []),
        filesItem('care_plan', plan.id), historyItem('care_plan', plan.id),
        ...(view.can.edit && can('care_plan.delete') ? [{ type: 'divider' as const }, { key: 'delete', danger: true, label: 'Delete draft', onClick: discard }] : []),
        ...(plan.approved_at || plan.status === 'active' || plan.status === 'superseded' || plan.status === 'closed' ? inError.items : []),
      ]}>{view.can.approve && <Button loading={busy} onClick={() => void sendBack()}>Return</Button>}</MoreActions>
      {main}
      {inError.dialog}
    </>
  );
  const [dates, setDates] = useState(false);
  const s = words.saving; const failed = s.state === 'failed'; const state = s.state === 'saving' || s.state === 'waiting' ? 'Saving…' : failed ? <span className="pl-unsaved"><Icon name="warning" />Not saved</span> : s.at ? `Saved ${formatClock(s.at)}` : `Saved ${formatDateTime(plan.updated_at)}`;
  const nameOfPart = (key: string) => { const { object, id, field } = splitKey(key); if (object === 'care_plan') return ({ member_words: 'In my own words', summary: 'Summary', preferences: 'Preferences', culture: 'Culture, language and beliefs', strengths: 'Strengths', barriers: 'Barriers', graduation: 'Ready to leave the program when' } as Record<string, string>)[field] ?? 'Plan'; const i = view.goals.findIndex((g) => g.id === id || g.interventions.some((a) => a.id === id)); return i < 0 ? 'A goal' : `Goal ${i + 1}`; };
  const lock = plan.status === 'in_review' ? 'Locked until it is approved or returned.' : plan.status === 'active' ? `Locked when it was approved on ${formatDateTime(plan.approved_at)}. Progress can still be recorded.` : plan.status === 'superseded' ? 'This is an earlier version. It cannot be changed.' : plan.status === 'closed' ? 'This plan is closed.' : null;
  const comments = view.words.comments.map((c) => ({ id: c.id, by: c.by, at: formatDateTime(c.at), text: c.words, mayResolve: c.mayResolve, replies: c.replies.map((r) => ({ id: r.id, by: r.by, at: formatDateTime(r.at), text: r.words })) })); const root = { object: 'care_plan', record_id: plan.id };
  const standing = plan.status === 'active' && plan.start_date && String(plan.start_date).slice(0, 10) > agencyToday() ? `Approved, starts ${formatDate(plan.start_date)}` : label('care_plan_status', plan.status);
  return (
    <div className="pl">
      {embedded ? <div className="pl-embedded"><h2>Care plan <Status tone={TONE[plan.status] ?? 'none'}>{standing}</Status></h2><div className="pg-actions">{actions}</div></div>
        : <Head title={view.head.member ? `${view.head.member}’s care plan` : 'Care plan'} tab="Care plan" status={<Status tone={TONE[plan.status] ?? 'none'}>{standing}</Status>} back={back} about={<span className="pg-who"><MemberLink id={plan.member_id} name={view.head.member ? `${view.head.member}’s record` : plan._labels?.member_id} /><MemberFacts id={plan.member_id} /><span>{plan.number}, version {plan.version}</span></span>} actions={actions} />}

      {plan.status === 'returned' && <Alert className="ss-gap-bottom" type="warning" showIcon title={plan.returned_by ? `Returned for changes by ${personName(plan.returned_by)}` : 'Returned for changes'} description={<><div className="cl-pre l-any l-pre">{plan.return_comment}</div><span className="pl-none">{formatDateTime(plan.returned_at)}</span></>} />}
      {plan.approval_comment && active && <Alert className="ss-gap-bottom" type="info" showIcon title="Reviewer’s comment" description={<span className="cl-pre l-any l-pre">{plan.approval_comment}</span>} />}
      <PenNotice pen={pen} me={meta.user.id} />
      {lock && <p className="pl-lock"><Icon name="lock" /><span>{lock}</span></p>}
      {failed && <Alert className="ss-gap-bottom" type="warning" showIcon title={s.error ?? (s.problems.length === 1 ? '1 change is not saved' : `${s.problems.length} changes are not saved`)} description={s.problems.length ? <ul className="pl-todo">{s.problems.map((p) => <li key={p.key}><b>{nameOfPart(p.key)}:</b> {p.message}</li>)}</ul> : 'Your words are still on this page.'} action={<span className="dc-do">{s.problems.some((p) => p.stale) ? <Button size="small" onClick={() => kept(words.unsaved(), words.forget)}>Show saved version</Button> : <Button size="small" onClick={() => void words.flush()}>Try again</Button>}</span>} />}

      <PlanToolsContext value={tools}>
        <DocumentEditor
          label="Care plan" value={value} editable={edit} suggesting={edit && suggesting} me={meta.user.name} lang="en" state={state} onChange={words.onChange} bar={proposals.bar} notes={proposals.cards}
          parts={{ slot: SLOT, mine: words.mine, was: words.was, brought: words.start, ready: setCore, onLineEnd: lineEnd, insert: [{ key: 'goal', label: 'Goal', onClick: () => setGoalEdit({}) }, ...(view.goals.length ? [{ key: 'action', label: 'Action', onClick: () => { const g = goalHere(core, view) ?? view.goals.at(-1)!; add('action', g.id); } }, { key: 'objective', label: 'Objective', onClick: () => { const g = goalHere(core, view) ?? view.goals.at(-1)!; add('objective', g.id); } }] : []), { key: 'library', label: 'From library', onClick: () => setLibraryOpen(true) }, { key: 'template', label: 'From template', onClick: () => void navigate(template) }] }}
          tools={<Segmented size="small" className="pl-mode" value={suggesting ? 'suggest' : 'edit'} onChange={(v) => setSuggesting(v === 'suggest')} options={[{ value: 'edit', label: 'Editing' }, { value: 'suggest', label: 'Suggesting' }]} aria-label="Change process" />}
          suggestions={view.words.suggestions.map((x) => ({ id: x.id, by: x.by, why: x.why ?? undefined, at: formatDateTime(x.at) }))}
          onSuggested={(x) => void act('keep_suggestion', { ...root, ids: [String(x.id)] }).catch((e: unknown) => message.error(errorText(e)))} onReason={async (id, why) => { await act('keep_suggestion', { ...root, ids: [String(id)], why }); }}
          onSettled={(ids, taken) => void act('keep_suggestion', { ...root, ids: ids.map(String), settled: taken ? 'accepted' : 'rejected' }).catch((e: unknown) => message.error(errorText(e)))}
          comments={comments} onReply={async (id, text) => { await act('comment_on_document', { ...root, words: text, reply_to: id }); reload(); }} onResolve={async (id) => { await act('resolve_comment', { ...root, id }); reload(); }}
          onComment={can('care_plan.view') && (edit || !view.can.edit) ? async (text, quote, _id, part) => { try { if (edit) await words.flush(); const { object, id, field } = splitKey(part!.key); await act('comment_on_document', { ...root, words: text, quote, part: { object, id, field, doc: part!.doc } }); reload(); } catch (e) { message.error(errorText(e)); throw e; } } : undefined}
          head={<PlanHead view={view} />} foot={<ConfigProvider componentDisabled={view.can.edit && !edit ? true : undefined}><PlanFoot view={view} run={run} asked={signature} onAsk={() => setAskSign(true)} onAddGoal={(domain) => setGoalEdit({ domain })} onSign={() => setSignOpen(true)} onTeam={(person) => setTeamEdit(person ? { person } : {})} /></ConfigProvider>}
          about={<PlanNext view={view} blockers={blockers} soon={soon} asks={proposals.asks} onGoal={(goal) => setGoalEdit({ goal })} />}
          rest={<><OwnFields object="care_plan" record={plan as unknown as RecordRow} onSave={edit ? async (patch) => { if (!(await run(() => api(`/api/o/care_plan/${plan.id}`, { method: 'PATCH', json: patch }), 'Fields saved'))) throw new Error('Not saved'); } : undefined} /><PlanRest view={view} run={run} onOpenPlan={onOpenPlan} onCompare={() => setCompareOpen(true)} onRecord={setProgressGoal} onSend={() => setAsking('summary')} /></>}
        />
      </PlanToolsContext>

      {proposals.dialog}
      {rating && <RateModal goal={rating.goal} index={rating.index} run={run} onClose={() => setRating(null)} />}
      {asking === 'funds' && <FundRequest view={view} run={run} onClose={() => setAsking(null)} />}
      {asking === 'summary' && <SummaryModal view={view} run={run} onClose={() => setAsking(null)} />}
      {referGoal && <NewReferralDrawer open onClose={() => setReferGoal(null)} member={{ id: String(plan.member_id), name: String(plan._labels?.member_id ?? '') }} from={{ goalId: referGoal.id, episodeId: String(plan.episode_id ?? '') || null, reason: [referGoal.problem, referGoal.goal].filter(Boolean).join('\n') }} />}
      {stepsGoal && <GoalSteps episodeId={plan.episode_id} goal={{ text: stepsGoal.goal, domain: stepsGoal.domain, problem: stepsGoal.problem, measurable: stepsGoal.measurable }} objectives={(stepsGoal.objectives ?? []) as StepObjective[]} interventions={stepsGoal.interventions.filter((a) => a.status !== 'cancelled')} madeFor={stepsGoal.steps_for} onClose={() => setStepsGoal(null)}
        onSave={async (s) => { const ok = await run(() => act('set_goal_steps', { goal_id: stepsGoal.id, objectives: s.objectives.map((o) => ({ text: o.text, target_date: o.target_date ?? null, status: o.status ?? null, days: o.days ?? null })), add_actions: s.interventions.filter((a) => !a.id).map((a) => ({ description: a.description, responsible_type: a.responsible_type ?? 'staff', frequency: a.frequency ?? null })), remove_action_ids: s.removed.map((a) => a.id!) }), 'Saved'); if (!ok) throw new Error('Not saved.'); }} />}
      <GoalDrawer ecm={view.ecm} open={Boolean(goalEdit)} onClose={() => setGoalEdit(null)} onSaved={done} plan={plan} goal={goalEdit?.goal} defaults={goalEdit?.domain ? { domain: goalEdit.domain, position: lastPlace(view.goals) } : { position: lastPlace(view.goals) }} />
      <ActionDrawer open={Boolean(actionEdit)} onClose={() => setActionEdit(null)} onSaved={done} plan={plan} goals={view.goals} team={view.team} action={actionEdit?.action} goalId={actionEdit?.goalId} progressOnly={!view.can.edit} />
      <TeamDrawer open={Boolean(teamEdit)} onClose={() => setTeamEdit(null)} onSaved={done} plan={plan} person={teamEdit?.person} />
      <ProgressModal goal={progressGoal} onClose={() => setProgressGoal(null)} onSaved={done} />
      {askSign && <AskSignature object="care_plan" recordId={plan.id} signers={signature.state?.signers ?? []} onClose={() => setAskSign(false)} />}
      <SignatureModal open={signOpen} onClose={() => setSignOpen(false)} onSaved={done} planId={plan.id} memberId={plan.member_id} member={view.head.member} />
      <ThreadDrawer id={plan.id} open={threadOpen} onClose={() => setThreadOpen(false)} />
      <CompareDrawer open={compareOpen} onClose={() => setCompareOpen(false)} planId={plan.id} versions={view.versions} />
      <TemplateDrawer open={libraryOpen} onClose={() => setLibraryOpen(false)} onApplied={done} planId={plan.id} goals={view.goals} />
      <DatesModal open={dates} onClose={() => setDates(false)} plan={plan} enrolled={view.head.enrolled} dated={view.goals.some((g) => g.target_date || g.objectives?.some((o) => o.target_date) || g.interventions.some((a) => a.due_date))} run={run} />
      <Modal open={submitOpen} onCancel={() => setSubmitOpen(false)} title="Submit for approval" okText="Submit" okButtonProps={{ loading: busy }} onOk={() => void submit()} destroyOnHidden>
        <div className="l-flex l-col l-g8 l-min0">
          <label htmlFor="clp-reviewer" className="cl-ask-label">Reviewer (optional)</label>
          <UserInput reviewers={{ episode: plan.episode_id }} id="clp-reviewer" value={reviewer ?? undefined} onChange={(v) => setReviewer((v as string | null) ?? null)} />
          <span className="pl-none">{view.head.reviewer ? `If empty, ${view.head.reviewer} reviews it.` : 'This case has no supervisor. Without a reviewer, the plan waits in the review list until somebody takes it.'}</span>
        </div>
      </Modal>
    </div>
  );
}

const goalHere = (core: Core | null, view: PlanView): GoalRow | undefined => { const $from = core?.state.selection.$from; const node = $from && $from.depth > 0 ? $from.node(1) : null; const key = node?.type.name === 'part' ? splitKey(node.attrs.key as string) : null; return key ? view.goals.find((g) => g.id === key.id || g.interventions.some((a) => a.id === key.id) || key.field.endsWith(`/${g.id}`)) : undefined; };
function toPart(core: Core | null, key: string) { if (!core || core.isDestroyed) return; let at = -1; core.state.doc.forEach((n, pos) => { if (n.type.name === 'part' && n.attrs.key === key) at = pos; }); if (at >= 0) core.chain().focus(at + 2).scrollIntoView().run(); }
