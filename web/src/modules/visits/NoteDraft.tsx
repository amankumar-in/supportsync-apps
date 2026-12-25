// The note draft of a recorded session or a dictation. Every sentence opens the words it rests on and plays them; what the AI was not sure of stands on
// top; statements about harm are shown word for word. The person changes what they want and puts it in their own note, which they still sign themselves.
// Beside it: follow-ups, contact details and care plan goals that were heard, each decided by the person. A draft is seen only by its writer.
// Precedents: Abridge (linked evidence), Nuance DAX Copilot (sections, write again), Epic NoteWriter. Requirements: TELE-103 to 141, 252.
import { useQueryClient } from '@tanstack/react-query';
import { App, Button, Checkbox, Form, Input, Select, Skeleton, Switch } from 'antd';
import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router';
import { formatDate, formatDateTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DateInput, PicklistInput, UserInput } from '../../platform/FieldInput';
import { Choose } from '../../ui/Choose';
import { Icon } from '../../ui/Icon';
import { Columns, Lead, MoreActions, Nothing, Section, Side, Stages, Status } from '../../ui/Page';
import { act } from '../cards/data';
import { Ask, errorText, needed, neededText } from './Ask';
import { count } from '../../lib/format';
import { clock, stopLink, type DraftContent, type DraftPassage, type DraftSection, type HeardDetail, type HeardStep, type Look, type NoteDraft as Draft, type Stop, type Wishes } from './api';
import { Evidence, usePlayback, type Playback } from './playback';
import { Why } from '../../platform/Why';

export const LENGTHS = [{ value: 'brief', label: 'Brief' }, { value: 'detailed', label: 'Detailed' }] as const; export const STYLES = [{ value: 'narrative', label: 'Sentences' }, { value: 'bullets', label: 'Bullets' }] as const; export const PERSONS = [{ value: 'first', label: 'First person (I)' }, { value: 'third', label: 'Third person' }] as const;
export function LookFields() { return <><Form.Item name="length" label="Length"><Choose label="Length" options={[...LENGTHS]} /></Form.Item><Form.Item name="style" label="Format"><Choose label="Format" options={[...STYLES]} /></Form.Item><Form.Item name="person" label="Point of view"><Choose label="Point of view" options={[...PERSONS]} /></Form.Item></>; }
const EDITS: Record<string, string> = { unchanged: 'unchanged', lightly_edited: 'lightly edited', heavily_edited: 'heavily edited' };

/** The text of a section cut at its sentences, so that each can open what it rests on. What the person wrote themselves stays plain. */
function piecesOf(s: DraftSection): Array<{ text: string; n: number | null }> {
  const out: Array<{ text: string; n: number | null }> = []; let from = 0;
  s.items.forEach((item, n) => { const at = s.text.indexOf(item.text, from); if (at < 0 || !item.text) return; if (at > from) out.push({ text: s.text.slice(from, at), n: null }); out.push({ text: item.text, n }); from = at + item.text.length; });
  if (from < s.text.length) out.push({ text: s.text.slice(from), n: null }); return out;
}

