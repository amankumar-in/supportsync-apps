// The client's private onboarding page, opened from a link before anyone at the agency can sign in.
import { Alert, Button, Form, Input, Spin, Tabs, Typography } from 'antd';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { useParams } from 'react-router';
import { capi, errorText } from '../console/api';
import { ApiError } from '../lib/api';
import { LinkStopped } from '../ui/heading';

/** A link that names nothing: whom to ask, without the server's own word for what it looked for. */
const gone = (error: unknown) => (!error || (error instanceof ApiError && error.status === 404) ? 'Ask SupportSync for a new one.' : errorText(error));
import { BrandLogo } from '../shell/Brand';
import '../styles/onboarding.css';
import { Comments, PlanBoard, PlanSummary } from './PlanBoard';
import { Blockers, Questionnaire } from './Questionnaire';
import type { ProjectView, QuestionnaireView } from './types';

const NAME_KEY = 'supportsync.onboarding.name';

function Frame({ title, who, onRename, children }: { title?: string; who?: string | null; onRename?: () => void; children: ReactNode }) {
  return (
    <div className="ob-public">
      <header className="ob-public-head"><BrandLogo tone="auto" className="ob-public-logo" />{who && <span>{who} <Button type="link" size="small" onClick={onRename}>Change name</Button></span>}</header>
      <main className="ob-public-main">{title && <Typography.Title level={2} aria-level={1} className="ob-public-title">{title}</Typography.Title>}{children}</main>
    </div>
  );
}

/** Every answer and every finished step carries the name of the person who gave it. */
function NameForm({ onSave }: { onSave: (name: string) => void }) {
  return (
    <Form layout="vertical" className="ob-name" onFinish={(v: { name: string }) => onSave(v.name.trim())}>
      <Form.Item name="name" label="Your name" rules={[{ required: true, whitespace: true, message: 'Your name is required.' }]}><Input maxLength={120} autoComplete="name" autoFocus size="large" /></Form.Item>
      <Button type="primary" htmlType="submit" size="large">Continue</Button>
    </Form>
  );
}

function useName() {
  const [name, setName] = useState<string | null>(() => sessionStorage.getItem(NAME_KEY));
  return { name, save: (value: string | null) => { if (value) sessionStorage.setItem(NAME_KEY, value); else sessionStorage.removeItem(NAME_KEY); setName(value); } };
}

export function OnboardingPublicPage() {
  const { token = '' } = useParams();
  const base = `/api/public/onboarding/${encodeURIComponent(token)}`;
  const client = useQueryClient();
  const { name, save } = useName();
  const [tab, setTab] = useState('plan');
  const query = useQuery({ queryKey: ['onboarding', token], queryFn: () => capi<ProjectView & { questionnaire: QuestionnaireView }>(base), retry: false });
  const refresh = () => client.invalidateQueries({ queryKey: ['onboarding', token] });
  if (query.isLoading) return <Frame><div className="ss-center-block"><Spin size="large" /></div></Frame>;
  if (query.error || !query.data) return <Frame><LinkStopped title="This link doesn’t work" why={gone(query.error)} /></Frame>;
  const view = query.data;
  const send = async (path: string, method: string, json: Record<string, unknown>) => { await capi(`${base}${path}`, { method, json: { ...json, name } }); await refresh(); };
  if (!name) return <Frame title={`${view.project.agency_name} onboarding`}><NameForm onSave={save} /></Frame>;
  return (
    <Frame title={`${view.project.agency_name} onboarding`} who={name} onRename={() => save(null)}>
      <PlanSummary view={view} />
      <Tabs activeKey={tab} onChange={setTab} items={[
        { key: 'plan', label: 'Plan', children: <PlanBoard view={view} side="client" onQuestionnaire={() => setTab('questions')} linkFor={() => null} actions={{ changeTask: (id, patch) => send(`/tasks/${id}`, 'PATCH', patch), addNote: (n) => send('/notes', 'POST', n) }} /> },
        { key: 'questions', label: 'Questionnaire', children: <Questionnaire view={view.questionnaire} onAnswer={(id, value) => send(`/questionnaire/${id}`, 'PUT', { value })} onPlans={(plans) => send('/questionnaire/plans', 'PUT', { plans })} /> },
        { key: 'notes', label: 'Comments', children: <Comments staff={false} notes={view.notes.filter((n) => !n.task_id)} onAdd={(body) => send('/notes', 'POST', { body })} /> },
      ]} />
    </Frame>
  );
}

export function QuestionnairePublicPage() {
  const { token = '' } = useParams();
  const base = `/api/public/questionnaire/${encodeURIComponent(token)}`;
  const client = useQueryClient();
  const { name, save } = useName();
  const query = useQuery({ queryKey: ['questionnaire', token], queryFn: () => capi<QuestionnaireView & { agency: string }>(base), retry: false });
  if (query.isLoading) return <Frame><div className="ss-center-block"><Spin size="large" /></div></Frame>;
  if (query.error || !query.data) return <Frame><LinkStopped title="This link doesn’t work" why={gone(query.error)} /></Frame>;
  const view = query.data;
  const send = async (path: string, json: Record<string, unknown>) => { await capi(`${base}/${path}`, { method: 'PUT', json: { ...json, name } }); await client.invalidateQueries({ queryKey: ['questionnaire', token] }); };
  if (!name) return <Frame title={`${view.agency} questionnaire`}><NameForm onSave={save} /></Frame>;
  return (
    <Frame title={`${view.agency} questionnaire`} who={name} onRename={() => save(null)}>
      <Alert type="info" showIcon className="ss-gap-bottom" title="Do not enter member names or health details." />
      <Blockers view={view} />
      <Questionnaire view={view} onAnswer={(id, value) => send(id, { value })} onPlans={(plans) => send('plans', { plans })} />
    </Frame>
  );
}
