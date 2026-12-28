// Home for people who work with members: what to do now. Precedents: Shopify's Home (status first, then what needs attention, nothing else on the background),
// athenaOne's Today's appointments (a visit opens at its next step) and Linear's My issues (one list). The greeting says the day in one sentence; the next visit
// carries the page's one solid button; everything that waits is one list in the order of time. Nothing is shown twice, and nothing the role may not see is asked for.
import { MyDanger } from '../modules/crisis/CrisisMark';
import { Button, Grid, Skeleton } from 'antd';
import dayjs from 'dayjs';
import { Link, useNavigate } from 'react-router';
import { agencyToday, formatClock, formatDate, zoned } from '../lib/format';
import type { ReactNode } from 'react';
import { isCompany, useMeta } from '../lib/meta';
import { hideName, initialsOf, usePrivacy } from '../lib/privacy';
import { count } from '../modules/eligibility/shared';
import { useMyDay, type Day } from '../modules/tasks/MyDay';
import { Face } from '../ui/Face';
import { Icon } from '../ui/Icon';
import { Columns, Nothing, Page, Panel, Status } from '../ui/Page';
import { AgencyTotals, useAgencyLate } from './AgencyTotals';
import { MyWeek, MyWork, useLate, useLateTasks, useMyWork, useNothingWaiting, useUnread, useWaitingLines } from './MyWork';
import { useOpenPlan } from '../modules/onboarding/HomeCard';
import { HomeSteps, useSetupSteps } from '../modules/setup/home/HomeSteps';
import { seesSetup } from '../shell/nav';
import '../styles/home.css';

type Visit = Day['appointments'][number];
const OVER = ['completed', 'no_show', 'cancelled', 'cancelled_by_member', 'cancelled_by_agency', 'rescheduled'];
/** Where a visit opens: in the calendar on its day, which also asks for the reason when the case is restricted. */
const pageOf = (a: Visit) => `/calendar?date=${zoned(a.start).format('YYYY-MM-DD')}&event=${a.event_id}`;
const minutes = (a: Visit) => Math.round((Date.parse(a.end) - Date.parse(a.start)) / 60_000);

function VisitRow({ a, next, past, lead }: { a: Visit; next: boolean; past: boolean; lead?: boolean }) {
  const navigate = useNavigate(); const [privacy] = usePrivacy(); const status = a.visit?.outcome ?? a.status; const note = a.note_id ?? a.visit?.note_id; const to = pageOf(a);
  const going = ['checked_in', 'in_session'].includes(status); const over = OVER.includes(status);
  // One step per row, and only where there is one to take: the row itself opens the visit.
  const step = status === 'completed' && !note ? 'Write note' : going ? 'Continue' : past ? 'Record visit' : next ? 'Open visit' : null;
  return (
    <li className={`hm-visit${next || lead ? ' is-next' : ''}${over ? ' is-over' : ''}`}>
      <time dateTime={a.start}>{a.all_day ? 'All day' : formatClock(a.start)}</time>
      {a.member ? <Face name={a.member.name} /> : <span className="hm-visit-none" />}
      <span className="hm-visit-who"><Link to={to}>{a.member ? (privacy ? initialsOf(a.member.name) : a.member.name) : a.title ?? 'Appointment'}</Link><small>{[a.member ? (privacy && a.title ? hideName(a.title, a.member.name) : a.title) : null, a.all_day ? null : `${minutes(a)} min`].filter(Boolean).join(' · ')}</small></span>
      <span className="hm-visit-end l-mid l-flex l-g8 l-rel">
        {status === 'checked_in' && <Status tone="info">Checked in</Status>}{status === 'in_session' && <Status tone="info">In progress</Status>}{status === 'completed' && note && <Status tone="good">Done</Status>}
        {status === 'no_show' && <Status tone="warn">No-show</Status>}{status.startsWith('cancelled') && <Status tone="none">Canceled</Status>}
        {step && <Button type={next ? 'primary' : 'default'} onClick={() => navigate(to)}>{step}</Button>}
      </span>
    </li>
  );
}

