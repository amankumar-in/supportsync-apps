// One page for a visit, from preparing it to the next one. Precedent: athenaOne's encounter, which opens from Today's appointments at the stage it has reached
// (Check-in, Intake, Exam, Sign-off, Checkout), and Stripe's detail page (what it is, where it stands, one action). The page says the step that comes now and
// carries its one button; what the app already knows (the member, the type, the time, the coverage, what would hold the charge) is shown, never asked.
// The steps are the appointment's own status, its note and its charge: nothing is kept here.
import { useQueryClient } from '@tanstack/react-query';
import { App, Button, Skeleton } from 'antd';
import { useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { formatClock, formatDate, formatPhone, zoned } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { useRecord } from '../../lib/records';
import { Stopped } from '../../platform/Stopped';
import { Face } from '../../ui/Face';
import { Icon } from '../../ui/Icon';
import { Columns, Facts, Head, MoreActions, Page, Panel, Stages, Status, type Tone } from '../../ui/Page';
import { ageWords, yearsOld } from '../members/Head';
import { useChart } from '../clinical/api';
import { agencyToday } from '../../lib/format';
import { useCase } from '../members/case';
import { cal, errorText, useEvent } from './api';
import '../../styles/visit.css';

const OVER = ['no_show', 'cancelled_by_member', 'cancelled_by_agency', 'rescheduled'];
const STATE: Record<string, [Tone, string]> = { requested: ['warn', 'Requested'], scheduled: ['none', 'Scheduled'], confirmed: ['none', 'Confirmed'], checked_in: ['info', 'Checked in'], in_session: ['info', 'In progress'], completed: ['good', 'Completed'], no_show: ['warn', 'No-show'], cancelled_by_member: ['none', 'Canceled by member'], cancelled_by_agency: ['none', 'Canceled'], rescheduled: ['none', 'Rescheduled'] };
type Step = 'prepare' | 'check_in' | 'visit' | 'note' | 'charge' | 'next';
const NAME: Record<Step, string> = { prepare: 'Prepare', check_in: 'Check in', visit: 'Visit', note: 'Note', charge: 'Charge', next: 'Next visit' };

/** One line of what to know: a word in front, the fact, and where it leads. */
const Know = ({ label, tone, children }: { label: string; tone?: 'warn' | 'bad'; children: ReactNode }) => <li className={tone ? `is-${tone}` : undefined}><span>{label}</span><div>{children}</div></li>;

export function VisitPage() {
  const { id = '' } = useParams(); const { can, option, personName, meta } = useMeta(); const navigate = useNavigate(); const client = useQueryClient(); const { message, modal } = App.useApp();
  const q = useEvent(id); const event = q.data?.event; const care = q.data?.care; const [busy, setBusy] = useState(false);
  const memberId = event?.member_id ?? undefined; const member = useRecord('member', memberId && can('member.view') ? memberId : undefined).data;
  const allergies = useChart(memberId && can('allergy.view') ? memberId : undefined).data?.allergies;
  const d = useCase(memberId ?? '').data; const note = useRecord('note', event?.note_id && can('note.view') ? event.note_id : undefined).data;
  if (q.isLoading) return <Page><Skeleton active paragraph={{ rows: 8 }} /></Page>;
  if (q.error || !event) return <Stopped error={q.error} onRetry={() => void q.refetch()} to={{ path: '/calendar', label: 'Calendar' }} />;
  // An entry of a restricted case that is not opened, or one that is no appointment, is shown by the calendar, which asks for the reason and has every tool.
  const inCalendar = `/calendar?date=${zoned(event.start_at).format('YYYY-MM-DD')}&event=${event.id}`;
  const name = member ? [member.preferred_name || member.first_name, member.last_name].filter(Boolean).join(' ') : event._labels?.member_id ?? null;
  const type = event._labels?.appointment_type_id ?? event.title ?? 'Appointment';
  // Somebody is checked in where they arrive at a desk. A call, a video visit and a visit at home or in the community begin when they begin.
  const remote = Boolean(event.location_type) && event.location_type !== 'site';
  const where = event.location_type === 'phone' ? 'Phone call' : event.location_type === 'telehealth' ? 'Video visit' : event.address || (event.location_type === 'member_home' ? 'Member’s home' : [event._labels?.site_id, event._labels?.room_id].filter(Boolean).join(', ') || option('event_location_type', event.location_type)?.label || null);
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
    try { const r = await cal<{ note: { id: string } }>(`/api/calendar/events/${encodeURIComponent(id)}/note`, { json: { occurrence: event.occurrence ?? undefined } }); void refresh(); navigate(`/notes/${r.note.id}`); }
    catch (e) { void message.error(errorText(e)); } finally { setBusy(false); }
  };
  const end = () => set('complete', can('note.create') && memberId ? write : undefined);
  const noShow = () => modal.confirm({ title: 'Mark as no-show?', content: `${name ?? 'The member'} did not come to this visit. The visit closes, and a follow-up follows the agency’s rules for missed visits.`, okText: 'Mark as no-show', onOk: () => set('no_show') });

  // The one button of the page: the step that comes now.
  const main = over || !mine ? null
    : now === 'prepare' ? (remote ? <Button type="primary" loading={busy} onClick={() => void set('start')}>{event.location_type === 'phone' ? 'Start call' : 'Start visit'}</Button> : <Button type="primary" loading={busy} onClick={() => void set('check_in')}>Check in</Button>)
      : event.status === 'checked_in' ? <Button type="primary" loading={busy} onClick={() => void set('start')}>Start visit</Button>
        : event.status === 'in_session' ? <Button type="primary" loading={busy} onClick={() => void end()}>{can('note.create') && memberId ? 'End visit and write note' : 'End visit'}</Button>
          : now === 'note' && can('note.create') && memberId ? <Button type="primary" loading={busy} onClick={() => void write()}>{note ? 'Continue note' : 'Write note'}</Button>
            : now === 'next' && memberId ? <Link to={`/calendar?new=1&member=${memberId}`}><Button type="primary">Book next visit</Button></Link> : null;
  const lead: Record<Step, [string, string]> = {
    prepare: ['Before the visit', ''],
    check_in: ['Ready for check-in', ''],
    visit: event.status === 'in_session' ? ['The visit is going on', `Started ${event.started_at ? formatClock(event.started_at) : ''}. End it when you are done; the note opens with what is known filled in.`] : [`${name ?? 'The member'} is here`, `Checked in ${event.checked_in_at ? formatClock(event.checked_in_at) : ''}.`],
    note: note ? ['The note is not signed yet', 'Signing it makes the charge.'] : ['Write the note', 'It opens with the member, the visit’s date, time, type and place filled in.'],
    charge: ['The note is signed', 'The charge is made from the signed note. It is not there yet.'],
    next: ['This visit is finished', charge ? 'The note is signed and the charge is made.' : 'The note is signed.'],
  };
  const born = member?.date_of_birth ? String(member.date_of_birth) : null; const speaks = [member?.spoken_language && member.spoken_language !== 'english' ? option('language', member.spoken_language)?.label : null, member?.interpreter_needed ? 'interpreter needed' : null].filter(Boolean).join(', ');
  const tasks = (d?.tasks.rows ?? []).filter((t) => t.subject !== d?.lead?.title).slice(0, 3); const last = d?.contacts[0]; const needs = (care?.needs ?? []).filter((n) => !n.done); const service = d?.authorizations.service;
  const label = (list: string, v: string | null | undefined) => (v ? option(list, v)?.label ?? v : '');
  return (
    <Page open className="vs-page">
      <Head
        back={{ to: '/', label: 'Home' }} tab="Visit" photo={name ? <Face name={name} size="head" /> : undefined}
        title={name ?? event.title ?? 'Appointment'} status={<Status tone={STATE[event.status]?.[0] ?? 'none'}>{STATE[event.status]?.[1] ?? event.status}</Status>}
        about={<span className="vs-about"><span>{type}</span><span>{when}</span>{where && <span>{where}</span>}{event.staff_id && event.staff_id !== meta.user.id && <span>With {personName(event.staff_id)}</span>}</span>}
        actions={(
          <>
            <MoreActions items={[
              { key: 'calendar', icon: <Icon name="calendar" />, label: <Link to={inCalendar}>Reschedule, cancel or change</Link> },
              ...(mine && ['scheduled', 'confirmed'].includes(event.status) ? [{ key: 'no-show', icon: <Icon name="close" />, label: 'Mark as no-show', onClick: noShow }] : []),
              ...(mine && !remote && ['scheduled', 'confirmed'].includes(event.status) ? [{ key: 'start', icon: <Icon name="next" />, label: 'Start without check-in', onClick: () => void set('start') }] : []),
              ...(mine && ['checked_in', 'in_session', 'completed', 'no_show'].includes(event.status) && !signed ? [{ key: 'reopen', icon: <Icon name="back" />, label: event.status === 'checked_in' ? 'Undo check-in' : 'Reopen visit', onClick: () => void set('reopen') }] : []),
              ...(memberId ? [{ key: 'member', icon: <Icon name="person" />, label: <Link to={`/o/member/${memberId}`}>Open {name ?? 'member'}</Link> }] : []),
            ]} />
            {main}
          </>
        )}
      />
      {!over && <Stages label="Steps of the visit" at={steps.indexOf(now)} items={steps.map((s) => ({ key: s, label: NAME[s] }))} />}
      <Columns side={(
        <>
          {memberId && (
            <Panel title="Member" extra={<Link to={`/o/member/${memberId}`}>Open page</Link>}>
              <ul className="vs-member">
                {born && <li>{ageWords(born, agencyToday(), yearsOld(born, agencyToday()))}, born {formatDate(born)}</li>}
                {speaks && <li>{speaks}</li>}
                {allergies && <li className={allergies.list.length ? 'is-bad' : undefined}>{allergies.list.length ? `Allergies: ${allergies.list.slice(0, 3).map((x) => String(x.allergen)).join(', ')}${allergies.list.length > 3 ? ` and ${allergies.list.length - 3} more` : ''}` : allergies.noKnownAllergies ? 'No known allergies' : 'Allergies not recorded'}</li>}
                {Boolean(member?.safety_hold) && <li className="is-bad">Safety hold</li>}
              </ul>
              {member?.phone ? <p className="vs-call"><Icon name="phone" /><a href={`tel:${String(member.phone)}`}>{formatPhone(String(member.phone))}</a></p> : null}
            </Panel>
          )}
          <Panel title="Visit">
            <Facts items={[
              ['Type', type], ['When', when], where && ['Where', where], event.staff_id && ['With', personName(event.staff_id)],
              event.interpreter_needed && ['Interpreter', event.language ? label('language', event.language) : 'Needed'], event.transportation_needed && ['Transportation', 'Needed'],
            ]} />
          </Panel>
        </>
      )}>
        {over ? (
          <Panel title={STATE[event.status]?.[1] ?? 'Closed'}><p className="vs-words">{event.cancel_reason ? `Reason: ${label('cancel_reason', event.cancel_reason)}. ` : ''}Nothing is left to do for this visit.</p>{memberId && <Link to={`/calendar?new=1&member=${memberId}`}><Button>Book another visit</Button></Link>}</Panel>
        ) : (
          <Panel tone="next" title={lead[now][0]}>
            {lead[now][1] && <p className="vs-words">{lead[now][1]}</p>}
            {now === 'prepare' && memberId && (
              <ul className="vs-know">
                {d?.lead && <Know label="Next step" tone={d.lead.tone === 'bad' ? 'bad' : undefined}>{d.lead.link && !d.lead.link.startsWith('#') ? <Link to={d.lead.link}>{d.lead.title}</Link> : d.lead.title}</Know>}
                {tasks.length > 0 && <Know label="Open tasks">{tasks.map((t) => <Link key={t.id} to={`/tasks?task=${t.id}`}>{t.subject}{t.due_date ? `, due ${formatDate(t.due_date).replace(/, \d{4}$/, '')}` : ''}</Link>)}{(d?.tasks.total ?? 0) > tasks.length && <Link to={`/tasks?view=all&member=${memberId}`}>All {d!.tasks.total} tasks</Link>}</Know>}
                <Know label="Last contact">{last ? `${formatDate(last.date)}${last.method ? `, ${label('outreach_method', last.method).toLowerCase()}` : ''}${last.by ? `, ${personName(last.by)}` : ''}` : 'None yet'}</Know>
                {needs.length > 0 && <Know label="To sign or fill in" tone="warn">{needs.map((n) => (n.to ? <Link key={n.key} to={n.to}>{n.label}</Link> : <span key={n.key}>{n.label}</span>))}</Know>}
                {care?.coverage !== undefined && !(d?.holds ?? []).some((h) => h.kind === 'Coverage') && <Know label="Coverage" tone={care?.coverage?.active === false ? 'bad' : !care?.coverage ? 'warn' : undefined}>{care?.coverage ? [care.coverage.payer, care.coverage.headline ?? (care.coverage.active ? 'Active' : care.coverage.active === false ? 'Not active' : 'No answer yet'), care.coverage.checked_at ? `checked ${formatDate(care.coverage.checked_at)}` : null].filter(Boolean).join(', ') : <>Not checked. <Link to={`/o/member/${memberId}?tab=coverage`}>Check eligibility</Link></>}</Know>}
                {service && <Know label="Authorization">{`${label('auth_status', service.status)}${service.end_date ? ` until ${formatDate(service.end_date)}` : ''}${service.units_authorized ? `, ${service.units_used ?? 0} of ${service.units_authorized} units used` : ''}`}</Know>}
                {(d?.holds ?? []).map((h) => <Know key={h.reason} label={h.kind} tone="warn">{h.link ? <Link to={h.link}>{h.reason}</Link> : h.reason}</Know>)}
              </ul>
            )}
            {now === 'note' && note && <p className="vs-words"><Link to={`/notes/${String(note.id)}`}>{String(note.number ?? 'Note')}</Link>, draft</p>}
            {(now === 'charge' || now === 'next') && (
              <ul className="vs-know">
                {note && <Know label="Note"><Link to={`/notes/${String(note.id)}`}>{String(note.number ?? 'Note')}</Link>{`, ${label('note_status', String(note.status)).toLowerCase() || 'signed'}`}</Know>}
                {charge ? <Know label="Charge">{can('service_line.view') ? <Link to={`/o/service_line/${charge.id}`}>{charge.number}</Link> : charge.number}{`, ${label('service_line_status', charge.status).toLowerCase()}`}</Know> : <Know label="Charge">{billable ? 'Not made yet' : 'None: the note is not billable'}</Know>}
              </ul>
            )}
          </Panel>
        )}
      </Columns>
    </Page>
  );
}
