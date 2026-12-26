// Home for people who work with members: what to do now. Precedents: Shopify's Home (status first, then what needs attention, nothing else on the background),
// athenaOne's Today's appointments (a visit opens at its next step) and Linear's My issues (one list). The greeting says the day in one sentence; the next visit
// carries the page's one solid button; everything that waits is one list in the order of time. Nothing is shown twice, and nothing the role may not see is asked for.
import { MyDanger } from '../modules/crisis/CrisisMark';
import { Button, Skeleton } from 'antd';
import dayjs from 'dayjs';
import { Link, useNavigate } from 'react-router';
import { agencyToday, formatClock, formatDate, zoned } from '../lib/format';
import type { ReactNode } from 'react';
import { isCompany, useMeta } from '../lib/meta';
import { hideName, initialsOf, usePrivacy } from '../lib/privacy';
import { count } from '../modules/eligibility/shared';
import { useMyDay, type Day } from '../modules/tasks/MyDay';
import { Face } from '../ui/Face';
import { Columns, Nothing, Page, Panel, Status } from '../ui/Page';
import { AgencyTotals, useAgencyLate } from './AgencyTotals';
import { MyWeek, MyWork, useLate, useLateTasks, useMyWork, useNothingWaiting, useUnread } from './MyWork';
import { useOpenPlan } from '../modules/onboarding/HomeCard';
import { HomeSteps, useSetupSteps } from '../modules/setup/home/HomeSteps';
import { seesSetup } from '../shell/nav';
import '../styles/home.css';

type Visit = Day['appointments'][number];
const OVER = ['completed', 'no_show', 'cancelled', 'cancelled_by_member', 'cancelled_by_agency', 'rescheduled'];
/** Where a visit opens: in the calendar on its day, which also asks for the reason when the case is restricted. */
const pageOf = (a: Visit) => `/calendar?date=${zoned(a.start).format('YYYY-MM-DD')}&event=${a.event_id}`;
const minutes = (a: Visit) => Math.round((Date.parse(a.end) - Date.parse(a.start)) / 60_000);

