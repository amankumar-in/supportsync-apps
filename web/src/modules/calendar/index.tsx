// Calendar and scheduling screens. The grid, editor and side screens live in this folder; the
// server contract is docs/api/calendar.md.
import type { ComponentType } from 'react';
import { later, lazy } from '../../lib/ahead';
import { registerListAction, registerModule, registerRecordExtras } from '../registry';
import '../../styles/calendar.css';
import { NextAppointmentBanner } from './MemberAppointments';
import { HolidayListButton } from './HolidayLists';

const MemberAppointmentsTab = later(() => import('./MemberAppointments'), 'MemberAppointmentsTab');

const page = <T extends Record<string, ComponentType>>(load: () => Promise<T>, name: keyof T) => lazy(() => load().then((m) => ({ default: m[name] as ComponentType })));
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
    { path: '/appointments/:id', element: page(() => import('./VisitPage'), 'VisitPage') },
    { path: '/calendar/day-sheet', element: page(() => import('./DaySheetPage'), 'DaySheetPage') },
    { path: '/calendar/room-board', element: page(() => import('./RoomBoardPage'), 'RoomBoardPage') },
    { path: '/calendar/availability', element: page(() => import('./AvailabilityPage'), 'AvailabilityPage') },
    { path: '/calendar/waitlist', element: page(() => import('./WaitlistPage'), 'WaitlistPage') },
    { path: '/calendar/recalls', element: page(() => import('./RecallsPage'), 'RecallsPage') },
    { path: '/calendar/reminders', element: page(() => import('./ReminderRunPage'), 'ReminderRunPage') },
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
    { key: 'calendar-day-sheet', label: 'Day sheet', path: '/calendar/day-sheet', group: 'scheduling', permission: 'calendar_event.view', order: 2 },
    { key: 'calendar-room-board', label: 'Room board', path: '/calendar/room-board', group: 'scheduling', permission: 'calendar_event.view', order: 2.5 },
    { key: 'calendar-reminders', label: 'Reminders', path: '/calendar/reminders', group: 'scheduling', permission: 'calendar_event.edit', order: 2.2 },
    { key: 'calendar-route', label: 'Day route', path: '/calendar/route', group: 'scheduling', permission: 'calendar_event.view', order: 2.3 },
    { key: 'calendar-waitlist', label: 'Waitlist', path: '/calendar/waitlist', group: 'scheduling', permission: 'waitlist_entry.view', order: 3 },
    { key: 'calendar-recalls', label: 'Recall list', path: '/calendar/recalls', group: 'scheduling', permission: 'recall.view', order: 3.5 },
    { key: 'calendar-booking-pages', label: 'Booking pages', path: '/calendar/booking-pages', group: 'scheduling', permission: 'booking_page.view', order: 5 },
    { key: 'calendar-availability', label: 'Working hours and time off', path: '/calendar/availability', group: 'scheduling', permission: 'calendar_event.view', order: 6 },
  ],
});
