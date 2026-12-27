// On the member chart: every form given to this member, newest first, with scores and alerts, the
// latest result for each screening tool, and starting a new one.
import { caseWithin, ListCase, useListCase } from '../../members/ListCase';
import { useQuery } from '@tanstack/react-query';
import { Button, Space } from 'antd';
import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { api } from '../../../lib/api';
import { formatDate } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { listRecords } from '../../../lib/records';
import type { RecordRow } from '../../../lib/types';
import type { ResponseRow } from '../api';
import { LoadError, SeverityTag, worstFirst, scoreWords } from '../shared';
import { getAssessmentSource } from '../../planforms/api';
import { PlanFormsCard } from '../../planforms/PlanFormsCard';
import { StartFormModal } from './StartForm';
import { OWN_FORM, StartCard } from '../interview/StartCard';
import { TransitionCard, useTransitions } from '../screening/TransitionCard';
import { ReassessmentCard } from '../screening/ReassessmentCard';
import { NeedsCard, useNeeds } from '../screening/NeedsCard';
import { RiskCard } from '../screening/RiskCard';
import { MeasuresCard } from '../screening/MeasuresCard';
import { MemberForms } from './MemberForms';
import { Icon } from '../../../ui/Icon';
import { MoreActions, Notice, Section, Status, type Tone } from '../../../ui/Page';
import { DataTable } from '../../../platform/DataTable';

const PLACES = [['assessments', 'Assessments and forms'], ['consents', 'Consent forms'], ['health', 'Health record forms'], ['documents', 'Document forms']] as const;
const STATUS: Record<string, [Tone, string]> = { draft: ['warn', 'In progress'], completed: ['info', 'Completed'], signed: ['good', 'Signed'], amended: ['good', 'Amended'] };

