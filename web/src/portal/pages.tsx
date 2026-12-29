import { useTyped } from '../lib/typed';
import { toYou } from '../lib/to-you';
import type { ReactNode } from 'react';
// The member website's screens (the home screen and each thing to do are in todos.tsx): messages, appointments, documents, care plan, and settings.
import { ReferCard } from './refer';
import type { Strings } from './strings';
import { CalendarOutlined, CarOutlined, CheckCircleFilled, ClockCircleOutlined, CloseCircleOutlined, DownOutlined, EditOutlined, EnvironmentOutlined, GlobalOutlined, PhoneOutlined, UpOutlined, VideoCameraOutlined } from '@ant-design/icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Collapse, Input, Progress, Radio, Select, Skeleton, Switch, Tag } from 'antd';
import { useState } from 'react';
import { Link, Navigate, useNavigate, useParams } from 'react-router';
import { Icon, type IconName } from '../ui/Icon';
import { Row } from './todos';
import { Face } from '../ui/Face';
import { PaymentPlan, Receipts, Superbill, usePlan } from './bills';
import { useChoices } from './booking';
import { forgetPlan } from './offline';
import { BackLink, Card, Drawn, Split, Typed } from './parts';
import { HomeScene } from './Scene';
import { CareTeamTile } from './team';
import { GrievanceCard, RecordsCard } from './rights';
import { PasskeyCard, SecurityCard, StopServiceCard } from './security';
import { say } from './say';
import { papi, type Appointment, type CarePlan, type CareTeam, type Helper, type Me, type Prefs } from './api';
import { clockTime, longDate, shortDate, usePortal } from './context';
import { LANGUAGE_NAMES } from './strings';
import { formatPhone } from '../lib/format';


export function Loading() { return <Card><Skeleton active paragraph={{ rows: 3 }} title={false} /></Card>; }
export function Trouble({ error, retry }: { error: unknown; retry: () => void }) {
  const { t } = usePortal();
  return <Card><p className="pt-quiet">{say(error, t)}</p><Button onClick={retry}>{t.tryAgain}</Button></Card>;
}

/** The consent a video or phone visit needs, signed from here before the visit. */
export function VisitConsent({ a, back }: { a: Appointment; back: string }) {
  const { t, lang } = usePortal(); const { message } = App.useApp(); const navigate = useNavigate(); const [busy, setBusy] = useState(false);
  const open = () => { setBusy(true); papi<{ path: string }>(`/api/portal/appointments/${encodeURIComponent(a.id)}/consent`, { json: {} }).then((r) => navigate(r.path, { state: { lang, back } })).catch((e: unknown) => void message.error(say(e, t))).finally(() => setBusy(false)); };
  return <Button type="primary" size="large" loading={busy} onClick={open}>{t.signThis}</Button>;
}

/** How the visit happens, in words. */
const howText = (how: string | null, t: ReturnType<typeof usePortal>['t']) => (how === 'telehealth' || how === 'video' ? t.howVideo : how === 'phone' ? t.howPhone : how === 'member_home' ? t.howHome : how === 'community' ? t.howCommunity : how === 'site' ? t.howSite : null);

/** "Today" or "Tomorrow", by the calendar day where the visit is. */
function nearDay(a: Appointment, t: Strings): string | null {
  const day = (at: Date) => at.toLocaleDateString('en-CA', { timeZone: a.time_zone });
  const now = new Date();
  if (day(new Date(a.start)) === day(now)) return t.today;
  return day(new Date(a.start)) === day(new Date(now.getTime() + 86_400_000)) ? t.tomorrow : null;
}

export function VisitLines({ a }: { a: Appointment }) {
  const { t, lang } = usePortal();
  return (
    <>
      <p className="pt-when">{[nearDay(a, t), longDate(a.start, lang, a.time_zone), clockTime(a.start, lang, a.time_zone)].filter(Boolean).join(', ')}</p>
      <p className="pt-quiet">{[a.kind_name, a.with_name ? t.with([a.with_name, a.with_role].filter(Boolean).join(', ')) : null, a.where ?? howText(a.how, t)].filter(Boolean).join(' · ')}</p>
    </>
  );
}

/** The day of a visit as a small calendar leaf, so that a list of visits is read by its days. */
export function VisitDay({ a, past }: { a: Appointment; past?: boolean }) {
  const { lang } = usePortal();
  const part = (what: 'month' | 'day') => new Intl.DateTimeFormat(lang, { [what]: what === 'month' ? 'short' : 'numeric', timeZone: a.time_zone }).format(new Date(a.start));
  return <span className={past ? 'pt-day is-past' : 'pt-day'} aria-hidden><small>{part('month')}</small><b>{part('day')}</b></span>;
}

// ---------- Messages ----------

// ---------- Appointments ----------

/** The phone's own map app. The address is handed over in the link; nothing asks where the person is (PORT-137). */
const mapsLink = (address: string) => `${/iPhone|iPad|Macintosh/.test(navigator.userAgent) ? 'https://maps.apple.com/?q=' : 'https://www.google.com/maps/search/?api=1&query='}${encodeURIComponent(address)}`;

/** A calendar file made on this device. It holds the time and the name the member typed: nothing about the agency or the service (PORT-136). */
function saveToCalendar(a: Appointment, title: string) {
  const stamp = (at: string) => new Date(at).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const text = title.replace(/[\r\n]+/g, ' ').replace(/([\\,;])/g, '\\$1');
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Calendar//EN', 'BEGIN:VEVENT', `UID:${stamp(a.start)}-${Math.random().toString(36).slice(2)}`, `DTSTAMP:${stamp(a.start)}`, `DTSTART:${stamp(a.start)}`, `DTEND:${stamp(a.end)}`, `SUMMARY:${text}`, 'END:VEVENT', 'END:VCALENDAR'];
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([lines.join('\r\n')], { type: 'text/calendar' }));
  link.download = 'appointment.ics';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
}


