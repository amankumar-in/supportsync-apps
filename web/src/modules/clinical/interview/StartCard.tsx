// The member's comprehensive assessment, wherever it stands: one band with how it stands, when it is due and the one thing to do next. Where the health plan asks for a form of its own, that
// form is the assessment and stands here; where staff choose each time both stand beside each other, else the other form is a sentence under the band. Before enrollment the band leads to the step
// toward it. Once it is signed the band is calm and leads to the care plan.
// Precedent, looked at on Mobbin on 2026-12-27: Headspace's check-in card on Today (a name, one line, one button) and Mercury's "Continue application".
import { useQuery } from '@tanstack/react-query';
import { App, Button, Modal, Skeleton } from 'antd';
import { useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router';
import { ApiError } from '../../../lib/api';
import { memberAddress } from '../../../lib/member-places';
import { useMeta } from '../../../lib/meta';
import { Band, Ring } from '../../../ui/Cards';
import { Icon } from '../../../ui/Icon';
import { Nothing, Panel } from '../../../ui/Page';
import { useCase } from '../../members/case';
import { NextBand } from '../../members/NextBand';
import { getForm, getOptions, startForm, type AssessmentSource, type FormOption } from '../../planforms/api';
import { PlanFormsCard } from '../../planforms/PlanFormsCard';
import { cGet, cPost, errorText, useRefreshClinical, type ResponseRow, type ResponseView } from '../api';
import { OWN_FORM, assessmentOf, shortDay, useSigners, type Assessed } from '../forms/assessment-data';
import { tr } from '../forms-eval';
import { pagesOf, stepsOf, topicState } from './steps';
import '../../../styles/interview.css';

export { OWN_FORM };

/** When it is due, whether the member is enrolled, and the way to the care plan: all from the case that the head of the page has read already, so the band waits for nothing of its own. */
function useWay(memberId: string, episodeId: string | null) {
  const { can } = useMeta(); const q = useCase(memberId); const d = q.data; const ep = d?.episode ?? null; const asked = Boolean(d?.asks_assessment); const done = ep?.assessment_state === 'done'; const on = asked && !done ? ep?.assessment_due : null; const late = Boolean(on && d && on < d.today); const started = Boolean(ep && ep.care_plan_state !== 'none');
  const toPlan = !ep ? null : started && can('care_plan.view') ? <Link to={memberAddress(memberId, 'care-plan')}><Button>Open the care plan</Button></Link> : !started && can('care_plan.create') && episodeId ? <Link to={`/care-plans/start?member=${memberId}&episode=${episodeId}`}><Button>Start the care plan</Button></Link> : null;
  return { ready: Boolean(d) || q.isError, d, asked, done, due: on ? late ? <span className="is-late">Was due {shortDay(on)}.</span> : <>Due {shortDay(on)}.</> : null, /** Before enrollment: the step toward it. */ toward: d?.toward ?? null, toPlan };
}

export function StartCard({ memberId, source, rows, topics, called }: { memberId: string; source: AssessmentSource; rows: ResponseRow[]; /** On the page of the assessments: each topic with how far it is. */ topics?: boolean; /** What the member is called. */ called: string }) {
  const { can } = useMeta(); const { message } = App.useApp(); const navigate = useNavigate(); const refresh = useRefreshClinical(); const [busy, setBusy] = useState(false); const [byPlan, setByPlan] = useState<boolean | null>(null); const way = useWay(memberId, source.episodeId);
  const choice = source.choice; const lead = assessmentOf(rows, source); const may = can('form_response.create'); const required = choice?.says === 'required'; const plan = choice?.plan ?? null; const started = Boolean(lead) || Boolean(source.done) || Boolean(source.begun);
  const start = async () => { setBusy(true); try { const v = await cPost<ResponseView>('/responses', { formKey: OWN_FORM, memberId, episodeId: source.episodeId, fillSource: 'staff' }); refresh(); navigate(`/forms/responses/${v.response.id}`); } catch (e) { void message.error(errorText(e)); setBusy(false); } };
  if (!way.ready) return <Skeleton active title={false} paragraph={{ rows: 3 }} />;
  const ours = (words: string, type: 'primary' | 'link') => <Button type={type} loading={busy} onClick={() => void start()}>{words}</Button>; const theirs = (words: string, type: 'primary' | 'link') => <Button type={type} onClick={() => setByPlan(true)}>{words}</Button>; const both = Boolean(plan) && !required;
  // Enrollment comes first. The band leads to it, and starting early stays possible for somebody who is with the member already.
  if (!started && way.toward && way.d && byPlan === null) return (
    <>
      <NextBand d={way.d} step={way.toward}>The assessment comes after enrollment.</NextBand>
      {may && <p className="iv-else">With {called} now? The assessment can be done before enrollment. {source.source === 'plan' && !choice ? theirs('Start it early', 'link') : both ? <>{ours('Start ours', 'link')} or {theirs(`${plan!.name}’s form`, 'link')}</> : required ? theirs('Start it early', 'link') : ours('Start it early', 'link')}</p>}
    </>
  );
  const planBand = byPlan ?? (source.source === 'plan');
  if (planBand && source.episodeId && !(choice && lead?.status === 'draft' && !source.done)) return (
    <>
      <PlanBand memberId={memberId} episodeId={source.episodeId} name={source.planName ?? plan?.name ?? 'The health plan'} done={Boolean(source.done)} way={way} chosen={Boolean(byPlan)} />
      {choice && !required && !started && may && <p className="iv-else">You may ask our questions instead of the form of {plan?.name ?? 'the health plan'}. {byPlan ? <Button type="link" onClick={() => setByPlan(null)}>Use our assessment</Button> : ours('Use our assessment', 'link')}</p>}
    </>
  );
  // A program that asks for no comprehensive assessment has no band until somebody started one.
  if (!lead && !choice && !way.asked) return null;
  if (!lead) {
    // Staff choose each time: both stand beside each other, neither before the other.
    const equal = both && choice?.use === 'ask'; const prefers = choice?.says === 'preferred' ? `${plan?.name} prefers its own form.` : null;
    return (
      <>
        <Band calm={!may} mark={<Icon name="assessment" size={24} />} title="Start the comprehensive assessment" actions={may && (equal ? <>{ours('Our assessment', 'primary')}{theirs(`${plan!.name}’s form`, 'primary')}</> : ours('Start assessment', 'primary'))}>
          {!may ? 'A care manager starts it.' : equal ? <>{prefers ?? 'Ask one of the two. Either one counts.'} You can stop at any time and go on later.</> : 'You can stop at any time and go on later.'} {way.due}
        </Band>
        {both && !equal && may && <p className="iv-else">{prefers ?? `${plan!.name} has a form of its own.`} {theirs(`Use ${plan!.name}’s form`, 'link')}</p>}
      </>
    );
  }
  return <><OwnBand lead={lead} memberId={memberId} way={way} />{topics && lead.status === 'draft' && <Topics id={lead.id} />}</>;
}

/** How far an open draft is: topics answered of topics asked. */
function useTopics(id: string | null) {
  const q = useQuery({ queryKey: ['clinical', 'response', id, 'topics'], queryFn: () => cGet<ResponseView>(`/responses/${id}`), enabled: Boolean(id) }); const v = q.data; if (!v?.evaluation) return null;
  const steps = stepsOf(v.definition, v.evaluation); const pages = pagesOf(steps).map((page) => ({ page, first: steps.find((s) => s.page.key === page.key)!.key, ...topicState(steps, page.key, v.evaluation!) }));
  return { pages, done: pages.filter((p) => p.full).length, next: pages.find((p) => !p.full) ?? null, interview: v.definition.settings?.layout === 'interview' };
}

/** Our own assessment once it was started: go on, sign, send it on, wait, or done. */
function OwnBand({ lead, memberId, way }: { lead: Assessed; memberId: string; way: ReturnType<typeof useWay> }) {
  const { can, meta, personName } = useMeta(); const { message } = App.useApp(); const refresh = useRefreshClinical(); const [busy, setBusy] = useState(false); const draft = lead.status === 'draft'; const topics = useTopics(draft ? lead.id : null); const signers = useSigners(memberId, lead.status !== 'completed');
  // Who has it as the clinician, and whether that person can sign it at all.
  const asked = useQuery({ queryKey: ['clinical', 'response', lead.id, 'clinician'], queryFn: () => cGet<ResponseView>(`/responses/${lead.id}`), enabled: Boolean(lead.clinician_signs) && lead.review_status === 'pending' }).data?.clinician;
  const to = `/forms/responses/${lead.id}`; const open = (words: string, type: 'primary' | 'default' = 'primary') => <Link to={to}><Button type={type}>{words}</Button></Link>; const by = personName(String(lead.created_by ?? '')); const mine = lead.created_by === meta.user.id; const edits = can('form_response.edit');
  const send = async () => { setBusy(true); try { await cPost(`/responses/${lead.id}/submit-for-review`, {}); void message.success(lead.clinician_signs ? 'Sent to the clinician' : 'Sent for review'); refresh(); } catch (e) { void message.error(errorText(e)); } finally { setBusy(false); } };
  const icon = (name: 'assessment' | 'signature' | 'undo' | 'clock' | 'ok' | 'next') => <Icon name={name} size={24} />;
  if (lead.review_status === 'returned') return <Band calm={!edits} mark={icon('undo')} title="Change what was sent back" actions={open(edits ? 'Make the changes' : 'Open')}>{lead.review_comment ? `“${lead.review_comment}” ` : null}{way.due}</Band>;
  if (draft) return <Band calm={!edits} mark={topics ? <Ring on={edits ? 'band' : undefined} done={topics.done} total={topics.pages.length} label="Topics done" /> : icon('assessment')} title={edits ? 'Continue the comprehensive assessment' : 'The comprehensive assessment is in progress'} actions={open(edits ? 'Continue' : 'Read it', edits ? 'primary' : 'default')}>{mine ? 'You' : by || 'Staff'} started it{lead.created_at ? ` ${shortDay(String(lead.created_at))}` : ''}.{topics?.next ? ` Next topic: ${tr(topics.next.page.title, 'en')}.` : null} {way.due}</Band>;
  if (lead.status === 'completed') return can('notes.sign') ? <Band mark={icon('signature')} title="Sign the comprehensive assessment" actions={open('Read and sign')}>Every question is done. Only the signature is missing. {way.due}</Band> : <Band calm mark={icon('signature')} title="The assessment waits for a signature" actions={open('Read it', 'default')}>{signers} can sign it. {way.due}</Band>;
  const clinician = Boolean(lead.clinician_signs);
  if (lead.review_status === 'pending') return can('notes.cosign') && lead.signed_by !== meta.user.id ? <Band mark={icon('signature')} title={clinician ? 'Read the assessment and sign it as the clinician' : 'Review the assessment'} actions={open(clinician ? 'Read and sign' : 'Review')}>Signed by {lead.signer_name ?? 'staff'} {shortDay(lead.signed_at)}. {way.due}</Band>
    : <Band calm mark={icon('clock')} title={!clinician ? 'Signed, and waiting for a review' : asked && !asked.licensed ? 'No licensed clinician can open this case' : `Signed, and waiting for ${asked?.name ?? 'the clinician'}`} actions={<>{open('Read it', 'default')}{!clinician && way.toPlan}</>}>{!clinician ? `${signers} can review it.` : asked && !asked.licensed ? 'Add one to the care team, then open the assessment and send it again.' : 'A licensed clinician signs it too. The care plan starts after that.'}</Band>;
  if (way.asked && !way.done && lead.review_status !== 'approved' && edits) return <Band mark={icon('next')} title={clinician ? 'Send the assessment to the clinician' : 'Send the signed assessment for review'} actions={<Button type="primary" loading={busy} onClick={() => void send()}>{clinician ? 'Send to the clinician' : 'Send for review'}</Button>}>{clinician ? 'A licensed clinician signs it too. The care plan starts after that. ' : 'It counts once a reviewer approved it. '}{way.due}</Band>;
  return <Band calm mark={icon('ok')} title="The comprehensive assessment is done" actions={<>{open('Read it', 'default')}{way.toPlan}</>}>Signed {shortDay(lead.signed_at)}{lead.signer_name ? ` by ${lead.signer_name}` : ''}{lead.clinician_name ? `, and by ${lead.clinician_name} as the clinician` : ''}.</Band>;
}

/** The topics of an open draft: each one opens where it is. */
function Topics({ id }: { id: string }) {
  const t = useTopics(id); if (!t?.interview || t.pages.length < 2) return null;
  return (
    <Panel title="Topics" extra={<span className="l-quiet">{t.done} of {t.pages.length} done</span>}>
      <ol className="iv-parts">{t.pages.map(({ page, first, full, any }, i) => <li key={page.key}><Link to={`/forms/responses/${id}?part=${first}`}><span className={`iv-dot${full ? ' is-full' : any ? ' is-started' : ''}`}>{full ? <Icon name="check" size={12} label="Done" /> : i + 1}</span>{tr(page.title, 'en')}</Link></li>)}</ol>
    </Panel>
  );
}

const languages = (f: FormOption) => f.language.replace('; ', ' and ');
/** The health plan's own form as the assessment. The usual case needs one press; everything else about the plan's forms (other languages, a blank to add, forms that do not apply) is one press away. */
function PlanBand({ memberId, episodeId, name, done, way, chosen }: { memberId: string; episodeId: string; name: string; done: boolean; /** Staff chose the plan's form just now. */ chosen?: boolean; way: ReturnType<typeof useWay> }) {
  const { message } = App.useApp(); const navigate = useNavigate(); const [busy, setBusy] = useState<string | null>(null); const [all, setAll] = useState<false | true | 'blank'>(false); const q = useQuery({ queryKey: ['plan-form-options', null, null, episodeId], queryFn: () => getOptions({ episodeId }) });
  const forms = (q.data?.forms ?? []).filter((f) => f.kind === 'assessment'); const hand = q.data?.hand?.forms.find((f) => f.kind === 'assessment' && !['superseded', 'cancelled'].includes(f.status)); const held = forms.map((f) => ({ f, v: f.versions.find((x) => !['superseded', 'cancelled'].includes(x.status)) })).find((x) => x.v); const now = held?.v ?? hand ?? null;
  const view = useQuery({ queryKey: ['plan-form', now?.id, 'pages'], queryFn: () => getForm(now!.id), enabled: now?.status === 'draft' && !hand }).data; const pages = (view?.progress ?? []).filter((p) => p.questions > 0);
  if (q.isLoading) return <Skeleton active title={false} paragraph={{ rows: 3 }} />;
  if (!q.data) return <Panel><Nothing title={`The forms of ${name} could not be loaded`} action={<Button onClick={() => void q.refetch()}>Try again</Button>}>{errorText(q.error)}</Nothing></Panel>;
  const d = q.data; const fits = forms.filter((f) => !f.refusal && f.edition !== 'changed'); const first = fits[0]; const others = fits.filter((f) => f !== first); const several = d.choices.some((c) => c.kind === 'assessment' && c.state === 'several'); const byHand = Boolean(d.hand?.blanks.some((b) => b.kind === 'assessment'));
  const start = async (f: FormOption) => { setBusy(f.id); try { navigate(`/plan-forms/${(await startForm({ episodeId }, f.id)).id}`); } catch (e) { if (e instanceof ApiError && e.code === 'blank_needed') setAll('blank'); else void message.error(errorText(e)); setBusy(null); } };
  const go = (words: string, type: 'primary' | 'default' = 'primary') => <Link to={`/plan-forms/${now!.id}`}><Button type={type}>{words}</Button></Link>; const icon = (n: 'assessment' | 'ok' | 'next' | 'undo' | 'seal') => <Icon name={n} size={24} />;
  // The member's language comes first in the list the server gives.
  const refused = forms.find((f) => f.requirement === 'required')?.refusal ?? forms[0]?.refusal ?? null; const waits = /authorization/i.test(refused ?? '');
  let band: ReactNode;
  if (now?.status === 'draft') band = <Band mark={pages.length ? <Ring on="band" done={pages.filter((p) => p.answered >= p.questions).length} total={pages.length} label="Pages done" /> : icon('assessment')} title="Continue the comprehensive assessment" actions={go('Continue')}>It is written on the form of {name}. {way.due}</Band>;
  else if (now?.status === 'rejected') band = <Band mark={icon('undo')} title={`${name} sent the assessment back`} actions={go('Open the form')}>Correct it and send it again. {way.due}</Band>;
  else if (now?.status === 'finalized') band = <Band mark={icon('next')} title={`Send the assessment to ${name}`} actions={<>{way.toPlan}{go(`Send to ${name}`)}</>}>It is signed{now.finalizedAt ? ` since ${shortDay(now.finalizedAt)}` : ''}. {way.due}</Band>;
  else if (now || done) band = <Band calm mark={icon('ok')} title="The comprehensive assessment is done" actions={<>{now && go('Read it', 'default')}{way.toPlan}</>}>On the form of {name}{now?.sentAt ? `, sent ${shortDay(now.sentAt)}` : ''}.{now?.status === 'sent' && now.acknowledgeBy ? ` ${name} confirms it by ${shortDay(now.acknowledgeBy)}.` : ''}</Band>;
  else if (!first && !byHand) band = <Band calm mark={icon(waits ? 'seal' : 'assessment')} title="The comprehensive assessment cannot start yet" actions={waits ? <Link to={memberAddress(memberId, 'authorization')}><Button>Open authorization</Button></Link> : <Button onClick={() => setAll(true)}>See the forms</Button>}>{refused ?? `No form of ${name} fits this member.`}</Band>;
  else if (!d.canEdit) band = <Band calm mark={icon('assessment')} title="The comprehensive assessment is not started">A care manager starts it. {way.due}</Band>;
  else band = <Band mark={icon('assessment')} title="Start the comprehensive assessment" actions={several || byHand || !first ? <Button type="primary" onClick={() => setAll(true)}>Choose the form</Button> : <>{others.slice(0, 1).map((f) => <Button key={f.id} loading={busy === f.id} onClick={() => void start(f)}>In {languages(f)}</Button>)}<Button type="primary" loading={busy === first.id} onClick={() => void start(first)}>Start assessment</Button></>}>{chosen ? `It is written on the form of ${name}.` : `${name} asks for its own form, so the questions are asked once.`} {way.due}</Band>;
  return (
    <>
      {band}
      {!now && !done && <p className="iv-else">{!d.identity.ok && <>The form is not filled from the record, because the identity is not verified yet. {d.identity.fix && <Link to={d.identity.fix.path}>{d.identity.fix.label}</Link>} </>}<Button type="link" onClick={() => setAll(true)}>All assessment forms of {name}</Button></p>}
      <Modal open={Boolean(all)} title={`Assessment forms of ${name}`} width={960} footer={<Button onClick={() => setAll(false)}>Close</Button>} onCancel={() => setAll(false)} destroyOnHidden>{all === 'blank' && <p>{name} does not let software fetch this form. Press Start beside it to add its blank PDF once.</p>}<PlanFormsCard subject={{ episodeId }} kinds={['assessment']} title="" /></Modal>
    </>
  );
}