export function MemberAssessmentsTab({ member }: { member?: RecordRow }) {
  const { can } = useMeta();
  const [params, setParams] = useSearchParams(); const [start, setStart] = useState(false);
  // The next step of a case names the form it asks for: it opens chosen.
  const wanted = params.get('start') ?? undefined; const stop = () => { setStart(false); if (wanted) setParams((p) => { p.delete('start'); p.delete('episode'); return p; }, { replace: true }); };
  const memberId = member?.id ? String(member.id) : undefined;
  const chosen = useListCase(memberId || undefined);
  const q = useQuery({ queryKey: ['records', 'form_response', 'member', memberId, chosen], queryFn: () => listRecords('form_response', { filters: [{ field: 'member_id', op: 'eq', value: memberId }], within: caseWithin(chosen), sort: [{ field: 'created_at', dir: 'desc' }], pageSize: 200 }), enabled: Boolean(memberId) });
  // Where the member's plan has its own assessment form, that form is the assessment and is asked once.
  const source = useQuery({ queryKey: ['assessment-source', memberId], queryFn: () => getAssessmentSource({ memberId }), enabled: Boolean(memberId) });
  const planIsAssessment = source.data?.source === 'plan';
  // Where each category shows is the agency's choice (form settings).
  const settings = useQuery({ queryKey: ['clinical', 'form-settings'], queryFn: () => api<{ chartPlaces: Record<string, string> }>('/api/forms/settings'), enabled: can('form_definition.view') });
  const groups = useMemo(() => {
    const places = settings.data?.chartPlaces ?? {};
    // The start card shows the open draft of our own assessment already.
    const rows = ((q.data?.records ?? []) as unknown as ResponseRow[]).filter((r) => !source.data?.choice || r.form_key !== OWN_FORM || r.status !== 'draft');
    return PLACES.map(([key, title]) => ({ key, title, rows: rows.filter((r) => (places[r.category] ?? 'assessments') === key) })).filter((g) => g.rows.length || g.key === 'assessments');
  }, [q.data, settings.data, source.data?.choice]);
  const asks = useQuery({ queryKey: ['clinical', 'assignments', memberId], queryFn: () => api<{ assignments: unknown[] }>(`/api/forms/assignments?memberId=${memberId}`), enabled: Boolean(memberId) && can('form_assignment.view') });
  const unasked = asks.data?.assignments.length === 0;
  // What waits for a decision stands first: a reassessment that is offered, and needs a screen found.
  const needs = useNeeds(memberId ?? '');
  const undecided = (needs.data?.records ?? []).some((n) => n.status === 'identified');
  const transitions = useTransitions(memberId ?? '');
  const [asked, setAsked] = useState<'change' | 'measure' | 'transition' | null>(null);
  const add = [
    ...(can('reassessment_offer.view') && can('form_response.create') ? [{ key: 'change', label: 'Record change in needs', onClick: () => setAsked('change') }] : []),
    ...(can('form_response.create') ? [{ key: 'measure', label: 'Assign measure', onClick: () => setAsked('measure') }] : []),
    // One decision waits for its tool at a time.
    ...(can('notes.sign') && can('transition_decision.view') && !(transitions.data?.records ?? []).some((d) => !d.response_id) ? [{ key: 'transition', label: 'Record transition decision', onClick: () => setAsked('transition') }] : []),
  ];
  const done = () => setAsked(null);
  if (!memberId) return null;
  const ours = Boolean(source.data?.choice); const assigned = <MemberForms memberId={memberId} memberName={member?._name as string | undefined} bare={ours && unasked} />;
  if (q.error) return <LoadError error={q.error} onRetry={() => void q.refetch()} />;
  return (
    <div className="cl-member-forms">
      <ListCase memberId={memberId} />
      {source.data?.choice && source.data.episodeId && <StartCard topics memberId={memberId} source={source.data} rows={(q.data?.records ?? []) as unknown as ResponseRow[]} />}
      {planIsAssessment && !source.data?.choice && source.data?.episodeId && (
        <div className="cl-plan-assessment">
          <Notice of={[{ tone: 'info', title: source.data.carried ? `Assessed on ${source.data.planName}’s assessment form` : `${source.data.planName} has its own comprehensive assessment form`, why: source.data.done ? `Completed: ${source.data.done.number}` : undefined }]} />
          <PlanFormsCard subject={{ episodeId: source.data.episodeId }} kinds={['assessment']} title="Comprehensive assessment" />
        </div>
      )}
      <ReassessmentCard memberId={memberId} recording={asked === 'change'} onRecorded={done} />
      {undecided && <NeedsCard memberId={memberId} />}
      {!ours && assigned}
      {groups.map((g) => (ours && g.key === 'assessments' && unasked && !g.rows.length && !q.isLoading ? (
        <ul key={g.key} className="iv-plans iv-other"><li><div><strong>Other forms</strong><span>None yet</span></div><span className="rs-acts">{assigned}{can('form_response.create') && <Button onClick={() => setStart(true)}>Start form</Button>}<MoreActions items={add} label="Add" /></span></li></ul>
      ) : (
        <Section key={g.key} title={ours && g.key === 'assessments' ? 'Forms' : g.title} extra={g.key === 'assessments' && <span className="rs-acts">{ours && unasked && assigned}<MoreActions items={add} label="Add" />{can('form_response.create') && <Button icon={<Icon name="plus" />} onClick={() => setStart(true)}>Start form</Button>}</span>}>
          <DataTable<ResponseRow> opens={{ to: (r) => `/forms/responses/${r.id}` }} rowKey="id" loading={q.isLoading} dataSource={g.rows} pagination={{ pageSize: 20, hideOnSinglePage: true }} locale={{ emptyText: 'No forms' }} cards={['Status', 'Date administered']}
            columns={[
              { title: 'Form', key: 'f', render: (_, r) => <b>{r.form_name}</b> },
              { title: 'Date administered', key: 'd', render: (_, r) => formatDate(r.administered_on) },
              { title: 'Result', key: 's', render: (_, r) => scoreWords(r.total_score, r.score_band, String(r.outcome ?? '')) },
              { title: 'Alerts', key: 'a', render: (_, r) => (r.alerts?.length ? <Space size={4} wrap>{worstFirst(r.alerts).slice(0, 2).map((a) => <SeverityTag key={a.key} severity={a.severity} />)}{r.alerts.length > 2 && <span>+{r.alerts.length - 2}</span>}</Space> : null) },
              { title: 'Status', key: 'st', render: (_, r) => <><Status tone={STATUS[r.status]?.[0] ?? 'none'}>{STATUS[r.status]?.[1] ?? r.status}</Status>{r.fill_source === 'member' && !r.verified && r.status !== 'draft' && <Status tone="warn">Member-reported</Status>}</> },
            ]}
          />
        </Section>
      )))}
      {ours && !unasked && assigned}
      {!undecided && <NeedsCard memberId={memberId} />}
      <MeasuresCard memberId={memberId} assigning={asked === 'measure'} onAssigned={done} />
      <TransitionCard memberId={memberId} deciding={asked === 'transition'} onDecided={done} />
      <RiskCard memberId={memberId} />
      {(start || (wanted && can('form_response.create'))) && <StartFormModal open formKey={wanted} episodeId={wanted ? params.get('episode') ?? undefined : undefined} hideKeys={source.data?.choice || (planIsAssessment && !source.data?.carried) ? ['ecm_comprehensive_assessment'] : undefined} memberId={memberId} memberName={member?._name as string | undefined} onClose={stop} />}
    </div>
  );
}
