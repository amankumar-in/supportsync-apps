// Everything about one step: what it is, who does it, where the rule comes from, what completes it and what has happened so far.
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Drawer, Empty, Result, Skeleton, Tag, Timeline as AntTimeline, Typography } from 'antd';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { api } from '../../../lib/api';
import { formatDate, formatDateTime } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { SOURCE_LABELS, type SourceLabel, type StepView, type WorkflowEvent } from '../types';
import { COMPLETION_TEXT, DueCell, Facts, eventLines, eventTitle, KIND_LABEL, NotConfirmedTag, SourceChips, StatusTag, type LabelDefinitions } from './common';
import { StepButtons, type StepActionsApi } from './StepActions';

interface SourceDoc { url?: string; title?: string; publisher?: string; checked?: string }
interface StepDetail {
  step: StepView & {
    description?: string | null; guidance?: unknown; alsoInvolves?: string[] | null; completion?: { mode: string; allowManual?: boolean; form?: string; approval?: string; event?: { object: string; on: string } } | null;
    source?: { labels: SourceLabel[]; confirmed: boolean; citations?: Array<{ label?: string; by?: string; text: string }>; sources?: string[]; bestPractice?: string; humanSignature?: boolean; openItems?: string[] } | null;
  };
  events: WorkflowEvent[]; sources?: Record<string, SourceDoc>; canOverride: boolean;
}

