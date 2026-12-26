// The phases of a workflow side by side, each with its steps. A step is dragged to another phase or onto another step to stand before it; the menu of the step does the same.
import { DndContext, PointerSensor, useDraggable, useDroppable, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import { App, Button, Drawer, Dropdown, Form, Input, InputNumber, Select } from 'antd';
import { useState } from 'react';
import { count } from '../../../lib/format';
import { Choose, searchBox } from '../../../ui/Choose';
import { Icon } from '../../../ui/Icon';
import { Status } from '../../../ui/Page';
import { cleanConditions, ConditionEditor, conditionProblem, useFieldChoices } from '../shared/ConditionEditor';
import { GONE } from '../shared/words';
import type { PhaseDef, PhaseTrigger, StepDef, WorkflowBody } from '../types';
import { Lines } from './fields';
import { KIND_WORDS, makeKey, MODE_WORDS, useEditor } from './model';

export const newPhase = (body: WorkflowBody): PhaseDef => ({ key: '', n: body.phases.length + 1, title: '', mode: 'once', entry: [] });

function moveStep(body: WorkflowBody, key: string, phase: string, beforeKey: string | null): WorkflowBody {
  const step = body.steps.find((s) => s.key === key); if (!step) return body;
  const rest = body.steps.filter((s) => s.key !== key); const moved: StepDef = step.phase === phase ? step : { ...step, phase, layout: undefined };
  let index = beforeKey ? rest.findIndex((s) => s.key === beforeKey) : -1;
  if (index < 0) { index = rest.reduce((last, s, i) => (s.phase === phase ? i : last), -1) + 1; if (index === 0) index = rest.length; }
  // A phase can no longer start at a step that left it.
  const phases = step.phase === phase ? body.phases : body.phases.map((p) => (p.key === step.phase && p.entry.includes(key) ? { ...p, entry: p.entry.filter((k) => k !== key) } : p));
  return { ...body, steps: [...rest.slice(0, index), moved, ...rest.slice(index)], phases };
}

function Card({ step, index, total }: { step: StepDef; index: number; total: number }) {
  const editor = useEditor(); const { body, readOnly } = editor; const { setNodeRef: dragRef, listeners, isDragging } = useDraggable({ id: step.key, disabled: readOnly }); const { setNodeRef: dropRef, isOver } = useDroppable({ id: `step:${step.key}`, disabled: readOnly });
  const who = step.roleLabel ?? body.responsibilities.find((r) => r.key === step.role)?.label; const inPhase = body.steps.filter((s) => s.phase === step.phase); const first = body.phases.find((p) => p.key === step.phase)?.entry.includes(step.key);
  const shift = (by: number) => { const target = inPhase[index + by]; if (target) void editor.saveBody(moveStep(body, step.key, step.phase, by < 0 ? target.key : inPhase[index + 2]?.key ?? null)); };
  return (
    <li ref={dropRef} className={isOver ? 'is-over' : undefined}>
      <div ref={dragRef} className={`wfb-card${isDragging ? ' is-dragged' : ''}`}>
        <button type="button" {...listeners} onClick={() => editor.openStep(step.key)}><b>{step.title}</b><span>{[KIND_WORDS[step.kind], who, first && 'First step'].filter(Boolean).join(' · ')}</span>{!step.source.confirmed && <Status tone="warn">Not confirmed</Status>}</button>
        {!readOnly && <Dropdown trigger={['click']} menu={{ items: [
          { key: 'up', label: 'Move up', disabled: index === 0, onClick: () => shift(-1) }, { key: 'down', label: 'Move down', disabled: index >= total - 1, onClick: () => shift(1) },
          ...(body.phases.length > 1 ? [{ key: 'to', label: 'Move to phase', children: [...body.phases].sort((a, b) => a.n - b.n).filter((p) => p.key !== step.phase).map((p) => ({ key: `to-${p.key}`, label: `${p.n}. ${p.title}`, onClick: () => void editor.saveBody(moveStep(body, step.key, p.key, null)) })) }] : []),
        ] }}><Button type="text" icon={<Icon name="more" />} aria-label={`Actions for ${step.title}`} /></Dropdown>}
      </div>
    </li>
  );
}

function Column({ phase, steps, index, total, onEdit }: { phase: PhaseDef; steps: StepDef[]; index: number; total: number; onEdit: () => void }) {
  const editor = useEditor(); const { body, readOnly } = editor; const { setNodeRef, isOver } = useDroppable({ id: `phase:${phase.key}`, disabled: readOnly }); const all = body.steps.filter((s) => s.phase === phase.key);
  const shift = (by: number) => { const sorted = [...body.phases].sort((a, b) => a.n - b.n); const [one] = sorted.splice(index, 1); sorted.splice(index + by, 0, one!); void editor.saveBody({ ...body, phases: sorted.map((p, i) => ({ ...p, n: i + 1 })) }); };
  return (
    <section ref={setNodeRef} className={`wfb-phase${isOver ? ' is-over' : ''}`}>
      <header><button type="button" onClick={onEdit}><b>{phase.n}. {phase.title}</b><span>{count(all.length, 'step')} · {MODE_WORDS[phase.mode]}</span></button>
        {!readOnly && <Dropdown trigger={['click']} menu={{ items: [{ key: 'edit', label: 'Edit phase', onClick: onEdit }, { key: 'left', label: 'Move earlier', disabled: index === 0, onClick: () => shift(-1) }, { key: 'right', label: 'Move later', disabled: index === total - 1, onClick: () => shift(1) }] }}><Button type="text" icon={<Icon name="more" />} aria-label={`Actions for phase ${phase.title}`} /></Dropdown>}</header>
      {steps.length ? <ul>{steps.map((s) => <Card key={s.key} step={s} index={all.indexOf(s)} total={all.length} />)}</ul> : <p className="l-quiet l-plain">{all.length ? 'No steps found' : 'No steps'}</p>}
      {!readOnly && <Button type="text" icon={<Icon name="plus" />} onClick={() => editor.newStep({ phase: phase.key })}>Add step</Button>}
    </section>
  );
}

const triggerProblem = (t: PhaseTrigger) => (t.type === 'record_event' ? (t.event?.object ? conditionProblem(t.event.conditions) : 'Record type is required.') : t.path ? conditionProblem(t.conditions) : 'Date field is required.');
const cleanTrigger = (t: PhaseTrigger): PhaseTrigger => {
  if (t.type === 'record_event') { const { conditions, ...event } = t.event!; const only = cleanConditions(conditions); return { type: t.type, event: only ? { ...event, conditions: only } : event }; }
  const only = cleanConditions(t.conditions); return { type: t.type, path: t.path, ...(t.clock ? { clock: t.clock } : t.offsetDays ? { offsetDays: t.offsetDays } : {}), ...(only ? { conditions: only } : {}) };
};

function TriggerFields({ value, onChange, check }: { value: PhaseTrigger; onChange: (t: PhaseTrigger) => void; check: boolean }) {
  const { body, options, subject, aliases, readOnly, words } = useEditor(); const dates = useFieldChoices(subject, aliases, (f) => f.type === 'date' || f.type === 'datetime'); const event = value.event; const path = (value.path ?? '').replace(/^(record|subject)\./, '');
  const known = dates.some((g) => g.options.some((o) => o.value === path)); const links = (options?.objects.find((o) => o.key === event?.object)?.fields ?? []).filter((f) => f.type === 'lookup'); const bad = (yes: boolean, text: string) => (check && yes ? { validateStatus: 'error' as const, help: text } : {}); const lead = value.clock ? 'clock' : 'days';
  const setEvent = (patch: Partial<NonNullable<PhaseTrigger['event']>>) => onChange({ ...value, event: { object: '', on: 'created', ...event, ...patch } });
  return (
    <>
      <Form.Item label="When" required><Choose label="When" value={value.type} onChange={(type) => onChange(type === 'date_field' ? { type, path: '' } : { type, event: { object: '', on: 'created' } })} options={[{ value: 'record_event', label: 'A record is saved' }, { value: 'date_field', label: 'A date is approaching' }]} /></Form.Item>
      {value.type === 'record_event' ? <>
        <div className="au-two">
          <Form.Item label="Record type" required {...bad(!event?.object, 'Record type is required.')}><Select placeholder="Record type" value={event?.object || undefined} onChange={(object: string) => onChange({ ...value, event: { object, on: event?.on ?? 'created' } })} options={(options?.objects ?? []).map((o) => ({ value: o.key, label: o.label }))} showSearch={{ optionFilterProp: 'label' }} /></Form.Item>
          <Form.Item label="Trigger" required><Select value={event?.on ?? 'created'} onChange={(on) => setEvent({ on })} options={[{ value: 'created', label: 'It is added' }, { value: 'updated', label: 'It is changed' }, { value: 'any', label: 'It is added or changed' }]} /></Form.Item>
        </div>
        {links.length > 0 && <Form.Item label="Linked to the case by" required><Select value={event?.link ?? ''} onChange={(link: string) => setEvent({ link: link || undefined })} showSearch={searchBox(links.length + 2)} options={[{ value: '', label: `The ${words.typeName(subject).toLowerCase()} it belongs to` }, { value: 'member', label: 'The same member' }, ...links.map((f) => ({ value: f.key, label: `Its field “${f.label}”` }))]} /></Form.Item>}
        {event?.object && <Form.Item label="Only if" className="wfb-last"><ConditionEditor own object={event.object} value={event.conditions} disabled={readOnly} check={check} onChange={(conditions) => setEvent({ conditions })} emptyText="Any matching record" /></Form.Item>}
      </> : <>
        <Form.Item label="Date" required {...bad(!path, 'Date field is required.')}><Select placeholder="Date field" value={path || undefined} onChange={(p: string) => onChange({ ...value, path: p.includes('.') ? p : `subject.${p}` })} options={path && !known ? [...dates, { label: 'Not in use', options: [{ value: path, label: GONE.field }] }] : dates} showSearch={{ optionFilterProp: 'label' }} /></Form.Item>
        <Form.Item label="Lead time" required><div className="wfb-way l-grid l-g8 l-left l-min0"><Choose label="Lead time" value={lead} onChange={(v) => onChange({ ...value, clock: v === 'clock' ? body.clocks[0]?.key : undefined, offsetDays: v === 'days' ? value.offsetDays ?? 30 : undefined })} options={[{ value: 'days', label: 'Calendar days before' }, { value: 'clock', label: 'Based on a deadline', disabled: !body.clocks.length }]} />
          {lead === 'days' ? <InputNumber aria-label="Calendar days before" min={0} max={3650} precision={0} value={Math.abs(value.offsetDays ?? 0)} onChange={(n) => onChange({ ...value, offsetDays: n ?? 0 })} /> : <Select aria-label="Deadline" value={value.clock} onChange={(clock: string) => onChange({ ...value, clock })} options={body.clocks.map((c) => ({ value: c.key, label: c.name }))} showSearch={searchBox(body.clocks.length)} />}</div></Form.Item>
        <Form.Item label="Only if" className="wfb-last"><ConditionEditor object={subject} aliases={aliases} value={value.conditions} disabled={readOnly} check={check} allowChanged={false} onChange={(conditions) => onChange({ ...value, conditions })} emptyText="Always" /></Form.Item>
      </>}
    </>
  );
}

export function PhasePanel({ phase, onClose }: { phase: PhaseDef; onClose: () => void }) {
  const editor = useEditor(); const { body, readOnly } = editor; const { message, modal } = App.useApp(); const creating = !phase.key; const [draft, setDraft] = useState<PhaseDef>(phase); const [dirty, setDirty] = useState(false); const [busy, setBusy] = useState(false); const [check, setCheck] = useState(false);
  const set = (patch: Partial<PhaseDef>) => { setDraft({ ...draft, ...patch }); setDirty(true); }; const steps = body.steps.filter((s) => s.phase === phase.key); const nameless = check && !draft.title.trim();
  const others = [...body.phases].sort((a, b) => a.n - b.n).filter((p) => p.key !== phase.key).map((p) => ({ value: p.key, label: `${p.n}. ${p.title}` }));
  const close = () => (dirty && !readOnly ? modal.confirm({ title: 'Discard changes?', content: 'Your changes to this phase will be lost.', okText: 'Discard changes', cancelText: 'Keep editing', onOk: onClose }) : onClose());
  const save = async () => {
    setCheck(true); const wrong = !draft.title.trim() ? 'Name is required.' : (draft.startTriggers ?? []).map(triggerProblem).find(Boolean); if (wrong) { message.error(wrong); return; }
    const next: PhaseDef = { ...draft, title: draft.title.trim(), summary: draft.summary?.trim() || undefined, leadsTo: draft.leadsTo?.length ? draft.leadsTo : undefined, startsWith: draft.startsWith || undefined, startTriggers: draft.startTriggers?.length ? draft.startTriggers.map(cleanTrigger) : undefined };
    if (creating) next.key = makeKey(`p${phase.n}`, body.phases.map((p) => p.key), 'p');
    setBusy(true); const ok = await editor.savePart('phases', next); setBusy(false); if (ok) { message.success(creating ? 'Phase added' : 'Phase saved'); onClose(); }
  };
  const remove = () => {
    if (steps.length || body.phases.length === 1) { modal.info({ title: steps.length ? 'This phase has steps' : 'This is the only phase', content: steps.length ? `Move or delete its ${count(steps.length, 'step')} first.` : 'A workflow needs at least one phase.' }); return; }
    modal.confirm({ title: `Delete “${phase.title}”?`, content: 'It is removed from the draft only.', okText: 'Delete phase', okButtonProps: { danger: true }, onOk: async () => {
      const ok = await editor.saveBody({ ...body, phases: body.phases.filter((p) => p.key !== phase.key).sort((a, b) => a.n - b.n).map((p, i) => ({ ...p, n: i + 1, leadsTo: p.leadsTo?.filter((k) => k !== phase.key), startsWith: p.startsWith === phase.key ? undefined : p.startsWith })) });
      if (ok) { message.success('Phase deleted'); onClose(); }
    } });
  };
  return (
    <Drawer open size={640} className="ss-form-drawer" onClose={close} mask={{ closable: !dirty || readOnly }} title={creating ? 'Add phase' : readOnly ? 'Phase' : 'Edit phase'}
      extra={!creating && !readOnly && <Dropdown trigger={['click']} menu={{ items: [{ key: 'delete', label: 'Delete phase', danger: true, onClick: remove }] }}><Button type="text" icon={<Icon name="more" />} aria-label="Phase actions" /></Dropdown>}
      footer={<div className="ss-drawer-footer">{readOnly ? <Button onClick={onClose}>Close</Button> : <><Button onClick={close}>Cancel</Button><Button type="primary" loading={busy} disabled={!creating && !dirty} onClick={() => void save()}>{creating ? 'Add phase' : 'Save phase'}</Button></>}</div>}>
      <Form layout="vertical" component="div" disabled={readOnly}>
        <Form.Item label="Name" required htmlFor="wfb-phase-name" validateStatus={nameless ? 'error' : undefined} help={nameless ? 'Name is required.' : undefined}><Input id="wfb-phase-name" maxLength={200} autoFocus={creating} value={draft.title} onChange={(e) => set({ title: e.target.value })} /></Form.Item>
        <Form.Item label="Description" htmlFor="wfb-phase-about"><Input.TextArea id="wfb-phase-about" autoSize={{ minRows: 2, maxRows: 8 }} maxLength={3000} value={draft.summary ?? ''} onChange={(e) => set({ summary: e.target.value })} /></Form.Item>
        <Form.Item label="How it runs" required><Choose<PhaseDef['mode']> label="How it runs" value={draft.mode} onChange={(mode) => set({ mode })} options={[{ value: 'once', label: MODE_WORDS.once, note: 'Each step is done one time.' }, { value: 'repeatable', label: MODE_WORDS.repeatable, note: 'It can start again, such as for each renewal.' }, { value: 'ongoing', label: MODE_WORDS.ongoing, note: 'Steps stay listed while the case is open and don’t create tasks.' }]} /></Form.Item>
        {!creating && steps.length > 0 && <Form.Item label="First steps"><Select mode="multiple" placeholder="Steps" value={draft.entry} onChange={(entry: string[]) => set({ entry })} options={steps.map((s) => ({ value: s.key, label: s.title }))} showSearch={{ optionFilterProp: 'label' }} /></Form.Item>}
        {others.length > 0 && <Form.Item label="Phases that follow"><Select mode="multiple" placeholder="Phases" value={draft.leadsTo ?? []} onChange={(leadsTo: string[]) => set({ leadsTo })} options={others} showSearch={{ optionFilterProp: 'label' }} /></Form.Item>}
        {others.length > 0 && <Form.Item label="Starts together with"><Select allowClear placeholder="Phase" value={draft.startsWith} onChange={(startsWith?: string) => set({ startsWith })} options={others} showSearch={searchBox(others.length)} /></Form.Item>}
        <Form.Item label="Starts automatically when" className="wfb-last"><Lines<PhaseTrigger> name="start" readOnly={readOnly} items={draft.startTriggers ?? []} onChange={(startTriggers) => set({ startTriggers })} addLabel="Add start" empty="Never. A step or a person starts it." most={10} add={() => ({ type: 'record_event', event: { object: '', on: 'created' } })} render={(t, update) => <TriggerFields value={t} onChange={update} check={check} />} /></Form.Item>
      </Form>
    </Drawer>
  );
}

export function Phases({ found }: { found: ((s: StepDef) => boolean) | null }) {
  const editor = useEditor(); const { body } = editor; const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } })); const [editing, setEditing] = useState<PhaseDef | null>(null); const phases = [...body.phases].sort((a, b) => a.n - b.n);
  const onDragEnd = (event: DragEndEvent) => {
    const over = event.over ? String(event.over.id) : ''; const key = String(event.active.id);
    if (over.startsWith('phase:')) { const phase = over.slice(6); if (body.steps.find((s) => s.key === key)?.phase !== phase) void editor.saveBody(moveStep(body, key, phase, null)); }
    else if (over.startsWith('step:')) { const target = body.steps.find((s) => s.key === over.slice(5)); if (target && target.key !== key) void editor.saveBody(moveStep(body, key, target.phase, target.key)); }
  };
  return (
    <>
      <DndContext sensors={sensors} onDragEnd={onDragEnd}><div className="wfb-board">{phases.map((p, i) => <Column key={p.key} phase={p} steps={body.steps.filter((s) => s.phase === p.key && (!found || found(s)))} index={i} total={phases.length} onEdit={() => setEditing(p)} />)}</div></DndContext>
      {editing && <PhasePanel key={editing.key} phase={editing} onClose={() => setEditing(null)} />}
    </>
  );
}
