// Home for people who work with members: what to do now. Precedents: Shopify's Home (status first, then what needs attention, nothing else on the background),
// athenaOne's Today's appointments (a visit opens at its next step) and Linear's My issues (one list). The greeting says the day in one sentence; the next visit
// carries the page's one solid button; everything that waits is one list in the order of time. Nothing is shown twice, and nothing the role may not see is asked for.
import { MyDanger } from '../modules/crisis/CrisisMark';
import { Button, Dropdown, Skeleton, Switch } from 'antd';
import dayjs from 'dayjs';
import { Link, useNavigate } from 'react-router';
import { agencyToday, formatClock, zoned } from '../lib/format';
import type { ReactNode } from 'react';
import { isCompany, useMeta } from '../lib/meta';
import { hideName, initialsOf, usePrivacy } from '../lib/privacy';
import { count } from '../modules/eligibility/shared';
import { useMyDay, type Day } from '../modules/tasks/MyDay';
import { Face } from '../ui/Face';
import { Icon } from '../ui/Icon';
import { Columns, Nothing, Page, Panel, Status } from '../ui/Page';
import { AgencyTotals } from './AgencyTotals';
import { MyWeek, MyWork, useLate, useMyWork, useNothingWaiting, useUnread } from './MyWork';
import { HomeSteps, useSetupSteps } from '../modules/setup/home/HomeSteps';
import { seesSetup } from '../shell/nav';
import '../styles/home.css';

type Visit = Day['appointments'][number];
const OVER = ['completed', 'no_show', 'cancelled', 'cancelled_by_member', 'cancelled_by_agency', 'rescheduled'];
/** Where a visit opens: its own page, at the step it has reached. One of a restricted case that is not opened goes through the calendar, which asks for the reason. */
const pageOf = (a: Visit) => (a.restricted ? `/calendar?date=${zoned(a.start).format('YYYY-MM-DD')}&event=${a.event_id}` : `/appointments/${a.event_id}`);
const minutes = (a: Visit) => Math.round((Date.parse(a.end) - Date.parse(a.start)) / 60_000);

function VisitRow({ a, next, past }: { a: Visit; next: boolean; past: boolean }) {
  const navigate = useNavigate(); const [privacy] = usePrivacy(); const status = a.visit?.outcome ?? a.status; const note = a.note_id ?? a.visit?.note_id; const to = pageOf(a);
  const going = ['checked_in', 'in_session'].includes(status); const over = OVER.includes(status);
  // One step per row, and only where there is one to take: the row itself opens the visit.
  const step = status === 'completed' && !note ? 'Write note' : going ? 'Continue' : past ? 'Record visit' : next ? 'Open visit' : null;
  return (
    <li className={`hm-visit${next ? ' is-next' : ''}${over ? ' is-over' : ''}`}>
      <time dateTime={a.start}>{a.all_day ? 'All day' : formatClock(a.start)}</time>
      {a.member ? <Face name={a.member.name} /> : <span className="hm-visit-none"><Icon name="calendar" size={16} /></span>}
      <span className="hm-visit-who"><Link to={to}>{a.member ? (privacy ? initialsOf(a.member.name) : a.member.name) : a.title ?? 'Appointment'}</Link><small>{[a.member ? (privacy && a.title ? hideName(a.title, a.member.name) : a.title) : null, a.all_day ? null : `${minutes(a)} min`].filter(Boolean).join(' · ')}</small></span>
      <span className="hm-visit-end">
        {status === 'checked_in' && <Status tone="info">Checked in</Status>}{status === 'in_session' && <Status tone="info">In progress</Status>}{status === 'completed' && <Status tone="good">Done</Status>}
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
      <ul className="hm-first">
        <li><Link to="/calendar/availability"><b>Set your working hours</b><span>So that visits are booked when you work.</span></Link></li>
        <li><Link to="/settings/signature"><b>Add your signature</b><span>You sign notes with it.</span></Link></li>
        <li><Link to="/settings/notifications"><b>Choose your notifications</b><span>What reaches you by email or text.</span></Link></li>
      </ul>
    </Panel>
  );
}

