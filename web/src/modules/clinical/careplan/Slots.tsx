// The controls that stand in the text of a care plan: headings, a goal's area, date and status, who does an action, by when and how far it is. They read
// the records and save to them at once; the words around them are saved by the editor. Precedents: Notion (properties), Google Docs (smart chips).
import { Node } from '@tiptap/core';
import { NodeViewWrapper, ReactNodeViewRenderer, type ReactNodeViewProps } from '@tiptap/react';
import { Button, Checkbox, Dropdown, Popover, Select, type MenuProps } from 'antd';
import { createContext, useContext, useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router';
import { formatDate, formatDateTime } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { quoted } from '../../../lib/quote';
import { DateInput } from '../../../platform/FieldInput';
import { Icon } from '../../../ui/Icon';
import { Fold, Folds, Status, type Tone } from '../../../ui/Page';
import { useToday } from '../api';
import { usePickLabel } from '../shared';
import type { Proposals } from './ai';
import { isOpenGoal, OBJECTIVE_STATUS, overdue, responsibleText, saveRow, type ActionRow, type GoalRow, type PlanView } from './data';

export interface PlanTools {
  view: PlanView; edit: boolean; /** Progress may be recorded although the words are locked. */ progress: boolean; proposals: Proposals; run: (work: () => Promise<unknown>, done?: string) => Promise<boolean>;
  goalForm: (goal?: GoalRow) => void; actionForm: (action?: ActionRow, goalId?: string) => void; record: (goal: GoalRow) => void; refer: (goal: GoalRow) => void; add: (kind: 'objective' | 'action', goalId: string) => void; drop: (id: string) => void;
  /** Objectives and actions made for an earlier wording of the goal. */ steps: (goal: GoalRow) => void; rate: (goal: GoalRow, objective: number) => void; move: (goal: GoalRow, by: -1 | 1) => void; remove: (what: { goal: GoalRow } | { action: ActionRow } | { goal: GoalRow; objective: number }) => void; task: (action: ActionRow) => void; library: () => void;
}
export const PlanToolsContext = createContext<PlanTools | null>(null);
export const useTools = () => useContext(PlanToolsContext)!;
/** A draft has nothing to report yet: where something stands is said from approval on, or once somebody set it. */
const standing = (view: PlanView, status: string | null | undefined) => ['active', 'superseded', 'closed'].includes(view.plan.status) || !['not_started', 'planned'].includes(status ?? 'not_started');

const GOAL_TONE: Record<string, Tone> = { met: 'good', in_progress: 'info', partly_met: 'info', on_hold: 'warn', not_met: 'warn' };
const Down = () => <Icon name="down" size={12} />;
/** A value that can be changed where it stands; plain text for everyone who may not. */
function Chip({ label, children, on, menu }: { label: string; children: ReactNode; on: boolean; menu: MenuProps['items'] }) {
  return on ? <Dropdown trigger={['click']} menu={{ items: menu }}><button type="button" className="pl-chip"><span className="ss-sr-only">{`${label}: `}</span>{children}<Down /></button></Dropdown> : <span className="pl-value">{children}</span>;
}
function DateChip({ label, value, empty, on, late, save }: { label: string; value: string | null | undefined; empty: string; on: boolean; late?: boolean; save: (v: string | null) => void }) {
  const [open, setOpen] = useState(false); const words = <span className={late ? 'pl-late' : value ? undefined : 'pl-none'}>{late && <Icon name="late" label="Late" />}{value ? formatDate(value) : empty}</span>;
  if (!on) return value ? <span className="pl-value">{words}</span> : <span className="pl-value pl-none">{empty}</span>;
  return <Popover trigger="click" open={open} onOpenChange={setOpen} title={label} content={<DateInput open value={value ?? undefined} onChange={(v) => { save((v as string | null) ?? null); setOpen(false); }} />}><button type="button" className="pl-chip" aria-label={`${label}: ${value ? formatDate(value) : empty}`}>{words}<Down /></button></Popover>;
}
const More = ({ items, label }: { items: MenuProps['items']; label: string }) => (items?.length ? <Dropdown trigger={['click']} menu={{ items }} placement="bottomRight"><Button type="text" size="small" className="pl-more" icon={<Icon name="more" />} aria-label={label} /></Dropdown> : null);

function GoalLine({ goal }: { goal: GoalRow }) {
  const navigate = useNavigate();
  const t = useTools(); const { can, picklist } = useMeta(); const label = usePickLabel(); const today = useToday(); const index = t.view.goals.indexOf(goal); const open = isOpenGoal(goal); const late = open && overdue(goal.target_date, today);
  const set = (v: Record<string, unknown>) => void t.run(() => saveRow('care_plan_goal', goal.id, v)); const list = (key: string, pick: (v: string) => void): MenuProps['items'] => (picklist(key)?.options ?? []).filter((o) => o.active !== false).map((o) => ({ key: o.value, label: o.label, onClick: () => pick(o.value) }));
  const ai = t.proposals.statusOf(goal.id); const pct = Math.round(Number(goal.progress_pct ?? 0));
  const status = <Status tone={GOAL_TONE[goal.status] ?? 'none'}>{label('goal_status', goal.status)}</Status>;
  return (
    <div className="pl-goal">
      <Chip label="Care domain" on={t.edit} menu={list('care_domain', (domain) => set({ domain }))}>{label('care_domain', goal.domain)}</Chip>
      <span className="pl-pair l-mid l-iflex l-g4"><span>Target</span><DateChip label="Target date" value={goal.target_date} empty="Not set" on={t.edit} late={late} save={(target_date) => set({ target_date })} /></span>
      {!standing(t.view, goal.status) && !ai ? null : ai ? <span data-note={ai.key}><del className="dc-deletion">{label('goal_status', goal.status)}</del> <ins className="dc-insertion">{ai.status_label}</ins></span>
        : t.edit ? <Chip label="Status" on menu={list('goal_status', (s) => set({ status: s }))}>{status}</Chip> : t.progress ? <button type="button" className="pl-chip" onClick={() => t.record(goal)}><span className="ss-sr-only">Record progress: </span>{status}<Down /></button> : status}
      {pct > 0 && <span>{pct}%</span>}
      {goal.priority && goal.priority !== 'normal' && <Chip label="Priority" on={t.edit} menu={list('priority', (priority) => set({ priority }))}><Status tone="warn">{`${label('priority', goal.priority)} priority`}</Status></Chip>}
      {t.view.ecm && (goal.core_services ?? []).length === 0 && t.edit && open && <CoreServices goal={goal} />}
      {goal.withheld && <span className="pl-pair l-mid l-iflex l-g4"><Icon name="lock" />Not in the member’s copy</span>}
      {goal.met_on && <span>Met {formatDate(goal.met_on)}</span>}
      <More label={`More actions for goal ${index + 1}`} items={[
        ...(can('release.own_assessment') && can('note.create') && open && t.view.plan.status === 'active' ? [{ key: 'n', label: 'Write note', onClick: () => navigate(`/notes/new?member=${String(t.view.plan.member_id)}&episode=${String(t.view.plan.episode_id)}&goal=${goal.id}`) }] : []),
        ...(t.progress ? [{ key: 'p', label: 'Record progress', onClick: () => t.record(goal) }] : []), ...(can('referral_out.create') && open ? [{ key: 'r', label: 'Refer out', onClick: () => t.refer(goal) }] : []),
        ...(t.edit ? [{ key: 'e', label: 'Edit all details', onClick: () => t.goalForm(goal) }, { key: 'w', label: goal.withheld ? 'Put in the member’s copy' : 'Leave out of the member’s copy', onClick: () => set({ withheld: !goal.withheld }) }, { key: 'pr', label: 'Priority', children: list('priority', (priority) => set({ priority })) }, { key: 'u', label: 'Move up', disabled: index === 0, onClick: () => t.move(goal, -1) }, { key: 'd', label: 'Move down', disabled: index === t.view.goals.length - 1, onClick: () => t.move(goal, 1) }, { type: 'divider' as const }, ...(can('care_plan_goal.delete') ? [{ key: 'x', label: 'Remove goal', danger: true, onClick: () => t.remove({ goal }) }] : [])] : []),
      ]} />
      {goal.member_words && <blockquote className="pl-words">{quoted(goal.member_words)}</blockquote>}
    </div>
  );
}
/** An ECM goal names the core service it belongs to. Asked where the goal stands, until it has one. */
function CoreServices({ goal }: { goal: GoalRow }) {
  const t = useTools(); const { picklist } = useMeta(); const [open, setOpen] = useState(false); const [chosen, setChosen] = useState<string[]>([]);
  return (
    <Popover trigger="click" open={open} onOpenChange={setOpen} title="ECM core services" content={<div className="pl-core"><Checkbox.Group value={chosen} onChange={(v) => setChosen(v as string[])} options={(picklist('ecm_core_service')?.options ?? []).filter((o) => o.active !== false).map((o) => ({ value: o.value, label: o.label }))} /><Button data-saves size="small" disabled={!chosen.length} onClick={() => { setOpen(false); void t.run(() => saveRow('care_plan_goal', goal.id, { core_services: chosen })); }}>Save</Button></div>}>
      <button type="button" className="pl-chip pl-open"><Icon name="warning" />Choose core service<Down /></button>
    </Popover>
  );
}
function ObjectiveLine({ id }: { id: string }) {
  const t = useTools(); const [goalId, n] = id.split('/') as [string, string]; const i = Number(n); const goal = t.view.goals.find((g) => g.id === goalId); const o = goal?.objectives?.[i]; if (!goal || !o) return null;
  const set = (v: Record<string, unknown>) => void t.run(() => saveRow('care_plan_goal', goal.id, { objectives: goal.objectives!.map((x, j) => (j === i ? { ...x, ...v } : x)) }));
  const last = o.ratings?.at(-1); const rated = `${OBJECTIVE_STATUS.find((s) => s.value === (o.status ?? 'not_started'))?.label ?? ''}${last ? `, rated ${formatDate(last.at)}` : ''}`;
  const facts = [o.baseline && `Baseline ${o.baseline}`, o.target && `Target ${o.target}`, o.measure && `Measure ${o.measure}`].filter(Boolean);
  return (
    <div className="pl-goal is-objective">
      <span className="pl-pair l-mid l-iflex l-g4"><span>By</span><DateChip label="Date for this objective" value={o.target_date} empty="No date" on={t.edit} save={(target_date) => set({ target_date })} /></span>
      {!standing(t.view, o.status) && !last ? null : t.edit || t.progress ? <button type="button" className="pl-chip" onClick={() => t.rate(goal, i)}><span className="ss-sr-only">Rate this objective: </span>{rated}<Down /></button> : <span className="pl-value">{rated}</span>}
      {facts.map((f) => <span key={String(f)}>{f}</span>)}
      <More label={`More actions for objective ${i + 1}`} items={t.edit ? [{ key: 'e', label: 'Baseline, target and measure', onClick: () => t.goalForm(goal) }, { key: 'x', label: 'Remove objective', danger: true, onClick: () => t.remove({ goal, objective: i }) }] : []} />
    </div>
  );
}
function ActionCells({ action }: { action: ActionRow }) {
  const t = useTools(); const { meta, can, personName, picklist } = useMeta(); const label = usePickLabel(); const today = useToday(); const open = !['done', 'cancelled'].includes(action.status); const live = t.view.plan.status === 'active' && can('care_plan_intervention.edit');
  const [who, setWho] = useState(false); const set = (v: Record<string, unknown>) => void t.run(() => saveRow('care_plan_intervention', action.id, v)); const name = responsibleText(action, personName, (v) => label('responsible_type', v));
  const pick = (v: string) => { setWho(false); if (v === 'other') t.actionForm(action); else if (v === 'member') set({ responsible_type: 'member', responsible_user_id: null, responsible_name: null, care_team_member_id: null }); else set({ responsible_type: 'staff', responsible_user_id: v, responsible_name: null, care_team_member_id: null }); };
  return (
    <div className="pl-cells">
      <span className="pl-cell"><span className="pl-cell-name">Responsible party</span>{t.edit ? (
        <Popover trigger="click" open={who} onOpenChange={setWho} title="Responsible party" content={<Select autoFocus defaultOpen className="pl-who" showSearch={{ optionFilterProp: 'label' }} placeholder="Choose a person" onChange={pick} options={[{ value: 'member', label: 'The member' }, ...meta.people.filter((p) => p.status === 'active').map((p) => ({ value: p.id, label: p.name })), { value: 'other', label: 'Someone else' }]} />}><button type="button" className="pl-chip" aria-label={`Responsible: ${name}`}>{name}<Down /></button></Popover>
      ) : <span className="pl-value">{name}</span>}</span>
      <span className="pl-cell"><span className="pl-cell-name">By</span><DateChip label="Due date" value={action.due_date} empty={action.frequency ?? 'No date'} on={t.edit} late={open && overdue(action.due_date, today)} save={(due_date) => set({ due_date })} /></span>
      <span className="pl-cell">{standing(t.view, action.status) && <><span className="pl-cell-name">Status</span><Chip label="Status" on={t.edit || live} menu={(picklist('intervention_status')?.options ?? []).filter((o) => o.active !== false).map((o) => ({ key: o.value, label: o.label, onClick: () => set({ status: o.value }) }))}>{label('intervention_status', action.status)}</Chip></>}</span>
      <More label={`More actions for ${action.description}`} items={[
        ...(t.edit || live ? [{ key: 'e', label: t.edit ? 'Edit all details' : 'Update status and notes', onClick: () => t.actionForm(action) }] : []), ...(action.task_id ? [{ key: 't', label: <Link to={`/o/task/${action.task_id}`}>Open task</Link> }] : open && action.responsible_type === 'staff' && can('task.create') ? [{ key: 'c', label: 'Create task', onClick: () => t.task(action) }] : []),
        ...(t.edit ? [{ type: 'divider' as const }, { key: 'x', label: 'Remove action', danger: true, onClick: () => t.remove({ action }) }] : []),
      ]} />
      {((action.frequency && action.due_date) || action.service_type || action.duration || action.completed_on || action.notes) && <span className="l-quiet l-small l-span">{[action.service_type && label('action_service_type', action.service_type), action.due_date && action.frequency, action.duration && `For: ${action.duration}`, action.completed_on && `Done ${formatDate(action.completed_on)}`, action.notes].filter(Boolean).join('. ')}</span>}
    </div>
  );
}
/** What is known about a goal beyond the page: how it was made measurable, how it went, and which notes worked on it. */
export function GoalMore({ goal }: { goal: GoalRow }) {
  const label = usePickLabel(); const smart = ([['Specific', goal.specific], ['Measurable', goal.measurable], ['Achievable', goal.achievable], ['Relevant', goal.relevant], ['Time-bound', goal.time_bound], ['Strengths', goal.strengths], ['Barriers', goal.barriers]] as Array<[string, string | null]>).filter(([, v]) => v);
  const log = [...(goal.progress_log ?? [])].reverse(); const notes = goal.notes ?? []; const services = goal.core_services ?? []; const about = [...smart, ...(goal.diagnosis_id ? [['Diagnosis', goal._labels?.diagnosis_id ?? 'On the problem list'] as [string, string]] : []), ...(services.length ? [['ECM core services', services.map((s) => label('ecm_core_service', s)).join(', ')] as [string, string]] : [])];
  const { personName } = useMeta(); if (goal.owner_id) about.unshift(['Responsible', personName(goal.owner_id)]); if (goal.need_status && goal.need_status !== 'open') about.unshift(['Need', label('need_status', goal.need_status)]);
  const plans = goal.barrier_plans ?? []; const found = goal.found_in ?? []; const work = [...(goal.tasks ?? []).map((x) => ({ id: x.id, to: `/o/task/${x.id}`, name: x.subject, facts: [label('task_status', x.status), x.due_date && `due ${formatDate(x.due_date)}`] })), ...(goal.referrals ?? []).map((x) => ({ id: x.id, to: `/referrals-out/${x.id}`, name: `${label('referral_out_service', x.service)}${x.organization ? `, ${x.organization}` : ''}`, facts: [(x.loop_status ? label('referral_loop_status', x.loop_status) : label('referral_out_status', x.status)), x.follow_up_date && `follow up ${formatDate(x.follow_up_date)}`] }))];
  const rated = (goal.objectives ?? []).flatMap((o) => (o.ratings ?? []).map((r) => ({ ...r, text: o.text }))).sort((x, y) => (x.at < y.at ? 1 : -1));
  if (!about.length && !log.length && !notes.length && !plans.length && !found.length && !work.length && !rated.length) return null;
  return (
    <Folds>
      {about.length > 0 && <Fold title="Goal details" summary={about.map(([k]) => k).join(', ')}><dl className="pl-facts">{about.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl></Fold>}
      {found.length > 0 && <Fold title="Found in" summary={found.map((f) => f.label).join(', ')}><ul className="pl-log">{found.map((f, i) => <li key={i}><span>{f.path ? <Link to={f.path}>{f.label}</Link> : f.label}</span>{f.quote && <p>{quoted(f.quote)}</p>}</li>)}</ul></Fold>}
      {plans.length > 0 && <Fold title="Barriers" summary={plans.map((p) => p.barrier).join(', ')}><dl className="pl-facts">{plans.map((p, i) => <div key={i}><dt>{p.barrier}</dt><dd>{p.plan || <span className="pl-none">Nothing written yet</span>}</dd></div>)}</dl></Fold>}
      {work.length > 0 && <Fold title="Tasks and referrals" summary={work.map((w) => w.name).join(', ')}><ul className="pl-log">{work.map((w) => <li key={w.id}><Link to={w.to}>{w.name}</Link><span>{w.facts.filter(Boolean).join(', ')}</span></li>)}</ul></Fold>}
      {rated.length > 0 && <Fold title="Ratings" summary={`${rated.length === 1 ? '1 rating' : `${rated.length} ratings`}, the last on ${formatDate(rated[0]!.at)}`}><ul className="pl-log">{rated.map((r, i) => <li key={i}><span>{[formatDateTime(r.at), r.by_name, OBJECTIVE_STATUS.find((s) => s.value === r.status)?.label, r.value].filter(Boolean).join(', ')}</span><p>{r.text}{r.note ? `. ${r.note}` : ''}</p></li>)}</ul></Fold>}
      {log.length > 0 && <Fold title="Progress" summary={log[0]!.progress_note ?? formatDateTime(log[0]!.at)}><ul className="pl-log">{log.map((e, i) => <li key={`${e.at}${i}`}><span>{[formatDateTime(e.at), e.by_name, e.progress_pct != null && `${e.progress_pct}%`, e.status && label('goal_status', e.status)].filter(Boolean).join(', ')}{e.note_id && <> <Link to={`/notes/${e.note_id}`}>Note</Link></>}</span>{e.progress_note && <p>{e.progress_note}</p>}</li>)}</ul></Fold>}
      {notes.length > 0 && <Fold title="Notes" summary={notes.length === 1 ? '1 note addresses this goal' : `${notes.length} notes address this goal`}><ul className="pl-log">{notes.map((n) => <li key={n.id}><span><Link to={`/notes/${n.id}`}>{n.number}</Link> {formatDate(n.service_date)}{n.progress_pct != null ? `, ${n.progress_pct}%` : ''}</span>{n.progress_note && <p>{n.progress_note}</p>}</li>)}</ul></Fold>}
    </Folds>
  );
}

function SlotBody({ kind, id }: { kind: string; id: string }): ReactNode {
  const t = useTools(); const label = usePickLabel(); const { meta } = useMeta(); if (!t) return null; const goal = t.view.goals.find((g) => g.id === id);
  const change = t.proposals.changes.find((c) => c.key === id); const taken = change && t.proposals.chosen[change.key];
  switch (kind) {
    case 'h': return <h2>{id}</h2>;
    case 'none': return <p className="pl-none">{id}</p>;
    case 'noGoals': return <p className="pl-none">No goals yet</p>;
    case 'noRows': return <p className="pl-none">No actions for this goal</p>;
    case 'goal': return goal ? <GoalLine goal={goal} /> : null;
    case 'steps': return goal ? <p className="pl-steps"><Icon name="warning" /><span>The objectives and actions were made for “{goal.steps_for}”</span><Button size="small" onClick={() => t.steps(goal)}>Review</Button></p> : null;
    case 'objective': return <ObjectiveLine id={id} />;
    case 'head': return <div className="pl-cells is-head" aria-hidden><span className="pl-cell is-action">{t.view.levels.action.label}</span><span className="pl-cell">Responsible party</span><span className="pl-cell">By</span><span className="pl-cell">{t.view.goals.some((g) => g.interventions.some((a) => standing(t.view, a.status))) ? 'Status' : ''}</span></div>;
    case 'row': { const a = t.view.goals.flatMap((g) => g.interventions).find((x) => x.id === id); return a ? <ActionCells action={a} /> : null; }
    case 'fresh': return <div className="pl-cells"><span className="pl-cell pl-none">New</span><span className="pl-cell" /><span className="pl-cell" /><Button type="text" size="small" className="pl-more" icon={<Icon name="close" />} aria-label="Remove this line" onClick={() => t.drop(id)} /></div>;
    case 'add': return <div className="pl-add"><Button type="text" size="small" icon={<Icon name="plus" />} onClick={() => t.add('action', id)}>{t.view.levels.action.label}</Button>{t.view.levels.objective.shown && <Button type="text" size="small" icon={<Icon name="plus" />} onClick={() => t.add('objective', id)}>{t.view.levels.objective.label}</Button>}</div>;
    case 'more': return goal ? <GoalMore goal={goal} /> : null;
    case 'addGoal': return <div className="pl-add is-goal"><Button icon={<Icon name="plus" />} onClick={() => t.goalForm()}>Add {t.view.levels.goal.label.toLowerCase()}</Button><Button type="text" onClick={t.library}>Add from library</Button></div>;
    case 'aiRow': return change ? <div className={`pl-ai-row${taken ? ' is-taken' : ''}`} data-note={change.key}><span><ins className="dc-insertion">{change.title}</ins></span><ins className="dc-insertion">{meta.user.name}</ins><ins className="dc-insertion">{label('intervention_status', 'planned')}</ins></div> : null;
    case 'aiGoal': return change ? <div className={`pl-ai-goal${taken ? ' is-taken' : ''}`} data-note={change.key}><h2><ins className="dc-insertion">{change.title}</ins></h2><p><ins className="dc-insertion">{label('care_domain', change.domain)}</ins></p>{change.action && <p><ins className="dc-insertion">First action: {change.action}</ins></p>}</div> : null;
    default: return null;
  }
}
function SlotView({ node }: ReactNodeViewProps) {
  const { kind, id } = node.attrs as { kind: string; id: string };
  // The browser's own typing keys must not reach a control as text for the page.
  return <NodeViewWrapper contentEditable={false}><SlotBody kind={kind} id={id} /></NodeViewWrapper>;
}
export const PlanSlot = Node.create({
  name: 'slot', atom: true, selectable: false, draggable: false,
  addAttributes() { return { kind: { default: '' }, id: { default: '' } }; },
  parseHTML() { return []; }, renderHTML({ node }) { return ['div', { 'data-slot': node.attrs.kind as string }]; },
  addNodeView() { return ReactNodeViewRenderer(SlotView, { attrs: ({ node }) => ({ class: `react-renderer dc-slot is-${String(node.attrs.kind)}` }), stopEvent: () => true, ignoreMutation: () => true }); },
});
