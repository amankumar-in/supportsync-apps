// Start a care plan (/care-plans/start?episode=…&from=assessment|template|ai|last), or add goals to an open draft (&plan=…): the goals are proposed with where they come from, and the person keeps, changes or
// removes each one before anything is saved. Where to start from is chosen on the member's Care plan place (NoPlan.tsx), so an address without it leads there.
// Precedent: Salesforce Health Cloud's care plan templates, where a person picks the problems and goals before the plan is made.
import dayjs from 'dayjs';
import { useQuery } from '@tanstack/react-query';
import { App, Button, Drawer, Form, InputNumber, Select, Skeleton } from 'antd';
import { useEffect, useRef, useState } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router';
import { formatDate } from '../../../lib/format';
import { memberAddress, memberWay } from '../../../lib/member-places';
import { useMeta } from '../../../lib/meta';
import { useRecord } from '../../../lib/records';
import type { RecordRow } from '../../../lib/types';
import { useWayBack } from '../../../lib/way-back';
import { DateInput } from '../../../platform/FieldInput';
import { Rows, type RowItem } from '../../../ui/Cards';
import { ListSearch } from '../../../ui/ListBar';
import { Facts, Head, Nothing, Notice, Page, Panel, Status } from '../../../ui/Page';
import { useSize } from '../../../ui/size';
import { SLOW } from '../../ai/AiButton';
import { act } from '../../cards/data';
import { MemberFacts } from '../../members/Head';
import { errorText, useClinicalSettings, useRefreshClinical, useToday } from '../api';
import { LoadError, MemberLink, usePickLabel } from '../shared';
import { useAssessmentState } from './assessment-state';
import { queryRows, useEpisodePlans, usePlan, type PlanView } from './data';
import { askStart, startsFarBefore } from './Editors';
import { GoalChoices, type Choice } from './GoalChoices';
import { cleanGoal, GoalFields, type GoalDraft } from './GoalFields';
import { GoalSteps } from './GoalSteps';
import '../../../styles/ai.css';
import '../../../styles/careplan.css';
import '../../../styles/member-plan-notes.css';

type From = 'assessment' | 'template' | 'ai' | 'last';
interface Proposal { from: From; made_from: string; goals: Choice[]; no_need: Array<{ domain: string; label: string; source: string }>; ask: Array<{ domain: string; label: string }> }
export interface PlanSet extends RecordRow { name: string; version: number; status: string; program_type: string | null; population: string | null; condition: string | null; summary: string | null; source: string | null; goals: GoalDraft[]; consider: string[] | null; reviewed_by_name: string | null; reviewed_on: string | null; published_on: string | null; retired_on: string | null; lineage_id: string; change_note: string | null; library_key: string | null }

export function StartPlanPage() {
  const [params] = useSearchParams(); const { can } = useMeta(); const episodeId = params.get('episode') ?? undefined; const memberId = params.get('member'); const planId = params.get('plan'); const asked = params.get('from'); const from = (['assessment', 'template', 'ai', 'last'] as const).find((f) => f === asked) ?? (planId ? 'template' : null);
  const episode = useRecord('episode', episodeId); const plans = useEpisodePlans(planId ? undefined : episodeId);
  if (!episodeId && memberId) return <Navigate to={memberAddress(memberId, 'care-plan')} replace />;
  if (!episodeId || !can('care_plan.create')) return <LoadError page error={new Error('Open the member’s care plan to start one.')} />;
  if (episode.isLoading || plans.isLoading) return <Page cards><Skeleton active /></Page>;
  if (episode.error || !episode.data) return <LoadError page error={episode.error} onRetry={() => void episode.refetch()} />;
  // A case has one plan at a time: where one stands already, its place shows it with its next step.
  if (!from || (!planId && (plans.data?.draft || plans.data?.current))) return <Navigate to={memberAddress(String(episode.data.member_id), 'care-plan')} replace />;
  return <Start key={from} episode={episode.data} planId={planId} from={from} lastId={params.get('last')} />;
}