function VisitCard({ a, main, onDone, joinMinutes }: { a: Appointment; joinMinutes: number; /** This card holds the page's one solid button. */ main: boolean; onDone: () => void }) {
  const { t, lang } = usePortal();
  const { message } = App.useApp();
  const queries = useQueryClient();
  const [asking, setAsking] = useState<'cancel' | 'change' | 'call' | 'ride' | 'interpreter' | null>(null);
  const [note, setNote] = useState(''); useTyped('visit-note', note, setNote);
  const [busy, setBusy] = useState(false);
  const [calendarName, setCalendarName] = useState<string | null>(null);
  // What a person does most stays on the card; changing, cancelling and the rest open below it.
  const [more, setMore] = useState(false);
  // Getting ready is done on the pages that already hold each thing: nothing is kept twice.
  // The seat is taken here, signed in, and handed to the visit page on this device, so the member is not asked who they are again.
  const joinVisit = async (askStaff = false) => {
    setBusy(true);
    try {
      const seat = await papi<{ ticket: string; room: string }>(`/api/portal/appointments/${encodeURIComponent(a.id)}/visit`, { json: { ask_staff: askStaff } });
      try { sessionStorage.setItem('supportsync.visit.lang', lang); sessionStorage.setItem(`supportsync.visit.seat:${seat.room}`, seat.ticket); } catch { /* private mode: the visit page asks for a name instead */ }
      window.location.assign(`/visit/${seat.room}`);
    } catch (e) { void message.error(say(e, t)); setBusy(false); }
  };
  const run = async (work: () => Promise<unknown>, done: string) => { setBusy(true); try { await work(); void message.success(done); setAsking(null); setNote(''); onDone(); } catch (e) { void message.error(say(e, t)); } finally { setBusy(false); } };
  return (
    <Card>
      <div className="pt-visit-top l-flex l-g16"><VisitDay a={a} /><div><VisitLines a={a} /></div></div>
      {a.place_locked && <Button type="link" className="pt-link" icon={<EnvironmentOutlined />} onClick={() => void papi('/api/portal/appointments/unlock', { json: {} }).then(() => queries.invalidateQueries()).catch((e: unknown) => void message.error(say(e, t)))}>{t.showPlace}</Button>}
      {a.offered && <Tag color="blue" variant="filled">{t.offered}</Tag>}
      {a.waiting_for_approval && <Tag color="gold" variant="filled">{t.waitingApproval}</Tag>}
      {a.response === 'confirmed' && <p className="pt-ok"><CheckCircleFilled /> {t.confirmed}</p>}
      {a.video_link && !a.past && !a.join_soon && <a className="pt-link" href={a.video_link} target="_blank" rel="noreferrer"><VideoCameraOutlined /> {t.videoLink}</a>}
      {a.sign_first && <><p>{t.signFirst}</p><VisitConsent a={a} back="/my/appointments" /></>}
      {a.video_here && a.sign_first && <Button size="large" icon={<VideoCameraOutlined />} loading={busy} onClick={() => void joinVisit(true)}>{t.talkFirst}</Button>}
      {a.video_here && a.join_soon && !a.sign_first && <p className="pt-quiet">{t.joinSoon(joinMinutes)}</p>}
      {a.video_here && !a.past && !a.sign_first && !a.join_soon && <Button type={main ? 'primary' : 'default'} size="large" block icon={<VideoCameraOutlined />} loading={busy} onClick={() => void joinVisit()}>{t.videoLink}</Button>}
      {a.prep && <div><strong>{t.prepare}</strong><p className="pt-words">{a.prep}</p>{a.prep_in_english && <Typed />}</div>}
      {a.prepare && <Link to={`/my/appointments/${encodeURIComponent(a.id)}/check-in`}><Button size="large" block>{t.checkIn}</Button></Link>}
      {a.arrived && <p className="pt-ok"><CheckCircleFilled /> {t.arrived}</p>}
      {a.can_check_in && !a.arrived && <Button type={main ? 'primary' : 'default'} size="large" block loading={busy} onClick={() => void run(() => papi(`/api/portal/appointments/${encodeURIComponent(a.id)}/arrive`, { json: {} }), t.arrived)}>{t.imHere}</Button>}
      {!a.past && (
        <div className="pt-actions">
          {a.can_confirm && a.response !== 'confirmed' && <Button type={!main || a.sign_first || a.video_here || (a.can_check_in && !a.arrived) ? 'default' : 'primary'} size="large" loading={busy} onClick={() => void run(() => papi(`/api/portal/appointments/${encodeURIComponent(a.id)}/confirm`, { json: {} }), t.confirmed)}>{t.confirm}</Button>}
          {a.where && a.how !== 'member_home' && <Button size="large" href={mapsLink(a.where)} target="_blank" rel="noreferrer" icon={<EnvironmentOutlined />}>{t.directions}</Button>}
          <Button size="large" type="text" aria-expanded={more} icon={more ? <UpOutlined /> : <DownOutlined />} onClick={() => { setMore(!more); setAsking(null); setCalendarName(null); }}>{more ? t.fewerOptions : t.moreOptions}</Button>
        </div>
      )}
      {!a.past && more && (
        <div className="pt-menu">
          {a.can_ask && <Button size="large" type="text" block icon={<EditOutlined />} onClick={() => setAsking('change')}>{t.askChange}</Button>}
          {a.can_ask && <Button size="large" type="text" block icon={<CloseCircleOutlined />} onClick={() => setAsking('cancel')}>{t.askCancel}</Button>}
          {a.can_ask && <Button size="large" type="text" block icon={<PhoneOutlined />} onClick={() => setAsking('call')}>{t.askCall}</Button>}
          {a.can_ask && !['telehealth', 'video', 'phone'].includes(a.how ?? '') && <Button size="large" type="text" block icon={<CarOutlined />} onClick={() => setAsking('ride')}>{t.askRide}</Button>}
          {a.can_ask && <Button size="large" type="text" block icon={<GlobalOutlined />} onClick={() => setAsking('interpreter')}>{t.askInterpreter}</Button>}
          {!a.waiting_for_approval && <Button size="large" type="text" block icon={<CalendarOutlined />} aria-expanded={calendarName !== null} onClick={() => setCalendarName(calendarName === null ? t.calendarWord : null)}>{t.addCalendar}</Button>}
          {a.earlier === 'can' && <Button size="large" type="text" block icon={<ClockCircleOutlined />} loading={busy} onClick={() => void run(() => papi(`/api/portal/appointments/${encodeURIComponent(a.id)}/earlier`, { json: { on: true } }), t.earlierAdded)}>{t.earlierAsk}</Button>}
        </div>
      )}
      {calendarName !== null && (
        <div className="pt-ask">
          <label className="pt-label" htmlFor={`cal-${a.id}`}>{t.calendarName}</label>
          <Input id={`cal-${a.id}`} size="large" value={calendarName} maxLength={80} onChange={(e) => setCalendarName(e.target.value)} />
          <div className="pt-actions"><Button type="primary" size="large" onClick={() => { saveToCalendar(a, calendarName.trim() || t.calendarWord); setCalendarName(null); }}>{t.calendarSave}</Button></div>
        </div>
      )}
      {a.earlier === 'waiting' && <p className="pt-quiet">{t.earlierOn} <Button type="link" size="large" loading={busy} onClick={() => void run(() => papi(`/api/portal/appointments/${encodeURIComponent(a.id)}/earlier`, { json: { on: false } }), t.earlierRemoved)}>{t.earlierOff}</Button></p>}
      {asking && (
        <div className="pt-ask">
          <Input.TextArea autoFocus value={note} onChange={(e) => setNote(e.target.value)} autoSize={{ minRows: 2 }} maxLength={1000} placeholder={asking === 'ride' ? t.rideNote : asking === 'interpreter' ? t.interpreterNote : t.noteOptional} aria-label={asking === 'ride' ? t.rideNote : asking === 'interpreter' ? t.interpreterNote : t.noteOptional} />
          <div className="pt-actions"><Button type="primary" size="large" loading={busy} onClick={() => void run(() => papi(`/api/portal/appointments/${encodeURIComponent(a.id)}/ask`, { json: { ask: asking, note: note.trim() || null } }), t.asked)}>{asking === 'cancel' ? t.askCancel : asking === 'change' ? t.askChange : asking === 'ride' ? t.askRide : asking === 'interpreter' ? t.askInterpreter : t.askCall}</Button><Button size="large" onClick={() => setAsking(null)}>{t.cancel}</Button></div>
        </div>
      )}
    </Card>
  );
}

