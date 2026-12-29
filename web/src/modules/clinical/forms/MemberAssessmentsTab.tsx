// The place “Assessments” of a member: what is to finish, with the comprehensive assessment among it while something is to do about it, and what was completed, each with what it showed.
// One button starts any of them (forms/NewAssessment.tsx); the address opens the same panel: ?add=form, and ?start=<form key>&episode=<id> from the next step of a case.
// What the answers show (needs, risk, measures over time) stands behind the dots. Precedents: Epic's screening activity and Valant's measures; drawings design/member-pages.
import { useQuery } from '@tanstack/react-query';
import { Button, Drawer, Skeleton } from 'antd';
import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { api } from '../../../lib/api';
import { useAsked } from '../../../lib/asked';
import { useMeta } from '../../../lib/meta';
import type { RecordRow } from '../../../lib/types';
import { PlaceActions } from '../../../platform/Places';
import { Band } from '../../../ui/Cards';
import { Icon } from '../../../ui/Icon';
import { MoreActions } from '../../../ui/Page';
import { useSize } from '../../../ui/size';
import { useCase } from '../../members/case';
import { ListCase, useListCase } from '../../members/ListCase';
import { OpenCase } from '../../members/OpenCase';
import type { ResponseRow } from '../api';
import { StartCard } from '../interview/StartCard';
import { LoadError } from '../shared';
import { useStarted } from '../../planforms/started';
import { OWN_FORM, assessmentOf, shortDay, useAnswered, useAssessmentSource } from './assessment-data';
import { MemberForms, SetTimes } from './MemberForms';
import { NewAssessment } from './NewAssessment';
import { Shown } from './Shown';
import '../../../styles/assessments-member.css';

export function MemberAssessmentsTab({ member }: { member?: RecordRow }) { return member?.id ? <Place member={member} /> : null; }

function Place({ member }: { member: RecordRow }) {
  const { can } = useMeta(); const memberId = String(member.id); const chosen = useListCase(memberId); const [params, setParams] = useSearchParams(); const [adding, stopAdding, add] = useAsked('form'); const [ready, setReady] = useState<string | null>(null); const [shows, setShows] = useState(false); const [old, setOld] = useState(false); const [putAway, setPutAway] = useState(0);
  const phone = useSize() === 'phone'; const q = useAnswered(memberId, chosen);
  // Where the member's plan has its own assessment form, that form is the assessment and is asked once.
  const source = useAssessmentSource(memberId, chosen); const overview = useCase(memberId).data;
  // Where each category shows is the agency's choice (form settings): here a form says so when it is about something else.
  const settings = useQuery({ queryKey: ['clinical', 'form-settings'], queryFn: () => api<{ chartPlaces: Record<string, string> }>('/api/forms/settings'), enabled: can('form_definition.view') });
  const rows = useMemo(() => (q.data?.records ?? []) as unknown as ResponseRow[], [q.data]); const lead = assessmentOf(rows, source.data);
  const starts = can('form_response.create') || can('forms.assign'); const called = String(member.preferred_name || member.first_name || member._name || 'The member');
  const wanted = params.get('start'); const byCard = wanted === OWN_FORM && Boolean(source.data?.episodeId); const start = wanted && !byCard && starts ? wanted : null; const open = adding || Boolean(start) || Boolean(ready);
  const close = () => { setReady(null); if (adding) stopAdding(); if (wanted) setParams((p) => { const n = new URLSearchParams(p); n.delete('start'); n.delete('episode'); n.delete('add'); return n; }, { replace: true }); };
  if (q.error) return <LoadError error={q.error} onRetry={() => void q.refetch()} />;
  // A started assessment is a line of the lists like the others, with its own button. The card stands while nothing is started, and once signed while it still has to be sent for review.
  const toSend = Boolean(overview?.asks_assessment && overview.episode?.assessment_state !== 'done' && lead?.review_status !== 'approved');
  const theirs = useStarted(memberId, shortDay).forms.some((f) => f.kind === 'assessment' && f.episodeId === source.data?.episodeId && (f.status !== 'sent' || !source.data?.done));
  const listed = theirs || Boolean(lead && !(['signed', 'amended'].includes(lead.status) && lead.review_status !== 'pending' && toSend));
  const card = q.isLoading || source.isLoading ? <Skeleton active title={false} paragraph={{ rows: 2 }} /> : source.data?.episodeId ? (listed || source.data.done ? null : <StartCard memberId={memberId} called={called} source={source.data} rows={rows} />) : source.error ? <LoadError error={source.error} onRetry={() => void source.refetch()} /> : starts && !lead ? <Band calm mark={<Icon name="flag" size={24} />} title="No open case" actions={can('episode.create') ? <OpenCase member={member} /> : undefined}>The comprehensive assessment belongs to a case. Any other can be started without one.</Band> : null;
  const due = lead?.status === 'draft' && overview?.episode?.assessment_due ? { id: lead.id, on: overview.episode.assessment_due } : null;
  const plan = source.data?.planName ?? source.data?.choice?.plan?.name;
  return (
    <div className="as-place">
      <PlaceActions>
        {starts && <Button className="as-add" icon={<Icon name="plus" />} onClick={add}>{phone ? 'New' : 'New assessment'}</Button>}
        <MoreActions label="More for assessments" items={[{ key: 'shows', label: 'What the answers show', onClick: () => setShows(true) }, ...(putAway > 0 ? [{ key: 'away', label: old ? 'Hide put away' : `Put away (${putAway})`, onClick: () => setOld(!old) }] : [])]} />
      </PlaceActions>
      <ListCase memberId={memberId} />
      {q.isLoading ? <Skeleton active title={false} paragraph={{ rows: 6 }} /> : <MemberForms memberId={memberId} called={called} rows={rows} chosen={chosen} places={settings.data?.chartPlaces ?? {}} first={card} due={due} old={old} onPutAway={setPutAway}
        planFill={plan && source.data?.episodeId && can('plan_form.view') ? { name: plan, to: `/plan-forms/for?episode=${source.data.episodeId}&kind=assessment` } : null} />}
      <SetTimes memberId={memberId} chosen={chosen} onStart={setReady} />
      <Drawer open={shows} rootClassName="sec-panel" title="What the answers show" placement={phone ? 'bottom' : 'right'} size={phone ? '86%' : 640} onClose={() => setShows(false)} destroyOnHidden>
        <Shown always member={{ id: memberId, name: String(member._name ?? called), called, episodeId: source.data?.episodeId ?? null }} />
      </Drawer>
      {open && starts && <NewAssessment formKey={start ?? undefined} formId={ready ?? undefined} episodeId={(start ? params.get('episode') : null) ?? chosen ?? undefined} memberId={memberId} called={called} rows={rows} onClose={close} />}
    </div>
  );
}
