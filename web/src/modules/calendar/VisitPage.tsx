// One page for a visit, from preparing it to the next one. Precedent: athenaOne's encounter, which opens from Today's appointments at the stage it has reached
// (Check-in, Intake, Exam, Sign-off, Checkout), and Stripe's detail page (what it is, where it stands, one action). The page says the step that comes now and
// carries its one button; what the app already knows (the member, the type, the time, the coverage, what would hold the charge) is shown, never asked.
// The steps are the appointment's own status, its note and its charge: nothing is kept here.
import { dueWords } from '../../lib/format';
import { useDrafts, VisitPrepared } from '../ai/Drafts';
import { useQueryClient } from '@tanstack/react-query';
import { OpenHere } from '../security/RestrictedRecords';
import { App, Button, Skeleton } from 'antd';
import { api } from '../../lib/api';
import { useUndo } from '../../lib/undo';
import { TaskCreate } from '../tasks/TaskCreate';
import { Fragment, useEffect, useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { formatClock, formatDate, formatPhone, zoned } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { useRecord, useRecords } from '../../lib/records';
import { useSendForReview } from '../../platform/SendForReview';
import { useSensitiveTags } from '../../platform/SensitiveTags';
import { Stopped } from '../../platform/Stopped';
import { extrasFor } from '../registry';
import { phoneNotes } from '../../lib/phone-note';
import { later } from '../../lib/ahead';
import { useSize } from '../../ui/size';
import { Face } from '../../ui/Face';
import { Icon, type IconName } from '../../ui/Icon';
import { Lead, Columns, Facts, Head, MoreActions, Page, Panel, Stages, type Tone } from '../../ui/Page';
import { ageWords, yearsOld } from '../members/Head';
import { useChart } from '../clinical/api';
import { agencyToday } from '../../lib/format';
import { useCase } from '../members/case';
import { cal, errorText, useEvent } from './api';
import { StatusTag } from './shared';
import '../../styles/visit.css';

// The note is large, so it arrives after the page. It is the same part the note's own page shows: one note, not two.
const NotePart = later(() => import('../clinical/notes/NotePart'), 'NotePart');

const OVER = ['no_show', 'cancelled_by_member', 'cancelled_by_agency', 'rescheduled'];
const STATE: Record<string, [Tone, string]> = { requested: ['warn', 'Requested'], scheduled: ['none', 'Scheduled'], confirmed: ['none', 'Confirmed'], checked_in: ['info', 'Checked in'], in_session: ['info', 'In progress'], completed: ['good', 'Completed'], no_show: ['warn', 'No-show'], cancelled_by_member: ['none', 'Canceled by member'], cancelled_by_agency: ['none', 'Canceled'], rescheduled: ['none', 'Rescheduled'] };
type Step = 'prepare' | 'check_in' | 'visit' | 'note' | 'charge' | 'next';
const NAME: Record<Step, string> = { prepare: 'Prepare', check_in: 'Check in', visit: 'Visit', note: 'Note', charge: 'Charge', next: 'Next visit' };

/** How long a visit has been going on, told again every half minute. */
function Running({ since }: { since: string }) {
  const [, tick] = useState(0); useEffect(() => { const t = window.setInterval(() => tick((n) => n + 1), 30_000); return () => window.clearInterval(t); }, []);
  const minutes = Math.max(0, zoned().diff(zoned(since), 'minute'));
  return <span className="vp-time">{minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`}</span>;
}

/** On a phone one fact stands to a line, what can be done with it beside it (Google Calendar's entry, Jobber's job). */
const Line = ({ icon, sub, action, children }: { icon: IconName; sub?: ReactNode; action?: ReactNode; children: ReactNode }) => (
  <li><Icon name={icon} size={20} /><div><span>{children}</span>{sub && <small>{sub}</small>}</div>{action}</li>
);

/** One line of what to know: a word in front, the fact, and where it leads. */
const Know = ({ label, tone, children }: { label: string; tone?: 'warn' | 'bad'; children: ReactNode }) => <li className={tone ? `is-${tone}` : undefined}><span>{label}</span><div>{children}</div></li>;

export function VisitPage() {
  const { id = '' } = useParams(); const { can, option, personName, meta, object } = useMeta(); const navigate = useNavigate(); const client = useQueryClient(); const { message, modal } = App.useApp();
  const phone = useSize() === 'phone'; const [unfolded, setUnfolded] = useState(false); const undo = useUndo(); const [adding, setAdding] = useState(false);
  // The person at the side can be put away, and stays so on this computer.
  const [alone, setAlone] = useState(() => localStorage.getItem('vs-person') === 'closed'); const person = (open: boolean) => { localStorage.setItem('vs-person', open ? 'open' : 'closed'); setAlone(!open); }; const q = useEvent(id); const event = q.data?.event; const care = q.data?.care; const [busy, setBusy] = useState(false);
  const memberId = event?.member_id ?? undefined; const member = useRecord('member', memberId && can('member.view') ? memberId : undefined).data;
  const allergies = useChart(memberId && can('allergy.view') ? memberId : undefined).data?.allergies;
  const d = useCase(memberId ?? '').data; const note = useRecord('note', event?.note_id && can('note.view') ? event.note_id : undefined).data;
  // What a care manager opens a visit for: the plan's goals and what was agreed at the last contact. Both are read from their records.
  const plans = useRecords('care_plan', { filters: [{ field: 'member_id', op: 'eq', value: memberId ?? '' }, { field: 'status', op: 'eq', value: 'active' }], pageSize: 1 }, Boolean(memberId) && can('care_plan.view')); const plan = plans.data?.records[0];
  const goals = useRecords('care_plan_goal', { filters: [{ field: 'care_plan_id', op: 'eq', value: plan?.id ?? '' }, { field: 'status', op: 'in', value: ['not_started', 'in_progress', 'on_hold', 'partly_met', 'not_met'] }], sort: [{ field: 'position', dir: 'asc' }], pageSize: 8 }, Boolean(plan)).data?.records ?? [];
  const before = useRecords('note', { filters: [{ field: 'member_id', op: 'eq', value: memberId ?? '' }, { field: 'status', op: 'in', value: ['signed', 'cosigned', 'pending_cosign'] }], sort: [{ field: 'service_date', dir: 'desc' }], pageSize: 1 }, Boolean(memberId) && can('note.view')).data?.records[0];
  const prepared = Boolean(useDrafts({ type: 'calendar_event', id: id ?? '' }).data?.drafts.some((x) => x.kind === 'visit'));
  // What every record offers stands here too, as on the general record page: the agency's own buttons, asking for approval, and the sensitive tags.
  const record = useRecord('calendar_event', event?.id).data; const def = object('calendar_event');
  const sendFor = useSendForReview('calendar_event', record?.id); const sensitive = useSensitiveTags('calendar_event', record ? { id: record.id, memberId: record.member_id, tags: record.sensitive_tags } : null, !def?.addOnly);
  const extras = record && def ? extrasFor('calendar_event').map((fn) => fn(record, def, can)) : [];
  if (q.isLoading) return <Page><Skeleton active paragraph={{ rows: 8 }} /></Page>;
  if (q.error || !event) return <Stopped error={q.error} onRetry={() => void q.refetch()} to={{ path: '/calendar', label: 'Calendar' }} />;
  // An entry of a restricted case that is not opened, or one that is no appointment, is shown by the calendar, which asks for the reason and has every tool.
  const inCalendar = `/calendar?date=${zoned(event.start_at).format('YYYY-MM-DD')}&event=${event.id}`;
  const name = member ? [member.preferred_name || member.first_name, member.last_name].filter(Boolean).join(' ') : event._labels?.member_id ?? null;
  const type = event._labels?.appointment_type_id ?? event.title ?? 'Appointment';
  // Somebody is checked in where they arrive at a desk. A call, a video visit and a visit at home or in the community begin when they begin.
  const remote = Boolean(event.location_type) && event.location_type !== 'site';
  const where = event.location_type === 'phone' ? 'Phone call' : event.location_type === 'telehealth' ? 'Video visit' : event.address || (event.location_type === 'member_home' ? [member?.street, member?.city].filter(Boolean).join(', ') || 'Member’s home' : [event._labels?.site_id, event._labels?.room_id].filter(Boolean).join(', ') || option('event_location_type', event.location_type)?.label || null);
  const today = zoned().format('YYYY-MM-DD'); const on = zoned(event.start_at).format('YYYY-MM-DD');
  const when = `${on === today ? 'Today' : formatDate(event.start_at)}, ${formatClock(event.start_at)} to ${formatClock(event.end_at)}`;
  const signed = Boolean(note && !['draft', 'in_review'].includes(String(note.status ?? 'draft'))); const charge = care?.charge ?? null; const billable = note ? note.billable !== false : true;
  const steps: Step[] = remote ? ['prepare', 'visit', 'note', 'charge', 'next'] : ['prepare', 'check_in', 'visit', 'note', 'charge', 'next'];
  const now: Step = ['requested', 'scheduled', 'confirmed'].includes(event.status) ? 'prepare' : ['checked_in', 'in_session'].includes(event.status) ? 'visit' : !signed ? 'note' : billable && !charge ? 'charge' : 'next';
  const over = OVER.includes(event.status); const mine = event.can_edit;
  const refresh = async () => { await Promise.all([client.invalidateQueries({ queryKey: ['cal'] }), client.invalidateQueries({ queryKey: ['my-day'] }), client.invalidateQueries({ queryKey: ['home'] })]); };
  const set = async (action: string, then?: () => Promise<void> | void) => {
    setBusy(true);
    try { await cal(`/api/calendar/events/${encodeURIComponent(id)}/status`, { json: { action, occurrence: event.occurrence ?? undefined, version: event.version } }); await then?.(); await refresh(); }
    catch (e) { void message.error(errorText(e)); await q.refetch(); } finally { setBusy(false); }
  };
  const write = async () => {
    setBusy(true);
    try { const r = await cal<{ note: { id: string } }>(`/api/calendar/events/${encodeURIComponent(id)}/note`, { json: { occurrence: event.occurrence ?? undefined } }); await refresh(); if (phone) navigate(`/notes/${r.note.id}`); else await q.refetch(); }
    catch (e) { void message.error(errorText(e)); } finally { setBusy(false); }
  };
  // The server makes a visit's note once the visit is completed (its times come from the visit), so ending the visit opens the note in one step.
  const writes = can('note.create') && Boolean(memberId);
  const end = () => set('complete', writes ? write : undefined);
  const noShow = () => modal.confirm({ title: 'Mark as no-show?', content: `${name ?? 'The member'} did not come to this visit. The visit closes, and a follow-up follows the agency’s rules for missed visits.`, okText: 'Mark as no-show', onOk: () => set('no_show') });

  // The one button of the page: the step that comes now.
  const main = over || !mine || event.restricted ? null
    : now === 'prepare' ? (remote ? <Button type="primary" loading={busy} onClick={() => void set('start')}>{event.location_type === 'phone' ? 'Start call' : 'Start visit'}</Button> : <Button type="primary" loading={busy} onClick={() => void set('check_in')}>Check in</Button>)
      : event.status === 'checked_in' ? <Button type="primary" loading={busy} onClick={() => void set('start')}>Start visit</Button>
        : event.status === 'in_session' ? <Button type="primary" loading={busy} onClick={() => void end()}>Finish visit</Button>
          : now === 'note' && can('note.create') && memberId && (phone || !note) ? <Button type="primary" loading={busy} onClick={() => void write()}>{note ? 'Continue note' : 'Write note'}</Button>
            : now === 'next' && memberId ? <Link to={`/calendar?new=1&member=${memberId}`}><Button type="primary">Book next visit</Button></Link> : null;
  const lead: Record<Step, [string, string]> = {
    prepare: ['Before the visit', ''],
    check_in: ['Ready for check-in', ''],
    visit: event.status === 'in_session' ? ['The visit is going on', `Started ${event.started_at ? formatClock(event.started_at) : ''}. Ending it opens the note, with the member, the time, the type and the place filled in.`] : [`${name ?? 'The member'} is here`, `Checked in ${event.checked_in_at ? formatClock(event.checked_in_at) : ''}.`],
    note: note ? ['The note is not signed yet', 'Signing it makes the charge.'] : ['Write the note', 'It opens with the member, the visit’s date, time, type and place filled in.'],
    charge: ['The note is signed', 'The charge is made from the signed note. It is not there yet.'],
    next: ['This visit is finished', charge ? 'The note is signed and the charge is made.' : 'The note is signed.'],
  };
  const born = member?.date_of_birth ? String(member.date_of_birth) : null; const speaks = [member?.spoken_language && member.spoken_language !== 'english' ? option('language', member.spoken_language)?.label : null, member?.interpreter_needed ? 'interpreter needed' : null].filter(Boolean).join(', ');
  // Only what the person who holds the visit does there: their own tasks about this member. What the office does (coverage) stands beside, with its button.
  const tasks = (d?.tasks.rows ?? []).filter((t) => t.subject !== d?.lead?.title && t.assignee_id === meta.user.id).slice(0, 3); const needs = (care?.needs ?? []).filter((n) => !n.done); const service = d?.authorizations.service;
  const label = (list: string, v: string | null | undefined) => (v ? option(list, v)?.label ?? v : '');
  // One list of what this visit is for: the step the case waits for, what the last note left to staff, papers to sign or fill in, the open tasks, and what holds the case.
  type Agreed = { id: string; text: string; kind?: string; done?: boolean; due_date?: string | null };
  const agreed = ((before?.next_steps as Agreed[] | null | undefined) ?? []).filter((x) => x.text && !x.done); const theirs = agreed.filter((x) => x.kind === 'member');
  // Where the AI prepared the visit, its summary holds what was agreed and what to ask, with the note as its source: the page then says neither a second time.
  const todo: Array<{ key: string; what: string; from: string; to?: string; due?: string | null }> = [
    ...(d?.lead ? [{ key: 'lead', what: d.lead.title, from: d.lead.detail ? d.lead.detail.replace(/^Due (\d{4}-\d{2}-\d{2})/, (all, at: string) => (at < d.today ? dueWords(at, d.today).words : all)).replace(/\d{4}-\d{2}-\d{2}/g, (x) => formatDate(x).replace(/, \d{4}$/, '')).replace(/\.$/, '') : 'Next step of the case', to: d.lead.link && !d.lead.link.startsWith('#') ? d.lead.link : undefined, due: null }] : []),
    ...(prepared ? [] : agreed.filter((x) => x.kind !== 'member')).map((x) => ({ key: `a-${x.id}`, what: x.text, from: `From the note of ${formatDate(before!.service_date).replace(/, \d{4}$/, '')}`, to: `/notes/${String(before!.id)}`, due: x.due_date ?? null })),
    ...needs.map((n) => ({ key: `n-${n.key}`, what: n.label, from: 'To sign or fill in', to: n.to ?? undefined })),
    ...tasks.map((t) => ({ key: t.id, what: t.subject, from: 'Task', to: `/tasks?task=${t.id}`, due: t.due_date })),
    ...(d?.holds ?? []).filter((h) => !['Care team', 'Coverage'].includes(h.kind) && !tasks.some((t) => t.subject.replace(/\.$/, '') === h.reason.replace(/\.$/, ''))).map((h) => ({ key: `h-${h.reason}`, what: h.reason.replace(/\.$/, ''), from: h.kind, to: h.link ?? undefined })),
  ];
  const mapTo = event.location_type !== 'phone' && event.location_type !== 'telehealth' && where && !member?.confidential_address && /\d/.test(where) ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(where)}` : null;
  // A task is ticked off where it stands, and can be taken back.
  const tick = async (taskId: string) => {
    const before = (d?.tasks.rows ?? []).find((t) => t.id === taskId); const put = (status: string) => api(`/api/o/task/${taskId}`, { method: 'PATCH', json: { status } });
    try { await put('done'); undo('Completed.', () => put(String((before as { status?: string } | undefined)?.status ?? 'open')).then(() => refresh()), 'Open again'); await refresh(); }
    catch (e) { void message.error(errorText(e)); }
  };
  const since = event.status === 'in_session' && event.started_at ? `Started ${formatClock(event.started_at)}` : event.status === 'checked_in' && event.checked_in_at ? `Checked in ${formatClock(event.checked_in_at)}` : null;
  // While a visit goes on, a phone's head is the running time and the way to finish it.
  const running = phone && event.status === 'in_session';
  const num = member?.phone ? String(member.phone) : null; const notes = member ? phoneNotes(member, 'phone') : [];
  const travel = [event.travel_minutes_before ? `${event.travel_minutes_before} min travel before` : null, event.travel_minutes_after ? `${event.travel_minutes_after} min after` : null].filter(Boolean).join(', ');
  const side = (
        <>
          {memberId && (
            <Panel title={phone ? `Reach ${member?.preferred_name || member?.first_name || 'the member'}` : undefined} className={phone ? undefined : 'vs-person'} extra={phone ? <Link to={`/o/member/${memberId}`}>Open page</Link> : undefined}>
              {!phone && (
                <div className="vs-who">
                  {name && <Face name={name} size="head" />}<Button type="text" icon={<Icon name="close" />} aria-label="Close the person" title="Close" onClick={() => person(false)} />
                  <h2>{name ?? 'Member'}</h2><Link to={`/o/member/${memberId}`}>Open page</Link>
                </div>
              )}
              <Facts items={[
                !phone && (member?.phone ? ['Phone', <a key="p" href={`tel:${String(member.phone)}`}>{formatPhone(String(member.phone))}</a>] : ['Phone', 'None on file']),
                speaks && ['Language', speaks],
                Boolean(member?.preferred_contact || member?.best_time) && ['Best reached', [member?.preferred_contact ? `By ${label('contact_method', String(member.preferred_contact)).toLowerCase()}` : null, member?.best_time ? String(member.best_time) : null].filter(Boolean).join(', ')],
                born && ['Age', `${ageWords(born, agencyToday(), yearsOld(born, agencyToday()))}, born ${formatDate(born)}`],
                allergies && ['Allergies', <span key="a" className={allergies.list.length ? 'vs-bad' : undefined}>{allergies.list.length ? `${allergies.list.slice(0, 3).map((x) => String(x.allergen)).join(', ')}${allergies.list.length > 3 ? ` and ${allergies.list.length - 3} more` : ''}` : allergies.noKnownAllergies ? 'No known allergies' : 'Not recorded'}</span>],
                Boolean(member?.safety_hold) && ['Safety', <span key="s" className="vs-bad">Safety hold</span>],
                event.interpreter_needed && ['Interpreter', event.language ? label('language', event.language) : 'Needed'], event.transportation_needed && ['Transportation', 'Needed'],
              ]} />
            </Panel>
          )}
          {memberId && !over && (
            <Panel title="Coverage">
              <Facts items={[
                care?.coverage !== undefined && ['Plan', <span key="c" className={care?.coverage?.active === false ? 'vs-bad' : !care?.coverage ? 'vs-warn' : undefined}>{care?.coverage ? <span className="vs-cover"><span>{[care.coverage.payer, care.coverage.active === true ? 'active' : care.coverage.active === false ? 'not active' : care.coverage.headline ?? 'no answer yet'].filter(Boolean).join(', ')}</span>{care.coverage.checked_at && <small>{care.coverage.headline?.includes('(checked manually') ? 'checked by hand' : 'checked'}, {formatDate(care.coverage.checked_at)}</small>}</span> : 'Not checked'}{(!care?.coverage || care.coverage.active === null) && can('eligibility_check.create') && <> <Link to={`/eligibility?member=${memberId}`}>Check eligibility</Link></>}</span>],
                service && ['Authorization', `${label('auth_status', service.status)}${service.end_date ? ` until ${formatDate(service.end_date)}` : ''}${service.units_authorized ? `, ${service.units_used ?? 0} of ${service.units_authorized} units used` : ''}`],
              ]} />
            </Panel>
          )}
        </>
  );
  // The note stands on the visit's page, under its topics. It can be written once the visit has started.
  const noteBlock = !phone && memberId && !over && can('note.view') && (
          <Panel title="Note" className="vs-note">
            {note ? <NotePart key={String(note.id)} id={String(note.id)} inside={{ sign: now !== 'visit' && now !== 'prepare' }} /> : writes && (
              <><Button icon={<Icon name="note" />} loading={busy} disabled={!['in_session', 'completed'].includes(event.status) || !mine} onClick={() => void write()}>Write note</Button>
                {!['in_session', 'completed'].includes(event.status) && <p className="vs-from">The note opens once the visit has started.</p>}</>
            )}
          </Panel>
        );
  return (
    <Page open className={`vs-page${phone ? ' ss-record' : ''}${main && phone ? ' has-foot' : ''}${!phone && alone ? ' is-alone' : ''}`}>
      <Head
        back={{ to: '/', label: 'Home' }} tab="Visit" photo={phone && name ? <span className="vp-face"><Face name={name} size="head" /></span> : undefined}
        title={phone ? name ?? event.title ?? 'Appointment' : type} status={phone ? <><StatusTag of={event} />{running && event.started_at && <Running since={event.started_at} />}</> : undefined}
        actions={(
          <>
            <MoreActions folded={extras.map((p, i) => <Fragment key={i}>{p.actions}</Fragment>)} items={[
              { key: 'calendar', icon: <Icon name="calendar" />, label: <Link to={inCalendar}>Reschedule, cancel or change</Link> },
              ...(mine && ['scheduled', 'confirmed'].includes(event.status) ? [{ key: 'no-show', icon: <Icon name="close" />, label: 'Mark as no-show', onClick: noShow }] : []),
              ...(mine && !remote && ['scheduled', 'confirmed'].includes(event.status) ? [{ key: 'start', icon: <Icon name="next" />, label: 'Start without check-in', onClick: () => void set('start') }] : []),
              ...(mine && ['checked_in', 'in_session', 'completed', 'no_show'].includes(event.status) && !signed ? [{ key: 'reopen', icon: <Icon name="back" />, label: event.status === 'checked_in' ? 'Undo check-in' : 'Reopen visit', onClick: () => void set('reopen') }] : []),
              ...(memberId ? [{ key: 'member', icon: <Icon name="person" />, label: <Link to={`/o/member/${memberId}`}>Open {name ?? 'member'}</Link> }] : []),
              // Who booked, moved or canceled it: the record page's own history.
              { key: 'history', icon: <Icon name="list" />, label: <Link to={`/o/calendar_event/${event.id}?tab=history`}>History</Link> },
              ...sensitive.items, ...sendFor.items,
            ]} />
            {!phone && alone && memberId && <Button type="text" icon={<Icon name="person" />} aria-label="Show the person" title="Show the person" onClick={() => person(true)} />}
            {!phone && main}
          </>
        )}
      />
      {extras.some((p) => p.banner) && <div className="rc-notices">{extras.map((p, i) => <Fragment key={i}>{p.banner}</Fragment>)}</div>}
      {sensitive.dialog}{sendFor.dialog}
      {event.restricted && (event.open_with
        ? <Lead icon="lock" title="Give a reason to open it" actions={<OpenHere about={event.open_with} onOpened={() => void q.refetch()} />} />
        : <Lead icon="lock" title="You do not have access to the details of this visit" />)}
      {phone && !running && (
        <ul className="vp-lines">
          <Line icon="clock" sub={travel || undefined}>{when}</Line>
          <Line icon="visit">{type}</Line>
          {where && <Line icon={event.location_type === 'phone' ? 'phone' : event.location_type === 'telehealth' ? 'video' : 'place'} action={mapTo ? <a className="ant-btn ant-btn-default ant-btn-circle vp-do" href={mapTo} target="_blank" rel="noreferrer" aria-label="Directions"><Icon name="send" size={20} /></a> : undefined}>{where}</Line>}
          {memberId && <Line icon="phone" sub={notes.length ? notes.join(', ') : undefined} action={num ? <a className="ant-btn ant-btn-default ant-btn-circle vp-do" href={`tel:${num}`} aria-label={`Call ${name ?? 'the member'}`}><Icon name="phone" size={20} /></a> : undefined}>{num ? formatPhone(num) : 'No phone on file'}</Line>}
          {event.staff_id && event.staff_id !== meta.user.id && <Line icon="person">With {personName(event.staff_id)}</Line>}
        </ul>
      )}
      <Columns side={side}>
      {!phone && (
        <dl className="pg-facts vs-facts">
          {memberId && alone && <><dt>Member</dt><dd><Link className="vs-member" to={`/o/member/${memberId}`}>{name && <Face name={name} />}{name ?? 'Member'}</Link></dd></>}
          <dt>When</dt><dd>{when}{travel && <small>{travel}</small>}</dd>
          <dt>Status</dt><dd><StatusTag of={event} />{since && <small>{since}</small>}</dd>
          {where && <><dt>Place</dt><dd>{where}{mapTo && <a href={mapTo} target="_blank" rel="noreferrer">Map</a>}</dd></>}
          {event.staff_id && <><dt>With</dt><dd>{personName(event.staff_id)}</dd></>}
        </dl>
      )}
      {!over && !phone && <Stages label="Steps of the visit" at={steps.indexOf(now)} items={steps.map((s) => ({ key: s, label: NAME[s] }))} />}
      {!over && phone && (() => { const at = steps.indexOf(now); return (
        <div className="vp-process">
          {/* One row of marks with the present step named; a press opens them all. */}
          <button type="button" className="vp-row" aria-expanded={unfolded} onClick={() => setUnfolded(!unfolded)}>
            <span className="vp-marks" aria-hidden="true">{steps.map((s, i) => <i key={s} className={i === at ? 'is-now' : i < at ? 'is-done' : undefined} />)}</span>
            <b>{NAME[now]}</b><small>{`Step ${at + 1} of ${steps.length}`}</small><Icon name={unfolded ? 'up' : 'down'} size={12} />
          </button>
          {unfolded && <ol className="vp-steps" aria-label="Steps of the visit">
            {steps.map((s, i) => <li key={s} className={i === at ? 'is-now' : i < at ? 'is-done' : undefined} aria-current={i === at ? 'step' : undefined}><Icon name={i < at ? 'ok' : 'todo'} size={20} /><span>{NAME[s]}</span></li>)}
          </ol>}
        </div>
      ); })()}
      {phone && main && <div className="vp-foot">{main}</div>}
        {over ? (
          <Panel title={STATE[event.status]?.[1] ?? 'Closed'}><p className="vs-words">{event.cancel_reason ? `Reason: ${label('appointment_cancel_reason', event.cancel_reason)}. ` : ''}Nothing is left to do for this visit.</p>{memberId && <Link to={`/calendar?new=1&member=${memberId}`}><Button>Book another visit</Button></Link>}</Panel>
        ) : now !== 'prepare' && !running && (phone || now === 'charge' || now === 'next') && (
          <Panel tone="next" title={lead[now][0]}>
            {lead[now][1] && <p className="vs-words">{lead[now][1]}</p>}
            {now === 'note' && note && <p className="vs-words"><Link to={`/notes/${String(note.id)}`}>{String(note.number ?? 'Note')}</Link>, draft</p>}
            {(now === 'charge' || now === 'next') && (
              <ul className="vs-know">
                {note && <Know label="Note"><Link to={`/notes/${String(note.id)}`}>{String(note.number ?? 'Note')}</Link>{`, ${label('note_status', String(note.status)).toLowerCase() || 'signed'}`}</Know>}
                {charge ? <Know label="Charge">{can('service_line.view') ? <Link to={`/o/service_line/${charge.id}`}>{charge.number}</Link> : charge.number}{`, ${label('line_status', charge.status).toLowerCase()}`}</Know> : <Know label="Charge">{billable ? 'Not made yet' : 'None: the note is not billable'}</Know>}
              </ul>
            )}
          </Panel>
        )}
        {!(now === 'prepare' || now === 'visit') && noteBlock}
        {memberId && !over && (now === 'prepare' || now === 'visit') && (
          <>
            <VisitPrepared visitId={id} />
            <Panel title="At this visit" count={todo.length || undefined} flush>
              {todo.length === 0 ? <p className="vs-none">Nothing is open for this visit</p> : (
                <ul className="vs-rows">{todo.map((t) => <li key={t.key}>
                  {!phone && (tasks.some((x) => x.id === t.key) && can('task.edit')
                    ? <Button type="text" shape="circle" className="vs-tick" icon={<Icon name="todo" size={20} />} aria-label={`Complete: ${t.what}`} title="Complete" onClick={() => void tick(t.key)} />
                    : <span className="vs-tick"><Icon name="next" size={16} /></span>)}
                  <span className="vs-what">{t.to ? <Link to={t.to}>{t.what}</Link> : <span>{t.what}</span>}<small>{t.from}</small></span>{t.due && <span className={t.due < today ? 'vs-date is-late' : 'vs-date'}>{t.due === today ? 'Today' : formatDate(t.due).replace(/, \d{4}$/, '')}</span>}</li>)}</ul>
              )}
              {!phone && can('task.create') && <Button type="text" className="vs-add" icon={<Icon name="plus" />} onClick={() => setAdding(true)}>New task</Button>}
            </Panel>
            {noteBlock}
            {before && !prepared && (
              <Panel title="Agreed last time" extra={<Link to={`/notes/${String(before.id)}`}>Open note</Link>}>
                <p className="vs-from">{[formatDate(before.service_date), before._labels?.type, before.author_id ? personName(String(before.author_id)) : null].filter(Boolean).join(' · ')}</p>
                {Boolean(before.plan) && <p className="vs-said">{String(before.plan)}</p>}
                {Boolean(before.member_response) && <p className="vs-said">{String(before.member_response)}</p>}
                {theirs.length > 0 && <ul className="vs-theirs">{theirs.map((x) => <li key={x.id}>{x.text}</li>)}</ul>}
              </Panel>
            )}
            {can('care_plan.view') && (
              <Panel title="Care plan" flush extra={plan ? <Link to={`/care-plans/${String(plan.id)}`}>Open plan</Link> : undefined}>
                {goals.length === 0 ? <p className="vs-none">{plan ? 'No open goals' : 'No approved care plan'}</p> : (
                  <ul className="vs-rows">{goals.map((g) => <li key={g.id}><span className="vs-what"><span>{String(g.goal)}</span><small>{[label('care_domain', String(g.domain ?? '')), g.problem ? String(g.problem) : null].filter(Boolean).join(' · ')}</small></span><span className="vs-date">{[label('goal_status', String(g.status ?? '')), g.target_date ? `by ${formatDate(g.target_date).replace(/, \d{4}$/, '')}` : null].filter(Boolean).join(', ')}</span></li>)}</ul>
                )}
              </Panel>
            )}
          </>
        )}
      </Columns>
      {adding && <TaskCreate open memberId={memberId} onClose={() => setAdding(false)} onCreated={() => { setAdding(false); void refresh(); }} />}
    </Page>
  );
}