/** The title that the server gives a goal the member named (plan-start.ts). */
const OWN_GOAL = 'The member’s own goal';
const TITLE: Record<From, string> = { assessment: 'Create care plan from the assessment', template: 'Choose a template', ai: 'Create care plan from the notes', last: 'Create care plan from the last one' };
const FOUND: Record<From, string> = { assessment: 'Found in the assessment', template: 'Goals of the template', ai: 'Found in the notes', last: 'Goals of the last plan' };
/** The goals of an earlier plan that are not reached yet, as proposals for the next one. */
const fromLast = (view: PlanView): Proposal => ({
  from: 'last', made_from: `${view.plan.number}, version ${view.plan.version}`, no_need: [], ask: [],
  goals: view.goals.filter((g) => !['met', 'discontinued'].includes(g.status)).map((g): Choice => { const days = g.target_date && view.plan.start_date ? dayjs(g.target_date).diff(dayjs(view.plan.start_date), 'day') : null; return {
    key: g.id, title: null, text: g.goal, domain: g.domain, problem: g.problem, measurable: g.measurable, target_days: days && days > 0 ? days : null, core_services: g.core_services ?? [], objectives: (g.objectives ?? []).filter((o) => o.status !== 'met').map((o) => ({ text: o.text, days: null })),
    interventions: g.interventions.filter((a) => !['done', 'cancelled'].includes(a.status)).map((a) => ({ description: a.description, responsible_type: a.responsible_type, frequency: a.frequency, days: null })), sources: [{ kind: 'plan', label: `Care plan ${view.plan.number}, version ${view.plan.version}`, path: `/care-plans/${view.plan.id}` }],
  }; }),
});