/** A time that opened for someone on the waitlist: one tap takes it (PORT-141). */
function OfferCard({ offer, onDone }: { offer: { id: string; start: string; time_zone: string }; onDone: () => void }) {
  const { t, lang } = usePortal();
  const { message } = App.useApp();
  const [busy, setBusy] = useState(false);
  const take = () => {
    setBusy(true);
    papi<{ taken: boolean }>(`/api/portal/appointments/offers/${offer.id}/accept`, { json: {} })
      .then((r) => { if (r.taken) void message.success(t.timeTaken); else void message.warning(t.timeGone); onDone(); })
      .catch((e: unknown) => void message.error(say(e, t))).finally(() => setBusy(false));
  };
  return (
    <Card>
      <p><strong>{t.offerOpened}</strong></p>
      <p className="pt-when">{longDate(offer.start, lang, offer.time_zone)}, {clockTime(offer.start, lang, offer.time_zone)}</p>
      <Button type="primary" size="large" block loading={busy} onClick={take}>{t.takeTime}</Button>
    </Card>
  );
}

export function AppointmentsPage() {
  const { t, lang } = usePortal();
  const [all, setAll] = useState(false);
  const q = useQuery({ queryKey: ['portal-appointments'], queryFn: () => papi<{ available: boolean; upcoming: Appointment[]; past: Appointment[]; join_minutes?: number; offers?: Array<{ id: string; start: string; time_zone: string }> }>('/api/portal/appointments') });
  const choices = useChoices();
  // Asked only for a person who may read their notes here; a helper without that part simply sees no note.
  const notes = useQuery({ queryKey: ['portal-notes', 'quiet'], queryFn: () => papi<{ notes: Array<{ id: string; date: string; kind: string | null }> }>('/api/portal/notes', { quiet: true }), retry: false });
  if (q.isLoading) return <Loading />;
  if (q.error || !q.data) return <Trouble error={q.error} retry={() => void q.refetch()} />;
  const books = Boolean(choices.data && (choices.data.on || choices.data.groups.length > 0));
  const next = q.data.upcoming[0];
  // A signed note the member may read is offered with the visit of its day: what was done stands with the visit, not only under Health.
  // Each note is offered once: with two visits on one day and one note, only the first of them carries it.
  const dayOf = (a: Appointment) => new Intl.DateTimeFormat('en-CA', { timeZone: a.time_zone }).format(new Date(a.start));
  const left = [...(notes.data?.notes ?? [])];
  const noteFor = new Map(q.data.past.slice(0, 10).map((a) => { const i = left.findIndex((n) => n.date === dayOf(a)); return [a.id, i < 0 ? undefined : left.splice(i, 1)[0]] as const; }));
  const noteOf = (a: Appointment) => noteFor.get(a.id);
  // After Zocdoc (the next visit as the one large card, past ones as a dated list), One Medical and Headspace Care (the day as a leaf, one coral way to get a visit).
  return (
    <div className="pt-visits">
      <header className="pt-page-head l-flex l-mid l-g16">
        <h1 className="pt-hello">{t.appointments}</h1>
        {/* One way to get a visit: choose an open time. Asking the care team is for when no time fits, or when booking is off. */}
        {books && <Link to="/my/appointments/book"><Button type="primary" size="large" icon={<Icon name="edit" />}>{t.bookVisit}</Button></Link>}
      </header>
      {next && q.data.available && <AskForVisit after={books} />}
      {(q.data.offers ?? []).map((o) => <OfferCard key={o.id} offer={o} onDone={() => void q.refetch()} />)}
      {/* The next visit is the one open card. Later ones are a line each that opens (PORT-128). */}
      {next ? <section className="pt-tile is-next"><h2>{t.nextVisit}</h2><VisitCard key={next.id} a={next} main={!q.data.offers?.length} joinMinutes={q.data.join_minutes ?? 10} onDone={() => void q.refetch()} /></section> : (
        // With no visit planned the page is not left bare: the same warm panel as Home says so and offers the way to get one.
        <section className="pt-hero is-none">
          <HomeScene />
          <div className="pt-hero-words"><h2>{t.noVisit}</h2>{q.data.available && <AskForVisit after={books} />}</div>
        </section>
      )}
      {!next && q.data.past.length === 0 && <CareTeamTile lead />}
      {q.data.upcoming.length > 1 && (
        <section className="pt-tile">
          <h2>{t.upcoming}</h2>
          <Collapse ghost className="pt-later" expandIconPlacement="end" items={q.data.upcoming.slice(1, all ? undefined : 4).map((a) => ({
            key: a.id,
            label: <div className="l-flex l-mid l-g16"><VisitDay a={a} /><div className="pt-row-words"><VisitLines a={a} /></div></div>,
            children: <VisitCard a={a} main={false} joinMinutes={q.data.join_minutes ?? 10} onDone={() => void q.refetch()} />,
          }))} />
          {!all && q.data.upcoming.length > 4 && <Button size="large" block onClick={() => setAll(true)}>{t.showAllVisits(q.data.upcoming.length)}</Button>}
        </section>
      )}
      {q.data.past.length > 0 && (
        <section className="pt-tile">
          <h2>{t.pastVisits(q.data.past.length)}</h2>
          <ul className="pt-visit-list">
            {q.data.past.slice(0, 10).map((a) => { const note = noteOf(a); return (
              <li key={a.id} className="l-flex l-mid l-g16">
                <VisitDay a={a} past />
                <div className="pt-row-words"><VisitLines a={a} /></div>
                <div className="pt-visit-after l-flex l-mid l-g8">
                  {note && <Link to={`/my/file/note/${note.id}`} state={{ title: [note.kind, longDate(note.date, lang)].filter(Boolean).join(', ') }}><Button icon={<Icon name="file" />}>{t.visitNote}</Button></Link>}
                  {a.again && <Link to={`/my/appointments/book?again=${encodeURIComponent(a.id)}`}><Button type="link">{t.bookAgain}</Button></Link>}
                </div>
              </li>
            ); })}
          </ul>
        </section>
      )}
    </div>
  );
}

