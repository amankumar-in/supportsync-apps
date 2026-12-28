// The place “Assessments” of a member, top to bottom: the comprehensive assessment with the one thing to do now, every other form in one list with how it stands, and what the answers show.
// One button starts any form (forms/StartForm.tsx); the address opens the same window: ?add=form, and ?start=<form key>&episode=<id> from the next step of a case.
import { useQuery } from '@tanstack/react-query';
import { Button, Skeleton } from 'antd';
import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { api } from '../../../lib/api';
import { useAsked } from '../../../lib/asked';
import { useMeta } from '../../../lib/meta';
import { listRecords } from '../../../lib/records';
import type { RecordRow } from '../../../lib/types';
import { PlaceActions } from '../../../platform/Places';
import { Icon } from '../../../ui/Icon';
import { caseWithin, ListCase, useListCase } from '../../members/ListCase';
import { getAssessmentSource } from '../../planforms/api';
import type { ResponseRow } from '../api';
import { StartCard } from '../interview/StartCard';
import { LoadError } from '../shared';
import { OWN_FORM, assessmentOf } from './assessment-data';
import { MemberForms, SetTimes } from './MemberForms';
import { Shown } from './Shown';
import { StartFormModal } from './StartForm';
import '../../../styles/member-assessments.css';

export function MemberAssessmentsTab({ member }: { member?: RecordRow }) { return member?.id ? <Place member={member} /> : null; }

function Place({ member }: { member: RecordRow }) {
  const { can } = useMeta(); const memberId = String(member.id); const chosen = useListCase(memberId); const [params, setParams] = useSearchParams(); const [adding, stopAdding, add] = useAsked('form'); const [ready, setReady] = useState<string | null>(null);
  const q = useQuery({ queryKey: ['records', 'form_response', 'member', memberId, chosen], queryFn: () => listRecords('form_response', { filters: [{ field: 'member_id', op: 'eq', value: memberId }], within: caseWithin(chosen), sort: [{ field: 'created_at', dir: 'desc' }], pageSize: 200 }) });
  // Where the member's plan has its own assessment form, that form is the assessment and is asked once.
  const subject = chosen ? { episodeId: chosen } : { memberId }; const source = useQuery({ queryKey: ['assessment-source', chosen ?? memberId], queryFn: () => getAssessmentSource(subject) });
  // Where each category shows is the agency's choice (form settings): here a form says so when it is about something else.
  const settings = useQuery({ queryKey: ['clinical', 'form-settings'], queryFn: () => api<{ chartPlaces: Record<string, string> }>('/api/forms/settings'), enabled: can('form_definition.view') });
  const rows = useMemo(() => (q.data?.records ?? []) as unknown as ResponseRow[], [q.data]); const lead = assessmentOf(rows, source.data); const rest = useMemo(() => rows.filter((r) => r.id !== lead?.id), [rows, lead?.id]); const starts = can('form_response.create') || can('forms.assign'); const called = String(member.preferred_name || member.first_name || member._name || 'The member');
  // The next step of a case names the form it asks for. The comprehensive one is the band; any other opens the window with it chosen.
  const wanted = params.get('start'); const byBand = wanted === OWN_FORM && Boolean(source.data?.episodeId); const start = wanted && !byBand && starts ? wanted : null; const open = adding || Boolean(start) || Boolean(ready);
  const close = () => { setReady(null); if (adding) stopAdding(); if (wanted) setParams((p) => { const n = new URLSearchParams(p); n.delete('start'); n.delete('episode'); n.delete('add'); return n; }, { replace: true }); };
  if (q.error) return <LoadError error={q.error} onRetry={() => void q.refetch()} />;
  const planIsIt = source.data?.source === 'plan' && !source.data.carried;
  return (
    <div className="mb-stack">
      {starts && <PlaceActions><Button icon={<Icon name="plus" />} onClick={add}>Start a form</Button></PlaceActions>}
      <ListCase memberId={memberId} />
      {q.isLoading || source.isLoading ? <Skeleton active title={false} paragraph={{ rows: 3 }} /> : source.data?.episodeId ? <StartCard topics memberId={memberId} source={source.data} rows={rows} /> : source.error ? <LoadError error={source.error} onRetry={() => void source.refetch()} /> : null}
      {!q.isLoading && <MemberForms memberId={memberId} called={called} rows={rest} chosen={chosen} places={settings.data?.chartPlaces ?? {}} onStart={add} />}
      <Shown member={{ id: memberId, name: String(member._name ?? called), called, episodeId: source.data?.episodeId ?? null }} />
      <SetTimes memberId={memberId} chosen={chosen} onStart={setReady} />
      {open && starts && <StartFormModal open formKey={start ?? undefined} formId={ready ?? undefined} episodeId={(start ? params.get('episode') : null) ?? chosen ?? undefined} hideKeys={source.data?.choice || planIsIt ? [OWN_FORM] : undefined} had={[...new Set(rows.map((r) => r.form_key))]} memberId={memberId} memberName={called} onClose={close} />}
    </div>
  );
}
