// The flow chart: steps are boxes, arrows are what happens next. Rows are lanes (who the step belongs to),
// phases run left to right. Drag a box to move it (to another column or lane), drag from the dot on its right
// edge to another box to add an arrow, click an arrow to edit it.
import { ArrowRightOutlined, BranchesOutlined, CheckSquareOutlined, ClockCircleOutlined, FileTextOutlined, FlagOutlined, HourglassOutlined, PlusOutlined } from '@ant-design/icons';
import { Background, Controls, Handle, MarkerType, MiniMap, Position, ReactFlow, type Connection, type Edge, type Node, type NodeProps, type OnNodesChange } from '@xyflow/react';
import '@xyflow/react/style.css';
import { App, Button, Empty, Input, Select, Space, Tag, Tooltip, Typography } from 'antd';
import { memo, useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { describeConditions } from '../shared/ConditionEditor';
import { SOURCE_LABELS, type StepDef, type WorkflowBody } from '../types';
import { KIND_WORDS, useEditor } from './model';
import { BranchModal } from './StepPanel';

const COL = 250;
const ROW = 104;
const NODE_W = 204;
const NODE_H = 76;
const LANE_PAD = 14;
const LABEL_W = 150;
const PHASE_GAP = 70;
const HEAD_H = 46;

type StepData = { step: StepDef; role: string | null; exits: string[]; flagged: boolean; dim: boolean };
type BandData = { title: string; sub?: string };
type StepNode = Node<StepData, 'step'>;
type BandNode = Node<BandData, 'lane' | 'phase'>;
type AnyNode = StepNode | BandNode;

const KIND_ICON: Record<StepDef['kind'], ReactNode> = { action: <CheckSquareOutlined />, decision: <BranchesOutlined />, document: <FileTextOutlined />, timer: <HourglassOutlined />, milestone: <FlagOutlined /> };

const StepBox = memo(function StepBox({ data, selected }: NodeProps<StepNode>) {
  const { step, role, exits, flagged, dim } = data;
  return (
    <div className={`wfb-node wfb-node-${step.kind}${selected ? ' wfb-node-selected' : ''}${step.informational ? ' wfb-node-info' : ''}${dim ? ' wfb-node-dim' : ''}`}>
      <Handle type="target" position={Position.Left} className="wfb-handle" />
      <div className="wfb-node-title"><span className="wfb-node-icon" title={KIND_WORDS[step.kind]}>{KIND_ICON[step.kind]}</span><span className="wfb-node-text">{step.title}</span></div>
      <div className="wfb-node-meta">
        <span className="wfb-node-role">{role ?? (step.informational ? 'For information' : 'Nobody responsible')}</span>
        {step.deadline && <ClockCircleOutlined title="Has a deadline" />}
        {flagged && <span className="wfb-node-flag" title="Not confirmed with the plan">?</span>}
        {exits.length > 0 && <span className="wfb-node-exit" title={`Leads to: ${exits.join(', ')}`}><ArrowRightOutlined /></span>}
      </div>
      <Handle type="source" position={Position.Right} className="wfb-handle" />
    </div>
  );
});
const LaneBand = memo(function LaneBand({ data }: NodeProps<BandNode>) {
  return <div className="wfb-lane"><span className="wfb-lane-name">{data.title}</span></div>;
});
const PhaseHead = memo(function PhaseHead({ data }: NodeProps<BandNode>) {
  return <div className="wfb-phase-head"><strong>{data.title}</strong>{data.sub && <span>{data.sub}</span>}</div>;
});
const nodeTypes = { step: StepBox, lane: LaneBand, phase: PhaseHead };

interface Layout { nodes: AnyNode[]; edges: Edge[]; lanes: Array<{ key: string; y: number; h: number }>; phases: Array<{ key: string; x: number; cols: number }> }

function buildLayout(body: WorkflowBody, shown: string[], subject: string, search: string): Layout {
  const phases = body.phases.filter((p) => shown.includes(p.key)).sort((a, b) => a.n - b.n);
  const steps = body.steps.filter((s) => shown.includes(s.phase));
  const visible = new Set(steps.map((s) => s.key));
  const roles = new Map(body.responsibilities.map((r) => [r.key, r.label]));
  const titles = new Map(body.steps.map((s) => [s.key, s.title]));
  const term = search.trim().toLowerCase();

  // Place each step in its phase: column and row come from its saved position; steps without one go after the others.
  const cell = new Map<string, { col: number; row: number }>();
  const phaseCols = new Map<string, number>();
  const laneRows = new Map<string, number>();
  for (const phase of phases) {
    const taken = new Set<string>();
    const mine = steps.filter((s) => s.phase === phase.key);
    let nextCol = Math.max(-1, ...mine.map((s) => s.layout?.col ?? -1)) + 1;
    let maxCol = 0;
    for (const step of mine) {
      const col = Math.max(0, Math.round(step.layout?.col ?? nextCol++));
      let row = Math.max(0, Math.round(step.layout?.row ?? 0));
      while (taken.has(`${step.lane}:${col}:${row}`)) row += 1;
      taken.add(`${step.lane}:${col}:${row}`);
      cell.set(step.key, { col, row });
      maxCol = Math.max(maxCol, col);
      laneRows.set(step.lane, Math.max(laneRows.get(step.lane) ?? 1, row + 1));
    }
    phaseCols.set(phase.key, maxCol + 1);
  }
  const lanes: Layout['lanes'] = [];
  let y = HEAD_H;
  for (const lane of body.lanes) {
    if (!laneRows.has(lane.key)) continue;
    const h = laneRows.get(lane.key)! * ROW + LANE_PAD;
    lanes.push({ key: lane.key, y, h });
    y += h;
  }
  const phaseX: Layout['phases'] = [];
  let x = LABEL_W;
  for (const phase of phases) { phaseX.push({ key: phase.key, x, cols: phaseCols.get(phase.key) ?? 1 }); x += (phaseCols.get(phase.key) ?? 1) * COL + PHASE_GAP; }
  const width = Math.max(x - PHASE_GAP, LABEL_W + COL);

  const nodes: AnyNode[] = [];
  for (const lane of lanes) {
    const def = body.lanes.find((l) => l.key === lane.key)!;
    nodes.push({ id: `lane:${lane.key}`, type: 'lane', position: { x: 0, y: lane.y }, width, height: lane.h - 6, data: { title: def.name }, draggable: false, selectable: false, connectable: false, focusable: false, zIndex: -2, className: `wfb-lane-node wfb-lane-${def.type}` });
  }
  for (const phase of phaseX) {
    const def = phases.find((p) => p.key === phase.key)!;
    nodes.push({ id: `phase:${phase.key}`, type: 'phase', position: { x: phase.x, y: 0 }, width: phase.cols * COL - (COL - NODE_W), height: HEAD_H - 10, data: { title: `${def.n}. ${def.title}`, sub: def.mode === 'ongoing' ? 'Ongoing' : def.mode === 'repeatable' ? 'Can repeat' : undefined }, draggable: false, selectable: false, connectable: false, focusable: false, zIndex: -1, className: 'wfb-phase-node' });
  }
  for (const step of steps) {
    const at = cell.get(step.key)!;
    const lane = lanes.find((l) => l.key === step.lane);
    const phase = phaseX.find((p) => p.key === step.phase)!;
    const exits = step.next.filter((b) => !visible.has(b.to)).map((b) => titles.get(b.to) ?? b.to);
    const flagged = !step.source.confirmed || step.source.labels.includes('TV');
    const dim = Boolean(term) && !`${step.title} ${step.description} ${roles.get(step.role ?? '') ?? ''}`.toLowerCase().includes(term);
    nodes.push({ id: step.key, type: 'step', position: { x: phase.x + at.col * COL, y: (lane?.y ?? HEAD_H) + LANE_PAD / 2 + at.row * ROW + (ROW - NODE_H) / 2 - 4 }, width: NODE_W, height: NODE_H, data: { step, role: step.roleLabel ?? roles.get(step.role ?? '') ?? null, exits, flagged, dim }, ariaLabel: `${KIND_WORDS[step.kind]}: ${step.title}` });
  }
  const edges: Edge[] = [];
  for (const step of steps) {
    step.next.forEach((branch, index) => {
      if (!visible.has(branch.to)) return;
      const condition = branch.when ? describeConditions(subject, branch.when) : '';
      const label = [branch.label, condition ? `if ${condition}` : branch.when ? 'on a condition' : ''].filter(Boolean).join(' · ');
      edges.push({
        id: `${step.key}>${index}`, source: step.key, target: branch.to, type: 'smoothstep', label: label.length > 46 ? `${label.slice(0, 44)}…` : label || undefined,
        className: `wfb-edge wfb-edge-${branch.kind}`, markerEnd: { type: MarkerType.ArrowClosed, width: 16, height: 16 }, interactionWidth: 18, data: { step: step.key, index },
        ariaLabel: `Arrow from ${step.title} to ${titles.get(branch.to) ?? branch.to}${branch.label ? `, ${branch.label}` : ''}`,
      });
    });
  }
  return { nodes, edges, lanes, phases: phaseX };
}

function useColorMode(): 'light' | 'dark' {
  const read = () => (document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light');
  const [mode, setMode] = useState<'light' | 'dark'>(read);
  useEffect(() => {
    const observer = new MutationObserver(() => setMode(read()));
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => observer.disconnect();
  }, []);
  return mode;
}

export function FlowCanvas() {
  const editor = useEditor();
  const { body, readOnly, subject } = editor;
  const { message } = App.useApp();
  const colorMode = useColorMode();
  const big = body.steps.length > 60;
  const sortedPhases = useMemo(() => [...body.phases].sort((a, b) => a.n - b.n), [body.phases]);
  const [phaseFilter, setPhaseFilter] = useState<string[]>(() => (big ? sortedPhases.slice(0, 1).map((p) => p.key) : []));
  const [search, setSearch] = useState('');
  const [branch, setBranch] = useState<{ step: string; index: number } | null>(null);
  const shown = useMemo(() => (phaseFilter.length ? phaseFilter.filter((k) => body.phases.some((p) => p.key === k)) : body.phases.map((p) => p.key)), [phaseFilter, body.phases]);
  const layout = useMemo(() => buildLayout(body, shown, subject, search), [body, shown, subject, search]);
  const [nodes, setNodes] = useState<AnyNode[]>(layout.nodes);
  useEffect(() => { setNodes(layout.nodes); }, [layout]);
  const onNodesChange: OnNodesChange<AnyNode> = useCallback((changes) => setNodes((current) => changes.applyTo(current)), []);

  const onDragStop = useCallback((_event: unknown, node: AnyNode) => {
    if (node.type !== 'step') return;
    const step = body.steps.find((s) => s.key === node.id);
    const phase = layout.phases.find((p) => p.key === step?.phase);
    if (!step || !phase) return;
    const centre = node.position.y + NODE_H / 2;
    const lane = layout.lanes.find((l) => centre >= l.y && centre < l.y + l.h) ?? layout.lanes.find((l) => l.key === step.lane) ?? layout.lanes[0];
    if (!lane) return;
    const col = Math.max(0, Math.round((node.position.x - phase.x) / COL));
    const row = Math.max(0, Math.round((node.position.y - lane.y - LANE_PAD / 2) / ROW));
    if (col === (step.layout?.col ?? -1) && row === (step.layout?.row ?? 0) && lane.key === step.lane) { setNodes(layout.nodes); return; }
    if (lane.key !== step.lane) message.info(`Moved to the lane “${body.lanes.find((l) => l.key === lane.key)?.name ?? lane.key}”.`);
    void editor.savePart('steps', { ...step, lane: lane.key, layout: { col, row } });
  }, [body.lanes, body.steps, editor, layout, message]);

  const onConnect = useCallback((connection: Connection) => {
    const from = body.steps.find((s) => s.key === connection.source);
    if (!from || !connection.target || connection.source === connection.target || connection.target.includes(':')) return;
    if (from.next.some((b) => b.to === connection.target)) { message.info('There is already an arrow between these steps. Click it to change it.'); return; }
    const next = [...from.next, { to: connection.target, kind: 'flow' as const }];
    void editor.savePart('steps', { ...from, next }).then((ok) => { if (ok) setBranch({ step: from.key, index: next.length - 1 }); });
  }, [body.steps, editor, message]);

  const legend = (
    <div className="wfb-legend" aria-label="Legend">
      {(Object.keys(KIND_WORDS) as StepDef['kind'][]).map((kind) => <span key={kind} className="wfb-legend-item"><span className={`wfb-legend-dot wfb-node-${kind}`}>{KIND_ICON[kind]}</span>{KIND_WORDS[kind]}</span>)}
      <span className="wfb-legend-item"><span className="wfb-legend-line" />Next</span>
      <span className="wfb-legend-item"><span className="wfb-legend-line wfb-legend-loop" />Goes back</span>
      <span className="wfb-legend-item"><span className="wfb-legend-line wfb-legend-ref" />Refers to</span>
      <span className="wfb-legend-item"><span className="wfb-node-flag">?</span>{SOURCE_LABELS.TV.text}</span>
    </div>
  );

  return (
    <div className="wfb-flow-wrap">
      <div className="wfb-bar">
        <Select
          mode="multiple" allowClear maxTagCount="responsive" className="wfb-phase-filter" placeholder="All phases" aria-label="Phases shown" value={phaseFilter} onChange={setPhaseFilter}
          options={sortedPhases.map((p) => ({ value: p.key, label: `${p.n}. ${p.title} (${body.steps.filter((s) => s.phase === p.key).length})` }))} showSearch={{ optionFilterProp: 'label' }}
        />
        {phaseFilter.length === 1 && (
          <Space.Compact>
            <Button aria-label="Previous phase" disabled={sortedPhases[0]?.key === phaseFilter[0]} onClick={() => { const i = sortedPhases.findIndex((p) => p.key === phaseFilter[0]); if (i > 0) setPhaseFilter([sortedPhases[i - 1]!.key]); }}>‹</Button>
            <Button aria-label="Next phase" disabled={sortedPhases[sortedPhases.length - 1]?.key === phaseFilter[0]} onClick={() => { const i = sortedPhases.findIndex((p) => p.key === phaseFilter[0]); if (i < sortedPhases.length - 1) setPhaseFilter([sortedPhases[i + 1]!.key]); }}>›</Button>
          </Space.Compact>
        )}
        {phaseFilter.length > 0 && <Button type="link" onClick={() => setPhaseFilter([])}>Show all {body.steps.length} steps</Button>}
        <Input.Search allowClear className="wfb-flow-search" placeholder="Highlight steps" aria-label="Highlight steps" onChange={(e) => setSearch(e.target.value)} />
        <span className="ss-toolbar-spacer" />
        {!readOnly && <Tooltip title="Adds a step to the first phase shown"><Button icon={<PlusOutlined />} onClick={() => editor.newStep({ phase: shown[0] ?? body.phases[0]?.key ?? '' })}>Add step here</Button></Tooltip>}
      </div>
      {legend}
      {!layout.nodes.some((n) => n.type === 'step') ? <Empty description="No steps in the phases shown.">{!readOnly && <Button type="primary" icon={<PlusOutlined />} onClick={() => editor.newStep({ phase: shown[0] })}>Add the first step</Button>}</Empty> : (
        <div className="wfb-flow" role="application" aria-label="Workflow chart. Every step is also listed under the Steps tab.">
          <ReactFlow<AnyNode, Edge>
            key={shown.join(',')}
            nodes={nodes} edges={layout.edges} nodeTypes={nodeTypes} forceColorMode={colorMode} onNodesChange={onNodesChange}
            onNodeClick={(_e, node) => { if (node.type === 'step') editor.openStep(node.id); }}
            onNodeDragStop={onDragStop} onConnect={onConnect}
            onEdgeClick={(_e, edge) => { const data = edge.data as { step: string; index: number } | undefined; if (data) setBranch(data); }}
            nodesDraggable={!readOnly} nodesConnectable={!readOnly} edgesFocusable deleteKeyCode={null} onlyRenderVisibleElements={layout.nodes.length > 80}
            fitView fitViewOptions={{ padding: 0.08, maxZoom: 1 }} minZoom={0.08} maxZoom={1.6} proOptions={{ hideAttribution: true }}
          >
            <Background gap={24} />
            <Controls showInteractive={false} />
            <MiniMap pannable zoomable nodeClassName={(node) => (node.type === 'step' ? `wfb-mini wfb-mini-${(node.data as StepData).step.kind}` : 'wfb-mini-band')} />
          </ReactFlow>
        </div>
      )}
      <Typography.Paragraph type="secondary" className="wfb-flow-hint">
        {readOnly ? 'Click a step or an arrow to read it.' : 'Click a step to edit it. Drag a step to move it to another column or lane. Drag from the dot on a step’s right edge to another step to add an arrow; click an arrow to change or remove it. Everything here can also be done from the Steps tab with the keyboard.'}
        {shown.length < body.phases.length && <> <Tag>Showing {shown.length} of {body.phases.length} phases</Tag></>}
      </Typography.Paragraph>
      <BranchModal target={branch} onClose={() => setBranch(null)} />
    </div>
  );
}
