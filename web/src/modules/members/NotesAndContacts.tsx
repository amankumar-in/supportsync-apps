// The place "Notes and contacts" of a member: everything that happened between the agency and this person, in one list by date, and what to do next. A visit or a call and its note are one
// row (what was said is written once: the note starts from the contact), a try that reached nobody is one line, a text or email conversation is one row that opens. On top, what waits for
// this person and how the contacts of this month (or the tries of outreach) stand; beside the list, what the member allows. Precedents, looked at on Mobbin on 2026-12-28: Calendly's page of
// a contact (one list by day of meetings, emails and notes), HubSpot's activities of a contact (tabs over one list, "Log call"), Attio's record with its facts beside the activity.
import { useQuery } from '@tanstack/react-query';
import { App, Button, Checkbox, Drawer, Modal, Select, Skeleton } from 'antd';
import dayjs from 'dayjs';
import { Fragment, useMemo, useState, type ReactNode } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { useAsked } from '../../lib/asked';
import { api } from '../../lib/api';
import { dialOf } from '../../lib/phone-note';
import { Dial } from '../../platform/Dial';
import { agencyToday, count, dueWords, formatDate, formatDateTime, formatPhone, zoned } from '../../lib/format';
import { memberAddress } from '../../lib/member-places';
import { useMeta } from '../../lib/meta';
import { useRecord, useRecords } from '../../lib/records';
import type { RecordRow } from '../../lib/types';
import { AskAdmin } from '../../platform/denied';
import { PlaceActions } from '../../platform/Places';
import { MoreFilters } from '../../platform/Views';
import { Rows } from '../../ui/Cards';
import { type Chip, FilterChips } from '../../ui/FilterChips';
import { Icon, type IconName } from '../../ui/Icon';
import { ListSearch } from '../../ui/ListBar';
import { Facts, MoreActions, Nothing, Notice, Panel, Status, type Tone } from '../../ui/Page';
import { useSize } from '../../ui/size';
import { act } from '../cards/data';
import { cPost, errorText, useMemberEpisodes, type FormRow } from '../clinical/api';
import { ChartPaper } from '../clinical/ChartPaper';
import { usePickLabel } from '../clinical/shared';
import { NOT_IN_CHART, useNoteTemplates, type NoteRow } from '../clinical/notes/data';
import { PickFilter, rowFromNote, standing } from '../clinical/notes/NoteList';
import { CHANNEL_LABELS, type Thread } from '../messaging/data';
import { useCommunicationLog } from '../messaging/Permissions';
import { sign, useRecordMessages } from '../messaging/RecordMessages';
import { useCase, type Overview } from './case';
import { ContactDialog, UnableToReach } from './ContactDialog';
import { isOutreach, NOT_REACHED, pairNotes, REACHED, useContactContext, useNoteFrom, WAY_ICON, type Attempt } from './contact';
import { caseWithin, inCase, ListCase, useListCase } from './ListCase';
import '../../styles/clinical.css';
import '../../styles/notes.css';
import '../../styles/member.css';
import '../../styles/member-contact.css';
import '../../styles/member-plan-notes.css';

type ProgramCounts = { contacts?: { months: Array<{ month: string; n: number }>; least: number } | null; outreach?: { attempts: number | null; in_person: number | null; days: number | null; made: { n: number; in_person: number } } | null } | null;

