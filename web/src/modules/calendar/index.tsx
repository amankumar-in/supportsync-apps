// Calendar and scheduling screens. The grid, editor and side screens live in this folder; the
// server contract is docs/api/calendar.md.
import type { ComponentType } from 'react';
import { Navigate, useLocation } from 'react-router';
import { ToView, withQuery } from '../../platform/Views';
import { later, lazy } from '../../lib/ahead';
import { registerListAction, registerModule, registerRecordExtras } from '../registry';
import '../../styles/calendar.css';
import { NextAppointmentBanner } from './MemberAppointments';
import { HolidayListButton } from './HolidayLists';

const MemberAppointmentsTab = later(() => import('./MemberAppointments'), 'MemberAppointmentsTab');

const page = <T extends Record<string, ComponentType>>(load: () => Promise<T>, name: keyof T) => lazy(() => load().then((m) => ({ default: m[name] as ComponentType })));
/** Reminders are a state of the day sheet: the old address leads there with its day. */
function ToReminders() { const { search } = useLocation(); return <Navigate replace to={withQuery('/calendar/day-sheet?tab=reminders', search.slice(1))} />; }
function ToRecalls() { return <ToView base="/calendar/waitlist" first="waitlist" view="recalls" />; }
const CalendarPage = page(() => import('./CalendarPage'), 'CalendarPage');

// Members and episodes: upcoming and past appointments, the next one at a glance, and booking from the record.
registerListAction('agency_holiday', () => <HolidayListButton />);
registerRecordExtras('member', (record) => ({
  banner: <NextAppointmentBanner member={record} />,
  tabs: [{ key: 'appointments', label: 'Appointments', children: <MemberAppointmentsTab member={record} /> }],
}));
registerRecordExtras('episode', (record) => ({
  tabs: [{ key: 'appointments', label: 'Appointments', children: <MemberAppointmentsTab episode={record} /> }],
}));

registerModule({
  routes: [
    { path: '/calendar', element: CalendarPage },
    { path: '/calendar/day-sheet', element: page(() => import('./DaySheetPage'), 'DaySheetPage') },
    { path: '/calendar/room-board', element: page(() => import('./RoomBoardPage'), 'RoomBoardPage') },
    { path: '/calendar/availability', element: page(() => import('./AvailabilityPage'), 'AvailabilityPage') },
    { path: '/calendar/waitlist', element: page(() => import('./WaitlistPage'), 'WaitlistPage') },
    { path: '/calendar/recalls', element: ToRecalls },
    { path: '/calendar/reminders', element: ToReminders },
    { path: '/calendar/route', element: page(() => import('./DayRoutePage'), 'DayRoutePage') },
    { path: '/calendar/requests', element: page(() => import('./RequestsPage'), 'RequestsPage') },
    { path: '/calendar/booking-pages', element: page(() => import('./BookingPagesPage'), 'BookingPagesPage') },
    { path: '/calendar/settings', element: page(() => import('./SettingsPage'), 'SettingsPage') },
    { path: '/admin/scheduling', element: page(() => import('./SettingsPage'), 'AgencySchedulingRules') },
    { path: '/calendar/:view', element: CalendarPage },
    { path: '/calendar/:view/:date', element: CalendarPage },
  ],
  nav: [
    { key: 'calendar', label: 'Calendar', path: '/calendar', group: 'scheduling', permission: 'calendar_event.view', order: 1 },
    { key: 'calendar-waitlist', label: 'To schedule', path: '/calendar/waitlist', group: 'scheduling', order: 3 },
    { key: 'calendar-booking-pages', label: 'Booking pages', path: '/calendar/booking-pages', group: 'scheduling', permission: 'booking_page.view', order: 5 },
    { key: 'calendar-availability', label: 'Working hours and time off', path: '/calendar/availability', group: 'scheduling', permission: 'calendar_event.view', order: 6 },
  ],
});