/** The visit that leads the day stands in the greeting's band: when, who, what kind, and the page's one solid button. */
function LeadVisit({ a, past }: { a: Visit; past: boolean }) {
  const navigate = useNavigate(); const [privacy] = usePrivacy(); const status = a.visit?.outcome ?? a.status; const note = a.note_id ?? a.visit?.note_id; const to = pageOf(a);
  const going = ['checked_in', 'in_session'].includes(status);
  const step = status === 'completed' && !note ? 'Write note' : going ? 'Continue' : past ? 'Record visit' : 'Open visit';
  return (
    <section className="hm-lead" aria-label={going ? 'Going on now' : past ? 'No result yet' : 'Next'}>
      <p className="hm-lead-word">{going ? 'Going on now' : past ? 'No result yet' : 'Next'}</p>
      <p className="hm-lead-time">{a.all_day ? 'All day' : formatClock(a.start)}</p>
      <div className="hm-lead-who l-flex l-mid l-g12">
        {a.member && <Face name={a.member.name} size="head" />}
        <span className="hm-visit-who"><b>{a.member ? (privacy ? initialsOf(a.member.name) : a.member.name) : a.title ?? 'Appointment'}</b><small>{[a.member ? (privacy && a.title ? hideName(a.title, a.member.name) : a.title) : null, a.all_day ? null : `${minutes(a)} min`].filter(Boolean).join(' · ')}</small></span>
      </div>
      <Button type="primary" size="large" block onClick={() => navigate(to)}>{step}</Button>
    </section>
  );
}

/** A person's first days: no members, no visits, nothing waiting. The page says where work will show and offers the three things worth doing first (Shopify's setup guide). */
function FirstDays({ title = 'Getting started', hours, band }: { title?: string; /** Only who has a calendar sets working hours. */ hours: boolean; /** On the first day the steps are the band's own card, where a day's next visit stands later. */ band?: boolean }) {
  const row = (to: string, mark: 'clock' | 'signature' | 'bell', name: string, why: string) => <li><Link to={to}><span className="hm-first-mark"><Icon name={mark} size={20} /></span><span className="hm-first-words"><b>{name}</b><span>{why}</span></span><Icon name="right" size={16} /></Link></li>;
  return (
    <section className={band ? 'hm-lead hm-first-part' : 'hm-first-part is-card'} aria-label={title}>
      <h2 className={band ? 'hm-lead-word' : undefined}>{title}</h2>
      <ul className="hm-first l-list">
        {hours && row('/calendar/availability', 'clock', 'Set your working hours', 'So that visits are booked when you work.')}
        {row('/settings/signature', 'signature', 'Add your signature', 'You sign notes with it.')}
        {row('/settings/notifications', 'bell', 'Choose your notifications', 'What reaches you by email or text.')}
      </ul>
    </section>
  );
}

