// One care plan version, read and written as a document: the member's Care plan place and /care-plans/:id are this one page. The goals stand first; what is still to do, with its button, stands beside
// them once. Precedents on Mobbin (2026-12-29): Grammarly's and Slite's documents (the text at once, what to mend beside it). The words are edited on the page; goals,
// objectives and actions stay records, with their status, person and date in the text. An approved plan is locked: progress and comments go on, the
// words need a new version. AI proposals stand in the text with their source beside them. The owner approved the pictures of this page on 2026-12-23.
import { filesItem, historyItem } from '../../../platform/FieldValue';
import type { Editor as Core } from '@tiptap/react';
import { App, Button, ConfigProvider, Drawer, Segmented, type ButtonProps } from 'antd';
import { cloneElement, isValidElement, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { agencyToday, formatClock, formatDate, formatDateTime } from '../../../lib/format';
import { openAsk } from '../../../platform/ask-focus';
import { memberWay } from '../../../lib/member-places';
import { useWayBack } from '../../../lib/way-back';
import { api, isMissing } from '../../../lib/api';
import type { RecordRow } from '../../../lib/types';
import { OwnFields } from '../OwnFields';
import { useMeta } from '../../../lib/meta';
import { DocumentEditor } from '../../../ui/document/Editor';
import { PenNotice, useKeptWords, usePen, usePenSituation } from '../../../ui/document/pen';
import { Icon } from '../../../ui/Icon';
import { useSize } from '../../../ui/size';
import { Head, MoreActions, Notice, Page, Panel, Status } from '../../../ui/Page';
import { useMarkInError } from '../../../platform/EnteredInError';
import { OrInError } from '../../../platform/EnteredInErrorPage';
import { act } from '../../cards/data';
import { MemberPaper } from '../../members/Paper';
import { MemberFacts } from '../../members/Head';
import { cPost, errorText, useRefreshClinical } from '../api';
import { Loadable, MemberLink, usePickLabel } from '../shared';
import { useProposals } from './ai';
import { TemplateDrawer } from './Compare';
import { ActionDrawer, DatesModal, GoalDrawer, TeamDrawer } from './Editors';
import { GoalSteps, type StepObjective } from './GoalSteps';
import { lastPlace, PLAN_TONE, removeRow, saveRow, usePlan, type ActionRow, type GoalRow, type PlanView, type TeamRow } from './data';
import { usePlanActs, type PlanDone } from './PlanActs';
import { planDoc, plainParts, splitKey, type Ghosts } from './plan-doc';
import { PlanFinished } from './PlanFinished';
import { PlanFoot } from './PlanFoot';
import { PlanNext, PlanRest } from './PlanSide';
import { quoted } from '../../../lib/quote';
import { PlanSteps, topicsOf } from './PlanSteps';
import { SuggestButton, SuggestedPlan, useSuggestions, type SuggestField } from './suggest';
import { AboutWrite, BeforeSubmit, GoalWrite } from './PlanWrite';
import { PlanRead } from './PlanRead';
import { PlaceActions } from '../../../platform/Places';
import { TopicArt } from '../interview/TopicArt';
import { RateModal } from './PlanWork';
import { PlanSlot, PlanToolsContext, type PlanTools } from './Slots';
import { useWords } from './useWords';
import '../../../styles/careplan.css';

const SLOT = [PlanSlot];
const WORDS = [['member_words', 'Member’s words'], ['summary', 'Summary'], ['preferences', 'Preferences'], ['culture', 'Culture, language and beliefs'], ['strengths', 'Strengths'], ['barriers', 'Barriers'], ['graduation', 'Graduation criteria']] as const;

export function CarePlanView({ planId, onOpenPlan, inPlace }: { planId: string; onOpenPlan: (id: string) => void; /** Inside the member's Care plan place, which has its own frame and name. */ inPlace?: boolean }) {
  const query = usePlan(planId); const [done, setDone] = useState<PlanDone | null>(null);
  if (done && query.data) { const finished = <PlanFinished view={query.data} done={done} onRead={() => setDone(null)} reload={() => void query.refetch()} />; return inPlace ? finished : <Page cards>{finished}</Page>; }
  const body = <Loadable query={query} rows={10}>{(view) => <PlanBody view={view} inPlace={inPlace} onOpenPlan={onOpenPlan} onDone={setDone} reload={() => void query.refetch()} />}</Loadable>;
  if (inPlace) return <div className="is-paper">{body}</div>;
  return isMissing(query.error) ? <OrInError object="care_plan" id={planId}><Page>{body}</Page></OrInError> : query.data ? body : <Page>{body}</Page>;
}

function PlanBody({ view, inPlace, onOpenPlan, onDone, reload }: { view: PlanView; inPlace?: boolean; onOpenPlan: (id: string) => void; onDone: (done: PlanDone) => void; reload: () => void }) {
  const { plan } = view; const size = useSize(); const narrow = size !== 'web'; const phone = size === 'phone'; const back = useWayBack(memberWay(plan.member_id, view.head.member ?? plan._labels?.member_id, 'care-plan')); const { can, meta, personName } = useMeta(); const { message, modal } = App.useApp(); const refresh = useRefreshClinical(); const label = usePickLabel(); const navigate = useNavigate(); const kept = useKeptWords();
  const inError = useMarkInError('care_plan', plan.id, () => onOpenPlan(''));
  const [goalEdit, setGoalEdit] = useState<{ goal?: GoalRow; domain?: string } | null>(null); const [actionEdit, setActionEdit] = useState<{ action?: ActionRow; goalId?: string } | null>(null); const [teamEdit, setTeamEdit] = useState<{ person?: TeamRow } | null>(null);
  const [stepsGoal, setStepsGoal] = useState<GoalRow | null>(null); const [rating, setRating] = useState<{ goal: GoalRow; index: number } | null>(null); const [libraryOpen, setLibraryOpen] = useState(false); const [suggesting, setSuggesting] = useState(false); const [added, setAdded] = useState<Array<{ after: string; id: string; kind: 'objective' | 'action'; record?: string }>>([]); const [wanted, setWanted] = useState<string | null>(null); const [core, setCore] = useState<Core | null>(null);

  // One person writes at a time; the others read along. A returned plan is its author's: whoever sent it back reads along until they choose to edit it.
  const [helps, setHelps] = useState(false); const othersReturn = plan.status === 'returned' && meta.user.id !== (plan.submitted_by ?? plan.author_id); const reads = othersReturn && !helps;
  const pen = usePen('care_plan', plan.id, view.can.edit && !reads); const edit = view.can.edit && pen.state === 'mine';
  const penNow = usePenSituation(pen, meta.user.id);
  useEffect(() => { if (pen.state !== 'other') return undefined; const t = setInterval(reload, 10_000); return () => clearInterval(t); }, [pen.state, reload]);
  const words = useWords({ view, tab: pen.tab, on: edit, refresh: reload, onNew: (id, record) => setAdded((was) => was.map((a) => (a.id === id ? { ...a, record } : a))) });
  const [hadPen, setHadPen] = useState(false); if (edit && !hadPen) setHadPen(true);
  const lost = hadPen && pen.state === 'other'; const { unsaved, forget } = words;
  useEffect(() => { if (lost) kept(unsaved(), forget); // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lost]);

  const proposals = useProposals(view, (id) => { refresh(); onOpenPlan(id); });
  const done = () => { reload(); refresh(); };
  const run = async (work: () => Promise<unknown>, text?: string) => {
    try { await words.flush(); await work(); if (text) message.success(text); done(); return true; }
    catch (e) { if (!(e && typeof e === 'object' && 'errorFields' in e)) message.error(errorText(e)); return false; }
  };
  const suggestions = useSuggestions(view.plan.id);
  const [asked] = useState(() => new URLSearchParams(window.location.search).get('thread') === '1'); const acts = usePlanActs({ view, run, reload, onOpenPlan, onDone, first: asked ? 'thread' : null }); const { may } = acts;
  // A new line stays until its record is on the page.
  const fresh = useMemo(() => { const there = plainParts(view); return added.filter((a) => !a.record || !there.has(a.record)); }, [view, added]);
  const ghosts = JSON.stringify({ rows: proposals.rows, goals: proposals.goals });
  useEffect(() => { if (wanted && core) toPart(core, wanted); // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the new line has come onto the page
  }, [wanted]);

  /** A new line stands ready for its words. It becomes a record with the first of them, and goes again when it stays empty. */
  const add = (kind: 'objective' | 'action', goalId: string) => { const waiting = added.find((a) => a.after === goalId && a.kind === kind && !a.record); const id = waiting?.id ?? crypto.randomUUID(); if (!waiting) setAdded([...added, { after: goalId, id, kind }]); setWanted(`new:${id}:${kind}/${goalId}`); if (waiting) { if (core && shape === 'document') toPart(core, `new:${id}:${kind}/${goalId}`); else document.querySelector<HTMLElement>(`textarea[data-part="new:${id}:${kind}/${goalId}"]`)?.focus(); } };
  const drop = (id: string) => { words.drop(id); setAdded((was) => was.filter((a) => a.id !== id)); };
  const lineEnd = (key: string): boolean => {
    const { id, field } = splitKey(key); const goal = view.goals.find((g) => g.interventions.some((a) => a.id === id)); if (field === 'description' && goal?.interventions.at(-1)?.id === id) { add('action', goal.id); return true; }
    if (field.startsWith('action/')) { void words.flush().then(() => add('action', field.split('/')[1]!)); return true; } return false;
  };
  const tools: PlanTools = {
    view, edit, progress: plan.status === 'active' && can('care_plan_goal.edit'), proposals, run, goalForm: (goal) => setGoalEdit(goal ? { goal } : {}), actionForm: (action, goalId) => setActionEdit({ action, goalId }), record: acts.progress, refer: acts.refer, steps: setStepsGoal, rate: (goal, index) => setRating({ goal, index }), add, drop, library: () => setLibraryOpen(true),
    move: (goal, by) => { const order = view.goals.map((g) => g.id); const i = order.indexOf(goal.id); [order[i], order[i + by]] = [order[i + by]!, order[i]!]; void run(() => Promise.all(order.map((id, position) => (view.goals.find((g) => g.id === id)?.position === position ? null : saveRow('care_plan_goal', id, { position }))))); },
    task: (action) => void run(() => cPost(`/interventions/${action.id}/task`), 'Task created'),
    remove: (what) => {
      if ('action' in what) modal.confirm({ title: 'Remove this action?', content: what.action.description, okText: 'Remove', okButtonProps: { danger: true }, onOk: () => run(() => (can('care_plan_intervention.delete') ? removeRow('care_plan_intervention', what.action.id) : saveRow('care_plan_intervention', what.action.id, { status: 'cancelled' })), 'Action removed') });
      else if ('objective' in what) { const list = what.goal.objectives ?? []; modal.confirm({ title: 'Remove this objective?', content: list[what.objective]?.text, okText: 'Remove', okButtonProps: { danger: true }, onOk: () => run(() => saveRow('care_plan_goal', what.goal.id, { objectives: list.filter((_, i) => i !== what.objective) }), 'Objective removed') }); }
      else modal.confirm({ title: 'Remove this goal and its actions?', content: what.goal.goal, okText: 'Remove', okButtonProps: { danger: true }, onOk: () => run(async () => { for (const a of what.goal.interventions) await removeRow('care_plan_intervention', a.id); await removeRow('care_plan_goal', what.goal.id); }, 'Goal removed') });
    },
  };

  const blockers = acts.missing;
  // Three shapes of one page: a draft is written step by step, a finished plan is read, and the whole text stands as one document for comments and wording.
  const [params, setParams] = useSearchParams(); const shape = params.get('view') === 'document' ? 'document' : view.can.edit && !reads ? 'steps' : 'read';
  const asShape = (to: 'document' | null) => void words.flush().then((ok) => { if (ok) setParams((q) => { if (to) q.set('view', to); else q.delete('view'); return q; }, { replace: true }); });
  const topics = topicsOf(view, blockers, suggestions.list.length, suggestions.working.length > 0 || suggestions.failed.length > 0 || suggestions.uncovered.length > 0 || suggestions.pressed); const [chosen, setChosen] = useState<string | null>(null);
  // A notification leads to what the AI wrote (?at=suggested); “Try again” there asks once more for what failed.
  const [query, setQuery] = useSearchParams(); const again = query.get('again'); const askAgain = suggestions.ask.mutate;
  useEffect(() => { if (query.get('at') !== 'suggested') return; setChosen('suggested'); if (again === null) return; const [goal, field] = again.split(':'); askAgain({ goal_id: goal || null, field: (field || null) as SuggestField | null, more: true }); setQuery((q) => { q.delete('again'); return q; }, { replace: true }); }, [query, again, askAgain, setQuery]);
  const topic = topics.find((t) => t.key === chosen)?.key ?? (topics.find((t) => t.missing && t.key !== 'finish') ?? topics[0]!).key;
  const value = useMemo(() => planDoc(view, edit, JSON.parse(ghosts) as Ghosts, fresh), [view, edit, fresh, ghosts]);
  /** Another topic opens once what was typed here is saved. */
  const go = (key: string) => void words.flush().then((ok) => { if (ok) { setChosen(key); setWanted(null); window.scrollTo({ top: 0 }); } else message.error('Some text isn’t saved yet. See the notice at the top of the page.'); });
  /** With something missing there is one list of it, beside the page: the button leads there. */
  const openSubmit = async () => { if (blockers.length) { const el = document.querySelector<HTMLElement>('.pl-next'); el?.scrollIntoView({ behavior: 'smooth', block: 'center' }); el?.focus({ preventScroll: true }); return; } if (await words.flush()) { reload(); acts.open('submit'); } else message.error('Some text isn’t saved yet. See the notice at the top of the page.'); };
  const discard = () => modal.confirm({ title: 'Delete draft?', content: 'The draft and its goals are removed.', okText: 'Delete draft', okButtonProps: { danger: true }, onOk: async () => { try { words.forget(); await removeRow('care_plan', plan.id); message.success('Draft deleted'); refresh(); const other = view.versions.find((v) => v.id !== plan.id); onOpenPlan(other?.id ?? ''); } catch (e) { message.error(errorText(e)); } } });

  const active = plan.status === 'active'; const template = `/care-plans/start?episode=${plan.episode_id}&plan=${plan.id}`;
  // The one solid button is the real next step of this version, for this person.
  const main = view.can.edit && othersReturn ? null : view.can.edit ? <Button type={blockers.length ? 'default' : 'primary'} disabled={!edit || blockers.length > 0} onClick={() => void openSubmit()}>Submit for approval</Button> : view.can.approve ? <Button type="primary" loading={acts.busy} onClick={() => void acts.approve()}>Approve</Button>
    : proposals.accepted > 0 ? <Button type="primary" loading={proposals.starting} onClick={proposals.start}>Start version {plan.version + 1} with {proposals.accepted === 1 ? '1 change' : `${proposals.accepted} changes`}</Button>
    : may.review && (view.review.overdue || acts.soon) ? <Button type="primary" onClick={() => void acts.recordReview()}>Record review</Button>
    : active && may.sign ? <Button type="primary" onClick={acts.sign}>{acts.signature.mayAsk ? (phone ? 'Ask to sign' : 'Ask for signature') : 'Record signature'}</Button>
    : acts.next ? <Link to={`/care-plans/${acts.next.id}`}><Button>Open version {acts.next.version}</Button></Link> : null;
  const sendBack = view.can.approve && <Button loading={acts.busy} onClick={() => void acts.sendBack()}>Return</Button>;
  const sureRef = useRef<() => void>(() => {}); const [useAllWords, setUseAllWords] = useState<string | null>(null);
  const menu = [
        ...(shape === 'steps' && useAllWords ? [{ key: 'use-all', label: useAllWords, onClick: () => sureRef.current() }] : []),
        ...(shape === 'steps' && suggestions.on ? [{ key: 'ask', label: 'Ask the assistant', onClick: openAsk }] : []),
        ...(shape === 'steps' && edit && !inPlace && narrow ? [{ key: 'later', label: 'Save and finish later', onClick: () => void words.flush().then((ok) => { if (ok) void navigate(back.to); }) }] : []),
        ...(shape === 'document' ? [{ key: 'short', label: view.can.edit && !reads ? 'Back to the steps' : 'Back to the plan', onClick: () => asShape(null) }] : [{ key: 'doc', label: 'Read or edit as one document', onClick: () => asShape('document') }]),
        ...(view.can.edit && othersReturn && helps ? [{ key: 'submit', label: 'Submit for approval', onClick: () => void openSubmit() }] : []),
        ...(edit ? [{ key: 'goal', label: 'Add goal', onClick: () => setGoalEdit({}) }, { key: 'library', label: 'Add from library', onClick: () => setLibraryOpen(true) }, { key: 'assessment', label: 'Add from assessment', onClick: () => void navigate(`${template}&from=assessment`) }, { key: 'template', label: 'Add from template', onClick: () => void navigate(template) }, { key: 'dates', label: 'Plan start and review cycle', onClick: () => setDates(true) }, { type: 'divider' as const }] : []),
        ...(may.review ? [{ key: 'review', label: 'Record review', onClick: () => void acts.recordReview() }] : []), 
        ...(view.versions.length > 1 ? [{ key: 'compare', label: 'Compare versions', onClick: () => acts.open('compare') }] : []), ...(view.copy_id ? [{ key: 'pdf', label: <Link to={`/o/document/${view.copy_id}`}>Open approved PDF</Link> }] : []), ...(may.funds ? [{ key: 'funds', label: 'Request flexible funds', onClick: () => acts.open('funds') }] : []), { key: 'thread', label: 'Needs, notes and charges', onClick: () => acts.open('thread') }, ...(can('feature.print') ? [{ key: 'print', label: <Link to={`/care-plans/${plan.id}/print`}>Print member copy</Link> }] : []),
        filesItem('care_plan', plan.id), historyItem('care_plan', plan.id),
        ...(view.can.edit && can('care_plan.delete') ? [{ type: 'divider' as const }, { key: 'delete', danger: true, label: 'Delete draft', onClick: discard }] : []),
        ...(plan.approved_at || plan.status === 'active' || plan.status === 'superseded' || plan.status === 'closed' ? inError.items : []),
  ];
  const actions = (
    <>
      {/* Held elsewhere the dots are alone: with this empty mark they still stand in the head’s line. */ shape === 'steps' && pen.state === 'other' && !narrow && <span />}
      {shape === 'steps' && view.can.edit && pen.state !== 'other' && !inPlace && !narrow && <Button onClick={() => void words.flush().then((ok) => { if (ok) void navigate(back.to); })}>Save and finish later</Button>}
      {shape === 'read' && (may.version || (view.can.edit && reads)) && <Button loading={acts.busy} onClick={() => (may.version ? void acts.newVersion() : setHelps(true))}>Edit</Button>}
      <MoreActions items={menu} />
      {inError.dialog}
    </>
  );
  const [dates, setDates] = useState(false); const [panel, setPanel] = useState<'team' | 'copy' | null>(null);
  const s = words.saving; const failed = s.state === 'failed'; const state = s.state === 'saving' || s.state === 'waiting' ? 'Saving…' : failed ? <span className="pl-unsaved"><Icon name="warning" />Not saved</span> : s.at ? `Saved ${formatClock(s.at)}` : `Saved ${formatDateTime(plan.updated_at)}`;
  const nameOfPart = (key: string) => { const { object, id, field } = splitKey(key); if (object === 'care_plan') return ({ member_words: 'Member’s words', summary: 'Summary', preferences: 'Preferences', culture: 'Culture, language and beliefs', strengths: 'Strengths', barriers: 'Barriers', graduation: 'Graduation criteria' } as Record<string, string>)[field] ?? 'Plan'; const i = view.goals.findIndex((g) => g.id === id || g.interventions.some((a) => a.id === id)); return i < 0 ? 'A goal' : `Goal ${i + 1}`; };
  const lock = plan.status === 'superseded' ? 'This is an earlier version. It cannot be changed.' : plan.status === 'closed' ? 'This plan is closed.' : null;
  const comments = view.words.comments.map((c) => ({ id: c.id, by: c.by, at: formatDateTime(c.at), text: c.words, mayResolve: c.mayResolve, replies: c.replies.map((r) => ({ id: r.id, by: r.by, at: formatDateTime(r.at), text: r.words })) })); const root = { object: 'care_plan', record_id: plan.id };
  const standing = plan.status === 'active' && plan.start_date && String(plan.start_date).slice(0, 10) > agencyToday() ? `Approved, starts ${formatDate(plan.start_date)}` : label('care_plan_status', plan.status);
  const when = plan.approved_at ? (narrow && active ? `locked ${formatDate(plan.approved_at)}` : `approved ${formatDate(plan.approved_at)}${active ? ', locked' : ''}`) : plan.start_date ? `starts ${formatDate(plan.start_date)}` : null;
  const state_ = <Status key="st" tone={PLAN_TONE[plan.status] ?? 'none'}>{standing}</Status>; const version = `Version ${plan.version}${when ? `, ${when}` : ''}`;
  const signsNext = active && may.sign && !view.review.overdue && !acts.soon && !proposals.accepted;
  const foot = (only?: 'team' | 'finish') => <ConfigProvider componentDisabled={view.can.edit && !edit ? true : undefined}><PlanFoot only={only} listed={only === 'finish' && blockers.some((b) => /^Member participation/i.test(b))} view={view} run={run} asked={/* Offered once: by the next step when that is what it says. */ signsNext ? { ...acts.signature, mayAsk: false } : acts.signature} onAsk={() => acts.open('ask-signature')} onAddGoal={(domain) => setGoalEdit({ domain })} onSign={() => acts.open('record-signature')} onTeam={(person) => setTeamEdit(person ? { person } : {})} /></ConfigProvider>;
  const next = <PlanNext act={(sendBack || main) && <>{sendBack}{main}</>} waitsFor={reads ? personName(plan.submitted_by ?? plan.author_id) : null} view={view} blockers={blockers} soon={acts.soon} asks={proposals.asks} onGoal={(goal) => setGoalEdit({ goal })} />;
  const rest = <><OwnFields object="care_plan" record={plan as unknown as RecordRow} onSave={edit ? async (patch) => { if (!(await run(() => api(`/api/o/care_plan/${plan.id}`, { method: 'PATCH', json: patch }), 'Fields saved'))) throw new Error('Not saved'); } : undefined} /><PlanRest view={view} run={run} onOpenPlan={onOpenPlan} onCompare={() => acts.open('compare')} onRecord={acts.progress} onSend={() => acts.open('summary')} /></>;
  const doc = <DocumentEditor
          label="Care plan" value={value} editable={edit} suggesting={edit && suggesting} me={meta.user.name} lang="en" state={state} onChange={words.onChange} bar={proposals.bar} notes={proposals.cards}
          parts={{ slot: SLOT, mine: words.mine, was: words.was, brought: words.start, ready: setCore, onLineEnd: lineEnd, insert: [{ key: 'goal', label: 'Goal', onClick: () => setGoalEdit({}) }, ...(view.goals.length ? [{ key: 'action', label: 'Action', onClick: () => { const g = goalHere(core, view) ?? view.goals.at(-1)!; add('action', g.id); } }, { key: 'objective', label: 'Objective', onClick: () => { const g = goalHere(core, view) ?? view.goals.at(-1)!; add('objective', g.id); } }] : []), { key: 'library', label: 'From library', onClick: () => setLibraryOpen(true) }, { key: 'template', label: 'From template', onClick: () => void navigate(template) }] }}
          tools={<Segmented size="small" className="pl-mode" value={suggesting ? 'suggest' : 'edit'} onChange={(v) => setSuggesting(v === 'suggest')} options={[{ value: 'edit', label: 'Editing' }, { value: 'suggest', label: 'Suggesting' }]} aria-label="Change process" />}
          suggestions={view.words.suggestions.map((x) => ({ id: x.id, by: x.by, why: x.why ?? undefined, at: formatDateTime(x.at) }))}
          onSuggested={(x) => void act('keep_suggestion', { ...root, ids: [String(x.id)] }).catch((e: unknown) => message.error(errorText(e)))} onReason={async (id, why) => { await act('keep_suggestion', { ...root, ids: [String(id)], why }); }}
          onSettled={(ids, taken) => void act('keep_suggestion', { ...root, ids: ids.map(String), settled: taken ? 'accepted' : 'rejected' }).catch((e: unknown) => message.error(errorText(e)))}
          comments={comments} onReply={async (id, text) => { await act('comment_on_document', { ...root, words: text, reply_to: id }); reload(); }} onResolve={async (id) => { await act('resolve_comment', { ...root, id }); reload(); }}
          onComment={can('care_plan.view') && (edit || !view.can.edit) ? async (text, quote, _id, part) => { try { if (edit) await words.flush(); const { object, id, field } = splitKey(part!.key); await act('comment_on_document', { ...root, words: text, quote, part: { object, id, field, doc: part!.doc } }); reload(); } catch (e) { message.error(errorText(e)); throw e; } } : undefined}
          quiet foot={foot()}
          about={next}
          rest={rest}
        />;
  /* Read (PlanRead.tsx): beside the title Edit, the one next step and the dots. On a phone with a step, Edit stands under the dots. */
  const canEdit = may.version || (view.can.edit && reads); const editPlan = () => (may.version ? void acts.newVersion() : setHelps(true));
  const editInMenu = phone && Boolean(main || sendBack);
  const dots = <MoreActions items={[
    ...(editInMenu && canEdit ? [{ key: 'change', label: 'Edit', onClick: editPlan }] : []),
    { key: 'all', label: 'Signatures, team and participation', onClick: () => setPanel('team') },
    { key: 'copy', label: 'Member copy, versions and fields', onClick: () => setPanel('copy') },
    ...(may.progress && view.goals.length ? [{ key: 'progress', label: 'Record progress', children: view.goals.map((g) => ({ key: `progress-${g.id}`, label: g.goal.length > 48 ? `${g.goal.slice(0, 48).replace(/\s+\S*$/, '')}…` : g.goal, onClick: () => acts.progress(g) })) }] : []),
    { type: 'divider' as const }, ...menu,
  ]} />;
  const top = <>{!editInMenu && canEdit && <Button loading={acts.busy} onClick={editPlan}>Edit</Button>}{sendBack}{main}{dots}</>;
  const waits = [
    !active && state_, !active && <span key="v">{version}</span>,
    reads && <span key="r">{personName(plan.submitted_by ?? plan.author_id)} changes the plan and sends it again</span>,
    plan.status === 'in_review' && <span key="s">Submitted by {personName(plan.submitted_by)} on {formatDateTime(plan.submitted_at)}</span>,
    view.head.due && !active && !['superseded', 'closed'].includes(plan.status) && <span key="d">Due {formatDate(view.head.due)}, health plan timing not yet confirmed</span>,
  ].filter(Boolean);
  const notices = <Notice of={[
        plan.status === 'returned' && { tone: 'warn', title: `${plan.returned_by ? `Returned for changes by ${personName(plan.returned_by)}` : 'Returned for changes'}, ${formatDateTime(plan.returned_at)}`, why: <span className="l-pre">{plan.return_comment}</span> },
        active && plan.approval_comment && { tone: 'info', title: 'Reviewer’s comment', why: <span className="l-pre">{plan.approval_comment}</span> },
        shape === 'read' && active && (view.review.overdue || acts.soon) && { tone: view.review.overdue ? 'bad' : 'warn', title: 'Review the plan with the member', why: `${view.review.overdue ? 'Was due' : 'Due'} ${formatDate(view.review.due)}` },
        failed && { tone: 'warn', title: s.error ?? (s.problems.length === 1 ? '1 change is not saved' : `${s.problems.length} changes are not saved`), why: s.problems.length ? <>{s.problems.map((p) => <span key={p.key} className="pl-line"><b>{nameOfPart(p.key)}:</b> {p.message}</span>)}</> : 'Your words are still on this page.',
          action: s.problems.some((p) => p.stale) ? <Button size="small" onClick={() => kept(words.unsaved(), words.forget)}>Show saved version</Button> : <Button size="small" onClick={() => void words.flush()}>Try again</Button> },
      ]} />;
  const windows = (
    <>
      {proposals.dialog}
      {rating && <RateModal goal={rating.goal} index={rating.index} run={run} onClose={() => setRating(null)} />}
      {stepsGoal && <GoalSteps episodeId={plan.episode_id} goal={{ text: stepsGoal.goal, domain: stepsGoal.domain, problem: stepsGoal.problem, measurable: stepsGoal.measurable }} objectives={(stepsGoal.objectives ?? []) as StepObjective[]} interventions={stepsGoal.interventions.filter((a) => a.status !== 'cancelled')} madeFor={stepsGoal.steps_for} onClose={() => setStepsGoal(null)}
        onSave={async (s) => { const ok = await run(() => act('set_goal_steps', { goal_id: stepsGoal.id, objectives: s.objectives.map((o) => ({ id: o.id ?? null, text: o.text, target_date: o.target_date ?? null, status: o.status ?? null, days: o.days ?? null })), add_actions: s.interventions.filter((a) => !a.id).map((a) => ({ description: a.description, responsible_type: a.responsible_type ?? 'staff', frequency: a.frequency ?? null, step: a.step ?? null })), remove_action_ids: s.removed.map((a) => a.id!) }), 'Saved'); if (!ok) throw new Error('Not saved.'); }} />}
      <GoalDrawer ecm={view.ecm} open={Boolean(goalEdit)} onClose={() => setGoalEdit(null)} onSaved={done} plan={plan} goal={goalEdit?.goal} defaults={goalEdit?.domain ? { domain: goalEdit.domain, position: lastPlace(view.goals) } : { position: lastPlace(view.goals) }} />
      <ActionDrawer open={Boolean(actionEdit)} onClose={() => setActionEdit(null)} onSaved={done} plan={plan} goals={view.goals} team={view.team} action={actionEdit?.action} goalId={actionEdit?.goalId} progressOnly={!view.can.edit} />
      <TeamDrawer open={Boolean(teamEdit)} onClose={() => setTeamEdit(null)} onSaved={done} plan={plan} person={teamEdit?.person} />
      <TemplateDrawer open={libraryOpen} onClose={() => setLibraryOpen(false)} onApplied={done} planId={plan.id} goals={view.goals} />
      <DatesModal open={dates} onClose={() => setDates(false)} plan={plan} enrolled={view.head.enrolled} dated={view.goals.some((g) => g.target_date || g.objectives?.some((o) => o.target_date) || g.interventions.some((a) => a.due_date))} run={run} />
      {acts.windows}
    </>
  );
  const read = (
    <div className="pl is-read plc-stack">
      {inPlace ? <PlaceActions>{top}</PlaceActions> : <header className="plc-head"><h2>Care plan</h2><div className="plc-do">{top}</div></header>}
      {plan.member_words && <p className="pr-quote">{quoted(plan.member_words)}</p>}
      {waits.length > 0 && <p className="pr-line">{waits}</p>}
      {lock && <p className="pl-lock"><Icon name="lock" /><span>{lock}</span></p>}
      {notices}
      <PenNotice pen={pen} me={meta.user.id} />
      {proposals.asks.length > 0 && <Panel title="Ask the member">{proposals.asks.map((a, i) => <div key={i} className="pl-ask">{a}</div>)}</Panel>}
      {proposals.bar && <div className="pr-bar">{proposals.bar}</div>}
      <PlanRead view={view} onRate={may.progress ? (goal, index) => setRating({ goal, index }) : undefined} proposals={proposals} />
      {inError.dialog}
      <Drawer open={panel !== null} onClose={() => setPanel(null)} rootClassName="sec-panel pr-panel" placement={phone ? 'bottom' : 'right'} size={phone ? '86%' : 560} title={panel === 'copy' ? 'Member copy, versions and fields' : 'Signatures, team and participation'} destroyOnHidden>
        <div className="pl">{panel === 'team' ? <>{foot()}{WORDS.filter(([key]) => plan[key] && key !== 'member_words').map(([key, title]) => <section key={key}><h2>{title}</h2><p className="l-pre">{String(plan[key])}</p></section>)}</> : rest}</div>
      </Drawer>
    </div>
  );
  const openAreas = blockers.flatMap((b) => /^For each area,.*?: (.+?)\.?$/s.exec(b)?.[1]?.split(', ') ?? []);
  const above = <>{notices}<Notice of={[penNow && { ...penNow, action: isValidElement<ButtonProps>(penNow.action) ? cloneElement(penNow.action, { type: 'primary', size: phone ? 'middle' : 'large', shape: 'round' }) : penNow.action, why: pen.holder?.id === meta.user.id ? 'Select Take over to write here.' : 'You can read along here.' }]} />{lock && <p className="pl-lock"><Icon name="lock" /><span>{lock}</span></p>}</>;
  const page = shape === 'read' ? <PlanToolsContext value={tools}>{read}{windows}</PlanToolsContext> : (
    <div className={`pl is-${shape}`}>
      {inPlace ? <div className="l-flex l-wrap l-mid l-g12 ss-gap-bottom">{state_}<span className="l-quiet">{version}</span>{actions}</div>
        : <div className="ss-gap-bottom"><Head title={view.head.member && !(narrow && shape === 'steps') ? `${view.head.member}’s care plan` : 'Care plan'} tab="Care plan" status={state_} back={back} about={<span className="pg-who"><MemberLink id={plan.member_id} name={view.head.member ? `${view.head.member}’s record` : plan._labels?.member_id} />{!(narrow && shape === 'steps') && <><MemberFacts id={plan.member_id} /><span>{version}</span></>}</span>} actions={actions} /></div>}

      {shape !== 'steps' && above}
      <PlanToolsContext value={tools}>
        {shape === 'document' ? doc
          : shape === 'steps' ? <PlanSteps view={view} blockers={blockers} topics={topics} at={topic} go={go} onAddGoal={edit ? () => setGoalEdit({}) : undefined} suggest={<SuggestButton row after={() => go('suggested')}>Suggest the whole plan</SuggestButton>} saved={state} notice={above} held={pen.state === 'other'} allRef={sureRef} onAll={setUseAllWords}
            opening={view.goals.map((g) => `goal:${g.id}` === topic && g.member_words && <div key={g.id} className="iv-open"><TopicArt name="goals" /><blockquote>{g.member_words}</blockquote></div>)}
            submit={<Button size="large" type="primary" disabled={!edit || blockers.length > 0} onClick={() => void openSubmit()}>Submit for approval</Button>}>
            <div className="l-flex l-mid l-between l-wrap l-g8 cpw-title">{/* A phone says where one is in its head already: there the heading is only read out. */}<h2 className={narrow && topic !== 'suggested' && topic !== 'goals' ? 'ss-sr-only' : undefined}>{topics.find((t) => t.key === topic)!.title}</h2>{topic.startsWith('goal:') && <SuggestButton goal={topic.slice(5)}>Suggest for this goal</SuggestButton>}</div>
            {topic.startsWith('goal:') ? (() => { const goal = view.goals.find((g) => `goal:${g.id}` === topic)!; return <GoalWrite key={goal.id} goal={goal} words={words} fresh={fresh} />; })()
              : topic === 'about' ? <AboutWrite words={words} />
              : topic === 'suggested' ? <SuggestedPlan open={openAreas} />
              : <div className="cpw-write">
                {topic === 'goals' && <p className="l-quiet">No goals yet.</p>}
                {topic === 'goals' && edit && <div className="l-flex l-wrap l-g8"><SuggestButton after={() => go('suggested')}>Suggest the whole plan</SuggestButton><Button onClick={() => setGoalEdit({})}>Add goal</Button><Button type="text" onClick={() => setLibraryOpen(true)}>Add from library</Button></div>}
                {topic === 'finish' && <BeforeSubmit blockers={blockers} open={openAreas} go={go} />}
                {(topic === 'finish' || topic === 'team') && foot(topic)}
              </div>}
            {(view.words.comments.length > 0 || view.words.suggestions.length > 0 || proposals.changes.length > 0) && <p className="ss-gap-top"><Button onClick={() => asShape('document')}>Comments and suggestions</Button></p>}
          </PlanSteps>
            : null}
      </PlanToolsContext>

      {windows}
    </div>
  );
  // Written, a plan is a page of its own as the assessment is, without the member's menu; read, it stands in the member's record.
  return inPlace ? page : shape === 'steps' ? <Page className="iv-page">{page}</Page> : <MemberPaper memberId={plan.member_id} place="care-plan">{page}</MemberPaper>;
}

const goalHere = (core: Core | null, view: PlanView): GoalRow | undefined => { const $from = core?.state.selection.$from; const node = $from && $from.depth > 0 ? $from.node(1) : null; const key = node?.type.name === 'part' ? splitKey(node.attrs.key as string) : null; return key ? view.goals.find((g) => g.id === key.id || g.interventions.some((a) => a.id === key.id) || key.field.endsWith(`/${g.id}`)) : undefined; };
function toPart(core: Core | null, key: string) { if (!core || core.isDestroyed) return; let at = -1; core.state.doc.forEach((n, pos) => { if (n.type.name === 'part' && n.attrs.key === key) at = pos; }); if (at >= 0) core.chain().focus(at + 2).scrollIntoView().run(); }
