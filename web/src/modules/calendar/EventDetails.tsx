// What opens when an entry is clicked: when and where, who, the member, guests and their answers,
// the description, reminders, and every action the person is allowed to take.
import { Fold } from '../../ui/Page';
import { State, Step, Ways, type Way } from '../../ui/Actions';
import { dialOf } from '../../lib/phone-note';
import { showRecordPanel } from '../../platform/record-panels';
import { formatDate, formatDateTime, zoned } from '../../lib/format';
import { VisitLocation } from './VisitLocation';
import { count } from '../../lib/format';
import { SafetyCheckIn } from './SafetyCheckIn';
import { useSensitiveTags } from '../../platform/SensitiveTags';
import { OpenHere } from '../security/RestrictedRecords';
import { SendConsentButton } from '../consents/SendConsentButton';
import {
  CarOutlined, CloudDownloadOutlined,
  BellOutlined, ExclamationCircleOutlined, CalendarOutlined, CheckCircleOutlined, CloseOutlined, CopyOutlined, DeleteOutlined, DownloadOutlined, EditOutlined, EnvironmentOutlined,
  FileTextOutlined, HistoryOutlined, LinkOutlined, LockOutlined, MailOutlined, MessageOutlined, MoreOutlined, PhoneOutlined, PrinterOutlined, RetweetOutlined, TeamOutlined, UserOutlined, VideoCameraOutlined, SafetyCertificateOutlined, DollarOutlined } from '@ant-design/icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Button, Collapse, Divider, Dropdown, Form, Input, Modal, Segmented, Select, Space, Tag, Timeline, Tooltip, Typography } from 'antd';
import { useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router';
import { API_URL } from '../../config';
import { formatPhone, fromNow } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { useRecord } from '../../lib/records';
import { RichTextView } from '../../lib/richtext';
import { CLOSED_STATUSES, isLocked, isRepeating, useCalActions } from './actions';
import { cal, calendarApi, errorText, useCalContext, useEvent } from './api';
import { cv, cx } from './dyncss';
import { useNow, useReschedule } from './frontdesk/common';
import { eventColor, memberName } from './grid/appearance';
import { GroupRosterDrawer } from './GroupRoster';
import { openVisitFor } from '../visits/api';
import { notSentText } from './not-sent';
import { useCalHost } from './host';
import { reminderText, StaffAvatar, StaffSelect, StatusTag } from './shared';
import { clock, dayOf, minuteOf, shortDate, timeRange, today as todayIn, whenText, zoneLabel } from './time';
import { StartFormModal } from '../clinical/forms/StartForm';
import { RecordForm } from '../../platform/RecordForm';
import type { ActionResult } from './types';
import { act } from '../cards/data';
import { NewChargeDrawer } from '../billing/ChargeForm';
import { PaymentModal } from '../billing/MemberPayment';
import { usePrintRecord } from './print';
import type { Attendee, CalEvent } from './types';

import { KeepVisit } from '../offline/KeepVisit';
import { dropVisit, useOffline } from '../../lib/offline';
import { CardThumbs } from '../cards/CardThumbs';
import { useMemberCards } from '../cards/data';
import { ScanCardButton } from '../cards/ScanCardButton';

const STATUS_FLOW: Record<string, Array<{ action: string; label: string; primary?: boolean }>> = {
  requested: [{ action: 'approve', label: 'Approve', primary: true }, { action: 'confirm', label: 'Confirm' }],
  scheduled: [{ action: 'check_in', label: 'Check in', primary: true }, { action: 'confirm', label: 'Confirm' }, { action: 'start', label: 'Start session' }, { action: 'complete', label: 'Complete' }, { action: 'no_show', label: 'No-show' }],
  confirmed: [{ action: 'check_in', label: 'Check in', primary: true }, { action: 'start', label: 'Start session' }, { action: 'complete', label: 'Complete' }, { action: 'no_show', label: 'No-show' }],
  checked_in: [{ action: 'start', label: 'Start session', primary: true }, { action: 'complete', label: 'Complete' }, { action: 'reopen', label: 'Undo check-in' }],
  in_session: [{ action: 'complete', label: 'Complete', primary: true }, { action: 'reopen', label: 'Reopen' }],
  completed: [{ action: 'reopen', label: 'Reopen' }],
  no_show: [{ action: 'reopen', label: 'Reopen' }],
  cancelled_by_member: [{ action: 'reopen', label: 'Reopen' }],
  cancelled_by_agency: [{ action: 'reopen', label: 'Reopen' }],
};

const RSVP_TEXT: Record<string, string> = { yes: 'Going', no: 'Not going', maybe: 'Maybe' };

export function EventDetails({ event: initial, onClose }: { event: CalEvent; onClose: () => void }) {
  const ctx = useCalContext();
  const { boot, tz, format, typeById, calendarById, staffById } = ctx;
  const { option, can, meta } = useMeta();
  // Offered only where the agency bills members; the payment is refused for a Medi-Cal member.
  const memberBilling = Boolean((meta.agency.settings as { billing?: { memberBilling?: { on?: boolean } } } | null)?.billing?.memberBilling?.on);
  const [paying, setPaying] = useState(false);
  const host = useCalHost();
  const actions = useCalActions();
  const navigate = useNavigate();
  const { message, modal } = App.useApp();
  const [charging, setCharging] = useState(false);
  const [starting, setStarting] = useState<string | null>(null);
  const [addingCoverage, setAddingCoverage] = useState(false);
  const [openingVisit, setOpeningVisit] = useState(false);
  const [checking, setChecking] = useState(false);
  const queryClient = useQueryClient();
  const cards = useMemberCards(initial.member_id, can('coverage.view'));
  // Runs an eligibility check for this member and shows the new answer here.
  const checkCoverage = async () => {
    setChecking(true);
    try { await cal('/api/eligibility/checks', { json: { memberId: event.member_id, force: true, ...(event.eligibility_service_type ? { serviceTypes: [event.eligibility_service_type] } : {}) } }); await queryClient.invalidateQueries({ queryKey: ['cal', 'event'] }); void message.success('Coverage checked'); }
    catch (e) { void message.error(errorText(e)); }
    finally { setChecking(false); }
  };
  // The same visit opens from here, from the member's chart and from the waiting list.
  const openVisit = async () => {
    setOpeningVisit(true);
    try { const { id } = await openVisitFor(event.instance_id); onClose(); navigate(`/visits/${id}`); }
    catch (e) { void message.error(errorText(e)); }
    finally { setOpeningVisit(false); }
  };
  const nowMs = useNow(); const offline = useOffline(); const [keeping, setKeeping] = useState(false);
  const reschedule = useReschedule();
  const [rosterOpen, setRosterOpen] = useState(false);
  // Fresh copy from the server (series description, labels the list leaves out).
  const { data, error } = useEvent(initial.access === 'details' ? initial.instance_id : null);
  const event: CalEvent = data?.event ? { ...initial, ...data.event } : initial;
  usePrintRecord('appointment', undefined, event.id);
  const series = data?.series ?? null;
  const care = data?.care ?? null;
  const openOther = async (id: string) => { try { const r = await cal<{ event: CalEvent }>(`/api/calendar/events/${encodeURIComponent(id)}`); host.showEvent(r.event); } catch (e) { void message.error(errorText(e)); } };
  const me = boot?.me.id ?? '';
  const color = eventColor(event, { typeById, calendarById, calendarColors: boot?.settings.saved_filters.calendar_colors ?? {} });
  const calendar = calendarById.get(event.calendar_id);
  const type = event.appointment_type_id ? typeById.get(event.appointment_type_id) : undefined;
  const elsewhere = event.time_zone && event.time_zone !== tz && !event.all_day ? event.time_zone : null;
  const isAppointment = event.kind === 'appointment';
  // A visit that will not take place offers nothing that belongs to holding it: no video room, check-in, consent or coverage check.
  const off = ['cancelled_by_member', 'cancelled_by_agency', 'rescheduled', 'no_show'].includes(event.status ?? '');
  const amGuest = event.attendees?.find((a) => a.type === 'staff' && a.user_id === me);
  const isOrganizer = event.organizer_id === me || event.staff_id === me || (!event.organizer_id && event.can_edit);
  const locked = isLocked(event);
  const closed = CLOSED_STATUSES.includes(event.status);

  const sensitive = useSensitiveTags('calendar_event', event.access === 'details' && isAppointment ? { id: event.id, memberId: event.member_id, tags: event.sensitive_tags } : null, event.can_edit && !event.is_recurring);

  if (event.access === 'busy') {
    return (
      <div className="cal-details">
        <div className="cal-details-bar"><span className="ss-toolbar-spacer" /><Button type="text" icon={<CloseOutlined />} aria-label="Close" onClick={onClose} /></div>
        <div className="cal-details-title-row"><span className={cx('cal-details-swatch', cv.token('neutral'))} aria-hidden /><Typography.Title level={4} className="cal-details-title">{event.title || 'Busy'}</Typography.Title></div>
        <Typography.Paragraph className="cal-details-when">{whenText(event, tz, format)}</Typography.Paragraph>
        {event._labels?.staff_id && <Row icon={<UserOutlined />}>{event._labels.staff_id}</Row>}
        {event._labels?.room_id && <Row icon={<EnvironmentOutlined />}>{event._labels.room_id}</Row>}
        {event._labels?.member_id && <Row icon={<LockOutlined />}>{event._labels.member_id}</Row>}
        {event.restricted
          ? event.open_with ? <OpenHere about={event.open_with} onOpened={() => void openOther(event.instance_id)} /> : <Typography.Paragraph type="secondary" className="cal-note">You do not have access to the details of this entry.</Typography.Paragraph>
          : <Typography.Paragraph type="secondary" className="cal-note">You do not have access to the details of this entry.</Typography.Paragraph>}
      </div>
    );
  }

  const keptHere = offline.visits.find((v) => v.content.event_id === event.id && (v.content.occurrence ?? null) === (event.occurrence ?? null));
  // Arrival and session steps are offered only from the visit's own day, so a future visit cannot be marked done by mistake.
  // An appointment with one member is that person's: the name is the title, and what it is for stands under it.
  const whose = isAppointment && event.member_id && !event.is_group ? memberName(event) : null;
  const visitDay = dayOf(event.start_at, tz);
  const notYet = visitDay > todayIn(tz);
  const everyStep = isAppointment && event.can_edit ? (STATUS_FLOW[event.status] ?? []).filter((a) => (boot?.status_from?.[a.action]?.includes(event.status) ?? boot?.status_actions.includes(a.action) ?? true) && !(notYet && ['check_in', 'start', 'complete', 'no_show'].includes(a.action))) : [];
  // At the member's home nobody checks in: the visit starts, as on the day sheet.
  const atHome = event.location_type === 'member_home';
  // A home visit with one member is held on its own page, from the address before the door to the note: for the person who holds it the appointment leads
  // there and starts nothing itself. Somebody who starts it for a colleague keeps the step here.
  const visitPage = atHome && isAppointment && Boolean(event.member_id) && !event.is_group && (event.staff_id === me || event.organizer_id === me) && ['scheduled', 'confirmed', 'checked_in', 'in_session'].includes(event.status);
  const statusActions = !atHome ? everyStep : everyStep.filter((a) => a.action !== 'check_in' && !(visitPage && a.action === 'start')).map((a) => (a.action === 'start' ? { ...a, label: 'Start visit', primary: true } : visitPage ? { ...a, primary: false } : a));
  const primary = visitPage ? undefined : statusActions.find((a) => a.primary) ?? (['scheduled', 'confirmed', 'checked_in'].includes(event.status) ? statusActions.find((a) => ['check_in', 'start', 'complete'].includes(a.action)) : undefined);
  const movable = isAppointment && event.can_edit && !isLocked(event) && !CLOSED_STATUSES.includes(event.status);
  // The agency's own statuses that can be reached from here.
  const REACH: Record<string, string> = { scheduled: 'reopen', confirmed: 'confirm', checked_in: 'check_in', in_session: 'start', completed: 'complete', no_show: 'no_show' };
  const ownStatuses = isAppointment && event.can_edit ? (boot?.agency_settings.agency_statuses ?? []).filter((x) => x.active !== false && x.key !== event.agency_status && (x.base === event.status || (boot?.status_from?.[REACH[x.base] ?? '']?.includes(event.status) && !(notYet && ['checked_in', 'in_session', 'completed', 'no_show'].includes(x.base))))) : [];
  const here = isAppointment && Boolean(event.member_id) && ['checked_in', 'in_session', 'completed'].includes(event.status);
  const writable = (boot?.calendars ?? []).filter((c) => c.id !== event.calendar_id && (c.level === 'edit' || c.level === 'manage' || c.is_mine) && c.type !== 'external' && c.type !== 'holiday');
  const guestEmails = (event.attendees ?? []).map((a) => a.email).filter(Boolean) as string[];

  const more = [
    ...(boot?.permissions.calendar_event.create ? [{ key: 'duplicate', icon: <CopyOutlined />, label: 'Duplicate' }] : []),
    ...(writable.length && boot?.permissions.calendar_event.create ? [{ key: 'copyto', icon: <CalendarOutlined />, label: 'Copy to calendar', children: writable.map((c) => ({ key: `copy-${c.id}`, label: c.name })) }] : []),
    ...(isAppointment && event.member_id && event.can_edit && !closed && !locked && new Date(event.start_at).getTime() > nowMs ? [{ key: 'confirm-request', icon: <MessageOutlined />, label: 'Request confirmation' }] : []),
    ...(here && care?.can_check ? [{ key: 'check-coverage', icon: <SafetyCertificateOutlined />, label: 'Verify eligibility' }] : []),
    ...(here && can('coverage.create') ? [{ key: 'add-coverage', icon: <SafetyCertificateOutlined />, label: 'Add coverage' }] : []),
    ...(care?.charge ? [{ key: 'charge', icon: <DollarOutlined />, label: `Open charge ${care.charge.number}` }] : here && !event.note_id && can('service_line.create') && !event.is_group ? [{ key: 'new-charge', icon: <DollarOutlined />, label: 'Create charge' }] : []),
    ...(care?.missed_fee ? [{ key: 'missed-fee', icon: <DollarOutlined />, label: event.status === 'no_show' ? 'Charge no-show fee' : 'Charge late cancellation fee' }] : []),
    ...(isAppointment && event.member_id && memberBilling && can('billing.post') ? [{ key: 'take-payment', icon: <DollarOutlined />, label: 'Take payment' }] : []),
    ...(isAppointment && !notYet && event.staff_id === me && ['site', 'member_home', 'community', 'address'].includes(event.location_type ?? '') && !event.status?.startsWith('cancelled') && can('feature.expenses') ? [{ key: 'mileage', icon: <CarOutlined />, label: 'Add mileage' }] : []),
    ...(guestEmails.length ? [{ key: 'email', icon: <MailOutlined />, label: 'Email guests' }] : []),
    ...(offline.mayKeep && isAppointment && event.member_id && !closed && nowMs < new Date(event.end_at).getTime() + 86_400_000 && new Date(event.start_at).getTime() < nowMs + 86_400_000 ? [keptHere ? { key: 'offline-drop', icon: <CloudDownloadOutlined />, label: 'Remove from this device' } : { key: 'offline', icon: <CloudDownloadOutlined />, label: 'Make available offline' }] : []),
    ...(can('feature.print') ? [{ key: 'ics', icon: <DownloadOutlined />, label: 'Download .ics' }] : []),
    ...(can('feature.print') ? [{ key: 'print', icon: <PrinterOutlined />, label: 'Print' }] : []),
    ...(can('calendar_event.view') ? [{ key: 'history', icon: <HistoryOutlined />, label: 'History' }, { key: 'record', icon: <FileTextOutlined />, label: 'All fields and files' }] : []),
    ...sensitive.items.map(({ key, label }) => ({ key, icon: <LockOutlined />, label })),
    ...(event.can_edit && isAppointment && event.member_id && !closed && event.status !== 'completed' ? [{ type: 'divider' as const }, { key: 'cancel', icon: <CloseOutlined />, label: 'Cancel appointment', danger: true }] : []),
  ];
  const onMore = async (key: string) => {
    if (key === 'sensitive-tag') sensitive.items[0]?.onClick();
    else if (key === 'offline') setKeeping(true);
    else if (key === 'offline-drop') { await dropVisit(keptHere!.id); void message.success('Visit removed from this device'); }
    else if (key === 'duplicate') host.duplicateInEditor(event.instance_id);
    else if (key.startsWith('copy-')) { await actions.duplicateEvent(event, key.slice(5)); }
    else if (key.startsWith('status-')) await actions.setStatus(event, key.slice(7));
    else if (key.startsWith('own-')) await actions.run({ request: () => act<ActionResult>('set_appointment_status', { event_id: event.instance_id, status: key.slice(4) }), done: 'Status changed' });
    else if (key === 'check-coverage') await checkCoverage();
    else if (key === 'add-coverage') setAddingCoverage(true);
    else if (key === 'charge') { onClose(); navigate(`/o/service_line/${care!.charge!.id}`); }
    else if (key === 'new-charge') setCharging(true);
    else if (key === 'missed-fee') modal.confirm({ title: event.status === 'no_show' ? 'Charge no-show fee' : 'Charge late cancellation fee', content: `Bill ${memberName(event)} $${care!.missed_fee!.amount.toFixed(2)}.`, okText: 'Charge fee', onOk: async () => { try { await act('charge_missed_visit_fee', { event_id: event.id }); void message.success('Fee charged'); await queryClient.invalidateQueries({ queryKey: ['cal', 'event'] }); } catch (e) { void message.error(errorText(e)); } } });
    else if (key === 'take-payment') setPaying(true);
    else if (key === 'mileage') { onClose(); navigate(`/workforce/time?tab=expenses&trip=${encodeURIComponent(event.instance_id)}`); }
    else if (key === 'confirm-request') {
      try {
        const r = await calendarApi.requestConfirmation(event.instance_id);
        if (r.queued) void message.success(`A confirmation request will be sent by ${r.channel === 'sms' ? 'text' : 'email'}.`);
        else void message.warning(`Request not sent. ${notSentText(r.reason)}`);
      } catch (e) { void message.error(errorText(e)); }
    }
    else if (key === 'email') window.location.assign(`mailto:${guestEmails.join(',')}?subject=${encodeURIComponent(event.title)}`);
    else if (key === 'ics') window.open(`${API_URL}/api/calendar/events/${encodeURIComponent(event.instance_id)}/ics`, '_blank', 'noopener');
    else if (key === 'print') window.print();
    else if (key === 'history') { onClose(); showRecordPanel({ what: 'history', object: 'calendar_event', id: event.id }); }
    else if (key === 'record') { onClose(); navigate(`/o/calendar_event/${event.id}?record=1`); }
    else if (key === 'cancel') actions.cancelEvent(event);
  };

  const where = (() => {
    const bits: ReactNode[] = [];
    const labels = event._labels ?? {};
    if (event.location_type === 'telehealth') {
      // Only a real link is offered. Without one, say so plainly instead of sending people to a page that does not exist.
      const join = event.telehealth_url ?? null;
      const joinMinutes = boot?.join_minutes ?? 10; const tooEarly = new Date(event.start_at).getTime() - nowMs > joinMinutes * 60_000;
      bits.push(
        <Row key="tele" icon={<VideoCameraOutlined />}>
          <Space wrap>
            {off ? <Typography.Text type="secondary">Video visit</Typography.Text> : join
              ? <Button type="primary" icon={<VideoCameraOutlined />} href={join} target="_blank" rel="noopener noreferrer">Join video visit</Button>
              : tooEarly ? <Typography.Text type="secondary">Video visit · Opens {count(joinMinutes, 'minute')} before the start</Typography.Text> : <Button type="primary" icon={<VideoCameraOutlined />} loading={openingVisit} onClick={() => void openVisit()}>Open video visit</Button>}
            {event.telehealth_url && <Tooltip title="Copy link"><Button icon={<LinkOutlined />} aria-label="Copy video link" onClick={() => { void navigator.clipboard.writeText(event.telehealth_url!); void message.success('Link copied'); }} /></Tooltip>}
          </Space>
        </Row>,
      );
    }
    if (event.location_type === 'phone') bits.push(<Row key="phone" icon={<PhoneOutlined />}>Phone call</Row>);
    if (labels.site_id || labels.room_id) bits.push(<Row key="site" icon={<EnvironmentOutlined />}>{[labels.site_id, labels.room_id].filter(Boolean).join(' · ')}</Row>);
    // A home visit without an address typed on it goes to the member's own.
    const address = event.address || care?.home?.address;
    const mapped = address && boot?.agency_settings.map_links ? <a href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`} target="_blank" rel="noopener noreferrer">{address}</a> : address;
    if (address) bits.push(<Row key="addr" icon={<EnvironmentOutlined />}>{mapped}{event.location_type === 'member_home' && <Typography.Text type="secondary"> · Member’s home</Typography.Text>}</Row>);
    else if (event.location_type === 'member_home') bits.push(<Row key="home" icon={<EnvironmentOutlined />}>Home visit<Typography.Text type="secondary">{care?.home?.confidential ? ' · Address kept confidential' : care?.home ? ' · No address on file' : ''}</Typography.Text></Row>);
    if (event.location_notes) bits.push(<Row key="notes" icon={<span />}><Typography.Text type="secondary">{event.location_notes}</Typography.Text></Row>);
    if (event.travel_minutes_before || event.travel_minutes_after) bits.push(<Row key="travel" icon={<span />}><Typography.Text type="secondary">Travel: {event.travel_minutes_before ?? 0} min before · {event.travel_minutes_after ?? 0} min after</Typography.Text></Row>);
    return bits;
  })();

  // The same weekday and time, a week later or the first one that lies ahead.
  const ahead = 7 * Math.max(1, Math.ceil((Date.now() - Date.parse(event.start_at)) / 604_800_000));
  const bookNext = () => host.newEntry({ kind: 'appointment', title: event.title, member_id: event.member_id, episode_id: event.episode_id, program_id: event.program_id, authorization_id: event.authorization_id, appointment_type_id: event.appointment_type_id, staff_id: event.staff_id, location_type: event.location_type, start_at: zoned(event.start_at).add(ahead, 'day').toISOString(), end_at: zoned(event.end_at).add(ahead, 'day').toISOString() });
  const noteStep = (event.status === 'completed' || event.status === 'in_session') && isAppointment
    ? (event.note_id
      ? <Button type="primary" onClick={() => { onClose(); navigate(`/notes/${event.note_id}`); }}>Open note</Button>
      : can('note.create') && !visitPage ? <Button type="primary" onClick={() => { onClose(); void actions.startNote(event); }}>{care?.note_begun ? 'Open note' : 'Write note'}</Button> : null)
    : null;
  const step = visitPage
    ? <Button type="primary" loading={openingVisit} onClick={() => void openVisit()}>Open visit</Button>
    : primary ? <Button type="primary" onClick={() => void actions.setStatus(event, primary.action)}>{primary.label}</Button> : noteStep;
  // Every state this appointment can be set to by hand, the agency's own ones too. The step of the day is not repeated here.
  const states = [...statusActions.filter((a) => a !== primary).map((a) => ({ key: `status-${a.action}`, label: a.label, danger: a.action === 'no_show' || a.action.startsWith('cancel') })), ...ownStatuses.map((x) => ({ key: `own-${x.key}`, label: x.label }))];
  const ways: Way[] = [
    ...(primary && noteStep && event.note_id ? [{ key: 'note', icon: 'note' as const, label: 'Open note', run: () => { onClose(); navigate(`/notes/${event.note_id}`); } }] : []),
    ...(movable ? [{ key: 'move', icon: 'clock' as const, label: 'Reschedule', run: () => reschedule.open(event) }] : []),
    // The next visit is proposed for the same time a week later; the person changes it in the form.
    ...((event.status === 'completed' || event.status === 'no_show') && isAppointment && event.member_id && can('calendar_event.create') ? [{ key: 'next', icon: 'calendar' as const, label: event.status === 'no_show' ? 'Book again' : 'Book next visit', run: bookNext }] : []),
  ];

  // One payer said once: the coverage line names it already.
  const payerSaid = Boolean(care?.coverage?.payer) && care?.coverage?.payer === event._labels?.payer_id && !event._labels?.payer_2_id && !event._labels?.payer_3_id && !(Number(event.copay ?? 0) > 0) && !event._labels?.referring_provider_id;
  const coverageOff = Boolean(care?.coverage) && care?.coverage?.active !== true;
  const standing = [
    care?.coverage ? (care.coverage.active === true ? 'Coverage active' : care.coverage.active === false ? 'Coverage not active' : 'Coverage not checked') : null,
    event.authorization_id ? care?.authorization?.number || 'Authorization' : null,
    event._labels?.program_id ?? null,
  ].filter(Boolean).join(' · ');

  return (
    <div className="cal-details" role="dialog" aria-label={event.title || 'Entry'}>
      {sensitive.dialog}
      {keeping && <KeepVisit eventId={event.id} occurrence={event.occurrence ?? null} onClose={() => setKeeping(false)} />}
      {paying && event.member_id && <PaymentModal open onClose={() => setPaying(false)} memberId={event.member_id} eventId={event.instance_id} paymentFor="copay" />}
      <div className="cal-details-bar">
        {event.can_edit && !event.external_source && <Tooltip title="Edit"><Button type="text" icon={<EditOutlined />} aria-label="Edit" onClick={() => host.editEvent(event.instance_id)} /></Tooltip>}
        {event.can_edit && (boot?.permissions.calendar_event.delete || event.organizer_id === me) && <Tooltip title={locked ? 'Change the status before deleting' : 'Delete'}><Button type="text" icon={<DeleteOutlined />} aria-label="Delete" disabled={locked} onClick={() => { onClose(); void actions.deleteEvent(event); }} /></Tooltip>}
        {guestEmails.length > 0 && <Tooltip title="Email guests"><Button type="text" icon={<MailOutlined />} aria-label="Email guests" onClick={() => void onMore('email')} /></Tooltip>}
        <Dropdown trigger={['click']} menu={{ items: more, onClick: ({ key }) => void onMore(key) }}><Button type="text" icon={<MoreOutlined />} aria-label="More actions" /></Dropdown>
        <span className="ss-toolbar-spacer" />
        <Button type="text" icon={<CloseOutlined />} aria-label="Close" onClick={onClose} />
      </div>

      <div className="cal-details-title-row">
        <span className={cx('cal-details-swatch', cv.color(color))} aria-hidden />
        <div className="cal-details-headtext">
          <Typography.Title level={4} className={cx('cal-details-title', ['cancelled_by_member', 'cancelled_by_agency', 'rescheduled'].includes(event.status) && 'is-struck')}>
            {event.visibility === 'private' && <LockOutlined className="cal-details-lock" aria-label="Private" />} {whose ? <Link to={`/o/member/${event.member_id}`} onClick={onClose}>{whose}</Link> : event.title || '(No title)'}
          </Typography.Title>
          {whose && <Typography.Text className="cal-details-what">{event.title || 'Appointment'}</Typography.Text>}
          {/* A visit set in another time zone reads in its own zone first, with the viewer's time beside it. */}
          {elsewhere
            ? <><Typography.Text className="cal-details-when">{whenText(event, elsewhere, format)} {zoneLabel(elsewhere, event.start_at)}</Typography.Text><Typography.Text type="secondary" className="cal-details-repeat">Your time: {whenText(event, tz, format)}</Typography.Text></>
            : <Typography.Text className="cal-details-when">{whenText(event, tz, format)}</Typography.Text>}
          {series && <Typography.Text type="secondary" className="cal-details-repeat"><RetweetOutlined /> {series.description}</Typography.Text>}
          {!series && isRepeating(event) && <Typography.Text type="secondary" className="cal-details-repeat"><RetweetOutlined /> Repeats</Typography.Text>}
          {event.is_exception && <Typography.Text type="secondary" className="cal-details-repeat">Changed from the series</Typography.Text>}
          {series && (series.exceptions?.length ?? 0) > 0 && (
            <Collapse ghost size="small" className="cal-details-exceptions" items={[{ key: 'x', label: `${series.exceptions!.length} ${series.exceptions!.length === 1 ? 'date differs' : 'dates differ'} from the pattern`, children: (
              <ul className="cal-exception-list">
                {series.exceptions!.map((x) => (
                  <li key={x.occurrence}>
                    <span>{x.original_start ? shortDate(dayOf(x.original_start, tz), true) : x.occurrence.slice(0, 8)}</span>
                    <Typography.Text type="secondary">{x.kind === 'removed' ? 'Removed from the series' : x.kind === 'cancelled' ? 'Canceled' : x.kind === 'moved' && x.start_at ? `Moved to ${shortDate(dayOf(x.start_at, tz), true)}, ${clock(minuteOf(x.start_at, tz), format)}` : 'Changed'}</Typography.Text>
                    {x.id && x.id !== event.id && <a onClick={() => void openOther(x.id!)}>Open</a>}
                  </li>
                ))}
              </ul>
            ) }]} />
          )}
          <Space size={4} wrap className="cal-details-tags">
            {isAppointment && <State to={event.can_edit ? states : []} onPick={(key) => void onMore(key)}><StatusTag status={event.status} own={event.agency_status} /></State>}
            {event.kind !== 'appointment' && event.kind !== 'event' && <Tag>{option('event_kind', event.kind)?.label ?? event.kind}</Tag>}
            {event.approval_status === 'pending' && <Tag color="gold">Pending approval</Tag>}
            {event.approval_status === 'declined' && <Tag color="red">Time off declined</Tag>}
            {event.status === 'requested' && event.proposed_at ? <Tag color="blue">Waiting for the member</Tag> : null}
            {event.billable === false && <Tag>Not billable</Tag>}
            {event.self_pay ? <Tag>Self-pay</Tag> : null}
            {care?.missed && care.missed.missed > 0 && <Tag color={care.missed.reached ? 'red' : undefined}>{care.missed.missed} missed in {care.missed.days} days</Tag>}
            {event.contact_confirmed_at ? <Tag color="green">Details confirmed</Tag> : null}
            {event.late_cancel && <Tag color="volcano">Late cancel</Tag>}
            {event.booked_online && <Tag color="blue">Booked online</Tag>}
            {event.confirmation_status === 'confirmed' && <Tag color="green">Member confirmed</Tag>}
            {event.external_source && <Tag>From {event.external_source === 'google' ? 'Google Calendar' : event.external_source === 'microsoft' ? 'Outlook' : 'a subscribed calendar'}</Tag>}
            {event.show_as === 'free' && <Tag>Shows as free</Tag>}
          </Space>
        </div>
      </div>

      {error && <Alert type="warning" showIcon className="ss-gap-top" title="Could not load some details" description={errorText(error)} />}

      {isAppointment && event.member_id && ['member_home', 'community', 'address'].includes(event.location_type ?? '') && !closed && <VisitLocation eventId={event.id} occurrence={event.occurrence ?? null} />}

      {/* Whoever is alerted about a check-in opens this panel: a running one shows to everybody who sees the appointment. */}
      {isAppointment && event.id && <SafetyCheckIn key={event.instance_id} eventId={event.instance_id} offer={!off && event.can_edit && !visitPage && !closed && event.status !== 'completed'} />}

      <div className="cal-details-body">
        {where}
        {event.member_id && <MemberRow event={event} onClose={onClose} titled={Boolean(whose)} />}
        {event.staff_id && (event.staff_id !== me || (event.organizer_id && event.organizer_id !== event.staff_id)) && <Row icon={<UserOutlined />}><Space size={6}><StaffAvatar person={staffById.get(event.staff_id)} size={20} /><span>{event._labels?.staff_id ?? staffById.get(event.staff_id)?.name}</span>{event.organizer_id && event.organizer_id !== event.staff_id && <Typography.Text type="secondary">· Booked by {event._labels?.organizer_id ?? staffById.get(event.organizer_id)?.name}</Typography.Text>}</Space></Row>}
        {event.is_group && (
          <Row icon={<TeamOutlined />}>
            <Space wrap>
              <span>Group · {(event.roster ?? []).filter((r) => r.status === 'enrolled').length}{event.capacity ? ` of ${event.capacity}` : ''} enrolled{(event.roster ?? []).some((r) => r.status === 'waitlisted') ? ` · ${(event.roster ?? []).filter((r) => r.status === 'waitlisted').length} waitlisted` : ''}</span>
              {event.group_service && <Typography.Text type="secondary">{option('plan_service', event.group_service)?.label}</Typography.Text>}
              <Button size="small" onClick={() => setRosterOpen(true)}>{event.can_edit ? 'Roster and roll call' : 'View roster'}</Button>
            </Space>
          </Row>
        )}
        {(event.attendees?.length ?? 0) > 0 && (event.guest_permissions?.see_guests !== false || isOrganizer) && <Guests event={event} isOrganizer={isOrganizer} />}
        {(event.interpreter_needed || event.transportation_needed) && <Row icon={<span />}><Space wrap>{event.interpreter_needed && <Tag color="purple">Interpreter{event.language ? `: ${event.language}` : ''}</Tag>}{event.transportation_needed && <Tag color="cyan">Transportation needed</Tag>}</Space></Row>}
        {event.description && <div className="cal-details-desc"><RichTextView html={event.description} /></div>}
        {event.out_of_office_message && <Row icon={<MessageOutlined />}><Typography.Text type="secondary">Auto-reply: {event.out_of_office_message}</Typography.Text></Row>}
        {(event.attachments?.length ?? 0) > 0 && <Row icon={<FileTextOutlined />}><Space orientation="vertical" size={2}>{event.attachments!.map((a, i) => (a.url ? <a key={i} href={a.url} target="_blank" rel="noopener noreferrer">{a.name ?? a.url}</a> : a.document_id ? <Link key={i} to={`/o/document/${a.document_id}`} onClick={onClose}>{a.name ?? 'Document'}</Link> : <span key={i}>{a.name}</span>))}</Space></Row>}
        {(event.cancel_reason || event.no_show_reason) && (
          <Alert type="info" showIcon className="ss-gap-top" title={event.no_show_reason ? `No-show · ${option('appointment_no_show_reason', event.no_show_reason)?.label ?? event.no_show_reason}` : `Canceled${event.cancelled_by_party || event.status === 'cancelled_by_member' ? ` · by ${event.status === 'cancelled_by_member' ? 'member' : event.cancelled_by_party === 'staff' ? 'staff' : 'agency'}` : ''} ${event.cancel_reason ? ` · ${option('appointment_cancel_reason', event.cancel_reason)?.label ?? event.cancel_reason}` : ''}`} description={event.cancel_note ?? undefined} />
        )}
        {event.rescheduled_to_id && <Alert type="info" showIcon className="ss-gap-top" title="Moved to a new time" action={<Button size="small" onClick={() => void fetchAndShow(event.rescheduled_to_id!, host)}>Open new appointment</Button>} />}
        {!off && care?.needs?.some((n) => !n.done && !(care.consent && n.key === care.consent.type)) && (
          <Row icon={<ExclamationCircleOutlined />}>
            <span>Outstanding</span>
            <ul className="cal-needs">{care.needs.filter((n) => !n.done && !(care.consent && n.key === care.consent.type)).map((n) => (
              <li key={n.key}><span>{n.label}</span> {n.kind === 'consent' ? <SendConsentButton memberId={event.member_id!} preset={n.key} size="small" label="Send" /> : can('form_response.create') ? <Button size="small" onClick={() => setStarting(n.key)}>Start form</Button> : null}</li>
            ))}</ul>
          </Row>
        )}
        {!off && care?.consent && !care.consent.on_file && <Alert type="warning" showIcon className="ss-gap-top" title={`No telehealth consent on file (${care.consent.type === 'telehealth_video' ? 'video' : 'phone'})`} description="Video and phone need separate consents." action={event.member_id ? <Link to={`/o/member/${event.member_id}?group=documents&tab=chart-consents`} onClick={onClose}><Button size="small">Open consents</Button></Link> : undefined} />}
        {!off && care?.consent && !care.consent.on_file && event.member_id && <div className="ss-gap-top"><SendConsentButton memberId={event.member_id} preset={care.consent.type} size="small" label="Send consent" /></div>}
        {event.rescheduled_from_id && <Typography.Paragraph type="secondary" className="cal-note">Rescheduled{event.reschedule_reason ? ` · ${option('appointment_reschedule_reason', event.reschedule_reason)?.label ?? event.reschedule_reason}` : ''} · <a onClick={() => void fetchAndShow(event.rescheduled_from_id!, host)}>Open original</a></Typography.Paragraph>}
        {keptHere && <Typography.Paragraph type="secondary" className="cal-note">Available offline until {formatDateTime(keptHere.expiresAt)}</Typography.Paragraph>}
        {!off && (data?.overlaps ?? []).map((words) => <Typography.Paragraph key={words} type="warning" className="cal-note">{words}</Typography.Paragraph>)}
        {event.conflict_override_reason && <Typography.Paragraph type="secondary" className="cal-note">Conflict override: {event.conflict_override_reason}</Typography.Paragraph>}
        {event.booked_online && event.booking_answers ? <BookingAnswers answers={event.booking_answers as BookingAnswerData} pageId={event.booking_page_id ?? null} /> : null}
        {(['lead', 'contact', 'organization', 'opportunity'] as const).filter((k) => event._labels?.[`${k}_id`]).map((k) => <Row key={k} icon={<UserOutlined />}><Link to={`/o/${k}/${String(event[`${k}_id`])}`} onClick={onClose}>{event._labels?.[`${k}_id`]}</Link></Row>)}
        {amGuest && <RsvpBar event={event} guest={amGuest} />}
        {/* What nobody has to read to keep the appointment: one line says how it stands, and opens. */}
        {whose ? (
          <Fold key={String(coverageOff)} title="Coverage and reminders" summary={standing} open={coverageOff}>
            <div className="cal-details-body">
            {care?.coverage && (
              <Row icon={<SafetyCertificateOutlined />}>
                <Space wrap size={8}>
                  <span>{care.coverage.checked_at ? <>Coverage: <strong>{care.coverage.active === true ? 'Active' : care.coverage.active === false ? 'Not active' : care.coverage.status ?? 'Not answered'}</strong>{care.coverage.payer ? ` · ${care.coverage.payer}` : ''} · Checked {fromNow(care.coverage.checked_at)}</> : 'Coverage not checked'}</span>
                  {!off && care.can_check && event.member_id && <Button size="small" loading={checking} onClick={() => void checkCoverage()}>Check coverage</Button>}
                  {event.member_id && <ScanCardButton size="small" kind="insurance" memberId={event.member_id} onSaved={() => void queryClient.invalidateQueries({ queryKey: ['cards'] })} />}
                  {care.coverage.check_id && <Link to={`/o/eligibility_check/${care.coverage.check_id}`} onClick={onClose}>Open check</Link>}
                </Space>
                {(cards.data?.cards ?? []).map((c) => <CardThumbs key={c.coverage_id} card={c} />)}
              </Row>
            )}
            {event.authorization_id && <Row icon={<CheckCircleOutlined />}><Link to={`/o/authorization/${event.authorization_id}`} onClick={onClose}>{care?.authorization?.number || 'Authorization'}</Link>{care?.authorization && <Typography.Text type="secondary"> · {authorizationWords(care.authorization, option('auth_status', care.authorization.status)?.label)}</Typography.Text>}</Row>}
            {event.program_id && event._labels?.program_id && <Row icon={<span />}><Typography.Text type="secondary">Program: {event._labels.program_id}</Typography.Text></Row>}
            {type && <Row icon={<CalendarOutlined />}>{type.name}{event.service_code && <Typography.Text type="secondary"> · Service code {event.service_code}</Typography.Text>}</Row>}
            {Boolean(event._labels?.payer_id || event.copay) && !payerSaid && <Row icon={<DollarOutlined />}>{[event._labels?.payer_id, event._labels?.payer_2_id, event._labels?.payer_3_id].filter(Boolean).join(', ')}{Number(event.copay ?? 0) > 0 ? ` · Copay $${Number(event.copay).toFixed(2)}` : ''}{event._labels?.referring_provider_id ? ` · Referred by ${event._labels.referring_provider_id}` : ''}</Row>}
            {(event.reminders?.length ?? 0) > 0 && <Row icon={<BellOutlined />}><span>{event.reminders!.map(reminderText).join('; ')}</span></Row>}
            {(!event.reminders || event.reminders.length === 0) && event.use_default_reminders !== false && calendar?.default_reminders?.length ? <Row icon={<BellOutlined />}><Typography.Text type="secondary">{calendar.default_reminders.map(reminderText).join('; ')} (calendar default)</Typography.Text></Row> : null}
            {calendar && calendar.name !== (event._labels?.staff_id ?? staffById.get(event.staff_id ?? '')?.name) && <Row icon={<CalendarOutlined />}><Typography.Text type="secondary">{calendar.name}</Typography.Text></Row>}
            {isAppointment && event.member_id && event.can_edit && <Delivery event={event} />}
            <Typography.Text type="secondary" className="cal-details-meta">
              {event.created_at ? (event.booked_online
                ? `Booked online ${shortDate(dayOf(event.created_at, tz), true)}${bookerName(event.booking_answers as BookingAnswerData | null) ? ` by ${bookerName(event.booking_answers as BookingAnswerData)}` : ''}`
                : `Added ${shortDate(dayOf(event.created_at, tz), true)}${event.created_by ? ` by ${event.created_by.startsWith('from:') ? event.created_by.slice(5) : staffById.get(event.created_by)?.name ?? 'a colleague'}` : ''}`) : ''}
            </Typography.Text>
            </div>
          </Fold>
        ) : (
          <>
          {type && <Row icon={<CalendarOutlined />}>{type.name}{event.service_code && <Typography.Text type="secondary"> · Service code {event.service_code}</Typography.Text>}</Row>}
          {event.authorization_id && <Row icon={<CheckCircleOutlined />}><Link to={`/o/authorization/${event.authorization_id}`} onClick={onClose}>{care?.authorization?.number || 'Authorization'}</Link>{care?.authorization && <Typography.Text type="secondary"> · {authorizationWords(care.authorization, option('auth_status', care.authorization.status)?.label)}</Typography.Text>}</Row>}
          {event.program_id && event._labels?.program_id && <Row icon={<span />}><Typography.Text type="secondary">Program: {event._labels.program_id}</Typography.Text></Row>}
          {(event.reminders?.length ?? 0) > 0 && <Row icon={<BellOutlined />}><span>{event.reminders!.map(reminderText).join('; ')}</span></Row>}
          {(!event.reminders || event.reminders.length === 0) && event.use_default_reminders !== false && calendar?.default_reminders?.length ? <Row icon={<BellOutlined />}><Typography.Text type="secondary">{calendar.default_reminders.map(reminderText).join('; ')} (calendar default)</Typography.Text></Row> : null}
          {calendar && calendar.name !== (event._labels?.staff_id ?? staffById.get(event.staff_id ?? '')?.name) && <Row icon={<CalendarOutlined />}><Typography.Text type="secondary">{calendar.name}</Typography.Text></Row>}
          {care?.coverage && (
            <Row icon={<SafetyCertificateOutlined />}>
              <Space wrap size={8}>
                <span>{care.coverage.checked_at ? <>Coverage: <strong>{care.coverage.active === true ? 'Active' : care.coverage.active === false ? 'Not active' : care.coverage.status ?? 'Not answered'}</strong>{care.coverage.payer ? ` · ${care.coverage.payer}` : ''} · Checked {fromNow(care.coverage.checked_at)}</> : 'Coverage not checked'}</span>
                {!off && care.can_check && event.member_id && <Button size="small" loading={checking} onClick={() => void checkCoverage()}>Check coverage</Button>}
                {event.member_id && <ScanCardButton size="small" kind="insurance" memberId={event.member_id} onSaved={() => void queryClient.invalidateQueries({ queryKey: ['cards'] })} />}
                {care.coverage.check_id && <Link to={`/o/eligibility_check/${care.coverage.check_id}`} onClick={onClose}>Open check</Link>}
              </Space>
              {(cards.data?.cards ?? []).map((c) => <CardThumbs key={c.coverage_id} card={c} />)}
            </Row>
          )}
          {Boolean(event._labels?.payer_id || event.copay) && !payerSaid && <Row icon={<DollarOutlined />}>{[event._labels?.payer_id, event._labels?.payer_2_id, event._labels?.payer_3_id].filter(Boolean).join(', ')}{Number(event.copay ?? 0) > 0 ? ` · Copay $${Number(event.copay).toFixed(2)}` : ''}{event._labels?.referring_provider_id ? ` · Referred by ${event._labels.referring_provider_id}` : ''}</Row>}
          {isAppointment && event.member_id && event.can_edit && <Delivery event={event} />}
          <Typography.Text type="secondary" className="cal-details-meta">
            {event.created_at ? (event.booked_online
              ? `Booked online ${shortDate(dayOf(event.created_at, tz), true)}${bookerName(event.booking_answers as BookingAnswerData | null) ? ` by ${bookerName(event.booking_answers as BookingAnswerData)}` : ''}`
              : `Added ${shortDate(dayOf(event.created_at, tz), true)}${event.created_by ? ` by ${event.created_by.startsWith('from:') ? event.created_by.slice(5) : staffById.get(event.created_by)?.name ?? 'a colleague'}` : ''}`) : ''}
          </Typography.Text>
          </>
        )}
      </div>
      {/* One step at the foot: what moves this appointment forward. Its state is set at the status, its changes are rows (ui/Actions.tsx). */}
      {event.can_edit && <Ways items={ways} />}
      {event.can_edit && step && <div className="cal-details-flow"><Step>{step}</Step></div>}

      {reschedule.dialog}
      {charging && <NewChargeDrawer open onClose={() => setCharging(false)} memberId={event.member_id} visit={{ event_id: event.instance_id, values: Object.fromEntries(Object.entries({ service_date: visitDay, service_code: event.service_code, place_of_service: event.place_of_service, payer_id: event.payer_id, program_id: event.program_id, episode_id: event.episode_id, rendering_user_id: event.staff_id }).filter(([, x]) => x)) }} onCreated={() => { setCharging(false); void queryClient.invalidateQueries({ queryKey: ['cal', 'event'] }); }} />}
      {starting && event.member_id && <StartFormModal open onClose={() => setStarting(null)} memberId={event.member_id} memberName={memberName(event)} formId={starting} episodeId={event.episode_id ?? undefined} />}
      {addingCoverage && <RecordForm object="coverage" open defaults={{ member_id: event.member_id }} defaultLabels={{ member_id: memberName(event) ?? 'Member' }} onClose={() => setAddingCoverage(false)} onSaved={() => { setAddingCoverage(false); void queryClient.invalidateQueries({ queryKey: ['cal', 'event'] }); }} title="New coverage" />}
      {rosterOpen && <GroupRosterDrawer event={event} onClose={() => setRosterOpen(false)} />}
    </div>
  );
}

interface BookingAnswerData {
  answers?: Record<string, unknown>; labelled?: Array<{ key: string; label: string; value: unknown }>; ok_text?: boolean; language?: string | null; time_zone?: string | null;
  contact?: { first_name?: string; last_name?: string; email?: string; phone?: string; date_of_birth?: string | null; cin?: string | null; health_plan?: string | null } | null;
}
/** "es", "es-MX" and "en-GB" read as Spanish and English; anything else by its name in English. */
/** “Approved, Jan 5, 2026 to Jul 4, 2026, 40 of 60 units left”. */
function authorizationWords(a: { start: string | null; end: string | null; approved: number | null; left: number | null }, status: string | undefined): string {
  const dates = a.start || a.end ? `${a.start ? formatDate(a.start) : 'no start'} to ${a.end ? formatDate(a.end) : 'no end'}` : null;
  return [status, dates, a.approved === null || a.left === null ? null : `${a.left} of ${count(a.approved, 'unit')} left`].filter(Boolean).join(', ');
}

const languageName = (tag: string) => {
  const base = tag.toLowerCase().split(/[-_]/)[0] ?? tag;
  try { return new Intl.DisplayNames(['en'], { type: 'language' }).of(base) ?? tag; } catch { return tag; }
};
const bookerName = (a: BookingAnswerData | null | undefined) => [a?.contact?.first_name, a?.contact?.last_name].filter(Boolean).join(' ') || null;
const show = (v: unknown) => (v === true ? 'Yes' : v === false ? 'No' : v === null || v === undefined || v === '' ? '—' : String(v));

/** What the person typed on the booking page: their contact details and answers, with the questions' own wording. */
function BookingAnswers({ answers, pageId }: { answers: BookingAnswerData; pageId: string | null }) {
  const c = answers.contact;
  // Bookings made before the wording was saved with the answers take it from the booking page's current questions.
  const page = useRecord('booking_page', !answers.labelled && pageId ? pageId : undefined);
  const wording = new Map(((page.data?.questions as Array<{ key: string; label: string }> | undefined) ?? []).map((q) => [q.key, q.label]));
  const list = answers.labelled ?? Object.entries(answers.answers ?? {}).map(([key, value]) => ({ key, label: wording.get(key) ?? 'Answer', value }));
  return (
    <div className="cal-booking-answers">
      <Typography.Text strong>Booking details</Typography.Text>
      <dl className="cal-dl">
        {c && <div><dt>Name</dt><dd>{bookerName(answers) ?? '—'}</dd></div>}
        {c?.phone && <div><dt>Phone</dt><dd><a href={`tel:${c.phone}`}>{formatPhone(c.phone)}</a>{answers.ok_text ? ' · OK to text' : ' · No texts'}</dd></div>}
        {c?.email && <div><dt>Email</dt><dd><a href={`mailto:${c.email}`}>{c.email}</a></dd></div>}
        {c?.date_of_birth && <div><dt>Date of birth</dt><dd>{c.date_of_birth}</dd></div>}
        {c?.cin && <div><dt>Medi-Cal ID</dt><dd>{c.cin}</dd></div>}
        {c?.health_plan && <div><dt>Health plan</dt><dd>{c.health_plan}</dd></div>}
        {answers.language && <div><dt>Preferred language</dt><dd>{languageName(answers.language)}</dd></div>}
        {list.map((q) => <div key={q.key}><dt>{q.label}</dt><dd>{show(q.value)}</dd></div>)}
      </dl>
    </div>
  );
}

async function fetchAndShow(id: string, host: ReturnType<typeof useCalHost>) {
  try { const r = await cal<{ event: CalEvent }>(`/api/calendar/events/${encodeURIComponent(id)}`); host.showEvent(r.event); } catch { /* the link stays */ }
}

function Row({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return <div className="cal-details-row"><span className="cal-details-icon" aria-hidden>{icon}</span><div className="cal-details-cell">{children}</div></div>;
}

/** The member, with phone numbers for people allowed to see them. */
function MemberRow({ event, onClose, titled }: { event: CalEvent; onClose: () => void; /** The panel's title is this member's name already. */ titled?: boolean }) {
  const { can } = useMeta();
  const allowed = can('member.view');
  const { data } = useRecord(allowed ? 'member' : '__none__', allowed ? event.member_id ?? undefined : undefined);
  const name = memberName(event);
  const record = data as Record<string, unknown> | undefined;
  // With a safe number on file only that one is offered to press (lib/phone-note.ts).
  const phones = record ? (dialOf(record).safe ? [dialOf(record).dial] : [record.phone, record.phone_alt]).filter(Boolean) as string[] : [];
  const others = (event.member_ids ?? []).filter((m) => m !== event.member_id);
  if (titled && !phones.length && !others.length) return null;
  return (
    <Row icon={titled ? <PhoneOutlined /> : <UserOutlined />}>
      <div>
        {titled ? null : name ? <Link to={`/o/member/${event.member_id}`} onClick={onClose} className="cal-details-member">{name}</Link> : <Typography.Text type="secondary">Member (no access to details)</Typography.Text>}
        {phones.length > 0 && <div className="cal-details-phones">{phones.map((p) => <a key={p} href={`tel:${p}`}>{!titled && <PhoneOutlined />} {formatPhone(p)}</a>)}</div>}
        {others.length > 0 && <div className="cal-note">Also: {others.map((m) => event._labels?.members?.[m] ?? 'Member').join(', ')}</div>}
      </div>
    </Row>
  );
}

/** Bring a colleague or an outside guest in without opening the editor. */
function InviteGuests({ event }: { event: CalEvent }) {
  const actions = useCalActions();
  const [open, setOpen] = useState(false);
  const [staff, setStaff] = useState<string[]>([]);
  const [emails, setEmails] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const invite = async () => { setBusy(true); const r = await actions.run({ request: () => act<ActionResult>('invite_guests', { event_id: event.instance_id, user_ids: staff, emails }), done: 'Invited' }); setBusy(false); if (r) { setOpen(false); setStaff([]); setEmails([]); } };
  return (
    <>
      <Button size="small" className="cal-invite" onClick={() => setOpen(true)}>Invite</Button>
      <Modal open={open} title="Invite guests" okText="Invite" okButtonProps={{ disabled: !staff.length && !emails.length, loading: busy }} onCancel={() => setOpen(false)} onOk={() => void invite()} width={440} zIndex={2200} destroyOnHidden>
        <Form layout="vertical">
          <Form.Item required={!emails.length} label="Staff" htmlFor="inv-staff"><StaffSelect id="inv-staff" multiple value={staff} onChange={(v: never) => setStaff(v)} exclude={(event.attendees ?? []).map((a) => a.user_id!).filter(Boolean)} /></Form.Item>
          <Form.Item label="Outside guests" htmlFor="inv-mail"><Select id="inv-mail" mode="tags" value={emails} onChange={setEmails} tokenSeparators={[',', ' ', ';']} open={false} suffix={null} placeholder="Email addresses" /></Form.Item>
        </Form>
      </Modal>
    </>
  );
}

function Guests({ event, isOrganizer }: { event: CalEvent; isOrganizer: boolean }) {
  const { tz, format, staffById } = useCalContext();
  const { option } = useMeta();
  const actions = useCalActions();
  const attendees = event.attendees ?? [];
  const { boot } = useCalContext();
  const canInvite = !event.external_source && (event.can_edit || (event.guest_permissions?.invite !== false && attendees.some((a) => a.user_id === boot?.me.id)));
  const count = (r: Attendee['rsvp']) => attendees.filter((a) => a.rsvp === r).length;
  const summary = [count('yes') && `${count('yes')} yes`, count('maybe') && `${count('maybe')} maybe`, count('no') && `${count('no')} no`, attendees.filter((a) => !a.rsvp).length && `${attendees.filter((a) => !a.rsvp).length} awaiting`].filter(Boolean).join(', ');
  return (
    <Row icon={<TeamOutlined />}>
      <div className="cal-guests">
        {canInvite && <InviteGuests event={event} />}
        <Typography.Text>{attendees.length} {attendees.length === 1 ? 'guest' : 'guests'}</Typography.Text> <Typography.Text type="secondary">{summary}</Typography.Text>
        <ul className="cal-guest-list">
          {attendees.map((a, i) => {
            const name = a.name ?? (a.user_id ? staffById.get(a.user_id)?.name ?? event._labels?.users?.[a.user_id] : null) ?? (a.member_id ? event._labels?.members?.[a.member_id] : null) ?? a.email ?? 'Guest';
            return (
              <li key={`${a.user_id ?? a.member_id ?? a.email}-${i}`} className={cx('cal-guest', a.rsvp && `is-${a.rsvp}`)}>
                {a.user_id ? <StaffAvatar person={staffById.get(a.user_id)} size={22} /> : <span className="cal-guest-initial" aria-hidden>{name.slice(0, 1).toUpperCase()}</span>}
                <span className="cal-guest-name">{name}{a.role && <Typography.Text type="secondary"> · {option('appointment_staff_role', a.role)?.label ?? a.role}</Typography.Text>}{a.optional && <Typography.Text type="secondary"> · optional</Typography.Text>}{a.user_id === event.organizer_id && <Typography.Text type="secondary"> · organizer</Typography.Text>}</span>
                <Typography.Text type="secondary" className="cal-guest-rsvp">{a.rsvp ? RSVP_TEXT[a.rsvp] : 'No answer'}</Typography.Text>
                {a.rsvp_note && <div className="cal-guest-note">“{a.rsvp_note}”</div>}
                {a.proposed_start && (
                  <div className="cal-guest-note">
                    Proposed {shortDate(dayOf(a.proposed_start, tz))}, {timeRange(a.proposed_start, a.proposed_end ?? a.proposed_start, tz, format)}
                    {isOrganizer && a.user_id && <Button size="small" type="link" onClick={() => void actions.run({ request: (extra) => calendarApi.acceptProposal(event.instance_id, a.user_id!, extra), done: 'Moved to the proposed time' })}>Accept time</Button>}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </div>
    </Row>
  );
}

/** "Going?" for a staff member invited as a guest: Yes, No, Maybe, a note, or another time. */
function RsvpBar({ event, guest }: { event: CalEvent; guest: Attendee }) {
  const { tz, format } = useCalContext();
  const actions = useCalActions();
  const [note, setNote] = useState(guest.rsvp_note ?? '');
  const [proposing, setProposing] = useState(false);
  const [proposeMin, setProposeMin] = useState(() => minuteOf(event.start_at, tz));
  const answer = (response: 'yes' | 'no' | 'maybe', extra: Record<string, unknown> = {}) => actions.run({
    request: () => calendarApi.rsvp(event.instance_id, { response, note: note.trim() || undefined, scope: isRepeating(event) ? 'all' : undefined, ...extra }),
    optimistic: (events) => events.map((e) => (e.instance_id === event.instance_id ? { ...e, attendees: (e.attendees ?? []).map((a) => (a.user_id === guest.user_id ? { ...a, rsvp: response } : a)) } : e)),
    done: response === 'yes' ? 'Going' : response === 'no' ? 'Declined' : 'Maybe',
  });
  const length = Math.round((new Date(event.end_at).getTime() - new Date(event.start_at).getTime()) / 60000);
  return (
    <div className="cal-rsvp">
      <Divider className="cal-rsvp-divider" />
      <Typography.Text strong>Going?</Typography.Text>
      <Segmented value={guest.rsvp ?? undefined} onChange={(v) => void answer(v as 'yes' | 'no' | 'maybe')} options={[{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }, { value: 'maybe', label: 'Maybe' }]} aria-label="Your answer" />
      <Input size="small" placeholder="Note to organizer" value={note} onChange={(e) => setNote(e.target.value)} onPressEnter={() => guest.rsvp && void answer(guest.rsvp)} maxLength={300} aria-label="Note for the organizer" className="ss-gap-top" />
      {proposing ? (
        <Space className="ss-gap-top" wrap>
          <Typography.Text type="secondary">Propose:</Typography.Text>
          <Input size="small" type="time" value={`${String(Math.floor(proposeMin / 60)).padStart(2, '0')}:${String(proposeMin % 60).padStart(2, '0')}`} onChange={(e) => { const [h, m] = e.target.value.split(':').map(Number); if (h !== undefined && m !== undefined) setProposeMin(h * 60 + m); }} aria-label="Proposed start time" className="cal-propose-time" />
          <Button size="small" type="primary" onClick={() => {
            const day = dayOf(event.start_at, tz);
            const start = new Date(new Date(event.start_at).getTime() + (proposeMin - minuteOf(event.start_at, tz)) * 60_000);
            void answer(guest.rsvp ?? 'maybe', { proposed_start: start.toISOString(), proposed_end: new Date(start.getTime() + length * 60_000).toISOString() }).then(() => setProposing(false));
            void day; void format;
          }}>Send</Button>
          <Button size="small" onClick={() => setProposing(false)}>Cancel</Button>
        </Space>
      ) : <Button type="link" size="small" className="cal-link-button" onClick={() => setProposing(true)}>Propose new time</Button>}
    </div>
  );
}

/** Reminder and message delivery for an appointment. */
function Delivery({ event }: { event: CalEvent }) {
  const { tz, format } = useCalContext();
  const [open, setOpen] = useState(false);
  const { data, isFetching, error } = useQuery({ queryKey: ['cal', 'event', event.instance_id, 'messages'], queryFn: () => cal<{ messages: Array<{ channel: string; kind: string; status: string; subject: string | null; send_after: string | null; created_at: string; sent_at: string | null; error: string | null; to_member: boolean }>; reminders: Array<{ occurrence: string | null; reminder: string; recipient: string; outcome: string; created_at: string }> }>(`/api/calendar/events/${encodeURIComponent(event.instance_id)}/messages`), enabled: open });
  const items = [...(data?.messages ?? []).map((m) => ({ at: m.sent_at ?? m.send_after ?? m.created_at, text: `${m.to_member ? 'Member' : 'Staff'} ${m.channel === 'sms' ? 'text' : m.channel}: ${m.kind.replace(/_/g, ' ')} · ${m.status}${m.error ? ` (${m.error})` : ''}`, color: m.status === 'failed' ? 'red' : m.status === 'sent' ? 'green' : 'gray' })),
    ...(data?.reminders ?? []).map((r) => ({ at: r.created_at, text: `Reminder to ${r.recipient}: ${r.outcome.replace(/_/g, ' ')}`, color: r.outcome === 'sent' || r.outcome === 'queued' ? 'green' : 'gray' }))].sort((a, b) => b.at.localeCompare(a.at));
  return (
    <Collapse size="small" ghost className="cal-details-delivery" onChange={(keys) => setOpen(keys.length > 0)} items={[{
      key: 'd', label: <span><BellOutlined /> Reminders and messages</span>,
      children: error ? <Typography.Text type="danger">{errorText(error)}</Typography.Text> : isFetching && !data ? <Typography.Text type="secondary">Loading…</Typography.Text> : items.length ? (
        <Timeline items={items.map((i) => ({ color: i.color, content: <span><Typography.Text type="secondary">{shortDate(dayOf(i.at, tz))} {timeRange(i.at, i.at, tz, format).split(' – ')[0]}</Typography.Text> · {i.text}</span> }))} />
      ) : <Typography.Text type="secondary">No messages sent</Typography.Text>,
    }]} />
  );
}