/** Asking for an appointment: the care team sets the time. Nothing is put on the calendar from here. */
function AskForVisit({ after }: { after: boolean }) {
  const { t } = usePortal();
  const { message } = App.useApp();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState(''); useTyped('ask-what', reason, setReason);
  const [when, setWhen] = useState(''); useTyped('ask-when', when, setWhen);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const send = async () => {
    setBusy(true);
    try { await papi('/api/portal/appointment-requests', { json: { reason: reason.trim() || null, when: when.trim() || null } }); setDone(true); setOpen(false); setReason(''); setWhen(''); }
    catch (e) { void message.error(say(e, t)); }
    finally { setBusy(false); }
  };
  if (done) return <Card><p className="pt-ok"><CheckCircleFilled /> {t.askVisitDone}</p></Card>;
  if (!open) return after ? <Button type="link" className="pt-link pt-ask-us" onClick={() => setOpen(true)}>{t.askVisitInstead}</Button> : <div className="pt-actions"><Button type="primary" size="large" icon={<Icon name="edit" />} onClick={() => setOpen(true)}>{t.askVisit}</Button></div>;
  return (
    <Card>
      <h2 className="pt-section">{t.askVisit}</h2>
      <p className="pt-quiet">{t.askVisitIntro}</p>
      <label className="pt-label" htmlFor="pt-ask-what">{t.askVisitWhat}</label>
      <Input.TextArea id="pt-ask-what" rows={3} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
      <label className="pt-label" htmlFor="pt-ask-when">{t.askVisitWhen}</label>
      <Input id="pt-ask-when" size="large" maxLength={300} value={when} onChange={(e) => setWhen(e.target.value)} />
      <div className="pt-actions"><Button type="primary" size="large" loading={busy} disabled={!reason.trim()} onClick={() => void send()}>{t.askVisitSend}</Button><Button size="large" onClick={() => setOpen(false)}>{t.cancel}</Button></div>
    </Card>
  );
}

// ---------- Documents ----------


// ---------- Care plan and care team ----------

/** A step that is the same under several goals is shown once for the whole plan. The member's own steps stay with their goal. */
function oncePerPlan<A extends { id: string; what: string; who: string | null; how_often: string | null }, G extends { actions: A[] }>(goals: G[]): { goals: G[]; shared: A[] } {
  const key = (a: A) => `${a.what}|${a.who}|${a.how_often}`;
  const under = new Map<string, number>();
  for (const g of goals) for (const k of new Set(g.actions.filter((a) => a.who !== 'you').map(key))) under.set(k, (under.get(k) ?? 0) + 1);
  const shared = new Map(goals.flatMap((g) => g.actions).filter((a) => (under.get(key(a)) ?? 0) > 1).map((a) => [key(a), a]));
  return { goals: goals.map((g) => ({ ...g, actions: g.actions.filter((a) => !shared.has(key(a))) })), shared: [...shared.values()] };
}

/** Somebody to call: who it is, what they do and their number, with one round button for the call. */
function Reach({ name, says, phone, lead, office }: { name: string; says: string | null; phone: string | null; lead?: boolean; office?: boolean }) {
  const { t } = usePortal();
  return (
    <li>
      {office ? <span className="pt-reach-mark"><Icon name="office" size={20} /></span> : <Face name={name} />}
      <span className="pt-fact-words">{lead && <em>{t.lead}</em>}<strong>{name}</strong>{says && <span>{says}</span>}{phone && <span>{formatPhone(phone)}</span>}</span>
      {phone && <a className="pt-call" href={`tel:${phone}`} aria-label={`${t.callPerson(name)}, ${formatPhone(phone)}`}><Icon name="phone" size={20} /></a>}
    </li>
  );
}