function VisitRow({ a, next, past }: { a: Visit; next: boolean; past: boolean }) {
  const navigate = useNavigate(); const [privacy] = usePrivacy(); const status = a.visit?.outcome ?? a.status; const note = a.note_id ?? a.visit?.note_id; const to = pageOf(a);
  const going = ['checked_in', 'in_session'].includes(status); const over = OVER.includes(status);
  // One step per row, and only where there is one to take: the row itself opens the visit.
  const step = status === 'completed' && !note ? 'Write note' : going ? 'Continue' : past ? 'Record visit' : next ? 'Open visit' : null;
  return (
    <li className={`hm-visit${next ? ' is-next' : ''}${over ? ' is-over' : ''}`}>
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

/** A person's first days: no members, no visits, nothing waiting. The page says where work will show and offers the three things worth doing first (Shopify's setup guide). */
function FirstDays() {
  return (
    <Panel title="Getting started">
      <ul className="hm-first l-list l-grid l-g4">
        <li><Link to="/calendar/availability"><b>Set your working hours</b><span>So that visits are booked when you work.</span></Link></li>
        <li><Link to="/settings/signature"><b>Add your signature</b><span>You sign notes with it.</span></Link></li>
        <li><Link to="/settings/notifications"><b>Choose your notifications</b><span>What reaches you by email or text.</span></Link></li>
      </ul>
    </Panel>
  );
}

/** Home of every role: the day, then one list of what waits. `below` holds what only some roles read, such as the supervisor's figures. */
export function WorkHome({ below }: { below?: ReactNode }) {
  const { meta, can } = useMeta(); const schedule = can('calendar_event.view'); const day = useMyDay(schedule); const work = useMyWork(); const late = useLate(); const unread = useUnread();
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
  const said = !day.data && schedule ? null : [
    quiet && !booked && !visits.length ? 'Nothing is waiting for you and nothing is booked.' : null,
    quiet && !booked && !visits.length ? null : !schedule ? null : !visits.length ? `No ${word}s today.${nextSaid}` : open.length === 0 ? `${count(visits.length, word)} today, all done.`
      : unrecorded.length ? `${count(unrecorded.length, word)} ${unrecorded.length === 1 ? 'has' : 'have'} no result yet.` : `${count(visits.length, word)} today${next && !next.all_day ? `, the next at ${formatClock(next.start)}` : ''}.`,
  ].filter(Boolean).join(' ');
  // Whoever leads the agency reads first what needs their eye there, not that their own list is empty.
  const agencyLate = useAgencyLate(); const saidAgency = agencyLate ? `${count(agencyLate, 'task')} ${agencyLate === 1 ? 'is' : 'are'} late across the agency.` : null;
  const lateTasks = useLateTasks();
  const saidLate = late === null || (!day.data && schedule) ? null : unread.failed ? 'Some of your work could not be loaded.' : quiet ? (booked || visits.length ? 'Nothing is waiting for you.' : null) : late === 0 ? 'Nothing is late.' : late === 1 ? '1 thing is late.' : `${late} things are late${lateTasks > 0 && lateTasks < late ? `, ${lateTasks} of them tasks` : ''}.`;
  return (
    <Page open className="hm-page">
      <header className="hm-hello">
        <h1>{hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening'}, {meta.user.name.split(' ')[0]}</h1>
        <p>{first ? 'Your visits and your work will show here as members are assigned to you.' : said === null ? '\u00a0' : <>{said}{said && saidLate ? ' ' : ''}{late && !unread.failed && !quiet ? <b>{saidLate}</b> : saidAgency && quiet ? null : saidLate}{saidAgency && <> <b>{saidAgency}</b></>}</>}</p>
        <time dateTime={agencyToday()}>{dayjs(agencyToday()).format('dddd, MMMM D')}</time>
      </header>
      <MyDanger />
      <Columns side={(
        <>
          {schedule && booked && <Panel title="Coming days" extra={<Link to="/calendar">Calendar</Link>}><MyWeek /></Panel>}
          {/* Somebody who leads no case has no panel for the cases they back up: that figure stands in the workload. */}
          {w && w.caseload > 0 && (
            <Panel title="Your members">
              <dl className="hm-facts">
                {w.caseload > 0 && <div><dt>Cases you lead</dt><dd><Link className="hm-plain" to="/o/member?view=mine">{w.caseload}</Link></dd></div>}
                {w.backup > 0 && <div><dt>As backup</dt><dd>{w.backup}</dd></div>}
                {w.encounters && <div><dt>Contacts per member this month</dt><dd>{w.encounters.average} of 3</dd></div>}
              </dl>
            </Panel>
          )}
        </>
      )}>
        <AgencyTotals />
        {setup && <HomeSteps answer={setup} />}
        {/* A day without visits is said once, in the greeting. */}
        {schedule && (day.isPending || Boolean(day.error) || visits.length > 0) && (
          <Panel title={care ? 'Today’s visits' : isCompany(meta) ? 'Today’s meetings' : 'Today’s calendar'} count={visits.length || undefined} flush extra={care ? <Link to="/calendar/day-sheet">Day sheet</Link> : <Link to="/calendar">Open calendar</Link>}>
            {day.isPending ? <div className="mw-pad"><Skeleton active title={false} paragraph={{ rows: 3 }} /></div> : day.error ? <Nothing title="The schedule could not be loaded" action={<Button onClick={() => void day.refetch()}>Try again</Button>} />
              : visits.length ? <ol className="l-list">{visits.map((a) => <VisitRow key={a.id} a={a} next={!setup && a.id === lead?.id} past={past(a)} />)}</ol>
                : <p className="dy-none mw-pad">No {word}s today</p>}
          </Panel>
        )}
        {first ? <FirstDays /> : <MyWork />}
      </Columns>
      {below}
    </Page>
  );
}
