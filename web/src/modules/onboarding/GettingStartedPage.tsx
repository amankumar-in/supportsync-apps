// The agency's own onboarding: the plan shared with SupportSync, the questionnaire and comments.
import { Alert, Button, Skeleton, Tabs } from 'antd';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router';
import { api } from '../../lib/api';
import { errorText } from '../../console/api';
import { Comments, PlanBoard, PlanSummary } from '../../onboarding/PlanBoard';
import { Blockers, Questionnaire } from '../../onboarding/Questionnaire';
import type { ProjectView, QuestionnaireView } from '../../onboarding/types';
import '../../styles/onboarding.css';
import { Head, Nothing, Page } from '../../ui/Page';

export type ClientOnboarding = (ProjectView & { questionnaire: QuestionnaireView }) | { project: null };

export function GettingStartedPage() {
  const client = useQueryClient();
  const [params, setParams] = useSearchParams();
  const query = useQuery({ queryKey: ['onboarding', 'mine'], queryFn: () => api<ClientOnboarding>('/api/onboarding') });
  const send = async (path: string, method: string, json: unknown) => { await api(`/api/onboarding${path}`, { method, json }); await client.invalidateQueries({ queryKey: ['onboarding'] }); };
  const data = query.data;
  const setTab = (tab: string) => setParams(tab === 'plan' ? {} : { tab }, { replace: true });
  return (
    <Page>
      <Head title="Getting started" />
      {query.isLoading && <Skeleton active />}
      {query.error && <Alert type="error" showIcon title={errorText(query.error)} />}
      {data && !data.project && <Nothing title="No onboarding plan"><Link to="/admin?tab=steps"><Button type="primary">Open setup steps</Button></Link></Nothing>}
      {data?.project && (
        <>
          <PlanSummary view={data as ProjectView} />
          <Tabs activeKey={params.get('tab') ?? 'plan'} onChange={setTab} items={[
            { key: 'plan', label: 'Plan', children: <PlanBoard view={data as ProjectView} side="client" onQuestionnaire={() => setTab('questionnaire')} actions={{ changeTask: (id, patch) => send(`/tasks/${id}`, 'PATCH', patch), addNote: (n) => send('/notes', 'POST', n) }} /> },
            { key: 'questionnaire', label: 'Questionnaire', children: <><Blockers view={(data as { questionnaire: QuestionnaireView }).questionnaire} /><Questionnaire view={(data as { questionnaire: QuestionnaireView }).questionnaire} onAnswer={(id, value) => send(`/questionnaire/${id}`, 'PUT', { value })} onPlans={(plans) => send('/questionnaire/plans', 'PUT', { plans })} /></> },
            { key: 'comments', label: 'Comments', children: <Comments staff={false} notes={(data as ProjectView).notes.filter((n) => !n.task_id)} onAdd={(body) => send('/notes', 'POST', { body })} /> },
          ]} />
        </>
      )}
    </Page>
  );
}
