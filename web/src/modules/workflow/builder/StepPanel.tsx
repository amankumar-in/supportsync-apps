// The side panel for one step: what it is, who does it, what completes it, its deadline, where it leads,
// what happens automatically, where the rule comes from, and the task it creates.
import { ArrowDownOutlined, ArrowUpOutlined, DeleteOutlined, PlusOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Alert, App, Button, Checkbox, Col, Divider, Drawer, Empty, Form, Input, InputNumber, Modal, Row, Segmented, Select, Space, Switch, Tabs, Tag, Typography } from 'antd';
import { useEffect, useMemo, useState } from 'react';
import { api } from '../../../lib/api';
import { useMeta } from '../../../lib/meta';
import { ActionsEditor } from '../shared/ActionsEditor';
import { ConditionEditor, describeConditions } from '../shared/ConditionEditor';
import { SOURCE_LABELS, type Anchor, type ApprovalProcess, type Branch, type ClockUnit, type Completion, type DeadlineDef, type EvidenceDef, type SourceLabel, type StepDef } from '../types';
import { blankStep, KIND_WORDS, LABELS, makeKey, ruleWords, UNIT_WORDS, useEditor } from './model';

const KIND_HELP: Record<StepDef['kind'], string> = {
  action: 'Something a person or the system does.', decision: 'A question with two or more answers. Each answer is an arrow to a different next step.',
  document: 'A form, letter or file that is produced, signed or received.', timer: 'Waits until a date arrives, then moves on by itself.', milestone: 'A point reached. Nothing to do; it marks progress.',
};
const EVIDENCE_TYPES: Array<{ value: EvidenceDef['type']; label: string }> = [{ value: 'text', label: 'A short written answer' }, { value: 'date', label: 'A date' }, { value: 'attachment', label: 'A file' }, { value: 'record', label: 'A linked record' }, { value: 'checkbox', label: 'A tick box' }];
const BRANCH_KINDS: Array<{ value: Branch['kind']; label: string }> = [{ value: 'flow', label: 'Goes on to' }, { value: 'loop_back', label: 'Goes back to' }, { value: 'reference', label: 'Refers to (drawn, never followed)' }];

type Rule = { amount?: number | null; unit?: ClockUnit; direction?: 'after' | 'before'; anchor?: Anchor | null };

/** "after <anchor>": the event a deadline counts from. */
export function AnchorInput({ value, onChange, skipClock, skipStep }: { value: Anchor | null | undefined; onChange: (anchor: Anchor | null) => void; skipClock?: string; skipStep?: string }) {
  const { body, options } = useEditor();
  const list = options?.anchors ?? [];
  const keyOf = (a: { type?: string; name?: string }) => (a.type === 'named' ? `named:${a.name}` : String(a.type));
  const choose = (key: string | undefined) => {
    if (!key) return onChange(null);
    if (key.startsWith('named:')) return onChange({ type: 'named', name: key.slice(6) });
    if (key === 'step_done') return onChange({ type: 'step_done', step: '' });
    if (key === 'date_field') return onChange({ type: 'date_field', path: '' });
    if (key === 'clock') return onChange({ type: 'clock', clock: '' });
    onChange({ type: key as 'workflow_started' | 'step_available' | 'previous_step_done' });
  };
  return (
    <div className="wfb-anchor">
      <Select allowClear className="wfb-grow" placeholder="Counted from…" aria-label="Counted from" value={value ? keyOf(value) : undefined} onChange={choose} options={list.map((a) => ({ value: keyOf(a), label: a.label }))} />
      {value?.type === 'step_done' && <Select showSearch={{ optionFilterProp: 'label' }} className="wfb-grow" placeholder="Which step" aria-label="Which step" value={value.step || undefined} onChange={(step) => onChange({ type: 'step_done', step })} options={body.steps.filter((s) => s.key !== skipStep).map((s) => ({ value: s.key, label: s.title }))} />}
      {value?.type === 'date_field' && <Input className="wfb-grow" placeholder="For example subject.enrolled_on" aria-label="Date field" value={value.path} onChange={(e) => onChange({ type: 'date_field', path: e.target.value })} />}
      {value?.type === 'clock' && <Select showSearch={{ optionFilterProp: 'label' }} className="wfb-grow" placeholder="Which deadline" aria-label="Which deadline" value={value.clock || undefined} onChange={(clock) => onChange({ type: 'clock', clock })} options={body.clocks.filter((c) => c.key !== skipClock).map((c) => ({ value: c.key, label: c.name }))} />}
    </div>
  );
}

/** "N business/calendar days after/before <anchor>" */
export function RuleFields({ value, onChange, skipClock, skipStep }: { value: Rule; onChange: (patch: Rule) => void; skipClock?: string; skipStep?: string }) {
  const { options, body } = useEditor();
  const units = options?.clockUnits ?? (Object.keys(UNIT_WORDS) as ClockUnit[]);
  return (
    <>
      <div className="wfb-rule">
        <InputNumber min={0} max={10000} placeholder="How many" aria-label="How many" value={value.amount ?? null} onChange={(amount) => onChange({ amount: amount ?? null })} />
        <Select className="wfb-rule-unit" aria-label="Unit" value={value.unit ?? 'calendar_days'} onChange={(unit) => onChange({ unit })} options={units.map((u) => ({ value: u, label: UNIT_WORDS[u]?.[1] ?? u }))} />
        <Select className="wfb-rule-dir" aria-label="Before or after" value={value.direction ?? 'after'} onChange={(direction) => onChange({ direction })} options={[{ value: 'after', label: 'after' }, { value: 'before', label: 'before' }]} />
        <AnchorInput value={value.anchor} onChange={(anchor) => onChange({ anchor })} skipClock={skipClock} skipStep={skipStep} />
      </div>
      <Typography.Text type="secondary" className="wfb-rule-words">Reads as: {ruleWords(value, body, options)}.{(value.unit === 'business_days' || value.unit === 'working_days') ? ' Weekends and your agency’s holidays are skipped.' : ''}</Typography.Text>
    </>
  );
}

