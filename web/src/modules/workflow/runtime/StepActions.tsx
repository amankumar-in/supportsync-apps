// What a person can do to a step: start, complete (with an answer, evidence and a note), skip, reopen, hand over, change the working date.
import { CheckOutlined, DownOutlined, PlayCircleOutlined } from '@ant-design/icons';
import { Alert, App, Button, Checkbox, Dropdown, Form, Input, Modal, Radio, Space, Typography } from 'antd';
import { useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router';
import { api } from '../../../lib/api';
import { useMeta } from '../../../lib/meta';
import { DateInput, UserInput } from '../../../platform/FieldInput';
import type { StepView, Timeline } from '../types';
import { useWorkflowRefresh } from './common';

export type ActionStep = Pick<StepView, 'id' | 'title' | 'kind' | 'status' | 'outcomes' | 'evidence' | 'allowManual' | 'open' | 'completionMode' | 'owner' | 'dueDate' | 'deadline' | 'waitingFor' | 'taskId' | 'humanSignature'>;
type Kind = 'complete' | 'skip' | 'reopen' | 'reassign' | 'due';
interface Open { kind: Kind; step: ActionStep; outcome?: string }

const canTick = (step: ActionStep) => step.completionMode === 'manual' || step.allowManual;
const isOpen = (step: ActionStep) => ['available', 'in_progress', 'blocked'].includes(step.status);

const TITLES: Record<Kind, (step: ActionStep) => string> = {
  complete: (s) => (s.kind === 'decision' ? s.title : `Complete: ${s.title}`), skip: (s) => `Skip: ${s.title}`, reopen: (s) => `Reopen: ${s.title}`, reassign: (s) => `Give to someone else: ${s.title}`, due: (s) => `Change the due date: ${s.title}`,
};
const DONE: Record<Kind, string> = { complete: 'Step completed', skip: 'Step skipped', reopen: 'Step reopened', reassign: 'Step handed over', due: 'Due date changed' };

function ActionModal({ open, canOverride, onClose }: { open: Open; canOverride: boolean; onClose: () => void }) {
  const { message } = App.useApp();
  const refresh = useWorkflowRefresh();
  const [form] = Form.useForm();
  const [busy, setBusy] = useState(false);
  const { kind, step } = open;
  const needsOverride = kind === 'complete' && !canTick(step);
  const confirmedDeadline = step.deadline && step.deadline.display === 'due' && step.deadline.clock;

  const submit = async () => {
    let v: Record<string, unknown>;
    try { v = await form.validateFields(); } catch { return; }
    const text = (key: string) => (typeof v[key] === 'string' && (v[key] as string).trim() ? (v[key] as string).trim() : undefined);
    let path = kind as string;
    let body: Record<string, unknown> = {};
    if (kind === 'complete') {
      const evidence = Object.fromEntries(step.evidence.map((e) => [e.key, v[`ev_${e.key}`], e.type] as const).filter(([, value, type]) => value !== undefined && value !== null && value !== '' && (type === 'yes_no' || value !== false)).map(([k, value]) => [k, value]));
      body = { outcome: v.outcome || undefined, evidence: Object.keys(evidence).length ? evidence : undefined, note: text('note'), ...(needsOverride ? { override: true, reason: text('reason') } : {}) };
    } else if (kind === 'skip') body = { reason: text('reason'), outcome: v.outcome || undefined };
    else if (kind === 'reopen') body = { reason: text('reason') };
    else if (kind === 'reassign') body = { userId: v.userId, reason: text('reason') };
    else { path = 'due-date'; body = { dueDate: v.dueDate ?? null, reason: text('reason') }; }
    setBusy(true);
    try {
      await api<Timeline>(`/api/workflow/steps/${step.id}/${path}`, { json: body });
      message.success(DONE[kind]);
      refresh();
      onClose();
    } catch (error) {
      message.error(error instanceof Error ? error.message : 'Could not save. Please try again.');
    } finally { setBusy(false); }
  };

  const reason = (label: string, required: boolean, placeholder?: string) => (
    <Form.Item name="reason" label={label} rules={required ? [{ required: true, whitespace: true, min: 3, message: 'Type a reason (at least a few words).' }] : undefined}>
      <Input.TextArea autoSize={{ minRows: 2, maxRows: 6 }} maxLength={500} placeholder={placeholder} />
    </Form.Item>
  );

  return (
    <Modal
      open title={TITLES[kind](step)} onCancel={onClose} onOk={() => void submit()} confirmLoading={busy} destroyOnHidden
      okText={kind === 'complete' ? (step.kind === 'decision' ? 'Save answer' : 'Complete step') : kind === 'skip' ? 'Skip step' : kind === 'reopen' ? 'Reopen step' : kind === 'reassign' ? 'Hand over' : 'Change date'}
      okButtonProps={kind === 'skip' ? { danger: true } : undefined}
    >
      <Form form={form} layout="vertical" requiredMark="optional" initialValues={{ outcome: open.outcome, userId: step.owner?.id, dueDate: step.dueDate ?? undefined }}>
        {kind === 'complete' && (
          <>
            {needsOverride && <Alert type="warning" showIcon className="ss-gap-bottom" title="This step normally completes by itself" description={`${step.waitingFor ? `It is waiting for: ${step.waitingFor}. ` : ''}Completing it by hand is a supervisor override and is recorded with your reason.`} />}
            {step.humanSignature && <Alert type="info" showIcon className="ss-gap-bottom" title="A person signs this" description="Completing the step records that the signature was collected. SupportSync never signs for anyone." />}
            {step.outcomes.length > 0 && (
              <Form.Item name="outcome" label={step.kind === 'decision' ? 'Your answer' : 'Outcome'} rules={[{ required: step.kind === 'decision', message: 'Choose an answer.' }]}>
                <Radio.Group className="wf-outcomes" options={step.outcomes.map((o) => ({ value: o, label: o }))} />
              </Form.Item>
            )}
            {step.evidence.map((e) => (
              e.type === 'yes_no' ? (
                <Form.Item key={e.key} name={`ev_${e.key}`} label={e.label} extra={e.help} required={Boolean(e.required) && !needsOverride} rules={[{ validator: (_, value) => (typeof value === 'boolean' || !e.required || needsOverride ? Promise.resolve() : Promise.reject(new Error('Answer Yes or No.'))) }]}>
                  <Radio.Group options={[{ value: true, label: 'Yes' }, { value: false, label: 'No' }]} />
                </Form.Item>
              ) : e.type === 'checkbox' ? (
                <Form.Item key={e.key} name={`ev_${e.key}`} valuePropName="checked" rules={e.required && !needsOverride ? [{ validator: (_, value) => (value ? Promise.resolve() : Promise.reject(new Error('Confirm this to complete the step.'))) }] : undefined}>
                  <Checkbox>{e.label}</Checkbox>
                </Form.Item>
              ) : (
                <Form.Item
                  key={e.key} name={`ev_${e.key}`} label={e.label} rules={[{ required: e.required && !needsOverride, message: `${e.label} is needed to complete this step.` }]}
                  extra={e.type === 'attachment' ? 'Type the name of the file or where it is kept (for example the confirmation number).' : e.type === 'record' ? 'Type the number or name of the record that proves this.' : undefined}
                >
                  {e.type === 'date' ? <DateInput /> : <Input maxLength={500} />}
                </Form.Item>
              )
            ))}
            <Form.Item name="note" label="Note"><Input.TextArea autoSize={{ minRows: 2, maxRows: 6 }} maxLength={2000} placeholder="What happened (optional)" /></Form.Item>
            {needsOverride && reason('Reason for the override', true)}
          </>
        )}
        {kind === 'skip' && (
          <>
            <Typography.Paragraph type="secondary">A skipped step stays on the record with your reason. Its task is cancelled.</Typography.Paragraph>
            {step.outcomes.length > 0 && <Form.Item name="outcome" label="Which way should the workflow continue?" extra="Leave empty to let the workflow decide."><Radio.Group className="wf-outcomes" options={step.outcomes.map((o) => ({ value: o, label: o }))} /></Form.Item>}
            {reason('Why is this step skipped?', true)}
          </>
        )}
        {kind === 'reopen' && (
          <>
            <Typography.Paragraph type="secondary">The step becomes ready again and gets a new task. Steps that came after it are not undone.</Typography.Paragraph>
            {reason('Why is this step reopened?', true)}
          </>
        )}
        {kind === 'reassign' && (
          <>
            <Form.Item name="userId" label="Who does this step now?" rules={[{ required: true, message: 'Choose a person.' }]}><UserInput /></Form.Item>
            {reason('Reason', false, 'Optional')}
          </>
        )}
        {kind === 'due' && (
          <>
            {confirmedDeadline && <Alert type="info" showIcon className="ss-gap-bottom" title="The deadline itself does not move" description={`This changes the working date for the step only. ${step.deadline?.text ?? ''}`} />}
            <Form.Item name="dueDate" label="New due date" extra="Leave empty to remove the due date."><DateInput /></Form.Item>
            {reason('Why is the date changed?', true)}
          </>
        )}
      </Form>
      {!canOverride && kind !== 'complete' && kind !== 'reassign' && <Typography.Text type="secondary">Only a supervisor can do this.</Typography.Text>}
    </Modal>
  );
}

export interface StepActionsApi { start: (step: ActionStep) => void; open: (kind: Kind, step: ActionStep, outcome?: string) => void; busyId: string | null; element: ReactNode }

/** One set of dialogs for a whole screen. Render `element` once and call `open` from any row. */
export function useStepActions(canOverride: boolean): StepActionsApi {
  const { message } = App.useApp();
  const refresh = useWorkflowRefresh();
  const [open, setOpen] = useState<Open | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const start = (step: ActionStep) => {
    setBusyId(step.id);
    api(`/api/workflow/steps/${step.id}/start`, { json: {} })
      .then(() => { message.success('Step started'); refresh(); })
      .catch((error: unknown) => message.error(error instanceof Error ? error.message : 'Could not start the step.'))
      .finally(() => setBusyId(null));
  };
  return {
    start, busyId, open: (kind, step, outcome) => setOpen({ kind, step, outcome }),
    element: open ? <ActionModal key={`${open.kind}-${open.step.id}-${open.outcome ?? ''}`} open={open} canOverride={canOverride} onClose={() => setOpen(null)} /> : null,
  };
}

/** The buttons for one step. `canEdit` is the person's right to change the record; `canOverride` is the supervisor's. */
export function StepButtons({ step, actions, canEdit, canOverride, onDetails, size }: { step: ActionStep; actions: StepActionsApi; canEdit: boolean; canOverride: boolean; onDetails?: () => void; size?: 'small' | 'middle' }) {
  const { meta } = useMeta();
  const navigate = useNavigate();
  const open = isOpen(step);
  const mine = step.owner?.id === meta.user.id;
  const tick = canTick(step);
  const menu = [
    ...(onDetails ? [{ key: 'details', label: 'See details and history', onClick: onDetails }] : []),
    ...(step.taskId ? [{ key: 'task', label: 'Open the task', onClick: () => navigate(`/tasks?task=${step.taskId}`) }] : []),
    ...(canEdit && open && (mine || canOverride) ? [{ key: 'reassign', label: 'Give to someone else', onClick: () => actions.open('reassign', step) }] : []),
    ...(canEdit && open && canOverride ? [{ key: 'due', label: 'Change the due date', onClick: () => actions.open('due', step) }] : []),
    ...(canEdit && open && canOverride && !tick ? [{ key: 'override', label: 'Complete anyway (override)', onClick: () => actions.open('complete', step) }] : []),
    ...(canEdit && canOverride && (open || step.status === 'not_started') ? [{ key: 'skip', label: 'Skip with a reason', danger: true, onClick: () => actions.open('skip', step) }] : []),
    ...(canEdit && canOverride && ['done', 'skipped'].includes(step.status) ? [{ key: 'reopen', label: 'Reopen', onClick: () => actions.open('reopen', step) }] : []),
  ];
  return (
    <Space size={6} wrap className="wf-step-buttons">
      {/* Where the work is done. A step bound to a record has no Complete button: it finishes when the record shows it. */}
      {open && step.open && <Button size={size} type={tick ? 'default' : 'primary'} onClick={() => navigate(step.open!.path)}>{step.open.label}</Button>}
      {canEdit && step.status === 'available' && step.kind !== 'decision' && tick && <Button size={size} icon={<PlayCircleOutlined />} loading={actions.busyId === step.id} onClick={() => actions.start(step)}>Start</Button>}
      {canEdit && open && tick && step.kind === 'decision' && step.outcomes.length > 0 && step.outcomes.length <= 4
        ? step.outcomes.map((o) => <Button key={o} size={size} type="primary" ghost onClick={() => actions.open('complete', step, o)}>{o}</Button>)
        : canEdit && open && tick && <Button size={size} type="primary" icon={<CheckOutlined />} onClick={() => actions.open('complete', step)}>{step.kind === 'decision' ? 'Answer' : 'Complete'}</Button>}
      {menu.length > 0 && <Dropdown trigger={['click']} menu={{ items: menu }}><Button size={size} aria-label={`More actions for ${step.title}`}>More <DownOutlined /></Button></Dropdown>}
    </Space>
  );
}