/** Home of every role: the day, then one list of what waits. `below` holds what only some roles read, such as the supervisor's figures. */
export function WorkHome({ below, side }: { below?: ReactNode; /** What a role reads beside its list, such as the biller's four figures of the money. */ side?: ReactNode }) {
  const wide = Grid.useBreakpoint().lg; const { meta, can } = useMeta(); const schedule = can('calendar_event.view'); const day = useMyDay(schedule); const work = useMyWork(); const late = useLate(); const unread = useUnread();
  const steps = useSetupSteps(seesSetup(can)); const plan = useOpenPlan(seesSetup(can));
  // While the onboarding plan is open it holds these steps, and is the one list with the one figure.
  const setup = plan === null && steps.data && steps.data.done < steps.data.total ? steps.data : null;
  const at = day.dataUpdatedAt || zoned().valueOf(); const hour = zoned().hour();
  // Who works with members sees visits; everybody else sees their whole day, meetings too.
  const care = ['care_manager', 'clinician', 'trainee', 'intake_coordinator', 'nurse', 'prescriber'].includes(meta.role.based_on ?? meta.role.key); const word = care ? 'visit' : 'appointment';
  const visits = (day.data?.appointments ?? []).filter((a) => !care || a.kind !== 'event' || a.member); const open = visits.filter((a) => !OVER.includes(a.visit?.outcome ?? a.status));
  // The next visit: the one going on, else the first that has not ended.
  const next = open.find((a) => ['checked_in', 'in_session'].includes(a.status)) ?? open.filter((a) => !a.all_day && Date.parse(a.end) > at).sort((a, b) => a.start.localeCompare(b.start))[0] ?? null;
  // A visit whose time has passed and that has no result comes before the next one: it is what is still open.
  const past = (a: Visit) => Boolean(a.member) && !a.all_day && Date.parse(a.end) <= at && !OVER.includes(a.visit?.outcome ?? a.status) && !['checked_in', 'in_session'].includes(a.status);
  const unrecorded = visits.filter(past); const lead = open.find((a) => ['checked_in', 'in_session'].includes(a.status)) ?? unrecorded[0] ?? next;
  const quiet = useNothingWaiting(); const booked = Boolean(work.data?.week.some((e) => zoned(String(e.start_at)).format('YYYY-MM-DD') > work.data!.today));
  // With nothing today the greeting names the next one in the days ahead, by the name the member goes by, or as initials when the person chose that.
  const [privacy] = usePrivacy();
  const ahead = !visits.length && work.data ? work.data.week.filter((e) => zoned(String(e.start_at)).format('YYYY-MM-DD') > work.data!.today && !OVER.includes(String(e.status)) && (!care || e.kind !== 'event' || e.member_id)).sort((x, y) => String(x.start_at).localeCompare(String(y.start_at)))[0] : undefined;
  const aheadName = ahead && ahead.member_id ? [ahead.first_name, ahead.last_name].filter(Boolean).join(' ') : '';
  const nextSaid = ahead ? ` Next: ${zoned(String(ahead.start_at)).diff(zoned().startOf('day'), 'day') < 7 ? zoned(String(ahead.start_at)).format('dddd') : formatDate(String(ahead.start_at))} ${formatClock(String(ahead.start_at))}${aheadName ? `, ${privacy ? initialsOf(aheadName) : aheadName}` : ''}.` : '';
  const w = work.data; const first = Boolean(care && w && day.data && w.caseload === 0 && !visits.length && late === 0);
  // Without the visit's own card the figures stand right beside the sentence, which then says only what they do not.
  const figures = Boolean(setup || !lead);
  const said = !day.data && schedule ? null : [
    quiet && !booked && !visits.length ? (setup ? 'Here is what is left to set up.' : 'Nothing is waiting for you and nothing is booked.') : null,
    quiet && !booked && !visits.length ? null : !schedule ? null : !visits.length ? `No ${word}s today.${nextSaid}` : open.length === 0 ? `${count(visits.length, word)} today, all done.`
      : unrecorded.length ? `${count(unrecorded.length, word)} ${unrecorded.length === 1 ? 'has' : 'have'} no result yet.` : figures && next && !next.all_day ? `Your next ${word} is at ${formatClock(next.start)}.` : `${count(visits.length, word)} today${next && !next.all_day ? `, the next at ${formatClock(next.start)}` : ''}.`,
  ].filter(Boolean).join(' ');
  // Whoever leads the agency reads first what needs their eye there, not that their own list is empty.
  const agencyLate = useAgencyLate(); const saidAgency = agencyLate ? `${count(agencyLate, 'task')} ${agencyLate === 1 ? 'is' : 'are'} late across the agency.` : null;
  const lateTasks = useLateTasks();
  const saidLate = late === null || (!day.data && schedule) ? null : unread.failed ? 'Some of your work could not be loaded.' : quiet ? (booked || visits.length ? 'Nothing is waiting for you.' : null) : late === 0 ? 'Nothing is late.' : late === 1 ? '1 thing is late.' : `${late} things are late${lateTasks > 0 && lateTasks < late ? `, ${lateTasks} of them tasks` : ''}.`;
  // With nothing on the page the steps worth doing once are the band's card, except under the director's figures, which come first.
  const idle = !first && quiet && !visits.length && !booked && !setup; const idleBand = idle && agencyLate === null;
  // A day without visits is said once, in the greeting.
  const today = schedule && (day.isPending || Boolean(day.error) || visits.length > 0) && (
    <Panel title={care ? 'Today’s visits' : isCompany(meta) ? 'Today’s meetings' : 'Today’s calendar'} count={visits.length || undefined} flush extra={care ? <Link to="/calendar/day-sheet">Day sheet</Link> : <Link to="/calendar">Calendar</Link>}>
            {day.isPending ? <div className="mw-pad"><Skeleton active title={false} paragraph={{ rows: 3 }} /></div> : day.error ? <Nothing title="The schedule could not be loaded" action={<Button onClick={() => void day.refetch()}>Try again</Button>} />
              : visits.length ? <ol className="l-list">{visits.map((a) => <VisitRow key={a.id} a={a} next={false} lead={!setup && a.id === lead?.id} past={past(a)} />)}</ol>
                : <p className="dy-none mw-pad">No {word}s today</p>}
          </Panel>
        );
  // While the agency is being set up, its steps and the day stand beside the long waiting list on a computer; without such a list, and on a phone, they come first.
  const lines = useWaitingLines(); const beside = Boolean(wide && setup && !quiet);
  // Two cards side by side end at one height: a short list has few steps beside it and the day under it, a long one has both beside it.
  const short = lines < 5; const setupCard = setup && <HomeSteps answer={setup} most={beside ? Math.min(today ? 4 : 5, Math.max(2, short && today ? lines + 2 + visits.length : lines)) : undefined} />;

  return (
    <Page open className="hm-page">
      <MyDanger />
      <header className={`hm-hero${(lead && !setup) || first || idleBand ? ' has-lead' : visits.length ? '' : ' is-calm'}`}>
        <div className="hm-hero-words">
          <time dateTime={agencyToday()}>{dayjs(agencyToday()).format('dddd, MMMM D')}</time>
          <h1>{hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening'}, {meta.user.name.split(' ')[0]}</h1>
          <p className={lead && !setup && !unrecorded.length && !saidAgency && !unread.failed && late !== null ? 'is-told' : undefined}>{first ? 'Your visits and your work will show here as members are assigned to you.' : said === null ? '\u00a0' : <>{said}{figures && said && late && !unread.failed ? null : <>{said && saidLate ? ' ' : ''}{late && !unread.failed && !quiet ? <b>{saidLate}</b> : saidAgency && quiet ? null : saidLate}</>}{saidAgency && <> <b>{saidAgency}</b></>}</>}</p>
        </div>
        {(visits.length > 0 || Boolean(late) || Boolean(w && w.caseload > 0)) && (
          <ul className="hm-chips l-list l-flex l-g8">
            {schedule && visits.length > 0 && <li><Link to={care ? '/calendar/day-sheet' : '/calendar'}><b>{visits.length}</b> {visits.length === 1 ? word : `${word}s`} today</Link></li>}
            {Boolean(late) && !unread.failed && <li className="is-late"><a href="#waiting-late"><b>{late}</b> late</a></li>}
            {w && w.caseload > 0 && <li><Link to="/o/member?view=mine"><b>{w.caseload}</b> {w.caseload === 1 ? 'member' : 'members'}</Link></li>}
          </ul>
        )}
        {lead && !setup && <LeadVisit a={lead} past={past(lead)} />}
        {(first || idleBand) && <FirstDays title={first ? undefined : 'Worth setting up'} hours={schedule} band />}
      </header>
      <Columns side={(
        <>
          {beside && setupCard}{beside && !short && today}
          {/* What lies ahead and whom it is for stand in one card: the days as a strip, then the person's own members as two facts. Somebody who leads no case has no such facts: the cases they back up stand in the workload. */}
          {((schedule && booked) || (w && w.caseload > 0)) && (
            <Panel title={schedule && booked ? 'Coming days' : 'Your members'} extra={schedule && booked ? <Link to="/calendar">Calendar</Link> : undefined}>
              {schedule && booked && <MyWeek />}
              {w && w.caseload > 0 && (
                <ul className={`hm-mine l-list${schedule && booked ? ' is-after' : ''}`}>
                  <li><span className="hm-mine-mark"><Icon name="members" size={20} /></span><Link className="hm-plain" to="/o/member?view=mine"><b>{w.caseload}</b> {w.caseload === 1 ? 'case you lead' : 'cases you lead'}</Link>{w.backup > 0 && <small>{w.backup} as backup</small>}</li>
                  {w.encounters && <li><span className="hm-mine-mark"><Icon name="inbox" size={20} /></span><span><b>{w.encounters.average}</b> contacts per member this month</span><small>of 3</small><span className="hm-mine-bar" aria-hidden="true"><i className={`is-${Math.max(0, Math.min(10, Math.round((Number(w.encounters.average) / 3) * 10)))}`} /></span></li>}
                </ul>
              )}
            </Panel>
          )}
          {side}
        </>
      )}>
        <AgencyTotals />
        {!beside && setupCard}{!beside && today}
        {!first && <MyWork room={beside && !short ? 8 : undefined} />}
        {beside && short && today}
        {/* A page with nothing on it still offers what is worth setting up once. */}
        {idle && !idleBand && <FirstDays title="Worth setting up" hours={schedule} />}
      </Columns>
      {below}
    </Page>
  );
}
