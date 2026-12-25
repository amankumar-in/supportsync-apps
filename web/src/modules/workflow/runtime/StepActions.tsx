// What a person can do to a step besides finishing it in its panel: give it to someone else, change its date, skip it, open it again, or finish it without the record that proves it.
// Each is one short question. The server decides who may (a supervisor for all but handing over one's own step).
import { App, Button, Checkbox, Dropdown, Form, Input, type MenuProps } from 'antd';
import { useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router';
import { api } from '../../../lib/api';
import { useMeta } from '../../../lib/meta';
import { DateInput, LookupInput, PicklistInput, UserInput } from '../../../platform/FieldInput';
import { Choose } from '../../../ui/Choose';
import { Icon } from '../../../ui/Icon';
import { Ask } from '../../programs/Ask';
import type { Values } from '../../programs/FormPanel';
import type { StepView } from '../types';
import { isOpen, useWorkflowRefresh } from './common';

type Kind = 'skip' | 'reopen' | 'reassign' | 'due' | 'override';
/** A person finishes the step here. The others finish from the record that proves them. */
export const canFinish = (step: StepView) => isOpen(step) && !step.informational && !step.byRecord && (step.completionMode === 'manual' || step.allowManual);
const yesNo = [{ value: 1, label: 'Yes' }, { value: 0, label: 'No' }];

/** “Was this sent?” is asked once: yes with the day it went out, or not yet, and then it stays open as work. */
export function SentFields() {
  return <>
    <Form.Item name="sent" label="Answer" rules={[{ required: true, message: 'Answer is required.' }]}><Choose options={[{ value: 1, label: 'Yes, it was sent' }, { value: 0, label: 'Not yet' }]} /></Form.Item>
    <Form.Item noStyle shouldUpdate={(a: Values, b: Values) => a.sent !== b.sent}>{({ getFieldValue }) => getFieldValue('sent') === 1 && <>
      <Form.Item name="on" label="Date sent" rules={[{ required: true, message: 'Date sent is required.' }]}><DateInput what="Date sent" max="today" /></Form.Item>
      <Form.Item name="confirmation" label="Confirmation number"><Input maxLength={500} /></Form.Item>
    </>}</Form.Item>
  </>;
}
export const answerSent = (step: StepView, v: Values) => api(`/api/workflow/steps/${step.id}/sent`, { json: { sent: v.sent === 1, ...(v.sent === 1 ? { on: v.on, confirmation: words(v.confirmation) } : {}) } });
/** The answer, the proof and the comment a step asks for. */
export function FinishFields({ step, loose }: { step: StepView; /** Finished without the record: the proof may be missing. */ loose?: boolean }) {
  return <>
    {step.outcomes.length > 0 && <Form.Item name="outcome" label={step.kind === 'decision' ? 'Decision' : 'Outcome'} rules={step.kind === 'decision' ? [{ required: true, message: 'Decision is required.' }] : undefined}><Choose options={step.outcomes.map((o) => ({ value: o, label: o }))} /></Form.Item>}
    {step.evidence.map((e) => {
      const need = e.required && !loose; const rules = need ? [{ required: true, message: `${e.label} is required.` }] : undefined;
      if (e.type === 'checkbox') return <Form.Item key={e.key} name={['proof', e.key]} valuePropName="checked" extra={e.help} rules={need ? [{ validator: (_, v) => (v ? Promise.resolve() : Promise.reject(new Error(`${e.label} is required.`))) }] : undefined}><Checkbox>{e.label}</Checkbox></Form.Item>;
      return <Form.Item key={e.key} name={['proof', e.key]} label={e.label} rules={rules} extra={e.help ?? (e.type === 'attachment' ? 'Add the file under Documents first.' : undefined)}>
        {e.type === 'yes_no' ? <Choose options={yesNo} /> : e.type === 'choices' ? <PicklistInput picklist={e.picklist ?? ''} multiple /> : e.type === 'date' ? <DateInput />
          : e.type === 'attachment' ? <LookupInput object="document" placeholder="Search documents" filters={step.memberId ? [{ field: 'member_id', op: 'eq', value: step.memberId }] : undefined} /> : <Input maxLength={500} />}
      </Form.Item>;
    })}
    <Form.Item name="note" label="Comment"><Input.TextArea autoSize={{ minRows: 2, maxRows: 8 }} maxLength={2000} /></Form.Item>
  </>;
}
const words = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
export const finishStep = (step: StepView, v: Values, reason?: string) => {
  const proof = Object.fromEntries(step.evidence.flatMap((e) => { const given = v.proof?.[e.key]; return given === undefined || given === null || given === '' || (given === false && e.type === 'checkbox') ? [] : [[e.key, e.type === 'yes_no' ? given === 1 : given]]; }));
  return api(`/api/workflow/steps/${step.id}/complete`, { json: { outcome: v.outcome ?? undefined, evidence: Object.keys(proof).length ? proof : undefined, note: words(v.note), ...(reason ? { override: true, reason } : {}) } });
};

function StepQuestion({ kind, step, onClose }: { kind: Kind; step: StepView; onClose: () => void }) {
  const post = (path: string, json: Record<string, unknown>) => api(`/api/workflow/steps/${step.id}/${path}`, { json });
  const reason = (need: boolean) => <Form.Item name="reason" label="Reason" rules={need ? [{ required: true, whitespace: true, message: 'Reason is required.' }, { min: 3, message: 'Reason is required.' }] : undefined}><Input.TextArea autoSize={{ minRows: 2, maxRows: 6 }} maxLength={500} /></Form.Item>;
  const about = (text?: string) => <p className="wfb-say"><b>{step.title}</b>{text && <><br />{text}</>}</p>;
  if (kind === 'reassign') return <Ask title="Reassign step" ok="Reassign" done="Step reassigned" onClose={onClose} run={(v) => post('reassign', { userId: v.userId, reason: words(v.reason) })}>{about()}<Form.Item name="userId" label="Assign to" rules={[{ required: true, message: 'Assign to is required.' }]}><UserInput /></Form.Item>{reason(false)}</Ask>;
  if (kind === 'due') return <Ask title="Change due date" ok="Change due date" done="Due date changed" onClose={onClose} initial={{ dueDate: step.dueDate ?? undefined }} run={(v) => post('due-date', { dueDate: v.dueDate ?? null, reason: words(v.reason) })}>{about(step.deadline?.display === 'due' && step.deadline.clock ? 'The deadline itself stays as it is. Only the date to work toward changes.' : undefined)}<Form.Item name="dueDate" label="Due date" extra="Leave blank to remove the date."><DateInput /></Form.Item>{reason(true)}</Ask>;
  if (kind === 'skip') return <Ask title="Skip step" ok="Skip step" done="Step skipped" danger onClose={onClose} run={(v) => post('skip', { reason: words(v.reason), outcome: v.outcome ?? undefined })}>{about('It stays on the record with your reason. Its task is canceled.')}{step.outcomes.length > 0 && <Form.Item name="outcome" label="Outcome"><Choose options={step.outcomes.map((o) => ({ value: o, label: o }))} /></Form.Item>}{reason(true)}</Ask>;
  if (kind === 'reopen') return <Ask title="Reopen step" ok="Reopen step" done="Step reopened" onClose={onClose} run={(v) => post('reopen', { reason: words(v.reason) })}>{about('It becomes ready again with a new task. Later steps are not undone.')}{reason(true)}</Ask>;
  return <Ask title="Complete without the record" ok="Complete step" done="Step completed" wide onClose={onClose} run={(v) => finishStep(step, v, words(v.reason))}>{about(step.waitingFor ?? undefined)}<FinishFields step={step} loose />{reason(true)}</Ask>;
}

export interface StepActionsApi { start: (step: StepView) => void; open: (kind: Kind, step: StepView) => void; element: ReactNode }
/** One set of dialogs for a whole screen. Render `element` once and call `open` from any row. */
export function useStepActions(_canOverride?: boolean): StepActionsApi {
  const { message } = App.useApp(); const refresh = useWorkflowRefresh(); const [asked, setAsked] = useState<{ kind: Kind; step: StepView } | null>(null);
  const start = (step: StepView) => void api(`/api/workflow/steps/${step.id}/start`, { json: {} }).then(() => { void message.success('Step started'); refresh(); }).catch((e: unknown) => message.error(e instanceof Error ? e.message : 'The step could not be started. Try again.'));
  return { start, open: (kind, step) => setAsked({ kind, step }), element: asked ? <StepQuestion key={`${asked.kind}-${asked.step.id}`} kind={asked.kind} step={asked.step} onClose={() => { setAsked(null); refresh(); }} /> : null };
}

/** The `…` of a step. `canEdit` is the person's right to change the record; `canOverride` is the supervisor's. */
export function useStepMenu(actions: StepActionsApi, canEdit: boolean, canOverride: boolean, before?: () => void) {
  const { meta } = useMeta();
  return (step: StepView): NonNullable<MenuProps['items']> => {
    const go = (kind: Kind) => () => { before?.(); actions.open(kind, step); }; const open = isOpen(step);
    if (!canEdit || step.informational || step.routine) return [];
    return [
      ...(step.status === 'available' && canFinish(step) && step.kind !== 'decision' ? [{ key: 'start', label: 'Mark as started', onClick: () => actions.start(step) }] : []),
      ...(open && (step.owner?.id === meta.user.id || canOverride) ? [{ key: 'reassign', label: 'Reassign', onClick: go('reassign') }] : []),
      ...(open && canOverride ? [{ key: 'due', label: 'Change due date', onClick: go('due') }] : []),
      ...(open && canOverride && !canFinish(step) ? [{ key: 'override', label: 'Complete without the record', onClick: go('override') }] : []),
      ...(canOverride && ['done', 'skipped'].includes(step.status) ? [{ key: 'reopen', label: 'Reopen', onClick: go('reopen') }] : []),
      ...(canOverride && (open || step.status === 'not_started') ? [{ key: 'skip', label: 'Skip', danger: true, onClick: go('skip') }] : []),
    ];
  };
}

/** The end of a row: the way to where the work is done, or the answer, and the `…`. */
export function StepRowActions({ step, menu, canEdit, onOpen }: { step: StepView; menu: NonNullable<MenuProps['items']>; canEdit: boolean; onOpen: () => void }) {
  const navigate = useNavigate();
  return <span className="wf-do">
    {isOpen(step) && (step.asksSent && canEdit ? <Button onClick={onOpen}>Answer</Button> : step.open ? <Button onClick={() => void navigate(step.open!.path)}>{step.open.label}</Button> : canEdit && canFinish(step) && <Button onClick={onOpen}>{step.kind === 'decision' ? 'Decide' : 'Complete'}</Button>)}
    {menu.length > 0 && <Dropdown trigger={['click']} menu={{ items: menu }}><Button type="text" icon={<Icon name="more" />} aria-label={`Actions for ${step.title}`} /></Dropdown>}
  </span>;
}
