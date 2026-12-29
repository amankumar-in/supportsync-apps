// The place "Calls and contacts" of a member: how many contacts were made of those the plan or the program asks for, until when the next one is due, and every contact and signed note of one
// under each other, newest first, by month. A contact without a note offers it, with its words carried over. Precedents, looked at on Mobbin on 2026-12-28: HubSpot's list of calls on a
// contact (outcome, minutes, first words), Apple's list of recent calls.
import { Button, Drawer, Select, Skeleton } from 'antd';
import dayjs from 'dayjs';
import { useMemo, useState, type ReactNode } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { useAsked } from '../../lib/asked';
import { count, dueWords, formatClock, formatDate, formatDateTime, formatPhone, zoned } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { useRecord, useRecords } from '../../lib/records';
import type { RecordRow } from '../../lib/types';
import { PlaceActions } from '../../platform/Places';
import { Band, Chips, Ring, Rows, type RowItem } from '../../ui/Cards';
import { Icon } from '../../ui/Icon';
import { Facts, MoreActions, Nothing, Panel, Status } from '../../ui/Page';
import { useSize } from '../../ui/size';
import { useCase, type Overview } from './case';
import { ContactDialog, UnableToReach } from './ContactDialog';
import { isOutreach, NOT_REACHED, pairNotes, REACHED, useContactContext, useNoteFrom, WAY_ICON, type Attempt } from './contact';
import { caseWithin, inCase, ListCase, useListCase } from './ListCase';
import '../../styles/member-contact.css';

type Kind = 'all' | 'reached' | 'missed' | 'notes'; const FIRST = 40; /** From here on a list is worth narrowing. */ const FEW = 7;
/** Notes that are staff's own work and no contact with the member (api clinical/note-rules.ts, NOT_A_CONTACT); a try that was only written as a note stays, because it was a try. */
const NOT_A_CONTACT = ['administrative', 'supervision'];
type ProgramCounts = { contacts?: { months: Array<{ month: string; n: number }>; least: number } | null; outreach?: { attempts: number | null; in_person: number | null; days: number | null; made: { n: number; in_person: number } } | null } | null;

