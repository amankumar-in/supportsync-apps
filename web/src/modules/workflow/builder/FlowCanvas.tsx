// The flow chart: steps are boxes, arrows are what happens next. Rows are lanes (who the step belongs to),
// phases run left to right. Drag a box to move it (to another column or lane), drag from the dot on its right
// edge to another box to add an arrow, click an arrow to edit it.
import { Background, Controls, Handle, MarkerType, MiniMap, Position, ReactFlow, type Connection, type Edge, type Node, type NodeProps, type OnNodesChange } from '@xyflow/react';
import '@xyflow/react/style.css';
import { App } from 'antd';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Icon, type IconName } from '../../../ui/Icon';
import { Nothing } from '../../../ui/Page';
import type { Words } from '../shared/words';
import type { StepDef, WorkflowBody } from '../types';
import { KIND_WORDS, MODE_WORDS, useEditor } from './model';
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

const KIND_ICON: Record<StepDef['kind'], IconName> = { action: 'tasks', decision: 'automation', document: 'file', timer: 'clock', milestone: 'flag' };
const GONE = 'a step that no longer exists';

const StepBox = memo(function StepBox({ data, selected }: NodeProps<StepNode>) {
  const { step, role, exits, flagged, dim } = data;
  return (
    <div className={`wfb-node${selected ? ' is-selected' : ''}${step.informational ? ' is-info' : ''}${dim ? ' is-dim' : ''}`}>
      <Handle type="target" position={Position.Left} className="wfb-handle" />
      <div className="wfb-node-title"><Icon name={KIND_ICON[step.kind]} label={KIND_WORDS[step.kind]} /><span className="wfb-node-text">{step.title}</span></div>
      <div className="wfb-node-meta">
        <span className="wfb-node-role">{role ?? (step.informational ? 'Informational only' : 'No one responsible')}</span>
        {step.deadline && <Icon name="late" label="Has a deadline" />}
        {flagged && <Icon name="warning" label="Not confirmed" className="wfb-node-flag" />}
        {exits.length > 0 && <Icon name="next" label={`Continues in another phase: ${exits.join(', ')}`} />}
      </div>
      <Handle type="source" position={Position.Right} className="wfb-handle" />
    </div>
  );
});
const LaneBand = memo(function LaneBand({ data }: NodeProps<BandNode>) {
  return <div className="wfb-lane"><span className="wfb-lane-name">{data.title}</span></div>;
});
const PhaseHead = memo(function PhaseHead({ data }: NodeProps<BandNode>) {
  return <div className="wfb-phase-head"><b>{data.title}</b>{data.sub && <span>{data.sub}</span>}</div>;
});
const nodeTypes = { step: StepBox, lane: LaneBand, phase: PhaseHead };

interface Layout { width: number; nodes: AnyNode[]; edges: Edge[]; lanes: Array<{ key: string; y: number; h: number }>; phases: Array<{ key: string; x: number; cols: number }> }

