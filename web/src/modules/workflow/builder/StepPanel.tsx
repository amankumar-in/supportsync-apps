// One step of a workflow, on one page: what it is and who does it, then what finishes it, its deadline, what comes next, what happens by itself, its task and its source.
// Each part says in one line what is set and opens in place. Precedent: the action panel of the leading CRM workflow builders.
import { useQuery } from '@tanstack/react-query';
import { App, Button, Checkbox, Drawer, Dropdown, Form, Input, InputNumber, Modal, Select } from 'antd';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { api } from '../../../lib/api';
import { count } from '../../../lib/format';
import { PicklistInput } from '../../../platform/FieldInput';
import { Choose, searchBox } from '../../../ui/Choose';
import { Icon } from '../../../ui/Icon';
import { Facts, Nothing } from '../../../ui/Page';
import { ActionsEditor, actionsProblem, cleanActions } from '../shared/ActionsEditor';
import { cleanConditions, ConditionEditor, conditionProblem } from '../shared/ConditionEditor';
import { FieldText } from '../shared/FieldText';
import type { ApprovalProcess, Branch, Completion, DeadlineDef, EvidenceDef, StepDef } from '../types';
import { DaysInput, LengthFields, lengthProblem, Lines, NotConfirmed, SourceFields, sourceWords, useStepChoices } from './fields';
import { blankStep, completionWords, KIND_WORDS, makeKey, ruleWords, useEditor } from './model';

const EVIDENCE: Array<{ value: EvidenceDef['type']; label: string }> = [{ value: 'text', label: 'Text' }, { value: 'date', label: 'Date' }, { value: 'yes_no', label: 'Yes or no' }, { value: 'choices', label: 'Choice from a list' }, { value: 'attachment', label: 'File' }, { value: 'record', label: 'Record' }, { value: 'checkbox', label: 'Tick box' }];
const BRANCHES: Array<{ value: Branch['kind']; label: string }> = [{ value: 'flow', label: 'Goes on to' }, { value: 'loop_back', label: 'Goes back to' }, { value: 'reference', label: 'Only refers to' }];
const NOBODY = { match: 'all' as const, conditions: [] };
type Part = 'finish' | 'deadline' | 'next' | 'actions' | 'task' | 'source' | 'more';

export function BranchFields({ branch, onChange, from, decision, check }: { branch: Branch; onChange: (branch: Branch) => void; from: string; decision: boolean; check?: boolean }) {
  const { subject, readOnly, aliases } = useEditor(); const steps = useStepChoices(from);
  return (
    <div className="wfb-branch">
      <div className="au-two">
        <Form.Item label="What it does" required><Select value={branch.kind} onChange={(kind) => onChange({ ...branch, kind })} options={BRANCHES} /></Form.Item>
        <Form.Item label="Step" required validateStatus={check && !branch.to ? 'error' : undefined} help={check && !branch.to ? 'Step is required.' : undefined}><Select placeholder="Step" value={branch.to || undefined} onChange={(to: string) => onChange({ ...branch, to })} options={steps} showSearch={{ optionFilterProp: 'label' }} /></Form.Item>
      </div>
      <Form.Item label={decision ? 'Answer' : 'Name'} required={decision} validateStatus={check && decision && !branch.label?.trim() ? 'error' : undefined} help={check && decision && !branch.label?.trim() ? 'Answer is required.' : undefined}><Input maxLength={120} value={branch.label ?? ''} onChange={(e) => onChange({ ...branch, label: e.target.value || undefined })} /></Form.Item>
      {branch.kind !== 'reference' && <Form.Item label="When" className="wfb-last"><ConditionEditor object={subject} aliases={aliases} value={branch.when} disabled={readOnly} check={check} allowChanged={false} onChange={(when) => onChange({ ...branch, when })} emptyText={decision ? 'A person chooses this answer' : 'Always'} /></Form.Item>}
      {decision && branch.kind !== 'reference' && <Checkbox checked={Boolean(branch.default)} onChange={(e) => onChange({ ...branch, default: e.target.checked || undefined })}>Taken when no other answer fits</Checkbox>}
    </div>
  );
}
const branchProblem = (branch: Branch, decision: boolean) => (!branch.to ? 'Step is required.' : decision && !branch.label?.trim() ? 'Answer is required.' : conditionProblem(branch.when));
const cleanBranch = (b: Branch): Branch => { const { when, ...rest } = b; const only = cleanConditions(when); return only ? { ...rest, when: only } : rest; };