/** Precedents: Cal AI and BitePal (the plan's own sentence on top, then what to do), Noom (a step is a row with its mark, what is done has its tick). */
export function CarePlanPage() {
  const { t, lang } = usePortal();
  const { message } = App.useApp(); const [busy, setBusy] = useState<string | null>(null);
  const plan = useQuery({ queryKey: ['portal-care-plan'], queryFn: () => papi<CarePlan>('/api/portal/care-plan') });
  const team = useQuery({ queryKey: ['portal-care-team'], queryFn: () => papi<CareTeam>('/api/portal/care-team') });
  const head = <header className="pt-page-head l-flex l-mid l-g16"><h1 className="pt-hello">{t.carePlan}</h1></header>;
  if (plan.isLoading || team.isLoading) return <div className="pt-page">{head}<Loading /></div>;
  const p = plan.data; const { goals, shared } = oncePerPlan(p?.goals ?? []);
  const did = (id: string) => { setBusy(id); papi(`/api/portal/care-plan/steps/${id}/done`, { json: {} }).then(() => plan.refetch()).catch((e: unknown) => void message.error(say(e, t))).finally(() => setBusy(null)); };
  const who = (a: { who: string | null; how_often: string | null; due?: string | null }) => [a.who === 'you' ? t.youWord : a.who, a.how_often, a.due ? t.due(shortDate(a.due, lang)) : null].filter(Boolean).join(' · ');
  const side = <>
    {team.data && (team.data.office || team.data.people.length > 0) && (
      <Card title={t.yourTeam}>
        <ul className="pt-reach">
          {team.data.people.map((x) => <Reach key={x.name} name={x.name} lead={x.lead} says={x.role} phone={x.phone} />)}
          {team.data.office && <Reach office name={team.data.office.name} says={t.office} phone={team.data.office.phone} />}
        </ul>
      </Card>
    )}
    {Boolean(p?.referrals?.length) && (
      <Card title={t.referralsTitle}>
        <ul className="pt-facts">
          {p!.referrals!.map((r) => <li key={r.id} className="pt-fact"><span className="pt-fact-words"><strong>{t.referralService[r.service] ?? t.referralService.other}</strong><span>{[r.organization, longDate(r.sent_on, lang)].filter(Boolean).join(' · ')}</span><b>{t.referralStatus[r.status]}</b></span></li>)}
        </ul>
      </Card>
    )}
  </>;
  return (
    <div className="pt-page">
      {head}
      <Split side={side}>
        {plan.error ? <Trouble error={plan.error} retry={() => void plan.refetch()} /> : !p?.available ? <Drawn art="paper" title={t.planOff} /> : !p.shared ? <Drawn art="paper" title={t.planNone} /> : (
          <>
            {/* What the team typed stays as written; said once for the whole page. */}
            <Typed />
            {(p.summary || p.in_your_words || p.strengths || p.review_due) && (
              <section className="pt-plan-top">
                {p.in_your_words && <figure><figcaption>{t.inYourWords}</figcaption><blockquote className="pt-detail">{p.in_your_words}</blockquote></figure>}
                {p.summary && <p className="pt-detail">{toYou(p.summary)}</p>}
                {(p.strengths || p.review_due) && <ul className="l-list">
                  {p.strengths && <li><Icon name="star" size={20} /><span><strong>{t.strengths}</strong><span className="pt-detail">{toYou(p.strengths)}</span></span></li>}
                  {p.review_due && <li><Icon name="calendar" size={20} /><span>{t.reviewBy(longDate(p.review_due, lang))}</span></li>}
                </ul>}
              </section>
            )}
            {goals.length > 0 && <h2 className="pt-section">{t.goals}</h2>}
            {goals.map((g) => (
              <section key={g.id} className="pt-card pt-goal">
                <header>
                  {Boolean(g.progress) && typeof g.progress === 'number' && <Progress type="circle" size={56} percent={g.progress} strokeWidth={9} strokeColor="var(--ss-coral-fill)" railColor="var(--ss-coral-soft)" aria-label={g.goal} />}
                  <div><h3>{g.in_your_words || toYou(g.goal)}</h3>{g.in_your_words && g.in_your_words !== g.goal && <p>{toYou(g.goal)}</p>}</div>
                </header>
                {g.actions.length > 0 && <ul className="pt-steps-list">{g.actions.map((a, i) => (
                  <li key={i}>
                    <span className={`pt-step-mark${a.who === 'you' ? a.told ? ' is-done' : ' is-yours' : ''}`}><Icon name={a.who === 'you' ? a.told ? 'check' : 'person' : 'group'} size={20} /></span>
                    <span className="pt-fact-words"><strong>{a.what}</strong><span>{who(a)}</span>{a.who === 'you' && a.told && <span className="pt-ok">{t.stepTold}</span>}</span>
                    {a.who === 'you' && !a.told && <Button className="pt-soft" loading={busy === a.id} onClick={() => did(a.id)}>{t.stepDone}</Button>}
                  </li>
                ))}</ul>}
              </section>
            ))}
            {shared.length > 0 && (
              <Card title={t.wholePlan}>
                <ul className="pt-steps-list">{shared.map((a) => <li key={a.id}><span className="pt-step-mark"><Icon name="group" size={20} /></span><span className="pt-fact-words"><strong>{a.what}</strong><span>{[a.who, a.how_often].filter(Boolean).join(' · ')}</span></span></li>)}</ul>
              </Card>
            )}
          </>
        )}
      </Split>
    </div>
  );
}

// ---------- Settings ----------

const HALF_HOURS = Array.from({ length: 48 }, (_, i) => `${String(Math.floor(i / 2)).padStart(2, '0')}:${i % 2 ? '30' : '00'}`);

/** What the agency may text about, the form where the member chooses it, a number that is safe to call, and "never text me". */
function TextChoices({ prefs: p, save }: { prefs: Prefs; save: (patch: Partial<Prefs>) => Promise<unknown> }) {
  const { t, lang } = usePortal(); const { message } = App.useApp(); const navigate = useNavigate(); const [safe, setSafe] = useState(p.safe_number ?? ''); const [busy, setBusy] = useState(false);
  const choose = async () => { setBusy(true); try { const r = await papi<{ path: string }>('/api/portal/prefs/texts', { json: {} }); void navigate(r.path, { state: { lang, back: '/my/settings' } }); } catch (e) { void message.error(say(e, t)); setBusy(false); } };
  return (
    <>
      {p.texts && p.text_topics.length > 0 && <p className="pt-quiet">{t.textTopics}: {p.text_topics.join(', ')}</p>}
      {p.texts && p.text_form && <Button size="large" loading={busy} onClick={() => void choose()}>{t.chooseTexts}</Button>}
      <ul className="pt-switches"><li><span id="pt-unsafe">{t.unsafeToText}</span><Switch aria-labelledby="pt-unsafe" checked={p.unsafe_to_text} onChange={(unsafe_to_text) => void save({ unsafe_to_text })} /></li></ul>
      <label className="pt-label" htmlFor="pt-safe">{t.safePhone}</label>
      <Input id="pt-safe" size="large" type="tel" autoComplete="off" maxLength={30} value={safe} onChange={(e) => setSafe(e.target.value)} />
      {safe.trim() !== (p.safe_number ?? '') && <Button size="large" onClick={() => void save({ safe_number: safe.trim() || null })}>{t.save}</Button>}
    </>
  );
}

