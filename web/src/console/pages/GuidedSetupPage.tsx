// The guided setup of an agency: the drafts that are open, and one of them. The questions are in SetupQuestions.tsx, the plan in SetupPlan.tsx, the work and its receipt in SetupReceipt.tsx.
// Precedents: Stripe Atlas (a few plain questions, one summary, one button) and Rocketlane's onboarding templates.
import { Button } from 'antd';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { formatDateTime } from '../../lib/format';
import { DataTable } from '../../platform/DataTable';
import { Icon } from '../../ui/Icon';
import { Notice, Page } from '../../ui/Page';
import { useConsole, useOperator } from '../api';
import { PageHead, Problem, ListCard, QueryState, Status } from '../bits';
import { useSave } from '../useSave';
import { SetupQuestions } from './SetupQuestions';
import { SetupWork, type Draft, type Questions } from './SetupReceipt';

const BACK = { to: '/console/agencies', label: 'Agencies' };
const STATE: Record<Draft['state'], ['none' | 'info' | 'bad' | 'good', string]> = { draft: ['none', 'Draft'], running: ['info', 'In progress'], partly: ['bad', 'Not finished'], done: ['good', 'Set up'], dropped: ['none', 'Deleted'] };

export function GuidedSetupPage() {
  const [params, setParams] = useSearchParams(); const id = params.get('draft'); const me = useOperator(); const may = Boolean(me.data?.keys.includes('tenants.manage') && !me.data.scopeAgencyId);
  const query = useConsole<{ today: string; drafts: Draft[]; questions: Questions }>(['guided-setup'], '/api/console/guided-setup', { enabled: may }); const { save, busy, problem } = useSave();
  const start = async () => { const made = await save<Draft>('/api/console/guided-setup', 'POST', { answers: {} }, ''); if (made) setParams({ draft: made.id }); };
  if (me.data && !may) return <Page cards sheet><PageHead title="Agency setup" back={BACK} /><Notice of={[{ tone: 'info', title: 'Your Operator account cannot set up agencies' }]} /></Page>;
  if (id) return <QueryState query={query}>{(d) => <OneDraft key={id} id={id} questions={d.questions} today={d.today} />}</QueryState>;
  return (
    <Page cards sheet>
      <PageHead title="Agency setup" back={BACK} actions={<Button type="primary" icon={<Icon name="plus" />} loading={busy} onClick={() => void start()}>New setup</Button>} />
      <Problem error={problem} />
      <QueryState query={query}>{(d) => (
        <ListCard><DataTable<Draft> cards={['Status', 'Changed']} rowKey="id" dataSource={d.drafts} opens={{ to: (r) => `/console/agencies/setup?draft=${r.id}` }} pagination={false} scroll={{ x: 'max-content' }} locale={{ emptyText: 'No open setups' }} columns={[
          { title: 'Agency', render: (_, r) => <strong>{r.answers.name ?? 'No name yet'}</strong> }, { title: 'Status', render: (_, r) => <Status tone={STATE[r.state][0]}>{STATE[r.state][1]}</Status> },
          { title: 'Started by', dataIndex: 'createdBy' }, { title: 'Changed', render: (_, r) => `${formatDateTime(r.updatedAt)}, ${r.updatedBy}` },
        ]} /></ListCard>
      )}</QueryState>
    </Page>
  );
}

function OneDraft({ id, questions, today }: { id: string; questions: Questions; today: string }) {
  // Another Operator may have changed the draft since this browser last saw it, so nothing is taken from memory.
  const [turn, setTurn] = useState(0); const query = useConsole<Draft>(['guided-setup', id, turn], `/api/console/guided-setup/${id}`, { gcTime: 0, refetchOnWindowFocus: false, refetchInterval: (q) => (q.state.data && q.state.data.state !== 'draft' && q.state.data.state !== 'done' ? 2000 : false) });
  const [made, setMade] = useState<Draft | null>(null);
  return <QueryState query={query}>{(d) => (d.state === 'draft' && !made ? <SetupQuestions key={turn} draft={d} questions={questions} today={today} onMade={setMade} onReload={() => setTurn(turn + 1)} /> : <Page cards sheet><PageHead title={d.answers.name ?? 'Agency setup'} back={{ to: '/console/agencies/setup', label: 'Agency setup' }} />{d.state === 'dropped' ? <Notice of={[{ tone: 'info', title: 'This draft was deleted' }]} /> : <SetupWork draft={made ?? d} signIn={made?.signIn ?? null} onChanged={() => { setMade(null); void query.refetch(); }} />}</Page>)}</QueryState>;
}
