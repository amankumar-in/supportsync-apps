// The controls that stand in the text of a note: the goals it addressed, the questions of its template that are not running text, the next steps with who
// and when, and what is attached. They change the note through its one saver. Precedents: Epic NoteWriter, Notion (properties), Google Docs (smart chips).
import { Node } from '@tiptap/core';
import { NodeViewWrapper, ReactNodeViewRenderer, useEditorState, type Editor as Core, type ReactNodeViewProps } from '@tiptap/react';
import { Button, Checkbox, Dropdown, Input, InputNumber, Popover, Select, Slider, type MenuProps } from 'antd';
import { createContext, useContext, useState, type ComponentProps, type ReactNode } from 'react';
import { Link } from 'react-router';
import { formatDate } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { useRecords } from '../../../lib/records';
import { DateInput } from '../../../platform/FieldInput';
import { searchBox } from '../../../ui/Choose';
import { Icon } from '../../../ui/Icon';
import { Facts, Status } from '../../../ui/Page';
import { WriteWithAi } from '../../ai/WriteWithAi';
import { FormRenderer } from '../FormRenderer';
import { tr, type FormDefinition, type FormEvaluation, type FormField } from '../forms-eval';
import { usePickLabel } from '../shared';
import type { Attached, GoalLink, GoalOption, NextStep, NoteRow, NoteView } from './data';
import { RemovedLines } from '../../documents/files/Misfiled';
import { fromPlain, partKey, plainOf } from './note-doc';
import { NoteDetails, NoteDone } from './NoteDetails';

export type Writer = Omit<ComponentProps<typeof WriteWithAi>, 'label' | 'name' | 'children' | 'field' | 'value' | 'onChange'>;
export interface Idea { key: string; text: string; from: 'note' | 'goal'; source: string }
export interface NoteTools {
  view: NoteView; note: NoteRow; edit: boolean; set: (patch: Partial<NoteRow>) => void; /** Facts that signing asks for and that are missing. */ needed: Set<string>; template: FormDefinition | null; evaluation: FormEvaluation | null; showErrors: boolean; today: string; goals: GoalOption[] | undefined;
  /** Carried over from an earlier note, or filled in by the assistant: said where it stands. */ marks: Record<string, ReactNode>; writer: Writer | null; ideas: Idea[]; suggest: (() => void) | null; suggesting: boolean; attach: { file: () => void; assessment: () => void }; stepFocus: string | null;
}
export const NoteToolsContext = createContext<NoteTools | null>(null);
export const useTools = () => useContext(NoteToolsContext)!;
export const Down = () => <Icon name="down" size={12} />;
/** A value that opens what changes it; plain text for everyone who may not. */
export function Chip({ label, children, on, menu, content, open, onOpen, id }: { label: string; children: ReactNode; on: boolean; menu?: MenuProps['items']; content?: ReactNode; open?: boolean; onOpen?: (open: boolean) => void; id?: string }) {
  if (!on) return <span className="pl-value">{children}</span>; const button = <button type="button" id={id} className="pl-chip"><span className="ss-sr-only">{`${label}: `}</span>{children}<Down /></button>;
  return menu ? <Dropdown trigger={['click']} menu={{ items: menu, className: 'nt-menu' }}>{button}</Dropdown> : <Popover trigger="click" open={open} onOpenChange={onOpen} title={label} content={<div className="nt-pop">{content}</div>}>{button}</Popover>;
}
const More = ({ items, label }: { items: MenuProps['items']; label: string }) => (items?.length ? <Dropdown trigger={['click']} menu={{ items }} placement="bottomRight"><Button type="text" size="small" className="pl-more" icon={<Icon name="more" />} aria-label={label} /></Dropdown> : null);