/** Home of every role: the day, then one list of what waits. `below` holds what only some roles read, such as the supervisor's figures. */
export function WorkHome({ below, beside }: { below?: ReactNode; beside?: ReactNode }) {
  const { meta, can } = useMeta(); const schedule = can('calendar_event.view'); const day = useMyDay(schedule); const work = useMyWork(); const late = useLate(); const unread = useUnread(); const [privacy, setPrivacy] = usePrivacy();
  const steps = useSetupSteps(seesSetup(can)); const setup = steps.data && steps.data.done < steps.data.total ? steps.data : null;
  const at = day.dataUpdatedAt || zoned().valueOf(); const hour = zoned().hour();
  // Who works with members sees visits; everybody else sees their whole day, meetings too.
  const care = ['care_manager', 'clinician', 'trainee', 'intake_coordinator', 'nurse', 'prescriber'].includes(meta.role.based_on ?? meta.role.key); const word = care ? 'visit' : 'appointment';
  const visits = (day.data?.appointments ?? []).filter((a) => !care || a.kind !== 'event' || a.member); const open = visits.filter((a) => !OVER.includes(a.visit?.outcome ?? a.status));
  // The next visit: the one going on, else the first that has not ended.
  const next = open.find((a) => ['checked_in', 'in_session'].includes(a.status)) ?? open.filter((a) => !a.all_day && Date.parse(a.end) > at).sort((a, b) => a.start.localeCompare(b.start))[0] ?? null;
  // A visit whose time has passed and that has no result comes before the next one: it is what is still open.
  const past = (a: Visit) => Boolean(a.member) && !a.all_day && Date.parse(a.end) <= at && !OVER.includes(a.visit?.outcome ?? a.status) && !['checked_in', 'in_session'].includes(a.status);
  const unrecorded = visits.filter(past); const lead = open.find((a) => ['checked_in', 'in_session'].includes(a.status)) ?? unrecorded[0] ?? next;
  // What is going on is not "the next": the next is the first that has not started.
  const going = open.filter((a) => a.status === 'in_session').length; const later = open.filter((a) => a.status !== 'in_session' && !a.all_day && Date.parse(a.end) > at).sort((a, b) => a.start.localeCompare(b.start))[0];
  // Who looks after other people's work reads today and the days ahead even when both are empty.
  const overseer = ['supervisor', 'executive_director'].includes(meta.role.based_on ?? meta.role.key); const director = (meta.role.based_on ?? meta.role.key) === 'executive_director';
  const admin = (meta.role.based_on ?? meta.role.key) === 'agency_admin'; // their own work stands first, the agency's totals beside it
  const quiet = useNothingWaiting(); const booked = Boolean(work.data?.week.length);
  // Nothing today and nothing ahead is one line with one way to the calendar, never two parts.
  const empty = Boolean(schedule && day.data && !day.error && work.data && !visits.length && !booked);
  const w = work.data; const first = Boolean(care && w && day.data && w.caseload === 0 && !visits.length && late?.total === 0);
  const said = !day.data && schedule ? null : [
    quiet && !booked && !visits.length && !director ? 'Nothing is waiting for you and nothing is booked.' : null,
    quiet && !booked && !visits.length && !director ? null : !schedule || (empty && (care || overseer)) ? null : !visits.length ? `No ${word}s today.` : open.length === 0 ? `${count(visits.length, word)} today, all done.`
      : unrecorded.length ? `${count(unrecorded.length, word)} ${unrecorded.length === 1 ? 'has' : 'have'} no result yet.` : `${count(visits.length, word)} today${going ? `, ${going} going on` : ''}${later ? `, the next at ${formatClock(later.start)}` : ''}.`,
  ].filter(Boolean).join(' ');
  const saidLate = !day.data && schedule ? null : unread.failed ? 'Some of your work could not be loaded.' : quiet ? (!director && (booked || visits.length) ? 'Nothing is waiting for you.' : null)
    : late === null ? null : late.total === 0 && director ? null : late.words;
  // Nothing today and nothing ahead: one quiet line with the way to the calendar. The director reads it in the greeting.
  const nothingBooked = <Link className="hm-empty" to={care ? '/calendar/day-sheet' : '/calendar'}>No {word}s today or in the coming days<Icon name="right" size={12} /></Link>;
  return (
    <Page open className="hm-page">
      <header className="hm-hello">
        <h1>{hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening'}, {meta.user.name.split(' ')[0]}</h1>
        <p>{first ? 'Your visits and your work will show here as members are assigned to you.' : said === null ? '\u00a0' : <>{said}{director && empty ? nothingBooked : null}{(said || (director && empty)) && saidLate ? ' ' : ''}{late?.total && !unread.failed && !quiet ? <Link to="/?waiting=late" className="hm-late"><span className="hm-wide">{saidLate}</span><span className="hm-narrow">{late.short}</span></Link> : saidLate}</>}</p>
        <time dateTime={agencyToday()}>{dayjs(agencyToday()).format('dddd, MMMM D')}</time>
        <label className="hm-switch" title="For a screen that others can see"><Switch size="small" checked={privacy} onChange={setPrivacy} /><span>Names as initials</span></label>
        <Dropdown trigger={['click']} menu={{ selectable: true, multiple: true, selectedKeys: privacy ? ['initials'] : [], onClick: () => setPrivacy(!privacy), items: [{ key: 'initials', label: 'Names as initials', icon: privacy ? <Icon name="check" /> : null }] }}>
          <Button type="text" shape="circle" className="hm-menu" icon={<Icon name="more" size={20} />} aria-label="More" />
        </Dropdown>
      </header>
      <MyDanger />
      <Columns side={(
        <>
          {admin && <AgencyTotals part="attention" />}
          <AgencyTotals part="agency" />
          {schedule && booked && <Panel title="Coming days" extra={<Link to="/calendar">Calendar</Link>}><MyWeek /></Panel>}
          {w && (w.caseload > 0 || (w.backup > 0 && !overseer)) && (
            <Panel title="Your members">
              <dl className="hm-facts">
                {w.caseload > 0 && <div><dt>Cases you lead</dt><dd><Link to="/o/episode" state={{ list: { name: 'Cases you lead', ids: w.led_ids } }}>{w.caseload}</Link></dd></div>}
                {w.backup > 0 && !overseer && <div><dt>As backup</dt><dd><Link to="/o/episode" state={{ list: { name: 'Cases you back up', ids: w.backup_ids } }}>{w.backup}</Link></dd></div>}
                {w.encounters && <div><dt>Contacts per member this month<small>The state expects 3 on average</small></dt><dd>{w.encounters.average}</dd></div>}
              </dl>
            </Panel>
          )}
          {beside}
        </>
      )}>
        {!admin && <AgencyTotals part="attention" />}
        {setup && <HomeSteps answer={setup} />}
        {empty && director && !first ? null : empty && !first && (care || overseer) ? (
          <p className="hm-quiet-day">{nothingBooked}</p>
        ) : schedule && (care || overseer || day.isPending || Boolean(day.error) || visits.length > 0) && (
          <Panel title={care ? 'Today’s visits' : isCompany(meta) ? 'Today’s meetings' : 'Today’s calendar'} count={visits.length || undefined} flush extra={care ? <Link to="/calendar/day-sheet">Day sheet</Link> : <Link to="/calendar">Open calendar</Link>}>
            {day.isPending ? <div className="mw-pad"><Skeleton active title={false} paragraph={{ rows: 3 }} /></div> : day.error ? <Nothing title="The schedule could not be loaded" action={<Button onClick={() => void day.refetch()}>Try again</Button>} />
              : visits.length ? <ol className="hm-visits">{visits.map((a) => <VisitRow key={a.id} a={a} next={!setup && a.id === lead?.id} past={past(a)} />)}</ol>
                : <p className="dy-none mw-pad">No {word}s today</p>}
          </Panel>
        )}
        {first ? <FirstDays /> : <MyWork />}
      </Columns>
      {below}
    </Page>
  );
}