export function SourceTag({ label }: { label: SourceLabel }) {
  const info = SOURCE_LABELS[label] ?? { text: label, color: 'default' };
  return <Tag color={info.color === 'default' ? undefined : info.color} variant="filled">{info.text}</Tag>;
}
export const NotConfirmedTag = () => <Tag color="orange" variant="filled">Not confirmed with the plan</Tag>;

export function BranchFields({ branch, onChange, from, decision }: { branch: Branch; onChange: (branch: Branch) => void; from: string; decision: boolean }) {
  const { body, subject, readOnly } = useEditor();
  const phaseOf = (key: string) => body.phases.find((p) => p.key === key);
  return (
    <div className="wfb-branch-fields">
      <Row gutter={12}>
        <Col xs={24} sm={8}><Form.Item label="This arrow" className="ss-tight"><Select value={branch.kind} onChange={(kind) => onChange({ ...branch, kind })} options={BRANCH_KINDS} /></Form.Item></Col>
        <Col xs={24} sm={16}><Form.Item label="To step" className="ss-tight" validateStatus={branch.to ? undefined : 'error'} help={branch.to ? undefined : 'Choose where this arrow goes.'}>
          <Select showSearch={{ optionFilterProp: 'label' }} placeholder="Choose a step" value={branch.to || undefined} onChange={(to) => onChange({ ...branch, to })}
            options={body.phases.map((p) => ({ label: `${p.n}. ${p.title}`, options: body.steps.filter((s) => s.phase === p.key && s.key !== from).map((s) => ({ value: s.key, label: s.title })) })).filter((g) => g.options.length)} />
        </Form.Item></Col>
      </Row>
      <Form.Item label={decision ? 'Answer (shown as a choice)' : 'Label on the arrow'} className="ss-tight" extra={decision ? 'For a decision, each arrow is one answer, for example “Yes” or “No”.' : undefined}>
        <Input maxLength={120} placeholder={decision ? 'Yes' : 'Optional'} value={branch.label ?? ''} onChange={(e) => onChange({ ...branch, label: e.target.value || undefined })} />
      </Form.Item>
      <Form.Item label="Only when" className="ss-tight" extra="Leave empty for always. When the records already answer the question, the workflow takes this arrow by itself.">
        {readOnly ? <Typography.Text>{branch.when ? describeConditions(subject, branch.when) || 'A condition is set.' : 'Always'}</Typography.Text> : <ConditionEditor object={subject} value={branch.when} onChange={(when) => onChange({ ...branch, when })} emptyText="Always" />}
      </Form.Item>
      {decision && <Form.Item className="ss-tight"><Checkbox checked={Boolean(branch.default)} onChange={(e) => onChange({ ...branch, default: e.target.checked || undefined })}>Take this arrow when no other condition holds</Checkbox></Form.Item>}
      {branch.to && phaseOf(body.steps.find((s) => s.key === branch.to)?.phase ?? '')?.key !== phaseOf(body.steps.find((s) => s.key === from)?.phase ?? '')?.key && <Typography.Text type="secondary">This arrow leads into another phase.</Typography.Text>}
    </div>
  );
}

/** Opened from the canvas by clicking an arrow or by connecting two steps. */
export function BranchModal({ target, onClose }: { target: { step: string; index: number } | null; onClose: () => void }) {
  const { body, savePart, readOnly } = useEditor();
  const step = target ? body.steps.find((s) => s.key === target.step) : undefined;
  const [branch, setBranch] = useState<Branch | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { setBranch(step && target ? step.next[target.index] ?? null : null); }, [target]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!target || !step || !branch) return null;
  const save = async (next: Branch[] | null) => {
    setBusy(true);
    const ok = await savePart('steps', { ...step, next: next ?? step.next.map((b, i) => (i === target.index ? branch : b)) });
    setBusy(false);
    if (ok) onClose();
  };
  return (
    <Modal open title={`Arrow from “${step.title}”`} onCancel={onClose} destroyOnHidden
      footer={readOnly ? <Button onClick={onClose}>Close</Button> : [
        <Button key="del" danger icon={<DeleteOutlined />} loading={busy} onClick={() => void save(step.next.filter((_, i) => i !== target.index))}>Remove arrow</Button>,
        <Button key="cancel" onClick={onClose}>Cancel</Button>,
        <Button key="ok" type="primary" loading={busy} disabled={!branch.to} onClick={() => void save(null)}>Save</Button>,
      ]}>
      <Form layout="vertical" disabled={readOnly}><BranchFields branch={branch} onChange={setBranch} from={step.key} decision={step.kind === 'decision' || Boolean(step.exclusive)} /></Form>
    </Modal>
  );
}

