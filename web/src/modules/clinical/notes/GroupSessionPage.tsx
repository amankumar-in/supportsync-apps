// The notes of one group session (/notes/groups/:id), written on one page: the part about the group once, each person's own part below it. Who came is read
// from the roll call on the calendar. Then one note for each person who came, read one after the other and signed together.
import { historyItem } from '../../../platform/FieldValue';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Checkbox, ConfigProvider, Dropdown, InputNumber, Modal, Radio, Skeleton } from 'antd';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, useParams } from 'react-router';
import { formatClock, formatDate, formatTime, zoned } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { Icon } from '../../../ui/Icon';
import { Facts, Head, MoreActions, Notice, Page, Side, Status } from '../../../ui/Page';
import { WriteWithAi } from '../../ai/WriteWithAi';
import { CalHost } from '../../calendar/host';
import { GroupRosterDrawer } from '../../calendar/GroupRoster';
import type { CalEvent } from '../../calendar/types';
import { act } from '../../cards/data';
import { cPost, errorText, useToday } from '../api';
import { FormRenderer } from '../FormRenderer';
import type { Answers, FormDefinition } from '../forms-eval';
import { LoadError } from '../shared';
import { minutesBetween, useNote, useNoteTemplates } from './data';
import { timeWords } from './NotePaper';
import { TimeInput, UserInput } from '../../../platform/FieldInput';
import { NoteDocument, noteTone } from './NoteParts';
import { Chip } from './NoteSlots';
import { PhraseArea, Phrases } from './phrases';
import '../../../styles/careplan.css';
import '../../../styles/document.css';
import '../../../styles/note.css';

interface Person { member_id: string; name: string; attendance: string | null; came: boolean; /** Took part without telehealth consent: no note yet. */ held: boolean; evidence: string | null; narrative: string | null; content: Answers; minutes: number | null; note: { id: string; number: string; status: string; mine: boolean } | null }
interface View { id: string; version: string; number: string; event: CalEvent; shared: { narrative: string | null; content: Answers }; template_form_id: string | null; template: { definition: FormDefinition; version: number } | null; people: Person[]; off_roster: number; core_services: string[]; time: { start: string | null; end: string | null }; contact_method: string | null; facilitator_id: string | null; measured: { start: string; end: string } | null; visit_id: string | null; ecm: boolean; over: boolean; roll_call: { open: boolean; done: boolean; at: string | null }; canceled: boolean; can: { write: boolean; roll: boolean } }
const many = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;

/** The template's "shared" section is filled in once for the group; the rest is each person's own. */
function splitTemplate(def: FormDefinition | null): { shared: FormDefinition | null; own: FormDefinition | null } {
  if (!def) return { shared: null, own: null }; const has = def.pages.some((p) => p.sections.some((s) => s.key === 'shared')); if (!has) return { shared: null, own: def };
  const part = (keep: (key: string) => boolean): FormDefinition | null => { const pages = def.pages.map((p) => ({ ...p, sections: p.sections.filter((s) => keep(s.key)) })).filter((p) => p.sections.length); return pages.length ? { ...def, pages, scoring: undefined, alerts: undefined, stops: undefined, skips: undefined, validations: undefined } : null; };
  return { shared: part((k) => k === 'shared'), own: part((k) => k !== 'shared') };
}