function buildLayout(body: WorkflowBody, shown: string[], subject: string, words: Words, found: ((s: StepDef) => boolean) | null): Layout {
  const phases = body.phases.filter((p) => shown.includes(p.key)).sort((a, b) => a.n - b.n);
  const steps = body.steps.filter((s) => shown.includes(s.phase));
  const visible = new Set(steps.map((s) => s.key));
  const roles = new Map(body.responsibilities.map((r) => [r.key, r.label]));
  const titles = new Map(body.steps.map((s) => [s.key, s.title]));

  // Place each step in its phase: column and row come from its saved position. A step nobody moved stands one column after the steps that lead to it, so a workflow reads from left to right however it was built.
  const cell = new Map<string, { col: number; row: number }>();
  const phaseCols = new Map<string, number>();
  const laneRows = new Map<string, number>();
  for (const phase of phases) {
    const taken = new Set<string>();
    const mine = steps.filter((s) => s.phase === phase.key);
    const before = new Map(mine.map((s) => [s.key, mine.filter((p) => p.key !== s.key && p.next.some((b) => b.to === s.key && b.kind === 'flow'))]));
    const cols = new Map<string, number | null>();
    const colOf = (step: StepDef): number | null => {
      if (step.layout?.col !== undefined) return Math.max(0, Math.round(step.layout.col));
      if (cols.has(step.key)) return cols.get(step.key)!;
      cols.set(step.key, null);
      const led = before.get(step.key)!.map(colOf).filter((c) => c !== null);
      const col = led.length ? Math.max(...led) + 1 : phase.entry.includes(step.key) ? 0 : null;
      cols.set(step.key, col); return col;
    };
    let nextCol = Math.max(-1, ...mine.map((s) => colOf(s) ?? -1)) + 1;
    let maxCol = 0;
    for (const step of mine) {
      const col = colOf(step) ?? nextCol++;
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
    nodes.push({ id: `lane:${lane.key}`, type: 'lane', position: { x: 0, y: lane.y }, width, height: lane.h - 6, data: { title: def.name }, draggable: false, selectable: false, connectable: false, focusable: false, zIndex: -2, className: `wfb-lane-node` });
  }
  for (const phase of phaseX) {
    const def = phases.find((p) => p.key === phase.key)!;
    nodes.push({ id: `phase:${phase.key}`, type: 'phase', position: { x: phase.x, y: 0 }, width: phase.cols * COL - (COL - NODE_W), height: HEAD_H - 10, data: { title: `${def.n}. ${def.title}`, sub: def.mode === 'once' ? undefined : MODE_WORDS[def.mode] }, draggable: false, selectable: false, connectable: false, focusable: false, zIndex: -1, className: 'wfb-phase-node' });
  }
  for (const step of steps) {
    const at = cell.get(step.key)!;
    const lane = lanes.find((l) => l.key === step.lane);
    const phase = phaseX.find((p) => p.key === step.phase)!;
    const exits = step.next.filter((b) => !visible.has(b.to)).map((b) => titles.get(b.to) ?? GONE);
    const flagged = !step.source.confirmed || step.source.labels.includes('TV');
    const dim = Boolean(found && !found(step));
    nodes.push({ id: step.key, type: 'step', position: { x: phase.x + at.col * COL, y: (lane?.y ?? HEAD_H) + LANE_PAD / 2 + at.row * ROW + (ROW - NODE_H) / 2 - 4 }, width: NODE_W, height: NODE_H, data: { step, role: step.roleLabel ?? roles.get(step.role ?? '') ?? null, exits, flagged, dim }, ariaLabel: `${KIND_WORDS[step.kind]}: ${step.title}` });
  }
  const edges: Edge[] = [];
  for (const step of steps) {
    step.next.forEach((branch, index) => {
      if (!visible.has(branch.to)) return;
      const condition = branch.when ? words.conditions(subject, branch.when) : '';
      const label = [branch.label, condition && !branch.label ? `if ${condition}` : ''].filter(Boolean).join(' · ');
      edges.push({
        id: `${step.key}>${index}`, source: step.key, target: branch.to, type: 'smoothstep', label: label.length > 46 ? `${label.slice(0, 44)}…` : label || undefined,
        className: `wfb-edge wfb-edge-${branch.kind}`, markerEnd: { type: MarkerType.ArrowClosed, width: 16, height: 16 }, interactionWidth: 18, data: { step: step.key, index },
        ariaLabel: `Arrow from ${step.title} to ${titles.get(branch.to) ?? GONE}${branch.label ? `, ${branch.label}` : ''}`,
      });
    });
  }
  return { width, nodes, edges, lanes, phases: phaseX };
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

export function FlowCanvas({ phase, found, onPhase }: { phase: string | null; found: ((s: StepDef) => boolean) | null; onPhase: (key: string) => void }) {
  const editor = useEditor();
  const { body, readOnly, subject, words } = editor;
  const { message } = App.useApp();
  const colorMode = useColorMode();
  const frame = useRef<HTMLDivElement>(null);
  const [branch, setBranch] = useState<{ step: string; index: number } | null>(null);
  const shown = useMemo(() => (phase ? [phase] : body.phases.map((p) => p.key)), [phase, body.phases]);
  const layout = useMemo(() => buildLayout(body, shown, subject, words, found), [body, shown, subject, words, found]);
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
    if (lane.key !== step.lane) message.info(`Moved to lane “${body.lanes.find((l) => l.key === lane.key)?.name ?? ''}”`);
    void editor.savePart('steps', { ...step, lane: lane.key, layout: { col, row } });
  }, [body.lanes, body.steps, editor, layout, message]);

  const onConnect = useCallback((connection: Connection) => {
    const from = body.steps.find((s) => s.key === connection.source);
    if (!from || !connection.target || connection.source === connection.target || connection.target.includes(':')) return;
    if (from.next.some((b) => b.to === connection.target)) { message.info('These steps already have an arrow.'); return; }
    const next = [...from.next, { to: connection.target, kind: 'flow' as const }];
    void editor.savePart('steps', { ...from, next }).then((ok) => { if (ok) setBranch({ step: from.key, index: next.length - 1 }); });
  }, [body.steps, editor, message]);

  const exits = useMemo(() => (phase ? [...new Set(body.steps.filter((s) => s.phase === phase).flatMap((s) => s.next.map((b) => body.steps.find((x) => x.key === b.to)?.phase)))].filter((k): k is string => Boolean(k) && k !== phase) : []), [body.steps, phase]);

  return (
    <div>
      {!layout.nodes.some((n) => n.type === 'step') ? <Nothing title="No steps" /> : (
        <div className="wfb-flow" ref={frame} role="application" aria-label="Workflow chart">
          <ReactFlow<AnyNode, Edge>
            key={shown.join(',')}
            nodes={nodes} edges={layout.edges} nodeTypes={nodeTypes} forceColorMode={colorMode} onNodesChange={onNodesChange}
            onNodeClick={(_e, node) => { if (node.type === 'step') editor.openStep(node.id); }}
            onNodeDragStop={onDragStop} onConnect={onConnect}
            onEdgeClick={(_e, edge) => { const data = edge.data as { step: string; index: number } | undefined; if (data) setBranch(data); }}
            nodesDraggable={!readOnly} nodesConnectable={!readOnly} edgesFocusable deleteKeyCode={null} onlyRenderVisibleElements={layout.nodes.length > 80}
            onInit={(flow) => { const wide = (frame.current?.clientWidth ?? 0) / (layout.width + 48); void flow.setViewport({ x: 12, y: 12, zoom: Math.min(1, Math.max(0.7, wide)) }); }} minZoom={0.08} maxZoom={1.6} proOptions={{ hideAttribution: true }}
          >
            <Background gap={24} />
            <Controls showInteractive={false} />
            {body.steps.length > 30 && !phase && <MiniMap pannable zoomable nodeClassName={(node) => (node.type === 'step' ? 'wfb-mini' : 'wfb-mini-band')} />}
          </ReactFlow>
        </div>
      )}
      <div className="wfb-legend">
        {(Object.keys(KIND_WORDS) as StepDef['kind'][]).map((kind) => <span key={kind}><Icon name={KIND_ICON[kind]} />{KIND_WORDS[kind]}</span>)}
        <span><Icon name="warning" className="wfb-node-flag" />Not confirmed</span><span><i className="is-loop" />Goes back</span><span><i className="is-ref" />Reference</span>
      </div>
      {exits.length > 0 && <p className="wfb-exits">Continues in {exits.map((key, i) => { const p = body.phases.find((x) => x.key === key); return p && <span key={key}>{i > 0 && ', '}<button type="button" className="wf-link-button" onClick={() => onPhase(key)}>{p.n}. {p.title}</button></span>; })}</p>}
      <BranchModal target={branch} onClose={() => setBranch(null)} />
    </div>
  );
}
