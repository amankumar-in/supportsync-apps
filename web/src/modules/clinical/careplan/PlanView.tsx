// One care plan version: needs, goals, objectives, actions, care team, member participation and signature,
// approval, review cycle and versions. Used by the full page (/care-plans/:id) and inside the member chart.
import {
  ArrowDownOutlined, ArrowUpOutlined, BookOutlined, CheckCircleFilled, CheckOutlined, DeleteOutlined, DiffOutlined, DownOutlined, EditOutlined, ExclamationCircleFilled, LockOutlined,
  MinusCircleOutlined, PlusOutlined, PrinterOutlined, RiseOutlined, RollbackOutlined, SendOutlined,
} from '@ant-design/icons';
import { Alert, App, Button, Card, Collapse, Dropdown, Empty, Form, Input, InputNumber, Modal, Progress, Radio, Select, Tag, Tooltip, Typography } from 'antd';
import { useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { formatDate, formatDateTime, formatPhone } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { DateInput, UserInput } from '../../../platform/FieldInput';
import { cPost, errorText, useRefreshClinical, useToday } from '../api';
import { Blank, Facts, Loadable, MemberLink, PageHead, PickTag, useAsk, usePickLabel } from '../shared';
import { NewReferralDrawer } from '../referrals/NewReferral';
import { CompareDrawer, TemplateDrawer } from './Compare';
import { ActionDrawer, GoalDrawer, ProgressModal, SignatureModal, TeamDrawer } from './Editors';
import { OBJECTIVE_STATUS, overdue, removeRow, responsibleText, saveRow, usePlan, type ActionRow, type GoalRow, type PlanRow, type PlanView, type TeamRow } from './data';

type Run = (work: () => Promise<unknown>, done?: string) => Promise<boolean>;

function StatusLine({ plan }: { plan: PlanRow }) {
  const { personName } = useMeta();
  if (plan.status === 'returned') return <Alert type="warning" showIcon title="Returned for changes" description={<><div className="cl-pre">{plan.return_comment}</div><div className="cl-muted cl-small">Returned {formatDateTime(plan.returned_at)}. Make the changes, then send it for approval again.</div></>} />;
  if (plan.status === 'in_review') return <Alert type="info" showIcon icon={<LockOutlined />} title="Waiting for approval" description={`Sent ${formatDateTime(plan.submitted_at)} by ${personName(plan.submitted_by)}${plan.reviewer_id ? ` to ${personName(plan.reviewer_id)}` : ''}. The plan cannot be changed until it is approved or returned.`} />;
  if (plan.status === 'active') return <Alert type="success" showIcon icon={<LockOutlined />} title={`Approved by ${plan.approver_name ?? personName(plan.approved_by)}${plan.approver_credentials ? `, ${plan.approver_credentials}` : ''} on ${formatDateTime(plan.approved_at)}`} description={<>{plan.approval_comment && <div className="cl-pre">{plan.approval_comment}</div>}<div>This version is locked. You can still record progress on goals and actions. To change anything else, start a new version.</div><div className="cl-muted cl-small">An approval is not the member’s signature.</div></>} />;
  if (plan.status === 'superseded') return <Alert type="warning" showIcon icon={<LockOutlined />} title={`This version was replaced${plan.superseded_on ? ` on ${formatDate(plan.superseded_on)}` : ''}`} description="It is kept as it was approved and cannot be changed. Open the current version to work on the plan." />;
  if (plan.status === 'closed') return <Alert type="info" showIcon icon={<LockOutlined />} title="This plan is closed" />;
  return null;
}

// ----- About the member -----
function AboutCard({ view, run }: { view: PlanView; run: Run }) {
  const { plan } = view;
  const [editing, setEditing] = useState(false);
  const [form] = Form.useForm();
  const open = () => { form.setFieldsValue({ summary: plan.summary, member_words: plan.member_words, strengths: plan.strengths, barriers: plan.barriers, start_date: plan.start_date, review_cycle_months: plan.review_cycle_months }); setEditing(true); };
  const save = async () => { const values = await form.validateFields(); if (await run(() => saveRow('care_plan', plan.id, values), 'Saved')) setEditing(false); };
  const empty = !plan.summary && !plan.member_words && !plan.strengths && !plan.barriers;
  return (
    <Card className="cl-card" title="About the member" extra={view.can.edit && !editing ? <Button size="small" icon={<EditOutlined />} onClick={open}>Edit</Button> : null}>
      {editing ? (
        <Form form={form} layout="vertical" requiredMark="optional">
          <Form.Item name="member_words" label="In the member’s own words" extra="What the member says they want from this plan."><Input.TextArea autoSize={{ minRows: 2, maxRows: 8 }} autoComplete="off" /></Form.Item>
          <Form.Item name="summary" label="Summary"><Input.TextArea autoSize={{ minRows: 2, maxRows: 10 }} /></Form.Item>
          <div className="clp-form-grid">
            <Form.Item name="strengths" label="Strengths"><Input.TextArea autoSize={{ minRows: 2, maxRows: 8 }} /></Form.Item>
            <Form.Item name="barriers" label="Barriers"><Input.TextArea autoSize={{ minRows: 2, maxRows: 8 }} /></Form.Item>
            <Form.Item name="start_date" label="Plan start"><DateInput /></Form.Item>
            <Form.Item name="review_cycle_months" label="Review every (months)" rules={[{ type: 'number', min: 1, max: 36, message: 'Enter 1 to 36 months.' }]}><InputNumber min={1} max={36} className="ss-full" /></Form.Item>
          </div>
          <div className="cl-row"><Button type="primary" onClick={() => void save()}>Save</Button><Button onClick={() => setEditing(false)}>Cancel</Button></div>
        </Form>
      ) : (
        <div className="cl-stack">
          {plan.member_words && <blockquote className="clp-quote">“{plan.member_words}”</blockquote>}
          {empty && <Typography.Text type="secondary">Nothing written yet.{view.can.edit ? ' Add the member’s own words, strengths and barriers.' : ''}</Typography.Text>}
          {plan.summary && <div><div className="clp-cap">Summary</div><div className="cl-pre">{plan.summary}</div></div>}
          {(plan.strengths || plan.barriers) && (
            <div className="clp-two">
              <div><div className="clp-cap">Strengths</div><div className="cl-pre">{plan.strengths || <span className="ss-empty">None recorded</span>}</div></div>
              <div><div className="clp-cap">Barriers</div><div className="cl-pre">{plan.barriers || <span className="ss-empty">None recorded</span>}</div></div>
            </div>
          )}
          <Facts columns={4} items={[{ label: 'Plan start', value: formatDate(plan.start_date) }, { label: 'Review every', value: plan.review_cycle_months ? `${plan.review_cycle_months} months` : '' }, { label: 'Next review due', value: formatDate(plan.review_due) }, { label: 'Last reviewed', value: formatDate(plan.last_reviewed_on) }]} />
        </div>
      )}
    </Card>
  );
}

// ----- Coverage of the state's care plan areas -----
function Coverage({ view, run, onAddGoal }: { view: PlanView; run: Run; onAddGoal: (domain: string) => void }) {
  const { plan } = view;
  const setNoNeed = (key: string, on: boolean) => {
    const domains = { ...(plan.domains ?? {}) };
    if (on) domains[key] = 'no_need'; else delete domains[key];
    void run(() => saveRow('care_plan', plan.id, { domains }));
  };
  const missing = view.domainCoverage.filter((d) => d.state === 'missing').length;
  return (
    <Card className="cl-card" title="Areas of need" extra={<Typography.Text type={missing ? 'warning' : 'success'}>{missing ? `${missing} still to cover` : 'Every area is covered'}</Typography.Text>}>
      <Typography.Paragraph type="secondary">Each area needs a goal, or a record that no need was identified.</Typography.Paragraph>
      <ul className="clp-coverage">
        {view.domainCoverage.map((d) => (
          <li key={d.key} className={`clp-cover clp-cover-${d.state}`}>
            <span className="clp-cover-icon" aria-hidden>{d.state === 'goal' ? <CheckCircleFilled /> : d.state === 'no_need' ? <MinusCircleOutlined /> : <ExclamationCircleFilled />}</span>
            <span className="clp-cover-text"><span className="clp-cover-label">{d.label}</span><span className="clp-cover-state">{d.state === 'goal' ? 'Has a goal' : d.state === 'no_need' ? 'No need identified' : 'Not covered yet'}</span></span>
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
          {action.task_id && <Link to={`/o/task/${action.task_id}`}>Open the task</Link>}
        </div>
        {action.notes && <div className="cl-muted cl-small cl-pre">{action.notes}</div>}
      </div>
      <div className="clp-action-side">
        <PickTag list="intervention_status" value={action.status} />
        {!action.task_id && open && action.responsible_type === 'staff' && can('task.create') && <Button size="small" onClick={() => void run(() => cPost(`/interventions/${action.id}/task`), 'Task created')}>Create task</Button>}
        {(view.can.edit || progressable) && <Tooltip title={view.can.edit ? 'Change this action' : 'Update status'}><Button size="small" type="text" icon={<EditOutlined />} aria-label="Change this action" onClick={() => onEdit(action)} /></Tooltip>}
        {view.can.edit && <Tooltip title="Remove this action"><Button size="small" type="text" danger icon={<DeleteOutlined />} aria-label="Remove this action" onClick={() => modal.confirm({ title: 'Remove this action?', content: action.description, okText: 'Remove', okButtonProps: { danger: true }, onOk: () => run(() => removeRow('care_plan_intervention', action.id), 'Action removed') })} /></Tooltip>}
      </div>
    </li>
  );
}

function GoalCard({ goal, index, siblings, view, run, onEdit, onProgress, onAddAction, onEditAction }: { goal: GoalRow; index: number; siblings: GoalRow[]; view: PlanView; run: Run; onEdit: (goal: GoalRow) => void; onProgress: (goal: GoalRow) => void; onAddAction: (goalId: string) => void; onEditAction: (action: ActionRow) => void }) {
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
  if (details.some(([, v]) => v)) more.push({ key: 'details', label: 'More about this goal', children: <Facts columns={2} items={details.filter(([, v]) => v).map(([l, v]) => ({ label: l, value: <span className="cl-pre">{v}</span> }))} /> });
  if (log.length) {
    more.push({
      key: 'log', label: `Progress history (${log.length})`,
      children: <ul className="clp-log">{log.map((entry, i) => <li key={`${entry.at}-${i}`}><div className="clp-meta"><strong>{formatDateTime(entry.at)}</strong><span>{entry.by_name}</span>{entry.progress_pct !== null && entry.progress_pct !== undefined && <span>{entry.progress_pct}%</span>}{entry.status && <span>{label('goal_status', entry.status)}</span>}{entry.note_id && <Link to={`/notes/${entry.note_id}`}>From a note</Link>}</div>{entry.progress_note && <div className="cl-pre">{entry.progress_note}</div>}</li>)}</ul>,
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
            {goal.target_date && <span className={late ? 'clp-late' : undefined}>Target {formatDate(goal.target_date)}{late ? ' (past due)' : ''}</span>}
            {goal.met_on && <span>Met {formatDate(goal.met_on)}</span>}
          </div>
        </div>
        <div className="clp-goal-actions">
          {canProgress && <Button size="small" icon={<RiseOutlined />} onClick={() => onProgress(goal)}>Record progress</Button>}
          {can('referral_out.create') && !['met', 'discontinued'].includes(String(goal.status)) && <Button size="small" icon={<SendOutlined />} onClick={() => setReferring(true)}>Refer out</Button>}
          {view.can.edit && (
            <>
              <Tooltip title="Move up"><Button size="small" type="text" icon={<ArrowUpOutlined />} aria-label="Move this goal up" disabled={index === 0} onClick={() => move(-1)} /></Tooltip>
              <Tooltip title="Move down"><Button size="small" type="text" icon={<ArrowDownOutlined />} aria-label="Move this goal down" disabled={index === siblings.length - 1} onClick={() => move(1)} /></Tooltip>
              <Tooltip title="Change this goal"><Button size="small" type="text" icon={<EditOutlined />} aria-label="Change this goal" onClick={() => onEdit(goal)} /></Tooltip>
              <Tooltip title="Remove this goal"><Button size="small" type="text" danger icon={<DeleteOutlined />} aria-label="Remove this goal" onClick={() => modal.confirm({ title: 'Remove this goal and its actions?', content: goal.goal, okText: 'Remove', okButtonProps: { danger: true }, onOk: () => run(async () => { for (const a of goal.interventions) await removeRow('care_plan_intervention', a.id); await removeRow('care_plan_goal', goal.id); }, 'Goal removed') })} /></Tooltip>
            </>
          )}
        </div>
      </header>
      <Progress percent={Math.round(Number(goal.progress_pct ?? 0))} size="small" status={goal.status === 'met' ? 'success' : goal.status === 'discontinued' ? 'exception' : 'normal'} aria-label={`Progress ${Math.round(Number(goal.progress_pct ?? 0))} percent`} />
      {goal.member_words && <blockquote className="clp-quote">“{goal.member_words}”</blockquote>}
      {goal.problem && <div><span className="clp-cap">Need or problem</span><div className="cl-pre">{goal.problem}</div></div>}
      {(goal.core_services ?? []).length > 0 && <div className="clp-meta"><span className="clp-cap">ECM core services</span>{(goal.core_services ?? []).map((s) => <Tag key={s} variant="filled">{label('ecm_core_service', s)}</Tag>)}</div>}
      {goal.diagnosis_id && <div className="clp-meta"><span className="clp-cap">Related problem</span><span>{goal._labels?.diagnosis_id ?? 'On the problem list'}</span></div>}

      {objectives.length > 0 && (
        <section>
          <div className="clp-sub">Objectives</div>
          <ol className="clp-objectives">
            {objectives.map((o, i) => (
              <li key={i}>
                <div className="cl-grow">
                  <div className="cl-pre">{o.text}</div>
                  <div className="clp-meta">{o.baseline && <span>Now: {o.baseline}</span>}{o.target && <span>Target: {o.target}</span>}{o.measure && <span>Measured by: {o.measure}</span>}{o.target_date && <span>By {formatDate(o.target_date)}</span>}</div>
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
        <div className="clp-sub">Actions</div>
        {goal.interventions.length ? <ul className="clp-actions">{goal.interventions.map((a) => <ActionLine key={a.id} action={a} view={view} run={run} onEdit={onEditAction} />)}</ul> : <Typography.Text type={openGoal && view.can.edit ? 'warning' : 'secondary'}>No actions yet.{openGoal ? ' Every open goal needs at least one.' : ''}</Typography.Text>}
        {view.can.edit && <div className="clp-add"><Button size="small" icon={<PlusOutlined />} onClick={() => onAddAction(goal.id)}>Add an action</Button></div>}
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
        <div className="cl-row"><Typography.Text strong>{t.name}</Typography.Text><Tag variant="filled">{t.role}</Tag>{t.is_primary && <Tag color="blue" variant="outlined">Main contact</Tag>}</div>
        <div className="clp-meta">
          {(t.organization_name || t._labels?.organization_id) && <span>{t.organization_name || t._labels?.organization_id}</span>}
          {t.phone && <a href={`tel:${t.phone}`}>{formatPhone(t.phone)}</a>}
          {t.fax && <span>Fax {formatPhone(t.fax)}</span>}
          {t.email && <a href={`mailto:${t.email}`}>{t.email}</a>}
        </div>
        <div className="clp-meta">
          <span className="clp-cap">Sharing</span><PickTag list="sharing_basis" value={t.sharing_basis} />
          {t.consent_status && <span>Consent: <PickTag list="consent_status" value={t.consent_status} />{t.consent_expires_on ? ` ends ${formatDate(t.consent_expires_on)}` : ''}</span>}
        </div>
        {t.sharing_note && <div className="cl-small cl-pre">May be shared: {t.sharing_note}</div>}
      </div>
      {canEdit && (
        <div className="clp-action-side">
          <Tooltip title="Change"><Button size="small" type="text" icon={<EditOutlined />} aria-label={`Change ${t.name}`} onClick={() => onEdit(t)} /></Tooltip>
          <Tooltip title="Take off the care team"><Button size="small" type="text" danger icon={<DeleteOutlined />} aria-label={`Take ${t.name} off the care team`} onClick={() => modal.confirm({ title: `Take ${t.name} off the care team?`, content: 'They stay in the history. Nothing more is shared with them.', okText: 'Take off', okButtonProps: { danger: true }, onOk: () => run(() => saveRow('care_team_member', t.id, { active: false, end_date: new Date().toISOString().slice(0, 10) }), 'Taken off the care team') })} /></Tooltip>
        </div>
      )}
    </li>
  );
  return (
    <Card className="cl-card" title="Care team" extra={can('care_team_member.create') ? <Button size="small" icon={<PlusOutlined />} onClick={onAdd}>Add</Button> : null}>
      {!view.team.length ? <Blank>Nobody is on the care team yet.</Blank> : (
        <div className="cl-stack">
          {group('internal').length > 0 && <div><div className="clp-sub">Our staff</div><ul className="clp-people">{group('internal').map(person)}</ul></div>}
          {group('outside').length > 0 && <div><div className="clp-sub">Outside providers and supporters</div><ul className="clp-people">{group('outside').map(person)}</ul></div>}
        </div>
      )}
      <Typography.Paragraph type="secondary" className="clp-foot-note">The care team belongs to the member, so a change here shows on every version of the plan. Outside contacts cannot sign in or open the chart.</Typography.Paragraph>
    </Card>
  );
}

// ----- Member participation and signature -----
const SHARED_WAYS = ['Reviewed together in person', 'Reviewed together by phone', 'Reviewed together by video', 'Printed copy given', 'Printed copy mailed'];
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
            <div className="clp-sub">Taking part in the plan</div>
            {plan.member_participated === null || plan.member_participated === undefined
              ? <Typography.Text type="warning">Not recorded yet. This is needed before the plan is sent for approval.</Typography.Text>
              : <div>{plan.member_participated ? `The member took part${plan.participation_method && plan.participation_method !== 'not_present' ? ` (${label('participation_method', plan.participation_method).toLowerCase()})` : ''}${plan.participation_date ? ` on ${formatDate(plan.participation_date)}` : ''}.` : 'The member did not take part.'}{plan.participants ? ` Also present: ${plan.participants}.` : ''}</div>}
          </div>
          {view.can.edit && <Button size="small" icon={<EditOutlined />} onClick={edit}>{plan.member_participated === null || plan.member_participated === undefined ? 'Record' : 'Change'}</Button>}
        </div>
        <div className="cl-row-between">
          <div>
            <div className="clp-sub">Signature</div>
            {plan.member_signed_at
              ? <div><CheckOutlined /> Signed by {plan.member_signer_name}{plan.member_signer_relationship ? ` (${label('relationship', plan.member_signer_relationship).toLowerCase()})` : ''}, {label('consent_method', plan.member_signature_method).toLowerCase()}, recorded {formatDateTime(plan.member_signed_at)}.</div>
              : plan.member_declined_signature ? <div>The member chose not to sign.</div> : <Typography.Text type="secondary">No signature recorded.</Typography.Text>}
            {plan.member_signature_note && <div className="cl-muted cl-small cl-pre">{plan.member_signature_note}</div>}
          </div>
          {maySign && <Button size="small" onClick={onSign}>{plan.member_declined_signature ? 'Record a signature' : 'Record signature or decline'}</Button>}
        </div>
        <div className="cl-row-between">
          <div>
            <div className="clp-sub">Summary shared with the member</div>
            {plan.summary_shared_at ? <div>{plan.summary_shared_how}, recorded {formatDateTime(plan.summary_shared_at)}.</div> : <Typography.Text type="secondary">Not recorded yet.</Typography.Text>}
          </div>
          <div className="cl-row">
            <Link to={`/care-plans/${plan.id}/print`}><Button size="small" icon={<PrinterOutlined />}>Member’s copy</Button></Link>
            {current && can('care_plan.edit') && (
              <Dropdown trigger={['click']} menu={{ items: SHARED_WAYS.map((how) => ({ key: how, label: how, onClick: () => void run(() => cPost(`/care-plans/${plan.id}/summary-shared`, { how }), 'Recorded') })) }}>
                <Button size="small">Record how it was shared <DownOutlined /></Button>
              </Dropdown>
            )}
          </div>
        </div>
      </div>
      <Modal open={open} onCancel={() => setOpen(false)} title="Member participation" okText="Save" onOk={() => void save()} destroyOnHidden>
        <Form form={form} layout="vertical" requiredMark="optional">
          <Form.Item name="member_participated" label="Did the member take part in making this plan?" rules={[{ required: true, message: 'Choose Yes or No.' }]}><Radio.Group options={[{ value: true, label: 'Yes' }, { value: false, label: 'No' }]} /></Form.Item>
          {took !== false && <Form.Item name="participation_method" label="How"><Select allowClear options={[{ value: 'in_person', label: 'In person' }, { value: 'phone', label: 'Phone' }, { value: 'video', label: 'Video' }]} /></Form.Item>}
          <Form.Item name="participation_date" label="Date"><DateInput /></Form.Item>
          <Form.Item name="participants" label="Who else took part"><Input autoComplete="off" placeholder="For example: daughter, housing navigator" /></Form.Item>
        </Form>
      </Modal>
    </Card>
  );
}

// ----- The whole plan -----
export function CarePlanView({ planId, embedded, onOpenPlan }: { planId: string; embedded?: boolean; onOpenPlan: (id: string) => void }) {
  const query = usePlan(planId);
  return <Loadable query={query} rows={10}>{(view) => <PlanBody view={view} embedded={embedded} onOpenPlan={onOpenPlan} reload={() => void query.refetch()} />}</Loadable>;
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
  const blockers = [...view.problems, ...(participationMissing ? ['Record whether the member took part in making this plan.'] : [])];
  const openGoals = view.goals.filter((g) => !['met', 'discontinued'].includes(g.status));
  const average = view.goals.length ? Math.round(view.goals.reduce((sum, g) => sum + Number(g.progress_pct ?? 0), 0) / view.goals.length) : 0;
  const reviewSoon = plan.status === 'active' && view.review.due && !view.review.overdue && view.review.due <= new Date(Date.parse(today) + 30 * 86_400_000).toISOString().slice(0, 10);

  const submit = async () => { if (await run(() => cPost(`/care-plans/${plan.id}/submit`, { reviewerId: reviewer }), 'Sent for approval')) setSubmitOpen(false); };
  const approve = async () => {
    const comment = await ask({ title: 'Approve this care plan', label: 'Comment', okText: 'Approve', intro: <Typography.Paragraph>Approving locks this version, sets the next review date and turns dated staff actions into tasks. Your approval is not the member’s signature.</Typography.Paragraph> });
    if (comment === null) return;
    setBusy(true);
    try { const result = await cPost<PlanView>(`/care-plans/${plan.id}/review`, { decision: 'approved', comment: comment || null }); message.success(`Care plan approved${result.tasksCreated ? `. ${result.tasksCreated} ${result.tasksCreated === 1 ? 'task' : 'tasks'} created from its actions.` : ''}`); done(); }
    catch (e) { message.error(errorText(e)); } finally { setBusy(false); }
  };
  const sendBack = async () => {
    const comment = await ask({ title: 'Return for changes', label: 'What needs to change?', okText: 'Return to the author', required: true });
    if (comment) void run(() => cPost(`/care-plans/${plan.id}/review`, { decision: 'returned', comment }), 'Returned to the author');
  };
  const newVersion = async () => {
    const reason = await ask({ title: 'Start a new version', label: 'Why is the plan changing?', okText: 'Start new version', required: true, rows: 3, intro: <Typography.Paragraph>The approved version stays as it is until the new one is approved. Goals and actions are carried over so you can change them.</Typography.Paragraph> });
    if (!reason) return;
    setBusy(true);
    try { const next = await cPost<PlanView>(`/care-plans/${plan.id}/new-version`, { reason }); message.success(`Version ${next.plan.version} started`); refresh(); onOpenPlan(next.plan.id); }
    catch (e) { message.error(errorText(e)); } finally { setBusy(false); }
  };
  const reviewed = async () => {
    const note = await ask({ title: 'Record a plan review', label: 'Note', okText: 'Record review', rows: 3, intro: <Typography.Paragraph>Use this when you looked at the plan with the member and it still fits. The next review date moves forward. If goals need to change, start a new version instead.</Typography.Paragraph> });
    if (note !== null) void run(() => cPost(`/care-plans/${plan.id}/reviewed`, { note: note || null }), 'Review recorded');
  };
  const discard = () => modal.confirm({
    title: 'Delete this draft?', content: 'The draft and its goals are removed. Approved versions are not affected.', okText: 'Delete draft', okButtonProps: { danger: true },
    onOk: async () => { try { await removeRow('care_plan', plan.id); message.success('Draft deleted'); refresh(); const other = view.versions.find((v) => v.id !== plan.id); onOpenPlan(other?.id ?? ''); } catch (e) { message.error(errorText(e)); } },
  });

  const actions = (
    <>
      {view.can.edit && <Button icon={<BookOutlined />} onClick={() => setLibraryOpen(true)}>Add from library</Button>}
      {view.can.edit && <Button icon={<PlusOutlined />} onClick={() => setGoalEdit({})}>Add a goal</Button>}
      {view.can.edit && <Button type="primary" icon={<SendOutlined />} onClick={() => setSubmitOpen(true)}>Send for approval</Button>}
      {view.can.approve && <Button icon={<RollbackOutlined />} loading={busy} onClick={() => void sendBack()}>Return for changes</Button>}
      {view.can.approve && <Button type="primary" icon={<CheckOutlined />} loading={busy} onClick={() => void approve()}>Approve</Button>}
      {plan.status === 'active' && can('care_plan.edit') && <Button onClick={() => void reviewed()}>Record a review</Button>}
      {plan.status === 'active' && can('care_plan.create') && <Button type="primary" loading={busy} onClick={() => void newVersion()}>Start a new version</Button>}
      <Dropdown
        trigger={['click']}
        menu={{
          items: [
            { key: 'compare', icon: <DiffOutlined />, label: 'Compare versions', onClick: () => setCompareOpen(true) },
            { key: 'print', icon: <PrinterOutlined />, label: <Link to={`/care-plans/${plan.id}/print`}>Print the member’s copy</Link> },
            ...(embedded ? [{ key: 'open', label: <Link to={`/care-plans/${plan.id}`}>Open on its own page</Link> }] : []),
            ...(view.can.edit && can('care_plan.delete') && ['draft', 'returned'].includes(plan.status) ? [{ type: 'divider' as const }, { key: 'delete', icon: <DeleteOutlined />, danger: true, label: 'Delete this draft', onClick: discard }] : []),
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
          <div className="cl-row"><Typography.Title level={4} className="ss-page-title">Care plan {plan.number}, version {plan.version}</Typography.Title><PickTag list="care_plan_status" value={plan.status} /></div>
          <div className="cl-head-actions">{actions}</div>
        </div>
      ) : (
        <PageHead
          kind="Care plan" back={`/o/member/${plan.member_id}`} title={`${plan.number}, version ${plan.version}`} tags={<PickTag list="care_plan_status" value={plan.status} />}
          sub={<><MemberLink id={plan.member_id} name={plan._labels?.member_id} /> · Episode <Link to={`/o/episode/${plan.episode_id}`}>{plan._labels?.episode_id ?? 'open'}</Link> · Written by {meta.people.find((p) => p.id === plan.author_id)?.name ?? 'unknown'}</>}
          extra={actions}
        />
      )}

      <StatusLine plan={plan} />
      {plan.change_reason && <Alert type="info" showIcon title={`Why version ${plan.version} was started`} description={<span className="cl-pre">{plan.change_reason}</span>} action={view.versions.length > 1 ? <Button size="small" onClick={() => setCompareOpen(true)}>See what changed</Button> : undefined} />}
      {view.review.overdue && <Alert type="error" showIcon title={`The plan review was due ${formatDate(view.review.due)}`} description="Look at the plan with the member. If it still fits, record a review. If goals need to change, start a new version." action={can('care_plan.edit') ? <Button size="small" onClick={() => void reviewed()}>Record a review</Button> : undefined} />}
      {reviewSoon && <Alert type="warning" showIcon title={`Plan review due ${formatDate(view.review.due)}`} action={can('care_plan.edit') ? <Button size="small" onClick={() => void reviewed()}>Record a review</Button> : undefined} />}
      {view.can.edit && blockers.length > 0 && (
        <Alert type="warning" showIcon title="Before this plan can be sent for approval" description={<ul className="clp-problems">{blockers.map((p) => <li key={p}>{p}</li>)}</ul>} />
      )}

      <div className="cl-tiles clp-tiles">
        <div className="cl-tile"><span className="cl-tile-value ss-num">{view.goals.length}</span><span className="cl-tile-label">{view.goals.length === 1 ? 'Goal' : 'Goals'}</span><span className="cl-tile-hint">{openGoals.length} open</span></div>
        <div className="cl-tile"><span className="cl-tile-value ss-num">{average}%</span><span className="cl-tile-label">Average progress</span><Progress percent={average} size="small" showInfo={false} aria-label={`Average progress ${average} percent`} /></div>
        <div className={`cl-tile${openGoals.some((g) => overdue(g.target_date, today)) ? ' cl-tile-bad' : ''}`}><span className="cl-tile-value ss-num">{openGoals.filter((g) => overdue(g.target_date, today)).length}</span><span className="cl-tile-label">Goals past target date</span></div>
        <div className={`cl-tile${view.review.overdue ? ' cl-tile-bad' : ''}`}><span className="cl-tile-value clp-tile-date">{view.review.due ? formatDate(view.review.due) : '—'}</span><span className="cl-tile-label">Next review</span><span className="cl-tile-hint">{plan.status === 'active' ? (view.review.overdue ? 'Overdue' : '') : 'Set when the plan is approved'}</span></div>
      </div>

      <AboutCard view={view} run={run} />
      <Coverage view={view} run={run} onAddGoal={(domain) => setGoalEdit({ domain })} />

      <Card className="cl-card" title="Goals and actions" extra={view.can.edit ? <div className="cl-row"><Button size="small" icon={<BookOutlined />} onClick={() => setLibraryOpen(true)}>Library</Button><Button size="small" type="primary" icon={<PlusOutlined />} onClick={() => setGoalEdit({})}>Add a goal</Button></div> : null}>
        {!view.goals.length ? (
          <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={view.can.edit ? 'No goals yet. Write one with the member, or start from the library.' : 'This plan has no goals.'}>
            {view.can.edit && <div className="cl-row clp-center"><Button type="primary" icon={<PlusOutlined />} onClick={() => setGoalEdit({})}>Add a goal</Button><Button icon={<BookOutlined />} onClick={() => setLibraryOpen(true)}>Add from library</Button></div>}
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
                <div className="cl-row">{v.id === plan.id ? <Typography.Text strong>Version {v.version} (showing)</Typography.Text> : <Button type="link" className="clp-link" onClick={() => onOpenPlan(v.id)}>Version {v.version}</Button>}<PickTag list="care_plan_status" value={v.status} /></div>
                <div className="clp-meta">{v.approved_at && <span>Approved {formatDate(v.approved_at)}</span>}{v.superseded_on && <span>Replaced {formatDate(v.superseded_on)}</span>}{v.change_reason && <span>Reason: {v.change_reason}</span>}</div>
              </div>
            </li>
          ))}
        </ul>
      </Card>

      <GoalDrawer open={Boolean(goalEdit)} onClose={() => setGoalEdit(null)} onSaved={done} plan={plan} goal={goalEdit?.goal} defaults={goalEdit?.domain ? { domain: goalEdit.domain, position: view.goals.length } : { position: view.goals.length }} />
      <ActionDrawer open={Boolean(actionEdit)} onClose={() => setActionEdit(null)} onSaved={done} plan={plan} goals={view.goals} team={view.team} action={actionEdit?.action} goalId={actionEdit?.goalId} progressOnly={!view.can.edit} />
      <TeamDrawer open={Boolean(teamEdit)} onClose={() => setTeamEdit(null)} onSaved={done} plan={plan} person={teamEdit?.person} />
      <ProgressModal goal={progressGoal} onClose={() => setProgressGoal(null)} onSaved={done} />
      <SignatureModal open={signOpen} onClose={() => setSignOpen(false)} onSaved={done} planId={plan.id} />
      <CompareDrawer open={compareOpen} onClose={() => setCompareOpen(false)} planId={plan.id} versions={view.versions} />
      <TemplateDrawer open={libraryOpen} onClose={() => setLibraryOpen(false)} onApplied={done} planId={plan.id} goals={view.goals} />
      <Modal open={submitOpen} onCancel={() => setSubmitOpen(false)} title="Send for approval" okText="Send for approval" okButtonProps={{ disabled: blockers.length > 0, loading: busy }} onOk={() => void submit()} destroyOnHidden>
        {blockers.length > 0 ? (
          <Alert type="warning" showIcon title="Finish these first" description={<ul className="clp-problems">{blockers.map((p) => <li key={p}>{p}</li>)}</ul>} />
        ) : (
          <div className="cl-stack-sm">
            <Typography.Paragraph>The plan is locked while it waits. The approver can approve it or return it with comments. Nobody approves their own plan.</Typography.Paragraph>
            <label htmlFor="clp-reviewer" className="cl-ask-label">Approver (optional)</label>
            <UserInput id="clp-reviewer" value={reviewer ?? undefined} onChange={(v) => setReviewer((v as string | null) ?? null)} />
            <Typography.Text type="secondary">Leave empty to send it to the supervisor on the episode.</Typography.Text>
            {!plan.member_signed_at && !plan.member_declined_signature && <Alert type="info" showIcon title="The member’s signature is not recorded yet. You can still send the plan and record the signature later." />}
          </div>
        )}
      </Modal>
    </div>
  );
}