type Part = { narrative?: string | null; content?: Answers; minutes?: number | null };
/** The ways a group can meet. */
const HOW = ['in_person', 'video', 'phone'];
interface Draft { facilitator_id?: string | null; narrative?: string | null; content?: Answers; template_form_id?: string | null; core_services?: string[]; start?: string | null; end?: string | null; contact_method?: string | null; people: Record<string, Part> }
/** Saves a moment after the last change. What could not be saved stays on the page and says so. */
function useGroupDraft(view: View, reload: () => void) {
  const [local, setLocal] = useState<Draft>({ people: {} }); const pending = useRef<Draft>({ people: {} }); const version = useRef(view.version); const [state, setState] = useState<'idle' | 'dirty' | 'saving' | 'error'>('idle'); const [at, setAt] = useState<string>(view.version); const [error, setError] = useState<string | null>(null); const timer = useRef<number | undefined>(undefined); const flight = useRef<Promise<boolean> | null>(null);
  const waiting = () => Object.keys(pending.current).length > 1 || Object.keys(pending.current.people).length > 0;
  const save = useCallback(async (): Promise<boolean> => {
    window.clearTimeout(timer.current); while (flight.current) await flight.current; if (!waiting()) return true; const { people, ...rest } = pending.current; pending.current = { people: {} }; setState('saving');
    const run = (async () => {
      try { const r = await act<{ version: string }>('save_group_notes', { id: view.id, version: version.current, ...rest, ...(Object.keys(people).length ? { people: Object.entries(people).map(([member_id, p]) => ({ member_id, ...p })) } : {}) }); version.current = r.version; setAt(r.version); setError(null); setState(waiting() ? 'dirty' : 'idle'); return true; }
      catch (e) { pending.current = { ...rest, ...pending.current, people: { ...people, ...pending.current.people } }; setError(errorText(e)); setState('error'); return false; } finally { flight.current = null; }
    })(); flight.current = run; return run;
  }, [view.id]);
  const later = () => { setState('dirty'); window.clearTimeout(timer.current); timer.current = window.setTimeout(() => void save(), 800); };
  const set = (patch: Omit<Draft, 'people'>) => { setLocal((was) => ({ ...was, ...patch })); Object.assign(pending.current, patch); later(); };
  const setPerson = (id: string, patch: Part) => { setLocal((was) => ({ ...was, people: { ...was.people, [id]: { ...was.people[id], ...patch } } })); pending.current.people[id] = { ...pending.current.people[id], ...patch }; later(); };
  useEffect(() => { const ask = (e: BeforeUnloadEvent) => { if (waiting() || flight.current) e.preventDefault(); }; window.addEventListener('beforeunload', ask); return () => { window.removeEventListener('beforeunload', ask); window.clearTimeout(timer.current); if (waiting()) void save(); }; }, [save]);
  return { local, state, at, error, save, set, setPerson, discard: () => { pending.current = { people: {} }; reload(); } };
}

/** One note after the other, as it will be signed. Signing is possible when each of them was opened. */
function ReadAndSign({ people, id, onClose, onDone }: { people: Person[]; id: string; onClose: () => void; onDone: () => void }) {
  const { meta } = useMeta(); const { message } = App.useApp(); const [at, setAt] = useState(0); const [read, setRead] = useState<string[]>([]); const [attest, setAttest] = useState(false); const [busy, setBusy] = useState(false); const [left, setLeft] = useState<Array<{ id: string; number: string; message: string }>>([]);
  const now = people[at]!; const q = useNote(now.note!.id); const last = at === people.length - 1; const view = q.data; const seen = view && !read.includes(now.note!.id) ? [...read, now.note!.id] : read;
  const go = (to: number) => { setRead(seen); setAt(to); };
  const sign = async () => { setBusy(true); try { const r = await cPost<{ signed: number; problems: Array<{ id: string; number: string; message: string }> }>(`/group-sessions/${id}/sign-notes`, { read: seen }); if (r.signed) message.success(`${many(r.signed, 'note')} signed`); if (r.problems.length) setLeft(r.problems); else onDone(); } catch (e) { message.error(errorText(e)); } finally { setBusy(false); } };
  return (
    <Modal open width={720} className="nt-sign" title={left.length ? `${many(left.length, 'note')} not signed` : `Note ${at + 1} of ${people.length}: ${now.name}`} onCancel={left.length ? onDone : onClose} destroyOnHidden
      footer={left.length ? <Button type="primary" onClick={onDone}>Done</Button> : <>{at > 0 && <Button onClick={() => go(at - 1)}>Back</Button>}{last ? <Button type="primary" disabled={!attest || seen.length < people.length} loading={busy} onClick={() => void sign()}>Sign {many(people.length, 'note')}</Button> : <Button type="primary" disabled={!view} onClick={() => go(at + 1)}>Next note</Button>}</>}>
      {left.length ? <ul className="nt-list l-list">{left.map((p) => <li key={p.id}><Link to={`/notes/${p.id}`}>{p.number}</Link><p>{p.message}</p></li>)}</ul> : (
        <>
          <div className="nt-preview" tabIndex={0} aria-label={`Note about ${now.name}`} key={now.note!.id}>{view ? <NoteDocument note={view.note} template={view.template?.definition} goals={view.goals} words={view.words.parts} signatures={false} idPrefix={`g${at}`} /> : q.error ? <LoadError error={q.error} onRetry={() => void q.refetch()} /> : <Skeleton active />}</div>
          {last && <><p>Signing as <b>{meta.user.name}{meta.membership.credentials ? `, ${meta.membership.credentials}` : ''}</b></p><Checkbox checked={attest} onChange={(e) => setAttest(e.target.checked)}>I attest that I wrote these notes and that they are accurate and complete.</Checkbox></>}
        </>
      )}
    </Modal>
  );
}

