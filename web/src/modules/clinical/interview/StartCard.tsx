// The member's comprehensive assessment, wherever it stands: one card with the one thing to do next, and the other form as a second choice until something is started.
// Precedent, looked at on Mobbin on 2026-12-27: Headspace's check-in card on Today (a drawing, a name, one button) and Mercury's "Continue application".
import { useQuery } from '@tanstack/react-query';
import { App, Button } from 'antd';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { formatDate } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import type { AssessmentSource } from '../../planforms/api';
import { PlanFormsCard } from '../../planforms/PlanFormsCard';
import { cGet, cPost, errorText, useRefreshClinical, type ResponseRow, type ResponseView } from '../api';
import { Icon } from '../../../ui/Icon';
import { tr } from '../forms-eval';
import { pagesOf, stepsOf, topicState } from './steps';
import { TopicArt } from './TopicArt';
import '../../../styles/interview.css';

export const OWN_FORM = 'ecm_comprehensive_assessment';
export function StartCard({ memberId, source, rows, topics }: { memberId: string; source: AssessmentSource; rows: ResponseRow[]; /** On the page of the assessments: each topic with how far it is. */ topics?: boolean }) {
  const { can, personName } = useMeta(); const { message } = App.useApp(); const navigate = useNavigate(); const refresh = useRefreshClinical(); const [busy, setBusy] = useState(false); const [other, setOther] = useState(false);
  const choice = source.choice!; const plan = choice.plan; const mine = rows.filter((r) => r.form_key === OWN_FORM && (!r.episode_id || r.episode_id === source.episodeId)); const draft = mine.find((r) => r.status === 'draft'); const last = mine.find((r) => r.status !== 'draft') as (ResponseRow & { clinician_signs?: boolean | null; clinician_name?: string | null }) | undefined;
  const start = async () => { setBusy(true); try { const v = await cPost<ResponseView>('/responses', { formKey: OWN_FORM, memberId, episodeId: source.episodeId, fillSource: 'staff' }); refresh(); navigate(`/forms/responses/${v.response.id}`); } catch (e) { void message.error(errorText(e)); setBusy(false); } };
  const may = can('form_response.create'); const required = choice.says === 'required'; const planFirst = source.source === 'plan' || other;
  if (planFirst && plan && !draft) return (
    <div className="iv-plan">
      <PlanFormsCard subject={{ episodeId: source.episodeId! }} kinds={['assessment']} title="Comprehensive assessment" />
      {!required && !source.done && may && <p><Button type="text" loading={busy} onClick={() => (other ? setOther(false) : void start())}>Use our assessment instead</Button></p>}
    </div>
  );
  const waits = last?.clinician_signs && last.review_status !== 'approved'; const by = draft && personName(String((draft as { created_by?: string }).created_by ?? ''));
  const state = draft ? (draft.review_status === 'returned' ? 'Returned by the clinician for changes' : `Started ${formatDate(draft.administered_on)}${by ? ` by ${by}` : ''}`) : !last ? 'Not started' : last.status === 'completed' ? 'Answered, not signed yet' : waits ? 'Signed, waiting for the clinician’s signature' : `Signed ${formatDate(last.signed_at)}${last.clinician_name ? `, reviewed by ${last.clinician_name}` : ''}`;
  return (
    <section className="iv-start" aria-labelledby="iv-start">
      <TopicArt name="known" />
      <div><h2 id="iv-start">Comprehensive assessment</h2><p>{state}</p>
        <span className="iv-start-do">
          {draft ? <Link to={`/forms/responses/${draft.id}`}><Button type="primary">{can('form_response.edit') ? 'Continue' : 'View'}</Button></Link> : last ? <Link to={`/forms/responses/${last.id}`}><Button>View</Button></Link> : may && <Button type="primary" loading={busy} onClick={() => void start()}>Start assessment</Button>}
          {!draft && !last && plan && !required && may && <Button type="text" onClick={() => setOther(true)}>Use {plan.name}’s form</Button>}
        </span></div>
      {topics && draft && <Topics id={draft.id} />}
    </section>
  );
}

/** The topics of an open draft: each one opens where it is. */
function Topics({ id }: { id: string }) {
  const q = useQuery({ queryKey: ['clinical', 'response', id, 'topics'], queryFn: () => cGet<ResponseView>(`/responses/${id}`) }); const v = q.data; if (!v?.evaluation) return null;
  const e = v.evaluation; const steps = stepsOf(v.definition, e);
  return (
    <ol className="iv-parts">{pagesOf(steps).map((page, i) => { const { full, any } = topicState(steps, page.key, e); return (
      <li key={page.key}><Link to={`/forms/responses/${id}?part=${steps.find((s) => s.page.key === page.key)!.key}`}><span className={`iv-dot${full ? ' is-full' : any ? ' is-started' : ''}`}>{full ? <Icon name="check" size={12} label="Done" /> : i + 1}</span>{tr(page.title, 'en')}</Link></li>); })}</ol>
  );
}