function Start({ episode, planId, from, lastId }: { episode: RecordRow; /** An open draft that gets the goals. */ planId: string | null; from: From; lastId: string | null }) {
  const { modal, message } = App.useApp(); const navigate = useNavigate(); const refresh = useRefreshClinical(); const label = usePickLabel(); const { can } = useMeta(); const today = useToday(); const phone = useSize() === 'phone'; const settings = useClinicalSettings(); const [when] = Form.useForm<{ start_date?: string; review_cycle_months?: number }>(); const [edit] = Form.useForm();
  const memberId = String(episode.member_id); const name = String((episode._labels as Record<string, string> | undefined)?.member_id ?? 'Member'); const place = memberWay(memberId, name, 'care-plan'); const back = useWayBack(planId ? { to: `/care-plans/${planId}`, label: 'Draft plan', above: [...place.above, { to: place.to, label: place.label }] } : place);
  const assessment = useAssessmentState(episode, 'the member'); const [assessmentId, setAssessmentId] = useState<string | null>(null); const last = usePlan(from === 'last' ? lastId ?? undefined : undefined);
  const program = useRecord('program', from === 'template' && episode.program_id ? String(episode.program_id) : undefined); const sets = useQuery({ queryKey: ['records', 'care_plan_set', 'active'], enabled: from === 'template', queryFn: () => queryRows<PlanSet>('care_plan_set', { filters: [{ field: 'status', op: 'eq', value: 'active' }], sort: [{ field: 'name', dir: 'asc' }], pageSize: 200 }) });
  const [busy, setBusy] = useState(false); const [slow, setSlow] = useState(false); const [proposal, setProposal] = useState<Proposal | null>(null); const [goals, setGoals] = useState<Choice[]>([]); const [keep, setKeep] = useState<string[]>([]); const [editing, setEditing] = useState<Choice | null>(null); const [stepping, setStepping] = useState<Choice | null>(null); const [error, setError] = useState<string | null>(null);

  const show = (p: Proposal) => { setProposal(p); window.scrollTo(0, 0); setGoals(p.goals); /* What the member wants later or not at all, and what was told in private, is offered and left to the person. */ setKeep(p.goals.filter((g) => (g.first !== undefined ? g.first : !g.private && g.wants !== 'later' && g.wants !== 'no')).map((g) => g.key)); };
  const propose = async (more: { template_id?: string; assessment_id?: string | null } = {}) => {
    setBusy(true); setError(null); const t = window.setTimeout(() => setSlow(true), 12_000);
    try { show(await act<Proposal>('propose_care_plan', { episode_id: episode.id, from, assessment_id: more.assessment_id ?? assessmentId, template_id: more.template_id ?? null })); } catch (e) { setError(errorText(e)); } finally { window.clearTimeout(t); setSlow(false); setBusy(false); }
  };
  // Nothing to choose first: the goals open at once.
  const went = useRef(false); const ready = from === 'last' ? Boolean(last.data) : from !== 'template' && assessment.ready && (from === 'ai' || assessment.signed);
  useEffect(() => { if (!ready || went.current) return; went.current = true; if (from === 'last') show(fromLast(last.data!)); else void propose(); });

  const make = async () => {
    const v = await when.validateFields().catch(() => null); if (!v) return; const enrolled = episode.enrolled_on ? String(episode.enrolled_on).slice(0, 10) : null; if (enrolled && startsFarBefore(v.start_date, enrolled) && !(await askStart(modal, v.start_date!, enrolled))) return;
    const list = goals.filter((g) => keep.includes(g.key)); setBusy(true); setError(null);
    try {
      const r = await act<{ care_plan_id: string }>('start_care_plan', { episode_id: episode.id, care_plan_id: planId, assessment_id: assessment.planName ? null : assessmentId ?? assessment.usable[0]?.id ?? null, start_date: v.start_date || null, review_cycle_months: v.review_cycle_months ?? null, started_from: proposal!.made_from, goals: list.map((g) => ({ ...cleanGoal(g), found_in: g.sources.filter((x) => x.kind === 'assessment' || x.kind === 'screening').map((x) => ({ label: x.label, quote: x.quote ?? null, path: x.path ?? null })), steps_for: g.steps_for ?? null })), no_need: proposal!.no_need.map((n) => n.domain), later: tasks ? goals.filter((g) => !keep.includes(g.key) && !g.private && g.key.startsWith('f_') && g.sources.length > 0).map((g) => g.domain) : [] });
      // The page is left before the lists load again: this case has a plan now, and the start page would lead to its place.
      void message.success(planId ? 'Goals added' : 'Draft care plan created'); void navigate(`/care-plans/${r.care_plan_id}`, { replace: true }); refresh();
    } catch (e) { setError(errorText(e)); window.scrollTo(0, 0); } finally { setBusy(false); }
  };
  const open = (g: Choice) => { edit.resetFields(); edit.setFieldsValue(g); setEditing(g); };
  const saveEdit = async () => {
    const v = await edit.validateFields().catch(() => null); if (!v || !editing) return;
    // Reworded, with the steps as they were: they are offered again for the new wording.
    const now = cleanGoal(v); const was = cleanGoal(editing); const steps = (g: GoalDraft) => JSON.stringify([g.objectives, g.interventions]); const reworded = now.text !== was.text && steps(now) === steps(was) && now.objectives.length + now.interventions.length > 0;
    const next: Choice = { ...editing, ...now, steps_for: reworded ? editing.steps_for ?? was.text : steps(now) === steps(was) ? editing.steps_for : null }; setGoals(goals.map((g) => (g.key === editing.key ? next : g))); setEditing(null); if (reworded) setStepping(next);
  };
  const covered = new Set([...goals.filter((g) => keep.includes(g.key)).map((g) => g.domain), ...(proposal?.no_need ?? []).map((n) => n.domain)]); const areas = proposal ? [...proposal.ask, ...proposal.goals.filter((g) => g.first === undefined || g.private).map((g) => ({ domain: g.domain, label: label('care_domain', g.domain) }))].filter((a, i, all) => all.findIndex((x) => x.domain === a.domain) === i && !covered.has(a.domain)) : [];
  const tasks = can('release.own_assessment') && goals.some((g) => g.ideas); const start = (Form.useWatch('start_date', when) as string | undefined) || today; const lead = (episode._labels as Record<string, string> | undefined)?.care_manager_id;
  const finish = proposal && (keep.length > 0 || !planId) ? <Button type="primary" loading={busy} onClick={() => void make()}>{keep.length ? `${planId ? 'Add' : 'Create draft with'} ${keep.length} ${keep.length === 1 ? 'goal' : 'goals'}` : 'Create blank plan'}</Button> : undefined;
  const m = assessment.missing; const wait = !proposal && !error && (busy || (from === 'last' ? last.isLoading : from !== 'template' && !assessment.ready));
  return (
    <Page cards className="pl-start">
      <Head title={proposal ? 'Choose the goals' : planId && from !== 'template' ? 'Add goals from the assessment' : TITLE[from]} back={proposal && from === 'template' ? { label: 'Choose another template', onBack: () => { setProposal(null); setError(null); } } : back}
        about={<span className="pg-who"><MemberLink id={memberId} name={name} /><MemberFacts id={memberId} />{proposal && <span>From {proposal.made_from}</span>}</span>} reach={phone ? finish : undefined} actions={phone ? undefined : finish} />
      <div className="plc-stack">
        <Notice of={[error && { tone: 'bad', title: error, action: proposal ? undefined : from === 'template' ? undefined : <Button size="small" onClick={() => void propose()}>Try again</Button> }]} />
        {wait && <Panel title={from === 'ai' ? 'Reading the notes' : undefined}><Skeleton active paragraph={{ rows: 6 }} />{slow && <p className="mb-none">{SLOW}</p>}</Panel>}
        {!proposal && !wait && from === 'assessment' && assessment.ready && m && <Panel><Nothing title={m.title} action={m.to ? <Link to={m.to}><Button type="primary">{m.action}</Button></Link> : undefined}>{m.why} <Link to={`/care-plans/start?episode=${episode.id}${planId ? `&plan=${planId}` : ''}&from=template`}>Start from a template instead</Link></Nothing></Panel>}
        {!proposal && !wait && from === 'last' && <Panel><Nothing title="The last plan could not be loaded" action={<Button onClick={() => void last.refetch()}>Try again</Button>} /></Panel>}
        {!proposal && !wait && error && from !== 'template' && <Panel><Nothing title="Other ways to start" action={<Link to={back.to}><Button>Back to the care plan</Button></Link>} /></Panel>}
        {!proposal && !busy && from === 'template' && <Templates sets={sets.data} type={program.data?.type as string | undefined} failed={Boolean(sets.error)} again={() => void sets.refetch()} populations={(episode.populations as string[] | null) ?? []} onPick={(t) => void propose({ template_id: t.id })} />}
        {proposal && <>
          {from === 'assessment' && assessment.usable.length > 1 && !assessment.planName && <Panel><div className="mpn-line"><label htmlFor="pl-assessment">Assessment</label><Select id="pl-assessment" value={assessmentId ?? assessment.usable[0]!.id} disabled={busy} onChange={(id) => { setAssessmentId(id); void propose({ assessment_id: id }); }} options={assessment.usable.map((a) => ({ value: a.id, label: `${String(a.form_name ?? a._name ?? 'Assessment')}, signed ${formatDate(a.signed_at)}` }))} /></div></Panel>}
          {!goals.length && <Panel><Nothing title="No goals found">{planId ? 'Write the goals on the plan yourself, or add them from a template.' : 'Create a blank plan and write the goals yourself, or go back and start from a template.'}</Nothing></Panel>}
          <GoalChoices goals={goals} tasks={tasks} found={FOUND[from]} quotes={from === 'ai'} own={(g) => g.title === OWN_GOAL} keep={keep} start={start} lead={lead} onKeep={(key, on) => setKeep(on ? [...keep, key] : keep.filter((k) => k !== key))} onEdit={open} onSteps={setStepping} onChange={(key, interventions) => setGoals((all) => all.map((g) => (g.key === key ? { ...g, interventions } : g)))} />
          {(proposal.no_need.length > 0 || areas.length > 0) && <Panel title="Other areas of life"><Facts items={[areas.length > 0 && ['Still to ask about', areas.map((a) => a.label).join(', ')], proposal.no_need.length > 0 && ['No need identified', proposal.no_need.map((n) => n.label).join(', ')]]} /></Panel>}
        </>}
        {!planId && <div hidden={!proposal}><Panel title="Start and review"><Form form={when} layout="vertical" className="mpn-when" initialValues={{ start_date: today, review_cycle_months: settings.data?.settings.carePlanReviewMonths ?? 6 }}><Form.Item name="start_date" label="Plan start" rules={[{ required: true, message: 'Plan start is required.' }]}><DateInput /></Form.Item><Form.Item name="review_cycle_months" label="Review every (months)" rules={[{ required: true, message: 'Months between reviews are required.' }]}><InputNumber min={1} max={36} className="ss-full" /></Form.Item></Form></Panel></div>}
        {planId && <Form form={when} hidden />}
      </div>
      <Drawer open={Boolean(editing)} onClose={() => setEditing(null)} size={640} title="Edit goal" footer={<div className="clp-drawer-foot"><Button onClick={() => setEditing(null)}>Cancel</Button><Button type="primary" onClick={() => void saveEdit()}>Done</Button></div>}><Form form={edit} layout="vertical" requiredMark="optional"><GoalFields kind="goal" /></Form></Drawer>
      {stepping && <GoalSteps episodeId={String(episode.id)} goal={stepping} objectives={stepping.objectives} interventions={stepping.interventions} madeFor={stepping.steps_for} onClose={() => setStepping(null)}
        onSave={(s) => setGoals((all) => all.map((g) => (g.key === stepping.key ? { ...g, objectives: s.objectives.map((o) => ({ text: o.text, days: o.days ?? null })), interventions: s.interventions.map((a) => ({ description: a.description, responsible_type: a.responsible_type ?? 'staff', frequency: a.frequency ?? null, days: g.interventions.find((x) => x.description === a.description)?.days ?? null })), steps_for: null } : g)))} />}
    </Page>
  );
}

