// The Notes place of a member: "Write note" always at hand, what waits for this person on top, for an ECM case which of the seven core services were given this month, and then every
// note by month with its first words, who wrote it and how it stands. Looked at on Mobbin on 2026-12-28: Zoho CRM's contact timeline (by day, one line each), Attio's notes of a person.
import { useQuery } from '@tanstack/react-query';
import dayjs from 'dayjs';
import { App, Button, Modal, Skeleton } from 'antd';
import { Fragment, useMemo, useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router';
import { agencyToday, formatDate } from '../../../lib/format';
import { memberAddress } from '../../../lib/member-places';
import { useMeta } from '../../../lib/meta';
import { useRecords } from '../../../lib/records';
import type { Filter, RecordRow } from '../../../lib/types';
import { AskAdmin } from '../../../platform/denied';
import { PlaceActions } from '../../../platform/Places';
import { Chips, Rows, type RowItem } from '../../../ui/Cards';
import { type Chip, FilterChips } from '../../../ui/FilterChips';
import { MoreFilters } from '../../../platform/Views';
import { Icon } from '../../../ui/Icon';
import { ListSearch } from '../../../ui/ListBar';
import { MoreActions, Nothing, Panel, Status, type Tone } from '../../../ui/Page';
import { useSize } from '../../../ui/size';
import { act } from '../../cards/data';
import { caseWithin, ListCase, useListCase } from '../../members/ListCase';
import { cPost, errorText, useMemberEpisodes, type FormRow } from '../api';
import { ChartPaper } from '../ChartPaper';
import { usePickLabel } from '../shared';
import { NOT_IN_CHART, useNoteTemplates, type NoteRow } from './data';
import { PersonFilter, PickFilter, rowFromNote, standing } from './NoteList';
import '../../../styles/clinical.css';
import '../../../styles/notes.css';
import '../../../styles/member-plan-notes.css';

interface Service { value: string; label: string; note_on: string | null; note_id: string | null; goals: number; goal_on: string | null }
type View = 'all' | 'to-sign' | 'mine' | 'to-cosign';
const PAGE = 25; /** From here on a list is worth narrowing. */ const FEW = 7;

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

export function MemberNotesTab({ member }: { member?: RecordRow }) {
  const { can, meta } = useMeta(); const phone = useSize() === 'phone'; const navigate = useNavigate(); const { message } = App.useApp(); const label = usePickLabel(); const me = meta.user.id; const memberId = member?.id ?? ''; const name = String(member?.preferred_name || member?.first_name || 'the member'); const sees = Boolean(memberId) && can('note.view'); const writes = can('note.create');
  const [view, setView] = useState<View>('all'); const [q, setQ] = useState(''); const [type, setType] = useState<string | null>(null); const [authorId, setAuthorId] = useState<string | null>(null); const [status, setStatus] = useState<string | null>(null); const [size, setSize] = useState(PAGE); const [open, setOpen] = useState<'print' | 'template' | null>(null); const [copying, setCopying] = useState(false);
  const chosen = useListCase(memberId || undefined); const within = caseWithin(chosen); const pick = <T,>(set: (v: T) => void) => (v: T) => { set(v); setSize(PAGE); };
  const VIEWS = useMemo<Record<View, Filter[]>>(() => { const about: Filter = { field: 'member_id', op: 'eq', value: memberId }; const stands: Filter = { field: 'status', op: 'not_in', value: NOT_IN_CHART }; return { all: [about, stands], 'to-sign': [about, { field: 'status', op: 'eq', value: 'draft' }], mine: [about, stands, { field: 'author_id', op: 'eq', value: me }], 'to-cosign': [about, { field: 'status', op: 'eq', value: 'pending_cosign' }] }; }, [memberId, me]);
  const filters = [...VIEWS[view].filter((f) => !(status && f.field === 'status')), ...(status ? [{ field: 'status', op: 'eq' as const, value: status }] : []), ...(type ? [{ field: 'type', op: 'eq' as const, value: type }] : []), ...(authorId ? [{ field: 'author_id', op: 'eq' as const, value: authorId }] : [])];
  const notes = useRecords('note', { q: q.trim() || undefined, filters, within, sort: [{ field: 'service_date', dir: 'desc' }, { field: 'created_at', dir: 'desc' }], pageSize: size }, sees);
  const every = useRecords('note', { filters: VIEWS.all, within, pageSize: 1 }, sees).data?.total; const mine = useRecords('note', { filters: VIEWS.mine, within, pageSize: 1 }, sees).data?.total;
  const drafts = useRecords('note', { filters: VIEWS['to-sign'], within, sort: [{ field: 'service_date', dir: 'asc' }], pageSize: 50 }, sees); const waits = useRecords('note', { filters: VIEWS['to-cosign'], within, sort: [{ field: 'service_date', dir: 'asc' }], pageSize: 50 }, sees);
  const episodes = useMemberEpisodes(sees ? memberId : undefined); const programs = useRecords('program', { filters: [{ field: 'type', op: 'in', value: ['ecm', 'reentry'] }], pageSize: 50 }, sees);
  if (!member) return null;
  if (!can('note.view')) return <Panel><Nothing title="Your role does not open notes"><AskAdmin /></Nothing></Panel>;

  const narrowed = Boolean(q.trim() || type || authorId || status); const total = notes.data?.total ?? 0; const list = (notes.data?.records ?? []) as NoteRow[];
  const current = (episodes.data ?? []).find((e) => (chosen ? e.id === chosen : !e.closed_on)); const ecm = current && !current.closed_on && (programs.data?.records ?? []).some((p) => p.id === current.program_id) ? current : null;
  const start = `/notes/new?member=${memberId}${current ? `&episode=${current.id}` : ''}`;
  const copyLast = async () => { setCopying(true); try { const r = await cPost<{ note: NoteRow; from: { number: string } }>('/notes/copy-forward', { memberId, serviceDate: agencyToday() }); void message.info(`Copied from note ${r.from.number}`); void navigate(`/notes/${r.note.id}`); } catch (e) { void message.error(errorText(e)); } finally { setCopying(false); } };

  // What waits for this person: their own drafts, and the notes they are to co-sign.
  const own = ((drafts.data?.records ?? []) as NoteRow[]).filter((n) => n.author_id === me); const toCosign = can('notes.cosign') ? ((waits.data?.records ?? []) as NoteRow[]).filter((n) => n.cosigner_id === me || (!n.cosigner_id && n.author_id !== me)) : []; const top = [...own, ...toCosign];
  const state = (n: NoteRow): [Tone, string] => { const [tone, words] = standing(rowFromNote(n)); return n.status === 'draft' && words === 'Draft' ? [tone, 'Not signed'] : n.status === 'draft' && words.startsWith('Overdue') ? [tone, words === 'Overdue' ? 'Not signed, late' : `Not signed, ${words.slice(8)} late`] : n.status === 'pending_cosign' ? [tone, n.cosigner_id === me ? 'To co-sign' : 'Waiting for co-signature'] : [tone, words]; };
  const badge = (n: NoteRow) => { const [tone, words] = state(n); return <Status tone={tone}>{words}</Status>; };
  /** How a note stands: at the end of its row, on a phone under its words. */
  const stands = (n: NoteRow, under: ReactNode): Pick<RowItem, 'note' | 'end'> => (phone ? { note: <span className="mpn-lines"><span>{under}</span><span>{badge(n)}</span></span> } : { note: under, end: badge(n) });
  const row = (n: NoteRow): RowItem => {
    const marks = [n._labels?.author_id, n.group_session_id && 'Group session', n.late_entry && 'Late entry', n.sensitive && 'Restricted', n.encounter_status && n.encounter_status !== 'completed' && label('encounter_status', n.encounter_status), ...(n.core_services ?? []).map((s) => label('ecm_core_service', s))].filter(Boolean).join(', ');
    // The note's own words tell one row from the next; its day, kind and author stand under them.
    const words = firstWords(n); const type = label('note_type', n.type) || 'Note'; return { key: n.id, title: words ? <span className="mpn-words">{words}</span> : type, to: `/notes/${n.id}`, ...stands(n, [dayjs(String(n.service_date).slice(0, 10)).format('MMM D'), words && type, marks].filter(Boolean).join(', ')) };
  };
  const months = (narrowed || view !== 'all' ? list : list.filter((n) => !top.some((t) => t.id === n.id))).reduce<Array<{ month: string; notes: NoteRow[] }>>((all, n) => { const month = String(n.service_date).slice(0, 7); const last = all.at(-1); if (last?.month === month) last.notes.push(n); else all.push({ month, notes: [n] }); return all; }, []);
  const STATUSES = ['draft', 'pending_cosign', 'signed', 'amended', 'superseded', 'entered_in_error', 'closed_unsigned'];
  const picks: Chip[] = [
    { key: 'type', name: 'Note type', said: type && label('note_type', type), clear: () => pick(setType)(null), control: <PickFilter list="note_type" placeholder="Note type" value={type} onChange={pick(setType)} /> },
    { key: 'author', name: 'Author', said: authorId && (meta.people.find((p) => p.id === authorId)?.name ?? 'Chosen'), clear: () => pick(setAuthorId)(null), control: <PersonFilter placeholder="Author" value={authorId} onChange={pick(setAuthorId)} /> },
    { key: 'status', name: 'Status', said: status && label('note_status', status), clear: () => pick(setStatus)(null), control: <PickFilter list="note_status" only={STATUSES} placeholder="Status" value={status} onChange={pick(setStatus)} /> },
  ];
  const chip = (key: View, words: string, count: number | undefined, late?: boolean) => ({ key, label: words, count, late, on: view === key, onPick: () => { setView(key); setStatus(null); setSize(PAGE); } });
  const tools = (every ?? 0) > FEW || narrowed || view !== 'all'; const none = every === 0 && !narrowed && !notes.isLoading && !notes.error;
  // A choice that holds nothing is left out, and one choice alone is none.
  const chips = [chip('all', 'All', every), chip('to-sign', 'To sign', drafts.data?.total), chip('mine', 'Mine', mine), chip('to-cosign', 'To co-sign', waits.data?.total)].filter((c) => c.key === 'all' || c.on || c.count);
  return (
    <div className="plc-stack">
      <PlaceActions>
        <MoreActions items={[
          ...(writes ? [
            { key: 'quick', label: 'Quick note', onClick: () => void navigate(`${start}&quick=1`) }, ...(can('calendar_event.view') ? [{ key: 'record', label: 'Record a session', onClick: () => void navigate(`${start}&session=1`) }] : []),
            { key: 'template', label: 'From a template', onClick: () => setOpen('template') }, { key: 'copy', label: 'Copy last note', disabled: copying || mine === 0, onClick: () => void copyLast() }, { type: 'divider' as const },
          ] : []),
          ...(can('outreach_attempt.create') ? [{ key: 'outreach', label: 'Log a call or contact', onClick: () => void navigate(`${memberAddress(memberId, 'notes')}&contact=1`, { replace: true }) }] : []),
          { key: 'report', label: <Link to={`/o/member/${memberId}/notes-report`}>Notes report</Link> }, ...(can('feature.print') ? [{ key: 'print', label: 'Print notes', onClick: () => setOpen('print') }] : []),
          ...(can('notes.psychotherapy') ? [{ key: 'psychotherapy', label: <Link to="/notes?tab=psychotherapy">Psychotherapy notes</Link> }] : []),
        ]} />
        {writes && !none && <Link to={start}><Button type="primary" icon={<Icon name="plus" />}>Write note</Button></Link>}
      </PlaceActions>
      <ListCase memberId={memberId} />
      {top.length > 0 && <Panel title="Waiting for you"><Rows label="Waiting for you" items={top.map((n) => ({ ...row(n), title: n.status === 'draft' ? `${n.returned_at ? 'Change' : 'Finish'} your note of ${formatDate(n.service_date)}` : `Co-sign ${n._labels?.author_id ? `${n._labels.author_id}’s` : 'the'} note of ${formatDate(n.service_date)}`, ...stands(n, <span className="mpn-lines"><span className="mpn-words">{(n.returned_at && n.return_comment) || firstWords(n) || 'Nothing is written yet'}</span><span>{label('note_type', n.type)}</span></span>) }))} /></Panel>}
      {ecm && <CoreServices episodeId={ecm.id} />}
      {tools && <div className="mpn-tools">
        {chips.length > 1 && <Chips label="Which notes" items={chips} />}
        <div className="mpn-filters">
          <ListSearch what="notes" value={q} onChange={pick(setQ)} open />
          {phone ? <MoreFilters active={picks.filter((c) => c.said).length}>{picks.map((c) => <Fragment key={c.key}>{c.control}</Fragment>)}</MoreFilters> : <FilterChips chips={picks} />}
        </div>
      </div>}
      {notes.isLoading ? <Panel><Skeleton active paragraph={{ rows: 6 }} /></Panel>
        : notes.error ? <Panel><Nothing title="The notes could not be loaded" action={<Button onClick={() => void notes.refetch()}>Try again</Button>} /></Panel>
          : none ? <Panel><Nothing sign="note" title="No notes yet" action={writes ? <Link to={start}><Button>Write note</Button></Link> : undefined}>A note says what happened at a visit or a call with {name}.</Nothing></Panel>
            : !list.length ? <Panel><Nothing title={narrowed ? 'No note fits' : view === 'to-sign' ? 'Every note is signed' : view === 'to-cosign' ? 'Nothing waits for a co-signature' : 'You have not written a note here yet'} action={narrowed ? <Button onClick={() => { setQ(''); setType(null); setAuthorId(null); setStatus(null); }}>Clear filters</Button> : undefined} /></Panel>
              : months.map((m) => <Panel key={m.month} title={dayjs(`${m.month}-15`).format('MMMM YYYY')}><Rows label={`Notes of ${dayjs(`${m.month}-15`).format('MMMM YYYY')}`} items={m.notes.map(row)} /></Panel>)}
      {total > list.length && list.length > 0 && <Button className="mpn-earlier" loading={notes.isFetching} onClick={() => setSize(size + PAGE)}>Show earlier notes ({total - list.length} more)</Button>}
      {open === 'print' && <ChartPaper memberId={memberId} parts={['notes']} onClose={() => setOpen(null)} />}
      {open === 'template' && <TemplatePick start={start} onClose={() => setOpen(null)} />}
    </div>
  );
}