interface Shared { draft: Draft; content: DraftContent; p: Playback; pathOf: (x: DraftPassage) => string | null; put: (d: Draft) => void; locked: boolean }
/** One section: read it with its evidence, change it, or have it written again. */
function DraftPart({ s, member, draft, content, p, pathOf, put, locked, open, onOpen }: Shared & { s: DraftSection; member: string | null; open: number | null; onOpen: (n: number | null) => void }) {
  const { message } = App.useApp(); const [text, setText] = useState<string | null>(null); const [busy, setBusy] = useState(false); const id = `draft-${member ?? ''}-${s.key}`;
  const go = async (work: () => Promise<Draft>) => { setBusy(true); try { put(await work()); return true; } catch (e) { void message.error(errorText(e)); return false; } finally { setBusy(false); } };
  const save = () => void go(() => act<Draft>('edit_note_draft', { draft_id: draft.id, section: s.key, member_id: member, text: text! })).then((ok) => { if (ok) setText(null); });
  const item = open === null ? null : s.items[open];
  return (
    <section className="vv-part" id={id} aria-label={s.label}>
      <header><h3>{s.label}</h3>{s.own && <small>The member’s own words</small>}{s.edited && <small>Edited</small>}
        {!locked && text === null && <span className="vv-part-do"><Button size="small" type="text" icon={<Icon name="edit" />} onClick={() => { onOpen(null); setText(s.text); }}>Edit</Button>{!s.own && <Button size="small" type="text" icon={<Icon name="repeat" />} loading={busy} onClick={() => void go(() => act<Draft>('rewrite_note_draft', { draft_id: draft.id, section: s.key, member_id: member }))}>Rewrite</Button>}</span>}</header>
      {text !== null ? (
        <div className="vv-stack"><Input.TextArea autoFocus aria-label={s.label} autoSize={{ minRows: 4, maxRows: 24 }} maxLength={20_000} value={text} onChange={(e) => setText(e.target.value)} /><div className="vv-row"><Button type="primary" size="small" loading={busy} onClick={save}>Save section</Button><Button size="small" onClick={() => setText(null)}>Cancel</Button></div></div>
      ) : s.text.trim() ? (
        <p className="vv-words">{piecesOf(s).map((x, i) => (x.n === null ? <Fragment key={i}>{x.text}</Fragment> : <button type="button" key={i} aria-expanded={open === x.n} className={`${s.items[x.n]!.flag ? 'is-check' : ''}${open === x.n ? ' is-open' : ''}`} onClick={() => onOpen(open === x.n ? null : x.n)}>{x.text}</button>))}</p>
      ) : <p className="vv-quiet">Not discussed</p>}
      {text === null && item && <div className="vv-behind">{item.flag && <p className="vv-late">Check this: {item.flag}</p>}{item.translated && <p><small>Machine-translated</small></p>}<Evidence passages={content.passages} from={item.from} p={p} pathOf={pathOf} /></div>}
    </section>
  );
}

function StepDialog({ draft, step, put, onClose }: { draft: Draft; step: HeardStep; put: (d: Draft) => void; onClose: () => void }) {
  const { meta } = useMeta(); const task = step.kind === 'task';
  return (
    <Ask title={task ? 'Create task' : 'Create referral'} ok={task ? 'Create task' : 'Create referral'} start={{ text: step.text, assignee: meta.user.id }} onClose={onClose} onOk={async (x: { text?: string; due?: string; assignee?: string; service?: string }) => put(await act<Draft>('decide_heard_step', { draft_id: draft.id, n: step.n, accept: true, text: x.text, due_date: x.due ?? null, assignee_id: task ? x.assignee ?? null : null, service: task ? null : x.service }))}>
      {!task && <Form.Item name="service" label="Service" rules={needed('Service')}><PicklistInput picklist="referral_out_service" /></Form.Item>}
      <Form.Item name="text" label={task ? 'Task' : 'Reason'} rules={neededText(task ? 'Task' : 'Reason')}><Input.TextArea autoSize={{ minRows: 2 }} maxLength={250} /></Form.Item>
      <div className="vv-half"><Form.Item name="due" label={task ? 'Due date' : 'Follow up on'}><DateInput /></Form.Item>{task && <Form.Item name="assignee" label="Assigned to"><UserInput /></Form.Item>}</div>
    </Ask>
  );
}