// ----- Goals -----
function Goals() {
  const { note, set, edit, goals, view } = useTools(); const links = note.goal_links ?? []; const free = (goals ?? []).filter((g) => g.current && !links.some((l) => l.goal_id === g.id)); const add = (g: GoalOption) => set({ goal_links: [...links, { goal_id: g.id, intervention_ids: [], progress_pct: null, status: null, progress_note: null }] });
  const name = (id: string) => goals?.find((g) => g.id === id)?.goal ?? view.goals.find((g) => g.id === id)?.goal ?? 'Care plan goal';
  return (
    <div className="nt-goals">
      {links.length > 0 && <div className="nt-row is-head" aria-hidden><span>Goal</span><span>Progress</span><span>Status</span><span /></div>}
      {links.map((l) => <GoalLine key={l.goal_id} link={l} text={name(l.goal_id)} goal={goals?.find((g) => g.id === l.goal_id)} />)}
      {edit && (free.length > 0 ? <div className="pl-add"><Dropdown trigger={['click']} menu={{ className: 'nt-menu', items: free.map((g) => ({ key: g.id, label: g.goal, onClick: () => add(g) })) }}><Button type="text" size="small" icon={<Icon name="plus" />}>Goal</Button></Dropdown></div>
        : goals && !links.length && <p className="pl-none">No goals on the care plan yet</p>)}
    </div>
  );
}
function GoalLine({ link, text, goal }: { link: GoalLink; text: string; goal?: GoalOption }) {
  const { note, set, edit } = useTools(); const { picklist } = useMeta(); const label = usePickLabel(); const [saying, setSaying] = useState(false); const [pct, setPct] = useState(false); const [acts, setActs] = useState(false);
  const change = (patch: Partial<GoalLink>) => set({ goal_links: (note.goal_links ?? []).map((l) => (l.goal_id === link.goal_id ? { ...l, ...patch } : l)) }); const value = link.progress_pct ?? null; const now = goal?.progress_pct ?? 0;
  const done = goal?.interventions.filter((a) => link.intervention_ids?.includes(a.id)) ?? [];
  return (
    <div className="nt-line">
      <div className="nt-row">
        <span className="nt-what l-ink l-min0 l-any">{text}{edit && goal?.plan_status && goal.plan_status !== 'active' && <Status tone="warn">Plan not approved</Status>}</span>
        <span className="nt-cell l-min0"><span className="pl-cell-name">Progress</span><Chip label="Progress on this goal" on={edit} open={pct} onOpen={setPct} content={<><Slider min={0} max={100} step={5} value={value ?? now} onChange={(v) => change({ progress_pct: v })} aria-label="Progress in percent" /><InputNumber min={0} max={100} suffix="%" value={value} onChange={(v) => change({ progress_pct: v })} aria-label="Progress in percent" /></>}>{value === null ? <span className="pl-none">{now ? `${now}%, no change` : 'Not set'}</span> : `${value}%`}</Chip></span>
        <span className="nt-cell l-min0"><span className="pl-cell-name">Status</span><Chip label="Goal status" on={edit} menu={(picklist('goal_status')?.options ?? []).filter((o) => o.active !== false).map((o) => ({ key: o.value, label: o.label, onClick: () => change({ status: o.value }) }))}>{link.status ? label('goal_status', link.status) : <span className="pl-none">{goal ? `${label('goal_status', goal.status)}, no change` : 'No change'}</span>}</Chip></span>
        <More label={`More actions for ${text}`} items={edit ? [...(!link.progress_note && !saying ? [{ key: 'n', label: 'Add a progress note', onClick: () => setSaying(true) }] : []), { key: 'x', label: 'Remove from this note', danger: true, onClick: () => set({ goal_links: (note.goal_links ?? []).filter((l) => l.goal_id !== link.goal_id) }) }] : []} />
      </div>
      {(edit ? (goal?.interventions.length ?? 0) > 0 : done.length > 0) && <div className="nt-under"><Chip label="Actions worked on" on={edit} open={acts} onOpen={setActs} content={<Checkbox.Group className="nt-checks" value={link.intervention_ids ?? []} onChange={(v) => change({ intervention_ids: v as string[] })} options={(goal?.interventions ?? []).map((a) => ({ value: a.id, label: a.description }))} />}>{done.length ? `Worked on: ${done.map((a) => a.description).join(', ')}` : <span className="pl-none">Choose the actions you worked on</span>}</Chip></div>}
      {edit ? (link.progress_note || saying) && <Input.TextArea variant="borderless" className="nt-say" autoFocus={saying && !link.progress_note} autoSize={{ minRows: 1, maxRows: 8 }} maxLength={2000} placeholder="What changed on this goal" aria-label={`Progress note for ${text}`} value={link.progress_note ?? ''} onChange={(e) => change({ progress_note: e.target.value })} onBlur={() => setSaying(false)} /> : link.progress_note && <p className="cl-pre l-any l-pre">{link.progress_note}</p>}
    </div>
  );
}

