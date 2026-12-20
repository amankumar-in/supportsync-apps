// Phases as columns with their steps as cards. Drag a card onto a phase, or onto another card to put it just
// before that one. Every drag has a menu alternative (Move up, Move down, Move to phase).
import { DndContext, PointerSensor, useDraggable, useDroppable, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import { ArrowLeftOutlined, ArrowRightOutlined, ClockCircleOutlined, DeleteOutlined, EditOutlined, MoreOutlined, PlusOutlined } from '@ant-design/icons';
import { App, Button, Dropdown, Form, Input, Modal, Select, Tag, Tooltip, Typography } from 'antd';
import { useState } from 'react';
import type { PhaseDef, StepDef, WorkflowBody } from '../types';
import { KIND_WORDS, makeKey, MODE_WORDS, useEditor } from './model';

function moveStep(body: WorkflowBody, key: string, phase: string, beforeKey: string | null): WorkflowBody {
  const step = body.steps.find((s) => s.key === key);
  if (!step) return body;
  const rest = body.steps.filter((s) => s.key !== key);
  const moved: StepDef = step.phase === phase ? step : { ...step, phase, layout: undefined };
  let index = beforeKey ? rest.findIndex((s) => s.key === beforeKey) : -1;
  if (index < 0) { index = rest.reduce((last, s, i) => (s.phase === phase ? i : last), -1) + 1; if (index === 0) index = rest.length; }
  const steps = [...rest.slice(0, index), moved, ...rest.slice(index)];
  // A phase can no longer start at a step that left it.
  const phases = step.phase === phase ? body.phases : body.phases.map((p) => (p.key === step.phase && p.entry.includes(key) ? { ...p, entry: p.entry.filter((k) => k !== key) } : p));
  return { ...body, steps, phases };
}

function StepCard({ step, index, count }: { step: StepDef; index: number; count: number }) {
  const editor = useEditor();
  const { body, readOnly } = editor;
  const { setNodeRef: dragRef, listeners, isDragging } = useDraggable({ id: step.key, disabled: readOnly });
  const { setNodeRef: dropRef, isOver } = useDroppable({ id: `step:${step.key}`, disabled: readOnly });
  const role = step.roleLabel ?? body.responsibilities.find((r) => r.key === step.role)?.label;
  const inPhase = body.steps.filter((s) => s.phase === step.phase);
  const shift = (delta: number) => {
    const target = inPhase[index + delta];
    if (!target) return;
    void editor.saveBody(moveStep(body, step.key, step.phase, delta < 0 ? target.key : inPhase[index + 2]?.key ?? null));
  };
  return (
    <div ref={dropRef} className={`wfb-card-slot${isOver ? ' wfb-card-slot-over' : ''}`}>
      <div ref={dragRef} className={`wfb-card wfb-node-${step.kind}${isDragging ? ' wfb-card-dragging' : ''}`}>
        <button type="button" className="wfb-card-main" {...listeners} onClick={() => editor.openStep(step.key)} aria-label={`${KIND_WORDS[step.kind]}: ${step.title}. Press Enter to open.`}>
          <span className="wfb-card-title">{step.title}</span>
          <span className="wfb-card-meta">
            <span>{KIND_WORDS[step.kind]}</span>{role && <span>· {role}</span>}{step.deadline && <ClockCircleOutlined title="Has a deadline" />}
            {(!step.source.confirmed || step.source.labels.includes('TV')) && <Tooltip title="Not confirmed with the plan"><span className="wfb-node-flag">?</span></Tooltip>}
            {body.phases.find((p) => p.key === step.phase)?.entry.includes(step.key) && <Tag className="wfb-tiny-tag">Phase starts here</Tag>}
          </span>
        </button>
        {!readOnly && (
          <Dropdown trigger={['click']} menu={{ items: [
            { key: 'open', icon: <EditOutlined />, label: 'Open', onClick: () => editor.openStep(step.key) },
            { key: 'up', label: 'Move up', disabled: index === 0, onClick: () => shift(-1) },
            { key: 'down', label: 'Move down', disabled: index >= count - 1, onClick: () => shift(1) },
            { key: 'to', label: 'Move to phase', children: body.phases.filter((p) => p.key !== step.phase).map((p) => ({ key: `to-${p.key}`, label: `${p.n}. ${p.title}`, onClick: () => void editor.saveBody(moveStep(body, step.key, p.key, null)) })) },
          ] }}>
            <Button type="text" size="small" icon={<MoreOutlined />} aria-label={`Move or open ${step.title}`} />
          </Dropdown>
        )}
      </div>
    </div>
  );
}

function PhaseColumn({ phase, index, total, onEdit }: { phase: PhaseDef; index: number; total: number; onEdit: (phase: PhaseDef) => void }) {
  const editor = useEditor();
  const { body, readOnly } = editor;
  const { modal, message } = App.useApp();
  const { setNodeRef, isOver } = useDroppable({ id: `phase:${phase.key}`, disabled: readOnly });
  const steps = body.steps.filter((s) => s.phase === phase.key);
  const shift = (delta: number) => {
    const sorted = [...body.phases].sort((a, b) => a.n - b.n);
    const to = index + delta;
    if (to < 0 || to >= sorted.length) return;
    [sorted[index], sorted[to]] = [sorted[to]!, sorted[index]!];
    void editor.saveBody({ ...body, phases: sorted.map((p, i) => ({ ...p, n: i + 1 })) });
  };
  const remove = () => {
    if (steps.length) { message.warning('Move or delete this phase’s steps first.'); return; }
    if (body.phases.length === 1) { message.warning('A workflow needs at least one phase.'); return; }
    modal.confirm({
      title: `Delete the phase “${phase.title}”?`, okText: 'Delete phase', okButtonProps: { danger: true },
      onOk: () => editor.saveBody({ ...body, phases: body.phases.filter((p) => p.key !== phase.key).sort((a, b) => a.n - b.n).map((p, i) => ({ ...p, n: i + 1, leadsTo: p.leadsTo?.filter((k) => k !== phase.key), startsWith: p.startsWith === phase.key ? undefined : p.startsWith })) }),
    });
  };
  return (
    <section ref={setNodeRef} className={`wfb-phase${isOver ? ' wfb-phase-over' : ''}`} aria-label={`Phase ${phase.n}: ${phase.title}`}>
      <header className="wfb-phase-top">
        <div className="wfb-phase-title"><span className="wfb-phase-n">{phase.n}</span><Typography.Text strong ellipsis={{ tooltip: phase.title }}>{phase.title}</Typography.Text></div>
        {!readOnly && (
          <Dropdown trigger={['click']} menu={{ items: [
            { key: 'edit', icon: <EditOutlined />, label: 'Rename or change', onClick: () => onEdit(phase) },
            { key: 'add', icon: <PlusOutlined />, label: 'Add a step', onClick: () => editor.newStep({ phase: phase.key }) },
            { key: 'left', icon: <ArrowLeftOutlined />, label: 'Move earlier', disabled: index === 0, onClick: () => shift(-1) },
            { key: 'right', icon: <ArrowRightOutlined />, label: 'Move later', disabled: index === total - 1, onClick: () => shift(1) },
            { type: 'divider' },
            { key: 'delete', icon: <DeleteOutlined />, danger: true, label: 'Delete phase', onClick: remove },
          ] }}>
            <Button type="text" size="small" icon={<MoreOutlined />} aria-label={`Actions for phase ${phase.title}`} />
          </Dropdown>
        )}
      </header>
      <div className="wfb-chips wfb-phase-tags"><Tag color={phase.mode === 'ongoing' ? 'cyan' : phase.mode === 'repeatable' ? 'purple' : undefined} variant="filled">{MODE_WORDS[phase.mode]}</Tag><Typography.Text type="secondary">{steps.length} {steps.length === 1 ? 'step' : 'steps'}</Typography.Text></div>
      {phase.summary && <Typography.Paragraph type="secondary" ellipsis={{ rows: 2, tooltip: phase.summary }} className="wfb-phase-summary">{phase.summary}</Typography.Paragraph>}
      <div className="wfb-cards">
        {steps.length === 0 ? <div className="ss-board-empty">No steps yet</div> : steps.map((step, i) => <StepCard key={step.key} step={step} index={i} count={steps.length} />)}
      </div>
      {!readOnly && <Button type="dashed" block icon={<PlusOutlined />} onClick={() => editor.newStep({ phase: phase.key })}>Add step</Button>}
    </section>
  );
}

function PhaseModal({ phase, creating, onClose }: { phase: PhaseDef | null; creating: boolean; onClose: () => void }) {
  const editor = useEditor();
  const { body } = editor;
  const [form] = Form.useForm();
  const [busy, setBusy] = useState(false);
  if (!phase) return null;
  const save = async () => {
    const values = await form.validateFields();
    const next: PhaseDef = { ...phase, title: values.title.trim(), summary: values.summary?.trim() || undefined, mode: values.mode, entry: values.entry ?? [], leadsTo: values.leadsTo?.length ? values.leadsTo : undefined, startsWith: values.startsWith || undefined };
    if (creating) next.key = makeKey(`p${phase.n}`, body.phases.map((p) => p.key), 'p');
    setBusy(true);
    const ok = await editor.savePart('phases', next);
    setBusy(false);
    if (ok) onClose();
  };
  const others = body.phases.filter((p) => p.key !== phase.key).map((p) => ({ value: p.key, label: `${p.n}. ${p.title}` }));
  return (
    <Modal open title={creating ? 'New phase' : `Phase ${phase.n}`} okText={creating ? 'Add phase' : 'Save'} onOk={() => void save()} confirmLoading={busy} onCancel={onClose} destroyOnHidden>
      <Form form={form} layout="vertical" initialValues={{ title: phase.title, summary: phase.summary ?? '', mode: phase.mode, entry: phase.entry, leadsTo: phase.leadsTo ?? [], startsWith: phase.startsWith }}>
        <Form.Item name="title" label="Name" rules={[{ required: true, message: 'Give the phase a name.' }, { max: 200 }]}><Input autoFocus placeholder="For example: Outreach and engagement" /></Form.Item>
        <Form.Item name="summary" label="What happens in this phase"><Input.TextArea autoSize={{ minRows: 2, maxRows: 8 }} maxLength={3000} /></Form.Item>
        <Form.Item name="mode" label="How it runs" extra="An ongoing routine lists what happens from now on: its steps are not ticked off and create no tasks. A phase that can repeat is started again when needed, for example at each reauthorization.">
          <Select options={(Object.keys(MODE_WORDS) as PhaseDef['mode'][]).map((m) => ({ value: m, label: MODE_WORDS[m] }))} />
        </Form.Item>
        {!creating && <Form.Item name="entry" label="Starts at" extra="The step (or steps) that become ready when the phase begins."><Select mode="multiple" showSearch={{ optionFilterProp: 'label' }} placeholder="Choose the first step" options={body.steps.filter((s) => s.phase === phase.key).map((s) => ({ value: s.key, label: s.title }))} /></Form.Item>}
        <Form.Item name="leadsTo" label="Leads to"><Select mode="multiple" showSearch={{ optionFilterProp: 'label' }} placeholder="The phase or phases that follow" options={others} /></Form.Item>
        <Form.Item name="startsWith" label="Begins together with" tooltip="Starts at the same moment as another phase."><Select allowClear showSearch={{ optionFilterProp: 'label' }} placeholder="On its own" options={others} /></Form.Item>
      </Form>
    </Modal>
  );
}

export function PhasesBoard() {
  const editor = useEditor();
  const { body, readOnly } = editor;
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));
  const [editing, setEditing] = useState<{ phase: PhaseDef; creating: boolean } | null>(null);
  const phases = [...body.phases].sort((a, b) => a.n - b.n);
  const onDragEnd = (event: DragEndEvent) => {
    const over = event.over ? String(event.over.id) : null;
    const key = String(event.active.id);
    if (!over) return;
    if (over.startsWith('phase:')) {
      const phase = over.slice(6);
      if (body.steps.find((s) => s.key === key)?.phase !== phase) void editor.saveBody(moveStep(body, key, phase, null));
    } else if (over.startsWith('step:')) {
      const target = body.steps.find((s) => s.key === over.slice(5));
      if (target && target.key !== key) void editor.saveBody(moveStep(body, key, target.phase, target.key));
    }
  };
  return (
    <>
      <div className="wfb-bar">
        <Typography.Text type="secondary">{readOnly ? 'The phases of this workflow and the steps in each.' : 'Drag a step to another phase, or onto another step to place it just before. The ⋮ menus do the same with the keyboard.'}</Typography.Text>
        <span className="ss-toolbar-spacer" />
        {!readOnly && <Button icon={<PlusOutlined />} onClick={() => setEditing({ creating: true, phase: { key: '', n: phases.length + 1, title: '', mode: 'once', entry: [] } })}>Add phase</Button>}
      </div>
      <DndContext sensors={sensors} onDragEnd={onDragEnd}>
        <div className="wfb-board">
          {phases.map((phase, index) => <PhaseColumn key={phase.key} phase={phase} index={index} total={phases.length} onEdit={(p) => setEditing({ phase: p, creating: false })} />)}
        </div>
      </DndContext>
      <PhaseModal key={editing ? `${editing.phase.key}-${editing.creating}` : 'none'} phase={editing?.phase ?? null} creating={Boolean(editing?.creating)} onClose={() => setEditing(null)} />
    </>
  );
}