/** The templates of whole plans: those for this member's group first, on the tint. One press shows the goals. */
function Templates({ sets, type, failed, again, populations, onPick }: { /** The kind of program the case is in. */ type?: string; sets: PlanSet[] | undefined; failed: boolean; again: () => void; populations: string[]; onPick: (t: PlanSet) => void }) {
  const label = usePickLabel(); const { can } = useMeta(); const [q, setQ] = useState(''); if (failed) return <Panel><Nothing title="The templates could not be loaded" action={<Button onClick={again}>Try again</Button>} /></Panel>; if (!sets) return <Panel><Skeleton active paragraph={{ rows: 6 }} /></Panel>;
  if (!sets.length) return <Panel><Nothing title="No templates yet" action={can('care_plan_set.view') ? <Link to="/care-plans/library?tab=plans"><Button>Care plan templates</Button></Link> : undefined}>Somebody who sets up templates publishes the first one.</Nothing></Panel>;
  const fits = (t: PlanSet) => Boolean(t.population && populations.includes(t.population)); const own = (t: PlanSet) => !type || !t.program_type || t.program_type === type; const want = q.trim().toLowerCase(); const shown = sets.filter((t) => `${t.name} ${t.condition ?? ''} ${t.summary ?? ''} ${label('program_type', t.program_type)}`.toLowerCase().includes(want)).sort((a, b) => Number(fits(b)) - Number(fits(a)));
  const row = (t: PlanSet): RowItem => ({ key: t.id, icon: 'target', title: t.name, next: fits(t), note: [(t.summary || t.condition)?.replace(/\.$/, ''), own(t) ? null : label('program_type', t.program_type), t.reviewed_on ? null : 'not reviewed by a clinician'].filter(Boolean).join(', '), end: fits(t) ? <Status tone="info">Fits this member</Status> : t.goals.length === 1 ? '1 goal' : `${t.goals.length} goals`, onClick: () => onPick(t) });
  const first = shown.filter(own); const rest = shown.filter((t) => !own(t)); const search = sets.length > 7 && <ListSearch what="templates" value={q} onChange={setQ} open />;
  return (
    <>
      <Panel title="Templates for this program" extra={search}>{first.length ? <Rows label="Templates for this program" items={first.map(row)} /> : <p className="mb-none">No template by that name.</p>}</Panel>
      {rest.length > 0 && <Panel title="Templates of other programs"><Rows label="Templates of other programs" items={rest.map(row)} /></Panel>}
    </>
  );
}
