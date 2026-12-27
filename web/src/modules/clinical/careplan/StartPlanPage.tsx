// Start a care plan (/care-plans/start?episode=…): choose the signed assessment, a template or an AI draft, then keep, change or remove each
// proposed goal. Precedent: Salesforce Health Cloud's care plan templates, where a person picks the problems and goals before the plan is made.
import { useQuery } from '@tanstack/react-query';
import { Alert, App, Button, Checkbox, Drawer, Form, InputNumber, Radio, Select, Skeleton, Typography } from 'antd';
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { formatDate } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { useRecord } from '../../../lib/records';
import type { RecordRow } from '../../../lib/types';
import { DateInput } from '../../../platform/FieldInput';
import { awayItem, useAiAway } from '../../ai/AiButton';
import { useAiButtons, useAiSettings } from '../../ai/WriteWithAi';
import { act } from '../../cards/data';
import { getAssessmentSource } from '../../planforms/api';
import { errorText, useClinicalSettings, useRefreshClinical, useToday } from '../api';
import { MemberFacts } from '../../members/Head';
import { LoadError, MemberLink, usePickLabel } from '../shared';
import { askStart, startsFarBefore } from './Editors';
import { cleanGoal, GoalFields, type GoalDraft } from './GoalFields';
import { GoalSteps } from './GoalSteps';
import { GoalChoices } from './GoalChoices';
import { queryRows } from './data';
import '../../../styles/ai.css';
import '../../../styles/careplan.css';
import { Head, Nothing, Page } from '../../../ui/Page';
import { Icon } from '../../../ui/Icon';
import { useSize } from '../../../ui/size';

type From = 'assessment' | 'template' | 'ai' | 'blank';
interface Source { kind: string; label: string; quote?: string | null; path?: string | null }
type Proposed = GoalDraft & { key: string; /** What the member said about help with it, in our own assessment. */ wants?: 'now' | 'later' | 'no' | null; next?: string | null; private?: boolean; /** More tasks that fit, offered under “Add task”. */ ideas?: string[]; /** One of the few to start with; the others are on offer. */ first?: boolean; sources: Source[]; /** The wording its steps were made for, once it was reworded. */ steps_for?: string | null };
interface Proposal { from: From; made_from: string; goals: Proposed[]; no_need: Array<{ domain: string; label: string; source: string }>; ask: Array<{ domain: string; label: string }> }
export interface PlanSet extends RecordRow { name: string; version: number; status: string; program_type: string | null; population: string | null; condition: string | null; summary: string | null; source: string | null; goals: GoalDraft[]; consider: string[] | null; reviewed_by_name: string | null; reviewed_on: string | null; published_on: string | null; retired_on: string | null; lineage_id: string; change_note: string | null; library_key: string | null }

export function StartPlanPage() {
  const [params] = useSearchParams(); const episodeId = params.get('episode') ?? undefined; const planId = params.get('plan'); const fromAssessment = params.get('from') === 'assessment'; const episode = useRecord('episode', episodeId); const { can } = useMeta();
  if (!episodeId || !can('care_plan.create')) return <LoadError page error={new Error('Open the member’s care plan to start one.')} />; if (episode.isLoading) return <div className="ss-page"><Skeleton active /></div>; if (episode.error || !episode.data) return <LoadError page error={episode.error} onRetry={() => void episode.refetch()} />;
  return <Start episode={episode.data} planId={planId} fromAssessment={fromAssessment} />;
}