/** What was heard beside the note. Nothing happens before the person says so. */
function Beside({ draft, content, p, pathOf, put, locked, goals, setGoals }: Shared & { goals: string[]; setGoals: (x: string[]) => void }) {
  const { message } = App.useApp(); const { can } = useMeta(); const [open, setOpen] = useState<string | null>(null); const [step, setStep] = useState<HeardStep | null>(null); const [detail, setDetail] = useState<HeardDetail | null>(null); const [busy, setBusy] = useState(false);
  const send = async (name: string, input: Record<string, unknown>) => { setBusy(true); try { put(await act<Draft>(name, { draft_id: draft.id, ...input })); } catch (e) { void message.error(errorText(e)); } finally { setBusy(false); } };
  const why = (key: string, from: string[]) => <><button type="button" className="vv-why" aria-expanded={open === key} onClick={() => setOpen(open === key ? null : key)}><Icon name="quote" size={12} />{open === key ? 'Hide source' : 'View source'}</button>{open === key && <Evidence passages={content.passages} from={from} p={p} pathOf={pathOf} />}</>;
  const decided = (d: { how: string; by: string }) => <small>{{ accepted: 'Created', dismissed: 'Dismissed', confirmed: 'Saved to the record', rejected: 'Not used' }[d.how]} by {d.by}</small>;
  return (
    <>
      {content.steps.length > 0 && <Side title="Suggested follow-ups"><ul className="vv-heard">{content.steps.map((s) => <li key={s.n}><b>{s.text}</b><small>{s.kind === 'task' ? 'Task' : 'Referral'}</small>{why(`s${s.n}`, s.from)}{s.done ? decided(s.done) : !locked && <span className="vv-row">{can(s.kind === 'task' ? 'task.create' : 'referral_out.create') && <Button size="small" disabled={busy} onClick={() => setStep(s)}>{s.kind === 'task' ? 'Create task' : 'Create referral'}</Button>}<Button size="small" type="text" disabled={busy} onClick={() => void send('decide_heard_step', { n: s.n, accept: false })}>Dismiss</Button></span>}</li>)}</ul></Side>}
      {content.fields.length > 0 && <Side title="Suggested contact updates"><ul className="vv-heard">{content.fields.map((f) => <li key={f.n}><b>{f.label}: {f.done?.value ?? f.value}</b><small>AI suggested. On file: {f.current || 'nothing'}</small>{f.flag && <small className="vv-late">{f.flag}</small>}{why(`f${f.n}`, f.from)}{f.done ? decided(f.done) : !locked && can('member.edit') && <span className="vv-row"><Button data-saves size="small" disabled={busy} onClick={() => setDetail(f)}>Confirm</Button><Button size="small" type="text" disabled={busy} onClick={() => void send('decide_heard_detail', { n: f.n, confirm: false })}>Reject</Button></span>}</li>)}</ul></Side>}
      {content.goals.length > 0 && <Side title="Goals discussed"><ul className="vv-heard">{content.goals.map((g) => <li key={g.goal_id}>{locked ? <b>{g.goal}</b> : <Checkbox checked={goals.includes(g.goal_id)} onChange={(e) => setGoals(e.target.checked ? [...goals, g.goal_id] : goals.filter((x) => x !== g.goal_id))}>{g.goal}</Checkbox>}{why(`g${g.goal_id}`, g.from)}</li>)}</ul>{!locked && <p className="vv-quiet">Selected goals are linked to the note. Their status does not change.</p>}</Side>}
      {content.hints.length > 0 && <Side title="Needs review"><ul className="vv-heard">{content.hints.map((h, i) => <li key={i}><b>{h.text}</b>{why(`h${i}`, h.from)}</li>)}</ul></Side>}
      {content.diagnoses.length > 0 && <Side title="Conditions mentioned"><ul className="vv-heard">{content.diagnoses.map((h) => <li key={h.name}><b>{h.name}</b>{why(`d${h.name}`, h.from)}</li>)}</ul><p className="vv-quiet">For information only. A licensed clinician adds diagnoses to the record.</p></Side>}
      {step && <StepDialog draft={draft} step={step} put={put} onClose={() => setStep(null)} />}
      {detail && <Ask title={`Change ${detail.label.toLowerCase()}`} ok="Save to the record" start={{ value: detail.value }} onClose={() => setDetail(null)} onOk={async (x: { value?: string }) => put(await act<Draft>('decide_heard_detail', { draft_id: draft.id, n: detail.n, confirm: true, value: x.value }))}><p>Now on file: {detail.current || 'nothing'}</p><Form.Item name="value" label={detail.label} rules={neededText(detail.label)}><Input maxLength={200} /></Form.Item></Ask>}
    </>
  );
}

/** Was it good? Asked after the draft was used or set aside, with the agency's own list of reasons. */
export function RateDraft({ draft, reasons, onDone }: { draft: Draft; reasons: string[]; onDone: () => void }) {
  const { message } = App.useApp(); const [ask, setAsk] = useState(false); const send = async (x: { good: boolean; reasons?: string[]; text?: string | null }) => { await act('rate_note_draft', { draft_id: draft.id, ...x }); onDone(); };
  if (draft.rating) return <p className="vv-quiet">Your feedback: {draft.rating === 'good' ? 'good' : 'not good'}.</p>;
  return (
    <div className="vv-row"><span>Was this draft helpful?</span><Button size="small" icon={<Icon name="good" />} onClick={() => void send({ good: true }).catch((e) => message.error(errorText(e)))}>Yes</Button><Button size="small" icon={<Icon name="notGood" />} onClick={() => setAsk(true)}>No</Button>
      {ask && <Ask title="Draft feedback" ok="Send" onClose={() => setAsk(false)} onOk={(x: { reasons?: string[]; text?: string }) => send({ good: false, reasons: x.reasons ?? [], text: x.text?.trim() || null })}><Form.Item name="reasons"><Checkbox.Group className="vv-column" options={reasons} /></Form.Item><Form.Item name="text" label="Comments" extra="Without a member’s name"><Input.TextArea autoSize={{ minRows: 2 }} maxLength={1000} /></Form.Item></Ask>}</div>
  );
}