/** How the contacts of this month stand, or the tries of outreach: the month, the figure, one or two sentences, and by when the next one is due. */
function Count({ head, figure, children, action }: { head: string; figure: string; children?: ReactNode; action?: ReactNode }) {
  return <section className="pg-panel nc-count" aria-label={head}><h2>{head}</h2><p className="nc-figure">{figure}</p>{children && <p>{children}</p>}{action}</section>;
}
const COMING: Record<string, string> = { Today: 'today', Tomorrow: 'tomorrow' };
function Standing({ memberId, d, made: reached, visit, unsigned, asks }: { memberId: string; d: Overview; /** Contacts of this month that reached the member. */ made: number; /** The next planned visit. */ visit: string | null; /** Notes of this month that are not signed. */ unsigned: number; /** This person may add a contact. */ asks: boolean }) {
  const ctx = useContactContext(memberId, isOutreach(d.episode?.stage)).data; const [asking, setAsking] = useState(false); const ep = d.episode; const month = dayjs(d.today).format('MMMM');
  const open = ep && ep.stage !== 'closed' && ep.stage !== 'closing'; const program = (d as Overview & { program?: ProgramCounts }).program; const outreach = open && isOutreach(ep.stage);
  const next = !open ? null : outreach ? ctx?.nextAttemptOn ?? null : ep.next_contact_due; const due = next ? dueWords(next, d.today) : null;
  const day = (on: string) => formatDate(on).replace(new RegExp(`, ${d.today.slice(0, 4)}$`), '');
  if (outreach) {
    const utr = ctx?.unableToReach; const need = ep.outreach_attempts_required ?? program?.outreach?.attempts ?? null; const tries = ep.outreach_attempts;
    const figure = need ? `${tries} of ${need} tries` : count(tries, 'try', 'tries');
    const panel = asking && utr && <Drawer open size={640} title={utr.eligible ? 'Ask the supervisor' : 'Unable to reach'} onClose={() => setAsking(false)} destroyOnHidden><UnableToReach memberId={memberId} state={utr} canLog open onDone={() => setAsking(false)} /></Drawer>;
    if (utr?.review?.status === 'pending') return <Count head="Outreach" figure={figure}>“Unable to reach” was proposed. The case stays open until the supervisor decides.</Count>;
    if (utr?.eligible) return <><Count head="Outreach" figure={figure} action={asks ? <Button onClick={() => setAsking(true)}>Ask the supervisor</Button> : undefined}>Every try the plan asks for is made. The supervisor decides whether the case closes as “unable to reach”.</Count>{panel}</>;
    const more = utr?.needs.filter((n) => !n.startsWith('nothing') && !/more attempt/.test(n)) ?? [];
    return <><Count head="Outreach" figure={figure}>
      {ep.engagement_status === 'accepted' && 'The member agreed to take part. '}
      {due && <>{due.look === 'is-late' ? <span className="is-late">The next try was due {day(next!)}.</span> : due.look === 'is-today' ? 'The next try is due today.' : `Next try ${day(next!)}.`} </>}{more.length > 0 && `Still needed: ${more.join('; ')}. `}{ep.outreach_period && `Outreach runs until ${day(ep.outreach_period.ends)}.`}
      {asks && utr?.applies && ep.engagement_status !== 'accepted' && <> When nobody can be found, <button type="button" className="mc-inline" onClick={() => setAsking(true)}>propose “unable to reach”</button>.</>}
    </Count>{panel}</>;
  }
  // Where the plan counts contacts, only signed notes count; without such a rule the figure is every contact that reached the member.
  const c = open ? program?.contacts : null; const done = c ? c.months.at(-1)?.n ?? 0 : reached;
  const [y, m] = d.today.split('-').map(Number); const end = new Date(Date.UTC(y!, m!, 0)).toISOString().slice(0, 10); const left = c ? c.least - done : 0;
  const coming = visit ? zoned(visit).format('YYYY-MM-DD') : null; const soon = coming ? (coming === d.today ? 'today' : dayjs(coming).diff(dayjs(d.today), 'day') === 1 ? COMING.Tomorrow : `on ${day(coming)}`) : null;
  return (
    <Count head={month} figure={count(done, 'contact')}>
      {c && `${c.least} ${c.least === 1 ? 'is' : 'are'} needed each month. `}{left > 0 && <span className={due && due.look !== '' && next! <= end ? 'is-late' : undefined}>{left} more by {day(end)}. </span>}
      {due?.look === 'is-late' && <span className="is-late">One was due {day(next!)}. </span>}{due?.look === 'is-today' && 'One is due today. '}
      {c && unsigned > 0 && `${count(unsigned, 'note')} not signed yet; only signed notes count. `}
      {soon ? `The next one is the visit ${soon}.` : next && due!.look !== 'is-late' && due!.look !== 'is-today' && `Next one by ${day(next)}.`}
    </Count>
  );
}

/** How the member is reached and what may be sent: what somebody reads before calling or writing. */
function Reaching({ member, name, onTexts }: { member: RecordRow; name: string; onTexts: () => void }) {
  const { can, option } = useMeta(); const id = String(member.id); const q = useCommunicationLog('member', id, can('conversation.view')); const data = q.data; const r = data?.rules; const p = data?.person;
  const language = (v: unknown) => (v ? option('language', String(v))?.label ?? String(v) : ''); const clock = (t: string) => dayjs(`2000-01-01T${t}`).format('h:mm A');
  const speaks = language(r?.spoken_language ?? member.spoken_language); const reads = language(r?.written_language ?? member.written_language);
  const sends = (channel: 'sms' | 'email'): [ReactNode, boolean] => {
    const a = data?.addresses.find((x) => x.channel === channel); if (!a?.address) return [channel === 'sms' ? 'No phone number' : 'No address', false];
    if (p?.safetyHold) return ['Only “Please call us”', true]; if (channel === 'sms' && p?.unsafeToText) return ['Never, unsafe to text', true];
    return a.optedOut ? ['Opted out', true] : [a.permission ? 'OK' : 'Not agreed yet', false];
  };
  const answer = (v: unknown) => (v === true ? 'OK' : v === false ? 'No' : 'Not asked yet');
  const texts = data ? sends('sms') : null; const email = data ? sends('email') : null; const voicemail = r ? r.ok_voicemail : member.ok_voicemail;
  const rows: Array<false | null | undefined | [string, ReactNode, boolean?]> = [
    ['Phone', !dialOf(member).dial && !member._masked?.includes('phone') ? 'Not on file' : <Dial of={member} id={id} />],
    ['Best time', String(member.best_time ?? '') || 'Not asked yet'],
    ['Voicemail', voicemail === false ? 'Never' : answer(voicemail), voicemail === false],
    texts && ['Texts', <button key="t" type="button" className="mc-inline nc-plain" onClick={onTexts}>{texts[0]}</button>, texts[1]],
    email && ['Email', <button key="e" type="button" className="mc-inline nc-plain" onClick={onTexts}>{email[0]}</button>, email[1]],
    Boolean(r?.safe_phone) && ['Safe number', formatPhone(String(r!.safe_phone))],
    Boolean(r?.quiet_start && r.quiet_end) && ['Quiet hours', `${clock(r!.quiet_start!)} to ${clock(r!.quiet_end!)}`],
    Boolean(r?.discreet_notices) && ['Notices', 'Say nothing about care'],
    ['Language', speaks ? (reads && reads !== speaks ? `Speaks ${speaks}, reads ${reads}` : speaks) : 'Not asked yet'],
  ];
  return (
    <section className="pg-panel nc-reach" aria-label={`Reaching ${name}`}>
      <header><h2>Reaching {name}</h2>{can('member.edit') && <Link to={`/o/member/${id}?tab=notes&edit=1&field=best_time`} className="mo-add"><Button>Edit</Button></Link>}</header>
      <dl className="pg-facts">{rows.filter((x): x is [string, ReactNode, boolean?] => Boolean(x)).map(([k, v, bad]) => <div key={k}><dt>{k}</dt><dd className={bad ? 'is-late' : undefined}>{v}</dd></div>)}</dl>
    </section>
  );
}

