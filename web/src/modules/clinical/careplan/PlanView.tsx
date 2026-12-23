// One care plan version: needs, goals, objectives, actions, care team, member participation and signature,
// approval, review cycle and versions. Used by the full page (/care-plans/:id) and inside the member chart.
import { quoted } from '../../../lib/quote';
import { CarePlanDraft, useDrafts } from '../../ai/Drafts';
import {
  ArrowDownOutlined, ArrowUpOutlined, BookOutlined, CheckCircleFilled, CheckOutlined, DeleteOutlined, DiffOutlined, DownOutlined, EditOutlined, ExclamationCircleFilled, LockOutlined,
  MinusCircleOutlined, PlusOutlined, PrinterOutlined, RiseOutlined, RollbackOutlined, SendOutlined,
} from '@ant-design/icons';
import { Alert, App, Button, Card, ConfigProvider, Collapse, Dropdown, Empty, Form, Input, InputNumber, Modal, Progress, Radio, Select, Tag, Tooltip, Typography } from 'antd';
import { useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { formatDate, formatDateTime, formatPhone, agencyToday } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { DateInput, UserInput } from '../../../platform/FieldInput';
import { cPost, errorText, useRefreshClinical, useToday } from '../api';
import { Blank, Facts, Loadable, MemberLink, PageHead, PickTag, StatLine, useAsk, usePickLabel } from '../shared';
import { NewReferralDrawer } from '../referrals/NewReferral';
import { CompareDrawer, TemplateDrawer } from './Compare';
import { ActionDrawer, GoalDrawer, ProgressModal, SignatureModal, TeamDrawer } from './Editors';
import { OBJECTIVE_STATUS, overdue, removeRow, responsibleText, saveRow, usePlan, type ActionRow, type GoalRow, type PlanRow, type PlanView, type TeamRow } from './data';
import { act } from '../../cards/data';
import { GoalSteps, type StepObjective } from './GoalSteps';
import { DocumentPage, useDocumentPen } from '../../../ui/document/pen';

type Run = (work: () => Promise<unknown>, done?: string) => Promise<boolean>;

function StatusLine({ plan }: { plan: PlanRow }) {
  const { personName } = useMeta();
  if (plan.status === 'returned') return <Alert type="warning" showIcon title="Returned" description={<><div className="cl-pre">{plan.return_comment}</div><div className="cl-muted cl-small">{formatDateTime(plan.returned_at)}</div></>} />;
  if (plan.status === 'in_review') return <Alert type="info" showIcon icon={<LockOutlined />} title="Pending approval" description={`Submitted ${formatDateTime(plan.submitted_at)} · ${personName(plan.submitted_by)}${plan.reviewer_id ? ` · Approver: ${personName(plan.reviewer_id)}` : ''}. The plan is locked until it is approved or returned.`} />;
  if (plan.status === 'active') return <Alert type="success" showIcon icon={<LockOutlined />} title={`Approved by ${plan.approver_name ?? personName(plan.approved_by)}${plan.approver_credentials ? `, ${plan.approver_credentials}` : ''} on ${formatDateTime(plan.approved_at)}`} description={<>{plan.approval_comment && <div className="cl-pre">{plan.approval_comment}</div>}<div>Version locked. Goal and intervention progress can still be recorded. Other changes need a new version.</div></>} />;
  if (plan.status === 'superseded') return <Alert type="warning" showIcon icon={<LockOutlined />} title={`Superseded${plan.superseded_on ? ` ${formatDate(plan.superseded_on)}` : ''}`} description="This version is locked. Open the current version to edit the plan." />;
  if (plan.status === 'closed') return <Alert type="info" showIcon icon={<LockOutlined />} title="Plan closed" />;
  return null;
}

// ----- Plan summary -----
function AboutCard({ view, run }: { view: PlanView; run: Run }) {
  const { plan } = view;
  const [editing, setEditing] = useState(false);
  const [form] = Form.useForm();
  const open = () => { form.setFieldsValue({ summary: plan.summary, member_words: plan.member_words, strengths: plan.strengths, barriers: plan.barriers, start_date: plan.start_date, review_cycle_months: plan.review_cycle_months }); setEditing(true); };
  const save = async () => { const values = await form.validateFields(); if (await run(() => saveRow('care_plan', plan.id, values), 'Saved')) setEditing(false); };
  const empty = !plan.summary && !plan.member_words && !plan.strengths && !plan.barriers;
  return (
    <Card className="cl-card" title="Summary" extra={view.can.edit && !editing ? <Button size="small" icon={<EditOutlined />} onClick={open}>Edit</Button> : null}>
      {editing ? (
        <Form form={form} layout="vertical" requiredMark="optional">
          <Form.Item name="member_words" label="Member’s words"><Input.TextArea autoSize={{ minRows: 2, maxRows: 8 }} autoComplete="off" /></Form.Item>
          <Form.Item name="summary" label="Summary"><Input.TextArea autoSize={{ minRows: 2, maxRows: 10 }} /></Form.Item>
          <div className="clp-form-grid">
            <Form.Item name="strengths" label="Strengths"><Input.TextArea autoSize={{ minRows: 2, maxRows: 8 }} /></Form.Item>
            <Form.Item name="barriers" label="Barriers"><Input.TextArea autoSize={{ minRows: 2, maxRows: 8 }} /></Form.Item>
            <Form.Item name="start_date" label="Plan start"><DateInput /></Form.Item>
            <Form.Item name="review_cycle_months" label="Review every (months)" rules={[{ type: 'number', min: 1, max: 36, message: 'Enter a number from 1 to 36.' }]}><InputNumber min={1} max={36} className="ss-full" /></Form.Item>
          </div>
          <div className="cl-row"><Button type="primary" onClick={() => void save()}>Save</Button><Button onClick={() => setEditing(false)}>Cancel</Button></div>
        </Form>
      ) : (
        <div className="cl-stack">
          {plan.member_words && <blockquote className="clp-quote">{quoted(plan.member_words)}</blockquote>}
          {empty && <Typography.Text type="secondary">No summary</Typography.Text>}
          {plan.summary && <div><div className="clp-cap">Summary</div><div className="cl-pre">{plan.summary}</div></div>}
          {(plan.strengths || plan.barriers) && (
            <div className="clp-two">
              <div><div className="clp-cap">Strengths</div><div className="cl-pre">{plan.strengths || <span className="ss-empty">None</span>}</div></div>
              <div><div className="clp-cap">Barriers</div><div className="cl-pre">{plan.barriers || <span className="ss-empty">None</span>}</div></div>
            </div>
          )}
          <Facts columns={4} items={[{ label: 'Plan start', value: formatDate(plan.start_date) }, { label: 'Review cycle', value: plan.review_cycle_months ? `${plan.review_cycle_months} ${plan.review_cycle_months === 1 ? 'month' : 'months'}` : '' }, { label: 'Next review', value: formatDate(plan.review_due) }, { label: 'Last reviewed', value: formatDate(plan.last_reviewed_on) }]} />
        </div>
      )}
    </Card>
  );
}

// ----- Care domain coverage -----
function Coverage({ view, run, onAddGoal }: { view: PlanView; run: Run; onAddGoal: (domain: string) => void }) {
  const { plan } = view;
  const setNoNeed = (key: string, on: boolean) => {
    const domains = { ...(plan.domains ?? {}) };
    if (on) domains[key] = 'no_need'; else delete domains[key];
    void run(() => saveRow('care_plan', plan.id, { domains }));
  };
  const missing = view.domainCoverage.filter((d) => d.state === 'missing').length;
  return (
    <Card className="cl-card" title="Care domains" extra={<Typography.Text type={missing ? 'warning' : 'success'}>{missing ? `${missing} not covered` : 'All covered'}</Typography.Text>}>
      <ul className="clp-coverage">
        {view.domainCoverage.map((d) => (
          <li key={d.key} className={`clp-cover clp-cover-${d.state}`}>
            <span className="clp-cover-icon" aria-hidden>{d.state === 'goal' ? <CheckCircleFilled /> : d.state === 'no_need' ? <MinusCircleOutlined /> : <ExclamationCircleFilled />}</span>
            <span className="clp-cover-text"><span className="clp-cover-label">{d.label}</span><span className="clp-cover-state">{d.state === 'goal' ? 'Goal added' : d.state === 'no_need' ? 'No need identified' : 'Not covered'}</span></span>
            {view.can.edit && d.state === 'missing' && <span className="clp-cover-actions"><Button size="small" onClick={() => onAddGoal(d.key)}>Add goal</Button><Button size="small" onClick={() => setNoNeed(d.key, true)} aria-label={`No need identified for ${d.label}`}>No need</Button></span>}
            {view.can.edit && d.state === 'no_need' && <span className="clp-cover-actions"><Button size="small" type="link" onClick={() => setNoNeed(d.key, false)} aria-label={`Undo no need identified for ${d.label}`}>Undo</Button></span>}
          </li>
        ))}
      </ul>
    </Card>
  );
}

// ----- Goals -----
function ActionLine({ action, view, run, onEdit }: { action: ActionRow; view: PlanView; run: Run; onEdit: (action: ActionRow) => void }) {
  const { can, personName } = useMeta();
  const { modal } = App.useApp();
  const label = usePickLabel();
  const today = useToday();
  const open = !['done', 'cancelled'].includes(action.status);
  const progressable = view.plan.status === 'active' && can('care_plan_intervention.edit');
  const late = open && overdue(action.due_date, today);
  return (
    <li className="clp-action">
      <div className="cl-grow">
        <div className="cl-pre">{action.description}</div>
        <div className="clp-meta">
          <span>{responsibleText(action, personName, (v) => label('responsible_type', v))}</span>
          {action.frequency && <span>{action.frequency}</span>}
          {action.due_date && <span className={late ? 'clp-late' : undefined}>Due {formatDate(action.due_date)}{late ? ' (overdue)' : ''}</span>}
          {action.completed_on && <span>Done {formatDate(action.completed_on)}</span>}
          {action.task_id && <Link to={`/o/task/${action.task_id}`}>Open task</Link>}
        </div>
        {action.notes && <div className="cl-muted cl-small cl-pre">{action.notes}</div>}
      </div>
      <div className="clp-action-side">
        <PickTag list="intervention_status" value={action.status} />
        {!action.task_id && open && action.responsible_type === 'staff' && can('task.create') && <Button size="small" onClick={() => void run(() => cPost(`/interventions/${action.id}/task`), 'Task created')}>Create task</Button>}
        {(view.can.edit || progressable) && <Tooltip title={view.can.edit ? 'Edit intervention' : 'Update status'}><Button size="small" type="text" icon={<EditOutlined />} aria-label="Edit intervention" onClick={() => onEdit(action)} /></Tooltip>}
        {view.can.edit && <Tooltip title="Remove intervention"><Button size="small" type="text" danger icon={<DeleteOutlined />} aria-label="Remove intervention" onClick={() => modal.confirm({ title: 'Remove intervention?', content: action.description, okText: 'Remove', okButtonProps: { danger: true }, onOk: () => run(() => removeRow('care_plan_intervention', action.id), 'Intervention removed') })} /></Tooltip>}
      </div>
    </li>
  );
}

function GoalCard({ goal, index, siblings, view, run, onEdit, onProgress, onAddAction, onEditAction }: { goal: GoalRow; index: number; siblings: GoalRow[]; view: PlanView; run: Run; onEdit: (goal: GoalRow) => void; onProgress: (goal: GoalRow) => void; onAddAction: (goalId: string) => void; onEditAction: (action: ActionRow) => void }) {
  const off = ConfigProvider.useConfig().componentDisabled === true; const [steps, setSteps] = useState(false);
  const [referring, setReferring] = useState(false);
  const { can } = useMeta();
  const { modal } = App.useApp();
  const label = usePickLabel();
  const today = useToday();
  const openGoal = !['met', 'discontinued'].includes(goal.status);
  const late = openGoal && overdue(goal.target_date, today);
  const canProgress = ['draft', 'returned', 'active'].includes(view.plan.status) && can('care_plan_goal.edit') && view.plan.status !== 'in_review';
  const objectives = goal.objectives ?? [];
  const log = [...(goal.progress_log ?? [])].reverse();
  const move = (direction: -1 | 1) => {
    const other = siblings[index + direction];
    if (!other) return;
    const order = siblings.map((g) => g.id);
    [order[index], order[index + direction]] = [order[index + direction]!, order[index]!];
    void run(() => Promise.all(order.map((id, position) => (siblings.find((g) => g.id === id)?.position === position ? null : saveRow('care_plan_goal', id, { position })))));
  };
  const setObjective = (i: number, status: string) => void run(() => saveRow('care_plan_goal', goal.id, { objectives: objectives.map((o, j) => (j === i ? { ...o, status } : o)) }));
  const details: Array<[string, string | null]> = [['Specific', goal.specific], ['Measurable', goal.measurable], ['Achievable', goal.achievable], ['Relevant', goal.relevant], ['Time-bound', goal.time_bound], ['Strengths', goal.strengths], ['Barriers', goal.barriers]];
  const more: Array<{ key: string; label: ReactNode; children: ReactNode }> = [];
  if (details.some(([, v]) => v)) more.push({ key: 'details', label: 'SMART details', children: <Facts columns={2} items={details.filter(([, v]) => v).map(([l, v]) => ({ label: l, value: <span className="cl-pre">{v}</span> }))} /> });
  if (log.length) {
    more.push({
      key: 'log', label: `Progress history (${log.length})`,
      children: <ul className="clp-log">{log.map((entry, i) => <li key={`${entry.at}-${i}`}><div className="clp-meta"><strong>{formatDateTime(entry.at)}</strong><span>{entry.by_name}</span>{entry.progress_pct !== null && entry.progress_pct !== undefined && <span>{entry.progress_pct}%</span>}{entry.status && <span>{label('goal_status', entry.status)}</span>}{entry.note_id && <Link to={`/notes/${entry.note_id}`}>Note</Link>}</div>{entry.progress_note && <div className="cl-pre">{entry.progress_note}</div>}</li>)}</ul>,
    });
  }
  return (
    <article className="clp-goal" aria-label={`Goal: ${goal.goal}`}>
      {/* A need found in the care plan: the referral starts here and stays linked to this goal. */}
      {referring && <NewReferralDrawer open onClose={() => setReferring(false)} member={{ id: String(view.plan.member_id), name: String(view.plan._labels?.member_id ?? '') }} from={{ goalId: goal.id, episodeId: String(view.plan.episode_id ?? '') || null, reason: [goal.problem, goal.goal].filter(Boolean).join('\n') }} />}
      <header className="clp-goal-head">
        <div className="cl-grow">
          <Typography.Title level={5} className="clp-goal-title">{goal.goal}</Typography.Title>
          <div className="clp-meta">
            <PickTag list="goal_status" value={goal.status} />
            {goal.priority && goal.priority !== 'normal' && <PickTag list="priority" value={goal.priority} />}
            {goal.target_date && <span className={late ? 'clp-late' : undefined}>Target {formatDate(goal.target_date)}{late ? ' (overdue)' : ''}</span>}
            {goal.met_on && <span>Met {formatDate(goal.met_on)}</span>}
          </div>
        </div>
        <div className="clp-goal-actions">
          {canProgress && <Button size="small" icon={<RiseOutlined />} onClick={() => onProgress(goal)}>Record progress</Button>}
          {can('referral_out.create') && !['met', 'discontinued'].includes(String(goal.status)) && <Button size="small" icon={<SendOutlined />} onClick={() => setReferring(true)}>Refer out</Button>}
          {view.can.edit && (
            <>
              <Tooltip title="Move up"><Button size="small" type="text" icon={<ArrowUpOutlined />} aria-label="Move goal up" disabled={off || index === 0} onClick={() => move(-1)} /></Tooltip>
              <Tooltip title="Move down"><Button size="small" type="text" icon={<ArrowDownOutlined />} aria-label="Move goal down" disabled={off || index === siblings.length - 1} onClick={() => move(1)} /></Tooltip>
              <Tooltip title="Edit goal"><Button size="small" type="text" icon={<EditOutlined />} aria-label="Edit goal" onClick={() => onEdit(goal)} /></Tooltip>
              <Tooltip title="Remove goal"><Button size="small" type="text" danger icon={<DeleteOutlined />} aria-label="Remove goal" onClick={() => modal.confirm({ title: 'Remove goal and its interventions?', content: goal.goal, okText: 'Remove', okButtonProps: { danger: true }, onOk: () => run(async () => { for (const a of goal.interventions) await removeRow('care_plan_intervention', a.id); await removeRow('care_plan_goal', goal.id); }, 'Goal removed') })} /></Tooltip>
            </>
          )}
        </div>
      </header>
      <Progress percent={Math.round(Number(goal.progress_pct ?? 0))} size="small" status={goal.status === 'met' ? 'success' : goal.status === 'discontinued' ? 'exception' : 'normal'} aria-label={`Progress ${Math.round(Number(goal.progress_pct ?? 0))} percent`} />
      {goal.steps_to_review && view.can.edit && <Alert className="ss-gap-bottom" type="warning" showIcon title={`Objectives and interventions were made for “${goal.steps_for}”`} action={<Button size="small" onClick={() => setSteps(true)}>Review</Button>} />}
      {steps && <GoalSteps episodeId={view.plan.episode_id} goal={{ text: goal.goal, domain: goal.domain, problem: goal.problem, measurable: goal.measurable }} objectives={(goal.objectives ?? []) as StepObjective[]} interventions={goal.interventions.filter((a) => a.status !== 'cancelled')} madeFor={goal.steps_for} onClose={() => setSteps(false)}
        onSave={async (s) => { const ok = await run(() => act('set_goal_steps', { goal_id: goal.id, objectives: s.objectives.map((o) => ({ text: o.text, target_date: o.target_date ?? null, status: o.status ?? null, days: o.days ?? null })), add_actions: s.interventions.filter((a) => !a.id).map((a) => ({ description: a.description, responsible_type: a.responsible_type ?? 'staff', frequency: a.frequency ?? null })), remove_action_ids: s.removed.map((a) => a.id!) }), 'Saved'); if (!ok) throw new Error('Not saved.'); }} />}
      {goal.member_words && <blockquote className="clp-quote">{quoted(goal.member_words)}</blockquote>}
      {goal.problem && <div><span className="clp-cap">Problem</span><div className="cl-pre">{goal.problem}</div></div>}
      {(goal.core_services ?? []).length > 0 && <div className="clp-meta"><span className="clp-cap">ECM core services</span>{(goal.core_services ?? []).map((s) => <Tag key={s} variant="filled">{label('ecm_core_service', s)}</Tag>)}</div>}
      {goal.diagnosis_id && <div className="clp-meta"><span className="clp-cap">Diagnosis</span><span>{goal._labels?.diagnosis_id ?? 'On problem list'}</span></div>}

      {(goal.notes ?? []).length > 0 && (
        <section>
          <div className="clp-sub">Notes</div>
          <ul className="clp-notes">{(goal.notes ?? []).slice(0, 8).map((n) => <li key={n.id}><Link to={`/notes/${n.id}`}>{n.number}</Link> · {formatDate(n.service_date)}{n.progress_pct != null ? ` · ${n.progress_pct}%` : ''}{n.progress_note ? ` · ${n.progress_note}` : ''}</li>)}</ul>
        </section>
      )}
      {objectives.length > 0 && (
        <section>
          <div className="clp-sub">Objectives</div>
          <ol className="clp-objectives">
            {objectives.map((o, i) => (
              <li key={i}>
                <div className="cl-grow">
                  <div className="cl-pre">{o.text}</div>
                  <div className="clp-meta">{o.baseline && <span>Baseline: {o.baseline}</span>}{o.target && <span>Target: {o.target}</span>}{o.measure && <span>Measure: {o.measure}</span>}{o.target_date && <span>Target date: {formatDate(o.target_date)}</span>}</div>
                </div>
                {canProgress
                  ? <Select size="small" className="clp-objective-status" aria-label={`Status of objective ${i + 1}`} value={o.status ?? 'not_started'} options={OBJECTIVE_STATUS} onChange={(v) => setObjective(i, v)} />
                  : <Tag variant="outlined">{OBJECTIVE_STATUS.find((s) => s.value === (o.status ?? 'not_started'))?.label}</Tag>}
              </li>
            ))}
          </ol>
        </section>
      )}

      <section>
        <div className="clp-sub">Interventions</div>
        {goal.interventions.length ? <ul className="clp-actions">{goal.interventions.map((a) => <ActionLine key={a.id} action={a} view={view} run={run} onEdit={onEditAction} />)}</ul> : <Typography.Text type={openGoal && view.can.edit ? 'warning' : 'secondary'}>No interventions</Typography.Text>}
        {view.can.edit && <div className="clp-add"><Button size="small" icon={<PlusOutlined />} onClick={() => onAddAction(goal.id)}>Add intervention</Button></div>}
      </section>
      {more.length > 0 && <Collapse ghost size="small" className="clp-goal-more" items={more} />}
    </article>
  );
}

// ----- Care team -----
function TeamCard({ view, run, onEdit, onAdd }: { view: PlanView; run: Run; onEdit: (person: TeamRow) => void; onAdd: () => void }) {
  const { can } = useMeta();
  const { modal } = App.useApp();
  const canEdit = can('care_team_member.edit');
  const group = (kind: string) => view.team.filter((t) => t.kind === kind);
  const person = (t: TeamRow) => (
    <li key={t.id} className="clp-person">
      <div className="cl-grow">
        <div className="cl-row"><Typography.Text strong>{t.name}</Typography.Text><Tag variant="filled">{t.role}</Tag>{t.is_primary && <Tag color="blue" variant="outlined">Primary</Tag>}</div>
        <div className="clp-meta">
          {(t.organization_name || t._labels?.organization_id) && <span>{t.organization_name || t._labels?.organization_id}</span>}
          {t.phone && <a href={`tel:${t.phone}`}>{formatPhone(t.phone)}</a>}
          {t.fax && <span>Fax {formatPhone(t.fax)}</span>}
          {t.email && <a href={`mailto:${t.email}`}>{t.email}</a>}
        </div>
        <div className="clp-meta">
          <span className="clp-cap">Sharing basis</span><PickTag list="sharing_basis" value={t.sharing_basis} />
          {t.consent_status && <span>Consent: <PickTag list="consent_status" value={t.consent_status} />{t.consent_expires_on ? ` · expires ${formatDate(t.consent_expires_on)}` : ''}</span>}
        </div>
        {t.sharing_note && <div className="cl-small cl-pre">Sharing note: {t.sharing_note}</div>}
      </div>
      {canEdit && (
        <div className="clp-action-side">
          <Tooltip title="Edit"><Button size="small" type="text" icon={<EditOutlined />} aria-label={`Edit ${t.name}`} onClick={() => onEdit(t)} /></Tooltip>
          <Tooltip title="Remove from care team"><Button size="small" type="text" danger icon={<DeleteOutlined />} aria-label={`Remove ${t.name} from care team`} onClick={() => modal.confirm({ title: `Remove ${t.name} from care team?`, content: 'The history is kept.', okText: 'Remove', okButtonProps: { danger: true }, onOk: () => run(() => saveRow('care_team_member', t.id, { active: false, end_date: agencyToday() }), 'Removed from care team') })} /></Tooltip>
        </div>
      )}
    </li>
  );
  return (
    <Card className="cl-card" title="Care team" extra={can('care_team_member.create') ? <Button size="small" icon={<PlusOutlined />} onClick={onAdd}>Add</Button> : null}>
      {!view.team.length ? <Blank>No care team members</Blank> : (
        <div className="cl-stack">
          {group('internal').length > 0 && <div><div className="clp-sub">Agency staff</div><ul className="clp-people">{group('internal').map(person)}</ul></div>}
          {group('outside').length > 0 && <div><div className="clp-sub">External providers and supports</div><ul className="clp-people">{group('outside').map(person)}</ul></div>}
        </div>
      )}
    </Card>
  );
}

// ----- Member participation and signature -----
const SHARED_WAYS = ['Reviewed in person', 'Reviewed by phone', 'Reviewed by video', 'Printed copy given', 'Printed copy mailed'];
function ParticipationCard({ view, run, onSign }: { view: PlanView; run: Run; onSign: () => void }) {
  const { plan } = view;
  const { can } = useMeta();
  const label = usePickLabel();
  const [open, setOpen] = useState(false);
  const [form] = Form.useForm();
  const took = Form.useWatch('member_participated', form);
  const edit = () => { form.resetFields(); form.setFieldsValue({ member_participated: plan.member_participated, participation_method: plan.participation_method, participation_date: plan.participation_date, participants: plan.participants }); setOpen(true); };
  const save = async () => {
    const v = await form.validateFields();
    if (await run(() => saveRow('care_plan', plan.id, { ...v, ...(v.member_participated === false ? { participation_method: 'not_present' } : {}) }), 'Saved')) setOpen(false);
  };
  const current = !['superseded', 'closed'].includes(plan.status);
  const maySign = current && can('care_plan.edit') && !plan.member_signed_at;
  return (
    <Card className="cl-card" title="Member participation and signature">
      <div className="cl-stack">
        <div className="cl-row-between">
          <div>
            <div className="clp-sub">Participation</div>
            {plan.member_participated === null || plan.member_participated === undefined
              ? <Typography.Text type="warning">Not recorded</Typography.Text>
              : <div>{plan.member_participated ? `Member participated${plan.participation_method && plan.participation_method !== 'not_present' ? ` · ${label('participation_method', plan.participation_method)}` : ''}${plan.participation_date ? ` · ${formatDate(plan.participation_date)}` : ''}` : 'Member did not participate'}{plan.participants ? ` · Others present: ${plan.participants}` : ''}</div>}
          </div>
          {view.can.edit && <Button size="small" icon={<EditOutlined />} onClick={edit}>{plan.member_participated === null || plan.member_participated === undefined ? 'Record' : 'Change'}</Button>}
        </div>
        <div className="cl-row-between">
          <div>
            <div className="clp-sub">Signature</div>
            {plan.member_signed_at
              ? <div><CheckOutlined /> Signed by {plan.member_signer_name}{plan.member_signer_relationship ? ` (${label('relationship', plan.member_signer_relationship)})` : ''} · {label('consent_method', plan.member_signature_method)} · {formatDateTime(plan.member_signed_at)}</div>
              : plan.member_declined_signature ? <div>Member declined to sign</div> : <Typography.Text type="secondary">Not signed</Typography.Text>}
            {plan.member_signature_note && <div className="cl-muted cl-small cl-pre">{plan.member_signature_note}</div>}
          </div>
          {maySign && <Button size="small" onClick={onSign}>{plan.member_declined_signature ? 'Record signature' : 'Record signature'}</Button>}
        </div>
        <div className="cl-row-between">
          <div>
            <div className="clp-sub">Copy given to member</div>
            {plan.summary_shared_at ? <div>{plan.summary_shared_how} · {formatDateTime(plan.summary_shared_at)}</div> : <Typography.Text type="secondary">Not recorded</Typography.Text>}
          </div>
          <div className="cl-row">
            <Link to={`/care-plans/${plan.id}/print`}><Button size="small" icon={<PrinterOutlined />}>Print member copy</Button></Link>
            {current && can('care_plan.edit') && (
              <Dropdown trigger={['click']} menu={{ items: SHARED_WAYS.map((how) => ({ key: how, label: how, onClick: () => void run(() => cPost(`/care-plans/${plan.id}/summary-shared`, { how }), 'Recorded') })) }}>
                <Button size="small">Record delivery <DownOutlined /></Button>
              </Dropdown>
            )}
          </div>
        </div>
      </div>
      <Modal open={open} onCancel={() => setOpen(false)} title="Member participation" okText="Save" onOk={() => void save()} destroyOnHidden>
        <Form form={form} layout="vertical" requiredMark="optional">
          <Form.Item name="member_participated" label="Member participated" rules={[{ required: true, message: 'Member participated is required.' }]}><Radio.Group options={[{ value: true, label: 'Yes' }, { value: false, label: 'No' }]} /></Form.Item>
          {took !== false && <Form.Item name="participation_method" label="Method"><Select allowClear options={[{ value: 'in_person', label: 'In person' }, { value: 'phone', label: 'Phone' }, { value: 'video', label: 'Video' }]} /></Form.Item>}
          <Form.Item name="participation_date" label="Date"><DateInput /></Form.Item>
          <Form.Item name="participants" label="Others present"><Input autoComplete="off" /></Form.Item>
        </Form>
      </Modal>
    </Card>
  );
}

// ----- The whole plan -----
export function CarePlanView({ planId, embedded, onOpenPlan }: { planId: string; embedded?: boolean; onOpenPlan: (id: string) => void }) {
  const query = usePlan(planId);
  const { meta } = useMeta(); const pen = useDocumentPen('care_plan', planId, Boolean(query.data?.can.edit), query.refetch, query.data?.plan.updated_at);
  return <Loadable query={query} rows={10}>{(view) => <DocumentPage pen={pen} me={meta.user.id} inside><PlanBody view={view} embedded={embedded} onOpenPlan={onOpenPlan} reload={() => void query.refetch()} /></DocumentPage>}</Loadable>;
}

function PlanBody({ view, embedded, onOpenPlan, reload }: { view: PlanView; embedded?: boolean; onOpenPlan: (id: string) => void; reload: () => void }) {
  const { plan } = view;
  const { can, picklist, meta } = useMeta();
  const { message, modal } = App.useApp();
  const refresh = useRefreshClinical();
  const ask = useAsk();
  const today = useToday();
  const [goalEdit, setGoalEdit] = useState<{ goal?: GoalRow; domain?: string } | null>(null);
  const [actionEdit, setActionEdit] = useState<{ action?: ActionRow; goalId?: string } | null>(null);
  const [teamEdit, setTeamEdit] = useState<{ person?: TeamRow } | null>(null);
  const [progressGoal, setProgressGoal] = useState<GoalRow | null>(null);
  const [signOpen, setSignOpen] = useState(false);
  const [compareOpen, setCompareOpen] = useState(false);
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [submitOpen, setSubmitOpen] = useState(false);
  const [reviewer, setReviewer] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { setReviewer(plan.reviewer_id ?? null); }, [plan.id, plan.reviewer_id]);

  const done = () => { reload(); refresh(); };
  const run: Run = async (work, text) => {
    setBusy(true);
    try { await work(); if (text) message.success(text); done(); return true; }
    catch (e) { if (!(e && typeof e === 'object' && 'errorFields' in e)) message.error(errorText(e)); return false; }
    finally { setBusy(false); }
  };

  const domains = picklist('care_domain')?.options ?? [];
  const order = new Map(domains.map((d, i) => [d.value, i]));
  const groups = [...new Set(view.goals.map((g) => g.domain))].sort((a, b) => (order.get(a) ?? 99) - (order.get(b) ?? 99));
  const participationMissing = plan.member_participated === null || plan.member_participated === undefined;
  const blockers = [...view.problems, ...(participationMissing ? ['Member participation is required.'] : [])];
  const openGoals = view.goals.filter((g) => !['met', 'discontinued'].includes(g.status));
  const average = view.goals.length ? Math.round(view.goals.reduce((sum, g) => sum + Number(g.progress_pct ?? 0), 0) / view.goals.length) : 0;
  const reviewSoon = plan.status === 'active' && view.review.due && !view.review.overdue && view.review.due <= new Date(Date.parse(today) + 30 * 86_400_000).toISOString().slice(0, 10);

  const submit = async () => { if (await run(() => cPost(`/care-plans/${plan.id}/submit`, { reviewerId: reviewer }), 'Submitted for approval')) setSubmitOpen(false); };
  const approve = async () => {
    const comment = await ask({ title: 'Approve care plan', label: 'Comment', okText: 'Approve', intro: <Typography.Paragraph>Approving locks this version. It is not the member’s signature.</Typography.Paragraph> });
    if (comment === null) return;
    setBusy(true);
    try { const result = await cPost<PlanView>(`/care-plans/${plan.id}/review`, { decision: 'approved', comment: comment || null }); message.success(`Care plan approved${result.tasksCreated ? ` · ${result.tasksCreated} ${result.tasksCreated === 1 ? 'task' : 'tasks'} created` : ''}`); done(); }
    catch (e) { message.error(errorText(e)); } finally { setBusy(false); }
  };
  const sendBack = async () => {
    const comment = await ask({ title: 'Return care plan', label: 'Comments', okText: 'Return', required: true });
    if (comment) void run(() => cPost(`/care-plans/${plan.id}/review`, { decision: 'returned', comment }), 'Returned');
  };
  const newVersion = async () => {
    const reason = await ask({ title: 'Create new version', label: 'Change reason', okText: 'Create version', required: true, rows: 3 });
    if (!reason) return;
    setBusy(true);
    try { const next = await cPost<PlanView>(`/care-plans/${plan.id}/new-version`, { reason }); message.success(`Version ${next.plan.version} created`); refresh(); onOpenPlan(next.plan.id); }
    catch (e) { message.error(errorText(e)); } finally { setBusy(false); }
  };
  const reviewed = async () => {
    const note = await ask({ title: 'Record review', label: 'Note', okText: 'Record review', rows: 3 });
    if (note !== null) void run(() => cPost(`/care-plans/${plan.id}/reviewed`, { note: note || null }), 'Review recorded');
  };
  const discard = () => modal.confirm({
    title: 'Delete draft?', content: 'The draft and its goals are removed.', okText: 'Delete draft', okButtonProps: { danger: true },
    onOk: async () => { try { await removeRow('care_plan', plan.id); message.success('Draft deleted'); refresh(); const other = view.versions.find((v) => v.id !== plan.id); onOpenPlan(other?.id ?? ''); } catch (e) { message.error(errorText(e)); } },
  });

  const waiting = Boolean(useDrafts({ type: 'care_plan', id: plan.id }).data?.drafts.length);
  const actions = (
    <>
      {view.can.edit && <Button icon={<BookOutlined />} onClick={() => setLibraryOpen(true)}>Add from library</Button>}
      {view.can.edit && <Link to={`/care-plans/start?episode=${plan.episode_id}&plan=${plan.id}`}><Button icon={<BookOutlined />}>Add from template</Button></Link>}
      {view.can.edit && <Button icon={<PlusOutlined />} onClick={() => setGoalEdit({})}>Add goal</Button>}
      {view.can.edit && <Button type="primary" icon={<SendOutlined />} onClick={() => setSubmitOpen(true)}>Submit for approval</Button>}
      {view.can.approve && <Button icon={<RollbackOutlined />} loading={busy} onClick={() => void sendBack()}>Return</Button>}
      {view.can.approve && <Button type="primary" icon={<CheckOutlined />} loading={busy} onClick={() => void approve()}>Approve</Button>}
      {plan.status === 'active' && can('care_plan.edit') && <Button onClick={() => void reviewed()}>Record review</Button>}
      {plan.status === 'active' && can('care_plan.create') && <Button type={waiting ? 'default' : 'primary'} loading={busy} onClick={() => void newVersion()}>Create new version</Button>}
      <Dropdown
        trigger={['click']}
        menu={{
          items: [
            { key: 'compare', icon: <DiffOutlined />, label: 'Compare versions', onClick: () => setCompareOpen(true) },
            { key: 'print', icon: <PrinterOutlined />, label: <Link to={`/care-plans/${plan.id}/print`}>Print member copy</Link> },
            ...(embedded ? [{ key: 'open', label: <Link to={`/care-plans/${plan.id}`}>Open full page</Link> }] : []),
            ...(view.can.edit && can('care_plan.delete') && ['draft', 'returned'].includes(plan.status) ? [{ type: 'divider' as const }, { key: 'delete', icon: <DeleteOutlined />, danger: true, label: 'Delete draft', onClick: discard }] : []),
          ],
        }}
      >
        <Button aria-label="More actions">More <DownOutlined /></Button>
      </Dropdown>
    </>
  );

  return (
    <div className="cl-stack clp-plan">
      {embedded ? (
        <div className="cl-row-between">
          <div className="cl-row"><Typography.Title level={4} className="ss-page-title">Care plan {plan.number}, v{plan.version}</Typography.Title><PickTag list="care_plan_status" value={plan.status} /></div>
          <div className="cl-head-actions">{actions}</div>
        </div>
      ) : (
        <PageHead
          kind="Care plan" back={`/o/member/${plan.member_id}`} title={`${plan.number}, v${plan.version}`} tags={<PickTag list="care_plan_status" value={plan.status} />}
          sub={<><MemberLink id={plan.member_id} name={plan._labels?.member_id} /> · Episode <Link to={`/o/episode/${plan.episode_id}`}>{plan._labels?.episode_id ?? 'open'}</Link> · Author: {meta.people.find((p) => p.id === plan.author_id)?.name ?? 'Unknown'}</>}
          extra={actions}
        />
      )}

      <StatusLine plan={plan} />
      {plan.status === 'active' && <CarePlanDraft planId={plan.id} onVersion={(id) => { refresh(); onOpenPlan(id); }} />}
      {plan.change_reason && <Alert type="info" showIcon title={`Change reason (v${plan.version})`} description={<span className="cl-pre">{plan.change_reason}</span>} action={view.versions.length > 1 ? <Button size="small" onClick={() => setCompareOpen(true)}>Compare versions</Button> : undefined} />}
      {view.review.overdue && <Alert type="error" showIcon title={`Plan review overdue (due ${formatDate(view.review.due)})`} action={can('care_plan.edit') ? <Button size="small" onClick={() => void reviewed()}>Record a review</Button> : undefined} />}
      {reviewSoon && <Alert type="warning" showIcon title={`Plan review due ${formatDate(view.review.due)}`} action={can('care_plan.edit') ? <Button size="small" onClick={() => void reviewed()}>Record review</Button> : undefined} />}
      {view.can.edit && blockers.length > 0 && (
        <Alert type="warning" showIcon title="Resolve before submitting for approval" description={<ul className="clp-problems">{blockers.map((p) => <li key={p}>{p}</li>)}</ul>} />
      )}

      <StatLine items={[
        { label: `${view.goals.length === 1 ? 'goal' : 'goals'} (${openGoals.length} open)`, value: view.goals.length },
        { label: 'average progress', value: `${average}%` },
        { label: 'goals past target date', value: openGoals.filter((g) => overdue(g.target_date, today)).length, tone: openGoals.some((g) => overdue(g.target_date, today)) ? 'bad' : undefined },
        { label: view.review.overdue ? 'next review (overdue)' : 'next review', value: view.review.due ? formatDate(view.review.due) : 'No date', tone: view.review.overdue ? 'bad' : undefined },
      ]} />

      <AboutCard view={view} run={run} />
      <Coverage view={view} run={run} onAddGoal={(domain) => setGoalEdit({ domain })} />

      <Card className="cl-card" title="Goals and interventions" extra={view.can.edit ? <div className="cl-row"><Button size="small" icon={<BookOutlined />} onClick={() => setLibraryOpen(true)}>Library</Button><Button size="small" type="primary" icon={<PlusOutlined />} onClick={() => setGoalEdit({})}>Add goal</Button></div> : null}>
        {!view.goals.length ? (
          <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No goals">
            {view.can.edit && <div className="cl-row clp-center"><Button type="primary" icon={<PlusOutlined />} onClick={() => setGoalEdit({})}>Add goal</Button><Button icon={<BookOutlined />} onClick={() => setLibraryOpen(true)}>Add from library</Button></div>}
          </Empty>
        ) : (
          <div className="cl-stack">
            {groups.map((domain) => (
              <section key={domain} className="clp-domain">
                <Typography.Title level={5} className="clp-domain-title">{domains.find((d) => d.value === domain)?.label ?? domain}</Typography.Title>
                {view.goals.filter((g) => g.domain === domain).map((goal) => (
                  <GoalCard key={goal.id} goal={goal} index={view.goals.indexOf(goal)} siblings={view.goals} view={view} run={run} onEdit={(g) => setGoalEdit({ goal: g })} onProgress={setProgressGoal} onAddAction={(goalId) => setActionEdit({ goalId })} onEditAction={(action) => setActionEdit({ action })} />
                ))}
              </section>
            ))}
          </div>
        )}
      </Card>

      <TeamCard view={view} run={run} onAdd={() => setTeamEdit({})} onEdit={(person) => setTeamEdit({ person })} />
      <ParticipationCard view={view} run={run} onSign={() => setSignOpen(true)} />

      <Card className="cl-card" title="Versions" extra={view.versions.length > 1 ? <Button size="small" icon={<DiffOutlined />} onClick={() => setCompareOpen(true)}>Compare</Button> : null}>
        <ul className="clp-versions">
          {view.versions.map((v) => (
            <li key={v.id} className={v.id === plan.id ? 'clp-version clp-version-current' : 'clp-version'}>
              <div className="cl-grow">
                <div className="cl-row">{v.id === plan.id ? <Typography.Text strong>Version {v.version} (current view)</Typography.Text> : <Button type="link" className="clp-link" onClick={() => onOpenPlan(v.id)}>Version {v.version}</Button>}<PickTag list="care_plan_status" value={v.status} /></div>
                <div className="clp-meta">{v.approved_at && <span>Approved {formatDate(v.approved_at)}</span>}{v.superseded_on && <span>Superseded {formatDate(v.superseded_on)}</span>}{v.change_reason && <span>Reason: {v.change_reason}</span>}</div>
              </div>
            </li>
          ))}
        </ul>
      </Card>

      <GoalDrawer ecm={view.ecm} open={Boolean(goalEdit)} onClose={() => setGoalEdit(null)} onSaved={done} plan={plan} goal={goalEdit?.goal} defaults={goalEdit?.domain ? { domain: goalEdit.domain, position: view.goals.length } : { position: view.goals.length }} />
      <ActionDrawer open={Boolean(actionEdit)} onClose={() => setActionEdit(null)} onSaved={done} plan={plan} goals={view.goals} team={view.team} action={actionEdit?.action} goalId={actionEdit?.goalId} progressOnly={!view.can.edit} />
      <TeamDrawer open={Boolean(teamEdit)} onClose={() => setTeamEdit(null)} onSaved={done} plan={plan} person={teamEdit?.person} />
      <ProgressModal goal={progressGoal} onClose={() => setProgressGoal(null)} onSaved={done} />
      <SignatureModal open={signOpen} onClose={() => setSignOpen(false)} onSaved={done} planId={plan.id} />
      <CompareDrawer open={compareOpen} onClose={() => setCompareOpen(false)} planId={plan.id} versions={view.versions} />
      <TemplateDrawer open={libraryOpen} onClose={() => setLibraryOpen(false)} onApplied={done} planId={plan.id} goals={view.goals} />
      <Modal open={submitOpen} onCancel={() => setSubmitOpen(false)} title="Submit for approval" okText="Submit" okButtonProps={{ disabled: blockers.length > 0, loading: busy }} onOk={() => void submit()} destroyOnHidden>
        {blockers.length > 0 ? (
          <Alert type="warning" showIcon title="Resolve before submitting" description={<ul className="clp-problems">{blockers.map((p) => <li key={p}>{p}</li>)}</ul>} />
        ) : (
          <div className="cl-stack-sm">
            <label htmlFor="clp-reviewer" className="cl-ask-label">Approver (optional)</label>
            <UserInput id="clp-reviewer" value={reviewer ?? undefined} onChange={(v) => setReviewer((v as string | null) ?? null)} />
            <Typography.Text type="secondary">If empty, the episode supervisor approves.</Typography.Text>
            {!plan.member_signed_at && !plan.member_declined_signature && <Alert type="info" showIcon title="Member signature is not recorded." />}
          </div>
        )}
      </Modal>
    </div>
  );
}