function ListEditor<T>({ items, onChange, render, add, addLabel, empty, readOnly }: { items: T[]; onChange: (items: T[]) => void; render: (item: T, update: (item: T) => void, index: number) => React.ReactNode; add: () => T; addLabel: string; empty: string; readOnly: boolean }) {
  const move = (index: number, delta: number) => {
    const next = [...items];
    const to = index + delta;
    if (to < 0 || to >= next.length) return;
    [next[index], next[to]] = [next[to]!, next[index]!];
    onChange(next);
  };
  return (
    <div className="wfb-list">
      {items.length === 0 && <Typography.Text type="secondary">{empty}</Typography.Text>}
      {items.map((item, index) => (
        <div className="wfb-list-row" key={index}>
          <div className="wfb-list-body">{render(item, (next) => onChange(items.map((x, i) => (i === index ? next : x))), index)}</div>
          {!readOnly && (
            <div className="wfb-list-tools">
              <Button type="text" size="small" icon={<ArrowUpOutlined />} aria-label="Move up" disabled={index === 0} onClick={() => move(index, -1)} />
              <Button type="text" size="small" icon={<ArrowDownOutlined />} aria-label="Move down" disabled={index === items.length - 1} onClick={() => move(index, 1)} />
              <Button type="text" size="small" danger icon={<DeleteOutlined />} aria-label="Remove" onClick={() => onChange(items.filter((_, i) => i !== index))} />
            </div>
          )}
        </div>
      ))}
      {!readOnly && <div><Button icon={<PlusOutlined />} onClick={() => onChange([...items, add()])}>{addLabel}</Button></div>}
    </div>
  );
}

const numbers = (values: Array<string | number>) => [...new Set(values.map((v) => Number(v)).filter((v) => Number.isInteger(v) && v >= 0 && v <= 365))].sort((a, b) => b - a);