/** Opened from the chart by clicking an arrow or by joining two steps. */
export function BranchModal({ target, onClose }: { target: { step: string; index: number } | null; onClose: () => void }) {
  const { body, savePart, readOnly } = useEditor(); const { message } = App.useApp(); const step = target ? body.steps.find((s) => s.key === target.step) : undefined;
  const [branch, setBranch] = useState<Branch | null>(null); const [busy, setBusy] = useState(false); const [check, setCheck] = useState(false);
  useEffect(() => { setBranch(step && target ? step.next[target.index] ?? null : null); setCheck(false); }, [target]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!target || !step || !branch) return null;
  const decision = step.kind === 'decision' || Boolean(step.exclusive);
  const save = async (next: Branch[], done: string) => { setBusy(true); const ok = await savePart('steps', { ...step, next }); setBusy(false); if (ok) { message.success(done); onClose(); } };
  const keep = () => { setCheck(true); if (!branchProblem(branch, decision)) void save(step.next.map((b, i) => (i === target.index ? cleanBranch(branch) : b)), 'Arrow saved'); };
  return (
    <Modal open width={640} title={readOnly ? 'Arrow' : 'Edit arrow'} onCancel={onClose} destroyOnHidden
      footer={readOnly ? <Button onClick={onClose}>Close</Button> : <div className="wfb-foot"><Button danger loading={busy} onClick={() => void save(step.next.filter((_, i) => i !== target.index), 'Arrow removed')}>Remove arrow</Button><span /><Button onClick={onClose}>Cancel</Button><Button type="primary" loading={busy} onClick={keep}>Save arrow</Button></div>}>
      <Form layout="vertical" component="div" disabled={readOnly}><Facts items={[['From', step.title]]} /><BranchFields branch={branch} onChange={setBranch} from={step.key} decision={decision} check={check} /></Form>
    </Modal>
  );
}

/** A part of the step: its name and what is set, which opens in place. */
function PartFold({ title, summary, open, onOpen, wrong, children }: { title: string; summary: ReactNode; open: boolean; onOpen: (open: boolean) => void; wrong?: boolean; children: ReactNode }) {
  return <section className={`pg-fold${wrong ? ' is-wrong' : ''}`}><button type="button" aria-expanded={open} onClick={() => onOpen(!open)}><b>{title}</b><span>{!open && summary}</span><Icon name={open ? 'up' : 'down'} size={12} /></button>{open && <div className="wfb-part">{children}</div>}</section>;
}

/** What is still missing in a step, with the part where it is. */
function stepProblem(step: StepDef): { part: Part | null; text: string } | null {
  const c = step.completion; const d = step.deadline; const decision = step.kind === 'decision' || Boolean(step.exclusive); const at = (part: Part | null, text: string | null) => (text ? { part, text } : null);
  if (!step.title.trim()) return { part: null, text: 'Title is required.' };
  if (!step.phase) return { part: null, text: 'Phase is required.' };
  if (!step.lane) return { part: null, text: 'Lane is required.' };
  const finish = c.mode === 'record_event' ? (c.event?.object ? conditionProblem(c.event.conditions) : 'Record type is required.') : c.mode === 'field_value' ? (c.field?.conditions.length ? conditionProblem(c.field) : 'At least one condition is required.') : c.mode === 'form_signed' && !c.form ? 'Form is required.' : (step.evidence ?? []).some((e) => !e.label.trim()) ? 'Every proof needs a name.' : (step.evidence ?? []).some((e) => e.type === 'choices' && !e.picklist) ? 'List is required.' : null;
  const lead = d && (d.clock !== undefined ? (!d.clock ? 'Deadline is required.' : (d.variants ?? []).map((v) => (!v.clock ? 'Deadline is required.' : !v.when.conditions.length ? 'At least one condition is required.' : conditionProblem(v.when))).find(Boolean)) : lengthProblem(d));
  return at('finish', finish) ?? at('deadline', lead ?? (step.escalation && !step.escalation.to ? 'Person to tell is required.' : null)) ?? at('next', step.next.map((b) => branchProblem(b, decision)).find(Boolean) ?? null)
    ?? at('actions', actionsProblem(step.onEnter) ?? actionsProblem(step.onComplete)) ?? at('source', (step.source.citations ?? []).some((x) => !x.text.trim()) ? 'Every quote needs its text.' : null) ?? at('more', conditionProblem(step.entryConditions));
}