function Session({ view, reload }: { view: View; reload: () => Promise<unknown> }) {
  const { option, picklist, personName } = useMeta(); const { message, modal } = App.useApp(); const client = useQueryClient(); const today = useToday(); const templates = useNoteTemplates('group_session'); const all = useNoteTemplates(); const draft = useGroupDraft(view, () => void reload()); const { local } = draft; const [rolling, setRolling] = useState(false); const [signing, setSigning] = useState<Person[] | null>(null); const [busy, setBusy] = useState(false);
  const { event, people } = view; const made = people.some((p) => p.note); const writes = view.can.write && !view.canceled; const shares = writes && !made; const parts = useMemo(() => splitTemplate(view.template?.definition ?? null), [view.template]);
  const came = people.filter((p) => p.came); const held = came.filter((p) => p.held && !p.note); const missing = came.filter((p) => !p.note && !p.held); const mine = people.filter((p) => p.note?.mine && p.note.status === 'draft'); /** Core services can be chosen until the notes are signed. */ const choosing = writes && (!made || mine.length > 0); const { over } = view; const narrative = local.narrative !== undefined ? local.narrative : view.shared.narrative; const content = local.content ?? view.shared.content;
  const start = local.start !== undefined ? local.start : view.time.start; const end = local.end !== undefined ? local.end : view.time.end; const length = minutesBetween(start, end);
  const services = local.core_services ?? view.core_services; const method = local.contact_method !== undefined ? local.contact_method : view.contact_method; const leads = local.facilitator_id !== undefined ? local.facilitator_id : view.facilitator_id; const lacks = !leads ? 'who' : !length ? 'time' : !method ? 'method' : view.ecm && !services.length ? 'core' : null;
  const press = (id: string) => { const el = document.getElementById(id); el?.scrollIntoView({ block: 'center' }); el?.click(); };
  const refresh = async () => { await client.invalidateQueries({ queryKey: ['clinical'] }); await reload(); };
  // The topic given at roll call is the topic of the notes: asked once. It stays a draft the facilitator can change.
  const rollTopic = String((event as { class_topic?: string | null }).class_topic ?? '').trim(); const asksTopic = useMemo(() => JSON.stringify(parts.shared ?? null).includes('"group_topic"'), [parts.shared]);
  useEffect(() => { if (shares && asksTopic && rollTopic && !String(content.group_topic ?? '').trim()) draft.set({ content: { ...content, group_topic: rollTopic } }); }, [rollTopic, shares, asksTopic]); // eslint-disable-line react-hooks/exhaustive-deps
  // So is the start that was entered at roll call. The end is what the facilitator writes.
  const rollStart = view.roll_call.done && event.started_at ? zoned(event.started_at).format('HH:mm') : null;
  useEffect(() => { if (shares && rollStart && !start) draft.set({ start: rollStart }); }, [rollStart, shares]); // eslint-disable-line react-hooks/exhaustive-deps
  const create = async () => { setBusy(true); try { if (!(await draft.save())) return; const r = await act<{ created: number }>('create_group_notes', { id: view.id }); message.success(`${many(r.created, 'note')} created as ${r.created === 1 ? 'a draft' : 'drafts'}`); await refresh(); } catch (e) { message.error(errorText(e)); } finally { setBusy(false); } };
  const pickTemplate = (id: string | null) => { const go = async () => { draft.set({ template_form_id: id, content: {} }); if (await draft.save()) await reload(); }; if (Object.keys(content).length) modal.confirm({ title: 'Change template?', content: 'The answers in the shared part are removed.', okText: 'Change template', onOk: go }); else void go(); };
  const attendance = (p: Person) => (p.attendance ? option('group_attendance', p.attendance)?.label ?? p.attendance : null);
  const step = (title: ReactNode, detail?: ReactNode, warn?: boolean) => <p className={`pl-step${warn ? ' is-warn' : ''}`}>{warn && <Icon name="warning" />}<span><b>{title}</b>{detail && <span>{detail}</span>}</span></p>;
  const next = view.canceled ? step('This session was canceled') : !people.length ? step('Add the people to the roster', 'The roster belongs to the appointment in the calendar', true) : !view.roll_call.open ? step('The session has not started yet') : !view.roll_call.done ? step('Take the roll call', 'Attendance determines who gets a note', true) : !came.length ? step('No one attended', 'There are no notes to write') : missing.length ? step(made ? `${many(missing.length, 'person has', 'people have')} no note yet` : lacks === 'who' ? 'Choose who led the session' : lacks === 'time' ? 'Add when the session started and ended' : lacks === 'method' ? 'Choose the contact method' : lacks ? 'Select the ECM core services' : `Write the shared part, then create ${many(missing.length, 'note')}`, over ? undefined : 'Notes are made after the session has ended') : mine.length ? step(`Read and sign ${many(mine.length, 'note')}`) : held.length ? step(`${many(held.length, 'person has', 'people have')} no telehealth consent`, 'Their note can be made after the consent is recorded', true) : step('All notes are signed or awaiting their authors');
  const main = view.canceled ? null : !view.roll_call.done ? view.can.roll && <Button type="primary" disabled={!view.roll_call.open && people.length > 0} onClick={() => setRolling(true)}>{people.length ? 'Take roll call' : 'Open roster'}</Button> : missing.length && writes && lacks ? <Button type="primary" onClick={() => press(lacks === 'who' ? 'gs-who' : lacks === 'time' ? 'gs-time' : lacks === 'method' ? 'gs-method' : 'gs-core')}>{lacks === 'who' ? 'Choose facilitator' : lacks === 'time' ? 'Add the time' : lacks === 'method' ? 'Choose contact method' : 'Select core services'}</Button> : missing.length && writes ? <Button type="primary" loading={busy} disabled={!over} onClick={() => void create()}>Create {many(missing.length, 'note')}</Button> : mine.length ? <Button type="primary" icon={<Icon name="signature" />} onClick={() => setSigning(mine)}>Read and sign</Button> : null;
  const state = draft.state === 'error' ? 'Not saved' : draft.state === 'idle' ? `Saved ${formatClock(draft.at)}` : 'Saving…'; const formats = [...new Map([...(templates.data?.forms ?? []), ...(all.data?.forms ?? [])].map((f) => [f.id, f])).values()];
  return (
    <div className="pl nt">
      <Head title={event.title || 'Group session'} back={{ to: '/notes?tab=groups', label: 'Group sessions' }} status={<Status tone={view.canceled ? 'warn' : made ? (missing.length || people.some((p) => p.note?.status === 'draft') ? 'info' : 'good') : 'none'}>{view.canceled ? 'Canceled' : !made ? (!over && !view.roll_call.done ? 'Not held yet' : !view.roll_call.done ? 'Roll call missing' : !came.length ? 'No one came' : 'Notes to write') : people.some((p) => p.note?.status === 'draft') || missing.length ? 'Notes to sign' : 'Notes signed'}</Status>}
        about={<><span>{formatDate(event.start_at)}{formatClock(event.start_at) !== formatClock(event.end_at) && <>, <span className="ss-nowrap">{formatClock(event.start_at)} to {formatClock(event.end_at)}</span></>}</span>{event.staff_id && <span>{personName(event.staff_id)}</span>}<span>{view.number}</span></>}
        actions={<><MoreActions items={[...(view.can.roll && view.roll_call.done ? [{ key: 'roll', label: 'Change roll call', onClick: () => setRolling(true) }] : []), { key: 'cal', label: <Link to={`/o/calendar_event/${event.instance_id.slice(0, 36)}`}>Open calendar entry</Link> }, historyItem('group_session', view.id)]} />{main}</>} />
      <Notice of={[draft.state === 'error' && { tone: 'warn', title: 'Your last changes are not saved', why: draft.error, action: <span className="dc-do"><Button size="small" onClick={() => void draft.save()}>Try again</Button><Button size="small" type="text" onClick={draft.discard}>Show saved version</Button></span> }, view.off_roster > 0 && { tone: 'warn', title: `Notes exist for ${many(view.off_roster, 'person', 'people')} no longer on the roster`, why: 'The text is saved but not included in any note. Add them back to the roster to use it.' }]} />
      <div className="dc has-margin nt-group"><div className="dc-cols">
        <article className="dc-paper pl-foot">
          <header className="pl-letter"><p className="pl-letterhead"><b>{event.title}</b><span>{writes ? state : ''}</span></p></header>
          <section>
            {parts.shared ? <><h2 className="ss-sr-only">About the group</h2><FormRenderer def={parts.shared} answers={content} onChange={shares ? (a) => draft.set({ content: a }) : undefined} readOnly={!shares} today={today} idPrefix="gs" /></>
              : shares ? <WriteWithAi textOnly place="note" recordId={null} memberId={null} field="shared_narrative" name="About the group" value={narrative ?? ''} onChange={(v) => draft.set({ narrative: v })} label={<h2>About the group</h2>} className="nt-ai"><PhraseArea id="gs-text" value={narrative ?? ''} onChange={(v) => draft.set({ narrative: v })} placeholder="What the group did, the same for everyone" autoSize={{ minRows: 4, maxRows: 24 }} spellCheck /></WriteWithAi> : <><h2>About the group</h2>{narrative ? <p className="cl-pre l-any l-pre">{narrative}</p> : <p className="pl-none">Not recorded</p>}</>}
            {shares && <p className="nt-hint">This goes into every person’s note, so don’t name anyone here.</p>}
          </section>
          <section>
            <h2>People</h2>{!people.length && <p className="pl-none">No one is on the roster</p>}
            {people.map((p) => { const own = local.people[p.member_id] ?? {}; const text = own.narrative !== undefined ? own.narrative : p.narrative; const answers = own.content ?? p.content; const open = writes && !p.note && (p.came || !p.attendance); return (
              <article key={p.member_id} className="nt-person" aria-label={p.name}>
                <header><Link to={`/o/member/${p.member_id}`}>{p.name}</Link>{attendance(p) ? <Status tone={p.came ? 'none' : 'warn'}>{attendance(p)}</Status> : <span className="pl-none">No attendance yet</span>}{p.note ? <Link className="nt-to" to={`/notes/${p.note.id}`}>{p.note.number} <Status tone={noteTone(p.note)}>{option('note_status', p.note.status)?.label ?? p.note.status}</Status></Link> : open && <label className="nt-to">Minutes <InputNumber size="small" min={0} max={1440} value={own.minutes !== undefined ? own.minutes : p.minutes} placeholder={length ? String(length) : undefined} onChange={(v) => draft.setPerson(p.member_id, { minutes: v })} aria-label={`Minutes for ${p.name}`} /></label>}</header>
                {open && (parts.own ? <FormRenderer def={parts.own} answers={answers} onChange={(a) => draft.setPerson(p.member_id, { content: a })} today={today} idPrefix={`g-${p.member_id}`} /> : <Phrases memberId={p.member_id}><PhraseArea id={`g-${p.member_id}`} value={text ?? ''} onChange={(v) => draft.setPerson(p.member_id, { narrative: v })} placeholder={`How ${p.name.split(', ').pop()} took part and responded`} autoSize={{ minRows: 2, maxRows: 16 }} spellCheck /></Phrases>)}
                {p.held && !p.note && <p className="nt-need"><Icon name="warning" />No telehealth consent on file. The note waits for it.{view.visit_id && <> <Link to={`/visits/${view.visit_id}`}>Record consent on the visit</Link></>}</p>}
                {!p.came && p.attendance && <p className="nt-hint">Did not take part, so there is no note. The calendar keeps the attendance.</p>}
              </article>
            ); })}
          </section>
        </article>
        <aside className="pg-side nt-aside">
          <div className="pl-next" tabIndex={-1}><Side title="Next step">{next}</Side></div>
          <Side title="Format" extra={shares && <Dropdown trigger={['click']} menu={{ className: 'nt-menu', items: [{ key: '-', label: 'No template', onClick: () => pickTemplate(null) }, ...formats.map((f) => ({ key: f.id, label: f.name, onClick: () => pickTemplate(f.id) }))] }}><Button type="link" size="small">Change</Button></Dropdown>}>{step(formats.find((f) => f.id === view.template_form_id)?.name ?? 'No template')}</Side>
          <Side title="Session"><Facts items={[['Facilitator', <Chip key="w" id="gs-who" label="Facilitator" on={shares} content={<UserInput aria-label="Facilitator" value={leads ?? undefined} onChange={(v) => draft.set({ facilitator_id: (v as string | null) ?? null })} />}>{leads ? personName(leads) : <span className={shares ? 'pl-open' : 'pl-none'}>{shares && <Icon name="warning" />}{shares ? 'Choose' : 'Not recorded'}</span>}</Chip>], ['Time', <><Chip key="t" id="gs-time" label="When it started and ended" on={shares} content={<div className="nt-times"><label htmlFor="gs-start">Start</label><TimeInput id="gs-start" value={start ?? undefined} onChange={(v) => draft.set({ start: v ?? null })} /><label htmlFor="gs-end">End</label><TimeInput id="gs-end" value={end ?? undefined} onChange={(v) => draft.set({ end: v ?? null })} />{start && end && !length && <p className="nt-need"><Icon name="warning" />The end time is before the start time.</p>}</div>}>{length ? timeWords({ start_time: start, end_time: end, duration_minutes: length }) : <span className={shares ? 'pl-open' : 'pl-none'}>{shares && <Icon name="warning" />}{shares ? 'Add the time' : 'Not recorded'}</span>}</Chip>{shares && view.measured && !start && !end && <Button key="u" type="link" size="small" onClick={() => draft.set({ start: view.measured!.start, end: view.measured!.end })}>Use visit time, {formatTime(view.measured.start)} to {formatTime(view.measured.end)}</Button>}</>], ['Contact method', <Chip key="m" id="gs-method" label="Contact method" on={shares} content={<Radio.Group className="nt-checks" value={method} onChange={(e) => draft.set({ contact_method: e.target.value as string })} options={HOW.map((v) => ({ value: v, label: option('outreach_method', v)?.label ?? v }))} />}>{method ? option('outreach_method', method)?.label ?? method : <span className={shares ? 'pl-open' : 'pl-none'}>{shares && <Icon name="warning" />}{shares ? 'Choose' : 'Not recorded'}</span>}</Chip>], event.class_topic ? ['Topic', event.class_topic] : null, view.roll_call.done ? ['Attended', `${came.length} of ${people.length}`] : ['Enrolled', people.length], event.service_code ? ['Procedure code', event.service_code] : null, ['Billable', event.billable === false ? 'No' : 'Yes'], view.ecm || services.length ? ['ECM core services', <Chip key="s" id="gs-core" label="ECM core services" on={choosing} content={<Checkbox.Group className="nt-checks" value={services} onChange={(v) => draft.set({ core_services: v as string[] })} options={(picklist('ecm_core_service')?.options ?? []).filter((o) => o.active !== false).map((o) => ({ value: o.value, label: o.label }))} />}>{services.length ? services.map((s) => option('ecm_core_service', s)?.label ?? s).join(', ') : <span className={choosing ? 'pl-open' : 'pl-none'}>{choosing && <Icon name="warning" />}{choosing ? 'Select ECM core services' : 'Not recorded'}</span>}</Chip>] : null]} /></Side>
        </aside>
      </div></div>
      {rolling && <ConfigProvider componentDisabled={false}><CalHost><GroupRosterDrawer event={event} onClose={() => { setRolling(false); void refresh(); }} /></CalHost></ConfigProvider>}
      {signing && <ReadAndSign id={view.id} people={signing} onClose={() => setSigning(null)} onDone={() => { setSigning(null); void refresh(); }} />}
    </div>
  );
}

export function GroupSessionPage() {
  const { id } = useParams(); const q = useQuery({ queryKey: ['clinical', 'group-notes', id], queryFn: () => act<View>('get_group_notes', { id }), enabled: Boolean(id) }); const [copy, setCopy] = useState(0);
  if (q.error) return <Page><LoadError page error={q.error} onRetry={() => void q.refetch()} /></Page>; if (!q.data) return <Page><Skeleton active paragraph={{ rows: 10 }} /></Page>;
  // The page keeps its own copy while someone types; it starts again from the saved one when the page itself asks for it.
  return <Page><Session key={copy} view={q.data} reload={async () => { await q.refetch(); setCopy((n) => n + 1); }} /></Page>;
}