// ----- Next steps -----
const dayWords = (d: string) => formatDate(d);
function Steps() {
  const t = useTools(); const { note, set, edit } = t; const steps = note.next_steps ?? []; const add = (patch: Partial<NextStep> = {}) => set({ next_steps: [...steps, { id: crypto.randomUUID(), text: '', kind: 'staff', assignee_id: note.author_id, due_date: null, ...patch }] });
  return (
    <div className="nt-steps">
      {(steps.length > 0 || t.ideas.length > 0) && <div className="nt-row is-head" aria-hidden><span>Step</span><span>Who</span><span>Due</span><span /></div>}
      {steps.map((s, i) => <StepLine key={s.id} step={s} first={!s.text && i === steps.length - 1} onEnd={() => add()} />)}
      {t.ideas.map((s) => <div key={s.key} className="nt-row is-idea" data-note={s.key}><ins className="dc-insertion">{s.text}</ins><ins className="dc-insertion">{t.view.note._labels?.author_id ?? 'You'}</ins><span /><span /></div>)}
      {edit && <div className="pl-add"><Button type="text" size="small" icon={<Icon name="plus" />} onClick={() => add()}>Step</Button>{t.suggest && <Button type="text" size="small" icon={<Icon name="ai" />} loading={t.suggesting} onClick={t.suggest}>Suggest next steps</Button>}</div>}
      {edit && steps.some((s) => s.text.trim()) && <p className="nt-hint">Each step becomes a task when you sign.</p>}
    </div>
  );
}
function StepLine({ step, first, onEnd }: { step: NextStep; first: boolean; onEnd: () => void }) {
  const { note, set, edit, view } = useTools(); const { meta, personName } = useMeta(); const label = usePickLabel(); const [who, setWho] = useState(false); const [when, setWhen] = useState(false); const all = note.next_steps ?? []; const change = (patch: Partial<NextStep>) => set({ next_steps: all.map((s) => (s.id === step.id ? { ...s, ...patch } : s)) }); const drop = () => set({ next_steps: all.filter((s) => s.id !== step.id) });
  const work = view.work[step.id]; const people = meta.people.filter((p) => p.status === 'active').map((p) => ({ value: p.id, label: p.name })); const contact = step.kind === 'contact'; const name = step.kind === 'member' ? 'The member' : contact ? step.contact_name ?? 'Care team' : personName(step.assignee_id ?? note.author_id);
  const team = useRecords('care_team_member', { filters: [{ field: 'member_id', op: 'eq', value: note.member_id }, { field: 'active', op: 'ne', value: false }], sort: [{ field: 'name', dir: 'asc' }], pageSize: 50 }, edit && who && Boolean(note.member_id)).data?.records ?? [];
  return (
    <div className="nt-line">
      <div className="nt-row">
        {edit ? <Input.TextArea variant="borderless" className="nt-what l-ink l-min0 l-any" autoFocus={first} autoSize maxLength={240} placeholder="What will be done" aria-label="Next step" value={step.text} onChange={(e) => change({ text: e.target.value.replace(/\n/g, ' ') })} onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); if (step.text.trim()) onEnd(); } else if (e.key === 'Backspace' && !step.text) { e.preventDefault(); drop(); } }} />
          : <span className="nt-what l-ink l-min0 l-any">{work?.task_id ? <Link to={`/o/task/${work.task_id}`}>{step.text}</Link> : step.text}</span>}
        <span className="nt-cell l-min0"><span className="pl-cell-name">Who</span><Chip label="Who does this" on={edit} open={who} onOpen={setWho} content={<Select autoFocus defaultOpen className="ss-full" showSearch={searchBox(20)} placeholder="Choose a person" onChange={(v: string) => { setWho(false); const c = v.startsWith('contact:') ? team.find((x) => x.id === v.slice(8)) : undefined; change(v === 'member' ? { kind: 'member', assignee_id: null, backup_id: null, contact_id: null } : c ? { kind: 'contact', contact_id: c.id, contact_name: String(c.name ?? ''), assignee_id: step.assignee_id ?? note.author_id } : { kind: 'staff', assignee_id: v, contact_id: null }); }} options={[...(note.sensitive ? [] : [{ value: 'member', label: 'The member' }]), { label: 'Staff', options: people }, ...(team.some((x) => !x.user_id) ? [{ label: 'Follow up with the care team', options: team.filter((x) => !x.user_id).map((x) => ({ value: `contact:${x.id}`, label: [x.name, x.organization_name].filter(Boolean).join(', ') })) }] : [])]} />}>{name}</Chip></span>
        <span className="nt-cell l-min0"><span className="pl-cell-name">Due</span><Chip label="Due date" on={edit} open={when} onOpen={setWhen} content={<DateInput open value={step.due_date ?? undefined} onChange={(v) => { change({ due_date: v ?? null }); setWhen(false); }} />}>{step.due_date ? dayWords(step.due_date) : <span className="pl-none">No date</span>}</Chip></span>
        <More label="More actions for this step" items={edit ? [...(contact ? [{ key: 'a', label: 'Who follows up', children: people.map((p) => ({ key: p.value, label: p.label, onClick: () => change({ assignee_id: p.value }) })), popupClassName: 'nt-menu' }] : []), ...(step.kind !== 'member' ? [{ key: 'b', label: 'Backup person', children: [{ key: 'none', label: 'No one', onClick: () => change({ backup_id: null }) }, ...people.filter((p) => p.value !== step.assignee_id).map((p) => ({ key: p.value, label: p.label, onClick: () => change({ backup_id: p.value }) }))], popupClassName: 'nt-menu' }] : []), { key: 'x', label: 'Remove step', danger: true, onClick: drop }] : []} />
      </div>
      {(contact || step.backup_id || (!edit && work)) && <p className="nt-under">{[contact && `${personName(step.assignee_id ?? note.author_id)} follows up`, step.backup_id && `Backup: ${personName(step.backup_id)}`, !edit && work && (work.task_id ? `Task: ${label('task_status', work.status).toLowerCase()}` : 'Sent to the member website')].filter(Boolean).join('. ')}</p>}
    </div>
  );
}