/** The person's own wishes for every draft: wording and layout, never what may be written. */
export function WishesDialog({ wishes, templates, onClose, onSaved }: { wishes: Wishes; templates: Array<{ id: string; name: string }>; onClose: () => void; onSaved: () => void }) {
  return (
    <Ask title="My draft preferences" ok="Save" wide start={{ ...wishes, length: wishes.length ?? undefined, style: wishes.style ?? undefined, person: wishes.person ?? undefined, template: wishes.template ?? undefined }} onClose={onClose} onOk={async (x: Partial<Wishes>) => { await act('save_draft_wishes', { instructions: x.instructions ?? '', learn: x.learn === true, length: x.length ?? null, style: x.style ?? null, person: x.person ?? null, template: x.template ?? null }); onSaved(); }}>
      <LookFields />{templates.length > 0 && <Form.Item name="template" label="Default note template"><Choose label="Default note template" options={templates.map((t) => ({ value: t.id, label: t.name }))} /></Form.Item>}
      <Form.Item name="instructions" label="Custom instructions" extra="For example: short sentences, no abbreviations"><Input.TextArea autoSize={{ minRows: 2 }} maxLength={1000} /></Form.Item>
      <Form.Item name="learn" label="Learn length and format from my approved notes" valuePropName="checked"><Switch /></Form.Item><p className="vv-quiet">Applies to your drafts only. Preferences change wording and format, not the documentation rules.</p>
    </Ask>
  );
}