/** How it stands, in one line: contacts of this month or tries so far, and by when the next one is due. Coral only when somebody has to act now; its button is then the one of the place. */
function Standing({ memberId, d, onLog, withoutNote, asks }: { memberId: string; d: Overview; onLog: () => void; withoutNote: number; /** This person may log a contact. */ asks: boolean }) {
  const ctx = useContactContext(memberId, isOutreach(d.episode?.stage)).data; const [asking, setAsking] = useState(false); const ep = d.episode; if (!ep || ep.stage === 'closed' || ep.stage === 'closing') return null;
  const program = (d as Overview & { program?: ProgramCounts }).program; const outreach = isOutreach(ep.stage); const next = outreach ? ctx?.nextAttemptOn ?? null : ep.next_contact_due; const due = next ? dueWords(next, d.today) : null; const now = Boolean(due && (due.look === 'is-late' || due.look === 'is-today'));
  if (outreach) {
    const utr = ctx?.unableToReach; const need = ep.outreach_attempts_required ?? program?.outreach?.attempts ?? null; const made = ep.outreach_attempts;
    if (utr?.review?.status === 'pending') return <Band calm mark={<Icon name="clock" size={24} />} title="Waiting for the supervisor">“Unable to reach” was proposed after {count(made, 'try', 'tries')}. The case stays open until they decide.</Band>;
    if (utr?.eligible) return <><Band mark={<Icon name="flag" size={24} />} title="Every try the plan asks for is made" actions={asks ? <><Button onClick={onLog}>Log a contact</Button><Button type="primary" onClick={() => setAsking(true)}>Ask the supervisor</Button></> : undefined}>{count(made, 'try', 'tries')} made. The supervisor decides whether the case closes as “unable to reach”.</Band><Drawer open={asking} size={640} title="Ask the supervisor" onClose={() => setAsking(false)} destroyOnHidden><UnableToReach memberId={memberId} state={utr} canLog open onDone={() => setAsking(false)} /></Drawer></>;
    const more = utr?.needs.filter((n) => !n.startsWith('nothing') && !/more attempt/.test(n)) ?? [];
    return <Band calm={!now} mark={need ? <Ring done={made} total={need} label="Tries made" on={now ? 'band' : undefined} /> : <Icon name="phone" size={24} />} title={ep.engagement_status === 'accepted' ? 'The member agreed to take part' : need ? `${made} of ${need} tries made` : `${count(made, 'try', 'tries')} made`} actions={now && asks ? <Button type="primary" onClick={onLog}>Log a contact</Button> : undefined}>
      {due && <>{due.look === 'is-late' ? <span className="is-late">The next try was due {formatDate(next)}.</span> : due.look === 'is-today' ? 'The next try is due today.' : `Next try ${formatDate(next)}.`} </>}{more.length > 0 && `Still needed: ${more.join('; ')}. `}{ep.outreach_period && `Outreach runs until ${formatDate(ep.outreach_period.ends)}.`}
      {asks && utr?.applies && ep.engagement_status !== 'accepted' && !now && <> When nobody can be found, <button type="button" className="mc-inline" onClick={() => setAsking(true)}>propose “unable to reach”</button>.</>}
      {asking && utr && <Drawer open size={640} title="Unable to reach" onClose={() => setAsking(false)} destroyOnHidden><UnableToReach memberId={memberId} state={utr} canLog open onDone={() => setAsking(false)} /></Drawer>}
    </Band>;
  }
  const c = program?.contacts; const done = c?.months.at(-1)?.n ?? 0; if (!c && !next) return null;
  // What is missing comes first, with the last day of the month; the next one only where it says more than that.
  const [y, m] = d.today.split('-').map(Number); const end = new Date(Date.UTC(y!, m!, 0)).toISOString().slice(0, 10); const day = (on: string) => formatDate(on).replace(new RegExp(`, ${d.today.slice(0, 4)}$`), ''); const left = c ? c.least - done : 0;
  const title = left > 0 ? `${count(left, 'contact')} missing by ${day(end)}` : c ? (done > c.least ? `${count(done, 'contact')} made this month` : `${done} of ${c.least} contacts made this month`) : now ? 'A contact is due' : `Next contact by ${day(next!)}`;
  const when = !next ? null : due!.look === 'is-late' ? <span className="is-late">One was due {day(next)}.</span> : due!.look === 'is-today' ? 'One is due today.' : c && (left <= 0 || next < end) ? `Next one by ${day(next)}.` : null;
  return <Band calm={!now} title={title} actions={now && asks ? <Button type="primary" onClick={onLog}>Log a contact</Button> : undefined}>
    {when} {left > 0 && `${done} of ${c!.least} made. `}Only signed notes count.{withoutNote > 0 && ` ${count(withoutNote, 'contact')} ${withoutNote === 1 ? 'has' : 'have'} no note yet.`}
  </Band>;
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

interface Line { key: string; at: string; day: string; reached: boolean; missed: boolean; by: string | null; note: boolean; row: RowItem }
export function MemberCalls({ member }: { member: RecordRow }) {
  const id = String(member.id); const { can, option, personName, meta } = useMeta(); const navigate = useNavigate(); const [params, setParams] = useSearchParams(); const [, , openLog] = useAsked('contact'); const chosen = useListCase(id); const d = useCase(id).data; const write = useNoteFrom(id);
  const phone = useSize() === 'phone'; const [kind, setKind] = useState<Kind>('all'); const [who, setWho] = useState<string | null>(null); const [all, setAll] = useState(false); const [correct, setCorrect] = useState<string | null>(null); const ctx = useContactContext(id, isOutreach(d?.episode?.stage)).data; const opened = params.get('contact-entry');
  const show = (entry: string | null) => setParams((was) => { const next = new URLSearchParams(was); if (entry) next.set('contact-entry', entry); else next.delete('contact-entry'); return next; }, { replace: true });
  const within = caseWithin(chosen); const mine = { field: 'member_id', op: 'eq' as const, value: id };
  const attempts = useRecords('outreach_attempt', { filters: [mine], within, sort: [{ field: 'attempted_at', dir: 'desc' }], pageSize: 200 }, can('outreach_attempt.view'));
  const notes = useRecords('note', { filters: [mine, { field: 'status', op: 'in', value: ['draft', 'signed', 'amended', 'pending_cosign'] }, { field: 'type', op: 'not_in', value: NOT_A_CONTACT }], within, sort: [{ field: 'service_date', dir: 'desc' }], pageSize: 200 }, can('note.view'));
  // A call from the member that was answered is a contact like ours. It is kept in its conversation, and opens there.
  const calls = useMemo(() => new Map((d?.answered_calls ?? []).filter((c) => inCase(chosen, c)).map((c) => [c.id, c])), [d?.answered_calls, chosen]);
  const tried = useMemo(() => [...((attempts.data?.records ?? []) as unknown as Attempt[]), ...[...calls.values()].map((c): Attempt => ({ ...c, method: 'phone', comment: null, next_attempt_on: null, contact_used: null, source: 'conversation', consent_exception: null, corrects_id: null }))], [attempts.data, calls]); const written = useMemo(() => notes.data?.records ?? [], [notes.data]);
  // An entry that a later one put right stays in view and counts for nothing.
  const fixed = useMemo(() => new Set(tried.map((a) => a.corrects_id).filter(Boolean)), [tried]); const pairs = useMemo(() => pairNotes(tried.filter((a) => !fixed.has(a.id)), written), [tried, written, fixed]);
  const label = (list: string, v: unknown) => (v ? option(list, v)?.label ?? String(v) : ''); const log = can('outreach_attempt.create'); const mayWrite = can('note.create');
  if (!can('outreach_attempt.view') && !can('note.view')) return <Nothing title="Your role does not see contacts">An administrator can change that.</Nothing>;

  const lines: Line[] = [
    ...tried.map((a): Line => {
      const at = zoned(a.attempted_at); const note = pairs.get(a.id); const reached = REACHED.includes(a.outcome); const off = fixed.has(a.id); const wants = reached && !note && !off && mayWrite; const call = calls.get(a.id); const talk = call?.thread_id ? `/inbox?c=${call.thread_id}` : undefined; const way = call ? 'Incoming call' : label('outreach_method', a.method);
      return { key: a.id, at: a.attempted_at, day: at.format('YYYY-MM-DD'), reached: reached && !off, missed: !off && (NOT_REACHED.includes(a.outcome) || a.outcome === 'wrong_number'), by: a.staff_id, note: Boolean(note), row: {
        key: a.id, icon: WAY_ICON[a.method] ?? 'phone', tone: off ? 'none' : reached ? 'good' : ['declined', 'refused_contact', 'do_not_call'].includes(a.outcome) ? 'warn' : 'none', title: <span className={off ? 'mc-off' : undefined}>{way}, {call && a.outcome_own === 'reached' ? 'answered' : label('outreach_outcome', a.outcome_own ?? a.outcome).toLowerCase()}</span>,
        note: <span>{at.format('MMM D')}, {formatClock(a.attempted_at)}{a.duration_minutes && !phone ? `, ${a.duration_minutes} min` : ''}{a.staff_id ? `, ${a.staff_id === meta.user.id ? 'you' : personName(a.staff_id)}` : ''}{off ? ', corrected by a later entry' : a.corrects_id ? ', correction' : ''}</span>,
        ...(call ? { to: talk } : { onClick: () => show(a.id) }), end: note ? <Status tone={note.status === 'draft' ? 'warn' : 'good'}>{note.status === 'draft' ? 'Note is a draft' : 'Has a note'}</Status> : undefined,
        actions: <>{wants && <Button size="small" loading={write.busy === a.id} onClick={() => void write.start(a, d?.episode ?? null)}>Write note</Button>}<MoreActions label={`More for ${way.toLowerCase()} on ${at.format('MMM D')}`} items={[
          ...(!call ? [{ key: 'o', label: 'Open', onClick: () => show(a.id) }] : talk ? [{ key: 'o', label: 'Open the conversation', onClick: () => void navigate(talk) }] : []), ...(note ? [{ key: 'n', label: 'Open the note', onClick: () => void navigate(`/notes/${note.id}`) }] : mayWrite && !wants && !off ? [{ key: 'w', label: 'Write note', onClick: () => void write.start(a, d?.episode ?? null) }] : []),
          ...(log && !off && !call ? [{ key: 'c', label: 'Correct', onClick: () => setCorrect(a.id) }] : []),
        ]} /></>,
      } };
    }),
    // A signed note that no logged contact stands for is a contact of its own.
    ...written.filter((n) => n.status !== 'draft' && ![...pairs.values()].includes(n)).map((n): Line => {
      const day = String(n.service_date).slice(0, 10); const time = n.start_time ? String(n.start_time).slice(0, 5) : null; const met = !n.encounter_status || n.encounter_status === 'completed'; const by = (n.author_id as string | null) ?? null;
      return { key: `n-${n.id}`, at: dayjs(`${day}T${time ?? '12:00'}`).toISOString(), day, reached: met, missed: !met, by, note: true, row: {
        key: `n-${n.id}`, icon: 'note', tone: met ? 'good' : 'none', title: [label('note_type', n.type) || 'Note', n.contact_method ? label('outreach_method', n.contact_method).toLowerCase() : null, met ? null : label('encounter_status', n.encounter_status).toLowerCase()].filter(Boolean).join(', '),
        note: <span>{dayjs(day).format('MMM D')}{time ? `, ${dayjs(`2000-01-01T${time}`).format('h:mm A')}` : ''}{n.duration_minutes && !phone ? `, ${String(n.duration_minutes)} min` : ''}{by ? `, ${by === meta.user.id ? 'you' : personName(by)}` : ''}</span>, to: `/notes/${n.id}`, end: n.status === 'pending_cosign' ? <Status tone="warn">Waits for a co-signature</Status> : 'Signed note',
      } };
    }),
  ].sort((x, y) => y.at.localeCompare(x.at));

  const people = [...new Set(lines.map((l) => l.by).filter((x): x is string => Boolean(x)))]; const of = (k: Kind) => lines.filter((l) => (!who || l.by === who) && (k === 'all' || (k === 'reached' ? l.reached : k === 'missed' ? l.missed : l.reached && !l.note)));
  const fits = of(kind); const shown = all ? fits : fits.slice(0, FIRST); const months = shown.reduce<Array<{ month: string; rows: Line[] }>>((list, l) => { const m = l.day.slice(0, 7); const last = list.at(-1); if (last?.month === m) last.rows.push(l); else list.push({ month: m, rows: [l] }); return list; }, []);
  const thisMonth = d?.today.slice(0, 7); const withoutNote = lines.filter((l) => l.reached && !l.note && l.day.slice(0, 7) === thisMonth).length; const ep = d?.episode; const due = ep && !isOutreach(ep.stage) ? ep.next_contact_due : null;
  // One solid button in view: the band has it when a contact is due now or every try is made.
  const bandLeads = Boolean(d && ((due && due <= d.today && ep?.stage === 'enrolled') || (isOutreach(ep?.stage) && ((ctx?.nextAttemptOn && ctx.nextAttemptOn <= d.today) || ctx?.unableToReach.eligible) && ctx?.unableToReach.review?.status !== 'pending')));
  const failed = attempts.error ?? notes.error; const none = !lines.length && !failed && !attempts.isLoading && !notes.isLoading; const chips: Array<{ key: Kind; label: string }> = [{ key: 'all', label: 'All' }, { key: 'reached', label: 'Reached' }, { key: 'missed', label: 'Not reached' }, { key: 'notes', label: 'Without a note' }];
  let body: ReactNode;
  if (attempts.isLoading || notes.isLoading) body = <Panel><Skeleton active paragraph={{ rows: 6 }} /></Panel>;
  else if (failed) body = <Panel><Nothing title="The contacts could not be loaded" action={<Button onClick={() => { void attempts.refetch(); void notes.refetch(); }}>Try again</Button>}>{failed.message}</Nothing></Panel>;
  else if (!lines.length) body = <Panel><Nothing sign="phone" title="No contacts yet" action={log && !bandLeads && <Button onClick={openLog}>Log a contact</Button>}>Every call, visit, text and letter to the member shows here, also when nobody was reached.</Nothing></Panel>;
  else body = <>
    {lines.length > FEW && <Chips label="Contacts" items={chips.filter((c) => c.key === 'all' || c.key === kind || of(c.key).length > 0).map((c) => ({ ...c, count: of(c.key).length, on: kind === c.key, onPick: () => setKind(c.key) }))} end={people.length > 1 && <Select aria-label="Staff" variant="borderless" popupMatchSelectWidth={false} value={who ?? ''} onChange={(v) => setWho(v || null)} options={[{ value: '', label: 'Everybody' }, ...people.map((p) => ({ value: p, label: p === meta.user.id ? 'You' : personName(p) }))]} />} />}
    {months.map((m) => <Panel key={m.month} title={dayjs(`${m.month}-01`).format(m.month.slice(0, 4) === thisMonth?.slice(0, 4) ? 'MMMM' : 'MMMM YYYY')}><Rows items={m.rows.map((l) => l.row)} /></Panel>)}
    {!fits.length && <Panel><Nothing title="No contact fits" action={<Button onClick={() => { setKind('all'); setWho(null); }}>Show all</Button>} /></Panel>}
    {shown.length < fits.length && <Button type="link" onClick={() => setAll(true)}>Show all {fits.length}</Button>}
  </>;
  return (
    <div className="plc-stack mc-place">
      <PlaceActions>{log && !bandLeads && !none && <Button type="primary" icon={<Icon name="phone" />} onClick={openLog}>Log a contact</Button>}</PlaceActions>
      <ListCase memberId={id} />
      {d && <Standing memberId={id} d={d} onLog={openLog} withoutNote={withoutNote} asks={log} />}
      {body}
      {opened && <Entry id={opened} memberId={id} episode={d?.episode ?? null} note={pairs.get(opened)} corrected={fixed.has(opened)} onClose={() => show(null)} onCorrect={() => { setCorrect(opened); show(null); }} />}
      {correct && <ContactDialog memberId={id} correct={correct} onClose={() => setCorrect(null)} />}
    </div>
  );
}