export function StepPanel({ state, onClose }: { state: { key: string | null; preset?: Partial<StepDef> } | null; onClose: () => void }) {
  const editor = useEditor(); const { body, options, readOnly, subject, definition, aliases, words } = editor; const { message, modal } = App.useApp();
  const existing = state?.key ? body.steps.find((s) => s.key === state.key) : undefined; const creating = Boolean(state && !state.key);
  const [step, setStep] = useState<StepDef | null>(null); const [dirty, setDirty] = useState(false); const [busy, setBusy] = useState(false); const [check, setCheck] = useState(false); const [open, setOpen] = useState<Part[]>([]);
  const approvals = useQuery({ queryKey: ['approvals', 'processes', subject], queryFn: () => api<{ processes: ApprovalProcess[] }>(`/api/approvals/processes?object=${subject}`), enabled: Boolean(state), staleTime: 60_000 });
  useEffect(() => {
    if (!state) { setStep(null); return; }
    setStep(existing ? structuredClone(existing) : blankStep(body, state.preset)); setDirty(false); setCheck(false); setOpen([]);
  }, [state]); // eslint-disable-line react-hooks/exhaustive-deps
  const usedBy = useMemo(() => (step ? body.steps.filter((s) => s.next.some((b) => b.to === step.key)) : []), [body.steps, step]);
  if (!state || !step) return <Drawer open={false} />;

  const set = (patch: Partial<StepDef>) => { setStep((current) => (current ? { ...current, ...patch } : current)); setDirty(true); };
  const decision = step.kind === 'decision' || Boolean(step.exclusive); const completion = step.completion; const deadline = step.deadline; const source = step.source; const event = completion.event;
  const setCompletion = (patch: Partial<Completion>) => set({ completion: { ...completion, ...patch } }); const setEvent = (patch: Partial<NonNullable<Completion['event']>>) => setCompletion({ event: { object: '', on: 'any', ...event, ...patch } });
  const setDeadline = (patch: Partial<DeadlineDef>) => set({ deadline: { ...deadline, ...patch } }); const setSource = (patch: Partial<StepDef['source']>) => set({ source: { ...source, ...patch } });
  const setTask = (patch: NonNullable<StepDef['task']>) => set({ task: { ...step.task, ...patch } });
  const way: 'none' | 'clock' | 'own' = !deadline ? 'none' : deadline.clock !== undefined ? 'clock' : 'own'; const clock = deadline?.clock ? body.clocks.find((c) => c.key === deadline.clock) : undefined;
  const people = body.responsibilities.map((r) => ({ value: r.key, label: r.label })); const clocks = body.clocks.map((c) => ({ value: c.key, label: `${c.name}${c.confirmed ? '' : ' (not confirmed)'}` })); const problem = check ? stepProblem(step) : null;
  const guidance = step.guidance as unknown as Record<string, unknown> | string | undefined; const note = typeof guidance === 'string' ? guidance : typeof guidance?.note === 'string' ? guidance.note : '';
  const told = typeof guidance === 'object' && guidance ? ([['who', 'Who'], ['personDoes', 'A person does'], ['platformDoes', 'The software does'], ['inputs', 'Needs'], ['outputs', 'Gives']] as const).flatMap(([key, label]): Array<[string, string]> => { const v = guidance[key]; const text = Array.isArray(v) ? v.join(' ') : typeof v === 'string' ? v : ''; return text ? [[label, text]] : []; }) : [];
  const makesTask = !step.informational && !step.routine && Boolean(step.role) && !['auto', 'timer'].includes(completion.mode); const automatic = (step.onEnter?.length ?? 0) + (step.onComplete?.length ?? 0);
  const linkFields = (options?.objects.find((o) => o.key === event?.object)?.fields ?? []).filter((f) => f.type === 'lookup'); const documents = Object.entries((body.sources ?? {}) as Record<string, { publisher?: string; title?: string }>).map(([value, d]) => ({ value, label: [d.publisher, d.title].filter(Boolean).join(': ') || 'A document without a title' }));

  const close = () => { if (!dirty || readOnly) return onClose(); modal.confirm({ title: 'Discard changes?', content: 'What you changed in this step is lost.', okText: 'Discard changes', cancelText: 'Keep editing', onOk: onClose }); };
  const clean = (input: StepDef): StepDef => {
    const out: StepDef = { ...input, title: input.title.trim(), next: input.next.map(cleanBranch), onEnter: cleanActions(input.onEnter ?? []), onComplete: cleanActions(input.onComplete ?? []), entryConditions: cleanConditions(input.entryConditions) };
    for (const key of ['evidence', 'reminders', 'onEnter', 'onComplete', 'alsoInvolves'] as const) if (!out[key]?.length) delete out[key];
    if (out.deadline && !out.deadline.variants?.length) { out.deadline = { ...out.deadline }; delete out.deadline.variants; }
    for (const key of Object.keys(out) as Array<keyof StepDef>) if (out[key] === undefined || out[key] === null) delete out[key];
    return out;
  };
  const save = async () => {
    setCheck(true); const wrong = stepProblem(step);
    if (wrong) { if (wrong.part) setOpen((o) => [...new Set([...o, wrong.part!])]); message.error(wrong.text); return; }
    const next = clean(step);
    if (creating) {
      next.key = makeKey(next.title, body.steps.map((s) => s.key)); const inPhase = body.steps.filter((s) => s.phase === next.phase);
      if (!next.layout) next.layout = { col: Math.max(-1, ...inPhase.filter((s) => s.lane === next.lane).map((s) => s.layout?.col ?? 0)) + 1, row: 0 };
    }
    if (next.evidence) { const taken = next.evidence.map((e) => e.key).filter(Boolean); next.evidence = next.evidence.map((e) => { if (e.key) return e; const key = makeKey(e.label, taken, 'e'); taken.push(key); return { ...e, key }; }); }
    setBusy(true); const ok = await editor.savePart('steps', next); setBusy(false);
    if (ok) { message.success(creating ? 'Step added' : 'Step saved'); setDirty(false); onClose(); }
  };
  const remove = () => modal.confirm({
    title: `Delete “${step.title}”?`, okText: 'Delete step', okButtonProps: { danger: true },
    content: <>{usedBy.length > 0 && <p>{count(usedBy.length, 'step')} {usedBy.length === 1 ? 'leads' : 'lead'} here and will not any more: {usedBy.slice(0, 4).map((s) => `“${s.title}”`).join(', ')}{usedBy.length > 4 ? ' and others' : ''}.</p>}<p>{definition.running > 0 ? 'Cases on their way keep the version they started on.' : 'It is removed from the draft only.'}</p></>,
    onOk: async () => { if (await editor.removePart('steps', step.key)) { message.success('Step deleted'); onClose(); } },
  });
  const part = (key: Part, title: string, summary: ReactNode, children: ReactNode) => <PartFold title={title} summary={summary} wrong={problem?.part === key} open={open.includes(key)} onOpen={(yes) => setOpen((o) => (yes ? [...o, key] : o.filter((k) => k !== key)))}>{children}</PartFold>;
  const bad = (yes: boolean, text: string) => (check && yes ? { validateStatus: 'error' as const, help: text } : {});

  const finish = <>
    <Form.Item label="Finished when" required><Select value={completion.mode} onChange={(mode) => setCompletion({ mode, ...(mode === 'record_event' && !event ? { event: { object: '', on: 'any' } } : {}) })} options={(options?.completionModes ?? []).map((m) => ({ value: m.key as Completion['mode'], label: m.label }))} /></Form.Item>
    {completion.mode === 'record_event' && <>
      <div className="au-two">
        <Form.Item label="Record type" required {...bad(!event?.object, 'Record type is required.')}><Select placeholder="Record type" value={event?.object || undefined} onChange={(object: string) => setCompletion({ event: { on: event?.on ?? 'any', object } })} options={(options?.objects ?? []).map((o) => ({ value: o.key, label: o.label }))} showSearch={{ optionFilterProp: 'label' }} /></Form.Item>
        <Form.Item label="What happens to it" required><Select value={event?.on ?? 'any'} onChange={(on) => setEvent({ on })} options={[{ value: 'created', label: 'It is added' }, { value: 'updated', label: 'It is changed' }, { value: 'any', label: 'It is added or changed' }]} /></Form.Item>
      </div>
      {linkFields.length > 0 && <Form.Item label="Tied to the case by" required><Select value={event?.link ?? ''} onChange={(link: string) => setEvent({ link: link || undefined })} showSearch={searchBox(linkFields.length + 2)} options={[{ value: '', label: `The ${words.typeName(subject).toLowerCase()} it belongs to` }, { value: 'member', label: 'The same member' }, ...linkFields.map((f) => ({ value: f.key, label: `Its field “${f.label}”` }))]} /></Form.Item>}
      {event?.object && <Form.Item label="Only if"><ConditionEditor own object={event.object} value={event.conditions} disabled={readOnly} check={check} onChange={(conditions) => setEvent({ conditions })} emptyText="Any such record" /></Form.Item>}
    </>}
    {completion.mode === 'field_value' && <Form.Item label="Condition" required {...bad(!completion.field?.conditions.length, 'At least one condition is required.')}><ConditionEditor object={subject} aliases={aliases} value={completion.field} disabled={readOnly} check={check} allowChanged={false} onChange={(field) => setCompletion({ field })} emptyText="No condition" /></Form.Item>}
    {completion.mode === 'form_signed' && <Form.Item label="Form" required {...bad(!completion.form, 'Form is required.')} extra="A person signs it. The software never signs."><FormSelect value={completion.form} onChange={(form) => setCompletion({ form })} /></Form.Item>}
    {!['manual', 'auto'].includes(completion.mode) && <Form.Item className="wfb-tick"><Checkbox checked={Boolean(completion.allowManual)} onChange={(e) => setCompletion({ allowManual: e.target.checked || undefined })}>A person may also mark it as done</Checkbox></Form.Item>}
    {decision && Boolean(approvals.data?.processes.length || completion.approval) && <Form.Item label="Approval"><Select allowClear placeholder="None" value={completion.approval} onChange={(approval?: string) => setCompletion({ approval })} options={(approvals.data?.processes ?? []).map((p) => ({ value: p.key, label: p.name }))} /></Form.Item>}
    <Form.Item label="Proof asked for" className="wfb-last"><Lines<EvidenceDef> name="proof" readOnly={readOnly} items={step.evidence ?? []} onChange={(evidence) => set({ evidence })} addLabel="Add proof" empty="None" add={() => ({ key: '', label: '', type: 'text', required: true })} render={(item, update) => (
      <div className="au-two">
        <Form.Item label="Name" required {...bad(!item.label.trim(), 'Name is required.')}><Input maxLength={200} value={item.label} onChange={(e) => update({ ...item, label: e.target.value })} /></Form.Item>
        <Form.Item label="Kind" required><Select value={item.type} onChange={(type) => update({ ...item, type, picklist: type === 'choices' ? item.picklist : undefined })} options={EVIDENCE} /></Form.Item>
        {item.type === 'choices' && <Form.Item label="List" required {...bad(!item.picklist, 'List is required.')}><Select placeholder="List" value={item.picklist} onChange={(picklist: string) => update({ ...item, picklist })} options={(options?.picklists ?? []).map((p) => ({ value: p.key, label: p.label }))} showSearch={{ optionFilterProp: 'label' }} /></Form.Item>}
        <Checkbox checked={item.required} onChange={(e) => update({ ...item, required: e.target.checked })}>Required to finish the step</Checkbox>
      </div>)} /></Form.Item>
  </>;

  const due = <>
    <Form.Item label="Deadline" required><Choose label="Deadline" value={way} onChange={(v) => set({ deadline: v === 'none' ? undefined : v === 'clock' ? { clock: '', variants: deadline?.variants } : { amount: 1, unit: 'business_days', direction: 'after', anchor: { type: 'step_available' }, label: 'AGENCY', text: '', confirmed: true } })} options={[{ value: 'none', label: 'None' }, { value: 'clock', label: 'One from the list' }, { value: 'own', label: 'Its own' }]} /></Form.Item>
    {way === 'clock' && <>
      <Form.Item label="Which deadline" required {...bad(!deadline?.clock, 'Deadline is required.')} extra={clock && `${ruleWords(clock, editor)}. Source: ${sourceWords([clock.label])}.${clock.party === 'plan' ? ' The health plan keeps it.' : clock.party === 'state' ? ' The state keeps it.' : ''}${clock.confirmed ? '' : ' Not confirmed, so staff get a reminder in place of a due date.'}`}><Select placeholder="Deadline" value={deadline?.clock || undefined} onChange={(c: string) => setDeadline({ clock: c })} options={clocks} showSearch={searchBox(clocks.length)} /></Form.Item>
      <Form.Item label="Another deadline when"><Lines<NonNullable<DeadlineDef['variants']>[number]> name="exception" readOnly={readOnly} items={deadline?.variants ?? []} onChange={(variants) => setDeadline({ variants })} addLabel="Add exception" empty="No exceptions" add={() => ({ when: NOBODY, clock: '' })} render={(item, update) => <>
        <Form.Item label="When" required {...bad(!item.when.conditions.length, 'At least one condition is required.')}><ConditionEditor object={subject} aliases={aliases} value={item.when} disabled={readOnly} check={check} allowChanged={false} onChange={(when) => update({ ...item, when: when ?? NOBODY })} emptyText="No condition" /></Form.Item>
        <Form.Item label="Deadline" required {...bad(!item.clock, 'Deadline is required.')}><Select placeholder="Deadline" value={item.clock || undefined} onChange={(c: string) => update({ ...item, clock: c })} options={clocks} showSearch={searchBox(clocks.length)} /></Form.Item>
      </>} /></Form.Item>
    </>}
    {way === 'own' && deadline && <>
      <LengthFields value={deadline} onChange={(patch) => setDeadline(patch as Partial<DeadlineDef>)} skipStep={step.key} check={check} />
      <SourceFields single labels={[deadline.label ?? 'AGENCY']} onLabels={([label]) => setDeadline({ label })} confirmed={deadline.confirmed !== false} onConfirmed={(confirmed) => setDeadline({ confirmed })} />
      <Form.Item label="Rule in the source’s words"><Input.TextArea autoSize={{ minRows: 2, maxRows: 5 }} maxLength={1000} value={deadline.text ?? ''} onChange={(e) => setDeadline({ text: e.target.value })} /></Form.Item>
    </>}
    {way !== 'none' && <>
      <Form.Item label="Remind this many days before" extra="Empty uses the agency’s usual reminders."><DaysInput label="Remind this many days before" value={step.reminders} onChange={(reminders) => set({ reminders })} /></Form.Item>
      <Form.Item className={step.escalation ? 'wfb-tick' : 'wfb-last'}><Checkbox checked={Boolean(step.escalation)} onChange={(e) => set({ escalation: e.target.checked ? { afterDays: 1, to: body.responsibilities.find((r) => r.key === 'supervisor')?.key ?? '' } : undefined })}>Tell somebody when it is late</Checkbox></Form.Item>
      {step.escalation && <div className="au-two">
        <Form.Item label="Who is told" required {...bad(!step.escalation.to, 'Who is told is required.')}><Select placeholder="Responsibility" value={step.escalation.to || undefined} onChange={(to: string) => set({ escalation: { ...step.escalation!, to } })} options={people} showSearch={searchBox(people.length)} /></Form.Item>
        <Form.Item label="Days after the due date" required><InputNumber min={0} max={365} precision={0} value={step.escalation.afterDays} onChange={(n) => set({ escalation: { ...step.escalation!, afterDays: n ?? 0 } })} /></Form.Item>
      </div>}
    </>}
  </>;

  const next = <>
    <Lines<Branch> name={decision ? 'answer' : 'arrow'} readOnly={readOnly} items={step.next} onChange={(n) => set({ next: n })} addLabel={decision ? 'Add answer' : 'Add next step'} empty={step.ends ? 'Nothing: it ends here' : 'Nothing yet'} add={() => ({ to: '', kind: 'flow' })} render={(b, update) => <BranchFields branch={b} onChange={update} from={step.key} decision={decision} check={check} />} />
    <Form.Item label="At the end of this step" required className="wfb-gap"><Choose label="At the end of this step" value={step.ends ?? 'on'} onChange={(v) => set({ ends: v === 'on' ? undefined : v as StepDef['ends'] })} options={[{ value: 'on', label: 'The case goes on' }, { value: 'phase', label: 'The phase ends' }, { value: 'instance', label: 'The workflow ends' }]} /></Form.Item>
    {!decision && <Checkbox checked={Boolean(step.exclusive)} onChange={(e) => set({ exclusive: e.target.checked || undefined })}>Only one of the next steps is taken</Checkbox>}
    {usedBy.length > 0 && <Form.Item label="Leads here" className="wfb-gap wfb-last"><ul className="wfb-links">{usedBy.map((s) => <li key={s.key}><button type="button" className="au-link-button" onClick={() => { if (dirty) message.info('Save this step first.'); else editor.openStep(s.key); }}>{s.title}</button></li>)}</ul></Form.Item>}
  </>;

  const actions = <>
    <Form.Item label="When the step is ready"><ActionsEditor object={subject} aliases={aliases} value={step.onEnter ?? []} onChange={(onEnter) => set({ onEnter })} context="step" responsibilities={body.responsibilities} disabled={readOnly} check={check} /></Form.Item>
    <Form.Item label="When the step is finished" className="wfb-last"><ActionsEditor object={subject} aliases={aliases} value={step.onComplete ?? []} onChange={(onComplete) => set({ onComplete })} context="step" responsibilities={body.responsibilities} disabled={readOnly} check={check} /></Form.Item>
  </>;

  const whyNoTask = !step.role ? 'None, because nobody is responsible' : 'None for a step that passes by itself or is only shown'; const taskOn = step.task?.create !== false;
  const task = !makesTask ? <p className="au-note">{whyNoTask}</p> : <>
    <Form.Item className="wfb-tick"><Checkbox checked={taskOn} onChange={(e) => setTask({ create: e.target.checked })}>Create a task when the step is ready</Checkbox></Form.Item>
    {taskOn && <>
      <Form.Item label="Subject" extra={step.task?.subject ? undefined : `Empty uses “${step.kind === 'decision' ? 'Decide: ' : ''}${step.title || 'the title of the step'}”.`}><FieldText object={subject} aliases={aliases} label="Subject" value={step.task?.subject} onChange={(v) => setTask({ subject: v || undefined })} disabled={readOnly} /></Form.Item>
      <div className="au-two">
        <Form.Item label="Type"><PicklistInput picklist="task_type" value={step.task?.taskType} onChange={(v) => setTask({ taskType: (v as string | null) ?? undefined })} /></Form.Item>
        <Form.Item label="Priority"><PicklistInput picklist="priority" value={step.task?.priority} onChange={(v) => setTask({ priority: (v as string | null) ?? undefined })} /></Form.Item>
      </div>
    </>}
  </>;

  const from = <>
    <SourceFields labels={source.labels} onLabels={(labels) => setSource({ labels })} confirmed={source.confirmed} onConfirmed={(confirmed) => setSource({ confirmed, ...(confirmed ? { labels: source.labels.filter((l) => l !== 'TV') } : {}) })} />
    <Form.Item label="Quotes"><Lines<StepDef['source']['citations'][number]> name="quote" readOnly={readOnly} items={source.citations} onChange={(citations) => setSource({ citations })} addLabel="Add quote" empty="None" add={() => ({ label: source.labels.find((l) => l !== 'TV') ?? 'AGENCY', text: '' })} render={(item, update) => <>
      <Form.Item label="Who says it"><Input maxLength={200} value={item.by ?? ''} onChange={(e) => update({ ...item, by: e.target.value || undefined })} /></Form.Item>
      <Form.Item label="Text" required {...bad(!item.text.trim(), 'Text is required.')}><Input.TextArea autoSize={{ minRows: 2, maxRows: 6 }} value={item.text} onChange={(e) => update({ ...item, text: e.target.value })} /></Form.Item>
    </>} /></Form.Item>
    {(documents.length > 0 || source.sources.length > 0) && <Form.Item label="Documents"><Select mode="multiple" placeholder="Documents" value={source.sources} onChange={(sources: string[]) => setSource({ sources })} options={[...documents, ...source.sources.filter((s) => !documents.some((d) => d.value === s)).map((s) => ({ value: s, label: 'A document that is not on the list' }))]} showSearch={{ optionFilterProp: 'label' }} /></Form.Item>}
    <Form.Item label="Questions to settle"><Lines<string> name="question" readOnly={readOnly} items={source.openItems ?? []} onChange={(openItems) => setSource({ openItems: openItems.length ? openItems : undefined })} addLabel="Add question" empty="None" add={() => ''} render={(item, update) => <Input.TextArea aria-label="Question" autoSize={{ minRows: 1, maxRows: 4 }} value={item} onChange={(e) => update(e.target.value)} />} /></Form.Item>
  </>;

  const more = <>
    <Form.Item label="The step waits until"><ConditionEditor object={subject} aliases={aliases} value={step.entryConditions} disabled={readOnly} check={check} allowChanged={false} onChange={(entryConditions) => set({ entryConditions })} emptyText="It never waits" /></Form.Item>
    <Form.Item label="Also involved"><Select mode="multiple" placeholder="Responsibilities" value={step.alsoInvolves ?? []} onChange={(alsoInvolves: string[]) => set({ alsoInvolves })} options={people.filter((r) => r.value !== step.role)} showSearch={{ optionFilterProp: 'label' }} /></Form.Item>
    <Form.Item label="Name shown for the responsible person" extra="Empty uses the name of the responsibility."><Input maxLength={200} value={step.roleLabel ?? ''} onChange={(e) => set({ roleLabel: e.target.value || undefined })} /></Form.Item>
    <Form.Item label="Help for staff"><Input.TextArea autoSize={{ minRows: 2, maxRows: 8 }} value={note} onChange={(e) => set({ guidance: { ...(typeof guidance === 'object' ? guidance : {}), note: e.target.value } as unknown as StepDef['guidance'] })} /></Form.Item>
    {told.length > 0 && <Facts items={told} />}
    <Form.Item label="Good practice" className="wfb-gap"><Input.TextArea autoSize={{ minRows: 2, maxRows: 6 }} value={source.bestPractice ?? ''} onChange={(e) => setSource({ bestPractice: e.target.value || undefined })} /></Form.Item>
    <div className="wfb-ticks">
      <Checkbox checked={Boolean(source.humanSignature)} onChange={(e) => setSource({ humanSignature: e.target.checked || undefined })}>A person must sign here</Checkbox>
      <Checkbox checked={Boolean(step.informational)} onChange={(e) => set({ informational: e.target.checked || undefined })}>Only shown on the chart, never work</Checkbox>
      <Checkbox checked={Boolean(step.routine)} onChange={(e) => set({ routine: e.target.checked || undefined })}>Standing work that is listed and not marked as done</Checkbox>
    </div>
  </>;

  const evidence = step.evidence?.length ?? 0; const extras = [step.entryConditions?.conditions.length && 'Waits for a condition', step.alsoInvolves?.length && `${count(step.alsoInvolves.length, 'other')} involved`, source.humanSignature && 'A person signs', step.informational && 'Only shown', step.routine && 'Standing work', (note || told.length) && 'Help for staff'].filter(Boolean).join(', ');
  const dueSummary = way === 'none' ? 'None' : <>{way === 'clock' ? clock?.name ?? 'Not chosen' : ruleWords(deadline!, editor)}{((clock && !clock.confirmed) || (way === 'own' && deadline!.confirmed === false)) && <> <NotConfirmed /></>}</>;
  const titles = new Map(body.steps.map((s) => [s.key, s.title]));
  return (
    <Drawer open size={640} className="ss-form-drawer" onClose={close} destroyOnHidden mask={{ closable: !dirty || readOnly }} title={creating ? 'Add step' : readOnly ? 'Step' : 'Edit step'}
      extra={!creating && !readOnly && existing && <Dropdown trigger={['click']} menu={{ items: [{ key: 'delete', label: 'Delete step', danger: true, onClick: remove }] }}><Button type="text" icon={<Icon name="more" />} aria-label="Step actions" /></Dropdown>}
      footer={<div className="ss-drawer-footer">{readOnly ? <Button onClick={onClose}>Close</Button> : <><Button onClick={close}>Cancel</Button><Button type="primary" loading={busy} disabled={!creating && !dirty} onClick={() => void save()}>{creating ? 'Add step' : 'Save step'}</Button></>}</div>}>
      {!creating && !existing ? <Nothing title="This step is not in this version" /> : (
        <Form layout="vertical" component="div" disabled={readOnly}>
          <Form.Item label="Title" required htmlFor="wfb-step-title" {...bad(!step.title.trim(), 'Title is required.')}><Input id="wfb-step-title" maxLength={300} autoFocus={creating} value={step.title} onChange={(e) => set({ title: e.target.value })} /></Form.Item>
          <Form.Item label="Description" htmlFor="wfb-step-description"><Input.TextArea id="wfb-step-description" autoSize={{ minRows: 2, maxRows: 12 }} maxLength={5000} value={step.description} onChange={(e) => set({ description: e.target.value })} /></Form.Item>
          <div className="au-two">
            <Form.Item label="Type" required><Select value={step.kind} onChange={(kind) => set({ kind })} options={(Object.keys(KIND_WORDS) as StepDef['kind'][]).map((k) => ({ value: k, label: KIND_WORDS[k] }))} /></Form.Item>
            <Form.Item label="Phase" required {...bad(!step.phase, 'Phase is required.')}><Select value={step.phase || undefined} onChange={(phase: string) => set({ phase })} options={[...body.phases].sort((a, b) => a.n - b.n).map((p) => ({ value: p.key, label: `${p.n}. ${p.title}` }))} showSearch={searchBox(body.phases.length)} /></Form.Item>
            <Form.Item label="Lane" required {...bad(!step.lane, 'Lane is required.')}><Select value={step.lane || undefined} onChange={(lane: string) => set({ lane })} options={body.lanes.map((l) => ({ value: l.key, label: l.name }))} showSearch={searchBox(body.lanes.length)} /></Form.Item>
            <Form.Item label="Responsible" extra={!step.role && !step.informational && completion.mode === 'manual' ? 'Without one, the step makes no task.' : undefined}><Select allowClear placeholder="Nobody" value={step.role} onChange={(role?: string) => set({ role })} options={people} showSearch={searchBox(people.length)} /></Form.Item>
          </div>
          <div className="pg-folds">
            {part('finish', 'Finished when', `${completionWords(step, editor)}${evidence ? `, with ${count(evidence, 'proof')}` : ''}`, finish)}
            {part('deadline', 'Deadline', dueSummary, due)}
            {part('next', 'Next', step.next.length ? step.next.slice(0, 3).map((b) => `${b.label ? `${b.label}: ` : ''}${titles.get(b.to) ?? 'not chosen'}`).join(', ') + (step.next.length > 3 ? ` and ${step.next.length - 3} more` : '') : step.ends === 'instance' ? 'The workflow ends' : step.ends === 'phase' ? 'The phase ends' : 'Nothing yet', next)}
            {part('actions', 'Automatic actions', automatic ? [...(step.onEnter ?? []), ...(step.onComplete ?? [])].slice(0, 2).map((a) => words.action(subject, a)).join('. ') + (automatic > 2 ? ` and ${automatic - 2} more` : '') : 'None', actions)}
            {part('task', 'Task', !makesTask ? whyNoTask : taskOn ? 'Created when the step is ready' : 'None', task)}
            {part('source', 'Source', <>{sourceWords(source.labels)}{!source.confirmed && <> <NotConfirmed /></>}</>, from)}
            {part('more', 'More settings', extras || 'None set', more)}
          </div>
        </Form>
      )}
    </Drawer>
  );
}

function FormSelect({ value, onChange }: { value?: string; onChange: (form: string) => void }) {
  const { options, readOnly } = useEditor(); const forms = options?.forms ?? []; const groups = [...new Set(forms.map((f) => f.group))].map((g) => ({ label: g, options: forms.filter((f) => f.group === g).map((f) => ({ value: f.key, label: f.name })) }));
  const list = value && !forms.some((f) => f.key === value) ? [...groups, { label: 'Not in use', options: [{ value, label: 'A form that no longer exists' }] }] : groups;
  return <Select placeholder="Form" value={value} onChange={onChange} options={list} showSearch={searchBox(forms.length)} disabled={readOnly} />;
}