/** One table: the topics down, the ways across. The first row turns a way on or off altogether, and a way that is off cannot be switched on in a row below it.
 *  Precedent: the communication preferences of a patient portal. */
function NoticeChoices({ prefs: p, save }: { prefs: Prefs; save: (patch: object) => Promise<unknown> }) {
  const { t } = usePortal();
  const ways = [['text', 'texts', t.noticeText], ['email', 'email', t.noticeEmail]] as const;
  return (
    <Card title={t.noticesTitle}>
      <table className="pt-notices">
        <thead><tr><th scope="col"><span className="ss-sr-only">{t.noticeKind}</span></th>{ways.map(([way, , label]) => <th key={way} scope="col">{label}</th>)}</tr></thead>
        <tbody>
          <tr className="pt-notices-all">
            <th scope="row">{t.noticesAll}</th>
            {ways.map(([way, key, label]) => <td key={way}><Switch aria-label={`${t.noticesAll}: ${label}`} checked={p[key]} onChange={(checked) => void save({ [key]: checked })} /></td>)}
          </tr>
          {p.notices.map((n) => (
            <tr key={n.key}>
              <th scope="row">{n.label}</th>
              {ways.map(([way, key, label]) => <td key={way}><Switch aria-label={`${n.label}: ${label}`} disabled={!p[key]} checked={p[key] && n[way]} onChange={(checked) => void save({ notices: { [n.key]: { [way]: checked } } })} /></td>)}
            </tr>
          ))}
        </tbody>
      </table>
      <ul className="pt-switches">
        {([['calls_voicemail', t.voicemail], ['mail', t.mail]] as const).map(([key, label]) => <li key={key}><span id={`pt-${key}`}>{label}</span><Switch aria-labelledby={`pt-${key}`} checked={p[key]} onChange={(checked) => void save({ [key]: checked })} /></li>)}
        <li><span id="pt-discreet">{t.discreetSwitch}<span className="pt-meta">{t.discreetWhat}</span></span><Switch aria-labelledby="pt-discreet" checked={p.discreet === true} onChange={(discreet) => { if (discreet) void forgetPlan(); void save({ discreet }); }} /></li>
      </ul>
    </Card>
  );
}

/** Once, at set-up, before the home screen: the contact choices staff recorded, to confirm or change (PORT-021). */
export function ContactCheck({ onDone }: { onDone: () => void }) {
  const { t } = usePortal(); const { message } = App.useApp(); const [busy, setBusy] = useState(false);
  const prefs = useQuery({ queryKey: ['portal-prefs'], queryFn: () => papi<Prefs>('/api/portal/prefs') });
  const save = (patch: Partial<Prefs>) => papi<Prefs>('/api/portal/prefs', { method: 'PUT', json: patch }).then(() => prefs.refetch()).catch((e: unknown) => void message.error(say(e, t)));
  const go = async () => { setBusy(true); try { await papi('/api/portal/contact-confirmed', { json: {} }); onDone(); } catch (e) { void message.error(say(e, t)); } finally { setBusy(false); } };
  const p = prefs.data;
  if (prefs.isLoading) return <Loading />;
  if (!p) return <Trouble error={prefs.error} retry={() => void prefs.refetch()} />;
  return (
    <>
      <h1 className="pt-hello">{t.checkContact}</h1>
      <p className="pt-quiet">{t.chooseSafe}</p>
      <Card><ContactSwitches p={p} save={save} />
        <div className="pt-actions"><Button type="primary" size="large" loading={busy} onClick={() => void go()}>{t.choicesRight}</Button></div></Card>
    </>
  );
}

function ContactSwitches({ p, save }: { p: Prefs; save: (patch: Partial<Prefs>) => Promise<unknown> }) {
  const { t } = usePortal();
  return (
    <ul className="pt-switches">
      {([['calls_voicemail', t.voicemail], ['texts', t.texts], ['email', t.emails], ['mail', t.mail]] as const).map(([key, label]) => (
        <li key={key}><span id={`pt-${key}`}>{label}</span><Switch aria-labelledby={`pt-${key}`} checked={p[key]} onChange={(checked) => void save({ [key]: checked })} /></li>
      ))}
    </ul>
  );
}

type SettingsPart = 'reach' | 'language' | 'helpers' | 'sign-in' | 'records' | 'grievance' | 'refer' | 'leave';