export interface NoteDraftProps {
  draft: Draft | null; /** What stops a draft, in the order it should be solved. */ stops: Stop[]; canMake: boolean; templates: Array<{ id: string; name: string }>; wishes?: Wishes; reasons: string[];
  /** Makes the first draft, or a new one with another template. */ make: (x: { template_form_id?: string | null; speakers?: Record<string, string> }) => Promise<unknown>; onChange: (d: Draft) => void; refresh: () => void; pathOf: (x: DraftPassage) => string | null;
  group?: { speakers: string[]; members: Array<{ id: string; name: string }> } | null; /** The way to write it by hand. */ byHand?: ReactNode; /** At the right, under what was heard. */ side?: ReactNode; /** Something else comes first on the page, so no button here is solid. */ later?: boolean;
}
type Dialog = 'again' | 'template' | 'wishes' | 'discard' | 'speakers';
export function NoteDraft({ draft, stops, canMake, templates, wishes, reasons, make, onChange, refresh, pathOf, group, byHand, side, later }: NoteDraftProps) {
  const { message } = App.useApp(); const navigate = useNavigate(); const client = useQueryClient(); const p = usePlayback(); const [ask, setAsk] = useState<Dialog | null>(null); const [busy, setBusy] = useState(false); const [open, setOpen] = useState<string | null>(null); const [goals, setGoals] = useState<string[]>([]);
  const start = async (x: { template_form_id?: string | null; speakers?: Record<string, string> } = {}) => { setBusy(true); try { await make(x); } catch (e) { void message.error(errorText(e)); } finally { setBusy(false); } };
  const first = () => (group && group.speakers.length > 0 ? setAsk('speakers') : void start());
  const approve = async () => { if (!draft) return; setBusy(true); try { const r = await act<{ note_id: string | null; group_session_id: string | null }>('approve_note_draft', { draft_id: draft.id, goals }); await client.invalidateQueries(); navigate(r.group_session_id ? `/notes/groups/${r.group_session_id}` : `/notes/${r.note_id}`); } catch (e) { void message.error(errorText(e)); } finally { setBusy(false); } };
  const dialogs = (
    <>
      {ask === 'wishes' && wishes && <WishesDialog wishes={wishes} templates={templates} onClose={() => setAsk(null)} onSaved={refresh} />}
      {ask === 'again' && draft && <Ask title="Rewrite" ok="Rewrite" start={{ ...draft.look }} onClose={() => setAsk(null)} onOk={async (x: Partial<Look>) => onChange(await act<Draft>('rewrite_note_draft', { draft_id: draft.id, ...x }))}><p>Edited sections are not changed.</p><LookFields /></Ask>}
      {ask === 'template' && <Ask title="Change template" ok="Create new draft" onClose={() => setAsk(null)} start={{ template: draft?.template?.id ?? '' }} onOk={(x: { template?: string }) => make({ template_form_id: x.template || null })}><p>A new draft is created from the recording. Your edits are lost.</p><Form.Item name="template" label="Template"><Choose label="Template" options={[{ value: '', label: 'No template' }, ...templates.map((t) => ({ value: t.id, label: t.name }))]} /></Form.Item></Ask>}
      {ask === 'discard' && draft && <Ask title="Discard draft" ok="Discard draft" danger onClose={() => setAsk(null)} onOk={async () => { await act('discard_note_draft', { draft_id: draft.id }); refresh(); }}><p>The draft is deleted. The recording and transcript stay.</p></Ask>}
      {ask === 'speakers' && group && <Ask title="Identify speakers" ok="Draft notes" onClose={() => setAsk(null)} onOk={(x: { who?: Record<string, string> }) => make({ speakers: Object.fromEntries(group.speakers.map((s, i) => [s, x.who![String(i)]!])) })}><p>Each member’s section leaves out the other members’ names.</p>{group.speakers.map((s, i) => <Form.Item key={s} name={['who', String(i)]} label={s} rules={needed('Member')}><Select placeholder="Select a member" options={group.members.map((m) => ({ value: m.id, label: m.name }))} /></Form.Item>)}</Ask>}
    </>
  );
  if (!draft || draft.status === 'rejected' || draft.status === 'expired') {
    return (
      <Section title="Note draft" extra={wishes && <Button size="small" type="text" onClick={() => setAsk('wishes')}>My draft preferences</Button>}>
        {draft && <p>{draft.status === 'expired' ? 'The draft expired and was deleted.' : `The draft was discarded${draft.decided_at ? ` ${formatDateTime(draft.decided_at)}` : ''}.`}</p>}{draft?.status === 'rejected' && <RateDraft draft={draft} reasons={reasons} onDone={refresh} />}
        {stops.length > 0 ? <div className="vv-stack">{stops.map((s) => <p key={s.key}>{s.text}{s.to && <> <Link to={s.to}>{stopLink(s.to)}</Link></>}<Why rule={`visit.${s.key}`} /></p>)}<p>Write the note yourself.</p></div> : <p>AI drafts the note from the transcript. You review it before it is added.</p>}
        <div className="vv-row">{canMake && !stops.length && <Button icon={<Icon name="ai" />} loading={busy} onClick={first}>Draft with AI</Button>}{byHand}</div>{dialogs}
      </Section>
    );
  }
  if (draft.status === 'making') return <Making draft={draft} refresh={refresh} />;
  if (draft.status === 'failed') return <><Lead icon="error" tone="bad" title="The draft could not be created" actions={<>{byHand}<Button type={later ? 'default' : 'primary'} loading={busy} onClick={first}>Try again</Button></>}>{draft.problem}</Lead>{dialogs}</>;
  const c = draft.content; const locked = draft.status !== 'ready';
  if (locked) {
    return (
      <Section title="Note draft"><p>{draft.decided_by} approved this draft {formatDateTime(draft.decided_at)}{draft.edit_class ? `, ${EDITS[draft.edit_class] ?? ''}` : ''}. It is in the note.</p>
        <div className="vv-row">{draft.note_id && <Link to={`/notes/${draft.note_id}`}><Button>Open note</Button></Link>}</div><RateDraft draft={draft} reasons={reasons} onDone={refresh} />{c && <Heard draft={draft} content={c} p={p} pathOf={pathOf} put={onChange} locked goals={goals} setGoals={setGoals} />}</Section>
    );
  }
  if (!c) return <Nothing title="The draft could not be loaded" action={<Button onClick={refresh}>Try again</Button>} />;
  const shared: Shared = { draft, content: c, p, pathOf, put: onChange, locked }; const parts: Array<{ key: string; title: string | null; member: string | null; sections: DraftSection[] }> = [{ key: 'all', title: c.people.length ? 'Shared section' : null, member: null, sections: c.sections }, ...c.people.map((x) => ({ key: x.member_id, title: x.name, member: x.member_id, sections: x.sections }))];
  const jump = (section: string, text: string) => { for (const g of parts) for (const s of g.sections) if (s.key === section) { const n = s.items.findIndex((i) => i.text === text); if (n >= 0) { setOpen(`${g.key}|${s.key}|${n}`); document.getElementById(`draft-${g.member ?? ''}-${s.key}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }); return; } } };
  const items = [{ key: 'again', label: 'Rewrite', icon: <Icon name="repeat" />, onClick: () => setAsk('again') }, ...(templates.length ? [{ key: 'template', label: 'Change template', icon: <Icon name="note" />, onClick: () => setAsk('template') }] : []), ...(wishes ? [{ key: 'wishes', label: 'My draft preferences', icon: <Icon name="settings" />, onClick: () => setAsk('wishes') }] : []), { type: 'divider' as const }, { key: 'discard', label: 'Discard draft', icon: <Icon name="trash" />, danger: true, onClick: () => setAsk('discard') }];
  return (
    <>
      <Lead icon="ai" tone="here" title="Review note draft" actions={<><MoreActions items={items} /><Button type={later ? 'default' : 'primary'} loading={busy} onClick={() => void approve()}>{c.people.length ? 'Add to notes' : 'Add to note'}</Button></>}><Status tone="warn">AI draft, not reviewed</Status> {[draft.banner?.split('. ').slice(1).join('. ').replace(/\.$/, ''), draft.template ? `template ${draft.template.name}` : 'no template', draft.expires_at && `deleted ${formatDate(draft.expires_at)} if not used`].filter(Boolean).join(', ')}. Select a sentence to see what was said.</Lead>
      <Columns side={<><Beside {...shared} goals={goals} setGoals={setGoals} />{side}</>}>
        {c.risks.length > 0 && <section className="vv-risk" aria-label="Risk statements"><h3><Icon name="warning" />Risk statements (verbatim)</h3><Evidence passages={c.passages} from={c.risks} p={p} pathOf={pathOf} /><p>{draft.safety}</p></section>}
        {draft.notice && <p className="vv-late">{draft.notice}</p>}
        {draft.billing && <p className="vv-quiet">{draft.billing.code ? `Service code ${[draft.billing.code, ...draft.billing.modifiers].join(' ')}${draft.billing.units !== null ? `, ${count(draft.billing.units, 'unit')}` : ''}, from the billing rules` : `No service code: ${draft.billing.missing}`}</p>}
        {draft.check.length > 0 && <section className="vv-first" aria-label="Needs review"><h3>Needs review</h3><ul>{draft.check.map((x, i) => <li key={i}><button type="button" onClick={() => jump(x.section, x.text)}>{x.text}</button><small>{x.label}: {x.why}</small></li>)}</ul></section>}
        {p.problem && <p className="vv-late" role="alert">{p.problem}</p>}
        <article className="vv-draft">{parts.map((g) => <Fragment key={g.key}>{g.title && <h2>{g.title}</h2>}{g.sections.map((s) => { const mine = `${g.key}|${s.key}|`; return <DraftPart key={mine} {...shared} s={s} member={g.member} open={open?.startsWith(mine) ? Number(open.slice(mine.length)) : null} onOpen={(n) => setOpen(n === null ? null : `${mine}${n}`)} />; })}</Fragment>)}</article>
      </Columns>
      {dialogs}
    </>
  );
}
/** After approval: what was heard can still be decided. */
function Heard(props: Shared & { goals: string[]; setGoals: (x: string[]) => void }) { const { content: c } = props; return c.steps.some((s) => !s.done) || c.fields.some((f) => !f.done) ? <div className="vv-heard-after"><Beside {...props} content={{ ...c, goals: [], hints: [], diagnoses: [] }} /></div> : null; }

const STAGES = [{ key: 'listening', label: 'Transcribing audio' }, { key: 'writing', label: 'Drafting' }, { key: 'checking', label: 'Verifying against the transcript' }];
function Making({ draft, refresh }: { draft: Draft; refresh: () => void }) {
  const [now, setNow] = useState(() => Date.now()); const again = useRef(refresh); useEffect(() => { again.current = refresh; }); useEffect(() => { const t = window.setInterval(() => { setNow(Date.now()); }, 1000); const r = window.setInterval(() => again.current(), 2500); return () => { window.clearInterval(t); window.clearInterval(r); }; }, []);
  return <><Lead icon="ai" tone="here" title="Drafting note">{clock((now - new Date(draft.started_at).getTime()) / 1000)}. You can leave this page. You’ll be notified when it’s ready.</Lead><Stages label="Progress of the draft" items={STAGES} at={Math.max(0, STAGES.findIndex((s) => s.key === draft.stage))} /><Skeleton active paragraph={{ rows: 6 }} /></>;
}