/** The title that the server gives a goal the member named (plan-start.ts). */
const OWN_GOAL = 'The member’s own goal';
const WANTS = { now: 'Wants help now', later: 'Later', no: 'No thanks' } as const;
function Start({ episode, planId, fromAssessment }: { episode: RecordRow; planId: string | null; /** Opened from a draft to add what the assessment suggests. */ fromAssessment: boolean }) {
  const { message, modal } = App.useApp(); const navigate = useNavigate(); const refresh = useRefreshClinical(); const label = usePickLabel(); const [form] = Form.useForm(); const [edit] = Form.useForm(); const settings = useClinicalSettings(); const ai = useAiButtons(); const aiAway = useAiAway(); const aiOn = useAiSettings().data?.drafts.care_plan === true;
  const { can } = useMeta(); const today = useToday(); const memberId = String(episode.member_id); const [chosen, setFrom] = useState<From | null>(planId ? (fromAssessment ? 'assessment' : 'template') : null); const [busy, setBusy] = useState(false); const [proposal, setProposal] = useState<Proposal | null>(null); const [goals, setGoals] = useState<Proposed[]>([]); const [keep, setKeep] = useState<string[]>([]); const [editing, setEditing] = useState<Proposed | null>(null); const [error, setError] = useState<string | null>(null);
  const assessments = useQuery({ queryKey: ['records', 'form_response', 'signed-assessments', memberId], queryFn: () => queryRows<RecordRow>('form_response', { filters: [{ field: 'member_id', op: 'eq', value: memberId }, { field: 'category', op: 'eq', value: 'assessment' }, { field: 'status', op: 'in', value: ['signed', 'amended'] }], sort: [{ field: 'signed_at', dir: 'desc' }] }) });
  const usable = (assessments.data ?? []).filter((a) => (!a.episode_id || a.episode_id === episode.id) && (a.clinician_signs !== true || a.review_status === 'approved')); const planForm = useQuery({ queryKey: ['assessment-source', 'episode', episode.id], queryFn: () => getAssessmentSource({ episodeId: String(episode.id) }) }); const ownForm = planForm.data?.source === 'plan';
  const sets = useQuery({ queryKey: ['records', 'care_plan_set', 'active'], queryFn: () => queryRows<PlanSet>('care_plan_set', { filters: [{ field: 'status', op: 'eq', value: 'active' }], sort: [{ field: 'name', dir: 'asc' }], pageSize: 200 }) }); const populations = (episode.populations as string[] | null) ?? []; const fits = (t: PlanSet) => Boolean(t.population && populations.includes(t.population));
  const needs = settings.data?.settings.carePlanRequiresAssessment !== false; const signed = ownForm ? Boolean(planForm.data?.done) : usable.length > 0; const from: From = chosen ?? (signed ? 'assessment' : 'template'); const missing = !signed && (planId ? from === 'assessment' : needs); const ready = !settings.isLoading && !assessments.isLoading && !planForm.isLoading && !sets.isLoading;
  const show = (p: Proposal) => { setProposal(p); window.scrollTo(0, 0); setGoals(p.goals); /* What the member wants later or not at all, and what was told in private, is offered and left to the person. */ setKeep(p.goals.filter((g) => (g.first !== undefined ? g.first : !g.private && g.wants !== 'later' && g.wants !== 'no')).map((g) => g.key)); };
  const next = async () => {
    const v = await form.validateFields().catch(() => null); if (!v) return; const enrolled = episode.enrolled_on ? String(episode.enrolled_on).slice(0, 10) : null; if (enrolled && startsFarBefore(v.start_date, enrolled) && !(await askStart(modal, v.start_date, enrolled))) return; setBusy(true); setError(null);
    try { if (from === 'blank') await make([], [], null); else show(await act<Proposal>('propose_care_plan', { episode_id: episode.id, from, assessment_id: v.assessment_id ?? null, template_id: from === 'template' ? v.template_id : null })); } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };
  // Nothing to choose when the draft gets the goals of the only signed assessment: the goals open at once.
  const straight = Boolean(planId) && from === 'assessment' && signed && (ownForm || usable.length === 1); const went = useRef(false);
  const make = async (list: Proposed[], noNeed: string[], started: string | null) => {
    const v = form.getFieldsValue(true); const r = await act<{ care_plan_id: string }>('start_care_plan', { episode_id: episode.id, care_plan_id: planId, assessment_id: v.assessment_id ?? null, start_date: v.start_date || null, review_cycle_months: v.review_cycle_months ?? null, started_from: started, goals: list.map((g) => ({ ...cleanGoal(g), found_in: g.sources.filter((x) => x.kind === 'assessment' || x.kind === 'screening').map((x) => ({ label: x.label, quote: x.quote ?? null, path: x.path ?? null })), steps_for: g.steps_for ?? null })), no_need: noNeed, later: withTasks ? goals.filter((g) => !keep.includes(g.key) && !g.private && g.title !== OWN_GOAL && g.sources.length > 0).map((g) => g.domain) : [] });
    refresh(); void message.success(planId ? 'Goals added' : 'Draft care plan created'); navigate(`/care-plans/${r.care_plan_id}`, { replace: true });
  };
  useEffect(() => { if (ready && straight && !went.current) { went.current = true; void next(); } });
  const finish = async () => { setBusy(true); setError(null); try { await make(goals.filter((g) => keep.includes(g.key)), proposal!.no_need.map((n) => n.domain), proposal!.made_from); } catch (e) { setError(errorText(e)); } finally { setBusy(false); } };
  const open = (g: Proposed) => { edit.resetFields(); edit.setFieldsValue(g); setEditing(g); }; const saveEdit = async () => { const v = await edit.validateFields().catch(() => null); if (!v || !editing) return;
    // Reworded, with the steps as they were: they are offered again for the new wording.
    const now = cleanGoal(v); const was = cleanGoal(editing); const steps = (g: GoalDraft) => JSON.stringify([g.objectives, g.interventions]); const reworded = now.text !== was.text && steps(now) === steps(was) && now.objectives.length + now.interventions.length > 0;
    const next: Proposed = { ...editing, ...now, steps_for: reworded ? editing.steps_for ?? was.text : steps(now) === steps(was) ? editing.steps_for : null }; setGoals(goals.map((g) => (g.key === editing.key ? next : g))); setEditing(null); if (reworded) setStepping(next);
  }; const [stepping, setStepping] = useState<Proposed | null>(null);
  const covered = new Set([...goals.filter((g) => keep.includes(g.key)).map((g) => g.domain), ...(proposal?.no_need ?? []).map((n) => n.domain)]); const areas = proposal ? [...proposal.ask, ...proposal.goals.filter((g) => g.first === undefined || g.private).map((g) => ({ domain: g.domain, label: label('care_domain', g.domain) }))].filter((a, i, all) => all.findIndex((x) => x.domain === a.domain) === i && !covered.has(a.domain)) : [];
  const withTasks = can('release.own_assessment') && goals.some((g) => g.ideas); const start = (form.getFieldValue('start_date') as string | undefined) || today; const lead = (episode._labels as Record<string, string> | undefined)?.care_manager_id;
  const phone = useSize() === 'phone'; const finishing = proposal && (keep.length > 0 || !planId) ? <Button type="primary" loading={busy} onClick={() => void finish()}>{keep.length ? `${planId ? 'Add' : 'Create draft with'} ${keep.length} ${keep.length === 1 ? 'goal' : 'goals'}` : 'Create blank plan'}</Button> : undefined;
  const name = String((episode._labels as Record<string, string> | undefined)?.member_id ?? 'Member');
  return (
    <Page className="pl-start">
      <Head title={proposal && !(planId && from === 'template') ? 'Choose the goals' : planId ? `Add goals from ${from === 'assessment' ? 'the assessment' : 'a template'}` : 'Create care plan'} back={{ label: proposal && !straight ? 'Start again' : 'Back', onBack: () => (proposal && !straight ? setProposal(null) : navigate(-1)) }}
        about={withTasks && proposal ? <span className="pg-who"><MemberLink id={memberId} name={name} /><span>{proposal.made_from}</span></span> : <span className="pg-who"><MemberLink id={memberId} name={name} /><MemberFacts id={memberId} />{proposal && <span>From {proposal.made_from}</span>}</span>}
        reach={phone && withTasks ? finishing : undefined}
        actions={phone && withTasks ? undefined : finishing} />
      {error && <Alert className="ss-gap-bottom" type="error" showIcon title={error} />}
      {straight && !proposal && !error && <Skeleton active paragraph={{ rows: 8 }} />}
      <div className="pl-form" hidden={Boolean(proposal) || (straight && !error)}>
        {!ready ? <Skeleton active /> : <Form form={form} layout="vertical" requiredMark="optional" initialValues={{ review_cycle_months: settings.data?.settings.carePlanReviewMonths ?? 6, assessment_id: usable[0]?.id, template_id: sets.data?.find(fits)?.id }}>
          {missing && (ownForm ? <Alert className="ss-gap-bottom" type="warning" showIcon title={`Final ${planForm.data?.planName ?? 'plan'} assessment form required before approval`} action={<Link to={`/plan-forms/for?episode=${episode.id}&kind=assessment`}><Button size="small">Open form</Button></Link>} /> : <Alert className="ss-gap-bottom" type="warning" showIcon title="Signed assessment required before approval" action={<Link to={`/forms?member=${memberId}`}><Button size="small">Start assessment</Button></Link>} />)}
          {!planId && <Form.Item label="Start from" required><Radio.Group className="cl-stack-radio" value={from} onChange={(e) => setFrom(e.target.value as From)} options={[{ value: 'assessment', label: 'Signed assessment', disabled: !signed }, { value: 'template', label: 'Template' }, ...(ai && aiOn ? [awayItem(aiAway, { value: 'ai', label: 'AI draft from notes and transcripts' })] : []), { value: 'blank', label: 'Blank plan' }]} /></Form.Item>}
          {(!planId || from === 'assessment') && !ownForm && <Form.Item name="assessment_id" label="Assessment" rules={from === 'assessment' ? [{ required: true, message: 'Assessment is required.' }] : []}><Select allowClear placeholder={usable.length ? 'Select' : 'No signed assessments'} options={usable.map((a) => ({ value: a.id, label: `${String(a._name ?? 'Assessment')}, signed ${formatDate(a.signed_at)}` }))} /></Form.Item>}
          {(!planId || from === 'assessment') && ownForm && <Form.Item label="Assessment" required><Typography.Text>{planForm.data?.done ? <>{planForm.data.planName ?? 'Plan'} assessment form <Link to={`/plan-forms/${planForm.data.done.id}`}>{planForm.data.done.number}</Link></> : 'Not final'}</Typography.Text></Form.Item>}
          {from === 'template' && <Form.Item name="template_id" label="Template" rules={[{ required: true, message: 'Template is required.' }]}><Select showSearch={{ optionFilterProp: 'search' }} loading={sets.isLoading} placeholder="Select" options={[...(sets.data ?? [])].sort((a, b) => Number(fits(b)) - Number(fits(a))).map((t) => ({ value: t.id, search: `${t.name} ${t.condition ?? ''} ${label('program_type', t.program_type)}`, label: `${t.name}, ${label('program_type', t.program_type)}${t.reviewed_on ? '' : ' (not reviewed by a clinician)'}` }))} /></Form.Item>}
          {!planId && <div className="clp-form-grid"><Form.Item name="start_date" label="Plan start"><DateInput /></Form.Item><Form.Item name="review_cycle_months" label="Review cycle (months)"><InputNumber min={1} max={36} className="ss-full" /></Form.Item></div>}
          <Button type="primary" loading={busy} disabled={from === 'assessment' && !signed} onClick={() => void next()}>{from === 'blank' ? 'Create draft' : busy && from === 'ai' ? 'Reading the notes' : 'Next'}</Button>
        </Form>}
      </div>
      {proposal && <div className="pl-choose">
        {!goals.length && <Nothing title="No goals found">Create a blank plan and write the goals yourself, or start again from a template.</Nothing>}
        {withTasks ? <GoalChoices goals={goals} own={(g) => g.title === OWN_GOAL} keep={keep} start={start} lead={lead} onKeep={(key, on) => setKeep(on ? [...keep, key] : keep.filter((k) => k !== key))} onEdit={open} onSteps={setStepping} onChange={(key, interventions) => setGoals((all) => all.map((g) => (g.key === key ? { ...g, interventions } : g)))} />
        : <ul className="ai-changes">{goals.map((g) => (
          <li key={g.key}>
            <span className="ai-tick"><Checkbox aria-label={`Keep: ${g.text}`} checked={keep.includes(g.key)} onChange={(e) => setKeep(e.target.checked ? [...keep, g.key] : keep.filter((k) => k !== g.key))} /></span>
            <div className="ai-change l-grow l-min0"><div><strong>{g.text}</strong> {g.title !== OWN_GOAL && <span className="pl-none">{label('care_domain', g.domain)}</span>}</div>
              {(g.wants || g.private) && <p className="pl-wants">{g.wants && <b>{g.title === OWN_GOAL ? 'In the member’s own words' : WANTS[g.wants]}</b>}{g.next && <span>Next: {g.next}</span>}{g.private && <span><Icon name="lock" size={12} /> Told in private</span>}</p>}
              {g.problem && <p>Need: {g.problem}</p>}{g.measurable && <p className="ai-more">Measure: {g.measurable}</p>}
              <p className="ai-more">{[g.objectives.length ? `${g.objectives.length} ${g.objectives.length === 1 ? 'objective' : 'objectives'}` : '', g.interventions.length ? `${g.interventions.length} ${g.interventions.length === 1 ? 'action' : 'actions'}` : ''].filter(Boolean).join(', ')}</p>
              {g.sources.filter((s, i, all) => all.findIndex((o) => o.label === s.label && o.path === s.path && o.quote === s.quote) === i).map((s, i) => <p key={i}>From {s.path ? <Link to={s.path}>{s.label}</Link> : s.label}{s.quote && proposal.from === 'ai' && <span className="ai-quote">: “{s.quote}”</span>}{s.quote && proposal.from !== 'ai' && s.quote !== g.text && !g.problem?.includes(s.quote) && `: ${s.quote}`}</p>)}</div>
            <div className="l-mid l-flex l-wrap l-g8">{g.steps_for && <Button size="small" onClick={() => setStepping(g)}>Review steps</Button>}<Button size="small" onClick={() => open(g)}>Edit</Button></div>
          </li>))}</ul>}
        {proposal.no_need.length > 0 && <><Typography.Title level={5} className="clp-form-title">No need identified</Typography.Title><Typography.Paragraph>{proposal.no_need.map((n) => n.label).join(', ')}</Typography.Paragraph></>}
        {areas.length > 0 && <><Typography.Title level={5} className="clp-form-title">Still to ask about</Typography.Title><Typography.Paragraph>{areas.map((a) => a.label).join(', ')}</Typography.Paragraph></>}
      </div>}
      <Drawer open={Boolean(editing)} onClose={() => setEditing(null)} size={640} title="Edit goal" footer={<div className="clp-drawer-foot"><Button onClick={() => setEditing(null)}>Cancel</Button><Button type="primary" onClick={() => void saveEdit()}>Done</Button></div>}><Form form={edit} layout="vertical" requiredMark="optional"><GoalFields kind="goal" /></Form></Drawer>
      {stepping && <GoalSteps episodeId={String(episode.id)} goal={stepping} objectives={stepping.objectives} interventions={stepping.interventions} madeFor={stepping.steps_for} onClose={() => setStepping(null)}
        onSave={(s) => setGoals((all) => all.map((g) => (g.key === stepping.key ? { ...g, objectives: s.objectives.map((o) => ({ text: o.text, days: o.days ?? null })), interventions: s.interventions.map((a) => ({ description: a.description, responsible_type: a.responsible_type ?? 'staff', frequency: a.frequency ?? null, days: g.interventions.find((x) => x.description === a.description)?.days ?? null })), steps_for: null } : g)))} />}
    </Page>
  );
}