export function SettingsPage({ me }: { me: Me }) {
  const { t, lang, setLang } = usePortal();
  const { message, modal } = App.useApp();
  const { part } = useParams<{ part?: SettingsPart }>();
  const self = Boolean(me.acting?.self);
  const prefs = useQuery({ queryKey: ['portal-prefs'], queryFn: () => papi<Prefs>('/api/portal/prefs'), enabled: self && part === 'reach' });
  const helpers = useQuery({ queryKey: ['portal-helpers'], queryFn: () => papi<{ helpers: Helper[]; can_stop: boolean }>('/api/portal/helpers'), enabled: self && part === 'helpers' });
  const save = (patch: Partial<Prefs> & { app_language?: string }) => papi<Prefs>('/api/portal/prefs', { method: 'PUT', json: patch }).then(() => { void message.success(t.saved); return prefs.refetch(); }).catch((e: unknown) => void message.error(say(e, t)));
  const p = prefs.data;
  const rows: Array<[string, string, boolean, IconName]> = [
    ['/my/profile', t.profile, self, 'person'], ['/my/settings/reach', t.reachMe, self, 'bell'], ['/my/settings/language', t.readLanguage, true, 'translate'], ['/my/settings/helpers', t.helpers, self, 'group'],
    ['/my/settings/sign-in', t.signInPart, true, 'lock'], ['/my/settings/records', t.recordsPart, true, 'shield'], ['/my/settings/grievance', t.grievancePart, true, 'flag'], ['/my/settings/refer', t.referPart, self, 'send'], ['/my/settings/leave', t.leavePart, true, 'signout'],
  ];
  if (!part) {
    const who = me.acting?.name;
    return (
      <div className="pt-page pt-settings">
        <header className="pt-page-head l-flex l-mid l-g16"><h1 className="pt-hello">{t.settings}</h1></header>
        {/* Whose settings these are stands first, as on every page (a helper may act for several people). */}
        {who && <section className="pt-card pt-whose-card"><Face name={who} size="head" /><span className="pt-row-words"><strong>{who}</strong><span>{self ? t.yourAccount : t.youHelp}</span></span></section>}
        <Card><ul className="pt-rows">{rows.filter(([, , shown]) => shown).map(([to, label, , icon]) => <Row key={to} to={to} icon={icon} title={label} />)}</ul></Card>
      </div>
    );
  }
  const title = rows.find(([to]) => to === `/my/settings/${part}`)?.[1];
  if (!title) return <Navigate to="/my/settings" replace />;
  return (
    <div className="pt-page pt-settings">
      <BackLink to="/my/settings" label={t.backSettings} />
      <header className="pt-page-head l-flex l-mid l-g16"><h1 className="pt-hello">{title}</h1></header>
      {part === 'language' && (
        <Card>
          <Radio.Group value={lang} onChange={(e) => { setLang(e.target.value as 'en' | 'es'); if (self) void papi('/api/portal/prefs', { method: 'PUT', json: { app_language: e.target.value } }).catch(() => undefined); }} options={[{ value: 'en', label: t.english }, { value: 'es', label: t.spanish }]} className="pt-choices" />
        </Card>
      )}
      {part === 'reach' && self && (prefs.isLoading ? <Loading /> : p && (
        <>
          <p className="pt-quiet">{t.chooseSafe}</p>
          <NoticeChoices prefs={p} save={save} />
          <Card>
          <TextChoices prefs={p} save={save} />
          <label className="pt-label" htmlFor="pt-spoken">{t.callLanguage}</label>
          <Select id="pt-spoken" size="large" className="pt-select" value={p.spoken_language} showSearch={{ optionFilterProp: 'label' }} onChange={(spoken_language: string) => void save({ spoken_language })} options={p.languages.map((l) => ({ value: l.value, label: (l.own ? null : LANGUAGE_NAMES[l.value]) ?? l.label }))} />
          <span className="pt-label" id="pt-quiet-label">{t.quiet}</span>
          <div className="pt-quiet-hours" role="group" aria-labelledby="pt-quiet-label">
            {(['quiet_start', 'quiet_end'] as const).map((key, i) => <Select key={key} size="large" allowClear placeholder={t.quietNone} aria-label={`${t.quiet} ${i + 1}`} value={p[key] ?? undefined} onChange={(v?: string) => void save(v ? { [key]: v } : { quiet_start: null, quiet_end: null })} options={HALF_HOURS.map((h) => ({ value: h, label: clockTime(`2020-01-01T${h}:00`, lang) }))} />)}
          </div>
          <p className="pt-quiet">{[p.phone_on_file ? `${t.phoneOnFile}: ${p.phone_on_file}` : null, p.email_on_file ? `${t.emailOnFile}: ${p.email_on_file}` : null].filter(Boolean).join(' · ')}</p>
        </Card>
        </>
      ))}
      {part === 'helpers' && self && helpers.data && (
        <Card title={t.helpers}>
          {helpers.data.helpers.length === 0 ? <p className="pt-quiet">{t.helpersNone}</p> : (
            <ul className="pt-list">
              {helpers.data.helpers.map((h) => (
                <li key={h.id}>
                  <span className="pt-list-main"><strong>{h.name}</strong><span className="pt-meta">{t.canSee}: {h.can_see_words.join(', ')}{h.ends_on ? ` · ${t.until(longDate(h.ends_on, lang))}` : ''}</span></span>
                  {helpers.data!.can_stop && <Button danger onClick={() => modal.confirm({ title: t.stopSure(h.name), okText: t.stopHelper, cancelText: t.cancel, okButtonProps: { danger: true }, onOk: () => papi(`/api/portal/helpers/${h.id}/stop`, { json: {} }).then(() => helpers.refetch()).catch((e: unknown) => void message.error(say(e, t))) })}>{t.stopHelper}</Button>}
                </li>
              ))}
            </ul>
          )}
          <Button type="link" className="pt-link" onClick={() => void papi('/api/portal/helpers/ask', { json: {} }).then(() => message.success(t.askHelperDone)).catch((e: unknown) => void message.error(say(e, t)))}>{t.askHelper}</Button>
        </Card>
      )}
      {part === 'records' && (
        <>
          {me.acting?.scopes.includes('documents') && <RecordsCard />}
          <Card>
            {self && <p><Link to="/my/documents#consents" className="pt-link">{t.consentsLink}</Link></p>}
            <p><Link to="/my/privacy" className="pt-link">{t.privacyNotice}</Link></p>
          </Card>
        </>
      )}
      {part === 'grievance' && <GrievanceCard helper={!self} />}
      {part === 'refer' && self && <ReferCard />}
      {part === 'sign-in' && <><PasskeyCard /><SecurityCard /></>}
      {part === 'leave' && (
        <>
          {self && <StopServiceCard />}
      <Card>
        <Button danger size="large" onClick={() => modal.confirm({ title: t.closeSure, okText: t.closeAccount, cancelText: t.cancel, okButtonProps: { danger: true }, onOk: () => papi('/api/portal/account/close', { json: {} }).then(() => papi('/api/auth/sign-out', { json: {} })).then(() => { void message.success(t.closed); window.location.assign('/my/sign-in'); }).catch((e: unknown) => void message.error(say(e, t))) })}>{t.closeAccount}</Button>
      </Card>
        </>
      )}
    </div>
  );
}

// ---------- Bills and payments (only where the agency bills members) ----------