export function StepPanel({ state, onClose }: { state: { key: string | null; preset?: Partial<StepDef> } | null; onClose: () => void }) {
  const editor = useEditor();
  const { body, options, readOnly, subject, definition } = editor;
  const { picklist } = useMeta();
  const { message, modal } = App.useApp();
  const existing = state?.key ? body.steps.find((s) => s.key === state.key) : undefined;
  const creating = Boolean(state && !state.key);
  const [step, setStep] = useState<StepDef | null>(null);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState('basics');
  const approvals = useQuery({ queryKey: ['approvals', 'processes', subject], queryFn: () => api<{ processes: ApprovalProcess[] }>(`/api/approvals/processes?object=${subject}`), enabled: Boolean(state), staleTime: 60_000 });

  useEffect(() => {
    if (!state) { setStep(null); return; }
    setStep(existing ? structuredClone(existing) : blankStep(body, state.preset));
    setDirty(false);
    setTab('basics');
  }, [state]); // eslint-disable-line react-hooks/exhaustive-deps

  const set = (patch: Partial<StepDef>) => { setStep((current) => (current ? { ...current, ...patch } : current)); setDirty(true); };
  const usedBy = useMemo(() => (step ? body.steps.filter((s) => s.next.some((b) => b.to === step.key)) : []), [body.steps, step]);
  if (!state || !step) return <Drawer open={false} />;

  const decision = step.kind === 'decision' || Boolean(step.exclusive);
  const completion = step.completion;
  const setCompletion = (patch: Partial<Completion>) => set({ completion: { ...completion, ...patch } });
  const deadline = step.deadline;
  const deadlineMode: 'none' | 'clock' | 'custom' = !deadline ? 'none' : deadline.clock !== undefined ? 'clock' : 'custom';
  const setDeadline = (patch: Partial<DeadlineDef>) => set({ deadline: { ...(deadline ?? {}), ...patch } });
  const namedClock = deadline?.clock ? body.clocks.find((c) => c.key === deadline.clock) : undefined;
  const source = step.source;
  const setSource = (patch: Partial<StepDef['source']>) => set({ source: { ...source, ...patch } });
  const guidance = (step.guidance ?? undefined) as unknown as Record<string, unknown> | string | undefined;
  const guidanceNote = typeof guidance === 'string' ? guidance : typeof guidance?.note === 'string' ? guidance.note : '';
  const taskTypes = picklist('task_type')?.options ?? [];
  const priorities = picklist('priority')?.options ?? [];
  const eventObject = options?.objects.find((o) => o.key === completion.event?.object);

  const close = () => {
    if (!dirty || readOnly) return onClose();
    modal.confirm({ title: 'Leave without saving?', content: 'Your changes to this step will be lost.', okText: 'Leave', cancelText: 'Keep editing', onOk: onClose });
  };
  const clean = (input: StepDef): StepDef => {
    const out: StepDef = { ...input, title: input.title.trim(), next: input.next.filter((b) => b.to) };
    if (!out.evidence?.length) delete out.evidence;
    if (!out.reminders?.length) delete out.reminders;
    if (!out.onEnter?.length) delete out.onEnter;
    if (!out.onComplete?.length) delete out.onComplete;
    if (!out.alsoInvolves?.length) delete out.alsoInvolves;
    if (out.deadline?.variants && !out.deadline.variants.length) { out.deadline = { ...out.deadline }; delete out.deadline.variants; }
    for (const key of Object.keys(out) as Array<keyof StepDef>) if (out[key] === undefined || out[key] === null) delete out[key];
    return out;
  };
  const save = async () => {
    if (!step.title.trim()) { setTab('basics'); message.error('Give the step a title.'); return; }
    if (!step.phase || !step.lane) { setTab('basics'); message.error('Choose the phase and who the step belongs to.'); return; }
    const next = clean(step);
    if (creating) {
      next.key = makeKey(next.title, body.steps.map((s) => s.key));
      const inPhase = body.steps.filter((s) => s.phase === next.phase);
      next.evidence = next.evidence?.map((e) => ({ ...e }));
      if (!next.layout) next.layout = { col: Math.max(-1, ...inPhase.filter((s) => s.lane === next.lane).map((s) => s.layout?.col ?? 0)) + 1, row: 0 };
    }
    if (next.evidence) next.evidence = next.evidence.map((e, i, all) => (e.key ? e : { ...e, key: makeKey(e.label || `evidence ${i + 1}`, all.map((x) => x.key).filter(Boolean), 'e') }));
    setBusy(true);
    const ok = await editor.savePart('steps', next);
    setBusy(false);
    if (ok) { message.success(creating ? 'Step added' : 'Step saved'); setDirty(false); onClose(); }
  };
  const remove = () => modal.confirm({
    title: `Delete “${step.title}”?`, okText: 'Delete step', okButtonProps: { danger: true },
    content: <>{usedBy.length > 0 && <p>{usedBy.length} {usedBy.length === 1 ? 'arrow leads' : 'arrows lead'} here and will be removed: {usedBy.slice(0, 4).map((s) => `“${s.title}”`).join(', ')}{usedBy.length > 4 ? '…' : ''}</p>}<p>{definition.running > 0 ? 'Running cases keep the version they started on. When you later apply the new version to them, an open copy of this step is closed and listed in the preview first.' : 'It is removed from the draft only. The published version is not touched until you publish.'}</p></>,
    onOk: async () => { if (await editor.removePart('steps', step.key)) { message.success('Step deleted from the draft'); onClose(); } },
  });

  const basics = (
    <>
      <Form.Item label="Title" required htmlFor="wfb-step-title"><Input id="wfb-step-title" maxLength={300} autoFocus={creating} placeholder="For example: Call the member to offer the program" value={step.title} onChange={(e) => set({ title: e.target.value })} /></Form.Item>
      <Form.Item label="What happens, in plain words" htmlFor="wfb-step-description"><Input.TextArea id="wfb-step-description" autoSize={{ minRows: 3, maxRows: 12 }} maxLength={5000} value={step.description} onChange={(e) => set({ description: e.target.value })} /></Form.Item>
      <Row gutter={12}>
        <Col xs={24} sm={12}><Form.Item label="Kind of step" extra={KIND_HELP[step.kind]}><Select value={step.kind} onChange={(kind) => set({ kind })} options={(Object.keys(KIND_WORDS) as StepDef['kind'][]).map((k) => ({ value: k, label: KIND_WORDS[k] }))} /></Form.Item></Col>
        <Col xs={24} sm={12}><Form.Item label="Phase" required><Select showSearch={{ optionFilterProp: 'label' }} value={step.phase || undefined} onChange={(phase) => set({ phase })} options={body.phases.map((p) => ({ value: p.key, label: `${p.n}. ${p.title}` }))} /></Form.Item></Col>
      </Row>
      <Row gutter={12}>
        <Col xs={24} sm={12}><Form.Item label="Belongs to (lane)" required tooltip="Whose step this is: your agency, the plan, the member, SupportSync itself…"><Select value={step.lane || undefined} onChange={(lane) => set({ lane })} options={body.lanes.map((l) => ({ value: l.key, label: l.name }))} /></Form.Item></Col>
        <Col xs={24} sm={12}><Form.Item label="Who is responsible" tooltip="The person who gets the task. Set how each responsibility becomes a person under “Who does what”." extra={!step.role && !step.informational && completion.mode === 'manual' ? 'With nobody responsible, no one gets a task for this step.' : undefined}>
          <Select allowClear showSearch={{ optionFilterProp: 'label' }} placeholder="Nobody (no task)" value={step.role} onChange={(role) => set({ role: role ?? undefined })} options={body.responsibilities.map((r) => ({ value: r.key, label: r.label }))} />
        </Form.Item></Col>
      </Row>
      <Form.Item label="Also involved"><Select mode="multiple" showSearch={{ optionFilterProp: 'label' }} placeholder="Other responsibilities that take part" value={step.alsoInvolves ?? []} onChange={(alsoInvolves) => set({ alsoInvolves })} options={body.responsibilities.filter((r) => r.key !== step.role).map((r) => ({ value: r.key, label: r.label }))} /></Form.Item>
      <Form.Item label="Shown as" tooltip="The name shown next to the step when it differs from the responsibility, for example “Care manager or supervisor”."><Input maxLength={200} placeholder="Optional" value={step.roleLabel ?? ''} onChange={(e) => set({ roleLabel: e.target.value || undefined })} /></Form.Item>
      <div className="wfb-checks">
        <Checkbox checked={Boolean(step.informational)} onChange={(e) => set({ informational: e.target.checked || undefined })}>For information only (shown on the chart, never a task)</Checkbox>
        <Checkbox checked={Boolean(step.routine)} onChange={(e) => set({ routine: e.target.checked || undefined })}>Part of a standing routine (listed, not ticked off)</Checkbox>
        <Checkbox checked={Boolean(step.exclusive)} onChange={(e) => set({ exclusive: e.target.checked || undefined })}>Only one of its arrows is followed (like a decision)</Checkbox>
      </div>
      <Form.Item label="When this step is done" className="ss-gap-top"><Select value={step.ends ?? 'continue'} onChange={(value) => set({ ends: value === 'continue' ? undefined : (value as StepDef['ends']) })} options={[{ value: 'continue', label: 'Carry on along its arrows' }, { value: 'phase', label: 'The phase is finished' }, { value: 'instance', label: 'The whole workflow is finished' }]} /></Form.Item>
      <Form.Item label="Only applies when" extra="Leave empty to always include this step.">
        {readOnly ? <Typography.Text>{step.entryConditions ? describeConditions(subject, step.entryConditions) || 'A condition is set.' : 'Always'}</Typography.Text> : <ConditionEditor object={subject} value={step.entryConditions} onChange={(entryConditions) => set({ entryConditions })} emptyText="Always" />}
      </Form.Item>
    </>
  );

  const completionTab = (
    <>
      <Form.Item label="What completes this step"><Select value={completion.mode} onChange={(mode) => setCompletion({ mode, ...(mode === 'record_event' && !completion.event ? { event: { object: subject, on: 'any' } } : {}) })} options={(options?.completionModes ?? []).map((m) => ({ value: m.key, label: m.label }))} /></Form.Item>
      {completion.mode === 'record_event' && (
        <div className="wfb-box">
          <Row gutter={12}>
            <Col xs={24} sm={14}><Form.Item label="Which kind of record" className="ss-tight"><Select showSearch={{ optionFilterProp: 'label' }} value={completion.event?.object} onChange={(object) => setCompletion({ event: { on: completion.event?.on ?? 'any', object } })} options={(options?.objects ?? []).map((o) => ({ value: o.key, label: o.label }))} /></Form.Item></Col>
            <Col xs={24} sm={10}><Form.Item label="When it is" className="ss-tight"><Select value={completion.event?.on ?? 'any'} onChange={(on) => setCompletion({ event: { ...(completion.event ?? { object: subject }), on } })} options={[{ value: 'created', label: 'Added' }, { value: 'updated', label: 'Changed' }, { value: 'any', label: 'Added or changed' }]} /></Form.Item></Col>
          </Row>
          <Form.Item label="Linked to this case through" className="ss-tight" tooltip="The field on that record that points at this case or its member. Leave empty to let SupportSync work it out.">
            <Select allowClear showSearch={{ optionFilterProp: 'label' }} placeholder="Worked out automatically" value={completion.event?.link} onChange={(link) => setCompletion({ event: { ...(completion.event ?? { object: subject, on: 'any' }), link: link ?? undefined } })} options={(eventObject?.fields ?? []).filter((f) => f.type === 'lookup').map((f) => ({ value: f.key, label: f.label }))} />
          </Form.Item>
          <Form.Item label="And it matches" className="ss-tight">{completion.event?.object && !readOnly ? <ConditionEditor object={completion.event.object} value={completion.event.conditions} onChange={(conditions) => setCompletion({ event: { ...completion.event!, conditions } })} emptyText="Any such record" /> : <Typography.Text type="secondary">{completion.event?.conditions ? describeConditions(completion.event.object, completion.event.conditions) || 'A condition is set.' : 'Any such record'}</Typography.Text>}</Form.Item>
        </div>
      )}
      {completion.mode === 'field_value' && <div className="wfb-box"><Form.Item label="Done when the record shows" className="ss-tight">{readOnly ? <Typography.Text>{describeConditions(subject, completion.field) || 'A condition is set.'}</Typography.Text> : <ConditionEditor object={subject} value={completion.field} onChange={(field) => setCompletion({ field })} emptyText="Add the value that means this step is done." />}</Form.Item></div>}
      {completion.mode === 'form_signed' && <div className="wfb-box"><Form.Item label="Which form" className="ss-tight" extra="The form’s key, as set up under forms and consents. A person signs the form; SupportSync never signs for anyone."><Input maxLength={120} placeholder="For example ecm_assessment_adult" value={completion.form ?? ''} onChange={(e) => setCompletion({ form: e.target.value || undefined })} /></Form.Item></div>}
      {completion.mode === 'timer' && <Alert type="info" showIcon className="ss-gap-bottom" title="This step finishes by itself when its deadline date arrives. Set the date on the Deadline tab." />}
      {completion.mode === 'auto' && <Alert type="info" showIcon className="ss-gap-bottom" title="Nothing to do: the workflow passes straight through this step." />}
      {!['manual', 'auto'].includes(completion.mode) && <Form.Item className="ss-tight"><Checkbox checked={Boolean(completion.allowManual)} onChange={(e) => setCompletion({ allowManual: e.target.checked || undefined })}>A person may also check it off by hand</Checkbox></Form.Item>}
      {decision && (
        <Form.Item label="Answered by an approval" tooltip="When this approval is decided, its result answers the question. Set approvals up under Setup → Approval rules.">
          <Select allowClear placeholder="No approval" loading={approvals.isLoading} value={completion.approval} onChange={(approval) => setCompletion({ approval: approval ?? undefined })} options={(approvals.data?.processes ?? []).map((p) => ({ value: p.key, label: p.name }))} />
        </Form.Item>
      )}
      <Divider titlePlacement="start" plain>Evidence asked for when it is completed</Divider>
      <ListEditor<EvidenceDef> readOnly={readOnly} items={step.evidence ?? []} onChange={(evidence) => set({ evidence })} addLabel="Ask for evidence" empty="Nothing is asked for." add={() => ({ key: '', label: '', type: 'text', required: true })}
        render={(item, update) => (
          <div className="wfb-inline">
            <Input className="wfb-grow" maxLength={200} placeholder="What to ask for, for example “Date the member agreed”" aria-label="Evidence" value={item.label} onChange={(e) => update({ ...item, label: e.target.value })} />
            <Select className="wfb-evidence-type" aria-label="Kind of evidence" value={item.type} onChange={(type) => update({ ...item, type })} options={EVIDENCE_TYPES} />
            <Checkbox checked={item.required} onChange={(e) => update({ ...item, required: e.target.checked })}>Required</Checkbox>
          </div>
        )} />
    </>
  );

  const deadlineTab = (
    <>
      <Form.Item label="Deadline">
        <Segmented block value={deadlineMode} disabled={readOnly} onChange={(value) => set({ deadline: value === 'none' ? undefined : value === 'clock' ? { clock: body.clocks[0]?.key ?? '', variants: deadline?.variants } : { amount: 1, unit: 'business_days', direction: 'after', anchor: { type: 'step_available' }, label: 'AGENCY', text: '', confirmed: true } })}
          options={[{ value: 'none', label: 'No deadline' }, { value: 'clock', label: 'A named deadline' }, { value: 'custom', label: 'Its own rule' }]} />
      </Form.Item>
      {deadlineMode === 'clock' && (
        <>
          <Form.Item label="Which deadline" extra="Named deadlines are shared by steps and kept under the Deadlines tab.">
            <Select showSearch={{ optionFilterProp: 'label' }} placeholder="Choose a deadline" value={deadline?.clock || undefined} onChange={(clock) => setDeadline({ clock })} options={body.clocks.map((c) => ({ value: c.key, label: `${c.name}${c.confirmed ? '' : ' (not confirmed)'}` }))} />
          </Form.Item>
          {namedClock && (
            <div className="wfb-box">
              <div className="wfb-chips"><SourceTag label={namedClock.label} />{!namedClock.confirmed && <NotConfirmedTag />}{namedClock.party === 'plan' && <Tag>The plan’s deadline</Tag>}</div>
              <Typography.Paragraph className="ss-tight"><strong>{ruleWords(namedClock, body, options)}</strong></Typography.Paragraph>
              <Typography.Text type="secondary">{namedClock.text}</Typography.Text>
              {!namedClock.confirmed && <Alert type="warning" showIcon className="ss-gap-top" title="Not confirmed, so it never becomes a due date" description="The step shows “Not confirmed” with a suggested date, and its task gets a reminder instead of a due date. Confirm it under the Deadlines tab once your agency has the plan’s answer." />}
            </div>
          )}
          <Divider titlePlacement="start" plain>Use a different deadline when…</Divider>
          <ListEditor<{ when: NonNullable<DeadlineDef['variants']>[number]['when']; clock: string }> readOnly={readOnly} items={deadline?.variants ?? []} onChange={(variants) => setDeadline({ variants })} addLabel="Add a variation" empty="No variations. For example: a shorter deadline for urgent referrals."
            add={() => ({ when: { match: 'all', conditions: [] }, clock: body.clocks[0]?.key ?? '' })}
            render={(item, update) => (
              <div className="wfb-stack">
                {readOnly ? <Typography.Text>{describeConditions(subject, item.when) || 'A condition is set.'}</Typography.Text> : <ConditionEditor object={subject} value={item.when} onChange={(when) => update({ ...item, when: when ?? { match: 'all', conditions: [] } })} emptyText="Add the condition." />}
                <Select showSearch={{ optionFilterProp: 'label' }} aria-label="Deadline to use" placeholder="Deadline to use" value={item.clock || undefined} onChange={(clock) => update({ ...item, clock })} options={body.clocks.map((c) => ({ value: c.key, label: c.name }))} />
              </div>
            )} />
        </>
      )}
      {deadlineMode === 'custom' && deadline && (
        <div className="wfb-box">
          <Form.Item label="Due" className="ss-tight"><RuleFields value={deadline} onChange={(patch) => setDeadline(patch as Partial<DeadlineDef>)} skipStep={step.key} /></Form.Item>
          <Row gutter={12} className="ss-gap-top">
            <Col xs={24} sm={10}><Form.Item label="Where the rule comes from" className="ss-tight"><Select value={deadline.label ?? 'AGENCY'} onChange={(label) => setDeadline({ label, ...(label === 'TV' ? { confirmed: false } : {}) })} options={LABELS.map((l) => ({ value: l, label: SOURCE_LABELS[l].text }))} /></Form.Item></Col>
            <Col xs={24} sm={14}><Form.Item label="Confirmed" className="ss-tight" extra={deadline.confirmed === false ? 'Shown as “Not confirmed”. It never becomes a due date.' : undefined}><Switch checked={deadline.confirmed !== false} disabled={deadline.label === 'TV'} onChange={(confirmed) => setDeadline({ confirmed })} checkedChildren="Yes" unCheckedChildren="No" /></Form.Item></Col>
          </Row>
          <Form.Item label="Source, in plain words" className="ss-tight"><Input.TextArea autoSize={{ minRows: 2, maxRows: 5 }} maxLength={1000} placeholder="Which document or decision this deadline comes from, and its edition." value={deadline.text ?? ''} onChange={(e) => setDeadline({ text: e.target.value })} /></Form.Item>
        </div>
      )}
      <Divider titlePlacement="start" plain>Reminders and escalation</Divider>
      <Form.Item label="Remind the owner this many days before it is due" extra="Type a number and press Enter. Leave empty to use your agency’s usual reminders.">
        <Select mode="tags" tokenSeparators={[',', ' ']} placeholder="For example 3 and 1" value={(step.reminders ?? []).map(String)} onChange={(values: string[]) => set({ reminders: numbers(values) })} open={false} suffixIcon={null} />
      </Form.Item>
      <Form.Item label="If it is still open after the due date">
        <div className="wfb-inline">
          <Checkbox checked={Boolean(step.escalation)} onChange={(e) => set({ escalation: e.target.checked ? { afterDays: 1, to: body.responsibilities.find((r) => r.key === 'supervisor')?.key ?? body.responsibilities[0]?.key ?? '' } : undefined })}>Tell</Checkbox>
          <Select className="wfb-grow" aria-label="Who is told" disabled={!step.escalation || readOnly} value={step.escalation?.to || undefined} onChange={(to) => set({ escalation: { afterDays: step.escalation?.afterDays ?? 1, to } })} options={body.responsibilities.map((r) => ({ value: r.key, label: r.label }))} placeholder="Who" />
          <span>after</span>
          <InputNumber min={0} max={365} aria-label="Days late" disabled={!step.escalation || readOnly} value={step.escalation?.afterDays ?? null} onChange={(afterDays) => set({ escalation: { to: step.escalation?.to ?? '', afterDays: afterDays ?? 0 } })} />
          <span>days late</span>
        </div>
      </Form.Item>
      <Typography.Text type="secondary">A deadline that is not confirmed is never counted as overdue and never escalated.</Typography.Text>
    </>
  );

  const branchesTab = (
    <>
      {decision && <Alert type="info" showIcon className="ss-gap-bottom" title="This step is a question" description="Each arrow below is one answer. The person sees the answers as choices; when an arrow’s condition already holds, the workflow answers by itself." />}
      <ListEditor<Branch> readOnly={readOnly} items={step.next} onChange={(next) => set({ next })} addLabel={decision ? 'Add an answer' : 'Add an arrow'} empty={step.ends ? 'This step ends here.' : 'No arrows yet: this step leads nowhere.'} add={() => ({ to: '', kind: 'flow' })}
        render={(branch, update) => <BranchFields branch={branch} onChange={update} from={step.key} decision={decision} />} />
      {!creating && usedBy.length > 0 && (
        <>
          <Divider titlePlacement="start" plain>Arrows that lead here</Divider>
          <div className="wfb-chips">{usedBy.map((s) => <Tag key={s.key} className="wfb-link-tag" onClick={() => { if (!dirty) editor.openStep(s.key); else message.info('Save or close this step first.'); }}>{s.title}</Tag>)}</div>
        </>
      )}
    </>
  );

  const actionsTab = (
    <>
      <Typography.Paragraph type="secondary">Things SupportSync does by itself. It never signs a form, sends anything to a plan or changes a deadline that comes from law or the plan.</Typography.Paragraph>
      <Divider titlePlacement="start" plain>When the step becomes ready</Divider>
      <ActionsEditor object={subject} value={step.onEnter ?? []} onChange={(onEnter) => set({ onEnter })} context="step" responsibilities={body.responsibilities.map((r) => ({ key: r.key, label: r.label }))} />
      {readOnly && !(step.onEnter?.length) && <Typography.Text type="secondary">Nothing.</Typography.Text>}
      <Divider titlePlacement="start" plain>When the step is completed</Divider>
      <ActionsEditor object={subject} value={step.onComplete ?? []} onChange={(onComplete) => set({ onComplete })} context="step" responsibilities={body.responsibilities.map((r) => ({ key: r.key, label: r.label }))} />
      {readOnly && !(step.onComplete?.length) && <Typography.Text type="secondary">Nothing.</Typography.Text>}
    </>
  );

  const sourceTab = (
    <>
      <Form.Item label="Where this step comes from" extra="Shown as a chip on the step wherever staff see it.">
        <Select mode="multiple" value={source.labels} onChange={(labels: SourceLabel[]) => setSource({ labels, ...(labels.includes('TV') ? { confirmed: false } : {}) })} options={LABELS.map((l) => ({ value: l, label: SOURCE_LABELS[l].text }))} />
      </Form.Item>
      <Form.Item label="Confirmed with the plan" extra={source.confirmed ? undefined : 'Staff see “Not confirmed with the plan” on this step.'}>
        <Switch checked={source.confirmed} onChange={(confirmed) => setSource({ confirmed, ...(confirmed ? { labels: source.labels.filter((l) => l !== 'TV') } : {}) })} checkedChildren="Yes" unCheckedChildren="No" />
      </Form.Item>
      <Divider titlePlacement="start" plain>What the sources say</Divider>
      <ListEditor<StepDef['source']['citations'][number]> readOnly={readOnly} items={source.citations} onChange={(citations) => setSource({ citations })} addLabel="Add a source note" empty="No source notes." add={() => ({ label: 'AGENCY', text: '' })}
        render={(item, update) => (
          <div className="wfb-stack">
            <div className="wfb-inline">
              <Select className="wfb-evidence-type" aria-label="Kind of source" value={item.label} onChange={(label) => update({ ...item, label })} options={LABELS.map((l) => ({ value: l, label: SOURCE_LABELS[l as SourceLabel].text }))} />
              <Input className="wfb-grow" placeholder="Who says so (for example DHCS, CenCal, our agency)" aria-label="Who says so" value={item.by ?? ''} onChange={(e) => update({ ...item, by: e.target.value || undefined })} />
            </div>
            <Input.TextArea autoSize={{ minRows: 2, maxRows: 6 }} placeholder="What it says, in plain words" aria-label="What it says" value={item.text} onChange={(e) => update({ ...item, text: e.target.value })} />
          </div>
        )} />
      <Form.Item label="Source documents" className="ss-gap-top" extra="Short codes of the documents in this workflow’s source list."><Select mode="tags" open={false} suffixIcon={null} value={source.sources} onChange={(sources: string[]) => setSource({ sources })} placeholder="Type a code and press Enter" /></Form.Item>
      <Form.Item label="Still to find out"><Select mode="tags" open={false} suffixIcon={null} value={source.openItems ?? []} onChange={(openItems: string[]) => setSource({ openItems: openItems.length ? openItems : undefined })} placeholder="Type a question and press Enter" /></Form.Item>
      <Form.Item className="ss-tight"><Checkbox checked={Boolean(source.humanSignature)} onChange={(e) => setSource({ humanSignature: e.target.checked || undefined })}>A person must sign here (SupportSync never signs for anyone)</Checkbox></Form.Item>
      <Form.Item label="Good practice" className="ss-gap-top"><Input.TextArea autoSize={{ minRows: 2, maxRows: 6 }} placeholder="A tip that is not a rule" value={source.bestPractice ?? ''} onChange={(e) => setSource({ bestPractice: e.target.value || undefined })} /></Form.Item>
      <Form.Item label="Guidance for staff" extra="Shown when someone opens the step on a case."><Input.TextArea autoSize={{ minRows: 2, maxRows: 8 }} value={guidanceNote} onChange={(e) => set({ guidance: { ...(typeof guidance === 'object' && guidance ? guidance : {}), note: e.target.value } as unknown as StepDef['guidance'] })} /></Form.Item>
      {typeof guidance === 'object' && guidance && (['who', 'personDoes', 'platformDoes', 'inputs', 'outputs'] as const).some((k) => guidance[k]) && (
        <div className="wfb-box">
          <Typography.Text type="secondary">From the workflow this was installed from</Typography.Text>
          {([['who', 'Who'], ['personDoes', 'A person does'], ['platformDoes', 'SupportSync does'], ['inputs', 'Needs'], ['outputs', 'Produces']] as const).map(([key, label]) => {
            const value = guidance[key];
            const text = Array.isArray(value) ? value.join(' · ') : typeof value === 'string' ? value : '';
            return text ? <div key={key} className="wfb-guidance-row"><span className="wfb-guidance-label">{label}</span><span>{text}</span></div> : null;
          })}
        </div>
      )}
    </>
  );

  const needsTask = !step.informational && !step.routine && Boolean(step.role) && !['auto', 'timer'].includes(completion.mode);
  const taskTab = (
    <>
      {!needsTask && <Alert type="info" showIcon className="ss-gap-bottom" title="This step does not create a task" description={!step.role ? 'Nobody is responsible for it. Choose who is responsible on the Basics tab.' : 'Steps that pass through by themselves, wait for a date, or are for information only do not create tasks.'} />}
      <Form.Item><Checkbox disabled={!needsTask || readOnly} checked={step.task?.create !== false} onChange={(e) => set({ task: { ...(step.task ?? {}), create: e.target.checked } })}>Create a task for the responsible person when this step becomes ready</Checkbox></Form.Item>
      <Form.Item label="Task wording" extra="Leave empty to use the step’s title. You can use merge fields such as {{member.first_name}}."><Input maxLength={255} placeholder={step.kind === 'decision' ? `Decide: ${step.title}` : step.title} value={step.task?.subject ?? ''} onChange={(e) => set({ task: { create: step.task?.create ?? true, ...step.task, subject: e.target.value || undefined } })} /></Form.Item>
      <Row gutter={12}>
        <Col xs={24} sm={12}><Form.Item label="Task type"><Select allowClear placeholder="Chosen automatically" value={step.task?.taskType} onChange={(taskType) => set({ task: { create: step.task?.create ?? true, ...step.task, taskType: taskType ?? undefined } })} options={taskTypes.map((o) => ({ value: o.value, label: o.label }))} /></Form.Item></Col>
        <Col xs={24} sm={12}><Form.Item label="Priority"><Select allowClear placeholder="Normal" value={step.task?.priority} onChange={(priority) => set({ task: { create: step.task?.create ?? true, ...step.task, priority: priority ?? undefined } })} options={priorities.map((o) => ({ value: o.value, label: o.label }))} /></Form.Item></Col>
      </Row>
      <Typography.Text type="secondary">Completing the task completes the step, and completing the step closes the task. A decision, or a step that asks for evidence, stays open until the answer or the evidence is given on the workflow.</Typography.Text>
    </>
  );

  const footer = readOnly ? <div className="ss-drawer-footer"><Button onClick={onClose}>Close</Button></div> : (
    <div className="wfb-drawer-footer">
      {!creating && <Button danger icon={<DeleteOutlined />} onClick={remove}>Delete</Button>}
      <span className="ss-toolbar-spacer" />
      <Button onClick={close}>Cancel</Button>
      <Button type="primary" loading={busy} disabled={!creating && !dirty} onClick={() => void save()}>{creating ? 'Add step' : 'Save step'}</Button>
    </div>
  );

  return (
    <Drawer open size="large" className="ss-form-drawer wfb-step-drawer" onClose={close} destroyOnHidden maskClosable={!dirty || readOnly} footer={footer}
      title={creating ? 'New step' : <span className="wfb-drawer-title">{step.title || 'Step'}</span>}
      extra={<Space size={4}>{step.source.labels.map((l) => <SourceTag key={l} label={l} />)}{!step.source.confirmed && <NotConfirmedTag />}</Space>}>
      {!creating && !existing ? <Empty description="This step is no longer in the workflow." /> : (
        <Form layout="vertical" disabled={readOnly} requiredMark="optional" onFinish={() => void save()}>
          <Tabs activeKey={tab} onChange={setTab} size="small" items={[
            { key: 'basics', label: 'Basics', children: basics },
            { key: 'completion', label: 'Completion', children: completionTab },
            { key: 'deadline', label: <span>Deadline{step.deadline ? ' •' : ''}</span>, children: deadlineTab },
            { key: 'branches', label: `Next (${step.next.length})`, children: branchesTab },
            { key: 'actions', label: `Automatic${(step.onEnter?.length ?? 0) + (step.onComplete?.length ?? 0) ? ` (${(step.onEnter?.length ?? 0) + (step.onComplete?.length ?? 0)})` : ''}`, children: actionsTab },
            { key: 'source', label: 'Source', children: sourceTab },
            { key: 'task', label: 'Task', children: taskTab },
          ]} />
          {!creating && <Typography.Text type="secondary" className="wfb-key">Step key: {step.key}</Typography.Text>}
        </Form>
      )}
    </Drawer>
  );
}
