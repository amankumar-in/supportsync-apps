// One step of a case in a side panel: what to do, who does it and by when, the form that finishes it, and folded below it the help, what follows, the source and the history.
// Precedent: the activity panel of the leading service desk's playbooks. A step is finished here, not in a second dialog.
import { useQuery } from '@tanstack/react-query';
import { Alert, App, Button, Drawer, Dropdown, Form, Skeleton } from 'antd';
import { useEffect, useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router';
import { api } from '../../../lib/api';
import { count, formatDate, formatDateTime } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { Icon } from '../../../ui/Icon';
import { Facts, Fold, Nothing, Notice, Status } from '../../../ui/Page';
import type { Values } from '../../programs/FormPanel';
import { SOURCE_LABELS, type EvidenceDef, type StepSource, type StepView, type WorkflowEvent } from '../types';
import { Due, History, isOpen, sourceWords, StepState, useWorkflowRefresh } from './common';
import { answerSent, canFinish, FinishFields, finishStep, SentFields, useStepMenu, type StepActionsApi } from './StepActions';

interface SourceDoc { url?: string; title?: string; publisher?: string }
interface StepDetail { step: StepView & { description?: string | null; guidance?: unknown; source?: StepSource | null }; events: WorkflowEvent[]; sources?: Record<string, SourceDoc | null>; files?: Record<string, string>; canOverride: boolean }

const HELP = [['personDoes', 'What you do'], ['platformDoes', 'What SupportSync does'], ['inputs', 'What you need'], ['outputs', 'Output'], ['timing', 'When']] as const;
/** The help of a step: free words of the agency, or the lists of a template. */
function helpOf(guidance: unknown): Array<[string | null, string[]]> {
  if (typeof guidance === 'string') return guidance.trim() ? [[null, [guidance]]] : [];
  if (!guidance || typeof guidance !== 'object') return []; const g = guidance as Record<string, unknown>;
  const lists = HELP.map(([key, label]): [string, string[]] => [label, Array.isArray(g[key]) ? (g[key] as unknown[]).filter((x): x is string => typeof x === 'string' && Boolean(x.trim())) : []]).filter(([, l]) => l.length);
  return typeof g.note === 'string' && g.note.trim() ? [[null, [g.note]], ...lists] : lists;
}

export function StepDrawer({ stepId, onClose, actions, canEdit, recordLink }: { stepId: string | null; onClose: () => void; actions: StepActionsApi; canEdit: boolean; recordLink?: { to: string; label: string } }) {
  const { option } = useMeta(); const ordinal = (n: number) => ({ 2: 'second', 3: 'third', 4: 'fourth', 5: 'fifth' } as Record<number, string>)[n] ?? `${n}th`; const { message, modal } = App.useApp(); const navigate = useNavigate(); const refresh = useWorkflowRefresh(); const [form] = Form.useForm<Values>();
  const [dirty, setDirty] = useState(false); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null);
  const { data, error, refetch } = useQuery({ queryKey: ['workflow', 'step', stepId], queryFn: () => api<StepDetail>(`/api/workflow/steps/${stepId}`), enabled: Boolean(stepId) });
  useEffect(() => { setDirty(false); setProblem(null); setBusy(false); }, [stepId]);
  const menuOf = useStepMenu(actions, canEdit, data?.canOverride === true, onClose);
  if (!stepId) return null;
  const step = data?.step; const asks = Boolean(step?.asksSent && canEdit); const finish = Boolean(step && canEdit && canFinish(step)) || asks; const work = step && isOpen(step) ? step.open : null; const menu = step ? menuOf(step) : [];
  const leave = (then: () => void) => (dirty ? modal.confirm({ title: 'Discard changes?', content: 'What you typed is not saved.', okText: 'Discard', cancelText: 'Keep editing', onOk: then }) : then()); const close = () => void leave(onClose);
  const save = async () => {
    const v = await form.validateFields().catch(() => null); if (!v || !step) return; setBusy(true); setProblem(null);
    try { await (asks ? answerSent(step, v) : finishStep(step, v)); void message.success(asks ? 'Answer saved' : step.kind === 'decision' ? 'Decision saved' : 'Step completed'); refresh(); onClose(); } catch (e) { setProblem(e instanceof Error ? e.message : 'This could not be saved. Try again.'); setBusy(false); }
  };
  const given = (e: EvidenceDef): ReactNode => {
    const v = step?.evidenceGiven?.[e.key]; if (v === undefined || v === null || v === '') return <span className="l-quiet l-plain">Not given</span>;
    if (e.type === 'attachment') { const name = data?.files?.[String(v)]; return name ? <Link to={`/o/document/${String(v)}`}>{name}</Link> : /^[0-9a-f-]{36}$/.test(String(v)) ? 'A document you may not open' : String(v); }
    if (typeof v === 'boolean') return v ? 'Yes' : 'No'; if (e.type === 'date') return formatDate(String(v)); if (Array.isArray(v)) return v.map((x) => option(e.picklist, String(x))?.label ?? 'A choice that no longer exists').join(', '); return String(v);
  };
  const help = step ? helpOf(step.guidance) : []; const source = step?.source; const documents = Object.values(data?.sources ?? {}).filter((d): d is SourceDoc => Boolean(d?.title));
  const ended = step && ['done', 'skipped'].includes(step.status);
  return (
    <Drawer open size={640} className="ss-form-drawer" title={step?.title ?? 'Step'} onClose={close} destroyOnHidden mask={{ closable: !dirty }}
      extra={menu.length > 0 && <Dropdown trigger={['click']} menu={{ items: menu }}><Button type="text" icon={<Icon name="more" />} aria-label="Step actions" /></Dropdown>}
      footer={!step || (!finish && !work) ? undefined : <div className="ss-drawer-footer"><Button onClick={close}>{finish ? 'Cancel' : 'Close'}</Button>
        {work && <Button type={finish ? 'default' : 'primary'} onClick={() => void leave(() => { onClose(); void navigate(work.path); })}>{work.label}</Button>}
        {finish && <Button type="primary" loading={busy} onClick={() => void save()}>{asks ? 'Save answer' : step.kind === 'decision' ? 'Save decision' : 'Complete step'}</Button>}</div>}>
      {error ? <Nothing title="The step could not be loaded" action={<Button onClick={() => void refetch()}>Try again</Button>}>{error instanceof Error ? error.message : undefined}</Nothing> : !step ? <Skeleton active paragraph={{ rows: 8 }} /> : <>
        <Notice of={[step.status === 'blocked' && { tone: 'bad', title: 'This step is blocked', why: step.blockedReason }]} />
        {step.description && <p className="wfb-say">{step.description}</p>}
        <Facts items={[
          ['Status', <>{<StepState key="s" status={step.status} />}{step.iteration > 1 && `, ${ordinal(step.iteration)} time`}</>],
          ['Responsible', step.owner ? step.owner.name : step.roleLabel ?? <span className="l-quiet l-plain">No one</span>],
          Boolean(step.ownerNote) && ['Why this person', step.ownerNote],
          !ended && ['Due', <Due key="d" step={step} />],
          !ended && Boolean(step.deadline?.text) && ['Deadline rule', step.deadline!.text],
          !ended && Boolean(step.deadline?.sourceWords) && ['Deadline basis', `${step.deadline!.sourceWords}${step.deadline!.edition ? `, ${step.deadline!.edition}` : ''}`],
          !ended && typeof step.deadline?.planHolidays === 'boolean' && ['Holidays', step.deadline.planHolidays ? 'The health plan’s calendar' : 'Your agency’s calendar. The health plan’s holidays are not on file.'],
          Boolean(step.deadline?.anchor) && ['Counted from', `${step.deadline!.anchor!.what}${step.deadline!.anchor!.on ? `, ${formatDate(step.deadline!.anchor!.on)}` : ''}`],
          Boolean(step.ruleVersion) && ['Rule version', step.ruleVersion!],
          Boolean(step.deadline?.was?.length) && ['Earlier dates', <span key="was">{step.deadline!.was!.map((w, i) => <div key={i}>{`${formatDate(w.date)}, replaced ${formatDate(w.replaced)}${w.passed ? ' after it had passed' : ''}`}</div>)}</span>],
          !ended && !step.deadline && !step.dueDate && !step.routine && !step.informational && !(step.confirmed && step.labels.every((l) => l === 'AGENCY' || l === 'SS')) && ['Deadline', 'Not yet researched'],
          !ended && Boolean(step.target?.basis) && !step.dueDate && ['Why this date', step.target!.basis],
          !ended && Boolean(step.deadline?.overridden) && ['Date', 'Changed by a supervisor. The deadline itself is unchanged.'],
          !ended && Boolean(step.deadline?.weekendsOnly) && ['Holidays', 'Holidays aren’t skipped, because the agency has no holiday list yet.'],
          isOpen(step) && Boolean(step.waitingFor) && ['Finished when', step.waitingFor],
          Boolean(recordLink) && ['Case', <Link key="r" to={recordLink!.to}>{recordLink!.label}</Link>],
          Boolean(step.outcome) && ['Answer', step.outcome],
          Boolean(ended && step.completedAt) && [step.status === 'skipped' ? 'Skipped' : 'Completed', `${formatDateTime(step.completedAt!)}${step.completedBy ? `, ${step.completedBy.name}` : ''}`],
          Boolean(step.skipReason) && ['Reason', step.skipReason],
          ...(ended ? step.evidence.map((e): [string, ReactNode] => [e.label, given(e)]) : []),
          Boolean(step.note) && [step.completedVia === 'record' ? 'Answered from' : 'Comment', <span key="n" className="ss-longtext">{step.note}</span>],
        ]} />
        {finish && <Form form={form} layout="vertical" className="wf-finish" scrollToFirstError onValuesChange={() => setDirty(true)}>
          {step.humanSignature && <p className="wfb-say">A person signs this. Completing the step records that you collected the signature.</p>}
          {asks ? <SentFields /> : <FinishFields step={step} />}
        </Form>}
        {problem && <Alert type="error" showIcon title={problem} />}
        <div className="pg-folds">
          {help.length > 0 && <Fold title="Help" summary={help[0]![1][0]}>{help.map(([label, lines], i) => <div key={i} className="wf-help">{label && <b>{label}</b>}{lines.length > 1 ? <ul>{lines.map((l, k) => <li key={k}>{l}</li>)}</ul> : <p>{lines[0]}</p>}</div>)}</Fold>}
          {step.next.some((n) => n.title) && <Fold title="Next" summary={step.next.filter((n) => n.title).map((n) => (n.label ? `${n.label}: ${n.title}` : n.title)).join(', ')}><ul className="wfb-links">{step.next.filter((n) => n.title).map((n, i) => <li key={i}>{n.label && <b>{n.label}: </b>}{n.title}{n.kind === 'loop_back' && ' (goes back)'}</li>)}</ul></Fold>}
          <Fold title="Source" summary={<>{sourceWords(step.labels)}{!step.confirmed && <> <Status tone="warn">Not confirmed</Status></>}</>}>
            {!step.confirmed && <p className="wfb-say">No one has confirmed this against the health plan’s own documents. It guides the work and is never counted as late.</p>}
            <ul className="wfb-links">
              {(source?.citations ?? []).map((c, i) => <li key={i}><b>{SOURCE_LABELS[c.label as keyof typeof SOURCE_LABELS]?.text ?? 'Source'}: </b>{c.text}{c.by && ` (${c.by})`}</li>)}
              {source?.bestPractice && <li><b>Good practice: </b>{source.bestPractice}</li>}
              {(source?.openItems ?? []).map((o, i) => <li key={`o${i}`}><b>Open question: </b>{o}</li>)}
              {documents.map((d, i) => <li key={`d${i}`}>{d.url && /^https?:\/\//i.test(d.url) ? <a href={d.url} target="_blank" rel="noreferrer noopener">{d.title}</a> : d.title}{d.publisher && `, ${d.publisher}`}</li>)}
              {!source?.citations?.length && !source?.bestPractice && !source?.openItems?.length && !documents.length && <li>{sourceWords(step.labels)}</li>}
            </ul>
          </Fold>
          <Fold title="History" summary={count(data.events.length, 'entry', 'entries')}><History events={data.events} /></Fold>
        </div>
      </>}
    </Drawer>
  );
}