interface Bills { available: boolean; payment_options?: string | null; owes?: number; credit?: number; balance?: number; charges?: Array<{ id: string; date: string; what: string; you_owe: number }>; statements?: Array<{ id: string; number: string; date: string; amount_due: number }>; receipts?: Array<{ id: string; number: string; date: string; amount: number; how: string }>; superbill?: boolean; can_pay?: boolean; online?: boolean; test?: boolean }
interface BillStatement { number: string; date: string; agency: { name: string; phone: string | null }; message: string; payment_options: string; amount_due: number; credit: number; charges: Array<{ date: string; what: string; you_paid: number; you_owe: number }>; payments: Array<{ date: string; description: string; amount: number }> }
const dollars = (v: number) => v.toLocaleString('en-US', { style: 'currency', currency: 'USD' });

function Fold({ closed, label, children }: { closed: boolean; label: string; children: ReactNode }) {
  return closed ? <details className="pt-fold"><summary>{label}</summary>{children}</details> : <>{children}</>;
}

export function BillsPage({ me }: { me: Me }) {
  const { t, lang } = usePortal();
  const { message } = App.useApp();
  const q = useQuery({ queryKey: ['portal-billing'], queryFn: () => papi<Bills>('/api/portal/billing') });
  const [open, setOpen] = useState<string | null>(null);
  const [amount, setAmount] = useState<string>('');
  const [busy, setBusy] = useState(false);
  const running = Boolean(usePlan().data?.plan);
  const one = useQuery({ queryKey: ['portal-statement', open], queryFn: () => papi<BillStatement>(`/api/portal/billing/statements/${open}`), enabled: Boolean(open) });
  if (q.isLoading) return <Loading />;
  if (q.error || !q.data) return <Trouble error={q.error} retry={() => void q.refetch()} />;
  const b = q.data;
  if (!b.available) return <><h1 className="pt-hello">{t.bills}</h1><Card><p className="pt-quiet">{t.billsOff}</p></Card></>;
  const pay = async () => {
    const value = Number(amount || b.balance);
    setBusy(true);
    try { const { url } = await papi<{ url: string }>('/api/portal/billing/pay', { json: { amount: value } }); window.location.assign(url); }
    catch (e) { void message.error(say(e, t)); setBusy(false); }
  };
  if (open) {
    return (
      <>
        <BackLink label={t.backBills} onClick={() => setOpen(null)} />
        {one.isLoading ? <Loading /> : one.error || !one.data ? <Trouble error={one.error} retry={() => void one.refetch()} /> : (
          <Card title={`${one.data.number} · ${longDate(one.data.date, lang)}`}>
            <p className="pt-bill-total"><span>{t.amountDue}</span><strong>{dollars(one.data.amount_due)}</strong></p>
            {one.data.message && <p>{one.data.message}</p>}
            <ul className="pt-bill-list">{one.data.charges.map((c, i) => <li key={`${c.date}${i}`}><span>{longDate(c.date, lang)} · {c.what}</span><strong>{dollars(c.you_owe)}</strong></li>)}</ul>
            {one.data.payments.length > 0 && <><h3 className="pt-section">{t.receipts}</h3><ul className="pt-bill-list">{one.data.payments.map((p, i) => <li key={`${p.date}${i}`}><span>{longDate(p.date, lang)}</span><strong>{dollars(p.amount)}</strong></li>)}</ul></>}
            {one.data.payment_options && <><h3 className="pt-section">{t.howToPay}</h3><p className="pt-pre">{one.data.payment_options}</p></>}
          </Card>
        )}
      </>
    );
  }
  return (
    <>
      <h1 className="pt-hello">{t.bills}</h1>
      {/* The question reaches the billing team as its own conversation (PORT-214). */}
      {me.acting?.scopes.includes('messages') && <Link to="/my/messages?new=1&topic=Billing"><Button size="large" block>{t.askBill}</Button></Link>}
      {running && <PaymentPlan />}
      <Card tone={b.balance && !running ? 'do' : 'plain'}>
        {(b.balance ?? 0) > 0 ? <p className="pt-bill-total"><span>{t.youOwe}</span><strong>{dollars(b.balance!)}</strong></p> : <p>{t.nothingOwed}</p>}
        {/* The balance already has the credit taken off, so it is said as part of the sum and never as still to come (R-210). */}
        {Boolean(b.credit) && ((b.balance ?? 0) >= 0 ? <p className="pt-quiet">{t.creditUsed(dollars((b.balance ?? 0) + (b.credit ?? 0)), dollars(b.credit ?? 0))}</p> : <p className="pt-quiet">{t.credit(dollars(-b.balance!))}</p>)}
        {(b.balance ?? 0) > 0 && b.payment_options && <><h3 className="pt-section">{t.howToPay}</h3><p className="pt-pre">{b.payment_options}</p></>}
        {b.online === false && (b.balance ?? 0) > 0 && !b.payment_options && <p className="pt-quiet">{t.payNotConnected}</p>}
        {b.can_pay && (
          <Fold closed={running} label={t.payMore}><div className="pt-pay">
            <label htmlFor="pt-pay-amount">{t.payAmount}</label>
            <Input id="pt-pay-amount" size="large" inputMode="decimal" prefix="$" value={amount} placeholder={(b.balance ?? 0).toFixed(2)} onChange={(e) => setAmount(e.target.value.replace(/[^0-9.]/g, ''))} />
            <Button type="primary" size="large" block loading={busy} onClick={() => void pay()}>{t.payGo}</Button>
            {b.test && <p className="pt-quiet">{t.payTest}</p>}
          </div></Fold>
        )}
      </Card>
      {(b.charges ?? []).length > 0 && <Card title={t.charges}><ul className="pt-bill-list">{b.charges!.map((c) => <li key={c.id}><span>{longDate(c.date, lang)} · {c.what}</span><strong>{dollars(c.you_owe)}</strong></li>)}</ul></Card>}
      <Card title={t.statements}>
        {(b.statements ?? []).length ? <ul className="pt-bill-list">{b.statements!.map((s) => <li key={s.id}><Button type="link" className="pt-bill-link" onClick={() => setOpen(s.id)}>{longDate(s.date, lang)}</Button><strong>{dollars(s.amount_due)}</strong></li>)}</ul> : <p className="pt-quiet">{t.noStatements}</p>}
      </Card>
      {!running && <PaymentPlan />}
      <Receipts receipts={b.receipts ?? []} />
      {b.superbill && <Superbill />}
    </>
  );
}