/** One contact, opened: everything that was logged, what it led to, and what can be done with it. */
function Entry({ id, note, corrected, episode, memberId, onClose, onCorrect }: { id: string; note: RecordRow | undefined; corrected: boolean; episode: Overview['episode']; memberId: string; onClose: () => void; onCorrect: () => void }) {
  const { option, personName, can } = useMeta(); const q = useRecord('outreach_attempt', id); const r = q.data; const write = useNoteFrom(memberId); const label = (list: string, v: unknown) => (v ? option(list, v)?.label ?? String(v) : ''); const a = r as unknown as Attempt | undefined;
  const text = (k: string) => (r?.[k] === null || r?.[k] === undefined || r[k] === '' ? '' : String(r[k])); const used = text('contact_used');
  return (
    <Drawer open size="var(--ss-panel)" rootClassName="mc-drawer" title={r ? `${label('outreach_method', r.method)}, ${formatDate(zoned(String(r.attempted_at)).format('YYYY-MM-DD'))}` : 'Contact'} onClose={onClose} destroyOnHidden
      footer={a && <div className="mc-foot"><span>{can('outreach_attempt.create') && !corrected && <Button onClick={onCorrect}>Correct</Button>}</span>{note ? <Link to={`/notes/${note.id}`}><Button type="primary">Open the note</Button></Link> : can('note.create') && !corrected && <Button type="primary" loading={write.busy !== null} onClick={() => void write.start(a, episode)}>Write note</Button>}</div>}>
      {q.isLoading ? <Skeleton active /> : !r || !a ? <Nothing title="This contact could not be opened" action={<Button onClick={() => void q.refetch()}>Try again</Button>} /> : (
        <div className="mc">
          <p className="mc-line"><Status tone={REACHED.includes(a.outcome) ? 'good' : a.outcome === 'declined' || a.outcome === 'refused_contact' ? 'warn' : 'none'}>{label('outreach_outcome', a.outcome_own ?? a.outcome)}</Status>{corrected && <Status tone="none">Corrected by a later entry</Status>}{a.corrects_id && <Status tone="info">Corrects an earlier entry</Status>}</p>
          {a.comment ? <blockquote className="mc-words">{a.comment}</blockquote> : <p className="mc-quiet">Nothing was written down.</p>}
          <Facts items={[
            ['When', formatDateTime(a.attempted_at)], a.duration_minutes !== null && ['Minutes', String(a.duration_minutes)], ['Who', personName(a.staff_id) || 'Unknown'], text('took_place') && ['Talked', label('contact_took_place', r.took_place)],
            used && ['Used', /^[+\d(][\d\s()+-]+$/.test(used) ? formatPhone(used) : used], text('place_of_service') && ['Where', label('place_of_service', r.place_of_service)], r.mobile_team === true && ['Mobile team', 'Went to the member'], text('next_attempt_on') && ['Next try', formatDate(r.next_attempt_on)],
            text('declined_by') && ['Who decided', label('declined_by', r.declined_by)], r.wants_other_programs === true && ['Other programs', 'Wants to hear about them'], text('consent_exception') && ['Made without consent', text('consent_exception')], r.billable === false && ['Billing', `Does not count${text('not_billable_reason') ? `: ${label('non_billable_reason', r.not_billable_reason).toLowerCase()}` : ''}`],
          ]} />
          <Link to={`/o/outreach_attempt/${id}`}>All fields and history</Link>
        </div>
      )}
    </Drawer>
  );
}

interface Service { value: string; label: string; note_on: string | null; note_id: string | null; goals: number; goal_on: string | null }
/** Which of the seven services of ECM a signed note of this month shows: one line, and behind it a row for each service. */
function CoreServices({ episodeId }: { episodeId: string }) {
  const [open, setOpen] = useState(false); const q = useQuery({ queryKey: ['core-services', episodeId], queryFn: () => act<{ services: Service[] }>('get_core_services', { episode_id: episodeId }) });
  const rows = q.data?.services ?? []; if (!rows.length) return null; const today = agencyToday(); const given = (s: Service) => Boolean(s.note_on && s.note_on.slice(0, 7) === today.slice(0, 7));
  const said = (s: Service) => (given(s) ? formatDate(s.note_on) : s.note_on ? `Last on ${formatDate(s.note_on)}` : s.goals ? `On ${s.goals === 1 ? '1 goal' : `${s.goals} goals`}, no note yet` : undefined);
  return (
    <Panel>
      <button type="button" className="cd-row mpn-fold" aria-expanded={open} onClick={() => setOpen(!open)}><span className="cd-row-words"><b>Core services this month: {rows.filter(given).length} of {rows.length}</b></span><Icon name={open ? 'up' : 'down'} size={16} className="cd-go" /></button>
      {open && <><p className="mb-none">The services of ECM. A signed note says which one was given.</p><Rows label="Core services this month" items={[...rows].sort((a, b) => Number(given(b)) - Number(given(a)) || Number(Boolean(b.note_on || b.goals)) - Number(Boolean(a.note_on || a.goals))).map((s) => ({ key: s.value, title: s.label, note: said(s), end: given(s) ? 'Given' : 'Missing', to: s.note_id ? `/notes/${s.note_id}` : undefined }))} /></>}
    </Panel>
  );
}

/** A template to start from: one press opens the new note with it chosen. */
function TemplatePick({ start, onClose }: { start: string; onClose: () => void }) {
  const forms = useNoteTemplates(); const label = usePickLabel(); const navigate = useNavigate(); const [q, setQ] = useState(''); const all = (forms.data?.forms ?? []) as FormRow[]; const shown = all.filter((f) => f.name.toLowerCase().includes(q.trim().toLowerCase()));
  return (
    <Modal open title="From a template" footer={null} width={640} onCancel={onClose}>
      {forms.isLoading ? <Skeleton active /> : forms.error ? <Nothing title="The templates could not be loaded" action={<Button onClick={() => void forms.refetch()}>Try again</Button>} /> : !all.length ? <Nothing title="No approved template">Notes can still be written without one.</Nothing> : <>
        {all.length > 7 && <ListSearch what="templates" value={q} onChange={setQ} open />}
        <div className="mpn-scroll">{shown.length ? <Rows label="Templates" items={shown.map((f) => { const type = f.note_types?.[0]; return { key: f.id, title: f.name, note: type ? label('note_type', type) : f.description ?? undefined, onClick: () => void navigate(`${start}&template=${f.id}${type ? `&type=${encodeURIComponent(type)}` : ''}`) }; })} /> : <p className="mb-none">No template by that name.</p>}</div>
      </>}
    </Modal>
  );
}

const plain = (v: unknown): string => (typeof v === 'string' ? v : '');
/** The first words of a note, whichever part holds them. */
const firstWords = (n: NoteRow) => [plain(n.narrative), plain(n.shared_section), ...Object.values(n.content ?? {}).map(plain).filter((v) => v.includes(' ')), plain(n.member_response), plain(n.plan)].find((v) => v.trim())?.trim().replace(/\s+/g, ' ').slice(0, 260) ?? null;

type Kind = 'all' | 'calls' | 'visits' | 'messages' | 'notes'; const FIRST = 40;
interface Line { key: string; at: string; day: string; time: boolean; /** A note’s own time of day, which is no moment. */ clock?: string | null; kinds: Kind[]; by: string | null; type: string | null; status: string | null; missed: boolean; find: string; icon: IconName; title: string; text: string | null; meta: ReactNode; off?: boolean; to?: string; onClick?: () => void; action?: ReactNode; menu?: ReactNode }

export function NotesAndContacts({ member }: { member?: RecordRow }) {
  const { can, option, personName, meta } = useMeta(); const phone = useSize() === 'phone'; const navigate = useNavigate(); const { message } = App.useApp(); const pickLabel = usePickLabel(); const me = meta.user.id;
  const id = String(member?.id ?? ''); const name = String(member?.preferred_name || member?.first_name || 'the member'); const [params, setParams] = useSearchParams(); const [, , add] = useAsked('contact');
  const chosen = useListCase(id || undefined); const within = caseWithin(chosen); const d = useCase(id).data;
  const cards = useQuery({ queryKey: ['case', id, 'cards'], queryFn: () => api<{ visit: null | { start_at: string } }>('/api/actions/get_member_overview', { json: { member_id: id } }), enabled: Boolean(id) }); const write = useNoteFrom(id); const messages = useRecordMessages(member, { key: 'member', label: 'Member' });
  const [kind, setKind] = useState<Kind>('all'); const [missed, setMissed] = useState(false); const [finding, setFinding] = useState(false); const [q, setQ] = useState(''); const [type, setType] = useState<string | null>(null); const [who, setWho] = useState<string | null>(null); const [status, setStatus] = useState<string | null>(null);
  const [all, setAll] = useState(false); const [correct, setCorrect] = useState<string | null>(null); const [open, setOpen] = useState<'print' | 'template' | null>(null); const [copying, setCopying] = useState(false);
  const seesNotes = Boolean(id) && can('note.view'); const seesTries = Boolean(id) && can('outreach_attempt.view'); const writes = can('note.create'); const logs = can('outreach_attempt.create');
  const opened = params.get('contact-entry');
  const show = (entry: string | null) => setParams((was) => { const next = new URLSearchParams(was); if (entry) next.set('contact-entry', entry); else next.delete('contact-entry'); return next; }, { replace: true });
  const mine = { field: 'member_id', op: 'eq' as const, value: id };
  const attempts = useRecords('outreach_attempt', { filters: [mine], within, sort: [{ field: 'attempted_at', dir: 'desc' }], pageSize: 200 }, seesTries);
  const notes = useRecords('note', { filters: [mine], within, sort: [{ field: 'service_date', dir: 'desc' }, { field: 'created_at', dir: 'desc' }], pageSize: 200 }, seesNotes);
  const episodes = useMemberEpisodes(seesNotes ? id : undefined); const programs = useRecords('program', { filters: [{ field: 'type', op: 'in', value: ['ecm', 'reentry'] }], pageSize: 50 }, seesNotes);
  // A call from the member that was answered is a contact like ours. It is kept in its conversation, and opens there.
  const calls = useMemo(() => new Map((d?.answered_calls ?? []).filter((c) => inCase(chosen, c)).map((c) => [c.id, c])), [d?.answered_calls, chosen]);
  const tried = useMemo(() => [...((attempts.data?.records ?? []) as unknown as Attempt[]), ...[...calls.values()].map((c): Attempt => ({ ...c, method: 'phone', comment: null, next_attempt_on: null, contact_used: null, source: 'conversation', consent_exception: null, corrects_id: null }))], [attempts.data, calls]); const written = useMemo(() => (notes.data?.records ?? []) as NoteRow[], [notes.data]);
  // An entry that a later one put right stays in view and counts for nothing.
  const fixed = useMemo(() => new Set(tried.map((a) => a.corrects_id).filter(Boolean)), [tried]);
  const pairs = useMemo(() => pairNotes(tried.filter((a) => !fixed.has(a.id)), written.filter((n) => !NOT_IN_CHART.includes(String(n.status)))), [tried, written, fixed]);
  if (!member) return null;
  if (!can('outreach_attempt.view') && !can('note.view') && !can('conversation.view')) return <Panel><Nothing title="Your role does not see notes, contacts or messages"><AskAdmin /></Nothing></Panel>;

  const label = (list: string, v: unknown) => (v ? option(list, v)?.label ?? String(v) : '');
  const author = (by: string | null | undefined) => (by ? (by === me ? 'You' : personName(by)) : null);
  const state = (n: NoteRow): [Tone, string] => { const [tone, words] = standing(rowFromNote(n)); return n.status === 'draft' && words === 'Draft' ? [tone, 'Not signed'] : n.status === 'draft' && words.startsWith('Overdue') ? [tone, words === 'Overdue' ? 'Not signed, late' : `Not signed, ${words.slice(8)} late`] : n.status === 'pending_cosign' ? [tone, n.cosigner_id === me ? 'To co-sign' : 'Waiting for co-signature'] : [tone, words]; };
  /** Who, how long, and what is not as usual about the note: “Signed” is the usual and is not said. */
  const under = (parts: Array<string | null | false | undefined>, n?: NoteRow) => <>{parts.filter(Boolean).join(', ')}{n && n.status !== 'signed' && <>{parts.some(Boolean) && '. '}<b className={state(n)[0] === 'bad' ? 'is-late' : 'is-due'}>{state(n)[1]}</b></>}</>;
  const startNote = (a: Attempt) => void write.start(a, d?.episode ?? null);
  /** The one thing to do with a note that waits for this person. */
  const noteAct = (n: NoteRow) => (n.status === 'draft' && n.author_id === me ? <Link to={`/notes/${n.id}`}><Button>{n.returned_at ? 'Change note' : 'Finish note'}</Button></Link>
    : n.status === 'pending_cosign' && can('notes.cosign') && (n.cosigner_id === me || (!n.cosigner_id && n.author_id !== me)) ? <Link to={`/notes/${n.id}`}><Button>Co-sign</Button></Link> : undefined);
  const VISIT = ['in_person', 'video']; const CALL = ['phone']; const WRITTEN = ['text', 'email'];
  const kindsOf = (method: unknown): Kind[] => (VISIT.includes(String(method)) ? ['visits'] : CALL.includes(String(method)) ? ['calls'] : WRITTEN.includes(String(method)) ? ['messages'] : []);
  const titleOf = (method: unknown, place: unknown, met: boolean, incoming: boolean) => {
    if (method === 'phone') return incoming ? `Call from ${name}` : met ? `Call with ${name}` : `Call to ${name}`;
    if (method === 'in_person') return !met ? `Visit to ${name}` : String(place ?? '') === '12' ? 'Home visit' : `Visit with ${name}`;
    if (method === 'video') return `Video call with ${name}`;
    if (method === 'text') return `Text to ${name}`; if (method === 'email') return `Email to ${name}`;
    return `${label('outreach_method', method) || 'Contact'} for ${name}`;
  };

  const contactLines = tried.map((a): Line => {
    const note = pairs.get(a.id) as NoteRow | undefined; const reached = REACHED.includes(a.outcome); const off = fixed.has(a.id); const call = calls.get(a.id); const talk = call?.thread_id ? `/inbox?c=${call.thread_id}` : undefined;
    const came = label('outreach_outcome', a.outcome_own ?? a.outcome); const said = (note ? firstWords(note) : null) ?? (a.comment?.trim() || null);
    const missing = reached && !note && !off && writes && !call;
    const action = note ? noteAct(note) : missing ? <Button loading={write.busy === a.id} onClick={() => startNote(a)}>Write note</Button> : undefined;
    // A contact with a note opens the note, so what was logged and its correction stay one press away.
    const menu = note && !call ? <MoreActions label={`More for the contact of ${zoned(a.attempted_at).format('MMM D')}`} items={[{ key: 'o', label: 'Contact details', onClick: () => show(a.id) }, ...(logs && !off ? [{ key: 'c', label: 'Correct contact', onClick: () => setCorrect(a.id) }] : [])]} /> : undefined;
    return {
      key: a.id, at: a.attempted_at, day: zoned(a.attempted_at).format('YYYY-MM-DD'), time: true, kinds: [...kindsOf(a.method), ...(note ? ['notes' as Kind] : [])], by: a.staff_id, type: note ? String(note.type ?? '') : null, status: note ? String(note.status) : null,
      missed: !off && (NOT_REACHED.includes(a.outcome) || a.outcome === 'wrong_number'), find: `${said ?? ''} ${came}`.toLowerCase(), icon: !reached && a.method === 'phone' ? 'missed' : WAY_ICON[a.method] ?? 'phone', off,
      title: titleOf(a.method, a.place_of_service, reached, Boolean(call)), text: said && !reached ? `${came}. ${said}` : said ?? (reached ? 'Nothing is written yet' : came),
      meta: under([author(a.staff_id), a.duration_minutes ? `${a.duration_minutes} min` : null, off ? 'corrected by a later entry' : a.corrects_id ? 'correction' : null], note),
      ...(note ? { to: `/notes/${note.id}` } : talk ? { to: talk } : { onClick: () => show(a.id) }), action, menu,
    };
  });
  const paired = new Set([...pairs.values()].map((n) => n.id));
  // A note that no logged contact stands for: a visit written straight into a note, or work without the member (a review, coordination).
  const noteLines = written.filter((n) => !paired.has(n.id) && (status ? n.status === status : !NOT_IN_CHART.includes(String(n.status)))).map((n): Line => {
    const day = String(n.service_date).slice(0, 10); const time = n.start_time ? String(n.start_time).slice(0, 5) : null; const said = firstWords(n); const kindName = pickLabel('note_type', n.type) || 'Note';
    const met = !n.encounter_status || n.encounter_status === 'completed'; const method = n.type === 'phone_contact' ? 'phone' : n.contact_method ? String(n.contact_method) : null;
    return {
      key: `n-${n.id}`, at: dayjs(`${day}T${time ?? '12:00'}`).toISOString(), day, time: false, clock: time, kinds: ['notes', ...kindsOf(method)], by: (n.author_id as string | null) ?? null, type: String(n.type ?? ''), status: String(n.status), missed: !met,
      find: `${said ?? ''} ${kindName}`.toLowerCase(), icon: method === 'in_person' ? 'home' : method === 'phone' ? 'phone' : 'edit', title: method ? titleOf(method, n.place_of_service, met, false) : kindName, text: said ?? 'Nothing is written yet',
      meta: under([author(n.author_id as string | null), n.duration_minutes ? `${String(n.duration_minutes)} min` : null, n.group_session_id && 'Group session', n.late_entry && 'Late entry', n.sensitive && 'Restricted', !met && pickLabel('encounter_status', n.encounter_status)], n),
      to: `/notes/${n.id}`, action: noteAct(n),
    };
  });
  const messageLines = messages.threads.map((t: Thread): Line => {
    const at = String(t.last_message_at ?? t.created_at); const channel = CHANNEL_LABELS[t.channel ?? ''] ?? 'Message'; const said = t.sensitive ? 'Sensitive: open it to read' : t.last_preview || null; const who = t.person_name ? String(t.person_name).split(' ')[0]! : name;
    return {
      key: `m-${t.id}`, at, day: zoned(at).format('YYYY-MM-DD'), time: true, kinds: ['messages'], by: null, type: null, status: null, missed: false, find: `${said ?? ''} ${t.subject} ${channel}`.toLowerCase(),
      icon: sign(t.channel), title: `Messages with ${who}`, text: said ?? t.subject ?? channel, onClick: () => messages.open(t.id),
      meta: <>{[t.message_count ? count(t.message_count, 'message') : channel, t.assignee_name ?? t.queue_name].filter(Boolean).join(', ')}{t.unread && <>. <b className="is-due">New</b></>}</>,
    };
  });
  // A text or email that left from the Inbox is also kept as a try. Where its conversation stands in the list, the try is not said a second time.
  const talked = new Set(messages.threads.map((t) => t.channel));
  const sent = new Set(tried.filter((a) => a.source === 'message' && !pairs.get(a.id) && talked.has(a.method === 'text' ? 'sms' : 'email')).map((a) => a.id));
  const lines = [...contactLines.filter((l) => !sent.has(l.key)), ...noteLines, ...messageLines].sort((x, y) => y.at.localeCompare(x.at));

  const narrowed = Boolean(q.trim() || type || who || status || missed);
  const of = (k: Kind) => lines.filter((l) => (k === 'all' || l.kinds.includes(k)) && (!missed || l.missed) && (!who || l.by === who) && (!type || l.type === type) && (!status || l.status === status) && (!q.trim() || l.find.includes(q.trim().toLowerCase())));
  const fits = of(kind); const shown = all ? fits : fits.slice(0, FIRST);
  const live = written.filter((n) => !NOT_IN_CHART.includes(String(n.status)));
  const thisMonth = d?.today.slice(0, 7);
  const reachedThisMonth = lines.filter((l) => l.day.slice(0, 7) === thisMonth && !l.missed && !l.off && l.kinds.some((k) => k === 'calls' || k === 'visits')).length;
  const unsigned = live.filter((n) => n.status === 'draft' && String(n.service_date).slice(0, 7) === thisMonth).length;
  const when = (l: Line) => { const at = l.time ? zoned(l.at) : dayjs(l.day); const on = at.format(l.day.slice(0, 4) === thisMonth?.slice(0, 4) ? 'MMM D' : 'MMM D, YYYY'); const hour = l.time ? at.format('h:mm A') : l.clock ? dayjs(`2000-01-01T${l.clock}`).format('h:mm A') : null; return phone || !hour ? on : `${on}, ${hour}`; };

  const current = (episodes.data ?? []).find((e) => (chosen ? e.id === chosen : !e.closed_on)); const ecm = current && !current.closed_on && (programs.data?.records ?? []).some((p) => p.id === current.program_id) ? current : null;
  const start = `/notes/new?member=${id}${current ? `&episode=${current.id}` : ''}`;
  const copyLast = async () => { setCopying(true); try { const r = await cPost<{ note: NoteRow; from: { number: string } }>('/notes/copy-forward', { memberId: id, serviceDate: agencyToday() }); void message.info(`Copied from note ${r.from.number}`); void navigate(`/notes/${r.note.id}`); } catch (e) { void message.error(errorText(e)); } finally { setCopying(false); } };

  const loading = attempts.isLoading || notes.isLoading || messages.list.isLoading; const failed = attempts.error ?? notes.error ?? messages.list.error; const none = !lines.length && !failed && !loading && !narrowed;
  const addButton = (solid: boolean) => (logs ? <Button type={solid ? 'primary' : 'default'} icon={<Icon name="plus" />} onClick={add}>Add</Button> : writes ? <Link to={start}><Button type={solid ? 'primary' : 'default'} icon={<Icon name="plus" />}>Add</Button></Link> : null);
  const KINDS: Array<{ key: Kind; label: string }> = [{ key: 'all', label: 'All' }, { key: 'calls', label: 'Calls' }, { key: 'visits', label: 'Visits' }, { key: 'messages', label: 'Messages' }, { key: 'notes', label: 'Notes' }];
  const STATUSES = ['draft', 'pending_cosign', 'signed', 'amended', 'superseded', 'entered_in_error', 'closed_unsigned'];
  const picks: Chip[] = [
    { key: 'type', name: 'Note type', said: type && pickLabel('note_type', type), clear: () => setType(null), control: <PickFilter list="note_type" placeholder="Note type" value={type} onChange={setType} /> },
    { key: 'status', name: 'Note status', said: status && label('note_status', status), clear: () => setStatus(null), control: <PickFilter list="note_status" only={STATUSES} placeholder="Note status" value={status} onChange={setStatus} /> },
  ];
  const clear = () => { setKind('all'); setQ(''); setType(null); setWho(null); setStatus(null); setMissed(false); };
  const people = [...new Set(lines.map((l) => l.by).filter((x): x is string => Boolean(x)))];
  const staff = <Select aria-label="Staff" variant="borderless" popupMatchSelectWidth={false} value={who ?? ''} onChange={(v) => setWho(v || null)} options={[{ value: '', label: 'Staff' }, ...people.map((p) => ({ value: p, label: p === me ? 'You' : personName(p) }))]} />;

  let body: ReactNode;
  if (loading) body = <Panel><Skeleton active paragraph={{ rows: 6 }} /></Panel>;
  else if (failed) body = <Panel><Nothing title="This could not be loaded" action={<Button onClick={() => { void attempts.refetch(); void notes.refetch(); void messages.list.refetch(); }}>Try again</Button>}>{failed.message}</Nothing></Panel>;
  else if (none) body = <Panel><Nothing sign="note" title="Nothing yet">Every visit, call, note and message with {name} shows here, also a try that reached nobody.</Nothing></Panel>;
  else body = (
    <section className="pg-panel nc-list" aria-label="Notes and contacts">
      <div className="nc-tools">
        <div className="mo-seg" role="group" aria-label="What to show">{KINDS.map((k) => <button key={k.key} type="button" aria-pressed={kind === k.key} onClick={() => { setKind(k.key); setAll(false); }}>{k.label}</button>)}</div>
        {!phone && <div className="nc-find">{people.length > 1 && staff}<ListSearch what="notes" value={q} onChange={setQ} open /></div>}
      </div>
      {(finding || (phone && narrowed)) && <div className="nc-finding">{phone && <><ListSearch what="notes" value={q} onChange={setQ} open />{people.length > 1 && staff}</>}
        {phone ? <MoreFilters active={picks.filter((c) => c.said).length}>{picks.map((c) => <Fragment key={c.key}>{c.control}</Fragment>)}</MoreFilters> : <FilterChips chips={picks} />}
        <Checkbox checked={missed} onChange={(e) => setMissed(e.target.checked)}>Not reached</Checkbox></div>}
      <ul className="mo-events nc-rows">
        {shown.map((l) => (
          <li key={l.key}>
            <span className="mo-event-sign" aria-hidden><Icon name={l.icon} size={20} /></span>
            <div className="mo-words">
              <span>{l.to ? <Link to={l.to} className="nc-open"><b className={l.off ? 'mc-off' : undefined}>{l.title}</b></Link> : <button type="button" className="nc-open" onClick={l.onClick}><b className={l.off ? 'mc-off' : undefined}>{l.title}</b></button>}<time>{when(l)}</time></span>
              {l.text && <small className="nc-text">{l.text}</small>}
              <div className="nc-meta"><small>{l.meta}</small>{(l.action || l.menu) && <span className="mb-acts">{l.action}{l.menu}</span>}</div>
            </div>
          </li>
        ))}
      </ul>
      {!fits.length && <Nothing title="Nothing fits" action={<Button onClick={clear}>Show all</Button>} />}
      {shown.length < fits.length && <Button type="link" onClick={() => setAll(true)}>Show all {fits.length}</Button>}
      {(tried.length >= 200 || written.length >= 200) && <p className="mc-quiet">The newest 200 are here. <Link to={`/o/member/${id}/notes-report`}>Notes report</Link> and <Link to={memberAddress(id, 'notes', 'rel-outreach_attempt-member_id')}>every contact</Link> hold the rest.</p>}
    </section>
  );
  return (
    <div className="plc-stack mc-place">
      <PlaceActions>
        <MoreActions items={[
          { key: 'find', label: finding ? 'Hide search and filters' : 'Search and filters', onClick: () => { setFinding(!finding); if (finding) clear(); } }, { type: 'divider' as const },
          ...(writes ? [
            { key: 'note', label: 'Write a note', onClick: () => void navigate(start) }, { key: 'quick', label: 'Quick note', onClick: () => void navigate(`${start}&quick=1`) }, ...(can('calendar_event.view') ? [{ key: 'record', label: 'Record a session', onClick: () => void navigate(`${start}&session=1`) }] : []),
            { key: 'template', label: 'From a template', onClick: () => setOpen('template') }, { key: 'copy', label: 'Copy last note', disabled: copying || !live.some((n) => n.author_id === me), onClick: () => void copyLast() }, { type: 'divider' as const },
          ] : []),
          ...(messages.mayWrite ? [{ key: 'message', label: 'Write a message', onClick: messages.write }] : []), ...messages.more, ...(can('conversation.view') ? [{ key: 'inbox', label: <Link to="/inbox">Inbox</Link> }] : []),
          { key: 'report', label: <Link to={`/o/member/${id}/notes-report`}>Notes report</Link> }, ...(can('feature.print') && can('note.view') ? [{ key: 'print', label: 'Print notes', onClick: () => setOpen('print') }] : []),
          ...(can('notes.psychotherapy') ? [{ key: 'psychotherapy', label: <Link to="/notes?tab=psychotherapy">Psychotherapy notes</Link> }] : []),
        ]} />
        {addButton(true)}
      </PlaceActions>
      <ListCase memberId={id} />
      <Notice of={[messages.log.data?.person?.safetyHold && { tone: 'bad', title: 'Safety hold: do not contact helpers', why: 'Texts and email may only say “Please call us”.' }]} />
      <div className="mo nc">
        <div className="mo-two">
          <div className="mo-work">{body}</div>
          <aside aria-label="What to know">
            {d && seesTries && <Standing memberId={id} d={d} made={reachedThisMonth} visit={cards.data?.visit?.start_at ?? null} unsigned={unsigned} asks={logs} />}
            {can('conversation.view') && <Reaching member={member} name={name} onTexts={() => messages.show('permissions')} />}
            {ecm && <CoreServices episodeId={ecm.id} />}
            {messages.rows.length > 0 && <Panel><Rows label="More" items={messages.rows} /></Panel>}
          </aside>
        </div>
      </div>
      {opened && <Entry id={opened} memberId={id} episode={d?.episode ?? null} note={pairs.get(opened) as RecordRow | undefined} corrected={fixed.has(opened)} onClose={() => show(null)} onCorrect={() => { setCorrect(opened); show(null); }} />}
      {correct && <ContactDialog memberId={id} correct={correct} onClose={() => setCorrect(null)} />}
      {open === 'print' && <ChartPaper memberId={id} parts={['notes']} onClose={() => setOpen(null)} />}
      {open === 'template' && <TemplatePick start={start} onClose={() => setOpen(null)} />}
      {messages.layers}
    </div>
  );
}