// ----- Attached files and assessments -----
function AttachedList() {
  const { note, set, edit, attach, view } = useTools(); const list = note.attached ?? []; const to = (a: Attached) => (a.object === 'document' ? `/documents?doc=${a.id}` : `/forms/responses/${a.id}`);
  return (
    <div>
      {list.map((a) => <div key={a.id} className="nt-file"><Icon name={a.object === 'document' ? 'file' : 'assessment'} /><a href={to(a)} target="_blank" rel="noreferrer">{a.label}</a>{edit && <Button type="text" size="small" className="pl-more" icon={<Icon name="close" />} aria-label={`Remove ${a.label}`} onClick={() => set({ attached: list.filter((x) => x.id !== a.id) })} />}</div>)}
      <RemovedLines files={view.removed} />
      {edit && <div className={`pl-add${list.length ? '' : ' l-mt8'}`}><Button type="text" size="small" icon={<Icon name="attach" />} onClick={attach.file}>File</Button><Button type="text" size="small" icon={<Icon name="plus" />} onClick={attach.assessment}>Completed assessment</Button></div>}
    </div>
  );
}

// ----- Headings of the running text -----
/** Puts plain words into a part as one step that can be undone. */
export function writePart(editor: Core, key: string, words: string): void {
  let at = -1; let size = 0; editor.state.doc.forEach((n, pos) => { if (n.type.name === 'part' && n.attrs.key === key) { at = pos; size = n.nodeSize; } }); if (at < 0) return;
  const blocks = fromPlain(words).map((b) => editor.schema.nodeFromJSON(b)); editor.view.dispatch(editor.state.tr.replaceWith(at + 1, at + size - 1, blocks));
}
const NAMES: Record<string, string> = { narrative: 'Narrative', member_response: 'Member response', plan: 'Plan' };
function TextHead({ editor, field, title, help, needed, small }: { editor: Core; field: string; title: string; help?: ReactNode; needed?: string; small?: boolean }) {
  const { note, writer, edit, marks } = useTools(); const key = partKey(note.id, field); const words = useEditorState({ editor, selector: ({ editor: e }) => { let out = ''; e.state.doc.forEach((n) => { if (n.type.name === 'part' && n.attrs.key === key) out = plainOf((n.toJSON() as { content?: never[] }).content ?? []); }); return out; } });
  const name = field.startsWith('content.') ? field.slice(8) : field; const mark = marks[name] ?? (field.startsWith('content.') ? marks.content : undefined); const head = small ? <h3 className="nt-question">{title}</h3> : <h2>{title}</h2>;
  return <>{edit && writer ? <WriteWithAi {...writer} textOnly field={name} name={title} value={words} onChange={(v) => writePart(editor, key, v)} label={head} className="nt-ai">{null}</WriteWithAi> : head}{help}{edit && mark && <p className="nt-mark">{mark}</p>}{edit && needed && !words && <p className="nt-need"><Icon name="warning" />{needed}</p>}</>;
}