const GUIDANCE: Array<[string, string]> = [['personDoes', 'What a person does'], ['platformDoes', 'What SupportSync does'], ['inputs', 'What you need'], ['outputs', 'What comes out of it'], ['timing', 'Timing']];
const isHttp = (url: string | undefined) => Boolean(url && /^https?:\/\//i.test(url));

function Section({ title, children }: { title: string; children: ReactNode }) {
  return <section className="wf-drawer-section"><Typography.Title level={5} className="wf-drawer-heading">{title}</Typography.Title>{children}</section>;
}

export function EventList({ events, showStep }: { events: WorkflowEvent[]; showStep?: (key: string) => string | undefined }) {
  const { personName } = useMeta();
  if (!events.length) return <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="Nothing has happened yet" />;
  return (
    <AntTimeline
      className="wf-events"
      items={events.map((event) => ({
        key: String(event.id),
        content: (
          <div>
            <div className="wf-event-head">
              <Typography.Text strong>{eventTitle(event)}</Typography.Text>
              {showStep && event.step_key && <Typography.Text>{showStep(event.step_key) ?? (event.detail?.title as string | undefined) ?? ''}</Typography.Text>}
            </div>
            {eventLines(event, personName).map((line, index) => <div key={index} className="wf-event-line">{line}</div>)}
            <Typography.Text type="secondary" className="wf-event-meta">{event.actor_name ?? 'SupportSync'} · {formatDateTime(event.at)}</Typography.Text>
          </div>
        ),
      }))}
    />
  );
}

export function StepDrawer({ stepId, onClose, actions, canEdit, definitions, recordLink }: { stepId: string | null; onClose: () => void; actions: StepActionsApi; canEdit: boolean; definitions?: LabelDefinitions; recordLink?: { to: string; label: string } }) {
  const { data, isLoading, error, refetch } = useQuery({ queryKey: ['workflow', 'step', stepId], queryFn: () => api<StepDetail>(`/api/workflow/steps/${stepId}`), enabled: Boolean(stepId) });
  const step = data?.step;
  const guidance = step?.guidance;
  const guide = guidance && typeof guidance === 'object' ? (guidance as Record<string, unknown>) : null;
  const notConfirmed = step ? !step.confirmed || step.deadline?.display === 'not_confirmed' : false;
  const evidenceGiven = Object.entries(step?.evidenceGiven ?? {});

  return (
    <Drawer open={Boolean(stepId)} onClose={onClose} size="large" title={step ? step.title : 'Step'} destroyOnHidden className="wf-step-drawer">
      {isLoading ? <Skeleton active paragraph={{ rows: 10 }} /> : error || !step ? (
        <Result status="warning" title="Could not load this step" subTitle={error instanceof Error ? error.message : undefined} extra={<Button onClick={() => void refetch()}>Try again</Button>} />
      ) : (
        <>
          <div className="wf-drawer-tags">
            <StatusTag status={step.status} />
            <Tag>{KIND_LABEL[step.kind] ?? step.kind}</Tag>
            <SourceChips labels={step.labels} definitions={definitions} />
            {notConfirmed && <NotConfirmedTag />}
            {step.iteration > 1 && <Tag>Round {step.iteration}</Tag>}
          </div>
          {step.description && <Typography.Paragraph className="ss-longtext">{step.description}</Typography.Paragraph>}
          {step.blockedReason && <Alert type="error" showIcon className="ss-gap-bottom" title="This step is blocked" description={step.blockedReason} />}
          {step.humanSignature && <Alert type="info" showIcon className="ss-gap-bottom" title="A person signs this. SupportSync never signs for anyone." />}
          <StepButtons step={step} actions={actions} canEdit={canEdit} canOverride={data.canOverride} />
          <Facts
            items={[
              { key: 'who', label: 'Who is responsible', children: <>{step.roleLabel ?? 'Nobody named'}<Typography.Text type="secondary" className="wf-block">{step.laneName}</Typography.Text></> },
              { key: 'owner', label: 'Doing it now', children: step.owner?.name ?? <span className="ss-empty">Nobody yet</span> },
              { key: 'due', label: 'Due', children: <DueCell dueDate={step.dueDate} daysLeft={step.daysLeft} overdue={step.overdue} deadline={step.deadline} /> },
              { key: 'done', label: 'What completes it', children: <>{COMPLETION_TEXT[step.completionMode] ?? step.completionMode}{step.completionMode !== 'manual' && step.allowManual ? ' A person can also check it off.' : ''}{step.waitingFor && <Typography.Text type="secondary" className="wf-block">Waiting for: {step.waitingFor}</Typography.Text>}</> },
              ...(recordLink ? [{ key: 'record', label: 'Record', children: <Link to={recordLink.to}>{recordLink.label}</Link> }] : []),
              ...(step.taskId ? [{ key: 'task', label: 'Task', children: <Link to={`/tasks?task=${step.taskId}`}>Open the task</Link> }] : []),
              ...(step.outcome ? [{ key: 'outcome', label: 'Answer', children: step.outcome }] : []),
              ...(step.completedAt ? [{ key: 'completed', label: step.status === 'skipped' ? 'Skipped' : 'Completed', children: formatDateTime(step.completedAt) }] : []),
              ...(step.skipReason ? [{ key: 'skip', label: 'Reason it was skipped', children: step.skipReason }] : []),
              ...(step.note ? [{ key: 'note', label: 'Note', children: <span className="ss-longtext">{step.note}</span> }] : []),
              ...(step.ownerNote ? [{ key: 'ownernote', label: 'About the owner', children: step.ownerNote }] : []),
            ]}
          />
          {(step.evidence.length > 0 || evidenceGiven.length > 0) && (
            <Section title="Evidence">
              <ul className="wf-plain-list">
                {step.evidence.map((e) => {
                  const given = step.evidenceGiven?.[e.key];
                  return <li key={e.key}><Typography.Text strong>{e.label}</Typography.Text>{e.required && <Tag className="wf-inline-tag">Needed</Tag>}: {given === undefined || given === null || given === '' || (given === false && e.type !== 'yes_no') ? <span className="ss-empty">not given yet</span> : e.type === 'yes_no' ? (given === true ? 'Yes' : given === false ? 'No' : String(given)) : given === true ? 'Confirmed' : e.type === 'date' ? formatDate(given) : String(given)}</li>;
                })}
              </ul>
            </Section>
          )}
          {step.next.length > 0 && (
            <Section title="What comes next">
              <ul className="wf-plain-list">{step.next.map((n, index) => <li key={index}>{n.label ? <><Tag>{n.label}</Tag> </> : null}{n.kind === 'loop_back' ? 'Goes back to an earlier step' : n.kind === 'reference' ? 'See also another step' : 'Continues to the next step'}</li>)}</ul>
            </Section>
          )}
          {typeof guidance === 'string' && guidance.trim() && <Section title="Guidance"><Typography.Paragraph className="ss-longtext">{guidance}</Typography.Paragraph></Section>}
          {guide && (typeof guide.who === 'string' || GUIDANCE.some(([key]) => Array.isArray(guide[key]) && (guide[key] as unknown[]).length)) && (
            <Section title="Guidance">
              {typeof guide.who === 'string' && guide.who && <Typography.Paragraph><Typography.Text strong>Who: </Typography.Text>{guide.who}</Typography.Paragraph>}
              {GUIDANCE.map(([key, label]) => {
                const items = Array.isArray(guide[key]) ? (guide[key] as unknown[]).filter((i): i is string => typeof i === 'string' && Boolean(i)) : [];
                return items.length ? <div key={key}><Typography.Text strong>{label}</Typography.Text><ul className="wf-plain-list">{items.map((item, index) => <li key={index}>{item}</li>)}</ul></div> : null;
              })}
            </Section>
          )}
          {(step.source?.citations?.length || step.source?.bestPractice || step.source?.openItems?.length || Object.keys(data.sources ?? {}).length > 0) && (
            <Section title="Where this comes from">
              {!step.source?.confirmed && <Alert type="warning" showIcon className="ss-gap-bottom" title="Not confirmed with the plan" description="This step is guidance until someone confirms it against the plan’s documents or the contract." />}
              <ul className="wf-plain-list">
                {(step.source?.citations ?? []).map((c, index) => (
                  <li key={index}>{c.label && <Tag color={SOURCE_LABELS[c.label as SourceLabel]?.color === 'default' ? undefined : SOURCE_LABELS[c.label as SourceLabel]?.color}>{SOURCE_LABELS[c.label as SourceLabel]?.text ?? c.label}</Tag>}{c.text}{c.by && <Typography.Text type="secondary"> ({c.by})</Typography.Text>}</li>
                ))}
                {step.source?.bestPractice && <li><Tag>Good practice</Tag>{step.source.bestPractice}</li>}
                {(step.source?.openItems ?? []).map((item, index) => <li key={`o${index}`}><Tag color="warning">Open question</Tag>{item}</li>)}
              </ul>
              {Object.entries(data.sources ?? {}).length > 0 && (
                <>
                  <Typography.Text strong>Source documents</Typography.Text>
                  <ul className="wf-plain-list">
                    {Object.entries(data.sources ?? {}).map(([code, doc]) => (
                      <li key={code}>{isHttp(doc.url) ? <a href={doc.url} target="_blank" rel="noreferrer noopener">{doc.title ?? code}</a> : doc.title ?? code}{doc.publisher && <Typography.Text type="secondary"> · {doc.publisher}</Typography.Text>}</li>
                    ))}
                  </ul>
                </>
              )}
            </Section>
          )}
          <Section title="History"><EventList events={data.events} /></Section>
        </>
      )}
    </Drawer>
  );
}