function Fields({ keys }: { keys: string[] }) {
  const { template, note, set, evaluation, showErrors, today, edit, marks, view } = useTools(); if (!template) return null; const fields = template.pages.flatMap((p) => p.sections.flatMap((s) => s.fields)).filter((f) => keys.includes(f.key));
  const def: FormDefinition = { ...template, pages: [{ key: 'part', sections: [{ key: 'part', fields }] }] } as FormDefinition;
  return <FormRenderer def={def} answers={note.content ?? {}} evaluation={evaluation} onChange={edit ? (answers) => set({ content: answers }) : undefined} readOnly={!edit} today={today} showErrors={showErrors} idPrefix="note" staffNotes marks={marks as Record<string, ReactNode>} attachTo={{ object: 'note', id: view.note.id }} />;
}
function Visit() {
  const { note } = useTools(); const f = note.visit_facts; const at = f?.checks?.location;
  return <Facts items={[['Visit', <Link key="v" to={`/visits/${note.visit_id}`}>Open visit</Link>], ['By', f?.modality === 'audio_only' ? 'Audio only' : 'Video'], f?.attendees?.length ? ['Participants', f.attendees.map((a) => `${a.name} (${a.role})`).join(', ')] : null, at ? ['Member location', `${[at.description, at.state].filter(Boolean).join(', ')}${at.at_home ? ', at home' : ''}`] : null, f?.checks?.identity?.length ? ['Identity checked by', f.checks.identity.join(', ')] : null, f?.checks?.consent ? ['Telehealth consent', f.checks.consent] : null]} />;
}

function SlotBody({ kind, id, editor }: { kind: string; id: string; editor: Core }): ReactNode {
  const t = useTools(); if (!t) return null; const question = (): FormField | undefined => t.template?.pages.flatMap((p) => p.sections.flatMap((s) => s.fields)).find((f) => f.key === id);
  switch (kind) {
    case 'h': return <h2>{id}</h2>;
    case 'say': return <p className="nt-hint">{id}</p>;
    case 'none': return <p className="pl-none">{id}</p>;
    case 'details': return <NoteDetails />;
    case 'done': return <NoteDone />;
    case 'goals': return <Goals />;
    case 'steps': return <Steps />;
    case 'attached': return <AttachedList />;
    case 'shared': return <p className="cl-pre l-any l-pre">{t.note.shared_section}</p>;
    case 'own': return <p className="nt-hint">The member’s own words. AI tools are off in this section.</p>;
    case 'visit': return <Visit />;
    case 'fields': return <Fields keys={id.split(' ')} />;
    case 'text': return <TextHead editor={editor} field={id} title={NAMES[id] ?? id} needed={id === 'narrative' && t.showErrors ? 'Narrative is required.' : undefined} />;
    case 'question': case 'words': { const f = question(); if (!f) return null; const needed = t.showErrors && (t.evaluation?.required[id] ?? f.required); return <TextHead editor={editor} field={`content.${id}`} title={`${f.number ? `${f.number}. ` : ''}${tr(f.label)}`} small={kind === 'question'} help={(f.help || f.note) && t.edit && <p className="nt-hint">{[tr(f.help), tr(f.note)].filter(Boolean).join(' ')}</p>} needed={needed ? `${tr(f.label)} is required.` : undefined} />; }
    default: return null;
  }
}
function SlotView({ node, editor }: ReactNodeViewProps) { const { kind, id } = node.attrs as { kind: string; id: string }; return <NodeViewWrapper contentEditable={false}><SlotBody kind={kind} id={id} editor={editor as Core} /></NodeViewWrapper>; }
export const NoteSlot = Node.create({
  name: 'slot', atom: true, selectable: false, draggable: false,
  addAttributes() { return { kind: { default: '' }, id: { default: '' } }; },
  parseHTML() { return []; }, renderHTML({ node }) { return ['div', { 'data-slot': node.attrs.kind as string }]; },
  addNodeView() { return ReactNodeViewRenderer(SlotView, { attrs: ({ node }) => ({ class: `react-renderer dc-slot is-${String(node.attrs.kind)}` }), stopEvent: () => true, ignoreMutation: () => true }); },
});

